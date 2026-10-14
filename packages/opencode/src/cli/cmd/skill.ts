// Fork-only command: `codev skill` — the SkillHub workflow (search, pull,
// push, office) ported from `codevhub skill` so a standalone codev install
// can manage skills without the hub CLI. The heavy lifting lives in
// @codev/skillhub; this file owns yargs parsing and the clack interactive
// flows (the hub used Ink). Sessions ride the same ~/.codev-hub/auth.json the
// hub writes (via @codev/gateway), so a `codevhub login` also signs this in.
import type { Writable } from "node:stream"
import { MultiSelectPrompt } from "@clack/core"
import {
  S_BAR,
  S_BAR_END,
  S_CHECKBOX_ACTIVE,
  S_CHECKBOX_INACTIVE,
  S_CHECKBOX_SELECTED,
  confirm,
  intro,
  isCancel,
  limitOptions,
  log,
  note,
  outro,
  select,
  spinner,
  symbol,
} from "@clack/prompts"
import {
  AGENT_LABELS,
  SKILL_AGENTS,
  downloadStack,
  findStack,
  formatInstallResult,
  formatPublishResult,
  formatStackResult,
  getSkillMeta,
  hasSkillhubAuth,
  installResolvedSkill,
  installStack,
  officeCrossFlagError,
  ownerLabel,
  parseAgentList,
  planStackInstall,
  plannedSteps,
  preparePublishArchive,
  publishSkill,
  readStackArchive,
  runSkillInstall,
  runSkillOffice,
  runSkillPublish,
  runSkillSearch,
  runStackList,
  runStackPull,
  stripControlChars,
  type OfficeArgs,
  type OfficePlatform,
  type PublishArchive,
  type PublishStep,
  type Scope,
  type SkillAgent,
  type StackArchive,
  type StackCard,
  type StackInstallMode,
} from "@codev/skillhub"
import { UI } from "../ui"
import { cmd } from "./cmd"
import { interactiveAuth } from "./sso-prompt"

// `SkillHubCommand`, not `SkillCommand` — that name belongs to `codev debug
// skill` (cli/cmd/debug/skill.ts).
export const SkillHubCommand = cmd({
  command: "skill",
  describe: "search, install, and publish skills from the CoDev SkillHub",
  builder: (yargs) =>
    yargs
      .command(SkillSearchCommand)
      .command(SkillPullCommand)
      .command(SkillPushCommand)
      .command(SkillStackCommand)
      .command(SkillOfficeCommand)
      .demandCommand(),
  async handler() {},
})

const SkillSearchCommand = cmd({
  command: "search <query..>",
  describe: "search the public SkillHub registry",
  builder: (yargs) =>
    yargs
      .positional("query", {
        describe: "search terms",
        type: "string",
        array: true,
        demandOption: true,
      })
      .option("limit", {
        type: "number",
        default: 20,
        describe: "maximum number of results",
      })
      .option("json", {
        type: "boolean",
        default: false,
        describe: "print the results as one JSON line",
      }),
  handler: async (args) => {
    if (!Number.isInteger(args.limit) || args.limit <= 0) {
      console.error("Invalid --limit: expected a positive integer.")
      process.exitCode = 1
      return
    }
    process.exitCode = await runSkillSearch({
      query: args.query.join(" ").trim(),
      limit: args.limit,
      json: args.json,
    })
  },
})

