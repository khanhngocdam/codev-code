import { Config, ConfigProvider, Context, Effect, Layer, Option } from "effect"
import { ConfigService } from "@/effect/config-service"

const bool = (name: string) => Config.boolean(name).pipe(Config.withDefault(false))
const positiveInteger = (name: string) =>
  Config.number(name).pipe(
    Config.map((value) => (Number.isInteger(value) && value > 0 ? value : undefined)),
    Config.orElse(() => Config.succeed(undefined)),
  )
const experimental = bool("CODEV_EXPERIMENTAL")
const enabledByExperimental = (name: string) =>
  Config.all({ experimental, enabled: Config.boolean(name).pipe(Config.option) }).pipe(
    Config.map((flags) => Option.getOrElse(flags.enabled, () => flags.experimental)),
  )

export class Service extends ConfigService.Service<Service>()("@opencode/RuntimeFlags", {
  autoShare: bool("CODEV_AUTO_SHARE"),
  pure: bool("CODEV_PURE"),
  disableDefaultPlugins: bool("CODEV_DISABLE_DEFAULT_PLUGINS"),
  disableEmbeddedWebUi: bool("CODEV_DISABLE_EMBEDDED_WEB_UI"),
  disableExternalSkills: bool("CODEV_DISABLE_EXTERNAL_SKILLS"),
  disableLspDownload: bool("CODEV_DISABLE_LSP_DOWNLOAD"),
  disableClaudeCodePrompt: Config.all({
    broad: bool("CODEV_DISABLE_CLAUDE_CODE"),
    direct: bool("CODEV_DISABLE_CLAUDE_CODE_PROMPT"),
  }).pipe(Config.map((flags) => flags.broad || flags.direct)),
  disableClaudeCodeSkills: Config.all({
    broad: bool("CODEV_DISABLE_CLAUDE_CODE"),
    direct: bool("CODEV_DISABLE_CLAUDE_CODE_SKILLS"),
  }).pipe(Config.map((flags) => flags.broad || flags.direct)),
  enableExa: Config.all({
    experimental,
    enabled: bool("CODEV_ENABLE_EXA"),
    legacy: bool("CODEV_EXPERIMENTAL_EXA"),
  }).pipe(Config.map((flags) => flags.experimental || flags.enabled || flags.legacy)),
  enableParallel: Config.all({
    enabled: bool("CODEV_ENABLE_PARALLEL"),
    legacy: bool("CODEV_EXPERIMENTAL_PARALLEL"),
  }).pipe(Config.map((flags) => flags.enabled || flags.legacy)),
  enableExperimentalModels: bool("CODEV_ENABLE_EXPERIMENTAL_MODELS"),
  enableQuestionTool: bool("CODEV_ENABLE_QUESTION_TOOL"),
  experimentalReferences: enabledByExperimental("CODEV_EXPERIMENTAL_REFERENCES"),
  experimentalBackgroundSubagents: enabledByExperimental("CODEV_EXPERIMENTAL_BACKGROUND_SUBAGENTS"),
  experimentalLspTy: bool("CODEV_EXPERIMENTAL_LSP_TY"),
  experimentalLspTool: enabledByExperimental("CODEV_EXPERIMENTAL_LSP_TOOL"),
  experimentalOxfmt: enabledByExperimental("CODEV_EXPERIMENTAL_OXFMT"),
  experimentalPlanMode: enabledByExperimental("CODEV_EXPERIMENTAL_PLAN_MODE"),
  experimentalCodeMode: enabledByExperimental("CODEV_EXPERIMENTAL_CODE_MODE"),
  experimentalEventSystem: enabledByExperimental("CODEV_EXPERIMENTAL_EVENT_SYSTEM"),
  experimentalWorkspaces: enabledByExperimental("CODEV_EXPERIMENTAL_WORKSPACES"),
  experimentalIconDiscovery: enabledByExperimental("CODEV_EXPERIMENTAL_ICON_DISCOVERY"),
  outputTokenMax: positiveInteger("CODEV_EXPERIMENTAL_OUTPUT_TOKEN_MAX"),
  bashDefaultTimeoutMs: positiveInteger("CODEV_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS"),
  experimentalNativeLlm: bool("CODEV_EXPERIMENTAL_NATIVE_LLM"),
  experimentalWebSockets: bool("CODEV_EXPERIMENTAL_WEBSOCKETS"),
  client: Config.string("CODEV_CLIENT").pipe(Config.withDefault("cli")),
}) {}

export type Info = Context.Service.Shape<typeof Service>

const emptyConfigLayer = Service.layer.pipe(
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
  Layer.orDie,
)

export const layer = (overrides: Partial<Info> = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const flags = yield* Service
      return Service.of({ ...flags, ...overrides })
    }),
  ).pipe(Layer.provide(emptyConfigLayer))

export const node = LayerNode.make({ service: Service, layer: Service.layer.pipe(Layer.orDie), deps: [] })

export * as RuntimeFlags from "./runtime-flags"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
