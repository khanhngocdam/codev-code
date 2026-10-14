import { stat } from "node:fs/promises"
import { app, ipcMain } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import {
  inspectSandboxImage,
  sandboxResourcesValid,
  sandboxServerId,
  validateMountPaths,
  validateSandboxImage,
} from "@codev/sandbox"
import type { MountValidationError, SandboxImageInspection } from "@codev/sandbox"
import type { DesktopSandboxController } from "./controller"
import { DEFAULT_SANDBOX_NAME, createSandboxWorkspaces } from "./workspace"
import { createWslRuntimeInstaller, restartWindows } from "./wsl-install"
import { write } from "../logging"

// Unlike the WSL channels there is no unavailable-stub variant: the controller
// exists on every platform, and availability() carries the unsupported message
// (or the warn-never-block Windows warnings) to the renderer.
export function registerSandboxIpcHandlers(controller: DesktopSandboxController) {
  const workspaces = createSandboxWorkspaces({
    platform: process.platform,
    localAppData: process.env.LOCALAPPDATA,
    userData: app.getPath("userData"),
    appName: app.getName(),
  })
  // Availability is what the installer reports against: a finished install
  // that still needs a reboot leaves WSL unusable, and this is the same probe
  // the dialogs gate on.
  const wslInstall = createWslRuntimeInstaller({
    availability: () => controller.availability(),
    logger: {
      log: (message, meta) => write("sandbox", message, meta as Record<string, unknown>),
      error: (message, meta) => write("sandbox", message, meta as Record<string, unknown>, "error"),
    },
  })
  const subscriptions = new Map<number, () => void>()
  const unsubscribe = (id: number) => {
    const off = subscriptions.get(id)
    if (!off) return
    off()
    subscriptions.delete(id)
  }
  const wslInstallSubscriptions = new Map<number, () => void>()
  const unsubscribeWslInstall = (id: number) => {
    const off = wslInstallSubscriptions.get(id)
    if (!off) return
    off()
    wslInstallSubscriptions.delete(id)
  }

  app.once("will-quit", () => {
    subscriptions.forEach((off) => off())
    subscriptions.clear()
    wslInstallSubscriptions.forEach((off) => off())
    wslInstallSubscriptions.clear()
  })

  ipcMain.handle("sandbox-subscribe", (event) => {
    const id = event.sender.id
    if (subscriptions.has(id)) return
    subscriptions.set(
      id,
      controller.subscribe((payload) => {
        if (event.sender.isDestroyed()) {
          unsubscribe(id)
          return
        }
        event.sender.send("sandbox-event", payload)
      }),
    )
    event.sender.once("destroyed", () => unsubscribe(id))
  })
  ipcMain.handle("sandbox-unsubscribe", (event) => unsubscribe(event.sender.id))
  ipcMain.handle("sandbox-get-state", () => controller.getState())
  ipcMain.handle("sandbox-availability", () => controller.availability())
  // Its own channel set rather than a second event type on sandbox-event: this
  // is platform state, not sandbox state, and it exists before any sandbox
  // does.
  ipcMain.handle("sandbox-wsl-install-subscribe", (event) => {
    const id = event.sender.id
    if (wslInstallSubscriptions.has(id)) return
    wslInstallSubscriptions.set(
      id,
      wslInstall.subscribe((state) => {
        if (event.sender.isDestroyed()) {
          unsubscribeWslInstall(id)
          return
        }
        event.sender.send("sandbox-wsl-install-event", state)
      }),
    )
    event.sender.once("destroyed", () => unsubscribeWslInstall(id))
  })
  ipcMain.handle("sandbox-wsl-install-unsubscribe", (event) => unsubscribeWslInstall(event.sender.id))
  ipcMain.handle("sandbox-wsl-install-state", () => wslInstall.getState())
  ipcMain.handle("sandbox-wsl-install", () => wslInstall.install())
  ipcMain.handle("sandbox-wsl-install-cancel", () => wslInstall.cancel())
  // The restart a restart-required install asks for. The renderer confirms
  // before invoking; here there is nothing further to gate on.
  ipcMain.handle("sandbox-wsl-restart", () => restartWindows())
  // Inspects a candidate image so the dialog can report the problem while the
  // user is still filling the form. Returns the same problem shape the add
  // path enforces, so the two can never disagree about what is acceptable.
  ipcMain.handle("sandbox-inspect-image", async (_event: IpcMainInvokeEvent, path: unknown) =>
    sandboxImageProblem(controller, await inspectSandboxImage(requireSandboxIpcString("image path", path))),
  )
  ipcMain.handle(
    "sandbox-add",
    async (_event: IpcMainInvokeEvent, name: unknown, projectDir: unknown, resources: unknown, image: unknown) => {
      const backend = controller.backend
      if (!backend) throw new Error(`sandboxes are not supported on ${process.platform}`)
      const sandboxName = requireSandboxIpcString("sandbox name", name)
      // The dialog checks the same things for inline feedback; this is the
      // authoritative gate, so a stale or hand-crafted call cannot get an
      // unusable image past it.
      const imagePath = image === undefined || image === null ? undefined : requireSandboxIpcString("image path", image)
      if (imagePath) {
        const problem = sandboxImageProblem(controller, await inspectSandboxImage(imagePath))
        if (problem) throw new Error(imageProblemMessage(problem))
      }
      return controller.addSandbox({
        id: sandboxServerId(sandboxName),
        name: sandboxName,
        backend,
        projectDir: requireSandboxIpcString("project directory", projectDir),
        ...(imagePath ? { imagePath } : {}),
        ...requireSandboxResources(resources),
      })
    },
  )
  // The one-click sandbox behind Work. Everything add() asks the user for is
  // decided here instead — the renderer supplies at most an image file — so
  // the name, the placeholder folder and the id are all minted in one place
  // and the dialog cannot invent a path of its own. Limits are left unset:
  // whatever the backend's default is at start time is what this gets.
  ipcMain.handle("sandbox-add-default", async (_event: IpcMainInvokeEvent, image: unknown) => {
    const backend = controller.backend
    if (!backend) throw new Error(`sandboxes are not supported on ${process.platform}`)
    const imagePath = image === undefined || image === null ? undefined : requireSandboxIpcString("image path", image)
    if (imagePath) {
      const problem = sandboxImageProblem(controller, await inspectSandboxImage(imagePath))
      if (problem) throw new Error(imageProblemMessage(problem))
    }
    return controller.addSandbox({
      id: sandboxServerId(DEFAULT_SANDBOX_NAME),
      name: DEFAULT_SANDBOX_NAME,
      backend,
      projectDir: await workspaces.ensureDefault(),
      placeholderProject: true,
      ...(imagePath ? { imagePath } : {}),
    })
  })
  // Cancel takes the name (like add) so the renderer never mints sandbox ids.
  ipcMain.handle("sandbox-cancel", (_event: IpcMainInvokeEvent, name: unknown) =>
    controller.cancelJob(sandboxServerId(requireSandboxIpcString("sandbox name", name))),
  )
  // The default sandbox's cancel needs no argument, and could not take one:
  // its name is decided here, and a sandbox mid-create is not in the list the
  // renderer can see — the controller publishes it only once create finishes.
  ipcMain.handle("sandbox-cancel-default", () => controller.cancelJob(sandboxServerId(DEFAULT_SANDBOX_NAME)))
  ipcMain.handle("sandbox-remove", async (_event: IpcMainInvokeEvent, id: unknown) => {
    const sandboxId = requireSandboxIpcString("sandbox id", id)
    // Read before the removal, which drops the config from state. A folder the
    // user chose is never touched; a placeholder belongs to the sandbox and
    // would otherwise be left behind in app data forever.
    const config = controller.getState().sandboxes.find((item) => item.config.id === sandboxId)?.config
    await controller.removeSandbox(sandboxId)
    if (config?.placeholderProject) await workspaces.remove(config.projectDir)
  })
  ipcMain.handle("sandbox-reset", (_event: IpcMainInvokeEvent, id: unknown) =>
    controller.resetSandbox(requireSandboxIpcString("sandbox id", id)),
  )
  ipcMain.handle("sandbox-start", (_event: IpcMainInvokeEvent, id: unknown) =>
    controller.startSandbox(requireSandboxIpcString("sandbox id", id)),
  )
  ipcMain.handle("sandbox-stop", (_event: IpcMainInvokeEvent, id: unknown) =>
    controller.stopSandbox(requireSandboxIpcString("sandbox id", id)),
  )
  // Filesystem checks live here rather than in the generic controller so the
  // controller stays fs-free; the dialog validates the same rules client-side
  // for friendly messages, these are the authoritative backstop.
  ipcMain.handle("sandbox-update-mounts", async (_event: IpcMainInvokeEvent, id: unknown, mounts: unknown) => {
    const sandboxId = requireSandboxIpcString("sandbox id", id)
    const parsed = requireSandboxMounts(mounts)
    const item = controller.getState().sandboxes.find((x) => x.config.id === sandboxId)
    if (!item) throw new Error(`no sandbox with id ${sandboxId}`)
    const invalid = validateMountPaths(item.config.projectDir, parsed)
    if (invalid) throw new Error(mountValidationMessage(invalid))
    for (const mount of parsed) {
      const found = await stat(mount.path).catch(() => null)
      if (!found?.isDirectory()) throw new Error(`folder does not exist: ${mount.path}`)
    }
    return controller.updateSandboxMounts(sandboxId, parsed)
  })
}

