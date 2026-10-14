import path from "path"
import { Show } from "solid-js"
import type { RGBA } from "@opentui/core"
import { getEditorRangeLabel, hasEditorRangeSelection } from "../../context/editor-label"
import type { EditorLabelState, EditorSelection } from "../../context/editor"
import { Locale } from "../../util/locale"

// Builds the sidebar footer's editor-context label: the selected file's
// basename (qualified with its directory when the name is an `index.*`, which
// alone says nothing), suffixed with the first selected line range and a `+N`
// for any further ranges, then middle-truncated to fit the sidebar.
export function editorContextFileLabel(input: { selection: EditorSelection; width: number }) {
  const filename = path.basename(input.selection.filePath)
  const file = /^index\.[^./]+$/.test(filename)
    ? [path.basename(path.dirname(input.selection.filePath)), filename].filter(Boolean).join("/")
    : filename
  const first = input.selection.ranges.find(hasEditorRangeSelection) ?? input.selection.ranges[0]
  const range = first
    ? [
        getEditorRangeLabel(first),
        input.selection.ranges.length > 1 ? `+${input.selection.ranges.length - 1}` : undefined,
      ]
        .filter(Boolean)
        .join(" ")
    : ""
  return Locale.truncateMiddle(`${file.split(path.sep).join("/")}${range}`, input.width)
}

// Renders the label above the sidebar footer's cwd:branch line, marked with a
// bullet that carries the state: accented while the selection is still pending
// (it goes out with the next prompt), muted once it has been sent.
export function EditorContextLabel(props: {
  label: string | undefined
  state: EditorLabelState
  text: RGBA
  muted: RGBA
  accent: RGBA
}) {
  return (
    <Show when={props.state !== "none" && props.label}>
      {(label) => (
        <text fg={props.state === "pending" ? props.text : props.muted}>
          <span style={{ fg: props.state === "pending" ? props.accent : props.muted }}>• </span>
          {label()}
        </text>
      )}
    </Show>
  )
}
