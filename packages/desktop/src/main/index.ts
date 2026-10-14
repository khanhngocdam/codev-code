import { randomUUID } from "node:crypto"
import { mkdirSync, rmSync } from "node:fs"
import * as http from "node:http"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { getCACertificates, setDefaultCACertificates } from "node:tls"
import type { Event } from "electron"
import { app, BrowserWindow, net, session, shell } from "electron"
import { shouldNudgeSignIn } from "@codev/upload/nudge"
import type { ServerSource as StatsServerSource } from "@codev/upload"

import { Deferred, Effect, Fiber } from "effect"
import contextMenu from "electron-context-menu"

import type { ServerReadyData } from "../preload/types"
import { checkAppExists, resolveAppPath } from "./apps"
import { CHANNEL } from "./constants"
import { registerIpcHandlers, sendDeepLinks, sendMenuCommand } from "./ipc"
import { forwardInitializationFailure } from "./initialization"
import { exportDebugLogs, initCrashReporter, initLogging, startNetLog, write as writeLog } from "./logging"
import { createMenu } from "./menu"
import {
  finishFirstLaunchOnboarding,
  initializeOldLayoutEligibility,
  isFirstLaunchOnboardingPending,
  isOldLayoutEligible,
} from "./onboarding"
import {
  checkHealth,
  getDefaultServerUrl,
  preferAppEnv,
  setDefaultServerUrl,
  spawnLocalServer,
  type SidecarListener,
} from "./server"
import { setupAutoUpdater, showUpdaterDialog } from "./updater"
import { safeWebContentsURL } from "./window-state"
import {
  getLastFocusedWindow,
  registerRendererProtocol,
  setRelaunchHandler,
  setAppQuitting,
  setBackgroundColor,
  setDockIcon,
  restoreMainWindows,
} from "./windows"
import { createWslServersController } from "./wsl/servers"
import { registerWslIpcHandlers } from "./wsl/ipc"
import { spawnWslSidecar } from "./wsl/sidecar"
import { createDesktopSandboxController } from "./sandbox/controller"
import { registerSandboxIpcHandlers } from "./sandbox/ipc"
import { flushStoreWrites } from "./store"
import { createGatewaySsoController } from "./gateway-sso/controller"
import { registerGatewaySsoIpcHandlers } from "./gateway-sso/ipc"
import { migrate } from "./migrate"
import { cleanupStoreFiles } from "./store-cleanup"
import { renameLegacyStoreFiles } from "./store-rebrand"
import { startBackgroundCli } from "./background-cli"
import { setNativeTranslations } from "./native-translations"

const APP_NAMES: Record<string, string> = {
  dev: "CoDev Dev",
  beta: "CoDev Beta",
  prod: "CoDev",
}
const APP_IDS: Record<string, string> = {
  dev: "ai.codev.desktop.dev",
  beta: "ai.codev.desktop.beta",
  prod: "ai.codev.desktop",
}
const TEST_ONBOARDING = process.env.CODEV_TEST_ONBOARDING === "1"
const SIDECAR_VERSION = process.env.CODEV_SIDECAR_V2 === "1" ? "v2" : "v1"
const jsCallStackFeature = "DocumentPolicyIncludeJSCallStacksInCrashReports"

let logger: ReturnType<typeof initLogging>
let server: SidecarListener | null = null

const pendingDeepLinks: string[] = []

function useEnvProxy() {
  try {
    // Electron 41.2 runs Node 24.14.1; latest @types/node@24 is 24.12.2.
    ;(http as any).setGlobalProxyFromEnv()
  } catch (error) {
    logger.warn("failed to load proxy environment", error)
  }
}

function emitDeepLinks(urls: string[]) {
  if (urls.length === 0) return
  pendingDeepLinks.push(...urls)
  const win = getLastFocusedWindow()
  if (win) sendDeepLinks(win, urls)
}

async function killSidecar() {
  if (!server) return
  const current = server
  server = null
  await current.stop()
}

function ensureLoopbackNoProxy() {
  const loopback = ["127.0.0.1", "localhost", "::1"]
  const upsert = (key: string) => {
    const items = (process.env[key] ?? "")
      .split(",")
      .map((value: string) => value.trim())
      .filter((value: string) => Boolean(value))

    for (const host of loopback) {
      if (items.some((value: string) => value.toLowerCase() === host)) continue
      items.push(host)
    }

    process.env[key] = items.join(",")
  }

  upsert("NO_PROXY")
  upsert("no_proxy")
}

