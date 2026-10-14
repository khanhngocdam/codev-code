import { describe, expect, test } from "bun:test"
import {
  createUpdaterController,
  type UpdaterBackend,
  type UpdaterPrefs,
  type UpdaterReadyRecord,
} from "./updater-controller"

function setup(input?: {
  currentVersion?: string
  ready?: UpdaterReadyRecord
  prefs?: Partial<UpdaterPrefs>
  download?: () => Promise<void>
  // What the feed answers, mutable so a test can move it between checks.
  feed?: { version: string; fail?: Error }
}) {
  const calls: string[] = []
  const backend: UpdaterBackend = {
    async checkForUpdates() {
      calls.push("check")
      if (input?.feed?.fail) throw input.feed.fail
      const version = input?.feed?.version ?? "2.0.0"
      return { isUpdateAvailable: version !== (input?.currentVersion ?? "1.0.0"), updateInfo: { version } }
    },
    async downloadUpdate() {
      calls.push("download")
      await input?.download?.()
    },
    quitAndInstall() {
      calls.push("install")
    },
  }
  let ready = input?.ready
  let saved: UpdaterPrefs | undefined
  const controller = createUpdaterController({
    enabled: true,
    currentVersion: input?.currentVersion ?? "1.0.0",
    backend,
    initialPrefs: input?.prefs,
    savePrefs: (prefs) => {
      saved = prefs
    },
    persistence: {
      get: () => ready,
      set: (value) => {
        ready = value
      },
      clear: () => {
        ready = undefined
      },
    },
    stop: async () => {
      calls.push("stop")
    },
  })
  return { controller, calls, getReady: () => ready, getSavedPrefs: () => saved }
}

