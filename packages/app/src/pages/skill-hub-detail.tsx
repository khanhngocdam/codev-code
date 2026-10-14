import type { SkillHubDetail } from "@opencode-ai/sdk/v2/client"
import { Markdown } from "@opencode-ai/session-ui/markdown"
import { ScrollView } from "@opencode-ai/ui/scroll-view"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { useNavigate, useParams } from "@solidjs/router"
import { createResource, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { DialogSkillInstall } from "@/skillhub/dialog-install"
import { hubError } from "@/skillhub/hub-error"

// Base64 like every other netmind host in shipped source, to keep it out of
// trivial greps (the convention @codev/skillhub, @codev/gateway and the
// updater all follow).
const HUB_URL = `${atob("aHR0cHM6Ly9uZXRtaW5kLnZpZXR0ZWwudm4=")}/netmindhub`

// A skill's detail page: header with install + external link, SKILL.md
// rendered through the app's existing Markdown pipeline (hub text never
// reaches innerHTML outside it). Served by the connected server's v2.skillhub
// routes, so it works in the web app and against a remote server alike.
export default function SkillHubDetailPage() {
  const language = useLanguage()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const params = useParams<{ id: string }>()
  const navigate = useNavigate()
  const dialog = useDialog()

  const [result, { refetch }] = createResource(
    () => params.id,
    async (id) => {
      const response = await serverSDK().createClient({ throwOnError: false }).v2.skillhub.skill.get({ idOrName: id })
      if (!response.data) return { ok: false as const, error: hubError(response.error) }
      return { ok: true as const, value: response.data.data }
    },
  )

  const readme = (detail: SkillHubDetail) =>
    detail.files.find((file) => {
      const path = file.filePath.toLowerCase()
      return path === "skill.md" || path.endsWith("/skill.md")
    })

  return (
    <ScrollView class="min-h-0 w-full flex-1">
      <div class="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-3 pb-8 pt-6 lg:px-6 lg:pt-12">
        <div>
          <ButtonV2 variant="ghost" onClick={() => (history.length > 1 ? navigate(-1) : navigate("/skills"))}>
            ← {language.t("skillhub.detail.back")}
          </ButtonV2>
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
              const key =
                errored.ok === false && errored.error.code === "network"
                  ? "skillhub.error.network"
                  : "skillhub.error.unknown"
              return (
                <div class="flex flex-col items-center gap-3 py-16 text-center">
                  <div class="text-[13px] text-v2-text-text-muted">{language.t(key)}</div>
                  <ButtonV2 variant="outline" onClick={() => void refetch()}>
                    {language.t("skillhub.error.retry")}
                  </ButtonV2>
                </div>
              )
            }}
          </Match>
          <Match when={result.latest?.ok === true && result.latest}>
            {(loaded) => {
              const detail = () => {
                const current = loaded()
                return current.ok ? current.value : undefined
              }
              return (
                <Show when={detail()}>
                  {(skill) => (
                    <>
                      <div class="flex flex-wrap items-start justify-between gap-3">
                        <div class="flex min-w-0 flex-col gap-1">
                          <div class="flex min-w-0 items-baseline gap-2">
                            <h1 class="truncate text-[18px] font-[560] text-v2-text-text-base">
                              {skill().displayName || skill().name}
                            </h1>
                            <Show when={skill().version}>
                              <span class="shrink-0 text-[13px] text-v2-text-text-faint">v{skill().version}</span>
                            </Show>
                          </div>
                          <div class="flex items-center gap-3 text-[12px] text-v2-text-text-faint">
                            <span>{skill().author?.name || skill().author?.username || skill().provider}</span>
                            <span>
                              ★ {Number(skill().stars) ? Number(skill().stars).toFixed(1) : "–"} ({skill().totalRatings}{" "}
                              {language.t("skillhub.detail.ratings")})
                            </span>
                            <span>
                              ↓ {skill().downloadCount} {language.t("skillhub.detail.downloads")}
                            </span>
                          </div>
                        </div>
                        <div class="flex shrink-0 items-center gap-2">
                          <ButtonV2
                            variant="outline"
                            onClick={() => platform.openExternal(`${HUB_URL}/skills/${encodeURIComponent(skill().id)}`)}
                          >
                            {language.t("skillhub.detail.openInHub")}
                          </ButtonV2>
                          <ButtonV2
                            onClick={() =>
                              dialog.show(() => (
                                <DialogSkillInstall id={skill().id} name={skill().name} version={skill().version} />
                              ))
                            }
                          >
                            {language.t("skillhub.detail.install")}
                          </ButtonV2>
                        </div>
                      </div>

                      <Show
                        when={readme(skill())}
                        fallback={
                          <div class="py-8 text-center text-[13px] text-v2-text-text-muted">
                            {language.t("skillhub.detail.noReadme")}
                          </div>
                        }
                      >
                        {(file) => (
                          <div class="rounded-lg border border-v2-border-border-base px-4 py-3">
                            <Markdown text={file().content} cacheKey={`skillhub:${skill().id}`} />
                          </div>
                        )}
                      </Show>
                    </>
                  )}
                </Show>
              )
            }}
          </Match>
        </Switch>
      </div>
    </ScrollView>
  )
}
