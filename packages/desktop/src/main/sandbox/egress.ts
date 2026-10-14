import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { app, net } from "electron"
import { buildGatewayConfig, fetchModels, loadApiKey, loadGatewayUrl, normalizeGatewayBaseUrl } from "@codev/gateway"
import { parseBrokerRules } from "@codev/sandbox"
import type { SandboxEgress } from "@codev/sandbox"
import { write } from "../logging"
import { createGatewayModelsCache } from "./gateway-models"

// Chromium's network stack: the host's proxy settings, PAC scripts, and
// enterprise trust roots apply to every call the host makes on a guest's
// behalf — the brokered ones and the model-catalogue lookup below — without
// any of them entering the guest.
const hostFetch: typeof fetch = async (input, init) => {
  const url = input instanceof URL ? input.toString() : input
  if (!init?.body) return net.fetch(url, init as Parameters<typeof net.fetch>[1])
  // The broker forwards the guest's request body as a stream, which net.fetch
  // rejects outright (net::ERR_INVALID_ARGUMENT) — it wants a materialized
  // body, and `duplex` along with it is equally invalid. Model requests are
  // small JSON payloads, so buffering costs nothing; the response stays
  // streamed, which is what token streaming needs.
  const body = await new Response(init.body as BodyInit).arrayBuffer()
  const { duplex: _duplex, ...rest } = init as RequestInit & { duplex?: string }
  return net.fetch(url, { ...rest, body } as Parameters<typeof net.fetch>[1])
}

const gatewayModels = createGatewayModelsCache((apiKey, baseUrl) =>
  fetchModels(apiKey, baseUrl, { fetchImpl: hostFetch }),
)

// Resolved at every sandbox start so a rotated gateway token is picked up by
// the next start rather than requiring an app restart. Without a gateway
// login the routes are empty (no broker, no egress at all), but the guest
// config is still injected for the permission default below.
//
// guestBrokerPort is where this sandbox's guest-loopback stub bridges to the
// host broker, whatever the transport (vsock, unix socket, NAT TCP). vz and
// bwrap guests have private loopbacks and pass a fixed 8788; the WSL backend
// passes a per-sandbox port because all WSL2 distros share one VM loopback.
// buildGatewayConfig normalizes the base to exactly one trailing /v1, which
// is also the broker route prefix below.
export async function resolveSandboxEgress(opts: { guestBrokerPort: number }): Promise<SandboxEgress> {
  const guestBrokerBase = `http://127.0.0.1:${opts.guestBrokerPort}/llm`
  const creds = loadApiKey()
  // base_url is only written by the custom-provider flow; an SSO login records
  // gateway_url instead, and the config it writes is that plus /v1. Falling
  // back keeps the common case (hub login, no base_url) from silently
  // producing a sandbox with no egress.
  const baseUrl = creds?.baseUrl ?? loadGatewayUrl()
  // Per-start secret the guest presents on every brokered request. The WSL
  // backend can only reach the host over TCP, so without this the broker would
  // be an open proxy to the gateway for anything that can reach the port.
  const auth = randomUUID()
  const gateway = creds?.apiKey && baseUrl && creds.model ? { apiKey: creds.apiKey, baseUrl, model: creds.model } : null
  // The whole catalogue, not just the model the login recorded, so the guest's
  // model picker matches the local server's instead of offering one entry.
  // Cached across starts; the first one after a login pays the lookup, and an
  // unreachable gateway falls back to the recorded model alone.
  const models = gateway ? await gatewayModels(gateway.apiKey, gateway.baseUrl) : []
  // fetchModels throws rather than returning an empty catalogue, so an empty
  // list here means the lookup failed and the guest is falling back to the one
  // model the login recorded. In the picker that is indistinguishable from a
  // gateway that genuinely offers one model, so it is worth saying which
  // happened — it is the first question when Work looks thinner than Code.
  if (gateway)
    write(
      "sandbox",
      models.length ? "resolved the gateway model list" : "gateway model list unavailable; using the recorded model",
      { models: models.length },
      models.length ? "info" : "warn",
    )
  return {
    routes: [
      ...(gateway
        ? [
            {
              prefix: "/llm/v1",
              upstream: normalizeGatewayBaseUrl(gateway.baseUrl),
              // The guest config carries a placeholder key; the broker swaps in
              // the real one, so the token never enters the guest and rotation
              // stays host-side.
              headers: { authorization: `Bearer ${gateway.apiKey}` },
            },
          ]
        : []),
      ...(await namedEgressRules()),
    ],
    auth,
    guestConfig: JSON.stringify(
      {
        ...(gateway
          ? buildGatewayConfig({ apiKey: auth, baseUrl: guestBrokerBase, model: gateway.model, models })
          : {}),
        // No `permission: "allow"` here, deliberately. Everything the agent does
        // is confined to the VM and the one mounted project folder, so a Work
        // session should still run without prompting — but a server told to
        // allow everything never asks, and the prompt's Manual mode then had
        // nothing to gate. The guest asks like any other server now, and the
        // walk-away default moved to the host: the app seeds every Work
        // directory as auto-accepting (enableConfiguredDirectory in
        // packages/app/src/context/permission.tsx), which the user can switch
        // to Manual per session or per directory.
      },
      null,
      2,
    ),
    fetchImpl: hostFetch,
  }
}

// Optional admin-editable allowlist of extra egress routes (a mirror registry,
// an internal API): userData/sandbox-egress.json, an object of name →
// upstream URL. Reachable in the guest at the broker stub's /<name>/... path
// A malformed file throws, so the sandbox start fails with the parse message
// instead of silently granting less than the admin intended.
async function namedEgressRules() {
  const raw = await readFile(join(app.getPath("userData"), "sandbox-egress.json"), "utf8").catch(() => null)
  if (raw === null) return []
  return parseBrokerRules(JSON.parse(raw))
}
