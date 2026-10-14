import {
  buildCustomProviderConfig,
  CUSTOM_FALLBACK_PROVIDER,
  fetchModels,
  isKeyRefusal,
  providerFromName,
  slugifyProviderName,
} from "@codev/gateway"
import { createSignal, type Accessor } from "solid-js"
import { useSDK } from "../context/sdk"
import { useSync } from "../context/sync"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { useToast } from "../ui/toast"
import { DialogModel } from "./dialog-model"

// Fork-only: the extended custom-provider flow behind the connect dialog's
// "Other" option and the configure gate's "Custom provider" entry. Upstream's
// flow stopped after storing the credential ("configure it in codev.json to
// use it"); this one optionally takes a base URL, discovers models via the
// OpenAI-compatible /v1/models endpoint, and PATCHes the provider block into
// the global codev.json — so the provider is usable without hand-editing
// config. The API key still lives only in auth.json (the provider registry
// merges it in by id); skipping the base URL keeps upstream's credential-only
// behavior for endpoints this flow can't describe.
//
// Unlike the gateway configure flow, every step here is dismissable — escape
// cancels, matching the rest of the connect dialog.

export interface CustomProviderFlowContext {
  dialog: ReturnType<typeof useDialog>
  sdk: ReturnType<typeof useSDK>
  sync: ReturnType<typeof useSync>
  toast: ReturnType<typeof useToast>
}

export async function runCustomProviderFlow(ctx: CustomProviderFlowContext) {
  const provider = await promptProviderName(ctx)
  if (!provider) return

  const apiKey = (await DialogPrompt.show(ctx.dialog, "API key", { placeholder: "sk-..." }))?.trim()
  if (!apiKey) return

  const baseUrl = await DialogPrompt.show(ctx.dialog, "Base URL", {
    placeholder: "https://gateway.example.com",
    description: () => <BaseUrlHint />,
  })
  if (baseUrl === null) return

  const setStatus = (text: string) => ctx.dialog.replace(() => <StatusBox text={text} />)

  const models = baseUrl.trim() ? await discoverModels(ctx, apiKey, baseUrl.trim(), setStatus) : undefined

  // The credential is saved even when config discovery was skipped or failed —
  // upstream's manual codev.json path stays available either way.
  await ctx.sdk.client.auth.set({ providerID: provider.id, auth: { type: "api", key: apiKey } })

  if (models) {
    setStatus(`Configuring ${provider.id}...`)
    // Reconnecting a provider the user disconnected earlier must clear it from
    // disabled_providers, or the flag keeps the rewritten block dead (the app's
    // custom-provider dialog does the same on save).
    const disabled = ctx.sync.data.config.disabled_providers ?? []
    const result = await ctx.sdk.client.global.config.update({
      config: {
        ...buildCustomProviderConfig({
          providerID: provider.id,
          name: provider.name,
          baseUrl: baseUrl.trim(),
          models,
        }),
        ...(disabled.includes(provider.id) ? { disabled_providers: disabled.filter((id) => id !== provider.id) } : {}),
      },
    })
    if (result.error) {
      ctx.toast.show({ variant: "error", message: JSON.stringify(result.error) })
      ctx.dialog.clear()
      return
    }
  }

  await ctx.sdk.client.instance.dispose()
  await ctx.sync.bootstrap()

  if (!ctx.sync.data.provider_next.all.some((existing) => existing.id === provider.id)) {
    ctx.toast.show({
      variant: "info",
      message: `Saved credential for ${provider.id}. Configure it in codev.json to use it.`,
    })
    ctx.dialog.clear()
    return
  }
  ctx.dialog.replace(() => <DialogModel providerID={provider.id} />)
}

// Model discovery via the OpenAI-compatible /v1/models endpoint. Resolves
// undefined on failure so the caller falls back to credential-only behavior.
function discoverModels(
  ctx: CustomProviderFlowContext,
  apiKey: string,
  baseUrl: string,
  setStatus: (text: string) => void,
): Promise<string[] | undefined> {
  setStatus("Fetching models...")
  return withRetries("Fetching models", setStatus, () => fetchModels(apiKey, baseUrl)).catch((err) => {
    ctx.toast.show({
      variant: "error",
      message: `Couldn't fetch models from ${baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
    })
    return undefined
  })
}

// Optional name prompt (parity with the hub's manual-key Provider Name field):
// the typed name is slugged into the provider id — shown live under the field —
// and a blank or unusable name falls back to ai-gateway / AI Gateway. Non-ASCII
// is stripped before slugging/storing since the name seeds a config key.
async function promptProviderName(ctx: CustomProviderFlowContext) {
  const [slug, setSlug] = createSignal("")
  const value = await DialogPrompt.show(ctx.dialog, "Custom provider", {
    placeholder: "Provider name (optional)",
    onInput: (input) => setSlug(slugifyProviderName(asciiOnly(input))),
    description: () => <ProviderNameHint slug={slug} />,
  })
  if (value === null) return
  return providerFromName(asciiOnly(value))
}

function asciiOnly(value: string): string {
  return value.replace(/[^\x20-\x7E]/g, "")
}

function ProviderNameHint(props: { slug: Accessor<string> }) {
  const { theme } = useTheme()
  return (
    <text fg={theme.textMuted}>
      {props.slug()
        ? `→ id: ${props.slug()}`
        : `Leave empty to use ${CUSTOM_FALLBACK_PROVIDER.name} (id: ${CUSTOM_FALLBACK_PROVIDER.id}).`}
    </text>
  )
}

function BaseUrlHint() {
  const { theme } = useTheme()
  return (
    <text fg={theme.textMuted}>
      OpenAI-compatible endpoint root. Leave empty to only store the credential and configure the provider in codev.json
      yourself.
    </text>
  )
}

export function StatusBox(props: { text: string }) {
  const { theme } = useTheme()
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1}>
      <text fg={theme.textMuted}>{props.text}</text>
    </box>
  )
}

export const RETRIES = 3

// Auto-retries a transient network step (timeouts, flaky gateway) up to RETRIES
// times, surfacing the countdown in the status line. Throws the last error once
// the budget is spent, so the caller can bail.
export async function withRetries<T>(
  label: string,
  onStatus: (text: string) => void,
  op: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await op()
    } catch (err) {
      // A refusal is a policy answer, not a flaky network: the same request
      // gets the same answer, so spending the budget on it only delays the
      // caller's fallback.
      if (attempt >= RETRIES || isKeyRefusal(err)) throw err
      onStatus(`${label} failed — retrying (${attempt + 1}/${RETRIES})...`)
    }
  }
}
