import { showToast } from "@opencode-ai/ui/toast"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { Match, Show, Switch, createEffect, createSignal } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSandboxes } from "./context"

// What both create-sandbox dialogs show in place of their form when the
// machine cannot run a sandbox. On Windows that is nearly always one missing
// thing — the WSL runtime — which the app can install itself, so this offers
// to rather than sending the user away to do it by hand. Everywhere else it
// stays the plain message it has always been: a macOS too old for
// Virtualization.framework is not something a download fixes.
//
// Shared by DialogAddSandbox and DialogAddDefaultSandbox because the state and
// the wording are identical; only the dialog around them differs.
export function SandboxWslInstall(props: { message: string }) {
  const language = useLanguage()
  const platform = usePlatform()
  const sandboxes = useSandboxes()
  const api = platform.sandboxes

  const state = () => sandboxes.wslInstall.data ?? { status: "idle" as const }
  const downloading = () => {
    const current = state()
    return current.status === "downloading" ? current : undefined
  }
  const failure = () => {
    const current = state()
    return current.status === "failed" ? current.message : undefined
  }
  const busy = () => state().status === "downloading" || state().status === "installing"
  // Only Windows has an installer to offer. The web build has no sandbox api
  // at all, so it never reaches the button.
  const offered = () => !!api && platform.platform === "desktop" && platform.os === "windows"

  // The verdict the dialogs gate on is answered once per app run and cached
  // forever, so a finished install has to invalidate it or the form never
  // appears and the user is told to install what they just installed.
  createEffect(() => {
    if (state().status !== "installed") return
    void sandboxes.refreshAvailability()
  })

  const install = () => {
    if (!api || busy()) return
    api.installWsl().catch((error: unknown) => {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      })
    })
  }

  // Restarting closes every open application, so the button arms a confirm
  // step instead of firing; a refusal (shutdown policy, a pending shutdown)
  // comes back as a rejection and disarms it.
  const [confirmRestart, setConfirmRestart] = createSignal(false)
  const restart = () => {
    if (!api) return
    api.restartWindows().catch((error: unknown) => {
      setConfirmRestart(false)
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      })
    })
  }

  return (
    <div class="flex flex-col gap-3">
      <p class="text-14 text-v2-text-text-muted">{props.message}</p>
      <Show when={offered()}>
        <Switch>
          <Match when={downloading()}>
            {(current) => (
              <div class="flex flex-col gap-1.5">
                <div class="h-1 w-full overflow-hidden rounded-full bg-v2-background-bg-layer-04">
                  <div
                    class="h-full rounded-full bg-v2-icon-icon-base transition-[width] duration-200"
                    style={{ width: `${Math.min(100, (current().bytes / current().totalBytes) * 100)}%` }}
                  />
                </div>
                {/* The size comes from the manifest, so it is known before a
                    byte arrives — there is no indeterminate case to cover. */}
                <p class="text-12 text-v2-text-text-muted">
                  {language.t("sandbox.wsl.downloading", {
                    done: Math.round(current().bytes / 1024 / 1024),
                    total: Math.round(current().totalBytes / 1024 / 1024),
                  })}
                </p>
              </div>
            )}
          </Match>
          {/* msiexec says nothing until it exits, and the elevation prompt is
              the user's next move, so name it rather than show a bar that
              cannot move. */}
          <Match when={state().status === "installing"}>
            <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.wsl.installing")}</p>
          </Match>
          {/* The install is done; only Windows restarting finishes it, so the
              one thing left to offer is doing that. */}
          <Match when={state().status === "restart-required"}>
            <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.wsl.restartRequired")}</p>
          </Match>
          <Match when={failure()}>
            {(message) => (
              <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.wsl.failed", { message: message() })}</p>
            )}
          </Match>
        </Switch>
        <Show when={state().status === "restart-required"}>
          <Show
            when={confirmRestart()}
            fallback={
              <div class="flex items-center gap-2">
                <ButtonV2 variant="contrast" onClick={() => setConfirmRestart(true)}>
                  {language.t("sandbox.wsl.restartAction")}
                </ButtonV2>
              </div>
            }
          >
            <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.wsl.restartConfirmHint")}</p>
            <div class="flex items-center gap-2">
              <ButtonV2 variant="danger" onClick={restart}>
                {language.t("sandbox.wsl.restartConfirm")}
              </ButtonV2>
              <ButtonV2 variant="neutral" onClick={() => setConfirmRestart(false)}>
                {language.t("common.cancel")}
              </ButtonV2>
            </div>
          </Show>
        </Show>
        <Show when={state().status !== "restart-required"}>
          <div class="flex items-center gap-2">
            <ButtonV2 variant={busy() ? "loading" : "contrast"} disabled={busy()} onClick={install}>
              <Show
                when={busy()}
                fallback={language.t(failure() ? "sandbox.wsl.installRetry" : "sandbox.wsl.installAction")}
              >
                <LoaderV2 />
              </Show>
            </ButtonV2>
            {/* Only the download is worth stopping; the elevated step belongs
                to msiexec and Windows offers nothing to cancel. */}
            <Show when={downloading()}>
              <ButtonV2 variant="neutral" onClick={() => void api?.cancelWslInstall()}>
                {language.t("common.cancel")}
              </ButtonV2>
            </Show>
          </div>
          <Show when={!busy()}>
            <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.wsl.installHint")}</p>
          </Show>
        </Show>
      </Show>
    </div>
  )
}