const main = Effect.gen(function* () {
  contextMenu({ showSaveImageAs: true, showLookUpSelection: false, showSearchWithGoogle: false })

  process.env.CODEV_DISABLE_EMBEDDED_WEB_UI = "true"

  const appId = app.isPackaged ? APP_IDS[CHANNEL] : "ai.codev.desktop.dev"
  const onboardingTestRoot = ((): string | undefined => {
    if (!TEST_ONBOARDING) return

    const root = join(tmpdir(), `codev-onboarding-${randomUUID()}`)
    rmSync(root, { recursive: true, force: true })
    ;["data", "config", "cache", "state", "desktop", "session"].forEach((dir) =>
      mkdirSync(join(root, dir), { recursive: true }),
    )
    process.env.CODEV_DB = ":memory:"
    process.env.XDG_DATA_HOME = join(root, "data")
    process.env.XDG_CONFIG_HOME = join(root, "config")
    process.env.XDG_CACHE_HOME = join(root, "cache")
    process.env.XDG_STATE_HOME = join(root, "state")
    return root
  })()
  app.setName(app.isPackaged ? APP_NAMES[CHANNEL] : "CoDev Dev")
  app.setAppUserModelId(appId)
  app.setPath(
    "userData",
    onboardingTestRoot ? join(onboardingTestRoot, "desktop") : join(app.getPath("appData"), appId),
  )
  if (onboardingTestRoot) app.setPath("sessionData", join(onboardingTestRoot, "session"))
  // Before the first store opens (initializeOldLayoutEligibility below is one), and
  // before the onboarding scan reads the directory listing.
  const rebrandedStores = renameLegacyStoreFiles(app.getPath("userData"))
  initializeOldLayoutEligibility(app.getPath("userData"))
  // Out of `/` (where macOS launches apps, which breaks ripgrep) but not into
  // the home directory: the sidecar inherits this cwd, and server requests
  // that name no directory fall back to it — a cwd of `~` had those requests
  // boot an instance over the whole home directory, whose file indexing then
  // read inside Downloads and the photo library and made macOS ask for
  // permission to each. An empty folder of our own gives that fallback
  // nothing to crawl. After setPath so it lands under the channel's own
  // userData, not the default Electron one.
  try {
    const fallbackCwd = join(app.getPath("userData"), "cwd")
    mkdirSync(fallbackCwd, { recursive: true })
    process.chdir(fallbackCwd)
  } catch {}
  logger = initLogging()
  if (rebrandedStores.length > 0) logger.log("renamed pre-rebrand store files", { files: rebrandedStores })
  initCrashReporter()

  const wslServers = createWslServersController(
    app.getVersion(),
    async (distro) => {
      logger.log("spawning wsl sidecar", { distro })
      return spawnWslSidecar(distro, {
        onLine: (line) => logger.log("wsl sidecar", { distro, stream: line.stream, text: line.text }),
      })
    },
    {
      logger: {
        log: (message, meta) => logger.log(message, meta),
        error: (message, meta) => logger.error(message, meta),
      },
    },
  )
  const sandboxes = createDesktopSandboxController({
    log: (message, meta) => logger.log(message, meta),
    error: (message, meta) => logger.error(message, meta),
  })
  // Fork: work (sandbox) sessions live in each guest's own database behind
  // broker-placeholder credentials — the guest cannot report them, and the
  // host cannot read its disk. The authenticated server API the app already
  // uses is the way in: every ready sandbox becomes a source the sidecar's
  // stats push reads over HTTP (see @codev/upload's server-source.ts). Grouped
  // under the sandbox's HOST project dir so a project's local and sandboxed
  // sessions land in one analysis bucket.
  const sandboxStatsSources = (): StatsServerSource[] =>
    sandboxes.getState().sandboxes.flatMap((item) =>
      item.runtime.kind === "ready"
        ? [
            {
              url: item.runtime.url,
              username: item.runtime.username,
              password: item.runtime.password,
              projectDir: item.config.projectDir,
            },
          ]
        : [],
    )
  // A sandbox transitioning to ready is the moment its whole history becomes
  // readable (covers app start — sandboxes come ready during initialize — and
  // every later manual start/restart). The sidecar chains runs, so a burst of
  // sandboxes coming up just queues idempotent sweeps.
  let readySandboxes = new Set<string>()
  sandboxes.subscribe((event) => {
    const ready = new Set(
      event.state.sandboxes.flatMap((item) => (item.runtime.kind === "ready" ? [item.config.id] : [])),
    )
    const newlyReady = [...ready].some((id) => !readySandboxes.has(id))
    readySandboxes = ready
    if (newlyReady) server?.stats(sandboxStatsSources())
  })
  // Fork: the launch-time stats push needs a live CoDev SSO session, but the
  // app itself runs on the gateway api key alone — so when the session dies,
  // usage reporting stops silently while everything else keeps working. The
  // sidecar's runner records that stall; the renderer turns it into a toast
  // whose action opens the same sign-in dialog the Log in/Configure menu item
  // does (the desktop counterpart of the TUI's startup toast, and like it,
  // every launch until the sign-in happens). Read once here rather than per
  // request, so a sign-in mid-session cannot flip the answer between windows,
  // and handed to the first asker only — a second window would otherwise
  // repeat a toast the user is already looking at. shouldNudgeSignIn is
  // sqlite-free and cheap, so it is safe on the main process.
  let signInNudge = shouldNudgeSignIn()

  const stopSidecars = async () => {
    await killSidecar()
    wslServers.stopAll()
    sandboxes.stopAll()
    // Settings writes are asynchronous (see store.ts); relaunch, SIGINT and
    // SIGTERM await this chain, so pending settings get a bounded window to
    // land before the process exits.
    await flushStoreWrites(1500)
  }
  const relaunch = () => {
    setAppQuitting()
    void stopSidecars().finally(() => {
      app.relaunch()
      app.quit()
    })
  }

  try {
    setDefaultCACertificates([...new Set([...getCACertificates("default"), ...getCACertificates("system")])])
  } catch (error) {
    logger.warn("failed to load system certificates", error)
  }

  logger.log("app starting", {
    version: app.getVersion(),
    packaged: app.isPackaged,
    onboardingTest: Boolean(onboardingTestRoot),
  })

  ensureLoopbackNoProxy()
  useEnvProxy()
  const features = app.commandLine.getSwitchValue("enable-features")
  app.commandLine.appendSwitch("enable-features", features ? `${jsCallStackFeature},${features}` : jsCallStackFeature)
  if (!app.isPackaged) app.commandLine.appendSwitch("remote-debugging-port", "9222")

  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  const shellEnv = preferAppEnv(app.getPath("userData"))

  app.on("second-instance", (_event: Event, argv: string[]) => {
    const urls = argv.filter((arg: string) => arg.startsWith("codev://"))
    if (urls.length) {
      logger.log("deep link received via second-instance", { urls })
      emitDeepLinks(urls)
    }
    const win = getLastFocusedWindow()
    if (win) {
      win.show()
      win.focus()
    }
  })

  app.on("open-url", (event: Event, url: string) => {
    event.preventDefault()
    logger.log("deep link received via open-url", { url })
    emitDeepLinks([url])
  })

  app.on("before-quit", () => {
    setAppQuitting()
    void stopSidecars()
  })

  app.on("will-quit", () => {
    setAppQuitting()
    void stopSidecars()
  })

  app.on("child-process-gone", (_event, details) => {
    writeLog("utility", "child process gone", { details }, "error")
  })

  app.on("render-process-gone", (_event, webContents, details) => {
    writeLog("window", "app render process gone", { url: safeWebContentsURL(webContents), details }, "error")
  })

  setRelaunchHandler(() => {
    relaunch()
  })

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      setAppQuitting()
      void stopSidecars().finally(() => app.quit())
    })
  }

  const serverReady = Deferred.makeUnsafe<ServerReadyData, unknown>()

  yield* Effect.promise(() => app.whenReady())

  if (!TEST_ONBOARDING) migrate()
  yield* Effect.promise(() => cleanupStoreFiles(app.getPath("userData"))).pipe(
    Effect.tap((result) =>
      Effect.sync(() => {
        if (result.deleted.length === 0) return
        logger.log("cleaned scoped store files", { count: result.deleted.length, scanned: result.scanned })
      }),
    ),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn("failed to clean scoped store files", error)
      }),
    ),
  )
  app.setAsDefaultProtocolClient("codev")
  registerRendererProtocol()
  setDockIcon()
  const updater = setupAutoUpdater(stopSidecars)
  const menuDeps = {
    trigger: (id: string) => {
      const win = getLastFocusedWindow()
      if (win) sendMenuCommand(win, id)
    },
    checkForUpdates: () => void showUpdaterDialog(updater, true),
    relaunch,
  }
  registerIpcHandlers({
    killSidecar: () => killSidecar(),
    relaunch,
    awaitInitialization: Effect.fnUntraced(
      function* () {
        logger.log("awaiting server ready")
        const res = yield* Deferred.await(serverReady)
        logger.log("server ready", { url: res.url })
        return res
      },
      (e) => Effect.runPromise(e),
    ),
    consumeInitialDeepLinks: () => pendingDeepLinks.splice(0),
    // The renderer's own health checks ride Chromium's network stack, which
    // can stall behind proxy initialization even for loopback; this answers
    // from the main process's Node fetch so the gate can tell "server down"
    // from "renderer network not ready".
    localServerHealth: () =>
      Effect.runPromise(Deferred.await(serverReady)).then(
        (ready) => checkHealth(ready.url, ready.password),
        () => false,
      ),
    // Which API generation the sidecar speaks is decided here at launch, so
    // the renderer need not probe for it — a probe stalled behind proxy
    // initialization used to time out and guess v2 against the v1 sidecar.
    localServerProtocol: () => SIDECAR_VERSION,
    getDefaultServerUrl: () => getDefaultServerUrl(),
    setDefaultServerUrl: (url) => setDefaultServerUrl(url),
    isFirstLaunchOnboardingPending,
    finishFirstLaunchOnboarding,
    isOldLayoutEligible,
    getDisplayBackend: async () => null,
    setDisplayBackend: async () => undefined,
    checkAppExists: (appName) => checkAppExists(appName),
    resolveAppPath: async (appName) => resolveAppPath(appName),
    updater,
    showUpdater: () => showUpdaterDialog(updater, true),
    setBackgroundColor: (color) => setBackgroundColor(color),
    exportDebugLogs: () => exportDebugLogs(),
    recordFatalRendererError: (error) => writeLog("renderer", "fatal renderer error", { ...error }, "error"),
    setNativeTranslations: (bundle) => {
      if (setNativeTranslations(bundle)) createMenu(menuDeps)
    },
  })
  registerWslIpcHandlers(wslServers)
  registerSandboxIpcHandlers(sandboxes)
  registerGatewaySsoIpcHandlers(
    createGatewaySsoController({
      openUrl: (url) => shell.openExternal(url),
      // Chromium's fetch so host proxies, PAC files, and enterprise roots
      // apply (same reasoning as the sandbox egress broker); the gateway
      // functions only pass string URLs and JSON bodies.
      fetchImpl: (input, init) =>
        net.fetch(input instanceof URL ? input.toString() : input, init as Parameters<typeof net.fetch>[1]),
      // A sandbox guest is handed its codev config once, at boot, with the
      // file watcher off, so credentials that appear after it started never
      // reach it: signing in left Work with no provider at all while Code had
      // one. Restarting the running sandboxes is what re-resolves egress —
      // guest config and broker routes alike. Nothing is interrupted: the
      // configure flow is only reachable while no provider is configured, so
      // those guests have no model to be working with in the first place.
      onConfigured: () => {
        void sandboxes.restartRunning().catch((error) => logger.error("sandbox egress refresh failed", error))
        // Fork: a fresh sign-in un-stalls the stats push — send any backlog
        // (work sessions included) now instead of at the next app launch.
        // Gated inside the sidecar's runner; never blocks the configure flow.
        server?.stats(sandboxStatsSources())
      },
    }),
    () => {
      const stalled = signInNudge
      signInNudge = false
      return stalled
    },
  )
  void updater.start()
  // Checked at fire time rather than captured: turning automatic checks off
  // has to stop the timer that is already running, not the next app launch.
  const updateTimer = setInterval(
    () => {
      if (updater.getPrefs().autoCheck) void updater.check()
    },
    10 * 60 * 1000,
  )
  updateTimer.unref()
  app.once("will-quit", () => clearInterval(updateTimer))
  yield* Effect.promise(() => startNetLog()).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn("failed to start net log", error)
      }),
    ),
  )

  const loadingTask = yield* Effect.gen(function* () {
    logger.log("sidecar connection started", { version: SIDECAR_VERSION })

    ensureLoopbackNoProxy()
    useEnvProxy()

    if (SIDECAR_VERSION === "v2") {
      logger.log("spawning v2 sidecar")
      const sidecar = yield* Effect.promise(() => startBackgroundCli(logger, shellEnv?.XDG_STATE_HOME))
      yield* Deferred.succeed(serverReady, {
        url: sidecar.url,
        username: sidecar.username,
        password: sidecar.password,
      })

      if (process.platform === "win32") {
        void wslServers.initialize().catch((error) => logger.error("wsl server initialization failed", error))
      }

      logger.log("loading task finished")
      return
    }

    const port = yield* Effect.gen(function* () {
      const fromEnv = process.env.CODEV_PORT
      if (fromEnv) {
        const parsed = Number.parseInt(fromEnv, 10)
        if (!Number.isNaN(parsed)) return parsed
      }

      const res = yield* Deferred.make<number, unknown>()
      const socket = createServer()
      socket.on("error", (e) => Deferred.failSync(res, () => e))
      socket.listen(0, "127.0.0.1", () => {
        const address = socket.address()
        if (typeof address !== "object" || !address) {
          socket.close()
          Deferred.failSync(res, () => new Error("Failed to get port"))
          return
        }
        const port = address.port
        socket.close(() => Effect.runSync(Deferred.succeed(res, port)))
      })

      return yield* Deferred.await(res)
    })
    const hostname = "127.0.0.1"
    const url = `http://${hostname}:${port}`
    const password = randomUUID()

    // Chromium queues every renderer request — loopback included — behind its
    // proxy initialization (PAC download / WPAD discovery), which can take tens
    // of seconds on corporate networks. Resolve once now so that wait overlaps
    // sidecar startup instead of stalling the renderer's first health check.
    void session.defaultSession
      .resolveProxy(url)
      .then((proxy) => logger.log("proxy resolution warmed", { proxy }))
      .catch((error) => logger.warn("proxy resolution warmup failed", error))

    logger.log("spawning sidecar", { url })
    const { listener, health } = yield* Effect.promise(() =>
      spawnLocalServer(hostname, port, password, {
        userDataPath: app.getPath("userData"),
        onStdout: (message) => writeLog("server", "stdout", { message }),
        onStderr: (message) => writeLog("server", "stderr", { message }, "warn"),
        onExit: (code) => writeLog("utility", "sidecar exited", { code }, "warn"),
      }),
    )
    server = listener
    yield* Deferred.succeed(serverReady, {
      url,
      username: "opencode",
      password,
    })

    if (process.platform === "win32") {
      void wslServers.initialize().catch((error) => logger.error("wsl server initialization failed", error))
    }
    void sandboxes
      .initialize()
      .then(() => {
        // Catch-up for sandboxes that reached ready before the sidecar was
        // listening — the subscribe diff above only sees transitions.
        const sources = sandboxStatsSources()
        if (sources.length > 0) server?.stats(sources)
      })
      .catch((error) => logger.error("sandbox initialization failed", error))

    yield* Effect.promise(() => health.wait).pipe(
      Effect.timeout("30 seconds"),
      Effect.catch((e) =>
        Effect.sync(() => {
          logger.error("sidecar health check failed", e.toString())
        }),
      ),
    )

    logger.log("loading task finished")
  }).pipe(forwardInitializationFailure(serverReady), Effect.forkChild)

  yield* Fiber.await(loadingTask)

  app.on("window-all-closed", () => {
    if (process.platform === "darwin") return
    app.quit()
  })
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length > 0) return
    restoreMainWindows()
  })

  const windows = restoreMainWindows()
  if (windows.length) createMenu(menuDeps)
})

Effect.runFork(main)
