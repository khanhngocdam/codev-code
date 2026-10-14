import type { TuiPlugin, TuiPluginApi } from "@opencode-ai/plugin/tui"
import type { BuiltinTuiPlugin } from "../builtins"
import { createMemo } from "solid-js"
import { abbreviateHome } from "../../runtime"
import { useTuiPaths } from "../../context/runtime"
import { useEditorLabel } from "../../context/editor-label"
import { editorContextFileLabel, EditorContextLabel } from "./editor-context-label"

const id = "internal:sidebar-footer"

// Fork: upstream also renders a dismissable "Getting started" card here (free
// Zen models pitch + /connect pointer); removed — the fork hides the hosted
// free models and routes first-run setup through /configure.
function View(props: { api: TuiPluginApi; sessionID: string }) {
  const paths = useTuiPaths()
  const theme = () => props.api.theme.current
  const editorLabel = useEditorLabel()
  // The sidebar is a fixed 42 columns with 2 of padding a side; the bullet and
  // its space take 2 more.
  const editorFile = createMemo(() => {
    const selection = editorLabel.selection()
    if (!selection) return
    return editorContextFileLabel({ selection, width: 36 })
  })
  const path = createMemo(() => {
    const session = props.api.state.session.get(props.sessionID)
    const dir = session?.directory || props.api.state.path.directory || paths.cwd
    const out = abbreviateHome(dir, paths.home)
    const branch = session?.directory === props.api.state.path.directory ? props.api.state.vcs?.branch : undefined
    const text = branch ? out + ":" + branch : out
    const list = text.split("/")
    return {
      parent: list.slice(0, -1).join("/"),
      name: list.at(-1) ?? "",
    }
  })

  return (
    <box gap={1}>
      <EditorContextLabel
        label={editorFile()}
        state={editorLabel.state()}
        text={theme().text}
        muted={theme().textMuted}
        accent={theme().secondary}
      />
      <text>
        <span style={{ fg: theme().textMuted }}>{path().parent}/</span>
        <span style={{ fg: theme().text }}>{path().name}</span>
      </text>
    </box>
  )
}

const tui: TuiPlugin = async (api) => {
  api.slots.register({
    order: 100,
    slots: {
      sidebar_footer(_ctx, props) {
        return <View api={api} sessionID={props.session_id} />
      },
    },
  })
}

const plugin: BuiltinTuiPlugin = {
  id,
  tui,
}

export default plugin
