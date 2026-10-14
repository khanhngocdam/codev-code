import type { SandboxResources } from "./types"

// Mirrors SANDBOX_*_RANGE in @codev/sandbox: the app package must not import
// the node-flavored package, and the main process re-validates on the way in,
// so this copy only decides when the dialog's Create button is enabled.
export const SANDBOX_DEFAULT_CPUS = 4
export const SANDBOX_DEFAULT_MEMORY_GIB = 4
export const SANDBOX_CPUS_RANGE = { min: 1, max: 32 } as const
export const SANDBOX_MEMORY_MIB_RANGE = { min: 1024, max: 65536 } as const

export function sandboxResourcesValid(resources: SandboxResources) {
  const inRange = (value: number | undefined, range: { min: number; max: number }) =>
    value === undefined || (Number.isInteger(value) && value >= range.min && value <= range.max)
  return inRange(resources.cpus, SANDBOX_CPUS_RANGE) && inRange(resources.memoryMiB, SANDBOX_MEMORY_MIB_RANGE)
}
