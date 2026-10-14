// Wire contract between the desktop main process's sandbox controller and the
// renderer, mirroring the WSL pattern (src/wsl/types.ts): the app owns the
// types, preload aliases them, and the main process keeps its own copies in
// @codev/sandbox — the app must never import that node-flavored package.

export type SandboxBackend = "vz" | "wsl" | "bwrap"

export type SandboxArch = "x64" | "arm64"

export type SandboxConfig = {
  id: string
  name: string
  backend: SandboxBackend
  projectDir: string
  // Extra host folders shared into the guest alongside projectDir; absent
  // means none. Objects so a readOnly flag can be added without migration.
  mounts?: SandboxMount[]
  // A guest image file the user supplied instead of the published one; reset
  // re-provisions from it, so it is kept for the sandbox's life.
  imagePath?: string
  // projectDir is a folder the app made up so the sandbox had somewhere to
  // boot, not one the user chose. It is hidden everywhere the user would see
  // a folder; the sandbox's real folders are its mounts.
  placeholderProject?: true
  // Set when the user stopped this sandbox, so it stays down across relaunches
  // instead of booting with the rest.
  stopped?: boolean
} & SandboxResources

export type SandboxMount = {
  path: string
}

// A mount as the running guest actually sees it: guestPath is /mnt/<name> on
// vz/bwrap and the wslpath translation on WSL. Mounts the provider skipped
// (folder deleted since it was added) are absent.
export type ResolvedSandboxMount = {
  path: string
  guestPath: string
}

// Per-sandbox limits. Only the macOS vz backend applies them: WSL's limits are
// VM-global (.wslconfig) and bubblewrap has no cgroup plumbing here, so the UI
// offers the fields only where they take effect.
export type SandboxResources = { cpus?: number; memoryMiB?: number }

export type SandboxRuntime =
  | { kind: "starting" }
  | { kind: "ready"; url: string; username: string | null; password: string | null; mounts: ResolvedSandboxMount[] }
  | { kind: "failed"; message: string }
  | { kind: "stopped" }

export type SandboxItem = {
  config: SandboxConfig
  runtime: SandboxRuntime
}

export type SandboxProgress = { bytes: number; totalBytes: number }

export type SandboxJob = {
  kind: "create" | "destroy" | "reset"
  id: string
  // When the job was admitted to the queue, which is not when it started
  // running — status says which of those has happened.
  startedAt: number
  status: "running" | "queued"
  progress?: SandboxProgress
}

export type SandboxesState = {
  sandboxes: SandboxItem[]
  // Create/reset/destroy run one at a time across all sandboxes (they share
  // one image cache), so a job can be waiting behind another sandbox's. The
  // running job comes first; at most one job per sandbox.
  jobs: SandboxJob[]
}

export type SandboxesEvent = { type: "state"; state: SandboxesState }

// What a guest image turned out to be, mirroring @codev/sandbox's inspector.
// "vz" is the macOS kernel+disk pair; "rootfs" is the tarball Windows and
// Linux share, so those two cannot be told apart — by design.
export type SandboxImageFormat = "vz" | "rootfs"

export type SandboxImageProblem =
  | { code: "unreadable" }
  | { code: "not-gzip" }
  | { code: "not-a-sandbox-image" }
  | { code: "wrong-os"; found: SandboxImageFormat }
  | { code: "wrong-arch"; found: SandboxArch }

export type SandboxAvailability = { supported: true; warning: string | null } | { supported: false; message: string }

// Installing the WSL runtime from inside a create-sandbox dialog, Windows
// only. The main process owns this state so closing the dialog does not lose
// track of a download that is still running.
export type WslInstallState =
  | { status: "idle" }
  // totalBytes is 0 when the server sent no content-length: size unknown, not
  // a finished download.
  | { status: "downloading"; bytes: number; totalBytes: number }
  | { status: "installing" }
  // Installed, but WSL cannot answer until Windows restarts — enabling
  // VirtualMachinePlatform on a machine that never had it needs a reboot.
  | { status: "restart-required" }
  | { status: "installed" }
  | { status: "failed"; message: string }

export type SandboxesPlatform = {
  getState(): Promise<SandboxesState>
  subscribe(cb: (event: SandboxesEvent) => void): () => void
  availability(): Promise<SandboxAvailability>
  // Installs the WSL runtime so a Windows machine without it can create a
  // sandbox without leaving the dialog. Resolves when the attempt is over,
  // however it went; the outcome is in the state, since the interesting ones
  // (needs a restart, failed) are not exceptions.
  installWsl(): Promise<void>
  cancelWslInstall(): Promise<void>
  // Restarts Windows, for an install that ended in restart-required. The
  // caller confirms with the user first: this closes every open application.
  restartWindows(): Promise<void>
  wslInstallState(): Promise<WslInstallState>
  subscribeWslInstall(cb: (state: WslInstallState) => void): () => void
  // Resolves undefined when the create was cancelled mid-download.
  add(
    name: string,
    projectDir: string,
    resources?: SandboxResources,
    imagePath?: string,
  ): Promise<SandboxConfig | undefined>
  // The one-click sandbox behind Work: the main process picks the name, makes
  // the placeholder folder, and leaves the limits at their defaults, so the
  // user is only ever asked for the image — and only if they want to supply
  // one. Resolves undefined when the create was cancelled, like add.
  addDefault(imagePath?: string): Promise<SandboxConfig | undefined>
  // Checks a candidate custom image against this machine before it is used.
  // Null means it is usable here.
  inspectImage(path: string): Promise<SandboxImageProblem | null>
  // Aborts the in-flight create/reset job for this sandbox name, if any.
  cancel(name: string): Promise<void>
  // The same, for the sandbox addDefault creates: its name is the main
  // process's, and a sandbox mid-create is not in the list yet, so there is no
  // name here to pass.
  cancelDefault(): Promise<void>
  remove(id: string): Promise<void>
  reset(id: string): Promise<void>
  start(id: string): Promise<void>
  // Shuts the sandbox down until the user starts it again, across relaunches.
  stop(id: string): Promise<void>
  // Replaces the extra-mount list. Applies hot on Windows (WSL); on macOS and
  // Linux a running sandbox restarts to pick the new list up.
  updateMounts(id: string, mounts: SandboxMount[]): Promise<void>
}
