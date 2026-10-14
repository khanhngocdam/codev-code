import { contextBridge, ipcRenderer, webUtils } from "electron"
import type { ElectronAPI, GatewaySsoState, SandboxesEvent, WslInstallState, WslServersEvent } from "./types"
import type { UpdaterPrefs, UpdaterState } from "@opencode-ai/app/updater"

const updaterCallbacks = new Set<(state: UpdaterState) => void>()
let updaterState: UpdaterState | undefined
let updaterSubscription: Promise<void> | undefined
const updaterHandler = (_: unknown, state: UpdaterState) => {
  updaterState = state
  updaterCallbacks.forEach((callback) => callback(state))
}

const api: ElectronAPI = {
  killSidecar: () => ipcRenderer.invoke("kill-sidecar"),
  installCli: () => ipcRenderer.invoke("install-cli"),
  awaitInitialization: () => ipcRenderer.invoke("await-initialization"),
  localServerHealth: () => ipcRenderer.invoke("local-server-health"),
  localServerProtocol: () => ipcRenderer.invoke("local-server-protocol"),
  wslServers: {
    getState: () => ipcRenderer.invoke("wsl-servers-get-state"),
    subscribe: (cb) => {
      const handler = (_: unknown, event: WslServersEvent) => cb(event)
      ipcRenderer.on("wsl-servers-event", handler)
      void ipcRenderer.invoke("wsl-servers-subscribe")
      return () => {
        ipcRenderer.removeListener("wsl-servers-event", handler)
        void ipcRenderer.invoke("wsl-servers-unsubscribe")
      }
    },
    probeRuntime: () => ipcRenderer.invoke("wsl-servers-probe-runtime"),
    refreshDistros: () => ipcRenderer.invoke("wsl-servers-refresh-distros"),
    installWsl: () => ipcRenderer.invoke("wsl-servers-install-wsl"),
    installDistro: (name) => ipcRenderer.invoke("wsl-servers-install-distro", name),
    probeAddable: (distros) => ipcRenderer.invoke("wsl-servers-probe-addable", distros),
    installCodev: (name) => ipcRenderer.invoke("wsl-servers-install-codev", name),
    openTerminal: (name) => ipcRenderer.invoke("wsl-servers-open-terminal", name),
    addServer: (distro) => ipcRenderer.invoke("wsl-servers-add", distro),
    removeServer: (id) => ipcRenderer.invoke("wsl-servers-remove", id),
    startServer: (id) => ipcRenderer.invoke("wsl-servers-start", id),
  },
  sandboxes: {
    getState: () => ipcRenderer.invoke("sandbox-get-state"),
    subscribe: (cb) => {
      const handler = (_: unknown, event: SandboxesEvent) => cb(event)
      ipcRenderer.on("sandbox-event", handler)
      void ipcRenderer.invoke("sandbox-subscribe")
      return () => {
        ipcRenderer.removeListener("sandbox-event", handler)
        void ipcRenderer.invoke("sandbox-unsubscribe")
      }
    },
    availability: () => ipcRenderer.invoke("sandbox-availability"),
    installWsl: () => ipcRenderer.invoke("sandbox-wsl-install"),
    cancelWslInstall: () => ipcRenderer.invoke("sandbox-wsl-install-cancel"),
    restartWindows: () => ipcRenderer.invoke("sandbox-wsl-restart"),
    wslInstallState: () => ipcRenderer.invoke("sandbox-wsl-install-state"),
    subscribeWslInstall: (cb) => {
      const handler = (_: unknown, state: WslInstallState) => cb(state)
      ipcRenderer.on("sandbox-wsl-install-event", handler)
      void ipcRenderer.invoke("sandbox-wsl-install-subscribe")
      return () => {
        ipcRenderer.removeListener("sandbox-wsl-install-event", handler)
        void ipcRenderer.invoke("sandbox-wsl-install-unsubscribe")
      }
    },
    add: (name, projectDir, resources, imagePath) =>
      ipcRenderer.invoke("sandbox-add", name, projectDir, resources, imagePath),
    addDefault: (imagePath) => ipcRenderer.invoke("sandbox-add-default", imagePath),
    inspectImage: (path) => ipcRenderer.invoke("sandbox-inspect-image", path),
    cancel: (name) => ipcRenderer.invoke("sandbox-cancel", name),
    cancelDefault: () => ipcRenderer.invoke("sandbox-cancel-default"),
    remove: (id) => ipcRenderer.invoke("sandbox-remove", id),
    reset: (id) => ipcRenderer.invoke("sandbox-reset", id),
    start: (id) => ipcRenderer.invoke("sandbox-start", id),
    stop: (id) => ipcRenderer.invoke("sandbox-stop", id),
    updateMounts: (id, mounts) => ipcRenderer.invoke("sandbox-update-mounts", id, mounts),
  },
  gatewaySso: {
    getState: () => ipcRenderer.invoke("gateway-sso-get-state"),
    subscribe: (cb) => {
      const handler = (_: unknown, state: GatewaySsoState) => cb(state)
      ipcRenderer.on("gateway-sso-event", handler)
      void ipcRenderer.invoke("gateway-sso-subscribe")
      return () => {
        ipcRenderer.removeListener("gateway-sso-event", handler)
        void ipcRenderer.invoke("gateway-sso-unsubscribe")
      }
    },
    startLogin: () => ipcRenderer.invoke("gateway-sso-start-login"),
    submitCode: (pasted) => ipcRenderer.invoke("gateway-sso-submit-code", pasted),
    cancelLogin: () => ipcRenderer.invoke("gateway-sso-cancel-login"),
    fetchSetup: () => ipcRenderer.invoke("gateway-sso-fetch-setup"),
    setManualApiKey: (apiKey) => ipcRenderer.invoke("gateway-sso-set-manual-api-key", apiKey),
    fetchModels: () => ipcRenderer.invoke("gateway-sso-fetch-models"),
    ensureKey: () => ipcRenderer.invoke("gateway-sso-ensure-key"),
    consumeSignInNudge: () => ipcRenderer.invoke("gateway-sso-consume-signin-nudge"),
    complete: (model) => ipcRenderer.invoke("gateway-sso-complete", model),
    getAccount: () => ipcRenderer.invoke("gateway-sso-get-account"),
    logout: () => ipcRenderer.invoke("gateway-sso-logout"),
  },
  updater: {
    subscribe: async (cb) => {
      updaterCallbacks.add(cb)
      if (updaterState) cb(updaterState)
      if (!updaterSubscription) {
        ipcRenderer.on("updater-state", updaterHandler)
        updaterSubscription = ipcRenderer.invoke("updater-subscribe")
      }
      await updaterSubscription
      return () => {
        updaterCallbacks.delete(cb)
        if (updaterCallbacks.size > 0) return
        ipcRenderer.removeListener("updater-state", updaterHandler)
        updaterSubscription = undefined
        void ipcRenderer.invoke("updater-unsubscribe")
      }
    },
    check: () => ipcRenderer.invoke("updater-check"),
    download: () => ipcRenderer.invoke("updater-download"),
    downloadAndInstall: () => ipcRenderer.invoke("updater-download-install"),
    install: () => ipcRenderer.invoke("updater-install"),
    setPrefs: (next) => ipcRenderer.invoke("updater-set-prefs", next),
    subscribePrefs: (cb) => {
      const handler = (_: unknown, prefs: UpdaterPrefs) => cb(prefs)
      ipcRenderer.on("updater-prefs", handler)
      return () => ipcRenderer.removeListener("updater-prefs", handler)
    },
  },
  consumeInitialDeepLinks: () => ipcRenderer.invoke("consume-initial-deep-links"),
  getDefaultServerUrl: () => ipcRenderer.invoke("get-default-server-url"),
  setDefaultServerUrl: (url) => ipcRenderer.invoke("set-default-server-url", url),
  isFirstLaunchOnboardingPending: () => ipcRenderer.invoke("is-first-launch-onboarding-pending"),
  finishFirstLaunchOnboarding: (createDefaultProject) =>
    ipcRenderer.invoke("finish-first-launch-onboarding", createDefaultProject),
  isOldLayoutEligible: () => ipcRenderer.invoke("is-old-layout-eligible"),
  getDisplayBackend: () => ipcRenderer.invoke("get-display-backend"),
  setDisplayBackend: (backend) => ipcRenderer.invoke("set-display-backend", backend),
  checkAppExists: (appName) => ipcRenderer.invoke("check-app-exists", appName),
  resolveAppPath: (appName) => ipcRenderer.invoke("resolve-app-path", appName),
  storeGet: (name, key) => ipcRenderer.invoke("store-get", name, key),
  storeSet: (name, key, value) => ipcRenderer.invoke("store-set", name, key, value),
  storeDelete: (name, key) => ipcRenderer.invoke("store-delete", name, key),
  storeClear: (name) => ipcRenderer.invoke("store-clear", name),
  storeKeys: (name) => ipcRenderer.invoke("store-keys", name),
  storeLength: (name) => ipcRenderer.invoke("store-length", name),
  draftGet: (key) => ipcRenderer.invoke("draft-get", key),
  draftSet: (key, value) => ipcRenderer.invoke("draft-set", key, value),
  draftDelete: (key) => ipcRenderer.invoke("draft-delete", key),
  draftBlobPut: (data) => ipcRenderer.invoke("draft-blob-put", data),
  draftBlobGet: (id) => ipcRenderer.invoke("draft-blob-get", id),

  getWindowID: () => ipcRenderer.invoke("get-window-id"),
  onMenuCommand: (cb) => {
    const handler = (_: unknown, id: string) => cb(id)
    ipcRenderer.on("menu-command", handler)
    return () => ipcRenderer.removeListener("menu-command", handler)
  },
  onDeepLink: (cb) => {
    const handler = (_: unknown, urls: string[]) => cb(urls)
    ipcRenderer.on("deep-link", handler)
    return () => ipcRenderer.removeListener("deep-link", handler)
  },

  openDirectoryPicker: (opts) => ipcRenderer.invoke("open-directory-picker", opts),
  openFilePicker: (opts) => ipcRenderer.invoke("open-file-picker", opts),
  openFilePathPicker: (opts) => ipcRenderer.invoke("open-file-path-picker", opts),
  readPickedFile: (token, path) => ipcRenderer.invoke("read-picked-file", token, path),
  releasePickedFiles: (token) => ipcRenderer.invoke("release-picked-files", token),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  saveFilePicker: (opts) => ipcRenderer.invoke("save-file-picker", opts),
  openExternal: (url) => ipcRenderer.send("open-external", url),
  openLocalFile: (url) => ipcRenderer.send("open-local-file", url),
  openPath: (path, app) => ipcRenderer.invoke("open-path", path, app),
  revealPath: (path) => ipcRenderer.invoke("reveal-path", path),
  readClipboardImage: () => ipcRenderer.invoke("read-clipboard-image"),
  getWindowFocused: () => ipcRenderer.invoke("get-window-focused"),
  getWindowFullscreen: () => ipcRenderer.invoke("get-window-fullscreen"),
  onWindowFullscreenChanged: (cb) => {
    const handler = (_: unknown, fullscreen: boolean) => cb(fullscreen)
    ipcRenderer.on("window-fullscreen-changed", handler)
    return () => ipcRenderer.removeListener("window-fullscreen-changed", handler)
  },
  setWindowFocus: () => ipcRenderer.invoke("set-window-focus"),
  showWindow: () => ipcRenderer.invoke("show-window"),
  relaunch: () => ipcRenderer.send("relaunch"),
  getZoomFactor: () => ipcRenderer.invoke("get-zoom-factor"),
  setZoomFactor: (factor) => ipcRenderer.invoke("set-zoom-factor", factor),
  getPinchZoomEnabled: () => ipcRenderer.invoke("get-pinch-zoom-enabled"),
  setPinchZoomEnabled: (enabled) => ipcRenderer.invoke("set-pinch-zoom-enabled", enabled),
  onPinchZoomEnabledChanged: (cb) => {
    const handler = (_: unknown, enabled: boolean) => cb(enabled)
    ipcRenderer.on("pinch-zoom-enabled-changed", handler)
    return () => ipcRenderer.removeListener("pinch-zoom-enabled-changed", handler)
  },
  onZoomFactorChanged: (cb) => {
    const handler = (_: unknown, factor: number) => cb(factor)
    ipcRenderer.on("zoom-factor-changed", handler)
    return () => ipcRenderer.removeListener("zoom-factor-changed", handler)
  },
  setTitlebar: (theme) => ipcRenderer.invoke("set-titlebar", theme),
  runDesktopMenuAction: (action) => ipcRenderer.invoke("run-desktop-menu-action", action),
  setBackgroundColor: (color: string) => ipcRenderer.invoke("set-background-color", color),
  exportDebugLogs: () => ipcRenderer.invoke("export-debug-logs"),
  setForceFocus: (enabled) => ipcRenderer.invoke("set-force-focus", enabled),
  recordFatalRendererError: (error) => ipcRenderer.invoke("record-fatal-renderer-error", error),
  setNativeTranslations: (bundle) => ipcRenderer.invoke("set-native-translations", bundle),
}

contextBridge.exposeInMainWorld("api", api)
