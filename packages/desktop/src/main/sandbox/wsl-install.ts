import { spawn } from "node:child_process"
import type { SandboxAvailability } from "@codev/sandbox"
import { WSL_INSTALL_REBOOT_REQUIRED, installWslRuntimeDualPath } from "../wsl/install-bundle"
import { resolveSystem32Command, summarize } from "../wsl/runtime"

// Installing the WSL runtime on behalf of a sandbox. The Code side already
// does this for WSL servers through the same dual path (bundled MSI first,
// Microsoft's installer as the fallback); what is different here is that a
// sandbox needs only the runtime — it imports its own rootfs and mounts its
// own server — so there is no distro step, and that the create-sandbox dialogs
// need something to render while it happens.
//
// State lives in the main process rather than in the dialog: the download is
// hundreds of megabytes on a link measured in tens of KB/s, and closing the
// dialog must not lose track of an install that is still running.
export type WslInstallState =
  | { status: "idle" }
  // totalBytes is 0 when the server sent no content-length; the UI reads that
  // as "size unknown" rather than as a finished download.
  | { status: "downloading"; bytes: number; totalBytes: number }
  | { status: "installing" }
  | { status: "restart-required" }
  | { status: "installed" }
  | { status: "failed"; message: string }

type InstallLogger = {
  log: (message: string, meta?: unknown) => void
  error: (message: string, meta?: unknown) => void
}

// The restart an install that ended in restart-required asks for, offered as a
// button so the user is not sent to the Start menu mid-flow. No /f: without it
// an application with unsaved work gets to hold the restart and Windows shows
// who is holding it, where forcing would discard that work silently. A refusal
// (shutdown policy, an already pending shutdown) rejects so the dialog can say
// so.
export function restartWindows(deps?: { platform?: NodeJS.Platform; spawnImpl?: typeof spawn }) {
  if ((deps?.platform ?? process.platform) !== "win32")
    return Promise.reject(new Error("restarting Windows is only available on Windows"))
  return new Promise<void>((resolve, reject) => {
    const child = (deps?.spawnImpl ?? spawn)(resolveSystem32Command("shutdown.exe"), ["/r", "/t", "0"], {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    })
    let stderr = ""
    child.stderr?.on("data", (chunk) => {
      stderr += chunk
    })
    child.once("error", reject)
    child.once("close", (code) => {
      if (code === 0) return resolve()
      reject(new Error(summarize(stderr) || `shutdown.exe exited ${code}`))
    })
  })
}

export type WslRuntimeInstaller = ReturnType<typeof createWslRuntimeInstaller>

// Takes its platform and its installer rather than reading them, so the
// Windows-only path — the one with a reason to exist — is checkable from a
// machine that is not Windows (same reasoning as workspace.ts).
export function createWslRuntimeInstaller(deps: {
  availability: () => Promise<SandboxAvailability>
  // Taken rather than imported: main/logging.ts reaches for Electron's
  // crashReporter at module load, which no test runner can import.
  logger?: InstallLogger
  platform?: NodeJS.Platform
  install?: typeof installWslRuntimeDualPath
}) {
  let state: WslInstallState = { status: "idle" }
  let abort: AbortController | undefined
  const listeners = new Set<(state: WslInstallState) => void>()
  const logger = deps.logger ?? { log: () => {}, error: () => {} }

  const setState = (next: WslInstallState) => {
    state = next
    for (const listener of listeners) listener(state)
  }

  return {
    getState() {
      return state
    },
    subscribe(listener: (state: WslInstallState) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    // Stops the download. The elevated step is msiexec's to finish — Windows
    // gives nothing to cancel there — so this only bites while bytes are
    // moving, which is the part worth being able to walk away from.
    cancel() {
      abort?.abort()
    },

    async install() {
      if ((deps.platform ?? process.platform) !== "win32") throw new Error("WSL can only be installed on Windows")
      // Single-flight: both create-sandbox dialogs can reach this, and two
      // elevated installs of the same MSI would stack two UAC prompts.
      if (state.status === "downloading" || state.status === "installing") return
      abort = new AbortController()
      setState({ status: "downloading", bytes: 0, totalBytes: 0 })
      logger.log("installing the WSL runtime for the sandbox")
      const result = await (deps.install ?? installWslRuntimeDualPath)(
        {
          signal: abort.signal,
          onProgress: (progress) =>
            setState(
              progress.phase === "installing"
                ? { status: "installing" }
                : { status: "downloading", bytes: progress.bytes, totalBytes: progress.totalBytes },
            ),
        },
        logger,
      ).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))))

      if (result instanceof Error) {
        // A cancelled download is not a failure to report; it puts the dialog
        // back where it was, with the Install button live again.
        if (abort.signal.aborted) {
          setState({ status: "idle" })
          return
        }
        logger.error("WSL install failed", { message: result.message })
        setState({ status: "failed", message: result.message })
        return
      }
      // Re-raised by the elevated script when dism or msiexec answered 3010:
      // VirtualMachinePlatform was just enabled and does not run until Windows
      // restarts. The availability probe below cannot catch this — `wsl
      // --version` answers from the freshly installed MSI before the feature
      // is active — so trusting it here reported "installed" on a machine
      // whose first `wsl --import` could only fail.
      if (result.code === WSL_INSTALL_REBOOT_REQUIRED) {
        logger.log("WSL install finished; Windows must restart before WSL 2 can run")
        setState({ status: "restart-required" })
        return
      }
      if (result.code !== 0) {
        const message = summarize(result.stderr || result.stdout) || `WSL installation failed (exit ${result.code})`
        logger.error("WSL install failed", { code: result.code, message })
        setState({ status: "failed", message })
        return
      }
      // Backstop for the fallback path (`wsl --install`), which reports no
      // reboot signal of its own: ask WSL whether it answers now.
      const availability = await deps.availability()
      logger.log("WSL install finished", { supported: availability.supported })
      setState(availability.supported ? { status: "installed" } : { status: "restart-required" })
    },
  }
}