const SkillPullCommand = cmd({
  command: "pull <target>",
  describe: "install a skill from the SkillHub",
  builder: (yargs) =>
    yargs
      .positional("target", {
        describe: "skill name or id",
        type: "string",
        demandOption: true,
      })
      .option("here", {
        type: "boolean",
        default: false,
        describe: "install under the current directory (.claude/.agents skills folders)",
      })
      .option("global", {
        type: "boolean",
        default: false,
        describe: "install under the home directory",
      })
      .option("dir", {
        type: "string",
        describe: "install into this exact directory — no agent folders, no links",
      })
      .option("agent", {
        type: "string",
        describe: `comma-separated agents to install for (${SKILL_AGENTS.join(", ")})`,
      })
      .option("all-agents", {
        type: "boolean",
        default: false,
        describe: "install for every supported agent",
      })
      // Deliberately no -f alias: elsewhere -f forces a cheap re-login, while
      // here the identical keystroke is an rm -rf of a skill directory that
      // may hold local edits. The reflex must not reach it.
      .option("force", {
        type: "boolean",
        default: false,
        describe: "overwrite an existing install",
      })
      .option("json", {
        type: "boolean",
        default: false,
        describe: "print the result as one JSON line",
      }),
  handler: async (args) => {
    // Cross-flag rules match the hub verbatim. Checked by hand rather than
    // yargs .conflicts() so the messages stay identical to the hub's.
    if (args.here && args.global) {
      console.error("Pass either --here or --global, not both.")
      process.exitCode = 1
      return
    }
    const location: Scope | undefined = args.here ? "current" : args.global ? "global" : undefined
    if (args.dir !== undefined && location !== undefined) {
      console.error("Pass either --dir or --here/--global, not both.")
      process.exitCode = 1
      return
    }
    if (args.dir !== undefined && (args.agent !== undefined || args.allAgents)) {
      console.error("--dir installs to an exact path; it can't be combined with --agent.")
      process.exitCode = 1
      return
    }
    const agents = args.allAgents
      ? [...SKILL_AGENTS]
      : args.agent !== undefined
        ? parseAgentList(args.agent)
        : undefined
    if (typeof agents === "string") {
      console.error(agents)
      process.exitCode = 1
      return
    }

    // Interactive + no explicit location: prompt for one. Otherwise
    // (--here/--global/--dir given, or piped/CI) go the plain path, where a
    // location must be explicit.
    const located = args.dir !== undefined || location !== undefined
    const interactive = process.stdin.isTTY === true && process.stdout.isTTY === true
    if (located || !interactive) {
      process.exitCode = await runSkillInstall({
        target: args.target,
        dir: args.dir,
        location,
        agents,
        force: args.force,
        json: args.json,
      })
      return
    }
    process.exitCode = await interactivePull(args.target, {
      agents,
      force: args.force,
      json: args.json,
    })
  },
})

const SkillPushCommand = cmd({
  command: "push <path>",
  describe: "publish a skill to the SkillHub",
  builder: (yargs) =>
    yargs
      .positional("path", {
        describe: "skill directory (with SKILL.md at its root) or a .zip archive",
        type: "string",
        demandOption: true,
      })
      .option("draft-only", {
        type: "boolean",
        default: false,
        describe: "upload as a DRAFT without submitting for review",
      })
      .option("auto-approve", {
        type: "boolean",
        default: false,
        describe: "approve immediately after submitting (admin only)",
      })
      .option("json", {
        type: "boolean",
        default: false,
        describe: "print the result as one JSON line",
      }),
  handler: async (args) => {
    // Interactive TTY (and not --json): preview + confirm before uploading.
    // Otherwise (piped/CI, or --json) the plain runner, which never confirms.
    const interactive = process.stdin.isTTY === true && process.stdout.isTTY === true && !args.json
    if (!interactive) {
      process.exitCode = await runSkillPublish({
        path: args.path,
        draftOnly: args.draftOnly,
        autoApprove: args.autoApprove,
        json: args.json,
      })
      return
    }
    process.exitCode = await interactivePush({
      path: args.path,
      draftOnly: args.draftOnly,
      autoApprove: args.autoApprove,
    })
  },
})

// A Skill Stack is a public namespace on the hub: a curated set of skills the
// hub serves as one composite ZIP, installed here as N ordinary skills into the
// same agent directories `skill pull` writes.
const SkillStackCommand = cmd({
  command: "stack",
  describe: "browse and install Skill Stacks — a team's whole skill set at once",
  builder: (yargs) => yargs.command(StackListCommand).command(StackPullCommand).demandCommand(),
  async handler() {},
})