describe("updater controller", () => {
  test("checks, downloads, persists, and publishes one authoritative ready state", async () => {
    const app = setup({ prefs: { autoDownload: true } })
    const states: ReturnType<typeof app.controller.getState>[] = []
    app.controller.subscribe((state) => states.push(state))

    await app.controller.start()

    expect(app.calls).toEqual(["check", "download"])
    expect(app.getReady()).toEqual({ version: "2.0.0" })
    expect(states.map((state) => state.status)).toEqual(["idle", "checking", "downloading", "ready"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("revalidates a persisted target through the updater cache on launch", async () => {
    const app = setup({ ready: { version: "2.0.0" }, prefs: { autoDownload: true } })

    await app.controller.start()

    expect(app.calls).toEqual(["check", "download"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("clears a target already installed before checking", async () => {
    const app = setup({ currentVersion: "2.0.0", ready: { version: "2.0.0" } })

    await app.controller.start()

    expect(app.getReady()).toBeUndefined()
    expect(app.calls).toEqual(["check"])
  })

  test("coalesces concurrent checks", async () => {
    const app = setup({ prefs: { autoDownload: true } })

    await Promise.all([app.controller.check(), app.controller.check(), app.controller.check()])

    expect(app.calls).toEqual(["check", "download"])
  })

  test("returns to ready when quitAndInstall returns without exiting", async () => {
    const app = setup({ prefs: { autoDownload: true } })
    await app.controller.start()

    await app.controller.install()

    expect(app.calls).toEqual(["check", "download", "stop", "install"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("reports an error when installation cannot start", async () => {
    const failed = createUpdaterController({
      enabled: true,
      currentVersion: "1.0.0",
      backend: {
        checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: "2.0.0" } }),
        downloadUpdate: async () => {},
        quitAndInstall() {},
      },
      persistence: { get: () => undefined, set() {}, clear() {} },
      initialPrefs: { autoDownload: true },
      stop: async () => {
        throw new Error("stop failed")
      },
    })
    await failed.start()

    await expect(failed.install()).rejects.toThrow("stop failed")
    expect(failed.getState()).toEqual({ status: "error", message: "stop failed" })
  })

  test("prepares the install before stopping the sidecars", async () => {
    const calls: string[] = []
    const controller = createUpdaterController({
      enabled: true,
      currentVersion: "1.0.0",
      backend: {
        checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: "2.0.0" } }),
        downloadUpdate: async () => {},
        prepareInstall: async () => {
          calls.push("prepare")
        },
        quitAndInstall: async () => {
          calls.push("install")
        },
      },
      persistence: { get: () => undefined, set() {}, clear() {} },
      initialPrefs: { autoDownload: true },
      stop: async () => {
        calls.push("stop")
      },
    })
    await controller.start()

    await controller.install()

    expect(calls).toEqual(["prepare", "stop", "install"])
  })

  // The sidecars are what a failed preparation must not have touched: the
  // app keeps working, and the dialog shows what went wrong.
  test("a failed preparation leaves the sidecars running and reports the error", async () => {
    const calls: string[] = []
    const controller = createUpdaterController({
      enabled: true,
      currentVersion: "1.0.0",
      backend: {
        checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: "2.0.0" } }),
        downloadUpdate: async () => {},
        prepareInstall: async () => {
          throw new Error("No application bundle found in update.zip")
        },
        quitAndInstall: () => {
          calls.push("install")
        },
      },
      persistence: { get: () => undefined, set() {}, clear() {} },
      initialPrefs: { autoDownload: true },
      stop: async () => {
        calls.push("stop")
      },
    })
    await controller.start()

    await expect(controller.install()).rejects.toThrow("No application bundle")
    expect(calls).toEqual([])
    expect(controller.getState()).toEqual({ status: "error", message: "No application bundle found in update.zip" })
  })

  // The update prompt announces before it spends anything, which it can only
  // do if the launch check runs and then stops at the discovery.
  test("checks automatically but waits to be told before downloading by default", async () => {
    const app = setup()
    await app.controller.start()
    expect(app.controller.getPrefs()).toEqual({ autoCheck: true, autoDownload: false })
    expect(app.calls).toEqual(["check"])
    expect(app.controller.getState()).toEqual({ status: "available", version: "2.0.0" })
  })

  test("automatic checking off skips the launch check but not a manual one", async () => {
    const app = setup({ prefs: { autoCheck: false } })

    await app.controller.start()
    expect(app.calls).toEqual([])
    expect(app.controller.getState()).toEqual({ status: "idle" })

    // "Check now" is the user asking, which this setting never gates.
    await app.controller.check()
    expect(app.calls).toEqual(["check"])
  })

  test("automatic downloading off stops at available and waits to be told", async () => {
    const app = setup({ prefs: { autoDownload: false } })
    const states: ReturnType<typeof app.controller.getState>[] = []
    app.controller.subscribe((state) => states.push(state))

    await app.controller.start()
    expect(app.calls).toEqual(["check"])
    expect(app.controller.getState()).toEqual({ status: "available", version: "2.0.0" })
    // Nothing is on disk yet, so nothing may claim to be ready.
    expect(app.getReady()).toBeUndefined()

    await app.controller.download()
    expect(app.calls).toEqual(["check", "download"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
    expect(app.getReady()).toEqual({ version: "2.0.0" })
    expect(states.map((state) => state.status)).toEqual(["idle", "checking", "available", "downloading", "ready"])
  })

  // The feed keeps moving while the user sits on "Later": the 10-minute timer
  // has to be able to find the release after the one they declined.
  test("a further check while an update is available picks up a newer version", async () => {
    const feed = { version: "2.0.0" }
    const app = setup({ prefs: { autoDownload: false }, feed })
    await app.controller.start()
    expect(app.controller.getState()).toEqual({ status: "available", version: "2.0.0" })

    feed.version = "2.1.0"
    await app.controller.check()
    expect(app.calls).toEqual(["check", "check"])
    expect(app.controller.getState()).toEqual({ status: "available", version: "2.1.0" })
  })

  test("a re-check that fails keeps the update the user already knows about", async () => {
    const feed: { version: string; fail?: Error } = { version: "2.0.0" }
    const app = setup({ prefs: { autoDownload: false }, feed })
    await app.controller.start()

    feed.fail = new Error("feed unreachable")
    expect(await app.controller.check()).toEqual({ status: "available", version: "2.0.0" })

    // A failed first check has no answer to keep.
    const fresh = setup({ feed })
    expect((await fresh.controller.check()).status).toBe("error")
  })

  test("a re-check that finds the update withdrawn ends up up-to-date", async () => {
    const feed = { version: "2.0.0" }
    const app = setup({ prefs: { autoDownload: false }, feed })
    await app.controller.start()

    feed.version = "1.0.0"
    expect(await app.controller.check()).toEqual({ status: "up-to-date" })
  })

  test("downloading is only possible from available", async () => {
    const app = setup({ prefs: { autoDownload: false } })
    expect((await app.controller.download()).status).toBe("idle")
    expect(app.calls).toEqual([])
  })

  // "Update now" in the update prompt: the user consents once and the app is
  // expected to come back up on the new version by itself.
  test("update now downloads and installs in one call", async () => {
    const app = setup()
    const states: ReturnType<typeof app.controller.getState>[] = []
    await app.controller.start()
    app.controller.subscribe((state) => states.push(state))

    await app.controller.downloadAndInstall()

    expect(app.calls).toEqual(["check", "download", "stop", "install"])
    expect(states.map((state) => state.status)).toEqual(["available", "downloading", "ready", "installing", "ready"])
  })

  test("update now installs an update already on disk instead of fetching it twice", async () => {
    const app = setup({ prefs: { autoDownload: true } })
    await app.controller.start()

    await app.controller.downloadAndInstall()

    expect(app.calls).toEqual(["check", "download", "stop", "install"])
  })

  // Automatic downloading is on, so the prompt opens on a download already in
  // flight. Consenting there must ride that download rather than start another.
  test("update now joins a download already running", async () => {
    let release!: () => void
    const app = setup({
      prefs: { autoDownload: true },
      download: () => new Promise((resolve) => (release = resolve)),
    })

    const checking = app.controller.check()
    await Bun.sleep(0)
    expect(app.controller.getState()).toEqual({ status: "downloading", version: "2.0.0" })

    const updating = app.controller.downloadAndInstall()
    release()
    await Promise.all([checking, updating])

    expect(app.calls).toEqual(["check", "download", "stop", "install"])
  })

  test("update now stops at a failed download rather than installing nothing", async () => {
    const app = setup({
      download: async () => {
        throw new Error("network is down")
      },
    })
    await app.controller.start()

    expect(await app.controller.downloadAndInstall()).toEqual({ status: "error", message: "network is down" })
    expect(app.calls).toEqual(["check", "download"])
  })

  // The error state has no version to fetch, so the retry the dialog offers has
  // to go back to the feed or the button does nothing at all.
  test("update now retries from the error state by checking again", async () => {
    let fail = true
    const app = setup({
      download: async () => {
        if (!fail) return
        fail = false
        throw new Error("network is down")
      },
    })
    await app.controller.start()
    await app.controller.downloadAndInstall()
    expect(app.controller.getState().status).toBe("error")

    await app.controller.downloadAndInstall()

    expect(app.calls).toEqual(["check", "download", "check", "download", "stop", "install"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("progress rides the downloading state in whole percents and dies with it", async () => {
    let release!: () => void
    const app = setup({
      prefs: { autoDownload: true },
      download: () => new Promise((resolve) => (release = resolve)),
    })

    const pending = app.controller.check()
    await Bun.sleep(0)
    expect(app.controller.getState()).toEqual({ status: "downloading", version: "2.0.0" })

    app.controller.reportDownloadProgress(41.9)
    expect(app.controller.getState()).toEqual({ status: "downloading", version: "2.0.0", percent: 41 })

    // Chunk-level events inside the same whole percent must not fan out to
    // every window again.
    const states: ReturnType<typeof app.controller.getState>[] = []
    const off = app.controller.subscribe((state) => states.push(state))
    app.controller.reportDownloadProgress(41.99)
    expect(states.length).toBe(1)
    off()

    release()
    await pending
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })

    // A trailing event after the download settled must not resurrect it.
    app.controller.reportDownloadProgress(100)
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("prefs merge, persist, and reach subscribers", async () => {
    const app = setup()
    const seen: UpdaterPrefs[] = []
    app.controller.subscribePrefs((prefs) => seen.push(prefs))

    await app.controller.setPrefs({ autoDownload: true })

    expect(app.controller.getPrefs()).toEqual({ autoCheck: true, autoDownload: true })
    expect(app.getSavedPrefs()).toEqual({ autoCheck: true, autoDownload: true })
    // Replayed on attach, then the change: a second window must not have to
    // ask for the value it just missed.
    expect(seen).toEqual([
      { autoCheck: true, autoDownload: false },
      { autoCheck: true, autoDownload: true },
    ])
  })
})
