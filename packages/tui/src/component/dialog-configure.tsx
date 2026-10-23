import {
  buildGatewayConfig,
  cacheModelLimits,
  fetchApiKey,
  fetchCodevConfig,
  fetchModels,
  fetchModelWindows,
  GATEWAY_PROVIDER,
  isKeyRefusal,
  isLoginCancelled,
  login,
  saveApiKey,
  saveCodevConfig,
  silentSso,
} from "@codev/gateway"
import { spawnStatsDaemon } from "@codev/upload/spawn"
import { TextareaRenderable, TextAttributes } from "@opentui/core"
import open from "open"
import { createSignal, onMount, Show, type Accessor } from "solid-js"
import { useClipboard } from "../context/clipboard"
import { useEpilogue } from "../context/epilogue"
import { useLocal } from "../context/local"
import { runCustomProviderFlow, RETRIES, StatusBox, withRetries } from "./dialog-custom-provider"
import { DialogProvider } from "./dialog-provider"
import { useConnected } from "./use-connected"
import { useExit } from "../context/exit"
import { useSync } from "../context/sync"
import { useSDK } from "../context/sdk"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { Link } from "../ui/link"
import { useToast } from "../ui/toast"

// Fork-only: the standalone configure flow — the in-agent equivalent of
// `codevhub config`. Login with SSO (gateway key minted via the CoDev backend,
// keyless hub-shaped provider.aigw block written with the key stored in
// opencode's auth.json, session + key also in the hub-shared
// ~/.codev/auth.json), set up a custom provider by API key (the extended
// "Other" flow from the connect dialog), or open upstream's connect dialog for
// known providers — also reachable anytime via /connect.
//
// Architecture note: dialog.replace stores the element FACTORY, and solid can
// re-invoke it on unrelated re-renders (a toast is enough) — remounting the
// component with fresh state. So all flow state lives in the awaited
// controller functions below (runSsoFlow / runModelFlow); the components the
// factories produce are pure views over controller-owned signals, and a
// remount is invisible.

interface FlowContext {
  dialog: ReturnType<typeof useDialog>
  sdk: ReturnType<typeof useSDK>
  sync: ReturnType<typeof useSync>
  toast: ReturnType<typeof useToast>
  exit: ReturnType<typeof useExit>
  epilogue: ReturnType<typeof useEpilogue>
  local: ReturnType<typeof useLocal>
  // Whether a provider is already connected — decides what a failed flow
  // falls back to (see failSetup).
  connected: Accessor<boolean>
}

// `dismissable` is for the startup key pre-flight in app.tsx: a provider IS
// configured there — its gateway key is just dead — so this is not the setup
// screen the app traps you on, and escape has to be a way out.
// `expired` is the gate re-trapping a configured install whose SSO session
// died: it says why the screen is back.
export function DialogConfigure(props: { dismissable?: boolean; expired?: boolean } = {}) {
  const { theme } = useTheme()
  const ctx: FlowContext = {
    dialog: useDialog(),
    sdk: useSDK(),
    sync: useSync(),
    toast: useToast(),
    exit: useExit(),
    epilogue: useEpilogue(),
    local: useLocal(),
    connected: useConnected(),
  }

  // The entry chooser is a non-dismissable setup gate: no escape, no
  // click-outside. The next replace() (a flow step) resets the flag, so only
  // this first screen is locked. Re-arm on mount so a remount stays locked.
  onMount(() => ctx.dialog.setPersistent(!props.dismissable))

  return (
    <DialogSelect
      title="Configure CoDev Code"
      titleView={
        props.expired ? (
          <box>
            <text fg={theme.text} attributes={TextAttributes.BOLD}>
              Configure CoDev Code
            </text>
            <text fg={theme.warning}>Your sign-in has expired. Log in with SSO again to continue.</text>
          </box>
        ) : undefined
      }
      persistent={!props.dismissable}
      renderFilter={false}
      options={[
        {
          title: "Login with SSO",
          value: "sso",
          onSelect: () => void runSsoFlow(ctx),
        },
        {
          title: "Custom provider",
          value: "custom",
          // The shared flow's steps stay individually dismissable; escaping (or
          // a credential-only save) empties the dialog stack, and app.tsx's
          // unconfigured invariant bounces back to this gate rather than to an
          // unconfigured chat.
          onSelect: () => void runCustomProviderFlow(ctx),
        },
        {
          title: "Connect provider",
          value: "provider",
          description: "Anthropic, OpenAI, and others",
          // Upstream's connect dialog is left untouched (its steps stay
          // dismissable); escaping out of it while still unconfigured trips
          // app.tsx's invariant and reopens this gate.
          onSelect: () => ctx.dialog.replace(() => <DialogProvider />),
        },
      ]}
    />
  )
}