const StackListCommand = cmd({
  command: "list [query..]",
  describe: "list the public Skill Stacks",
  builder: (yargs) =>
    yargs
      .positional("query", {
        describe: "filter by name, slug, or description",
        type: "string",
        array: true,
      })
      .option("limit", {
        type: "number",
        default: 20,
        describe: "maximum number of results",
      })
      .option("json", {
        type: "boolean",
        default: false,
        describe: "print the results as one JSON line",
      }),
  handler: async (args) => {
    if (!Number.isInteger(args.limit) || args.limit <= 0) {
      console.error("Invalid --limit: expected a positive integer.")
      process.exitCode = 1
      return
    }
    const query = (args.query ?? []).join(" ").trim()
    process.exitCode = await runStackList({
      query: query === "" ? undefined : query,
      limit: args.limit,
      json: args.json,
    })
  },
})

const StackPullCommand = cmd({
  command: "pull <slug>",
  describe: "install every skill in a Skill Stack",
  builder: (yargs) =>
    yargs
      .positional("slug", {
        describe: "stack slug (see `codev skill stack list`)",
        type: "string",
        demandOption: true,
      })
      .option("here", {
        type: "boolean",
        default: false,
        describe: "install under the current directory (.claude/.agents skills folders)",
      })
      .option("global", {
        type: "boolean",
        default: false,
        describe: "install under the home directory",
      })
      .option("dir", {
        type: "string",
        describe: "install into this exact directory — no agent folders, no links",
      })
      .option("agent", {
        type: "string",
        describe: `comma-separated agents to install for (${SKILL_AGENTS.join(", ")})`,
      })
      .option("all-agents", {
        type: "boolean",
        default: false,
        describe: "install for every supported agent",
      })
      // Deliberately no -o alias, for the same reason `skill pull` has no -f:
      // this flag is an rm -rf of skill directories that may hold local edits.
      .option("overwrite", {
        type: "boolean",
        default: false,
        describe: "replace skills from this stack that are already installed",
      })
      .option("skip-existing", {
        type: "boolean",
        default: false,
        describe: "leave already-installed skills alone and install the rest",
      })
      .option("json", {
        type: "boolean",
        default: false,
        describe: "print the result as one JSON line",
      }),
  handler: async (args) => {
    // Cross-flag rules match `skill pull` verbatim. Checked by hand rather than
    // yargs .conflicts() so the messages stay identical.
    if (args.here && args.global) {
      console.error("Pass either --here or --global, not both.")
      process.exitCode = 1
      return
    }
    const location: Scope | undefined = args.here ? "current" : args.global ? "global" : undefined
    if (args.dir !== undefined && location !== undefined) {
      console.error("Pass either --dir or --here/--global, not both.")
      process.exitCode = 1
      return
    }
    if (args.dir !== undefined && (args.agent !== undefined || args.allAgents)) {
      console.error("--dir installs to an exact path; it can't be combined with --agent.")
      process.exitCode = 1
      return
    }
    if (args.overwrite && args.skipExisting) {
      console.error("Pass either --overwrite or --skip-existing, not both.")
      process.exitCode = 1
      return
    }
    const agents = args.allAgents
      ? [...SKILL_AGENTS]
      : args.agent !== undefined
        ? parseAgentList(args.agent)
        : undefined
    if (typeof agents === "string") {
      console.error(agents)
      process.exitCode = 1
      return
    }
    const mode: StackInstallMode | undefined = args.overwrite
      ? "overwrite"
      : args.skipExisting
        ? "skip-existing"
        : undefined

    const located = args.dir !== undefined || location !== undefined
    const interactive = process.stdin.isTTY === true && process.stdout.isTTY === true
    if (located || !interactive) {
      process.exitCode = await runStackPull({
        slug: args.slug,
        dir: args.dir,
        location,
        agents,
        mode,
        json: args.json,
      })
      return
    }
    process.exitCode = await interactiveStackPull(args.slug, { agents, mode, json: args.json })
  },
})

