import { describe, expect, test } from "bun:test"
import { normalizeThemeID, SHIPPED_THEME_ID } from "./context"

// This is the chokepoint the whole single-theme guarantee rests on: provider
// init, the mount-time migration, `load`, the cross-tab storage listener,
// `setTheme` and `previewTheme` all resolve their id through it. If it ever
// starts passing an id through again, the picker is effectively back.
describe("normalizeThemeID", () => {
  test("resolves a theme picked before the picker was removed", () => {
    expect(normalizeThemeID("dracula")).toBe(SHIPPED_THEME_ID)
    expect(normalizeThemeID("nightowl")).toBe(SHIPPED_THEME_ID)
    expect(normalizeThemeID("opencode")).toBe(SHIPPED_THEME_ID)
  })

  test("resolves an id another tab could write", () => {
    // The storage listener feeds it whatever landed in localStorage, which is
    // not necessarily a theme the app ever shipped.
    expect(normalizeThemeID("not-a-theme")).toBe(SHIPPED_THEME_ID)
    expect(normalizeThemeID("")).toBe(SHIPPED_THEME_ID)
  })

  test("still covers the legacy oc-1 profiles upstream migrated", () => {
    expect(normalizeThemeID("oc-1")).toBe(SHIPPED_THEME_ID)
  })

  test("resolves a missing id", () => {
    expect(normalizeThemeID(null)).toBe(SHIPPED_THEME_ID)
    expect(normalizeThemeID(undefined)).toBe(SHIPPED_THEME_ID)
  })

  test("leaves the shipped id alone", () => {
    expect(normalizeThemeID(SHIPPED_THEME_ID)).toBe(SHIPPED_THEME_ID)
  })
})
