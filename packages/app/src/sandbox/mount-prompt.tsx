import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import type { ServerConnection } from "@/context/server"
import { useLanguage } from "@/context/language"
import { useSandboxMountDialog } from "./mount-dialog"

// What the Work sidebar shows for a sandbox with no folders in it. Upstream's
// HomeProjectEmpty offers to open a project folder, but its picker runs on the
// server it is pointed at — inside the guest, where the only thing to browse is
// the guest's own home. Mounting a host folder is the action that belongs here,
// and for the sandbox Work creates it is the first thing the user has to do:
// its project folder is a placeholder they never see.
export function SandboxMountPrompt(props: { server: ServerConnection.Any }) {
  const language = useLanguage()
  const openMounts = useSandboxMountDialog()
  return (
    <div class="flex min-w-0 flex-col items-start gap-2 px-1.5 py-2">
      <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.mountPrompt.body")}</p>
      <button
        type="button"
        data-action="sandbox-mount-prompt"
        class="flex cursor-pointer items-center gap-1.5 text-12-medium text-v2-text-text-base underline [&>[data-slot=icon-svg]]:text-v2-icon-icon-muted"
        onClick={() => openMounts(props.server)}
      >
        <IconV2 name="folder-add-left" size="small" />
        {language.t("sandbox.mountPrompt.action")}
      </button>
    </div>
  )
}