// The interactive `skill stack pull`: name the stack before downloading it,
// preview what the archive actually holds, pick a scope and agents, and only
// then decide what to do about anything already installed. With --json the
// prompts render on stderr so stdout carries only the JSON result line.
async function interactiveStackPull(
  slug: string,
  opts: { agents?: SkillAgent[]; mode?: StackInstallMode; json: boolean },
): Promise<number> {
  const output: Writable | undefined = opts.json ? process.stderr : undefined
  if (!opts.json) {
    UI.empty()
    intro("Install skill stack")
  }

  const resolving = spinner({ output })
  resolving.start("Resolving stack...")
  // A private stack the user can see is absent from the public listing but
  // still downloads, so a miss here is not fatal — it only costs the title.
  const card = await findStack(slug)
  const shownName = stripControlChars(card?.name ?? slug)
  resolving.stop(card ? `Found ${shownName} by ${stripControlChars(ownerLabel(card.owner))}` : `Fetching ${slug}`)

  const downloading = spinner({ output })
  downloading.start("Downloading stack...")
  let archive: StackArchive
  try {
    archive = readStackArchive(await downloadStack(slug), slug)
  } catch (err) {
    downloading.stop(err instanceof Error ? err.message : String(err), 1)
    if (!opts.json) outro("Not installed")
    return 1
  }
  downloading.stop(`Downloaded ${archive.skills.length} skill(s)`)

  if (!opts.json) note(stackPreview(archive, card).join("\n"), "Stack contents")

  const location = await select({
    message: `Install ${shownName} to:`,
    options: [
      { label: "Current directory (recommended)", value: "current" as Scope },
      { label: "Global", value: "global" as Scope },
    ],
    output,
  })
  if (isCancel(location)) return 1

  const agents = opts.agents ?? (await pickAgents(output))
  if (agents === null) return 1

  const target = { kind: "agents" as const, agents, scope: location }
  const plan = await planStackInstall(archive, target)
  const mode =
    opts.mode ?? (plan.conflicts.length === 0 ? "skip-existing" : await pickStackMode(plan.conflicts, output))
  if (mode === null) return 1

  const installing = spinner({ output })
  installing.start("Installing...")
  const result = await installStack(archive, { target, mode, plan })
  installing.stop(`Installed ${result.installed.length} of ${archive.skills.length} skill(s)`)
  console.log(formatStackResult(result, opts.json))
  if (!opts.json) outro(result.failed.length > 0 ? "Done, with failures" : "Done")
  return result.failed.length > 0 ? 1 : 0
}

// Ask what to do about skills the stack shares with what is already on disk.
// Null means the user cancelled.
async function pickStackMode(conflicts: string[], output: Writable | undefined): Promise<StackInstallMode | null> {
  note(conflicts.map((name) => `  ${stripControlChars(name)}`).join("\n"), "Already installed")
  const choice = await select({
    message: `${conflicts.length} skill(s) from this stack are already installed:`,
    options: [
      { label: "Skip them, install the rest", value: "skip-existing" as StackInstallMode },
      { label: "Overwrite them (discards local edits)", value: "overwrite" as StackInstallMode },
    ],
    output,
  })
  if (isCancel(choice)) return null
  return choice
}

function stackPreview(archive: StackArchive, card: StackCard | null): string[] {
  const lines = [`${archive.skills.length} skill(s), ${formatBytes(archive.totalBytes)}`]
  for (const skill of archive.skills.slice(0, PREVIEW_FILE_LIMIT)) {
    lines.push(`  ${stripControlChars(skill.name)}`)
  }
  if (archive.skills.length > PREVIEW_FILE_LIMIT) {
    lines.push(`  … and ${archive.skills.length - PREVIEW_FILE_LIMIT} more`)
  }
  if (archive.skipped.length > 0) {
    lines.push(
      `Excluded: ${archive.skipped.map((item) => `${stripControlChars(item.name)} (${item.reason})`).join(", ")}`,
    )
  }
  // The listing counts skill records, but the archive holds folders keyed by
  // skill NAME — so two same-named skills in one namespace collapse into a
  // single folder server-side, and a skill with no uploaded ZIP is dropped
  // entirely. Say so rather than installing quietly fewer than advertised.
  const carried = archive.skills.length + archive.skipped.length
  if (card && card.skillCount > carried) {
    lines.push(`Note: the hub lists ${card.skillCount} skill(s) here, but the archive carries ${carried}.`)
  }
  return lines
}

