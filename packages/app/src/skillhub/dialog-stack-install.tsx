import type { SkillStackAgent, SkillStackCard, SkillStackErrorCode } from "@opencode-ai/sdk/v2/client"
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
import { useServerSDK } from "@/context/server-sdk"
import { displayName } from "@/pages/layout/helpers"
import { showToast } from "@/utils/toast"
import { AGENT_CHOICE_KEY, AGENT_ROWS, rememberedAgents } from "./dialog-install"
import { hubError } from "./hub-error"
import { createStackInstallModel, type StackInstallDeps, type StackResult } from "./stack-install-model"

// Install a Skill Stack through the server's v2.skillhub routes — no Electron
// bridge, so this works against whichever server the app is connected to and
// the install lands on the host that runs the agent. The scope is a project of
// that server or global; "project" is resolved server-side from the directory
// the request is scoped to, never from a path the renderer sends.

export function DialogStackInstall(props: { stack: SkillStackCard }) {
  const dialog = useDialog()
  const language = useLanguage()
  const layout = useLayout()
  const serverSDK = useServerSDK()

  const projects = createMemo(() => layout.projects.list())
  const preselected = createMemo(
    () => projects().find((project) => project.worktree === layout.home.selection().directory) ?? projects()[0],
  )
  const [selectedProject, setSelectedProject] = createSignal(preselected())
  const [form, setForm] = createStore({
    scope: (preselected() ? "project" : "global") as "project" | "global",
    agents: rememberedAgents() as SkillStackAgent[],
  })

  const model = createStackInstallModel(deps(serverSDK))

  const toggleAgent = (agent: SkillStackAgent, checked: boolean) => {
    if (agent === "codev") return
    setForm("agents", (current) => {
      const next = current.filter((a) => a !== agent)
      if (checked) next.push(agent)
      return next
    })
  }

  const start = async () => {
    try {
      localStorage.setItem(AGENT_CHOICE_KEY, JSON.stringify(form.agents))
    } catch {
      // Remember-last-choice only; a blocked localStorage changes nothing.
    }
    const directory = form.scope === "project" ? selectedProject()?.worktree : undefined
    await model.prepare({
      slug: props.stack.slug,
      scope: form.scope === "project" && directory ? "project" : "global",
      // Copied out of the store: the SDK serialises the body, and a store's
      // reactive Proxy is not what we want on the wire.
      agents: [...form.agents],
      directory,
    })
    if (model.state.phase === "done" && model.state.outcome) {
      showToast(
        language.t("skillstack.install.success.title", {
          installed: String(model.state.outcome.installed.length),
          total: String(model.state.prepared?.skills.length ?? model.state.outcome.installed.length),
          name: props.stack.name,
        }),
      )
    }
  }

  const finish = async (mode: "skip-existing" | "overwrite") => {
    const total = model.state.prepared?.skills.length ?? 0
    await model.install(mode)
    if (model.state.phase === "done" && model.state.outcome) {
      showToast(
        language.t("skillstack.install.success.title", {
          installed: String(model.state.outcome.installed.length),
          total: String(total),
          name: props.stack.name,
        }),
      )
    }
  }

  const errorText = () => {
    const error = model.state.error
    if (!error) return undefined
    return `${language.t(errorKey(error.code))} (${error.message})`
  }

  const busy = () => model.state.phase === "preparing" || model.state.phase === "installing"

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitle>{language.t("skillstack.install.title", { name: props.stack.name })}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex w-full flex-col gap-5 px-4 pt-4 pb-2">
        <Show when={model.state.phase === "form" || busy()}>
          <div class="flex flex-col gap-2">
            <div class="select-none text-[13px] font-[530] leading-none text-v2-text-text-base">
              {language.t("skillstack.install.scope.label")}
            </div>
            <RadioGroupV2
              value={form.scope}
              onChange={(value) => setForm("scope", value as "project" | "global")}
              class="flex flex-col gap-2"
            >
              <RadioItemV2
                value="project"
                disabled={projects().length === 0}
                label={language.t("skillstack.install.scope.project")}
              />
              <Show when={form.scope === "project" && projects().length > 0}>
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
              <RadioItemV2 value="global" label={language.t("skillstack.install.scope.global")} />
            </RadioGroupV2>
          </div>

          <div class="flex flex-col gap-2">
            <div class="select-none text-[13px] font-[530] leading-none text-v2-text-text-base">
              {language.t("skillstack.install.agents.label")}
            </div>
            <For each={AGENT_ROWS}>
              {(row) => (
                <CheckboxV2
                  label={row.label}
                  description={row.agent === "codev" ? language.t("skillstack.install.agents.locked") : undefined}
                  checked={form.agents.includes(row.agent)}
                  disabled={row.agent === "codev"}
                  onChange={(checked) => toggleAgent(row.agent, checked)}
                />
              )}
            </For>
          </div>

          <Show when={busy()}>
            <div class="flex items-center gap-2 text-[13px] text-v2-text-text-muted">
              <LoaderV2 class="size-4" />
              {language.t(
                model.state.phase === "preparing" ? "skillstack.install.preparing" : "skillstack.install.installing",
              )}
            </div>
          </Show>

          <Show when={errorText()}>
            <div class="text-[13px] text-v2-text-text-danger">{errorText()}</div>
          </Show>
        </Show>

        <Show when={model.state.phase === "conflicts" && model.state.prepared}>
          {(prepared) => (
            <div class="flex flex-col gap-2">
              <div class="text-[13px] font-[530] text-v2-text-text-base">
                {language.t("skillstack.install.conflicts.title", { count: String(prepared().conflicts.length) })}
              </div>
              <div class="text-[13px] text-v2-text-text-muted break-words">
                {language.t("skillstack.install.conflicts.description", { names: prepared().conflicts.join(", ") })}
              </div>
            </div>
          )}
        </Show>

        <Show when={model.state.phase === "done" && model.state.outcome}>
          {(outcome) => (
            <div class="flex flex-col gap-3">
              <ResultList
                label={language.t("skillstack.install.result.installed")}
                items={outcome().installed.map((s) => s.name)}
              />
              <ResultList
                label={language.t("skillstack.install.result.skipped")}
                items={outcome().skipped.map((s) => `${s.name} (${s.reason})`)}
              />
              <ResultList
                label={language.t("skillstack.install.result.failed")}
                items={outcome().failed.map((s) => `${s.name}: ${s.message}`)}
                danger
              />
            </div>
          )}
        </Show>
      </DialogBody>
      <DialogFooter>
        <Show when={model.state.phase === "form" || busy()}>
          <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
            {language.t("skillstack.install.cancel")}
          </ButtonV2>
          <ButtonV2 disabled={busy()} onClick={() => void start()}>
            {language.t("skillstack.install.confirm")}
          </ButtonV2>
        </Show>
        <Show when={model.state.phase === "conflicts"}>
          <ButtonV2 variant="ghost" onClick={() => void model.cancel()}>
            {language.t("skillstack.install.cancel")}
          </ButtonV2>
          <ButtonV2 variant="outline" onClick={() => void finish("skip-existing")}>
            {language.t("skillstack.install.conflicts.skip")}
          </ButtonV2>
          <ButtonV2 onClick={() => void finish("overwrite")}>
            {language.t("skillstack.install.conflicts.overwrite")}
          </ButtonV2>
        </Show>
        <Show when={model.state.phase === "done"}>
          <ButtonV2 onClick={() => dialog.close()}>{language.t("skillstack.install.done")}</ButtonV2>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}

