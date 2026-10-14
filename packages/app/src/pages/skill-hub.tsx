import type { SkillHubDomain, SkillHubSort } from "@opencode-ai/sdk/v2/client"
import { ScrollView } from "@opencode-ai/ui/scroll-view"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { SegmentedControlItemV2, SegmentedControlV2 } from "@opencode-ai/ui/v2/segmented-control-v2"
import { SelectV2 } from "@opencode-ai/ui/v2/select-v2"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { createResource, For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { browseModel } from "@/skillhub/browse-model"
import { hubError } from "@/skillhub/hub-error"
import { SkillCard } from "@/skillhub/skill-card"
import { SkillHubTabs } from "@/skillhub/tabs"

const SORTS: SkillHubSort[] = ["featured", "newest", "downloads", "rating"]
const DOMAINS: (SkillHubDomain | "all")[] = ["all", "developer", "personal-assistant", "workflow-builder"]
const PAGE_SIZE = 24

// The Skill Hub browse page — fork-only. Everything the page shows comes from
// the connected server's v2.skillhub routes (the hub is CORS-closed to
// browsers, so the server proxies it), which is what lets this page work in
// the web app and against a remote server alike.
export default function SkillHubPage() {
  const language = useLanguage()
  const serverSDK = useServerSDK()

  const [result, { refetch }] = createResource(
    () => ({
      search: browseModel.search() || undefined,
      sort: browseModel.sort(),
      domain: browseModel.domain(),
      page: browseModel.page(),
    }),
    async (params) => {
      const response = await serverSDK()
        .createClient({ throwOnError: false })
        .v2.skillhub.skill.list({
          search: params.search,
          sort: params.sort,
          domain: params.domain,
          page: String(params.page),
          limit: String(PAGE_SIZE),
        })
      if (!response.data) return { ok: false as const, error: hubError(response.error) }
      return { ok: true as const, value: response.data.data }
    },
  )

  return (
    <ScrollView class="min-h-0 w-full flex-1">
      <div class="flex w-full flex-col gap-4 px-4 pb-8 pt-6 lg:px-8 lg:pt-10">
        <SkillHubTabs />
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h1 class="text-[18px] font-[560] text-v2-text-text-base">{language.t("skillhub.title")}</h1>
          <div class="flex items-center gap-2">
            <TextInputV2
              value={browseModel.input()}
              placeholder={language.t("skillhub.search.placeholder")}
              onInput={(event) => browseModel.setInput(event.currentTarget.value)}
            />
            <SelectV2
              appearance="inline"
              options={SORTS}
              current={browseModel.sort()}
              value={(sort) => sort}
              label={(sort) => language.t(`skillhub.sort.${sort}`)}
              onSelect={(sort) => sort && browseModel.setSort(sort)}
            />
          </div>
        </div>

        <SegmentedControlV2
          class="segmented-control-v2--full-width"
          value={browseModel.domain() ?? "all"}
          onChange={(value) =>
            browseModel.setDomain(value === "all" || value === null ? undefined : (value as SkillHubDomain))
          }
        >
          <For each={DOMAINS}>
            {(domain) => (
              <SegmentedControlItemV2 value={domain}>{language.t(`skillhub.domain.${domain}`)}</SegmentedControlItemV2>
            )}
          </For>
        </SegmentedControlV2>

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
                  : { items: [], pagination: { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 } }
              }
              // Schema.Number admits "NaN"/"Infinity" strings, so the generated
              // type is not plain `number`; the server sends numbers.
              const totalPages = () => Number(value().pagination.totalPages)
              return (
                <>
                  <Show
                    when={value().items.length > 0}
                    fallback={
                      <div class="py-16 text-center text-[13px] text-v2-text-text-muted">
                        {language.t("skillhub.empty")}
                      </div>
                    }
                  >
                    <div
                      class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
                      classList={{ "opacity-60": result.loading }}
                    >
                      <For each={value().items}>{(skill) => <SkillCard skill={skill} />}</For>
                    </div>
                  </Show>
                  <Show when={totalPages() > 1}>
                    <div class="flex items-center justify-center gap-3 pt-2">
                      <ButtonV2
                        variant="outline"
                        disabled={browseModel.page() <= 1 || result.loading}
                        onClick={() => browseModel.setPage(browseModel.page() - 1)}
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
                        disabled={browseModel.page() >= totalPages() || result.loading}
                        onClick={() => browseModel.setPage(browseModel.page() + 1)}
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
