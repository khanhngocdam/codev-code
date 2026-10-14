import { ScrollView } from "@opencode-ai/ui/scroll-view"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { createResource, For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { createBrowseModel } from "@/skillhub/browse-model"
import { DialogStackInstall } from "@/skillhub/dialog-stack-install"
import { hubError } from "@/skillhub/hub-error"
import { StackCard } from "@/skillhub/stack-card"
import { SkillHubTabs } from "@/skillhub/tabs"

const PAGE_SIZE = 24

// Browse state at module level for the same reason the Skills page keeps
// its own: the desktop's MemoryRouter has no shareable URL to hold search and
// page across a detour and back. Sort and domain go unused here — stacks are
// listed newest-updated first by the hub and have no domain.
const stackModel = createBrowseModel()

// The Skill Stacks browse page. Unlike the single-skill page this needs no
// Electron bridge: everything comes from the connected server's v2.skillhub
// routes, so it works against a remote server and the install lands where
// the agent runs.
export default function SkillStacksPage() {
  const language = useLanguage()
  const serverSDK = useServerSDK()
  const dialog = useDialog()

  const [result, { refetch }] = createResource(
    () => ({ search: stackModel.search() || undefined, page: stackModel.page() }),
    async (params) => {
      const response = await serverSDK()
        .createClient({ throwOnError: false })
        .v2.skillhub.stack.list({ search: params.search, page: String(params.page), limit: String(PAGE_SIZE) })
      if (!response.data) return { ok: false as const, error: hubError(response.error) }
      return { ok: true as const, value: response.data.data }
    },
  )

  return (
    <ScrollView class="min-h-0 w-full flex-1">
      <div class="flex w-full flex-col gap-4 px-4 pb-8 pt-6 lg:px-8 lg:pt-10">
        <SkillHubTabs />
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-col gap-1">
            <h1 class="text-[18px] font-[560] text-v2-text-text-base">{language.t("skillstack.title")}</h1>
            <div class="text-[13px] text-v2-text-text-muted">{language.t("skillstack.subtitle")}</div>
          </div>
          <TextInputV2
            value={stackModel.input()}
            placeholder={language.t("skillstack.search.placeholder")}
            onInput={(event) => stackModel.setInput(event.currentTarget.value)}
          />
        </div>

        <Switch>
          <Match when={result.loading && !result.latest}>
            <div class="flex justify-center py-16">
              <LoaderV2 class="size-6" />
            </div>
          </Match>
          <Match when={result.latest?.ok === false && result.latest}>
            {(failed) => {
              const errored = failed()
              return (
                <div class="flex flex-col items-center gap-3 py-16 text-center">
                  <div class="text-[13px] text-v2-text-text-muted">
                    {language.t(
                      errored.ok === false && errored.error.code === "network"
                        ? "skillhub.error.network"
                        : "skillhub.error.unknown",
                    )}
                  </div>
                  {/* The server's own words — never hide a real failure behind the generic line. */}
                  <Show when={errored.ok === false && errored.error.message}>
                    <div class="max-w-[640px] font-mono text-[12px] text-v2-text-text-faint break-words">
                      {errored.ok === false ? errored.error.message : ""}
                    </div>
                  </Show>
                  <ButtonV2 variant="outline" onClick={() => void refetch()}>
                    {language.t("skillhub.error.retry")}
                  </ButtonV2>
                </div>
              )
            }}
          </Match>
          <Match when={result.latest?.ok === true && result.latest}>
            {(loaded) => {
              const value = () => {
                const current = loaded()
                return current.ok
                  ? current.value
                  : { items: [], pagination: { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 }, totalStacks: 0 }
              }
              // Effect's Schema.Number also admits the "NaN"/"Infinity" string
              // encodings, so the generated client types every count as
              // `number | "NaN" | …`; the server sends plain numbers.
              const totalPages = () => Number(value().pagination.totalPages)
              return (
                <>
                  <Show
                    when={value().items.length > 0}
                    fallback={
                      <div class="py-16 text-center text-[13px] text-v2-text-text-muted">
                        {language.t("skillstack.empty")}
                      </div>
                    }
                  >
                    <div class="grid grid-cols-1 gap-3 xl:grid-cols-2" classList={{ "opacity-60": result.loading }}>
                      <For each={value().items}>
                        {(stack) => (
                          <StackCard
                            stack={stack}
                            onInstall={() => dialog.show(() => <DialogStackInstall stack={stack} />)}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={totalPages() > 1}>
                    <div class="flex items-center justify-center gap-3 pt-2">
                      <ButtonV2
                        variant="outline"
                        disabled={stackModel.page() <= 1 || result.loading}
                        onClick={() => stackModel.setPage(stackModel.page() - 1)}
                      >
                        {language.t("skillhub.page.previous")}
                      </ButtonV2>
                      <span class="text-[12px] text-v2-text-text-faint">
                        {language.t("skillhub.page.label", {
                          page: String(value().pagination.page),
                          total: String(value().pagination.totalPages),
                        })}
                      </span>
                      <ButtonV2
                        variant="outline"
                        disabled={stackModel.page() >= totalPages() || result.loading}
                        onClick={() => stackModel.setPage(stackModel.page() + 1)}
                      >
                        {language.t("skillhub.page.next")}
                      </ButtonV2>
                    </div>
                  </Show>
                </>
              )
            }}
          </Match>
        </Switch>
      </div>
    </ScrollView>
  )
}
