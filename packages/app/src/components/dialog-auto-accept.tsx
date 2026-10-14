import { useDialog } from "@opencode-ai/ui/context/dialog"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@opencode-ai/ui/v2/divider-v2"
import { onMount } from "solid-js"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import type { WorkspaceSide } from "@/workspace/side"

// Once per app run rather than once per mount, matching the TUI's per-run
// consent (packages/tui/src/app.tsx, enableAutoApprove) and dialog-update.tsx's
// `prompted` beside it.
let consented = false

// Work is exempt: its sandbox confines the agent to the VM and one mounted
// folder, auto is the default there, and asking about a default the user never
// chose is a dialog in front of every new sandbox session. Code is where auto
// means commands run against the real machine.
export function autoAcceptNeedsConsent(input: { side: WorkspaceSide; consented: boolean }) {
  if (input.side === "work") return false
  return !input.consented
}

// The gate every "turn auto-accept on" path runs through — the prompt's mode
// select, the `permissions.autoaccept` command, and the Settings switch. The
// TUI funnels its two entry points through one gate for the same reason: a
// warning that one of three doors skips is theatre.
//
// Resolves true when auto-accept may be enabled.
export function useAutoAcceptConsent() {
  const dialog = useDialog()
  const language = useLanguage()

  return async (side: WorkspaceSide) => {
    if (!autoAcceptNeedsConsent({ side, consented })) return true

    const decision = { confirmed: false }
    // push, not show: this can be raised from the Settings dialog, which must
    // still be there behind it.
    await new Promise<void>((resolve) => {
      dialog.push(
        () => (
          <DialogAutoAccept
            onConfirm={() => {
              decision.confirmed = true
              dialog.close()
            }}
          />
        ),
        resolve,
      )
    })
    if (!decision.confirmed) return false

    consented = true
    showToast({
      icon: "warning",
      title: language.t("dialog.autoAccept.toast.title"),
      description: language.t("dialog.autoAccept.toast.description"),
    })
    return true
  }
}

function DialogAutoAccept(props: { onConfirm: () => void }) {
  const language = useLanguage()
  const dialog = useDialog()
  let cancel: HTMLButtonElement | undefined

  // Cancel takes the focus so a stray Enter declines, the way the TUI's confirm
  // starts on cancel. Twice: the prompt input restores focus to its editor a
  // frame after its mode menu closes (restoreFocus in session-ui's
  // interaction.ts), and without claiming it back after that frame, Enter would
  // send the prompt out from under an open dialog.
  onMount(() => {
    cancel?.focus()
    requestAnimationFrame(() => cancel?.focus())
  })

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitle>{language.t("dialog.autoAccept.title")}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex max-w-[440px] flex-col gap-2 px-4 pt-3 pb-1">
        <p class="text-14">{language.t("dialog.autoAccept.description")}</p>
        <p class="text-14 text-v2-state-fg-danger">{language.t("dialog.autoAccept.warning")}</p>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 ref={cancel} variant="neutral" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </ButtonV2>
        <ButtonV2 variant="danger" onClick={props.onConfirm}>
          {language.t("dialog.autoAccept.confirm")}
        </ButtonV2>
      </DialogFooter>
    </Dialog>
  )
}