function ResultList(props: { label: string; items: string[]; danger?: boolean }) {
  return (
    <Show when={props.items.length > 0}>
      <div class="flex flex-col gap-1">
        <div class="text-[13px] font-[530] text-v2-text-text-base">{props.label}</div>
        <For each={props.items}>
          {(item) => (
            <div
              class="font-mono text-[12px] break-all"
              classList={{ "text-v2-text-text-danger": props.danger, "text-v2-text-text-muted": !props.danger }}
            >
              {item}
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}

// Bind the model to the connected server. A per-directory client stamps the
// request with that directory, which is how the server knows which project
// "scope: project" means; global installs and stagings without a directory
// ride the server-level client.
function deps(serverSDK: ReturnType<typeof useServerSDK>): StackInstallDeps {
  const client = (directory?: string) =>
    directory
      ? serverSDK().createClient({ directory, throwOnError: false })
      : serverSDK().createClient({ throwOnError: false })
  return {
    async prepare(target) {
      const result = await client(target.directory).v2.skillhub.stack.prepare({
        slug: target.slug,
        skillStackPrepareInput: { scope: target.scope, agents: target.agents },
      })
      return result.data ? { ok: true, value: result.data.data } : failure(result.error)
    },
    async install(input) {
      const result = await client(input.directory).v2.skillhub.stack.install({
        skillStackInstallInput: { stagingID: input.stagingID, mode: input.mode },
      })
      return result.data ? { ok: true, value: result.data.data } : failure(result.error)
    },
    async discard(input) {
      await client(input.directory).v2.skillhub.stack.discard({ stagingID: input.stagingID })
    },
    // What a config update does too; the next request rebuilds the instance
    // with the new skills discovered.
    async refresh(directory) {
      await client(directory).instance.dispose()
    },
  }
}

function failure(error: unknown): StackResult<never> {
  return { ok: false, ...hubError(error) }
}

function errorKey(code: SkillStackErrorCode) {
  if (code === "auth") return "skillstack.error.auth"
  if (code === "network") return "skillhub.error.network"
  if (code === "not-found") return "skillstack.error.notFound"
  if (code === "expired") return "skillstack.error.expired"
  return "skillstack.error.unknown"
}
