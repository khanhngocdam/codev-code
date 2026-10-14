import { useDialog } from "@opencode-ai/ui/context/dialog"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { useLanguage } from "@/context/language"

// Confirms removing a WSL server with the consequences spelled out. Unlike
// deleting a sandbox this destroys nothing — the app never unregisters
// distributions, so the distro's files and sessions stay on the machine — but
// the app forgets the server's remembered projects and tabs, so adding the
// distribution back starts with a clean list rather than inheriting its
// previous life. Reached through useServerManagementController.handleRemove,
// like the sandbox confirmation.
export function DialogDeleteWslServer(props: { distro: string; onConfirm: () => void }) {
  const language = useLanguage()
  const dialog = useDialog()

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitle>{language.t("wsl.delete.title")}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex max-w-[440px] flex-col gap-3 px-4 pt-3 pb-1">
        <p class="text-14">{language.t("wsl.delete.confirm", { name: props.distro })}</p>
        <ul class="flex list-disc flex-col gap-2 pl-5 text-12 text-v2-text-text-muted">
          <li>{language.t("wsl.delete.distro")}</li>
          <li>{language.t("wsl.delete.projects")}</li>
        </ul>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="neutral" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </ButtonV2>
        <ButtonV2
          variant="danger"
          onClick={() => {
            props.onConfirm()
            dialog.close()
          }}
        >
          {language.t("wsl.delete.button")}
        </ButtonV2>
      </DialogFooter>
    </Dialog>
  )
}