const OFFICE_PLATFORMS = ["ubuntu", "macos", "windows"] as const
// Spellings people actually type, mapped to the `uname -m` names the bundles
// are published under (mirrors the hub's alias table).
const OFFICE_ARCHES = ["arm64", "aarch64", "x86_64", "x64", "intel"] as const

const SkillOfficeCommand = cmd({
  command: "office",
  describe: "download and install the CoDev Office offline skill bundle",
  builder: (yargs) =>
    yargs
      .option("platform", {
        choices: OFFICE_PLATFORMS,
        describe: "download another OS's bundle (implies --download-only when it differs from this machine)",
      })
      .option("arch", {
        choices: OFFICE_ARCHES,
        describe: "which Mac chip's bundle to fetch (macOS only)",
      })
      .option("dir", {
        type: "string",
        describe: "download folder (default: the shared codev-office staging dir)",
      })
      .option("target-user", {
        type: "string",
        describe: "Windows only: the account that will use the skills",
      })
      .option("download-only", {
        type: "boolean",
        default: false,
        describe: "fetch the script + bundle and print the run command, without installing",
      })
      .option("skip-verify", {
        type: "boolean",
        default: false,
        describe: "passed to the setup script: skip bundle verification",
      })
      .option("force-skills", {
        type: "boolean",
        default: false,
        describe: "passed to the setup script: replace already-installed skills",
      })
      // Unadvertised maintenance flags, same as the hub.
      .option("uninstall", { type: "boolean", default: false, hidden: true })
      .option("yes", { type: "boolean", default: false, hidden: true })
      .option("skills-only", { type: "boolean", default: false, hidden: true })
      .option("purge-downloads", { type: "boolean", default: false, hidden: true }),
  handler: async (args) => {
    const parsed: OfficeArgs = {
      platform: args.platform as OfficePlatform | undefined,
      arch: args.arch === undefined ? undefined : args.arch === "arm64" || args.arch === "aarch64" ? "arm64" : "x86_64",
      dir: args.dir,
      targetUser: args.targetUser,
      downloadOnly: args.downloadOnly,
      skipVerify: args.skipVerify,
      forceSkills: args.forceSkills,
      uninstall: args.uninstall,
      yes: args.yes,
      skillsOnly: args.skillsOnly,
      purgeDownloads: args.purgeDownloads,
    }
    parsed.error = officeCrossFlagError(parsed)
    process.exitCode = await runSkillOffice(parsed)
  },
})

// The clack replacement for the hub's SkillPullApp: resolve metadata first (so
// the prompt shows the real name, never a UUID), pick a scope, pick agents
// (unless --agent/--all-agents preselected them), install. With --json the
// prompts render on stderr so stdout carries only the JSON result line.
async function interactivePull(
  target: string,
  opts: { agents?: SkillAgent[]; force: boolean; json: boolean },
): Promise<number> {
  const output: Writable | undefined = opts.json ? process.stderr : undefined
  if (!opts.json) {
    UI.empty()
    intro("Install skill")
  }

  const resolving = spinner({ output })
  resolving.start("Resolving skill...")
  const meta = await getSkillMeta(target).catch((err: unknown) => {
    resolving.stop(err instanceof Error ? err.message : String(err), 1)
    return null
  })
  if (meta === null) return 1
  const shownName = stripControlChars(meta.name)
  resolving.stop(`Found ${shownName}${meta.version ? `@${stripControlChars(meta.version)}` : ""}`)

  const location = await select({
    message: `Install ${shownName} to:`,
    options: [
      { label: "Current directory (recommended)", value: "current" as Scope },
      { label: "Global", value: "global" as Scope },
    ],
    output,
  })
  if (isCancel(location)) return 1

  const agents = opts.agents ?? (await pickAgents(output))
  if (agents === null) return 1

  const installing = spinner({ output })
  installing.start("Installing...")
  try {
    const result = await installResolvedSkill(meta, {
      target: { kind: "agents", agents, scope: location },
      force: opts.force,
    })
    installing.stop(`Installed ${shownName}`)
    console.log(formatInstallResult(result, opts.json))
    if (!opts.json) outro("Done")
    return 0
  } catch (err) {
    installing.stop(err instanceof Error ? err.message : String(err), 1)
    return 1
  }
}

