// Pure validation for the sandbox name field. The name is not just a label: it
// becomes the sandbox's id (`sandbox:<name>`), its data directory, and on
// Windows the WSL distribution name — so it has to be checked before a create
// starts, not after one fails minutes into an image download.

export type SandboxNameError = { code: "charset" } | { code: "too-long"; max: number } | { code: "duplicate" }

// Distribution and directory names derive from this, and a create that fails
// on a too-long path does so only after the download. 32 is comfortably under
// every limit involved while leaving room for readable names.
export const SANDBOX_NAME_MAX = 32

// Must start alphanumeric (a leading dot hides the data directory, a leading
// dash reads as a flag to the wsl CLI) and stay in characters that are safe as
// both a WSL distribution name and a directory name on all three platforms.
const SANDBOX_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function validateSandboxName(name: string, existing: string[]): SandboxNameError | null {
  if (!name.length) return null
  if (!SANDBOX_NAME_PATTERN.test(name)) return { code: "charset" }
  if (name.length > SANDBOX_NAME_MAX) return { code: "too-long", max: SANDBOX_NAME_MAX }
  // Compared case-insensitively: macOS and Windows filesystems treat "Work"
  // and "work" as one directory, so two such sandboxes would fight over the
  // same data directory even though their ids differ.
  if (existing.some((taken) => taken.toLowerCase() === name.toLowerCase())) return { code: "duplicate" }
  return null
}

export function sandboxNameUsable(name: string, existing: string[]) {
  return name.length > 0 && validateSandboxName(name, existing) === null
}
