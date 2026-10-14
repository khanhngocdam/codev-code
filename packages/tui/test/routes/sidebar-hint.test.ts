import { describe, expect, test } from "bun:test"
import { sidebarHintLabel } from "../../src/routes/session/sidebar-hint"
import { TuiKeybind } from "../../src/config/keybind"

describe("sidebarHintLabel", () => {
  test("returns nothing when there are no files", () => {
    expect(sidebarHintLabel(0)).toBeUndefined()
  })

  test("pluralizes file counts", () => {
    expect(sidebarHintLabel(1)).toBe("1 modified file")
    expect(sidebarHintLabel(5)).toBe("5 modified files")
  })
})

describe("sidebar_toggle default", () => {
  // The prompt-footer hint, the todo panel, and the sidebar tip display the
  // FIRST binding (useCommandShortcut), so ctrl+b must stay ahead of the
  // leader chord.
  test("lists ctrl+b before the leader binding", () => {
    expect(TuiKeybind.Definitions.sidebar_toggle.default).toBe("ctrl+b,<leader>b")
  })

  test("maps to the session.sidebar.toggle command", () => {
    expect(TuiKeybind.CommandMap.sidebar_toggle).toBe("session.sidebar.toggle")
  })
})
