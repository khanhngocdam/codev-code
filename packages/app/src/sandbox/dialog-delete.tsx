import { useDialog } from "@opencode-ai/ui/context/dialog"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { useLanguage } from "@/context/language"

// Confirms deleting a sandbox with the consequences spelled out: unlike
// removing an HTTP server (a pointer to something that keeps existing), this
// erases the sandbox's disk and everything on it. Every delete entry point
// funnels through useServerManagementController.handleRemove, which shows
// this dialog and proceeds only through onConfirm.
export function DialogDeleteSandbox(props: { name: string; onConfirm: () => void }) {
  const language = useLanguage()
  const dialog = useDialog()

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitle>{language.t("sandbox.delete.title")}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex max-w-[440px] flex-col gap-3 px-4 pt-3 pb-1">
        <p class="text-14">{language.t("sandbox.delete.confirm", { name: props.name })}</p>
        <ul class="flex list-disc flex-col gap-2 pl-5 text-12 text-v2-text-text-muted">
          <li>{language.t("sandbox.delete.disk")}</li>
          <li>{language.t("sandbox.delete.mounts")}</li>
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
          {language.t("sandbox.delete.button")}
        </ButtonV2>
      </DialogFooter>
    </Dialog>
  )
}
