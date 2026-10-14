import { createMemo, createSignal } from "solid-js"
import { createSimpleContext } from "./helper"
import { useKV } from "./kv"
import { editorSelectionKey, useEditorContext, type EditorSelection } from "./editor"

// Fork: the effective editor selection — the one the prompt actually attaches
// on submit, and the one the sidebar footer labels. Lives here rather than
// inside `Prompt` because both consume it: a sidebar label derived from the raw
// `editor.selection()` would advertise context in exactly the case where the
// prompt has dismissed it and won't send it.
export const { use: useEditorLabel, provider: EditorLabelProvider } = createSimpleContext({
  name: "EditorLabel",
  init: () => {
    const kv = useKV()
    const editor = useEditorContext()
    const [dismissed, setDismissed] = createSignal<string>()
    const selection = createMemo(() => {
      const value = kv.get("file_context_enabled", true) ? editor.selection() : undefined
      if (!value) return
      return editorSelectionKey(value) === dismissed() ? undefined : value
    })

    return {
      selection,
      state() {
        return selection() ? editor.labelState() : ("none" as const)
      },
      // Remembering the key matters beyond clearing the store: Zed re-pushes the
      // same selection on every focus change, which would otherwise resurrect it.
      dismiss() {
        setDismissed(editorSelectionKey(selection()))
        editor.clearSelection()
      },
    }
  },
})

export function hasEditorRangeSelection(selection: EditorSelection["ranges"][number]) {
  return (
    selection.selection.start.line !== selection.selection.end.line ||
    selection.selection.start.character !== selection.selection.end.character
  )
}

export function getEditorRangeLabel(selection: EditorSelection["ranges"][number]) {
  if (!hasEditorRangeSelection(selection)) return
  if (selection.selection.start.line === selection.selection.end.line) return `#${selection.selection.start.line}`
  return `#${selection.selection.start.line}-${selection.selection.end.line}`
}