// Neither can be missing in practice — a platform with no provider rejects add
// before this runs — but the validator needs both, so an absent one is treated
// as "cannot vouch for this image" rather than silently passing it.
function sandboxImageProblem(controller: DesktopSandboxController, inspection: SandboxImageInspection) {
  if (!controller.backend || !controller.arch) return { code: "not-a-sandbox-image" } as const
  return validateSandboxImage(inspection, { backend: controller.backend, arch: controller.arch })
}

// The renderer renders these from its own i18n copy; this text is the fallback
// for a direct IPC call and for the error a failed add surfaces.
function imageProblemMessage(problem: NonNullable<ReturnType<typeof validateSandboxImage>>) {
  if (problem.code === "unreadable") return "the image file could not be read"
  if (problem.code === "not-gzip") return "that file is not a sandbox image (expected a .tar.gz archive)"
  if (problem.code === "not-a-sandbox-image") return "that archive is not a sandbox image"
  if (problem.code === "wrong-os")
    return problem.found === "vz"
      ? "that is a macOS sandbox image; this computer needs the Windows/Linux image"
      : "that is a Windows/Linux sandbox image; this computer needs the macOS image"
  return `that image is built for ${problem.found === "x64" ? "Intel/x86_64" : "ARM64"} machines`
}

const SANDBOX_MOUNTS_MAX = 16