// Renders a select and resolves with the chosen value. The whole configure
// flow is a non-dismissable gate, so the select is persistent (no esc hint, no
// escape/backdrop close); ctrl+c quits the app instead. resolve(null) only ever
// fires if a caller clears the dialog out from under it.
function showSelect<T>(
  dialog: FlowContext["dialog"],
  title: string,
  options: (Omit<DialogSelectOption<T>, "onSelect"> & { value: T })[],
): Promise<T | null> {
  return new Promise((resolve) => {
    dialog.replace(
      () => (
        <DialogSelect
          title={title}
          persistent
          options={options.map((option) => ({ ...option, onSelect: () => resolve(option.value) }))}
        />
      ),
      () => resolve(null),
    )
    // replace() resets the store's persistent flag; re-arm it for this step.
    dialog.setPersistent(true)
  })
}

// On a fresh install the configure flow is a forced setup gate, so an
// unrecoverable failure must not silently drop the user into an unconfigured
// chat: print the reason as an exit epilogue (shown after the TUI tears down)
// and quit the app. With a provider already connected — the startup key
// re-check, /configure on a working install — there is a chat to go back to,
// and quitting an app the user was in the middle of using over a login timeout
// or one failed token exchange is worse than the failure itself: show the
// reason as a toast and close the dialog instead.
function failSetup(ctx: FlowContext, message: string) {
  if (ctx.connected()) {
    ctx.toast.show({
      variant: "error",
      title: "CoDev Code setup failed",
      message: `${message}. Run /configure to try again.`,
      duration: 10000,
    })
    ctx.dialog.clear()
    return
  }
  ctx.epilogue(`CoDev Code setup failed: ${message}\nRun \`codev configure\` to try again.`)
  ctx.exit()
}

async function runSsoFlow(ctx: FlowContext) {
  const [status, setStatus] = createSignal("Starting SSO login...")
  const [authUrl, setAuthUrl] = createSignal<string>()
  const [pasteError, setPasteError] = createSignal<string>()
  // Locks the paste field once a code is accepted (or the browser callback
  // lands): the token exchange and every gateway call after it are async, so
  // without this the input stays live and it looks like Enter did nothing.
  const [busy, setBusy] = createSignal(false)
  let submitManualCode: ((pasted: string) => string | null) | undefined
  // Escape closes the login step (the dialog stays dismissable until a session
  // is in hand); its onClose aborts the attempt so login() closes the loopback
  // server and rejects instead of finishing later behind the user's back. If
  // nothing is configured yet, app.tsx's gate invariant reopens the entry
  // chooser — this step's escape is a Back, not a way into an unconfigured
  // chat. replace()/clear() also fire onClose, but by then login() has settled
  // and the abort is a no-op.
  const abort = new AbortController()

  ctx.dialog.replace(
    () => (
      <SsoView
        status={status}
        authUrl={authUrl}
        pasteError={pasteError}
        busy={busy}
        onPaste={(value) => {
          if (busy() || !submitManualCode) return
          const error = submitManualCode(value)
          setPasteError(error ?? undefined)
          // A null result means the code was accepted and login() is exchanging
          // it now — lock the field so Enter visibly took effect.
          if (!error) setBusy(true)
        }}
      />
    ),
    () => abort.abort(),
  )

  try {
    const session =
      (await silentSso()) ??
      (await login({
        onLog: setStatus,
        onReady(openBrowserFn, url, submit) {
          submitManualCode = submit
          setAuthUrl(url)
          openBrowserFn()
        },
        openUrl: open,
        signal: abort.signal,
      }))

    // Authenticated: everything below is non-interactive network work. Lock the
    // view (covers the browser-callback path, which never touched the field)
    // and the dialog: escaping now would drop the gate mid-setup.
    setBusy(true)
    ctx.dialog.setPersistent(true)
    setStatus("Fetching gateway configuration...")
    const config = await withRetries("Fetching gateway configuration", setStatus, () =>
      fetchCodevConfig(session.access_token),
    )
    saveCodevConfig(config)

    setStatus("Fetching gateway API key...")
    // A refusal — the gateway declined this account, e.g. an email domain
    // outside its allowlist — is neither retryable nor a reason to quit: the
    // manual path below works with a key issued by hand, so it lands there
    // with the gateway's own reason instead of in failSetup's generic
    // "setup failed". Same handling as codev-hub's install step.
    const minted = await withRetries("Fetching gateway API key", setStatus, () =>
      fetchApiKey(session.access_token),
    ).then(
      (key) => ({ key, refusal: undefined as string | undefined }),
      (err: unknown) => {
        if (!isKeyRefusal(err)) throw err
        return { key: "", refusal: err.reason }
      },
    )
    // The backend returns an empty key for accounts without a provisioned
    // gateway key — same as the hub, route those to manual entry.
    if (!minted.key) {
      ctx.toast.show({
        variant: minted.refusal ? "warning" : "info",
        message: minted.refusal
          ? `${minted.refusal}. Retrying won't change this — enter an API key issued to you by hand.`
          : "Your account has no gateway API key. Enter it manually.",
      })
      const pasted = await DialogPrompt.show(ctx.dialog, "API Key", { placeholder: "sk-...", persistent: true })
      if (!pasted?.trim()) return
      await runModelFlow(ctx, {
        apiKey: pasted.trim(),
        gatewayBaseUrl: config.gatewayUrl,
        authFileBaseUrl: config.gatewayUrl,
      })
      return
    }

    await runModelFlow(ctx, { apiKey: minted.key, gatewayBaseUrl: config.gatewayUrl })
  } catch (err) {
    // The user backed out with escape: the dialog is already closed and the
    // gate (if still unconfigured) has the entry chooser back up.
    if (isLoginCancelled(err)) return
    // login() is single-attempt (its auth code is single-use, so a silent
    // retry can't reuse it); the retryable backend steps have already spent
    // their budget by the time they throw here. Either way, fail the flow
    // rather than fall through to an unconfigured chat.
    failSetup(ctx, err instanceof Error ? err.message : String(err))
  }
}

