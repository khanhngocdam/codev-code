export interface TodoLike {
  content: string
  status: string
}

export const TODO_PANEL_SIZE = 4

// Active-window selection: show one item of context before the active item,
// then the active item and what follows, clamped to a full window when
// enough items exist. Active = first in_progress, else first pending, else
// the last item.
export function todoWindow<T extends TodoLike>(todos: T[], size = TODO_PANEL_SIZE): T[] {
  if (todos.length === 0) return []
  const inProgress = todos.findIndex((item) => item.status === "in_progress")
  const pending = todos.findIndex((item) => item.status === "pending")
  const active = inProgress !== -1 ? inProgress : pending !== -1 ? pending : todos.length - 1
  const start = Math.min(Math.max(active - 1, 0), Math.max(0, todos.length - size))
  return todos.slice(start, start + size)
}

// Cancelled counts as unfinished: only "completed" is done, and the total is
// the full list, so a visible panel never claims everything is finished. The
// progress text is returned separately from the shortcut suffix so the view
// can highlight it once something is finished.
export function todoSummary(todos: TodoLike[]) {
  const done = todos.filter((item) => item.status === "completed").length
  if (done > 0) return { text: `${done} of ${todos.length} finished`, finished: true }
  return { text: `still ${todos.length} item${todos.length > 1 ? "s" : ""} in the TODO list`, finished: false }
}