function requireSandboxMounts(value: unknown) {
  if (!Array.isArray(value) || value.length > SANDBOX_MOUNTS_MAX) throw new Error("Invalid sandbox mounts")
  return value.map((entry) => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid sandbox mounts")
    const path = (entry as Record<string, unknown>).path
    if (typeof path !== "string" || !path.length) throw new Error("Invalid sandbox mounts")
    return { path }
  })
}

function mountValidationMessage(error: MountValidationError) {
  if (error.code === "duplicate") return `folder is already mounted: ${error.path}`
  if (error.code === "nested") return `folder overlaps another mounted folder: ${error.path} and ${error.other}`
  return `network (UNC) paths cannot be mounted: ${error.path}`
}

function requireSandboxIpcString(name: string, value: unknown) {
  if (typeof value === "string" && value.length > 0) return value
  throw new Error(`Invalid ${name}`)
}

function requireSandboxResources(value: unknown) {
  if (value === undefined || value === null) return {}
  if (typeof value !== "object") throw new Error("Invalid sandbox resources")
  const record = value as Record<string, unknown>
  const resources = {
    ...(record.cpus === undefined ? {} : { cpus: Number(record.cpus) }),
    ...(record.memoryMiB === undefined ? {} : { memoryMiB: Number(record.memoryMiB) }),
  }
  if (!sandboxResourcesValid(resources)) throw new Error("Invalid sandbox resources")
  return resources
}
