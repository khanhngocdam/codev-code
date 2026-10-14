import { TextAttributes } from "@opentui/core"
import type {
  SkillStackAgent,
  SkillStackCard,
  SkillStackInstallMode,
  SkillStackPrepared,
  SkillStackScope,
} from "@opencode-ai/sdk/v2"
import { createMemo, createResource, createSignal } from "solid-js"
import { useData } from "../context/data"
import { useSDK } from "../context/sdk"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"
import { StatusBox } from "./dialog-custom-provider"

// Fork-only: `/stacks` — browse the CoDev SkillHub's Skill Stacks and install
// one into this project or globally. Every hub request goes through the
// server's v2.skillhub routes, so the install lands on the host that runs the
// agent (the same place `codev skill stack pull` would put it) and the TUI
// never touches the hub itself.
//
// Architecture note (see dialog-configure.tsx): dialog.replace stores the
// element FACTORY and solid may re-invoke it on unrelated re-renders, so all
// flow state lives in the awaited controller below; the views it shows are
// pure. And replace() fires every prior step's onClose — including when this
// flow advances itself — so "did the user escape?" is answered by checking
// whether the dialog still shows the step we put up, never by onClose.

interface FlowContext {
  dialog: ReturnType<typeof useDialog>
  sdk: ReturnType<typeof useSDK>
  toast: ReturnType<typeof useToast>
  data: ReturnType<typeof useData>
}

// DialogSelect is single-choice (a per-row toggle would need its own keybind,
// like dialog.mcp.toggle), so the agent set is picked from presets. CoDev Code
// is in every one and is folded in server-side regardless.
const AGENT_PRESETS: { title: string; description: string; value: SkillStackAgent[] }[] = [
  { title: "CoDev Code only", description: "this agent", value: ["codev"] },
  { title: "CoDev Code + Claude Code", description: ".claude/skills is shared", value: ["codev", "claude"] },
  {
    title: "All agents",
    description: "CoDev Code, Claude Code, Codex, OpenCode",
    value: ["codev", "claude", "codex", "opencode"],
  },
]

// The hub's listing is paged at 50; the local fuzzy filter covers that. A hub
// with more public stacks than one page needs server-side search wired to
// onFilter, which is not worth a debounce until it happens.
const LIST_LIMIT = "50"

export function DialogStack() {
  const ctx: FlowContext = { dialog: useDialog(), sdk: useSDK(), toast: useToast(), data: useData() }
  const { theme } = useTheme()
  ctx.dialog.setSize("large")

  const [loadError, setLoadError] = createSignal<unknown>()
  const [stacks] = createResource(() =>
    ctx.sdk.client.v2.skillhub.stack
      .list({ limit: LIST_LIMIT }, { throwOnError: true })
      .then((result) => result.data.data.items)
      // Catch so the rejected resource never reaches the memo below: reading
      // stacks() in an errored state re-throws and tears down the dialog.
      .catch((error: unknown) => {
        setLoadError(error)
        return undefined
      }),
  )
  const showError = createMemo(() => Boolean(loadError()))

  const options = createMemo<DialogSelectOption<SkillStackCard>[]>(() => {
    if (showError()) return []
    return (stacks() ?? []).map((card) => ({
      title: card.name,
      description: describe(card),
      value: card,
      onSelect: () => void runInstallFlow(ctx, card),
    }))
  })

  return (
    <DialogSelect
      title="Skill Stacks"
      placeholder="Search stacks..."
      options={options()}
      renderFilter={!showError()}
      locked={showError()}
      emptyView={
        showError() ? (
          <box paddingLeft={4} paddingRight={4}>
            <text fg={theme.error} attributes={TextAttributes.BOLD}>
              Could not load Skill Stacks
            </text>
            <text fg={theme.textMuted}>{errorMessage(loadError())}</text>
          </box>
        ) : stacks.loading ? (
          <box paddingLeft={4}>
            <text fg={theme.textMuted}>Loading...</text>
          </box>
        ) : undefined
      }
    />
  )
}

function describe(card: SkillStackCard): string {
  const counts = `${card.skillCount} skill${card.skillCount === 1 ? "" : "s"} · ${card.memberCount} member${card.memberCount === 1 ? "" : "s"}`
  const summary = card.description.replace(/\s+/g, " ").trim()
  return summary ? `${counts} — ${summary}` : counts
}

