export * as ConfigGatewayKeyMigration from "./gateway-key-migration"

import { existsSync } from "fs"
import path from "path"
import { applyEdits, modify, parse } from "jsonc-parser"
import { Effect } from "effect"
import { Global } from "@opencode-ai/core/global"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { loadApiKey } from "@codev/gateway"
import { Auth } from "../auth"
import { isRecord } from "@/util/record"

// Fork-only: one-time migration for global configs written before the keyless
// gateway block. Older writers (the codev hub's configureOpenCodeKind, this
// fork's own configure flows) inlined the gateway API key as
// `provider.<id>.options.apiKey` in codev.json(c); the credential now lives in
// opencode's auth.json and the provider registry merges it in by id. Moving it
// matters beyond hygiene: an inline key outranks the auth-store key at SDK
// construction, so a stale leftover would silently pin every request to a
// rotated-out credential. An old hub may rewrite the inline key on its next
// refresh — this simply migrates it again on the next launch.
//
// The candidate ids mirror the hub's CoDev-managed probe set (hub
// src/lib/provider.ts): the SSO identity, its pre-rename spelling, the
// custom-flow fallback, its legacy spelling, plus the user-named provider id
// the hub's manual-key path records in the shared ~/.codev(-hub)/auth.json.
const CANDIDATE_IDS = ["aigw", "netgate", "ai-gateway", "aigateway"]

function candidateIds() {
  const saved = loadApiKey()?.providerId
  return saved ? [...new Set([saved, ...CANDIDATE_IDS])] : CANDIDATE_IDS
}

// A `{env:VAR}`/`{file:path}` value is a substitution the config loader
// resolves at read time, not a literal credential sitting in the file —
// migrating it would freeze the placeholder text as the stored key.
const SUBSTITUTION = /\{(?:env|file):[^}]*\}/

export function collectInlineGatewayKeys(text: string, ids: string[]) {
  const parsed: unknown = parse(text)
  if (!isRecord(parsed) || !isRecord(parsed.provider)) return []
  const provider = parsed.provider
  return ids.flatMap((providerID) => {
    const entry = provider[providerID]
    if (!isRecord(entry) || !isRecord(entry.options)) return []
    const key = entry.options.apiKey
    if (typeof key !== "string" || !key || SUBSTITUTION.test(key)) return []
    return [{ providerID, key }]
  })
}

// jsonc-parser edits so user formatting and .jsonc comments survive; setting
// undefined removes just the apiKey property.
export function removeInlineGatewayKeys(text: string, ids: string[]) {
  return ids.reduce((result, providerID) => {
    const edits = modify(result, ["provider", providerID, "options", "apiKey"], undefined, {
      formattingOptions: { insertSpaces: true, tabSize: 2 },
    })
    return applyEdits(result, edits)
  }, text)
}

export const migrateInlineGatewayKeys = Effect.fnUntraced(function* (
  auth: Pick<Auth.Interface, "set">,
  fs: Pick<FSUtil.Interface, "readFileStringSafe" | "writeFileString">,
) {
  // Same resolution as config.ts's globalConfigFile: the migration targets
  // only the real global config, never env-routed or project files.
  const file = ["codev.jsonc", "codev.json"].map((name) => path.join(Global.Path.config, name)).find(existsSync)
  if (!file) return
  const text = yield* fs.readFileStringSafe(file)
  if (!text) return
  const moves = collectInlineGatewayKeys(text, candidateIds())
  if (moves.length === 0) return
  // Auth store first: if the scrub write fails afterwards both copies exist
  // and the inline one still wins — harmless, retried next launch. The reverse
  // order could lose the credential. An existing auth entry is overwritten
  // deliberately: the inline key is the one requests were actually using.
  for (const move of moves) {
    yield* auth.set(move.providerID, { type: "api", key: move.key })
  }
  yield* fs.writeFileString(
    file,
    removeInlineGatewayKeys(
      text,
      moves.map((move) => move.providerID),
    ),
  )
  yield* Effect.logInfo("moved inline gateway API keys into the auth store", {
    file,
    providers: moves.map((move) => move.providerID).join(","),
  })
})
