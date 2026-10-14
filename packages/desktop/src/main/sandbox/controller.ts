import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { app } from "electron"
import {
  SANDBOX_MANIFEST_URL,
  WSL_INSTALLER_MANIFEST_URL,
  createBwrapProvider,
  createSandboxController,
  createVzProvider,
  createWslProvider,
  fetchSandboxManifest,
  fetchWslInstallerManifest,
  isSeccompMode,
  requireImageAsset,
  sandboxResourcesValid,
} from "@codev/sandbox"
import type { SandboxArch, SandboxAvailability, SandboxBackend, SandboxConfig, SandboxProvider } from "@codev/sandbox"
import { getStore } from "../store"
import { SANDBOXES_KEY } from "../store-keys"
import { serverBundleDir } from "./bundle"
import { resolveSandboxEgress } from "./egress"

const root = dirname(fileURLToPath(import.meta.url))

type ControllerLogger = {
  log: (message: string, meta?: unknown) => void
  error: (message: string, meta?: unknown) => void
}

export type DesktopSandboxController = ReturnType<typeof createDesktopSandboxController>

export function createDesktopSandboxController(logger: ControllerLogger) {
  const provider = platformProvider()
  const controller = createSandboxController({
    providers: provider ? { [provider.backend]: provider } : {},
    readSandboxes: readPersistedSandboxes,
    writeSandboxes: writePersistedSandboxes,
    logger,
  })
  return {
    ...controller,
    // The backend every new sandbox on this machine gets; null means the
    // platform has no provider and add must be rejected up front.
    backend: provider?.backend ?? null,
    // What a custom image has to match to be usable here.
    arch: sandboxArch() ?? null,
    availability: (): Promise<SandboxAvailability> => {
      if (!provider)
        return Promise.resolve({ supported: false, message: `sandboxes are not supported on ${process.platform}` })
      return provider.availability()
    },
  }
}

function platformProvider(): SandboxProvider | undefined {
  const arch = sandboxArch()
  if (!arch) return undefined
  const options = (imageBackend: SandboxBackend) => ({
    dataDir: join(app.getPath("userData"), "sandboxes"),
    cacheDir: join(app.getPath("userData"), "sandbox-images"),
    bundleDir: serverBundleDir(),
    resolveImage: async (opts?: { signal?: AbortSignal }) => {
      const manifest = await fetchSandboxManifest(SANDBOX_MANIFEST_URL, { signal: opts?.signal })
      return requireImageAsset(manifest, imageBackend, arch)
    },
    resolveEgress: resolveSandboxEgress,
  })
  // The manifest publishes bwrap and vz images only: WSL boots the same rootfs
  // tarball as bubblewrap (wsl --import brings its own kernel), so both
  // resolve the bwrap asset and only vz needs its own kernel+disk image.
  if (process.platform === "darwin") return createVzProvider({ ...options("vz"), helperPath: vmmHelperPath() })
  if (process.platform === "win32")
    return createWslProvider({ ...options("bwrap"), resolveInstallerMinBuild: cachedInstallerMinBuild() })
  if (process.platform === "linux") return createBwrapProvider({ ...options("bwrap"), seccomp: seccompDefault() })
  return undefined
}

// The machine-wide syscall-filter default for bubblewrap sandboxes. enforce
// unless CODEV_SANDBOX_SECCOMP says audit or off — the escape hatch for a
// workload the allowlist breaks, and the way to collect audit logs before
// widening it. A persisted per-sandbox `seccomp` still wins over this.
function seccompDefault() {
  const mode = process.env.CODEV_SANDBOX_SECCOMP
  if (mode === undefined || mode === "") return "enforce" as const
  if (isSeccompMode(mode)) return mode
  throw new Error(`CODEV_SANDBOX_SECCOMP must be one of off, audit, enforce (got ${JSON.stringify(mode)})`)
}