// Pure view over the SSO controller's signals; safe to remount at any time.
function SsoView(props: {
  status: Accessor<string>
  authUrl: Accessor<string | undefined>
  pasteError: Accessor<string | undefined>
  busy: Accessor<boolean>
  onPaste: (value: string) => void
}) {
  const { theme } = useTheme()
  const clipboard = useClipboard()
  const [copied, setCopied] = createSignal(false)
  let textarea: TextareaRenderable | undefined

  // Lone "c" is the copy shortcut for the sign-in URL (parity with the codev
  // hub's Login): a pasted callback URL always arrives as one long string, so a
  // field that settles on a bare "c" can only be the shortcut. Copy the URL and
  // clear the field so the user can then paste the callback back.
  const onInput = (value: string) => {
    const url = props.authUrl()
    if (value !== "c" || !url || !clipboard.write) return
    void clipboard.write(url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
    textarea?.clear()
  }

  return (
    <DialogPrompt
      title="Login with SSO"
      // Escape is a Back while the sign-in is still waiting (see runSsoFlow);
      // once a session is in hand the step locks and the hint goes.
      persistent={props.busy()}
      busy={props.busy()}
      busyText="Signing in..."
      placeholder="Paste the callback URL or code here if the browser can't reach this machine"
      onConfirm={props.onPaste}
      onInput={onInput}
      ref={(t) => (textarea = t)}
      description={() => (
        <box gap={1}>
          <text fg={theme.textMuted}>{props.status()}</text>
          <Show when={props.authUrl()}>
            <text fg={theme.textMuted}>Complete the login in your browser, or open:</text>
            <Link href={props.authUrl()!} fg={theme.primary} />
            <text fg={copied() ? theme.success : theme.textMuted}>
              {copied() ? "Copied to clipboard" : "(press C to copy the link)"}
            </text>
          </Show>
          <Show when={props.pasteError()}>
            <text fg={theme.error}>{props.pasteError()}</text>
          </Show>
        </box>
      )}
    />
  )
}

interface GatewayCreds {
  apiKey: string
  // Where the provider block's baseURL points (normalized to /v1 at write).
  gatewayBaseUrl: string
  // Written to auth.json's base_url — set on the manual path only; SSO-minted
  // keys store no base_url, matching the hub (the gateway URL lives in the
  // config block of auth.json instead).
  authFileBaseUrl?: string
}

async function runModelFlow(ctx: FlowContext, creds: GatewayCreds) {
  // Replaces the current step with a locked status view (replace() clears the
  // persistent flag, so re-arm it). Used for every non-interactive step so the
  // gate stays put and nothing looks clickable while work is in flight.
  const setStatus = (text: string) => {
    ctx.dialog.replace(() => <StatusBox text={text} />)
    ctx.dialog.setPersistent(true)
  }

  setStatus("Fetching models...")
  let models: string[]
  try {
    // No fallback model: a config pointing at an unreachable gateway or a bad
    // key would just fail on the first chat. Silently retry, then quit rather
    // than drop into an unconfigured chat.
    models = await withRetries("Fetching models", setStatus, () => fetchModels(creds.apiKey, creds.gatewayBaseUrl))
    // Gateway-reported windows override the static table in the config block
    // written below (limitsFor's remote tier). Never blocks the flow:
    // fetchModelWindows returns {} on any failure and an empty map is not
    // cached, so the static per-model table stands in.
    cacheModelLimits(await fetchModelWindows(creds.apiKey, creds.gatewayBaseUrl))
  } catch (err) {
    failSetup(
      ctx,
      `couldn't fetch models after ${RETRIES} retries: ${err instanceof Error ? err.message : String(err)}`,
    )
    return
  }

  const model = await showSelect(
    ctx.dialog,
    "Choose default model",
    models.map((id) => ({ title: id, value: id })),
  )
  if (model === null) return

  // Swap the still-interactive list for a status view: writing auth.json and
  // PATCHing the global config is async, and a live list makes it look like the
  // selection didn't register.
  setStatus(`Configuring ${model}...`)
  try {
    saveApiKey({ apiKey: creds.apiKey, baseUrl: creds.authFileBaseUrl, model })
    await withRetries("Applying configuration", setStatus, async () => {
      // The key goes into opencode's auth.json (registry merge by provider id,
      // same as the custom-provider flow) and the config block stays keyless —
      // codev.json must not carry the credential. Auth first: a keyless config
      // with no auth entry is a provider that 401s on the first chat.
      await ctx.sdk.client.auth.set({ providerID: GATEWAY_PROVIDER.id, auth: { type: "api", key: creds.apiKey } })
      // A provider the user disconnected earlier sits in disabled_providers,
      // which outranks everything this flow writes: the registry skips it, no
      // provider connects, and the gate reopens right over the success toast —
      // forever, since each retry rewrites the block but never the flag.
      const disabled = ctx.sync.data.config.disabled_providers ?? []
      const result = await ctx.sdk.client.global.config.update({
        config: {
          ...buildGatewayConfig({
            baseUrl: creds.gatewayBaseUrl,
            model,
            models,
          }),
          ...(disabled.includes(GATEWAY_PROVIDER.id)
            ? { disabled_providers: disabled.filter((id) => id !== GATEWAY_PROVIDER.id) }
            : {}),
        },
      })
      if (result.error) throw new Error(JSON.stringify(result.error))
    })
    // The config block deliberately pins no top-level `model` (it would outrank
    // every later /models switch on restart), so persist the choice as the most
    // recent selection instead — the highest-priority source a switch can still
    // replace. Dispose first like the custom-provider flow does: config.update
    // only forks the instance reload, so a bootstrap can otherwise race it and
    // come back without the new provider. Skip the seed rather than let
    // model.set warn about an unknown provider mid-onboarding if it does.
    await ctx.sdk.client.instance.dispose()
    await ctx.sync.bootstrap()
    if (ctx.sync.data.provider.some((item) => item.id === GATEWAY_PROVIDER.id && !!item.models[model]))
      ctx.local.model.set({ providerID: GATEWAY_PROVIDER.id, modelID: model }, { recent: true })
    ctx.toast.show({ variant: "info", message: `CoDev Code configured — using ${model}` })
    // A fresh sign-in un-stalls the background stats push — send any backlog
    // now instead of waiting for the next launch. Detached and gated inside
    // (opt-out env, signed-in, shared lock); never blocks the dialog.
    spawnStatsDaemon()
    ctx.dialog.clear()
  } catch (err) {
    failSetup(ctx, err instanceof Error ? err.message : String(err))
  }
}
