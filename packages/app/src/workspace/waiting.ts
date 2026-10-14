import type { SandboxesState } from "@/sandbox/types"
import type { WorkspaceSide } from "./side"

// Whether the Work side has a sandbox on its way: one still booting, or any
// create/reset/destroy job, whose sandbox reads "stopped" while its job runs.
// The wait ends on its own, which is what separates it from a side whose
// sandboxes have all failed or been stopped — those need the user first.
//
// Its own module rather than part of side.ts: that file reaches into the tabs
// context for tab keys, which pulls the router in and cannot be imported from
// a unit test. Nothing here needs more than the sandbox list.
export function workspaceWaiting(side: WorkspaceSide, state: SandboxesState | undefined) {
  const sandboxes = state?.sandboxes ?? []
  if (side !== "work" || !sandboxes.length) return false
  return sandboxes.some((item) => item.runtime.kind === "starting") || !!state?.jobs.length
}
