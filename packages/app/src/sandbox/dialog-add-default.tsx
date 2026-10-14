import { useDialog } from "@opencode-ai/ui/context/dialog"
import { showToast } from "@opencode-ai/ui/toast"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import type { SandboxConfig } from "./types"
import { useSandboxes } from "./context"
import { sandboxCreatePhase } from "./create-phase"
import { createSandboxImageField } from "./image-field"
import { SandboxWslInstall } from "./wsl-install"

// The sandbox Work offers when there is none: everything DialogAddSandbox asks
// for has an answer the app can give, so it asks for none of it. The name, the
// folder and the limits are the main process's business (main/sandbox/ipc.ts);
// the image stays because supplying one is a real choice on a machine that
// cannot reach the storage host.
//
// DialogAddSandbox is untouched and still reachable from Settings → Servers —
// that is where a second sandbox, or one pointed at a particular folder, gets
// made.
export function DialogAddDefaultSandbox(props: { onCreated?: (config: SandboxConfig) => void }) {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const sandboxes = useSandboxes()
  const api = platform.sandboxes!
  const [store, setStore] = createStore({ adding: false })
  const image = createSandboxImageField()

  const availability = () => sandboxes.availability.data
  const unsupportedMessage = () => {
    const value = availability()
    return value && !value.supported ? value.message : null
  }
  const warning = () => {
    const value = availability()
    return value?.supported ? value.warning : null
  }

  const createJob = () => sandboxes.state.data?.jobs.find((entry) => entry.kind === "create")
  const createPhase = () => sandboxCreatePhase({ adding: store.adding, job: createJob() })
  const downloadProgress = () => (createPhase() === "downloading" ? createJob()?.progress : undefined)
  const statusMessage = () => {
    const phase = createPhase()
    if (phase === "queued") return language.t("sandbox.job.queued")
    if (phase === "creating") return language.t("sandbox.add.creating")
    return null
  }

  const create = async () => {
    if (store.adding || availability()?.supported === false || !image.usable()) return
    setStore("adding", true)
    try {
      // Resolves undefined when the download was cancelled: keep the dialog
      // open so the user can try again rather than dropping them back on Code
      // with nothing to show for it.
      const created = await api.addDefault(image.path())
      if (created) {
        props.onCreated?.(created)
        dialog.close()
      }
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setStore("adding", false)
    }
  }

  // Its own channel rather than api.cancel(name): the name belongs to the main
  // process, and a sandbox being created is not in the sandbox list yet — the
  // controller only publishes it once the create has finished — so there is
  // nothing here to read it off.
  const cancel = () => {
    if (!store.adding) {
      dialog.close()
      return
    }
    void api.cancelDefault()
  }

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("sandbox.addDefault.title")}
          description={language.t("sandbox.addDefault.intro")}
        />
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex flex-col gap-3 px-4 pt-3 pb-1">
        <Show
          when={availability()?.supported !== false}
          fallback={<SandboxWslInstall message={unsupportedMessage() ?? ""} />}
        >
          {/* warn-never-block: the warning is shown, creation stays enabled */}
          <Show when={warning()}>{(text) => <p class="text-12 text-v2-text-text-muted">{text()}</p>}</Show>
          <image.Field disabled={store.adding} />
          <Show when={downloadProgress()}>
            {(current) => (
              <div class="flex flex-col gap-1.5">
                <div class="h-1 w-full overflow-hidden rounded-full bg-v2-background-bg-layer-04">
                  <div
                    class="h-full rounded-full bg-v2-icon-icon-base transition-[width] duration-200"
                    style={{ width: `${Math.min(100, (current().bytes / current().totalBytes) * 100)}%` }}
                  />
                </div>
                <p class="text-12 text-v2-text-text-muted">
                  {language.t("sandbox.add.downloadProgress", {
                    done: Math.round(current().bytes / 1024 / 1024),
                    total: Math.round(current().totalBytes / 1024 / 1024),
                  })}
                </p>
              </div>
            )}
          </Show>
          <Show when={statusMessage()}>{(text) => <p class="text-12 text-v2-text-text-muted">{text()}</p>}</Show>
        </Show>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="neutral" onClick={cancel}>
          {language.t("common.cancel")}
        </ButtonV2>
        <Show when={availability()?.supported !== false}>
          <ButtonV2
            variant={store.adding ? "loading" : "contrast"}
            disabled={!store.adding && !image.usable()}
            onClick={() => void create()}
          >
            <Show when={store.adding} fallback={language.t("sandbox.addDefault.create")}>
              <LoaderV2 />
            </Show>
          </ButtonV2>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}