// The agent checklist with CoDev Code as a LOCKED row: always shown selected
// and impossible to unselect, like the hub's Ink picker. clack's multiselect
// has no locked-option support, so this drops to @clack/core's
// MultiSelectPrompt with clack's own default render (colors/symbols copied
// from @clack/prompts' multiselect) plus one twist: a "key" subscriber
// re-adds codev whenever a toggle removed it. Prompt internals emit "cursor"
// (which toggles) and "key" before rendering the frame, and subscribers run
// in registration order — the constructor's toggle handlers first, ours after
// — so the row can never even be *seen* unchecked. The other agents start
// unselected.
async function pickAgents(output: Writable | undefined): Promise<SkillAgent[] | null> {
  const message = "Install for which agents?"
  // CoDev Code (the locked row) leads the list; SKILL_AGENTS order for the rest.
  const listed: SkillAgent[] = ["codev", ...SKILL_AGENTS.filter((agent) => agent !== "codev")]
  const options = listed.map((agent) => ({
    value: agent,
    label: AGENT_LABELS[agent],
    hint: agent === "codev" ? "always included" : undefined,
  }))
  const opt = (option: (typeof options)[number], state: string) => {
    const hint = option.hint ? ` ${dim(`(${option.hint})`)}` : ""
    if (state === "active") return `${cyan(S_CHECKBOX_ACTIVE)} ${option.label}${hint}`
    if (state === "selected") return `${green(S_CHECKBOX_SELECTED)} ${dim(option.label)}${hint}`
    if (state === "active-selected") return `${green(S_CHECKBOX_SELECTED)} ${option.label}${hint}`
    if (state === "cancelled") return strikethrough(dim(option.label))
    if (state === "submitted") return dim(option.label)
    return `${dim(S_CHECKBOX_INACTIVE)} ${dim(option.label)}`
  }
  const prompt = new MultiSelectPrompt({
    options,
    initialValues: ["codev" as SkillAgent],
    required: false,
    output,
    render() {
      const title = `${gray(S_BAR)}\n${symbol(this.state)}  ${message}\n`
      const selected = this.value ?? []
      const style = (option: (typeof options)[number], active: boolean) => {
        const isSelected = selected.includes(option.value)
        if (active && isSelected) return opt(option, "active-selected")
        if (isSelected) return opt(option, "selected")
        return opt(option, active ? "active" : "inactive")
      }
      if (this.state === "submit") {
        const picked = this.options.filter((option) => selected.includes(option.value))
        return `${title}${gray(S_BAR)}  ${picked.map((option) => opt(option, "submitted")).join(dim(", "))}`
      }
      if (this.state === "cancel") {
        const picked = this.options
          .filter((option) => selected.includes(option.value))
          .map((option) => opt(option, "cancelled"))
          .join(dim(", "))
        return `${title}${gray(S_BAR)}  ${picked.trim() ? `${picked}\n${gray(S_BAR)}` : ""}`
      }
      const rows = limitOptions({ output, options: this.options, cursor: this.cursor, maxItems: undefined, style })
      const hint = dim("Space to choose, Enter to continue")
      return `${title}${cyan(S_BAR)}  ${rows.join(`\n${cyan(S_BAR)}  `)}\n${cyan(S_BAR)}  ${hint}\n${cyan(S_BAR_END)}\n`
    },
  })
  prompt.on("key", () => {
    if (!prompt.value?.includes("codev")) prompt.value = [...(prompt.value ?? []), "codev"]
  })
  const chosen = await prompt.prompt()
  if (isCancel(chosen) || !Array.isArray(chosen)) return null
  return SKILL_AGENTS.filter((agent) => chosen.includes(agent))
}

