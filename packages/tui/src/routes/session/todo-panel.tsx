import { createMemo, For, Show } from "solid-js"
import type { Todo } from "@opencode-ai/sdk/v2"
import { TodoItem } from "../../component/todo-item"
import { useTheme } from "../../context/theme"
import { useKV } from "../../context/kv"
import { todoSummary, todoWindow } from "./todo-panel-model"

// "star" from sindresorhus/cli-spinners (MIT)
const STAR_FRAMES = ["✶", "✸", "✹", "✺", "✹", "✷"]
// Static frame while the session is idle/interrupted (and when animations
// are disabled): the most-pointed star of the cycle.
const STAR_IDLE = "✺"

export function TodoPanel(props: { todos: Todo[]; shortcut: string; busy: boolean }) {
  const { theme } = useTheme()
  const kv = useKV()
  const show = createMemo(() => props.todos.some((item) => item.status !== "completed"))
  const visible = createMemo(() => todoWindow(props.todos))
  const summary = createMemo(() => todoSummary(props.todos))
  const summaryColor = createMemo(() => (summary().finished ? theme.success : theme.textMuted))

  return (
    <Show when={show()}>
      <box flexShrink={0} paddingLeft={3} paddingRight={2}>
        <For each={visible()}>{(item) => <TodoItem status={item.status} content={item.content} />}</For>
        <box flexDirection="row" gap={1}>
          <Show
            when={props.busy && kv.get("animations_enabled", true)}
            fallback={<text fg={theme.warning}>{STAR_IDLE}</text>}
          >
            <spinner frames={STAR_FRAMES} interval={120} color={theme.warning} />
          </Show>
          <text fg={theme.textMuted}>
            <span style={{ fg: summaryColor() }}>{summary().text}</span>
            {` · ${props.shortcut} to show full TODO`}
          </text>
        </box>
      </box>
    </Show>
  )
}
