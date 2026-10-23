import type { Config } from "@opencode-ai/sdk/v2/client"
import { Button } from "@opencode-ai/ui/button"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { Dialog } from "@opencode-ai/ui/dialog"
import { TextField } from "@opencode-ai/ui/text-field"
import { createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useModels } from "@/context/models"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import type { GatewaySsoState } from "@/gateway/types"
import { showToast } from "@/utils/toast"
import { DialogCustomProvider } from "@/components/dialog-custom-provider"

const PROVIDER_WAIT_MS = 15_000
const PROVIDER_POLL_MS = 250

type Step =
  | { kind: "menu" }
  | { kind: "sso" }
  | { kind: "apikey"; refused?: string }
  | { kind: "model"; models: string[] }
  | { kind: "busy"; text: string }

// The desktop twin of the TUI's DialogConfigure: a persistent dialog the
// configure gate keeps open while no provider is configured. Unlike the TUI
// (whose dialog system swaps element factories per step), the whole flow lives
// in this one component as internal steps, so persistence is armed once.
//
// `dismissable` is for the entry points the user chose to open — the "Get a new
// API Key" command. The gate's copy must stay trapped (there is no configured
// provider to go back to), but a dialog opened on purpose needs a way out, and
// since this one hides its close button and a backdrop click no longer closes
// anything, leaving it persistent would strand whoever changed their mind.
// `expired` is the gate re-trapping a configured install whose SSO session
// died: the menu says why the screen is back.
export function DialogConfigure(props: { dismissable?: boolean; expired?: boolean } = {}) {
  const dialog = useDialog()
  const language = useLanguage()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const models = useModels()

  const sso = platform.gatewaySso!
  const [step, setStep] = createSignal<Step>({ kind: "menu" })
  const [ssoState, setSsoState] = createSignal<GatewaySsoState>({ phase: "idle", status: "" })
  const [pasteError, setPasteError] = createSignal<string>()
  const [pasteBusy, setPasteBusy] = createSignal(false)
  const [copied, setCopied] = createSignal(false)

  onMount(() => {
    dialog.setPersistent(!props.dismissable)
    void sso.getState().then(setSsoState)
    onCleanup(sso.subscribe(setSsoState))
  })

  const fail = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    // A cancelled login is the user pressing Back, not a failure.
    if (message.includes("cancelled")) {
      setStep({ kind: "menu" })
      return
    }
    showToast({ title: language.t("gateway.configure.error.title"), description: message })
    // The gate's invariant reopens the dialog on a fresh entry screen, so a
    // failed attempt never traps the user mid-flow.
    dialog.setPersistent(false)
    dialog.close()
  }

  const runSso = async () => {
    setStep({ kind: "sso" })
    setPasteError(undefined)
    setPasteBusy(false)
    try {
      await sso.startLogin()
      setStep({ kind: "busy", text: language.t("gateway.configure.status.setup") })
      const setup = await sso.fetchSetup()
      if (!setup.hasApiKey) {
        setStep({ kind: "apikey", refused: setup.keyRefused })
        return
      }
      await toModels()
    } catch (error) {
      fail(error)
    }
  }

  const cancelSso = async () => {
    await sso.cancelLogin().catch(() => {})
    setStep({ kind: "menu" })
  }

  const submitPaste = async (value: string) => {
    if (!value.trim() || pasteBusy()) return
    const error = await sso.submitCode(value)
    setPasteError(error ?? undefined)
    if (error === null) setPasteBusy(true)
  }

  const submitApiKey = async (value: string) => {
    const key = value.trim()
    if (!key) return
    setStep({ kind: "busy", text: language.t("gateway.configure.status.setup") })
    try {
      await sso.setManualApiKey(key)
      await toModels()
    } catch (error) {
      fail(error)
    }
  }

  const toModels = async () => {
    setStep({ kind: "busy", text: language.t("gateway.configure.status.models") })
    const list = await sso.fetchModels()
    setStep({ kind: "model", models: list })
  }

  const choose = async (model: string) => {
    setStep({ kind: "busy", text: language.t("gateway.configure.status.configuring", { model }) })
    try {
      const result = await sso.complete(model)
      const client = serverSDK().client
      // The key goes into opencode's auth.json (registry merge by provider id,
      // same as the custom-provider dialog) and the config block stays keyless
      // — codev.json must not carry the credential. Auth first: a keyless
      // config with no auth entry is a provider that 401s on the first chat.
      await client.auth.set({ providerID: result.providerID, auth: { type: "api", key: result.apiKey } })
      // A provider the user disconnected earlier sits in disabled_providers,
      // which outranks everything this flow writes: the registry skips it, the
      // gate sees nothing connected, and this dialog reopens right over the
      // success toast — forever, since each retry rewrites the block but never
      // the flag. Same guard as the custom-provider dialog's save.
      const disabled = serverSync().data.config.disabled_providers ?? []
      // Raw update instead of serverSync().updateConfig: its onSuccess refetch
      // races the forked server-side instance reload. The explicit dispose
      // below emits global.disposed, which refreshes every window (mirrors the
      // TUI's update -> dispose -> bootstrap ordering).
      await client.global.config.update({
        config: {
          ...result.config,
          ...(disabled.includes(result.providerID)
            ? { disabled_providers: disabled.filter((id) => id !== result.providerID) }
            : {}),
        } as Config,
      })
      await client.global.dispose()
      const arrived = await waitForModel(result.providerID, model)
      if (arrived) {
        models.recent.push({ providerID: result.providerID, modelID: model })
        models.setVisibility({ providerID: result.providerID, modelID: model }, true)
      }
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("gateway.configure.success.title"),
        description: language.t("gateway.configure.success.description", { model }),
      })
      dialog.setPersistent(false)
      dialog.close()
    } catch (error) {
      fail(error)
    }
  }

  const waitForModel = async (providerID: string, model: string) => {
    const deadline = Date.now() + PROVIDER_WAIT_MS
    while (Date.now() < deadline) {
      if (serverSync().data.provider.all.get(providerID)?.models[model]) return true
      await new Promise((resolve) => setTimeout(resolve, PROVIDER_POLL_MS))
    }
    return false
  }

  const openCustomProvider = () => {
    void dialog.push(() => <DialogCustomProvider onBack={() => dialog.close()} />)
  }

  const openConnectProvider = () => {
    void import("@/components/dialog-connect-provider").then(({ DialogConnectProvider }) => {
      void dialog.push(() => <DialogConnectProvider />)
    })
  }

  const copyAuthUrl = () => {
    const url = ssoState().authUrl
    if (!url) return
    void navigator.clipboard.writeText(url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  return (
    <Dialog class="h-full" transition hideClose={!props.dismissable}>
      <div class="flex flex-col gap-6 px-5 py-4 w-[440px] max-w-full">
        <Switch>
          <Match when={step().kind === "menu"}>
            <div class="flex flex-col gap-1">
              <div class="text-16-medium text-text-strong">{language.t("gateway.configure.title")}</div>
              <p class="text-14-regular text-text-base">
                {props.expired ? language.t("gateway.configure.expired") : language.t("gateway.configure.description")}
              </p>
            </div>
            <div class="flex flex-col gap-2">
              <MenuOption
                title={language.t("gateway.configure.option.sso.title")}
                description={language.t("gateway.configure.option.sso.description")}
                onClick={() => void runSso()}
              />
              <MenuOption
                title={language.t("gateway.configure.option.custom.title")}
                description={language.t("gateway.configure.option.custom.description")}
                onClick={openCustomProvider}
              />
              <MenuOption
                title={language.t("gateway.configure.option.connect.title")}
                description={language.t("gateway.configure.option.connect.description")}
                onClick={openConnectProvider}
              />
            </div>
          </Match>

          <Match when={step().kind === "sso"}>
            <div class="flex flex-col gap-1">
              <div class="text-16-medium text-text-strong">{language.t("gateway.configure.option.sso.title")}</div>
              <p class="text-14-regular text-text-base">{ssoState().status}</p>
            </div>
            <Show when={ssoState().authUrl}>
              {(url) => (
                <div class="flex flex-col gap-3">
                  <p class="text-14-regular text-text-base">{language.t("gateway.configure.sso.pending")}</p>
                  {/* The link itself, not only the buttons that act on it: when
                      the browser never opened — or opened on a machine that is
                      not this one — Copy link is a blind promise, and the URL
                      is what someone reads across to a phone. Wrapped rather
                      than truncated, since a clipped authorize URL is
                      unusable, and selectable so part of it can be taken.
                      Parity with the TUI, which prints the link. */}
                  <p class="text-12-mono text-text-weak break-all rounded-md border border-border-base px-3 py-2">
                    {url()}
                  </p>
                  <div class="flex gap-2">
                    <Button size="small" variant="secondary" onClick={() => platform.openExternal(url())}>
                      {language.t("gateway.configure.sso.open")}
                    </Button>
                    <Button size="small" variant="ghost" onClick={copyAuthUrl}>
                      {copied() ? language.t("gateway.configure.sso.copied") : language.t("gateway.configure.sso.copy")}
                    </Button>
                  </div>
                  <PasteField
                    busy={pasteBusy()}
                    error={pasteError()}
                    label={language.t("gateway.configure.sso.paste.label")}
                    placeholder={language.t("gateway.configure.sso.paste.placeholder")}
                    submitLabel={language.t("common.submit")}
                    onSubmit={submitPaste}
                  />
                </div>
              )}
            </Show>
            <Button size="small" variant="ghost" class="self-start" onClick={() => void cancelSso()}>
              {language.t("gateway.configure.back")}
            </Button>
          </Match>

          <Match when={step().kind === "apikey"}>
            <div class="flex flex-col gap-1">
              <div class="text-16-medium text-text-strong">{language.t("gateway.configure.apikey.title")}</div>
              <p class="text-14-regular text-text-base">
                {(() => {
                  const refused = (step() as Extract<Step, { kind: "apikey" }>).refused
                  return refused
                    ? language.t("gateway.configure.apikey.refused", { reason: refused })
                    : language.t("gateway.configure.apikey.description")
                })()}
              </p>
            </div>
            <PasteField
              busy={false}
              label={language.t("gateway.configure.apikey.label")}
              placeholder="sk-..."
              submitLabel={language.t("common.submit")}
              onSubmit={submitApiKey}
            />
            <Button size="small" variant="ghost" class="self-start" onClick={() => setStep({ kind: "menu" })}>
              {language.t("gateway.configure.back")}
            </Button>
          </Match>

          <Match when={step().kind === "model"}>
            <div class="text-16-medium text-text-strong">{language.t("gateway.configure.model.title")}</div>
            <div class="flex flex-col gap-1 overflow-y-auto max-h-[50vh]">
              <For each={(step() as Extract<Step, { kind: "model" }>).models}>
                {(model) => (
                  <Button variant="ghost" class="justify-start" onClick={() => void choose(model)}>
                    {model}
                  </Button>
                )}
              </For>
            </div>
          </Match>

          <Match when={step().kind === "busy"}>
            <p class="text-14-regular text-text-base">{(step() as Extract<Step, { kind: "busy" }>).text}</p>
          </Match>
        </Switch>
      </div>
    </Dialog>
  )
}

function MenuOption(props: { title: string; description: string; onClick: () => void }) {
  return (
    <button
      type="button"
      class="flex flex-col items-start gap-0.5 rounded-md border border-border-base px-4 py-3 text-left hover:bg-surface-raised-base-hover"
      onClick={() => props.onClick()}
    >
      <span class="text-14-medium text-text-strong">{props.title}</span>
      <span class="text-13-regular text-text-weak">{props.description}</span>
    </button>
  )
}

function PasteField(props: {
  busy: boolean
  error?: string
  label: string
  placeholder: string
  submitLabel: string
  onSubmit: (value: string) => void | Promise<void>
}) {
  const [value, setValue] = createSignal("")
  return (
    <form
      class="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        void props.onSubmit(value())
      }}
    >
      <TextField
        label={props.label}
        placeholder={props.placeholder}
        value={value()}
        onChange={setValue}
        disabled={props.busy}
        validationState={props.error ? "invalid" : undefined}
        error={props.error}
      />
      <Button type="submit" size="small" variant="secondary" class="self-start" disabled={props.busy}>
        {props.submitLabel}
      </Button>
    </form>
  )
}
