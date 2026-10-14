import { createSignal, Show } from "solid-js"
import { Button } from "@opencode-ai/ui/button"
import { Dialog } from "@opencode-ai/ui/dialog"
import { DropdownMenu } from "@opencode-ai/ui/dropdown-menu"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@opencode-ai/ui/v2/dialog-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { MenuV2 } from "@opencode-ai/ui/v2/menu-v2"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"

// The session actions menu — Rename, Share, Archive, Delete. It used to live
// inline in the session header (pages/session/timeline/message-timeline.tsx),
// which is why the fork lifted it out: the session rows in the app sidebar and
// on the home screen open the same menu, and duplicating four items across
// three call sites would have let them drift.
//
// Both design variants live here because the header renders both: the legacy
// DropdownMenu and the v2 MenuV2, chosen by settings.general.newLayoutDesigns().

type SessionActionsMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onRename: () => void
  onArchive: () => void
  onDelete: () => void
  // Pin is opt-in: the item only renders where a caller supplies the handler,
  // so a surface with no notion of pinning does not have to pass a no-op.
  pinned?: boolean
  onPin?: () => void
  // Share is hidden when the server disables sharing. The header passes its
  // shareEnabled() memo; list rows pass the same value from their server ctx.
  shareEnabled?: boolean
  onShare?: () => void
  // Keeps the trigger lit while a surface the menu opened (the header's share
  // popover) is still on screen.
  pressed?: boolean
  // List rows stand the dots up on end; the header keeps them horizontal.
  vertical?: boolean
  size?: "small" | "large"
  class?: string
  dataAction?: string
  triggerRef?: (el: HTMLButtonElement) => void
}

