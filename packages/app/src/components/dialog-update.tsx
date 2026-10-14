import { useDialog } from "@opencode-ai/ui/context/dialog"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { ProgressCircleV2 } from "@opencode-ai/ui/v2/progress-circle-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { createEffect, createSignal, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"

// Once per version per app run rather than once per mount: the layout remounts
// when the server changes, and an update the user has already answered for
// must not come back at them. A different version is a different question —
// the periodic re-check can find a newer release after the one they declined.
let prompted: string | undefined

// The launch check the main process runs (updater.start) had nowhere to
// surface: the titlebar grows an Update button once an update is downloaded,
// which is easy to spend a week not noticing. This asks instead, once per
// version, the first time a check finds it.
export function UpdatePrompt() {
  const platform = usePlatform()
  const dialog = useDialog()

  createEffect(() => {
    const state = platform.updater?.state()
    // "available" is the normal path: automatic downloading is off by default
    // so the check stops at the discovery and this dialog is the ask. The other
    // two are what a user who turned automatic downloading back on sees — the
    // download already running, or already finished.
    if (state?.status !== "available" && state?.status !== "downloading" && state?.status !== "ready") return
    if (prompted === state.version) return
    prompted = state.version
    // push, not show: a dialog the user opened themselves must survive a check
    // that happens to land while they are in it.
    dialog.push(() => <DialogUpdate />)
  })

  return null
}

export function DialogUpdate() {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  // "Later" does not close the dialog: an announcement the user dismisses with
  // nothing said back leaves them wondering where the update went, so the same
  // dialog turns into the answer and an OK.
  const [deferred, setDeferred] = createSignal(false)

  const state = () => platform.updater?.state()
  // The error state carries no version, so the one the dialog opened on is what
  // every sentence falls back to rather than announcing an empty bracket.
  const opened = platform.updater?.state()
  const announced = opened && "version" in opened ? opened.version : ""
  const version = () => {
    const value = state()
    return value && "version" in value ? value.version : announced
  }
  const error = () => {
    const value = state()
    return value?.status === "error" ? value.message : undefined
  }
  // The two steps that carry on by themselves once started; the dialog reports
  // them rather than offering to start them again.
  const busy = () => state()?.status === "downloading" || state()?.status === "installing"
  const percent = () => {
    const value = state()
    return value?.status === "downloading" ? value.percent : undefined
  }
  const descriptionKey = () => {
    if (deferred()) return "toast.update.description.later" as const
    const status = state()?.status
    if (status === "installing") return "toast.update.description.installing" as const
    if (status === "downloading") return "toast.update.description.downloading" as const
    if (status === "ready") return "toast.update.description" as const
    return "toast.update.description.available" as const
  }

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitle>{language.t("toast.update.title")}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex max-w-[440px] flex-col gap-3 px-4 pt-3 pb-1">
        {/* Announcing, downloading, installing, and declining are different
            sentences — one asks, two report work already underway, one says
            where to come back to — so they get their own strings. */}
        <p class="text-14">{language.t(descriptionKey(), { version: version() })}</p>
        <Show when={percent() !== undefined}>
          <div class="flex items-center gap-2 text-12 text-v2-text-text-muted">
            <ProgressCircleV2 percentage={percent() ?? 0} />
            <span>{percent()}%</span>
          </div>
        </Show>
        <Show when={error()}>
          {(message) => (
            <p role="alert" class="text-12 text-v2-state-fg-danger">
              {message()}
            </p>
          )}
        </Show>
      </DialogBody>
      <DialogFooter>
        <Show
          when={deferred()}
          fallback={
            <>
              {/* Once the update is running, declining it is no longer on
                  offer — the download outlives this dialog — so the same slot
                  becomes the way to get the window back and let it finish. */}
              <ButtonV2 variant="neutral" onClick={() => (busy() ? dialog.close() : setDeferred(true))}>
                {language.t(busy() ? "common.close" : "toast.update.action.later")}
              </ButtonV2>
              <ButtonV2
                variant={busy() ? "loading" : "contrast"}
                disabled={busy()}
                // One click covers the download, the install and the restart.
                // A failed download surfaces above as the error state; an
                // install that cannot start leaves the button live again.
                onClick={() => void platform.updater?.downloadAndInstall().catch(() => undefined)}
              >
                <Show when={!busy()} fallback={<LoaderV2 />}>
                  {language.t("toast.update.action.updateNow")}
                </Show>
              </ButtonV2>
            </>
          }
        >
          <ButtonV2 variant="contrast" onClick={() => dialog.close()}>
            {language.t("common.ok")}
          </ButtonV2>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}
