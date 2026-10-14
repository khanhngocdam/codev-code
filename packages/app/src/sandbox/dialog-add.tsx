import { useDialog } from "@opencode-ai/ui/context/dialog"
import { showToast } from "@opencode-ai/ui/toast"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTitleGroup,
} from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import type { SandboxConfig } from "./types"
import { useSandboxes } from "./context"
import { sandboxCreatePhase } from "./create-phase"
import { createSandboxImageField } from "./image-field"
import { sandboxNameUsable, validateSandboxName } from "./name-model"
import { SandboxWslInstall } from "./wsl-install"
import {
  SANDBOX_CPUS_RANGE,
  SANDBOX_DEFAULT_CPUS,
  SANDBOX_DEFAULT_MEMORY_GIB,
  SANDBOX_MEMORY_MIB_RANGE,
  sandboxResourcesValid,
} from "./resources"

// onCreated fires with the new sandbox before the dialog closes. Callers that
// need to react to a creation must use it rather than watching the sandbox
// list: that list arrives over a separate IPC event, so it is still empty for
// a beat after add() resolves.
export function DialogAddSandbox(props: {
  onCreated?: (config: SandboxConfig) => void
  // Set when the dialog opened because Work needs a sandbox and there is none,
  // rather than because the user asked to add one. That dialog arrives
  // unbidden, so it has to say why it is there.
  requiredForWork?: boolean
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const sandboxes = useSandboxes()
  const api = platform.sandboxes!
  const [store, setStore] = createStore({
    name: "",
    projectDir: "",
    cpus: "",
    memoryGiB: "",
    adding: false,
  })
  const image = createSandboxImageField()

  // Only the macOS VM backend applies per-sandbox limits; WSL's are VM-global
  // and bubblewrap has none, so the fields appear only where they take effect.
  const resourcesApply = () => platform.os === "macos"
  // Memory is entered in GiB (a MiB box invites 4-digit typing) and stored in
  // MiB, which is what the VM config wants.
  const cpus = () => (store.cpus.trim() ? Number(store.cpus) : undefined)
  const memoryMiB = () => (store.memoryGiB.trim() ? Math.round(Number(store.memoryGiB) * 1024) : undefined)
  const resourcesValid = () =>
    !resourcesApply() ||
    (sandboxResourcesValid({ cpus: cpus(), memoryMiB: memoryMiB() }) &&
      !Number.isNaN(cpus() ?? 0) &&
      !Number.isNaN(memoryMiB() ?? 0))

  const availability = () => sandboxes.availability.data
  const unsupportedMessage = () => {
    const value = availability()
    return value && !value.supported ? value.message : null
  }
  const warning = () => {
    const value = availability()
    return value?.supported ? value.warning : null
  }
  // Checked against the sandboxes that already exist, so a name collision is
  // reported while typing rather than by a create that fails after minutes of
  // downloading.
  const takenNames = () => (sandboxes.state.data?.sandboxes ?? []).map((item) => item.config.name)
  const nameError = () => validateSandboxName(store.name, takenNames())
  const nameMessage = () => {
    const error = nameError()
    if (!error) return null
    if (error.code === "too-long") return language.t("sandbox.add.nameTooLong", { max: error.max })
    if (error.code === "duplicate") return language.t("sandbox.add.nameDuplicate")
    return language.t("sandbox.add.nameInvalid")
  }
  const canCreate = () =>
    availability()?.supported === true &&
    sandboxNameUsable(store.name, takenNames()) &&
    store.projectDir.length > 0 &&
    resourcesValid() &&
    image.usable()

  const pickProjectDir = () => {
    if (platform.platform !== "desktop") return
    void platform.openDirectoryPickerDialog({ title: language.t("sandbox.add.projectDir") }).then((result) => {
      if (typeof result === "string") setStore("projectDir", result)
    })
  }

  const createJob = () => sandboxes.state.data?.jobs.find((entry) => entry.kind === "create")
  const createPhase = () => sandboxCreatePhase({ adding: store.adding, job: createJob() })
  const downloadProgress = () => (createPhase() === "downloading" ? createJob()?.progress : undefined)
  // Only speaks while something is happening: the byte counter under the bar
  // already says what a download is doing, and an idle form needs no commentary.
  const statusMessage = () => {
    const phase = createPhase()
    if (phase === "queued") return language.t("sandbox.job.queued")
    if (phase === "creating") return language.t("sandbox.add.creating")
    return null
  }

  const create = async () => {
    if (!canCreate() || store.adding) return
    setStore("adding", true)
    try {
      // add resolves undefined when the download was cancelled: keep the
      // dialog open with the form intact so the user can try again.
      const created = await api.add(
        store.name,
        store.projectDir,
        resourcesApply() ? { cpus: cpus(), memoryMiB: memoryMiB() } : undefined,
        image.path(),
      )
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

  const cancel = () => {
    if (!store.adding) {
      dialog.close()
      return
    }
    void api.cancel(store.name)
  }

  return (
    <Dialog fit>
      <DialogHeader>
        {/* As a description under the title rather than a line in the body:
            it explains the whole dialog, not the field it happens to sit
            above, and DialogTitleGroup ties it to the dialog for screen
            readers. */}
        <Show when={props.requiredForWork} fallback={<DialogTitle>{language.t("sandbox.server.add")}</DialogTitle>}>
          <DialogTitleGroup
            title={language.t("sandbox.server.add")}
            description={language.t("sandbox.add.workIntro")}
          />
        </Show>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex flex-col gap-3 px-4 pt-3 pb-1">
        <Show
          when={availability()?.supported !== false}
          fallback={<SandboxWslInstall message={unsupportedMessage() ?? ""} />}
        >
          {/* warn-never-block: the warning is shown, creation stays enabled */}
          <Show when={warning()}>{(text) => <p class="text-12 text-v2-text-text-muted">{text()}</p>}</Show>
          <TextInputV2
            appearance="large"
            placeholder={language.t("sandbox.add.namePlaceholder")}
            value={store.name}
            disabled={store.adding}
            onInput={(event) => setStore("name", event.currentTarget.value)}
          />
          <Show when={nameMessage()}>{(text) => <p class="text-12 text-v2-text-text-muted">{text()}</p>}</Show>
          {/* The folder is the sandbox's only reach into this machine and is
              fixed for its lifetime, so say so before the picker opens rather
              than leaving it to be discovered. */}
          <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.add.projectDirHint")}</p>
          <div class="flex items-center gap-2">
            <TextInputV2
              class="flex-1"
              appearance="large"
              placeholder={language.t("sandbox.add.projectDir")}
              value={store.projectDir}
              disabled={store.adding}
              onInput={(event) => setStore("projectDir", event.currentTarget.value)}
            />
            <ButtonV2 variant="neutral" disabled={store.adding} onClick={pickProjectDir}>
              {language.t("sandbox.add.choose")}
            </ButtonV2>
          </div>
          <image.Field disabled={store.adding} />
          <Show when={resourcesApply()}>
            {/* Says what the numbers buy. The defaults live in the
                placeholders and the ceilings in the out-of-range message, so
                neither needs restating here. */}
            <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.add.resourcesHint")}</p>
            {/* Grid, not flex: the input sets its own `width: 280px` and
                `flex: none`, so two of them side by side overflowed the dialog
                rather than sharing the row. Grid tracks size them, and
                `!w-full` is how the rest of the app overrides that width. */}
            <div class="grid grid-cols-2 gap-2">
              <TextInputV2
                class="!w-full min-w-0"
                appearance="large"
                placeholder={language.t("sandbox.add.cpus", { cpus: SANDBOX_DEFAULT_CPUS })}
                value={store.cpus}
                disabled={store.adding}
                onInput={(event) => setStore("cpus", event.currentTarget.value)}
              />
              <TextInputV2
                class="!w-full min-w-0"
                appearance="large"
                placeholder={language.t("sandbox.add.memory", { memory: SANDBOX_DEFAULT_MEMORY_GIB })}
                value={store.memoryGiB}
                disabled={store.adding}
                onInput={(event) => setStore("memoryGiB", event.currentTarget.value)}
              />
            </div>
            <Show when={!resourcesValid()}>
              <p class="text-12 text-v2-text-text-muted">
                {language.t("sandbox.add.resourcesInvalid", {
                  minCpus: SANDBOX_CPUS_RANGE.min,
                  maxCpus: SANDBOX_CPUS_RANGE.max,
                  minMemory: SANDBOX_MEMORY_MIB_RANGE.min / 1024,
                  maxMemory: SANDBOX_MEMORY_MIB_RANGE.max / 1024,
                })}
              </p>
            </Show>
          </Show>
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
            disabled={!store.adding && !canCreate()}
            onClick={() => void create()}
          >
            <Show when={store.adding} fallback={language.t("sandbox.add.create")}>
              <LoaderV2 />
            </Show>
          </ButtonV2>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}