// The Windows build the published WSL installer needs, for the availability
// warning. Availability is asked on every launch and its verdict is cached for
// the app's lifetime, so this is bounded and cached too — and only successes
// are kept, so a machine that was offline at launch still gets a real answer
// later. Failure resolves null, which leaves the policy on its own build tiers.
function cachedInstallerMinBuild() {
  let cached: number | undefined
  return async (opts?: { signal?: AbortSignal }) => {
    if (cached !== undefined) return cached
    const signal = AbortSignal.any(
      [opts?.signal, AbortSignal.timeout(INSTALLER_MANIFEST_TIMEOUT_MS)].filter(
        (value): value is AbortSignal => value !== undefined,
      ),
    )
    const manifest = await fetchWslInstallerManifest(WSL_INSTALLER_MANIFEST_URL, { signal }).catch(() => null)
    if (!manifest) return null
    cached = manifest.recommendedMinBuild
    return cached
  }
}

// Short on purpose: this only sharpens a warning, and it sits in front of a
// dialog the user is waiting on.
const INSTALLER_MANIFEST_TIMEOUT_MS = 5_000

function sandboxArch(): SandboxArch | undefined {
  if (process.arch === "x64" || process.arch === "arm64") return process.arch
  return undefined
}

// Packaged macOS builds ship the signed codev-vmm helper as an extraResource;
// dev runs use the swift build output in the sandbox package
// (bun run build:vzhelper from packages/codev-sandbox).
function vmmHelperPath() {
  return app.isPackaged
    ? join(process.resourcesPath, "codev-vmm")
    : join(root, "../../../codev-sandbox/native/vzhelper/dist/codev-vmm")
}

function readPersistedSandboxes(): SandboxConfig[] {
  const existing = getStore().get(SANDBOXES_KEY)
  if (!existing || typeof existing !== "object") return []
  const record = existing as { sandboxes?: unknown }
  const list = Array.isArray(record.sandboxes) ? record.sandboxes : []
  return list.flatMap(normalizePersistedSandbox)
}

function writePersistedSandboxes(sandboxes: SandboxConfig[]) {
  getStore().set(SANDBOXES_KEY, { sandboxes })
}

function normalizePersistedSandbox(value: unknown): SandboxConfig[] {
  if (!value || typeof value !== "object") return []
  const record = value as Record<string, unknown>
  if (typeof record.id !== "string" || !record.id.length) return []
  if (typeof record.name !== "string" || !record.name.length) return []
  if (record.backend !== "vz" && record.backend !== "wsl" && record.backend !== "bwrap") return []
  if (typeof record.projectDir !== "string" || !record.projectDir.length) return []
  const resources = {
    ...(typeof record.cpus === "number" ? { cpus: record.cpus } : {}),
    ...(typeof record.memoryMiB === "number" ? { memoryMiB: record.memoryMiB } : {}),
  }
  // A persisted file edited by hand can carry nonsense; fall back to the
  // provider defaults rather than refusing to load the sandbox at all. Same
  // for mounts: malformed entries are dropped, never the whole sandbox.
  const mounts = Array.isArray(record.mounts)
    ? record.mounts.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return []
        const path = (entry as Record<string, unknown>).path
        return typeof path === "string" && path.length ? [{ path }] : []
      })
    : []
  return [
    {
      id: record.id,
      name: record.name,
      backend: record.backend,
      projectDir: record.projectDir,
      ...(mounts.length ? { mounts } : {}),
      // Only an explicit true keeps a sandbox down; anything else starts it.
      ...(record.stopped === true ? { stopped: true } : {}),
      // Kept for the sandbox's life: reset re-provisions from the same file.
      ...(typeof record.imagePath === "string" && record.imagePath.length ? { imagePath: record.imagePath } : {}),
      // Only an explicit true marks the project folder as the app's own; a
      // sandbox persisted before this existed has a folder the user chose.
      ...(record.placeholderProject === true ? { placeholderProject: true as const } : {}),
      ...(sandboxResourcesValid(resources) ? resources : {}),
      // Hand-edited escape hatch; anything but a known mode means the default.
      ...(isSeccompMode(record.seccomp) ? { seccomp: record.seccomp } : {}),
    },
  ]
}
