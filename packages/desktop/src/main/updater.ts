import { join } from "node:path"
import { app, dialog } from "electron"
import pkg from "electron-updater"
import { UPDATER_ENABLED } from "./constants"
import { createUpdaterController, type UpdaterReadyRecord } from "./updater-controller"
import { getLogger } from "./logging"
import { appBundlePath, readCodeSignature, stageMacUpdate, swapMacUpdate } from "./mac-update"
import { getStore } from "./store"
import { setAppQuitting } from "./windows"
import { nativeT } from "./native-translations"

const { autoUpdater } = pkg
const key = "ready"
const prefsKey = "prefs"

export function setupAutoUpdater(stop: () => Promise<void>) {
  const logger = getLogger()
  autoUpdater.logger = logger
  autoUpdater.channel = "latest"
  autoUpdater.allowPrerelease = false
  // The feed is a mutable bucket rather than an immutable GitHub release, so a
  // stale or re-uploaded latest.yml would otherwise downgrade every client.
  autoUpdater.allowDowngrade = false
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  logger.log("auto updater configured", {
    channel: autoUpdater.channel,
    allowPrerelease: autoUpdater.allowPrerelease,
    allowDowngrade: autoUpdater.allowDowngrade,
    currentVersion: app.getVersion(),
  })

  const store = getStore("codev.updater")
  // Same store as the ready record: one file for everything the updater
  // remembers between launches.
  const readPrefs = () => {
    const value = store.get(prefsKey)
    if (!value || typeof value !== "object") return undefined
    const record = value as Record<string, unknown>
    return {
      ...(typeof record.autoCheck === "boolean" ? { autoCheck: record.autoCheck } : {}),
      ...(typeof record.autoDownload === "boolean" ? { autoDownload: record.autoDownload } : {}),
    }
  }
  // Fork: the zip electron-updater fetched and verified, remembered for the
  // unsigned-macOS install path below. Set again on every launch — a cached
  // download re-emits the event once its checksum is re-verified.
  let downloaded: string | undefined
  autoUpdater.on("update-downloaded", (event) => {
    downloaded = event.downloadedFile
  })
  // Fork: the bundle staged beside the installed app by prepareInstall,
  // consumed by quitAndInstall. Only ever set on macOS builds Squirrel.Mac
  // cannot install (see mac-update.ts).
  let staged: { app: string; path: string; zip: string } | undefined
  const controller = createUpdaterController({
    enabled: UPDATER_ENABLED,
    initialPrefs: readPrefs(),
    savePrefs: (prefs) => store.set(prefsKey, prefs),
    currentVersion: app.getVersion(),
    backend: {
      checkForUpdates: () => autoUpdater.checkForUpdates(),
      downloadUpdate: () => autoUpdater.downloadUpdate(),
      prepareInstall:
        process.platform === "darwin"
          ? async () => {
              const bundle = appBundlePath()
              const signature = await readCodeSignature(bundle)
              // Squirrel.Mac validates the update against the running app's
              // designated requirement, which only a real identity provides.
              // A signed build takes the normal path; anything else would
              // fail inside ShipIt with "code object is not signed at all".
              if (signature === "signed") return
              if (!downloaded) throw new Error(nativeT("desktop.updater.error.downloadMissing"))
              logger.log("staging update outside Squirrel.Mac", { signature, bundle, zip: downloaded })
              const path = await stageMacUpdate({ zip: downloaded, app: bundle })
              staged = { app: bundle, path, zip: downloaded }
            }
          : undefined,
      quitAndInstall: () => {
        // quitAndInstall closes all windows before emitting before-quit, so
        // flag the quit first to keep window ids persisted for restore.
        setAppQuitting()
        if (staged) {
          const pending = staged
          staged = undefined
          swapMacUpdate({
            app: pending.app,
            staged: pending.path,
            zip: pending.zip,
            pid: process.pid,
            log: join(app.getPath("userData"), "logs", "update-install.log"),
          })
          logger.log("update swap scheduled; quitting", { bundle: pending.app })
          app.quit()
          return
        }
        try {
          // Silent, and relaunch afterwards. The installer is assisted
          // (oneClick: false, so users can choose where to install), which
          // without /S would walk every update through the full wizard —
          // install mode, directory, finish — for a location the user already
          // chose. isSilent passes /S; the installer then reuses the recorded
          // InstallLocation. isForceRunAfter is only honoured when isSilent is
          // set (BaseUpdater.quitAndInstall), so both are needed to come back
          // up after an update.
          autoUpdater.quitAndInstall(true, true)
        } catch (error) {
          // The install failed and the app keeps running; clear the flag so
          // deliberate window closes prune ids again.
          setAppQuitting(false)
          throw error
        }
      },
    },
    persistence: {
      get() {
        const value = store.get(key)
        if (!value || typeof value !== "object" || !("version" in value) || typeof value.version !== "string") return
        return { version: value.version } satisfies UpdaterReadyRecord
      },
      set: (value) => store.set(key, value),
      clear: () => store.delete(key),
    },
    stop,
    log: (message, data) => logger.log(message, data),
  })
  // The installers are hundreds of megabytes and the fleet's links are
  // metered, so a download can sit at "Downloading..." for many minutes; the
  // percent rides the existing updater-state broadcast to every window.
  autoUpdater.on("download-progress", (progress) => controller.reportDownloadProgress(progress.percent))
  return controller
}

