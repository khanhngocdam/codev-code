import type { SandboxesState } from "@opencode-ai/app/sandbox/types"
import type { WslServersState } from "@opencode-ai/app/wsl/types"
import { availableStartupServer } from "../wsl/connections"

export function readySandboxConnections(state?: SandboxesState) {
  return (state?.sandboxes ?? []).flatMap((item) => {
    if (item.runtime.kind !== "ready") return []
    return [
      {
        displayName: item.config.name,
        label: "Sandbox",
        type: "sidecar" as const,
        variant: "sandbox" as const,
        name: item.config.name,
        projectDir: item.config.projectDir,
        mounts: item.runtime.mounts,
        // Carried onto the connection because the surfaces that would show the
        // project folder — the sidebar's project list, the Work strip — see
        // connections, not sandbox configs.
        placeholderProject: item.config.placeholderProject === true,
        http: {
          url: item.runtime.url,
          username: item.runtime.username ?? undefined,
          password: item.runtime.password ?? undefined,
        },
      },
    ]
  })
}

// Every sandbox that exists, whatever it is doing. A sandbox is a connection
// only while it is ready, so restarting one — which is how a new mount is
// applied — takes it out of the server list for a second or two; the app keeps
// the tabs and tab state of the servers listed here through that gap, and
// drops them only once the sandbox itself is gone.
export function retainedSandboxServers(state?: SandboxesState) {
  return (state?.sandboxes ?? []).map((item) => item.config.id)
}

// The upstream availableStartupServer only validates wsl: keys; a persisted
// sandbox: default must equally fall back to the local sidecar until its
// sandbox is ready, or startup would hang on a dead connection.
export function startupServer(
  defaultServer: string | null | undefined,
  wsl: WslServersState | undefined,
  sandboxes: SandboxesState | undefined,
) {
  const key = defaultServer ?? "sidecar"
  if (!key.startsWith("sandbox:")) return availableStartupServer(defaultServer, wsl)
  if (sandboxes?.sandboxes.some((item) => item.config.id === key && item.runtime.kind === "ready")) return key
  return "sidecar"
}