async function runInstallFlow(ctx: FlowContext, card: SkillStackCard) {
  const scope = await showSelect<SkillStackScope>(ctx.dialog, `Install ${card.name} to:`, [
    { title: "This project", description: "recommended", value: "project" },
    { title: "Global", description: "every project on this machine", value: "global" },
  ])
  if (scope === null) return

  const agents = await showSelect(ctx.dialog, "Install for which agents?", AGENT_PRESETS)
  if (agents === null) return

  const downloading = () => <StatusBox text={`Downloading ${card.name}...`} />
  ctx.dialog.replace(downloading)
  const prepared = await ctx.sdk.client.v2.skillhub.stack.prepare({
    slug: card.slug,
    skillStackPrepareInput: { scope, agents },
  })
  if (!prepared.data) return fail(ctx, `Could not prepare ${card.name}`, prepared.error)
  const plan = prepared.data.data
  if (!stillShowing(ctx.dialog, downloading)) return void discard(ctx, plan)

  const mode =
    plan.conflicts.length === 0
      ? "skip-existing"
      : await showSelect<SkillStackInstallMode>(
          ctx.dialog,
          `${plan.conflicts.length} of these skills already installed`,
          [
            { title: "Skip them, install the rest", description: plan.conflicts.join(", "), value: "skip-existing" },
            { title: "Overwrite them", description: "discards any local edits", value: "overwrite" },
          ],
        )
  if (mode === null) return void discard(ctx, plan)

  const installing = () => <StatusBox text={`Installing ${plan.skills.length} skill(s)...`} />
  ctx.dialog.replace(installing)
  const installed = await ctx.sdk.client.v2.skillhub.stack.install({
    skillStackInstallInput: { stagingID: plan.stagingID, mode },
  })
  if (!installed.data) return fail(ctx, `Could not install ${card.name}`, installed.error)
  const outcome = installed.data.data

  // The server discovers skills once per instance and nothing invalidates
  // that, so the model would not see the new skills until a restart. Disposing
  // the instance is what a config update does too; the next request rebuilds
  // it. Then refresh the TUI's own list.
  await ctx.sdk.client.instance.dispose().catch(() => undefined)
  await ctx.data.location.skill.refresh().catch(() => undefined)

  const parts = [`Installed ${outcome.installed.length} of ${plan.skills.length} skill(s) from ${card.name}`]
  if (outcome.skipped.length > 0) parts.push(`${outcome.skipped.length} skipped`)
  if (outcome.failed.length > 0) parts.push(`${outcome.failed.length} failed`)
  ctx.toast.show({
    variant: outcome.failed.length > 0 ? "warning" : "success",
    title: "Skill Stack installed",
    message: parts.join(", "),
    duration: 8000,
  })
  // Only close the dialog if the install step is still what's up — escaping
  // mid-install already did, and something else may have opened since.
  if (stillShowing(ctx.dialog, installing)) ctx.dialog.clear()
}

// Renders a select and resolves with the chosen value, or null once the user
// escapes. The onClose passed to replace() also fires when this flow advances
// to its next step, but by then the promise is already resolved with a value.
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
          renderFilter={false}
          options={options.map((option) => ({ ...option, onSelect: () => resolve(option.value) }))}
        />
      ),
      () => resolve(null),
    )
  })
}

// The dialog store types `element` as rendered JSX, but replace() stores the
// factory it was handed — which is exactly what lets a step recognise itself.
function stillShowing(dialog: FlowContext["dialog"], factory: () => unknown): boolean {
  return (dialog.stack[0]?.element as unknown) === factory
}

// The user walked away from a prepared stack: free its staging now rather
// than waiting for the server's TTL. Best effort — the TTL is the backstop.
function discard(ctx: FlowContext, plan: SkillStackPrepared) {
  void ctx.sdk.client.v2.skillhub.stack.discard({ stagingID: plan.stagingID }).catch(() => undefined)
}

function fail(ctx: FlowContext, title: string, error: unknown) {
  ctx.toast.show({ variant: "error", title, message: describeError(error), duration: 10000 })
  ctx.dialog.clear()
}

// The server answers with a SkillHubError carrying a code and a message the
// CLI already shows verbatim (`auth` names the command that signs in); other
// wire errors carry a message too, and anything else falls back to the
// generic formatter.
function describeError(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message
  }
  return errorMessage(error)
}