// Fork: every dialog names the version the user is on, and the one they would
// move to — the whole question "Check for Updates..." is asked to answer, which
// a bare "You're up to date." left the user to take on faith. Strings come from
// the app dictionaries (see i18n.ts): these run in the main process, so they
// have no renderer i18n of their own.
export async function showUpdaterDialog(controller: ReturnType<typeof setupAutoUpdater>, alertOnFail: boolean) {
  const state = await controller.check()
  const current = app.getVersion()

  if (state.status === "error") {
    if (!alertOnFail) return
    await dialog.showMessageBox({
      type: "error",
      title: nativeT("desktop.updater.dialog.checkFailed.title"),
      message: nativeT("desktop.updater.dialog.checkFailed.message"),
      detail: nativeT("desktop.updater.dialog.checkFailed.detail", { version: current }),
    })
    return
  }
  if (state.status === "up-to-date") {
    if (!alertOnFail) return
    await dialog.showMessageBox({
      type: "info",
      title: nativeT("desktop.updater.dialog.upToDate.title"),
      message: nativeT("desktop.updater.dialog.upToDate.message"),
      detail: nativeT("desktop.updater.dialog.upToDate.detail", { version: current }),
    })
    return
  }
  // Found but not fetched, which is where a check stops by default. Silent
  // until now: the one state that exists for the user to consent to the update
  // had no dialog to consent in.
  if (state.status === "available") {
    const response = await dialog.showMessageBox({
      type: "info",
      title: nativeT("desktop.updater.dialog.available.title"),
      message: nativeT("desktop.updater.dialog.available.message", { version: state.version }),
      detail: nativeT("desktop.updater.dialog.available.detail", { current }),
      buttons: [nativeT("desktop.updater.dialog.updateNow"), nativeT("desktop.updater.dialog.later")],
      defaultId: 0,
      cancelId: 1,
    })
    // Fire and forget, and the whole update rather than just the fetch: the
    // menu asks the same question the launch prompt does, so it has to mean
    // the same thing. The renderer shows the progress while it runs.
    if (response.response === 0) void controller.downloadAndInstall()
    return
  }
  if (state.status !== "ready") return

  const response = await dialog.showMessageBox({
    type: "info",
    title: nativeT("desktop.updater.dialog.ready.title"),
    message: nativeT("desktop.updater.dialog.ready.message", { version: state.version }),
    detail: nativeT("desktop.updater.dialog.ready.detail", { current }),
    buttons: [nativeT("desktop.updater.dialog.restart"), nativeT("desktop.updater.dialog.later")],
    defaultId: 0,
    cancelId: 1,
  })
  if (response.response === 0) await controller.install()
}
