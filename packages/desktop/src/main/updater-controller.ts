import { UPDATER_PREFS_DEFAULT, type UpdaterPrefs, type UpdaterState } from "@opencode-ai/app/updater"

export type { UpdaterPrefs, UpdaterState } from "@opencode-ai/app/updater"

export type UpdaterReadyRecord = { version: string }

export type UpdaterBackend = {
  checkForUpdates(): Promise<{ isUpdateAvailable?: boolean; updateInfo?: { version?: string } } | null | undefined>
  downloadUpdate(): Promise<unknown>
  // Work that can fail loudly, done while the app is still whole: runs before
  // the sidecars are stopped, so a failure leaves a working app.
  prepareInstall?(): Promise<void>
  quitAndInstall(): void | Promise<void>
}

type UpdaterPersistence = {
  get(): UpdaterReadyRecord | undefined | Promise<UpdaterReadyRecord | undefined>
  set(value: UpdaterReadyRecord): void | Promise<void>
  clear(): void | Promise<void>
}

export function createUpdaterController(input: {
  enabled: boolean
  currentVersion: string
  backend: UpdaterBackend
  persistence: UpdaterPersistence
  initialPrefs?: Partial<UpdaterPrefs>
  savePrefs?: (prefs: UpdaterPrefs) => void | Promise<void>
  stop: () => Promise<void>
  log?: (message: string, data?: object) => void
}) {
  let state: UpdaterState = input.enabled ? { status: "idle" } : { status: "disabled" }
  let prefs: UpdaterPrefs = { ...UPDATER_PREFS_DEFAULT, ...input.initialPrefs }
  let pending: Promise<UpdaterState> | undefined
  const listeners = new Set<(state: UpdaterState) => void>()
  const prefsListeners = new Set<(prefs: UpdaterPrefs) => void>()

  const transition = (next: UpdaterState) => {
    input.log?.("updater state changed", { from: state.status, to: next.status })
    state = next
    listeners.forEach((listener) => listener(state))
    return state
  }

  // Shared by an automatic download and one the user asked for, so the two
  // cannot drift on what a finished download leaves behind.
  const fetchUpdate = async (version: string) => {
    transition({ status: "downloading", version })
    await input.backend.downloadUpdate()
    await input.persistence.set({ version })
    return transition({ status: "ready", version })
  }

  const run = (work: () => Promise<UpdaterState>) => {
    pending = work()
      .catch((error) =>
        transition({ status: "error", message: error instanceof Error ? error.message : String(error) }),
      )
      .finally(() => {
        pending = undefined
      })
    return pending
  }

  const check = () => {
    if (!input.enabled) return Promise.resolve(state)
    if (state.status === "ready") return Promise.resolve(state)
    if (pending) return pending

    // An update found but not fetched is re-asked, not remembered: the feed
    // can move on while the user sits on "Later", and a check that returned
    // the known version would hide every release after it until relaunch.
    const known = state.status === "available" ? state.version : undefined
    return run(async () => {
      transition({ status: "checking" })
      const outcome = await input.backend.checkForUpdates().then(
        (result) => ({ result }),
        (error: unknown) => {
          // The timer re-checks every few minutes; a feed that is briefly
          // unreachable must not withdraw an answer the user already has.
          if (known === undefined) throw error
          input.log?.("update check failed; keeping the known update", {
            version: known,
            message: error instanceof Error ? error.message : String(error),
          })
          return { keep: known }
        },
      )
      if ("keep" in outcome) return transition({ status: "available", version: outcome.keep })
      const version = outcome.result?.updateInfo?.version
      if (!outcome.result?.isUpdateAvailable || !version || version === input.currentVersion) {
        await input.persistence.clear()
        return transition({ status: "up-to-date" })
      }
      // Stop at the discovery when the download has not been consented to.
      // The installers are hundreds of megabytes, and the fleet's links are
      // metered — that is the whole reason this setting exists.
      if (!prefs.autoDownload) return transition({ status: "available", version })
      return fetchUpdate(version)
    })
  }

  // The consent step for a download that automatic downloading would have
  // started by itself.
  const download = () => {
    if (state.status !== "available") return Promise.resolve(state)
    if (pending) return pending
    const version = state.version
    return run(() => fetchUpdate(version))
  }

  const install = async () => {
    if (state.status !== "ready") throw new Error("Update is not ready to install")
    const version = state.version
    transition({ status: "installing", version })
    try {
      await input.backend.prepareInstall?.()
      await input.stop()
      await input.backend.quitAndInstall()
      transition({ status: "ready", version })
    } catch (error) {
      // Shown in the update dialog. Reverting to ready instead left the
      // button offering the same failing install with nothing to explain
      // why the app was still running.
      transition({ status: "error", message: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  // "Update now" answered in one call. The dialog that asks is dismissible and
  // the download runs for minutes, so the restart cannot hang off a renderer
  // still being on screen when the bytes land.
  const downloadAndInstall = async () => {
    // A download already running — automatic downloading, or another window's
    // "Update now" — is the same download: join it rather than start a second.
    if (pending) await pending
    // A failed download or install leaves the error state, which carries no
    // version to fetch. Asking the feed again is the only way back, and it
    // lands on available (or, with automatic downloading on, ready) with one.
    if (state.status === "error") await check()
    if (state.status === "available") await download()
    // run() turns a failed download into the error state rather than throwing,
    // so there is nothing to install and the dialog reports what it says.
    if (state.status !== "ready") return state
    await install()
    return state
  }

  return {
    getState: () => state,
    getPrefs: () => prefs,
    subscribe(listener: (state: UpdaterState) => void) {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },
    subscribePrefs(listener: (prefs: UpdaterPrefs) => void) {
      prefsListeners.add(listener)
      listener(prefs)
      return () => prefsListeners.delete(listener)
    },
    // Merged rather than replaced: two windows can each hold a stale copy of
    // the other's setting, and a full write would undo it.
    async setPrefs(next: Partial<UpdaterPrefs>) {
      prefs = { ...prefs, ...next }
      await input.savePrefs?.(prefs)
      input.log?.("updater prefs changed", prefs)
      prefsListeners.forEach((listener) => listener(prefs))
      return prefs
    },
    async start() {
      const ready = await input.persistence.get()
      if (ready?.version === input.currentVersion) await input.persistence.clear()
      // Launch checking is the half of automatic checking the user sees; the
      // timer in index.ts is the other. A check they ask for is never gated.
      if (!prefs.autoCheck) return state
      return check()
    },
    check,
    // Progress from the backend's download events. Only meaningful
    // mid-download: an event that trails in after the download settled must
    // not resurrect the downloading state. Whole percents only — the backend
    // reports every chunk, and each transition is a log line plus an IPC send
    // to every window, so this caps a download at ~100 of them.
    reportDownloadProgress(percent: number) {
      if (state.status !== "downloading") return
      const next = Math.min(100, Math.max(0, Math.floor(percent)))
      if (state.percent === next) return
      transition({ status: "downloading", version: state.version, percent: next })
    },
    download,
    downloadAndInstall,
    install,
  }
}

export type UpdaterController = ReturnType<typeof createUpdaterController>
