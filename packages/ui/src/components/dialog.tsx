import { Dialog as Kobalte } from "@kobalte/core/dialog"
import { ComponentProps, JSXElement, ParentProps, Show } from "solid-js"
import { useI18n } from "../context/i18n"
import { IconButton } from "./icon-button"

export interface DialogProps extends ParentProps {
  title?: JSXElement
  description?: JSXElement
  action?: JSXElement
  size?: "normal" | "large" | "x-large"
  class?: ComponentProps<"div">["class"]
  classList?: ComponentProps<"div">["classList"]
  fit?: boolean
  transition?: boolean
  closeLabel?: string
  // Only for dialogs the user must not dismiss — the configure gate, which the
  // dialog stack also marks persistent. A backdrop click no longer closes
  // anything, so hiding the button leaves the dialog with no exit at all.
  hideClose?: boolean
}

export function Dialog(props: DialogProps) {
  const i18n = useI18n()
  return (
    <div
      data-component="dialog"
      data-fit={props.fit ? true : undefined}
      data-size={props.size || "normal"}
      data-transition={props.transition ? true : undefined}
    >
      <div data-slot="dialog-container">
        <Kobalte.Content
          data-slot="dialog-content"
          data-no-header={!props.title && !props.action ? "" : undefined}
          classList={{
            ...props.classList,
            [props.class ?? ""]: !!props.class,
          }}
          // The dialog closes on its close button or Escape, never on a click
          // outside it — an accidental click in the backdrop used to discard
          // whatever the dialog was holding.
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            const target = e.currentTarget as HTMLElement | null
            const autofocusEl = target?.querySelector("[autofocus]") as HTMLElement | null
            if (autofocusEl) {
              e.preventDefault()
              autofocusEl.focus()
            }
          }}
        >
          <Show when={props.title || props.action}>
            <div data-slot="dialog-header">
              <Show when={props.title}>
                <Kobalte.Title data-slot="dialog-title">{props.title}</Kobalte.Title>
              </Show>
              <Show when={props.action}>{props.action}</Show>
            </div>
          </Show>
          <Show when={props.description}>
            <Kobalte.Description data-slot="dialog-description" style={{ "margin-left": "-4px" }}>
              {props.description}
            </Kobalte.Description>
          </Show>
          <div data-slot="dialog-body">{props.children}</div>
          {/* Pinned to the content's top-right corner rather than laid out in
              the header, so header-less dialogs get one too. The header
              reserves the room it covers (see dialog.css). */}
          <Show when={!props.hideClose}>
            <Kobalte.CloseButton
              data-slot="dialog-close-button"
              as={IconButton}
              icon="close"
              variant="ghost"
              aria-label={props.closeLabel ?? i18n.t("ui.common.close")}
            />
          </Show>
        </Kobalte.Content>
      </div>
    </div>
  )
}
