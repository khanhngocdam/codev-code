import { describe, expect, test } from "bun:test"
import { permissionModeAction } from "./permission-mode"

describe("permissionModeAction", () => {
  test("a session takes an explicit override in both directions", () => {
    expect(permissionModeAction({ sessionID: "ses_1", current: "manual", next: "auto" })).toEqual({
      type: "session",
      sessionID: "ses_1",
      auto: true,
    })
    expect(permissionModeAction({ sessionID: "ses_1", current: "auto", next: "manual" })).toEqual({
      type: "session",
      sessionID: "ses_1",
      auto: false,
    })
  })

  test("a draft steers the directory default instead", () => {
    expect(permissionModeAction({ current: "manual", next: "auto" })).toEqual({ type: "directory" })
    expect(permissionModeAction({ current: "auto", next: "manual" })).toEqual({ type: "directory" })
  })

  // The directory side only has a toggle, so re-picking the mode already shown
  // would flip it the wrong way without this.
  test("re-picking the current mode does nothing", () => {
    expect(permissionModeAction({ current: "auto", next: "auto" })).toEqual({ type: "none" })
    expect(permissionModeAction({ sessionID: "ses_1", current: "manual", next: "manual" })).toEqual({ type: "none" })
  })
})
