import { useDialog } from "@opencode-ai/ui/context/dialog"
import { ServerConnection } from "@/context/server"

// The one route to a sandbox's mounts editor. Every caller opens it lazily —
// the dialog is desktop-only and pulls the whole editor in with it — so the
// import lives here rather than being repeated at each call site: the Work
// sidebar's add button, its empty-state prompt, and the new-session project
// picker, which all mean the same thing by "add a project" on Work.
export function useSandboxMountDialog() {
  const dialog = useDialog()
  return (server: ServerConnection.Any) => {
    const id = ServerConnection.key(server)
    void import("./dialog-mounts").then((module) => dialog.show(() => <module.DialogSandboxMounts id={id} />))
  }
}