const cyan = (text: string) => `\x1b[36m${text}\x1b[39m`
const green = (text: string) => `\x1b[32m${text}\x1b[39m`
const gray = (text: string) => `\x1b[90m${text}\x1b[39m`
const dim = (text: string) => `\x1b[2m${text}\x1b[22m`
const strikethrough = (text: string) => `\x1b[9m${text}\x1b[29m`

const PUSH_STEP_LABELS: Record<PublishStep, string> = {
  upload: "Uploading",
  metadata: "Saving metadata",
  submit: "Submitting for review",
  approve: "Approving (admin)",
}

const PREVIEW_FILE_LIMIT = 12

// The clack replacement for the hub's SkillPushApp: archive preview, an
// explicit default-No confirm, and only AFTER confirming an auth check with
// inline SSO — cancelling must never trigger a browser login.
async function interactivePush(args: { path: string; draftOnly: boolean; autoApprove: boolean }): Promise<number> {
  UI.empty()
  intro("Publish skill")

  const preparing = spinner()
  preparing.start("Preparing archive...")
  let archive: PublishArchive
  try {
    archive = await preparePublishArchive(args.path)
  } catch (err) {
    preparing.stop(err instanceof Error ? err.message : String(err), 1)
    outro("Not published")
    return 1
  }
  preparing.stop(`Archive ready: ${archive.fileName}`)

  note(previewLines(archive, args).join("\n"), "Upload preview")

  const ok = await confirm({ message: "Publish this skill?", initialValue: false })
  if (isCancel(ok) || !ok) {
    outro("Cancelled.")
    return 1
  }

  if (!(await hasSkillhubAuth())) {
    const signin = spinner()
    signin.start("Checking sign-in...")
    const auth = await interactiveAuth(signin).catch(() => null)
    if (!auth) {
      signin.stop("Sign-in failed", 1)
      outro("Not published")
      return 1
    }
    signin.stop(`Signed in as ${auth.user.email}`)
  }

  const publishing = spinner()
  publishing.start(`${PUSH_STEP_LABELS[plannedSteps(args)[0] ?? "upload"]}...`)
  try {
    const result = await publishSkill(archive, args, (step, status) => {
      if (status === "start") publishing.message(`${PUSH_STEP_LABELS[step]}...`)
    })
    publishing.stop("Published")
    console.log(formatPublishResult(result, false))
    outro("Done")
    return 0
  } catch (err) {
    publishing.stop(err instanceof Error ? err.message : String(err), 1)
    outro("Not published")
    return 1
  }
}

function previewLines(archive: PublishArchive, args: { draftOnly: boolean; autoApprove: boolean }): string[] {
  const lines = [`${archive.fileName} — ${archive.files.length} file(s), ${formatBytes(archive.totalBytes)}`]
  for (const file of archive.files.slice(0, PREVIEW_FILE_LIMIT)) lines.push(`  ${file}`)
  if (archive.files.length > PREVIEW_FILE_LIMIT) {
    lines.push(`  … and ${archive.files.length - PREVIEW_FILE_LIMIT} more`)
  }
  if (archive.skipped.length > 0) {
    lines.push(`Excluded: ${archive.skipped.join(", ")}`)
  }
  lines.push(
    args.draftOnly
      ? "Will upload as a DRAFT (not submitted for review)."
      : args.autoApprove
        ? "Will upload, submit, and auto-approve (admin)."
        : "Will upload and submit for review.",
  )
  return lines
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
