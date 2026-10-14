import { Dialog as Kobalte } from "@kobalte/core/dialog"
import { type ComponentProps, type JSXElement, type ParentProps, Show, children, splitProps } from "solid-js"
import { useI18n } from "../../context/i18n"
import "./dialog-v2.css"

export interface DialogProps extends ParentProps {
  size?: "normal" | "large" | "x-large"
  variant?: "default" | "settings"
  class?: ComponentProps<"div">["class"]
  containerClass?: ComponentProps<"div">["class"]
  classList?: ComponentProps<"div">["classList"]
  fit?: boolean
  closeLabel?: string
  // Only for dialogs the user must not dismiss — the configure gate, which the
  // dialog stack also marks persistent. A backdrop click no longer closes
  // anything, so hiding the button leaves the dialog with no exit at all.
  hideClose?: boolean
}

export interface DialogHeaderProps extends ParentProps {}

export interface DialogTitleGroupProps {
  title?: JSXElement
  description: JSXElement
}

export function DialogFooter(props: ParentProps) {
  return <div data-slot="dialog-footer">{props.children}</div>
}

export function DialogBody(props: ParentProps & { class?: ComponentProps<"div">["class"] }) {
  const [local] = splitProps(props, ["class", "children"])
  return (
    <div data-slot="dialog-body" class={local.class}>
      {local.children}
    </div>
  )
}

export function DialogTitle(props: ParentProps) {
  return <Kobalte.Title data-slot="dialog-header-title">{props.children}</Kobalte.Title>
}

export function DialogTitleGroup(props: DialogTitleGroupProps) {
  const title = children(() => props.title)
  const description = children(() => props.description)

  return (
    <div data-slot="dialog-title-group">
      <Show when={title()}>{(t) => <Kobalte.Title data-slot="dialog-title">{t()}</Kobalte.Title>}</Show>
      <Kobalte.Description data-slot="dialog-description">{description()}</Kobalte.Description>
    </div>
  )
}

export function DialogHeader(props: DialogHeaderProps) {
  // The close button lives on Dialog, pinned to the content's corner, so that
  // header-less dialogs get one too; the header only reserves the room it
  // covers (see dialog-v2.css).
  return <div data-slot="dialog-header">{props.children}</div>
}

export function Dialog(props: DialogProps) {
  const i18n = useI18n()
  const [local] = splitProps(props, [
    "size",
    "variant",
    "class",
    "containerClass",
    "classList",
    "fit",
    "closeLabel",
    "hideClose",
    "children",
  ])

  return (
    <div
      data-component="dialog-v2"
      data-variant={local.variant === "settings" ? "settings" : undefined}
      data-fit={local.fit ? true : undefined}
      data-size={local.size || "normal"}
    >
      <div data-slot="dialog-container" class={local.containerClass}>
        <Kobalte.Content
          data-slot="dialog-content"
          classList={{
            ...local.classList,
            [local.class ?? ""]: !!local.class,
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
              autofocusEl.focus({ preventScroll: true })
            }
          }}
        >
          {local.children}
          <Show when={!local.hideClose}>
            <Kobalte.CloseButton
              data-slot="dialog-close-button"
              aria-label={local.closeLabel ?? i18n.t("ui.common.close")}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <path
                  d="M12.4446 3.55469L3.55566 12.4436M3.55566 3.55469L12.4446 12.4436"
                  stroke="currentColor"
                  stroke-linejoin="round"
                />
              </svg>
            </Kobalte.CloseButton>
          </Show>
        </Kobalte.Content>
      </div>
    </div>
  )
}

export const DialogV2 = Dialog
