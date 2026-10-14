import { MenuV2 } from "@opencode-ai/ui/v2/menu-v2"
import { createMemo, Show } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useTabs } from "@/context/tabs"
import { ServerConnection } from "@/context/server"
import { showToast } from "@/utils/toast"
import { pathKey } from "@/utils/path-key"
import { primaryFolder } from "@/workspace/tabs"
import { useSandboxes } from "./context"
import { forgetSandboxFolder } from "./forget-folder"
import { projectRemoval } from "./mounts-model"

// The tail of a project row's menu (packages/app/src/pages/home.tsx): its
// separator and the one item that gets rid of the project. Everything that
// makes Work different from Code lives here, so the upstream row keeps one
// mount point rather than a branch.
export function ProjectRemovalMenuItems(props: { server: ServerConnection.Any; worktree: string; close: () => void }) {
  const language = useLanguage()
  const platform = usePlatform()
  const global = useGlobal()
  const tabs = useTabs()
  const sandboxes = useSandboxes()

  const removal = createMemo(() =>
    projectRemoval({
      server: props.server,
      worktree: props.worktree,
      primary: primaryFolder(global.ensureServerCtx(props.server)),
    }),
  )
  const unmountPath = () => {
    const value = removal()
    return value?.kind === "unmount" ? value.path : undefined
  }
  // A sandbox has at most one lifecycle job, and updateMounts is refused while
  // one is in flight — the same reason the settings menu greys its actions out.
  const busy = () => !!sandboxes.state.data?.jobs.some((job) => job.id === ServerConnection.key(props.server))

  const unmount = async (path: string) => {
    const id = ServerConnection.key(props.server)
    const item = sandboxes.state.data?.sandboxes.find((entry) => entry.config.id === id)
    if (!platform.sandboxes || !item) return
    // Rebuilt as plain objects, not filtered in place: config.mounts are Solid
    // store proxies, and the structured clone behind ipcRenderer.invoke refuses
    // them ("An object could not be cloned"). The mounts dialog is accidentally
    // safe here — it builds its list from strings.
    const remaining = (item.config.mounts ?? [])
      .filter((mount) => pathKey(mount.path) !== pathKey(path))
      .map((mount) => ({ path: mount.path }))
    try {
      await platform.sandboxes.updateMounts(id, remaining)
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      })
      return
    }
    // Only once the folder has actually left the sandbox: a failed unmount
    // must not hide a row whose folder is still mounted.
    forgetSandboxFolder({
      server: id,
      directory: props.worktree,
      projects: global.ensureServerCtx(props.server).projects,
      tabs,
    })
  }

  return (
    <Show when={removal()}>
      <MenuV2.Separator />
      <Show
        when={unmountPath()}
        fallback={<MenuV2.Item onSelect={props.close}>{language.t("common.close")}</MenuV2.Item>}
      >
        {(path) => (
          // Danger colour comes from the item's own `--menu-v2-fg` rather than
          // a text utility: menu-v2.css colours the label span directly, so a
          // class on the item would not reach it (same hook as the server and
          // session menus).
          <MenuV2.Item
            disabled={busy()}
            style={{ "--menu-v2-fg": "var(--v2-state-fg-danger)" }}
            onSelect={() => void unmount(path())}
          >
            {language.t("sandbox.mounts.unmount")}
          </MenuV2.Item>
        )}
      </Show>
    </Show>
  )
}
