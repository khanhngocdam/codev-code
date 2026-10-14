import { TextareaRenderable, TextAttributes, type KeyEvent, type Renderable } from "@opentui/core"
import type { CommandContext } from "@opentui/keymap"
import { useTheme } from "../context/theme"
import { useDialog, type DialogContext } from "./dialog"
import { Show, createEffect, createSignal, onMount, type JSX } from "solid-js"
import { Spinner } from "../component/spinner"
import { useClipboard } from "../context/clipboard"
import { useTuiConfig } from "../config"
import { useBindings, useCommandShortcut } from "../keymap"

export type DialogPromptProps = {
  title: string
  description?: () => JSX.Element
  placeholder?: string
  value?: string
  busy?: boolean
  busyText?: string
  onConfirm?: (value: string) => void
  onCancel?: () => void
  // Fork: hide the "esc" hint on non-dismissable prompts (the dialog store's
  // persistent flag blocks the actual close).
  persistent?: boolean
  // Fork: fires on every content change; the configure flow watches it for the
  // lone-"c" copy shortcut on the SSO paste-back link.
  onInput?: (value: string) => void
  ref?: (textarea: TextareaRenderable) => void
}

export function DialogPrompt(props: DialogPromptProps) {
  const dialog = useDialog()
  const { theme } = useTheme()
  const tuiConfig = useTuiConfig()
  const clipboard = useClipboard()
  const submitShortcut = useCommandShortcut("dialog.prompt.submit")
  const [textareaTarget, setTextareaTarget] = createSignal<TextareaRenderable>()
  let textarea: TextareaRenderable

  function confirm() {
    if (props.busy) return
    props.onConfirm?.(textarea.plainText)
  }

  // Fork (upstream PR anomalyco/opencode#39844): many Windows terminals
  // deliver ctrl+v as a key event instead of a bracketed paste, and the
  // clipboard-reading prompt.paste command only targets the main session
  // prompt — so dialog fields (API keys in /connect, the custom-provider flow)
  // had no way to paste at all. Bracketed paste still goes through the
  // textarea's built-in default handler. Newlines are stripped like the
  // single-line InputRenderable paste: every dialog prompt is a single-line
  // field (return submits), and onConfirm consumers store the value verbatim.
  async function paste(ctx: CommandContext<Renderable, KeyEvent>) {
    ctx.event.preventDefault()
    ctx.event.stopPropagation()
    const content = await clipboard.read?.()
    if (content?.mime !== "text/plain") return
    if (!textarea || textarea.isDestroyed) return
    textarea.insertText(content.data.replace(/[\n\r]/g, ""))
  }

  useBindings(() => ({
    target: textareaTarget,
    enabled: textareaTarget() !== undefined && !props.busy,
    // Dialog form semantics must win over the global managed textarea input layer.
    priority: 1,
    commands: [
      {
        name: "dialog.prompt.submit",
        title: "Submit dialog prompt",
        category: "Dialog",
        run: confirm,
      },
      {
        name: "dialog.prompt.paste",
        title: "Paste into dialog prompt",
        category: "Dialog",
        hidden: true,
        run: paste,
      },
    ],
    bindings: tuiConfig.keybinds.gather("dialog.prompt", ["dialog.prompt.submit", "dialog.prompt.paste"]),
  }))

  onMount(() => {
    dialog.setSize("medium")
    setTimeout(() => {
      if (!textarea || textarea.isDestroyed) return
      if (props.busy) return
      textarea.focus()
    }, 1)
    textarea.gotoLineEnd()
  })

  createEffect(() => {
    if (!textarea || textarea.isDestroyed) return
    const traits = props.busy
      ? {
          suspend: true,
          status: "BUSY",
        }
      : {}
    textarea.traits = traits
    if (props.busy) {
      textarea.blur()
      return
    }
    textarea.focus()
  })

  return (
    <box paddingLeft={2} paddingRight={2} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text attributes={TextAttributes.BOLD} fg={theme.text}>
          {props.title}
        </text>
        <Show when={!props.persistent}>
          <text fg={theme.textMuted} onMouseUp={() => dialog.clear()}>
            esc
          </text>
        </Show>
      </box>
      <box gap={1}>
        {props.description?.()}
        <textarea
          height={3}
          ref={(val: TextareaRenderable) => {
            textarea = val
            setTextareaTarget(val)
            props.ref?.(val)
          }}
          onContentChange={() => props.onInput?.(textarea.plainText)}
          initialValue={props.value}
          placeholder={props.placeholder ?? "Enter text"}
          placeholderColor={theme.textMuted}
          textColor={props.busy ? theme.textMuted : theme.text}
          focusedTextColor={props.busy ? theme.textMuted : theme.text}
          cursorColor={props.busy ? theme.backgroundElement : theme.text}
          cursorStyle={tuiConfig.cursor}
        />
        <Show when={props.busy}>
          <Spinner color={theme.textMuted}>{props.busyText ?? "Working..."}</Spinner>
        </Show>
      </box>
      <box paddingBottom={1} gap={1} flexDirection="row">
        <Show when={!props.busy} fallback={<text fg={theme.textMuted}>processing...</text>}>
          <Show when={submitShortcut()}>
            <text fg={theme.text}>
              {submitShortcut()} <span style={{ fg: theme.textMuted }}>submit</span>
            </text>
          </Show>
        </Show>
      </box>
    </box>
  )
}

DialogPrompt.show = (dialog: DialogContext, title: string, options?: Omit<DialogPromptProps, "title">) => {
  return new Promise<string | null>((resolve) => {
    dialog.replace(
      () => (
        <DialogPrompt title={title} {...options} onConfirm={(value) => resolve(value)} onCancel={() => resolve(null)} />
      ),
      () => resolve(null),
    )
    // replace() resets the store's persistent flag; re-arm it for a
    // non-dismissable prompt (the configure flow's forced steps).
    if (options?.persistent) dialog.setPersistent(true)
  })
}
