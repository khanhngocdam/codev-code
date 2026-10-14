import type { ServerConnection } from "@/context/server"
import { authTokenFromCredentials } from "./server"

export type ServerProtocol = "v1" | "v2"

function headers(server: ServerConnection.HttpBase) {
  if (!server.password) return
  return {
    Authorization: `Basic ${authTokenFromCredentials({ username: server.username, password: server.password })}`,
  }
}

// `reached` separates a server that answered (with anything) from one that
// never did — a timeout or transport failure. The two mean different things
// to detectServerProtocol.
type Probe = { reached: true; value?: object } | { reached: false }

async function probe(server: ServerConnection.HttpBase, fetch: typeof globalThis.fetch, path: string): Promise<Probe> {
  const response = await fetch(new URL(path, server.url), {
    headers: headers(server),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined)
  if (!response) return { reached: false }
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return { reached: true }
  const value: unknown = await response.json().catch(() => undefined)
  if (!value || typeof value !== "object") return { reached: true }
  return { reached: true, value }
}

export async function detectServerProtocol(
  server: ServerConnection.HttpBase,
  fetch: typeof globalThis.fetch,
): Promise<ServerProtocol> {
  const legacy = await probe(server, fetch, "/global/health")
  if (legacy.reached && legacy.value && "healthy" in legacy.value && legacy.value.healthy === true) return "v1"

  const current = await probe(server, fetch, "/api/health")
  if (current.reached && current.value && "pid" in current.value && typeof current.value.pid === "number") return "v2"
  if (current.reached && current.value && "healthy" in current.value && current.value.healthy === true) return "v1"
  // A server that answered neither health shape is a newer one. A server that
  // never answered is no evidence at all: a probe stalled behind Chromium's
  // proxy initialization (tens of seconds on corporate networks, well past
  // the 5 s cap) or a server still starting. Every server this fork ships
  // answers /global/health, so silence must not flip it to the v2 API — that
  // sends the app down routes the v1 server lacks and payload shapes it does
  // not produce, and the failure looks like a broken setup rather than a
  // network stall.
  if (!legacy.reached && !current.reached) return "v1"
  return "v2"
}