export function SessionActionsMenu(props: SessionActionsMenuProps) {
  const language = useLanguage()
  const settings = useSettings()
  // Rename and Share both hand focus to something else — the inline title
  // editor, the share popover — so they cannot run on select: the menu is still
  // closing and will pull focus back to the trigger on the way out, blurring
  // whatever they just focused. Park the intent here and run it from
  // onCloseAutoFocus, once focus is ours to redirect.
  const [pending, setPending] = createSignal<"rename" | "share">()

  const defer = (action: "rename" | "share") => {
    setPending(action)
    props.onOpenChange(false)
  }

  const closeAutoFocus = (event: Event) => {
    const action = pending()
    if (!action) return
    event.preventDefault()
    setPending(undefined)
    if (action === "rename") {
      props.onRename()
      return
    }
    props.onShare?.()
  }

  const expanded = () => props.open || !!props.pressed || pending() !== undefined
  // No vertical dots in either sprite, so rotate the horizontal ones — the same
  // trick components/app-sidebar.tsx uses to point a chevron right. Applied to
  // the svg through the button class because IconButton builds its own Icon and
  // forwards no style; both sprites tag it data-slot="icon-svg".
  const triggerClass = () => `${props.vertical ? "[&_[data-slot=icon-svg]]:rotate-90" : ""} ${props.class ?? ""}`.trim()

  return (
    <Show
      when={settings.general.newLayoutDesigns()}
      fallback={
        <DropdownMenu gutter={4} placement="bottom-end" open={props.open} onOpenChange={props.onOpenChange}>
          <DropdownMenu.Trigger
            as={IconButton}
            icon="dot-grid"
            variant="ghost"
            class={`size-6 rounded-md data-[expanded]:bg-surface-base-active ${triggerClass()}`}
            classList={{ "bg-surface-base-active": !!props.pressed }}
            aria-label={language.t("common.moreOptions")}
            aria-expanded={expanded()}
            data-action={props.dataAction}
            ref={(el: HTMLButtonElement) => props.triggerRef?.(el)}
          />
          <DropdownMenu.Portal>
            <DropdownMenu.Content style={{ "min-width": "104px" }} onCloseAutoFocus={closeAutoFocus}>
              <DropdownMenu.Item onSelect={() => defer("rename")}>
                <DropdownMenu.ItemLabel>{language.t("common.rename")}</DropdownMenu.ItemLabel>
              </DropdownMenu.Item>
              <Show when={props.shareEnabled}>
                <DropdownMenu.Item onSelect={() => defer("share")}>
                  <DropdownMenu.ItemLabel>{language.t("session.share.action.share")}</DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
              </Show>
              <DropdownMenu.Item onSelect={() => props.onArchive()}>
                <DropdownMenu.ItemLabel>{language.t("common.archive")}</DropdownMenu.ItemLabel>
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item onSelect={() => props.onDelete()}>
                <DropdownMenu.ItemLabel>{language.t("common.delete")}</DropdownMenu.ItemLabel>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu>
      }
    >
      <MenuV2 gutter={6} placement="bottom-end" open={props.open} onOpenChange={props.onOpenChange}>
        <MenuV2.Trigger
          as={IconButtonV2}
          icon={<IconV2 name="outline-dots" />}
          variant="ghost-muted"
          size={props.size ?? "large"}
          state={props.pressed ? "pressed" : undefined}
          class={triggerClass()}
          aria-label={language.t("common.moreOptions")}
          aria-expanded={expanded()}
          data-action={props.dataAction}
          ref={(el: HTMLButtonElement) => props.triggerRef?.(el)}
        />
        <MenuV2.Portal>
          <MenuV2.Content style={{ width: "120px", "min-width": "120px" }} onCloseAutoFocus={closeAutoFocus}>
            {/* Pin leads the menu and sits above a separator: it is the only
                item that moves the row somewhere else, so it does not belong in
                the run of edit actions below it. Unlike Rename and Share it can
                run straight from onSelect — it takes no focus, so it has
                nothing to lose to the closing menu. */}
            <Show when={props.onPin}>
              {(onPin) => (
                <>
                  <MenuV2.Item onSelect={() => onPin()()}>
                    {props.pinned ? language.t("common.unpin") : language.t("common.pin")}
                  </MenuV2.Item>
                  <MenuV2.Separator />
                </>
              )}
            </Show>
            <MenuV2.Item onSelect={() => defer("rename")}>{language.t("common.rename")}</MenuV2.Item>
            <Show when={props.shareEnabled}>
              <MenuV2.Item onSelect={() => defer("share")}>{language.t("session.share.action.share")}...</MenuV2.Item>
            </Show>
            <MenuV2.Item onSelect={() => props.onArchive()}>{language.t("common.archive")}</MenuV2.Item>
            <MenuV2.Separator />
            {/* Danger colour comes from the item's own `--menu-v2-fg` hook rather
                than a text utility: menu-v2.css colours the label span directly,
                so a class on the item would not reach it. Setting the variable
                recolours both, and the highlighted state only swaps the
                background, so it survives hover. */}
            <MenuV2.Item onSelect={() => props.onDelete()} style={{ "--menu-v2-fg": "var(--v2-state-fg-danger)" }}>
              {language.t("common.delete")}
            </MenuV2.Item>
          </MenuV2.Content>
        </MenuV2.Portal>
      </MenuV2>
    </Show>
  )
}

export function DialogDeleteSession(props: { title: string; onConfirm: () => unknown }) {
  const language = useLanguage()
  const settings = useSettings()
  const dialog = useDialog()

  const confirm = async () => {
    await props.onConfirm()
    dialog.close()
  }

  if (settings.general.newLayoutDesigns())
    return (
      <DialogV2 fit>
        <DialogHeader>
          <DialogTitleGroup
            title={language.t("session.delete.title")}
            description={language.t("session.delete.confirm", { name: props.title })}
          />
        </DialogHeader>
        <DialogFooter>
          <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </ButtonV2>
          <ButtonV2 variant="danger" onClick={confirm}>
            {language.t("session.delete.button")}
          </ButtonV2>
        </DialogFooter>
      </DialogV2>
    )

  return (
    <Dialog title={language.t("session.delete.title")} fit>
      <div class="flex flex-col gap-4 pl-6 pr-2.5 pb-3">
        <div class="flex flex-col gap-1">
          <span class="text-14-regular text-text-strong">
            {language.t("session.delete.confirm", { name: props.title })}
          </span>
        </div>
        <div class="flex justify-end gap-2">
          <Button variant="ghost" size="large" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button variant="primary" size="large" onClick={confirm}>
            {language.t("session.delete.button")}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
