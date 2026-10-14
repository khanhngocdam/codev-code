import { COMPACT_RESERVED, declaredInput, limitsFor, outputTokens } from "./model-limits"
import { GATEWAY_PROVIDER } from "./provider"

// A config model entry with no `modalities` resolves image input to false, and
// the session then swaps an attached image for an "ERROR: Cannot read image"
// note before the request instead of sending it. Declare image input so
// attachments reach the endpoint; a text-only model there rejects or ignores
// them, which beats the client silently dropping them. `attachment` is what
// lets the TUI attach files in the first place. The annotation keeps the arrays
// from widening to string[], which the config schema's modality literals reject.
type Modality = "text" | "image"

const MODEL_MODALITIES: { attachment: boolean; modalities: { input: Modality[]; output: Modality[] } } = {
  attachment: true,
  modalities: {
    input: ["text", "image"],
    output: ["text"],
  },
}

// The exact codev.json fragment the codev hub writes for CoDev Code (hub
// src/lib/configure.ts configureOpenCodeKind), so hub-managed and
// self-configured installs are indistinguishable — the hub marks a config as
// CoDev-managed by probing `provider.<id>` against its candidate set (saved
// id, `aigw`, `ai-gateway`, legacy `netgate` and `aigateway`; hub PR #212
// introduced the probe set), so hubs older than that PR cannot attribute a
// config written here, and hubs predating the AIGW rename cannot attribute an
// `aigw` one. The per-model `limit` is
// mandatory: without it opencode sizes the context window to 0 and disables
// auto-compaction; the modality block is mandatory for the same reason (hub PR
// #219) — see MODEL_MODALITIES. Each model's numbers come from
// model-limits.ts limitsFor — per-model, like the hub's — with `limit.input`
// carrying the model's own compaction trigger against the single global
// `compaction.reserved` (see declaredInput).
//
// Deliberately no top-level `model`, and the hub fragment dropped it in the
// same round (hub PR #221): a pinned default outranks the TUI's persisted
// model selection every startup (Provider defaultModel checks config first,
// then the state dir's model.json recents), so the wizard's one-time choice
// would silently undo every later /models switch. The configure flow seeds
// that choice into the recents instead, which the next switch displaces; the
// hub seeds the same recents file when it is empty (hub PR #229 — its map
// order never carried the choice). A config written by an older hub still
// carries a pin — nothing here removes one.
//
// `apiKey` is normally omitted: the credential lives in opencode's auth.json
// under the provider id and the registry merges it into `options.apiKey` at
// load (same mechanism as buildCustomProviderConfig), keeping the key out of
// the world-readable config file. The sandbox guest config is the one caller
// that still passes a key — a per-start broker placeholder, never the real
// gateway credential (the host egress broker injects that on the way out).
export function buildGatewayConfig(input: { apiKey?: string; baseUrl: string; model: string; models?: string[] }) {
  const ids = [...new Set([input.model, ...(input.models ?? [])])]
  return {
    compaction: {
      auto: true,
      reserved: COMPACT_RESERVED,
    },
    provider: {
      [GATEWAY_PROVIDER.id]: {
        npm: "@ai-sdk/openai-compatible",
        name: GATEWAY_PROVIDER.name,
        options: {
          baseURL: normalizeGatewayBaseUrl(input.baseUrl),
          ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
        },
        models: Object.fromEntries(ids.map((id) => [id, modelEntry(id)])),
      },
    },
  }
}

// One model's config entry, numbers resolved per model. `context` is the true
// window (the "% context used" gauge divides by it); `input` lands the model's
// own compaction trigger against the shared `compaction.reserved` above.
function modelEntry(id: string) {
  const limits = limitsFor(id)
  return {
    name: id,
    ...MODEL_MODALITIES,
    limit: {
      context: limits.context,
      input: declaredInput(limits),
      output: outputTokens(limits),
    },
  }
}

// The codev.json fragment for a user-named custom provider connected through
// the TUI's "Other" flow. Unlike buildGatewayConfig it writes no apiKey (the
// credential lives in opencode's auth.json and the provider registry merges it
// in by provider id at load) and no npm (the loader defaults to
// @ai-sdk/openai-compatible). The per-model limit is still mandatory — without
// it opencode sizes the context window to 0 — so model-limits.ts stands in for
// the unknown endpoint's real limits (a known model id gets its table entry,
// anything else the safe 200K default), and MODEL_MODALITIES applies for the
// same reason it does to the gateway block. Deliberately no compaction block:
// connecting a provider must not change global compaction for unrelated ones.
// Without a configured reserve opencode subtracts its own smaller default from
// `limit.input`, so compaction fires a little later than the model's intended
// trigger but always below the true window — declaredInput's clamp keeps the
// declared budget inside `context`.
export function buildCustomProviderConfig(input: {
  providerID: string
  name: string
  baseUrl: string
  models: string[]
}) {
  return {
    provider: {
      [input.providerID]: {
        name: input.name,
        options: {
          baseURL: normalizeGatewayBaseUrl(input.baseUrl),
        },
        models: Object.fromEntries(input.models.map((id) => [id, modelEntry(id)])),
      },
    },
  }
}

// opencode's openai-compatible loader wants the /v1 root in baseURL; users
// paste the gateway origin with or without it — normalize to exactly one
// trailing /v1 (hub normalizeOpenCodeBaseUrl).
export function normalizeGatewayBaseUrl(base: string): string {
  const stripped = base.replace(/\/$/, "")
  return /\/v1$/.test(stripped) ? stripped : `${stripped}/v1`
}
