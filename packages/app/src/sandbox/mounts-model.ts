import type { ServerConnection } from "@/context/server"
import { pathKey } from "@/utils/path-key"

// Pure validation for the manage-mounts dialog, mirroring validateMountPaths
// in @codev/sandbox (the app must never import that node-flavored package —
// see types.ts). The main process re-validates on save; this copy exists for
// inline, i18n-able feedback before the IPC round-trip.

export type SandboxMountsError =
  | { code: "duplicate"; path: string }
  | { code: "nested"; path: string; other: string }
  | { code: "unc"; path: string }

export function validateSandboxMounts(projectDir: string, paths: string[]): SandboxMountsError | null {
  const project = comparableMountPath(projectDir)
  const seen = new Map<string, string>()
  for (const path of paths) {
    if (path.startsWith("\\\\")) return { code: "unc", path }
    const normalized = comparableMountPath(path)
    if (seen.has(normalized)) return { code: "duplicate", path }
    if (nests(normalized, project)) return { code: "nested", path, other: projectDir }
    for (const [other, original] of seen) {
      if (nests(normalized, other)) return { code: "nested", path, other: original }
    }
    seen.set(normalized, path)
  }
  return null
}

// What a project row's menu offers as its way of getting rid of the project.
// On Code that is upstream's Close, which only takes the row out of this
// window's list. On Work a project row *is* a mounted folder, so hiding the
// row while the sandbox went on holding the folder was the confusing half of
// the old behaviour — there, removal means unmounting.
//
// `primary` is the folder the sandbox was created with, as the guest reports
// its own working directory. It is fixed for the sandbox's life, so it offers
// nothing: deleting the sandbox is the only way to be rid of it, and a
// disabled item that can never be enabled says less than no item at all.
//
// A folder that is neither the primary nor currently mounted still gets Close.
// That is the row left behind when a folder is unmounted from the Folders
// dialog instead — sessions may still reference it, so it is not removed for
// the user, and without this it could never be removed at all.
export function projectRemoval(input: {
  server: ServerConnection.Any
  worktree: string
  primary: string | undefined
}): { kind: "close" } | { kind: "unmount"; path: string } | null {
  if (input.server.type !== "sidecar" || input.server.variant !== "sandbox") return { kind: "close" }
  if (input.primary && pathKey(input.worktree) === pathKey(input.primary)) return null
  const mount = input.server.mounts?.find((entry) => pathKey(entry.guestPath) === pathKey(input.worktree))
  if (!mount) return { kind: "close" }
  return { kind: "unmount", path: mount.path }
}

// The guest paths of folders a save is about to unmount: everything the guest
// currently has mounted that the new list no longer names. Guest paths because
// that is what a project row and a tab are keyed by, and they can only be read
// from the running sandbox — once the mount is gone, so is the mapping.
export function unmountedGuestPaths(mounted: { path: string; guestPath: string }[], kept: string[]) {
  const keeping = new Set(kept.map((path) => comparableMountPath(path)))
  return mounted.filter((mount) => !keeping.has(comparableMountPath(mount.path))).map((mount) => mount.guestPath)
}

// Windows paths compare case-insensitively; detection is by shape (drive
// letter or backslash) so the model needs no platform flag.
function comparableMountPath(path: string) {
  const canonical = path.replace(/[/\\]+$/, "").replace(/\\/g, "/")
  return /^[A-Za-z]:|\\/.test(path) ? canonical.toLowerCase() : canonical
}

function nests(a: string, b: string) {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}
