import { useDialog } from "@opencode-ai/ui/context/dialog"
import { showToast } from "@opencode-ai/ui/toast"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { useSandboxes } from "./context"
import { forgetSandboxFolder } from "./forget-folder"
import { unmountedGuestPaths, validateSandboxMounts } from "./mounts-model"

// Manages the extra host folders mounted into one sandbox. The original
// project folder stays fixed (it anchors the sandbox's identity); everything
// else can be added and removed, applied hot on Windows and by restarting the
// sandbox elsewhere.
export function DialogSandboxMounts(props: { id: string }) {
  const language = useLanguage()
  const sandboxes = useSandboxes()
  const item = () => sandboxes.state.data?.sandboxes.find((x) => x.config.id === props.id)
  // The editor snapshots the mount list when it is created, so it must not be
  // created before the sandbox state has loaded: a snapshot taken while the
  // query is still empty freezes as an empty list, reads as a pending removal
  // of every mount once the state arrives, and saving it silently unmounts
  // everything.
  return (
    <Show
      when={item()}
      fallback={
        <Dialog fit>
          <DialogHeader>
            <DialogTitle>{language.t("sandbox.mounts.title")}</DialogTitle>
          </DialogHeader>
          <DividerV2 />
          <DialogBody class="flex items-center justify-center px-4 py-6">
            <LoaderV2 />
          </DialogBody>
        </Dialog>
      }
    >
      <SandboxMountsEditor id={props.id} />
    </Show>
  )
}

function SandboxMountsEditor(props: { id: string }) {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const global = useGlobal()
  const tabs = useTabs()
  const sandboxes = useSandboxes()
  const api = platform.sandboxes!

  const item = () => sandboxes.state.data?.sandboxes.find((x) => x.config.id === props.id)
  const [store, setStore] = createStore({
    paths: (item()?.config.mounts ?? []).map((mount) => mount.path),
    saving: false,
  })

  const busy = () => !!sandboxes.state.data?.jobs.some((job) => job.id === props.id)
  const dirty = () => {
    const current = (item()?.config.mounts ?? []).map((mount) => mount.path)
    return current.length !== store.paths.length || current.some((path, index) => path !== store.paths[index])
  }
  const invalid = () => {
    const config = item()?.config
    return config ? validateSandboxMounts(config.projectDir, store.paths) : null
  }
  const invalidMessage = () => {
    const error = invalid()
    if (!error) return null
    if (error.code === "duplicate") return language.t("sandbox.mounts.invalid.duplicate", { path: error.path })
    if (error.code === "nested")
      return language.t("sandbox.mounts.invalid.nested", { path: error.path, other: error.other })
    return language.t("sandbox.mounts.invalid.unc", { path: error.path })
  }
  // Windows applies mounts hot; everywhere else a live sandbox restarts.
  const willRestart = () => {
    const runtime = item()?.runtime
    return platform.os !== "windows" && dirty() && (runtime?.kind === "ready" || runtime?.kind === "starting")
  }
  const canSave = () => dirty() && !invalid() && !busy() && !store.saving && item() !== undefined

  const addFolders = () => {
    if (platform.platform !== "desktop") return
    void platform
      .openDirectoryPickerDialog({ title: language.t("sandbox.mounts.add"), multiple: true })
      .then((result) => {
        if (!result) return
        const picked = typeof result === "string" ? [result] : result
        setStore("paths", (paths) => [...paths, ...picked.filter((path) => !paths.includes(path))])
      })
  }

  const save = async () => {
    if (!canSave()) return
    setStore("saving", true)
    // Read before the save: a folder's guest path only exists while the
    // sandbox has it mounted, and this is the last moment it can be looked up.
    const runtime = item()?.runtime
    const unmounted = unmountedGuestPaths(runtime?.kind === "ready" ? runtime.mounts : [], store.paths)
    try {
      await api.updateMounts(
        props.id,
        store.paths.map((path) => ({ path })),
      )
      // Same as the project row's Unmount: a folder that has left the sandbox
      // takes its project row and its session tabs with it.
      // The connection carries the branded server key the tab store is keyed
      // by; props.id is the same string untyped, and is missing from the list
      // only while the sandbox is not ready — when it has no tabs to lose.
      const conn = global.servers.list().find((entry) => ServerConnection.key(entry) === props.id)
      if (conn) {
        const server = ServerConnection.key(conn)
        const projects = global.ensureServerCtx(conn).projects
        for (const directory of unmounted) forgetSandboxFolder({ server, directory, projects, tabs })
      }
      dialog.close()
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setStore("saving", false)
    }
  }

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitle>{language.t("sandbox.mounts.title")}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex flex-col gap-3 px-4 pt-3 pb-1">
        <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.mounts.hint")}</p>
        {/* A placeholder project folder is the app's own scratch directory in
            app data, hidden everywhere else — listing it here would be the one
            place the user meets a path they did not choose and cannot remove. */}
        <Show when={!item()?.config.placeholderProject}>
          <div class="flex items-center gap-2">
            <span class="min-w-0 flex-1 truncate text-14">{item()?.config.projectDir}</span>
            <span class="shrink-0 text-12 text-v2-text-text-muted">{language.t("sandbox.mounts.primary")}</span>
          </div>
        </Show>
        <Show
          when={store.paths.length}
          fallback={<p class="text-12 text-v2-text-text-muted">{language.t("sandbox.mounts.empty")}</p>}
        >
          <For each={store.paths}>
            {(path, index) => (
              <div class="flex items-center gap-2">
                <span class="min-w-0 flex-1 truncate text-14">{path}</span>
                <IconButtonV2
                  variant="ghost-muted"
                  size="small"
                  icon={<IconV2 name="outline-xmark" />}
                  aria-label={language.t("sandbox.mounts.remove")}
                  disabled={store.saving}
                  onClick={() => setStore("paths", (paths) => paths.filter((_, i) => i !== index()))}
                />
              </div>
            )}
          </For>
        </Show>
        <div>
          <ButtonV2 variant="neutral" disabled={store.saving} onClick={addFolders}>
            {language.t("sandbox.mounts.add")}
          </ButtonV2>
        </div>
        <Show when={invalidMessage()}>{(text) => <p class="text-12 text-v2-text-text-muted">{text()}</p>}</Show>
        <Show when={willRestart()}>
          <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.mounts.restartWarning")}</p>
        </Show>
        <Show when={platform.os === "macos" && dirty()}>
          <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.mounts.imageHint")}</p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="neutral" disabled={store.saving} onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </ButtonV2>
        <ButtonV2
          variant={store.saving ? "loading" : "contrast"}
          disabled={!store.saving && !canSave()}
          onClick={() => void save()}
        >
          <Show when={store.saving} fallback={language.t("sandbox.mounts.save")}>
            <LoaderV2 />
          </Show>
        </ButtonV2>
      </DialogFooter>
    </Dialog>
  )
}
