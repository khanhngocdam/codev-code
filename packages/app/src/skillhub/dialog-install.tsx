import type { SkillHubInstallOutcome, SkillStackAgent } from "@opencode-ai/sdk/v2/client"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { CheckboxV2 } from "@opencode-ai/ui/v2/checkbox-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { RadioGroupV2, RadioItemV2 } from "@opencode-ai/ui/v2/radio-v2"
import { SelectV2 } from "@opencode-ai/ui/v2/select-v2"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { createMemo, createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { displayName } from "@/pages/layout/helpers"
import { showToast } from "@/utils/toast"
import { hubError } from "./hub-error"

// Fixed display order and labels — mirrors @codev/skillhub's SKILL_AGENTS /
// AGENT_LABELS without importing the node package. CoDev Code is rendered
// locked; the server re-adds it regardless, so the lock holds even against a
// tampered client.
export const AGENT_ROWS: { agent: SkillStackAgent; label: string }[] = [
  { agent: "codev", label: "CoDev Code" },
  { agent: "claude", label: "Claude Code" },
  { agent: "codex", label: "Codex" },
  { agent: "opencode", label: "OpenCode" },
]

// Shared with the stack install dialog so one remembered choice serves both.
export const AGENT_CHOICE_KEY = "skillhub.install.agents"

export function rememberedAgents(): SkillStackAgent[] {
  try {
    const raw = localStorage.getItem(AGENT_CHOICE_KEY)
    if (!raw) return ["codev"]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return ["codev"]
    const valid = AGENT_ROWS.map((row) => row.agent).filter((agent) => parsed.includes(agent))
    return valid.includes("codev") ? valid : ["codev", ...valid]
  } catch {
    return ["codev"]
  }
}

// Install one skill through the server's v2.skillhub routes: the server it is
// connected to downloads the skill and installs it where the agent runs, so
// "This project" is valid for every project that server knows — local, WSL,
// sandbox, or remote — and "project" is resolved server-side from the
// directory the request is scoped to, never from a path the client sends.
export function DialogSkillInstall(props: { id: string; name: string; version?: string }) {
  const dialog = useDialog()
  const language = useLanguage()
  const layout = useLayout()
  const platform = usePlatform()
  const server = useServer()
  const serverSDK = useServerSDK()

  const projects = createMemo(() => layout.projects.list())
  const preselected = createMemo(
    () => projects().find((project) => project.worktree === layout.home.selection().directory) ?? projects()[0],
  )
  const [selectedProject, setSelectedProject] = createSignal(preselected())

  const [state, setState] = createStore({
    scope: (preselected() ? "project" : "global") as "project" | "global",
    agents: rememberedAgents(),
    phase: "form" as "form" | "installing" | "signing-in" | "overwrite" | "done",
    needsAuth: false,
    error: undefined as string | undefined,
    existingPath: undefined as string | undefined,
    outcome: undefined as SkillHubInstallOutcome | undefined,
  })

  // The hub's sign-in is the shared ~/.codev-hub session on the machine that
  // talks to the hub — the server's. The app's own SSO flow writes that file
  // on this machine, which only helps when this machine is the server.
  const canSignIn = createMemo(() => Boolean(platform.gatewaySso) && server.isLocal())

  const toggleAgent = (agent: SkillStackAgent, checked: boolean) => {
    if (agent === "codev") return
    setState("agents", (current) => {
      const next = current.filter((a) => a !== agent)
      if (checked) next.push(agent)
      return next
    })
  }

  const install = async (force: boolean) => {
    const directory = state.scope === "project" ? selectedProject()?.worktree : undefined
    setState({ phase: "installing", needsAuth: false, error: undefined })
    try {
      localStorage.setItem(AGENT_CHOICE_KEY, JSON.stringify(state.agents))
    } catch {
      // Remember-last-choice only; a blocked localStorage changes nothing.
    }
    // A per-directory client stamps the request with that project, which is
    // how the server knows what "project" means; global rides the default.
    const client = directory
      ? serverSDK().createClient({ directory, throwOnError: false })
      : serverSDK().createClient({ throwOnError: false })
    const result = await client.v2.skillhub.skill.install({
      id: props.id,
      // Copied out of the store: the SDK serialises the body, and a store's
      // reactive Proxy is not what we want on the wire.
      skillHubInstallInput: { scope: directory ? "project" : "global", agents: [...state.agents], force },
    })
    if (result.data) {
      // Skill discovery is cached per server instance and nothing else
      // invalidates it — what a config update does too; the next request
      // rebuilds it with the new skill discovered.
      await client.instance.dispose().catch(() => undefined)
      setState({ phase: "done", outcome: result.data.data })
      showToast(language.t("skillhub.install.success.title", { name: props.name }))
      return
    }
    const error = hubError(result.error)
    if (error.code === "already-installed") {
      const match = /^Already installed at (.+)\. Pass --force/.exec(error.message)
      setState({ phase: "overwrite", existingPath: match?.[1] ?? error.message })
      return
    }
    if (error.code === "auth") {
      setState({ phase: "form", needsAuth: true, error: language.t("skillhub.install.error.auth") })
      return
    }
    const key = error.code === "network" ? "skillhub.error.network" : "skillhub.install.error.failed"
    setState({ phase: "form", error: `${language.t(key)} (${error.message})` })
  }

  const signIn = async () => {
    const sso = platform.gatewaySso
    if (!sso) return
    setState({ phase: "signing-in", error: undefined })
    const failure = await sso.startLogin().then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    // A cancelled login is the user pressing Cancel below, not a failure —
    // cancelSignIn already put the form back.
    if (failure?.includes("cancelled")) return
    if (failure !== undefined) {
      setState({ phase: "form", error: failure })
      return
    }
    setState("needsAuth", false)
    await install(false)
  }

  const cancelSignIn = async () => {
    await platform.gatewaySso?.cancelLogin().catch(() => {})
    setState({ phase: "form" })
  }

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitle>{language.t("skillhub.install.title", { name: props.name })}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex w-full flex-col gap-5 px-4 pt-4 pb-2">
        <Show when={state.phase === "form" || state.phase === "installing"}>
          <div class="flex flex-col gap-2">
            <div class="select-none text-[13px] font-[530] leading-none text-v2-text-text-base">
              {language.t("skillhub.install.scope.label")}
            </div>
            <RadioGroupV2
              value={state.scope}
              onChange={(value) => setState("scope", value as "project" | "global")}
              class="flex flex-col gap-2"
            >
              <RadioItemV2
                value="project"
                disabled={projects().length === 0}
                label={language.t("skillhub.install.scope.project")}
              />
              <Show when={state.scope === "project" && projects().length > 0}>
                <SelectV2
                  appearance="inline"
                  class="ml-6"
                  options={projects()}
                  current={selectedProject()}
                  value={(project) => project.worktree}
                  label={(project) => displayName(project)}
                  onSelect={(project) => {
                    if (project) setSelectedProject(project)
                  }}
                />
              </Show>
              <RadioItemV2 value="global" label={language.t("skillhub.install.scope.global")} />
            </RadioGroupV2>
          </div>

          <div class="flex flex-col gap-2">
            <div class="select-none text-[13px] font-[530] leading-none text-v2-text-text-base">
              {language.t("skillhub.install.agents.label")}
            </div>
            <For each={AGENT_ROWS}>
              {(row) => (
                <CheckboxV2
                  label={row.label}
                  description={row.agent === "codev" ? language.t("skillhub.install.agents.locked") : undefined}
                  checked={state.agents.includes(row.agent)}
                  disabled={row.agent === "codev"}
                  onChange={(checked) => toggleAgent(row.agent, checked)}
                />
              )}
            </For>
          </div>

          <Show when={state.error}>
            <div class="text-[13px] text-v2-text-text-danger">{state.error}</div>
          </Show>
        </Show>

        <Show when={state.phase === "signing-in"}>
          <div class="flex flex-col items-center gap-3 py-6">
            <LoaderV2 class="size-5" />
            <div class="text-[13px] text-v2-text-text-muted">{language.t("skillhub.install.signin.waiting")}</div>
          </div>
        </Show>

        <Show when={state.phase === "overwrite"}>
          <div class="flex flex-col gap-2">
            <div class="text-[13px] font-[530] text-v2-text-text-base">
              {language.t("skillhub.install.overwrite.title")}
            </div>
            <div class="text-[13px] text-v2-text-text-muted break-all">
              {language.t("skillhub.install.overwrite.description", { path: state.existingPath ?? "" })}
            </div>
          </div>
        </Show>

        <Show when={state.phase === "done" && state.outcome}>
          {(outcome) => (
            <div class="flex flex-col gap-2">
              <div class="text-[13px] font-[530] text-v2-text-text-base">
                {language.t("skillhub.install.success.title", { name: outcome().name })}
              </div>
              <For each={outcome().placements}>
                {(placement) => (
                  <div class="font-mono text-[12px] text-v2-text-text-muted break-all">
                    {placement.path}
                    {placement.mode === "store" ? "" : ` (${placement.mode})`}
                  </div>
                )}
              </For>
            </div>
          )}
        </Show>
      </DialogBody>
      <DialogFooter>
        <Show when={state.phase === "form" || state.phase === "installing"}>
          <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
            {language.t("skillhub.install.cancel")}
          </ButtonV2>
          <Show
            when={state.needsAuth && canSignIn()}
            fallback={
              <ButtonV2 disabled={state.phase === "installing"} onClick={() => void install(false)}>
                {state.phase === "installing"
                  ? language.t("skillhub.install.installing")
                  : language.t("skillhub.install.confirm")}
              </ButtonV2>
            }
          >
            <ButtonV2 onClick={() => void signIn()}>{language.t("skillhub.install.signin")}</ButtonV2>
          </Show>
        </Show>
        <Show when={state.phase === "signing-in"}>
          <ButtonV2 variant="ghost" onClick={() => void cancelSignIn()}>
            {language.t("skillhub.install.cancel")}
          </ButtonV2>
        </Show>
        <Show when={state.phase === "overwrite"}>
          <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
            {language.t("skillhub.install.cancel")}
          </ButtonV2>
          <ButtonV2 onClick={() => void install(true)}>{language.t("skillhub.install.overwrite.confirm")}</ButtonV2>
        </Show>
        <Show when={state.phase === "done"}>
          <ButtonV2 onClick={() => dialog.close()}>{language.t("skillhub.install.done")}</ButtonV2>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}
