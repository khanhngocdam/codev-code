import { describe, expect, test } from "bun:test"
import { DESKTOP_MENU, desktopMenuItemDisabled, desktopMenuVisible, type DesktopMenuItem } from "./desktop-menu"

describe("desktop menu", () => {
  test("exports logs through the desktop command registry", () => {
    const items = DESKTOP_MENU.flatMap((menu) => menu.items ?? []).filter(
      (item) => item.type === "item" && item.labelKey === "desktop.menu.exportLogs",
    )

    expect(items).toHaveLength(2)
    expect(items.every((item) => item.type === "item" && item.command === "logs.export" && !item.action)).toBe(true)
  })

  // The menu is the one surface whose labels are resolved twice — by the
  // renderer for the Windows/Linux titlebar menu and by the desktop main
  // process for the macOS menu bar — and neither can fall back to English text
  // that is no longer in the table. A key missing from a locale renders that
  // item blank there.
  test("translates every menu label in every locale", async () => {
    const keys = DESKTOP_MENU.flatMap((menu) => [
      menu.labelKey,
      ...(menu.items ?? []).flatMap((item) => (item.type === "item" && item.labelKey ? [item.labelKey] : [])),
    ])

    expect(keys.length).toBeGreaterThan(0)
    for (const locale of ["en", "es", "vi"]) {
      const { dict } = (await import(`./i18n/${locale}`)) as { dict: Record<string, string> }
      expect({ locale, missing: keys.filter((key) => !dict[key]) }).toEqual({ locale, missing: [] })
    }
  })

  test("offers an update check on every platform exactly once", () => {
    for (const platform of ["macos", "windows"] as const) {
      const items = DESKTOP_MENU.filter((menu) => desktopMenuVisible(menu, platform)).flatMap((menu) =>
        (menu.items ?? [])
          .filter((item) => desktopMenuVisible(item, platform))
          .filter((item) => item.type === "item" && item.action === "app.checkForUpdates"),
      )

      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({ enabled: "updater" })
    }
  })

  describe("item disabled state", () => {
    const updateCheck = DESKTOP_MENU.flatMap((menu) => menu.items ?? []).find(
      (item): item is DesktopMenuItem => item.type === "item" && item.action === "app.checkForUpdates",
    )!
    const never = () => false

    test("greys out the update check while the updater reports itself disabled", () => {
      expect(desktopMenuItemDisabled(updateCheck, { updaterStatus: "disabled", commandDisabled: never })).toBe(true)
    })

    test("greys out the update check when there is no updater at all", () => {
      expect(desktopMenuItemDisabled(updateCheck, { commandDisabled: never })).toBe(true)
    })

    for (const status of ["idle", "checking", "downloading", "ready", "up-to-date", "installing", "error"] as const) {
      test(`enables the update check while the updater is ${status}`, () => {
        expect(desktopMenuItemDisabled(updateCheck, { updaterStatus: status, commandDisabled: never })).toBe(false)
      })
    }

    test("defers to the command registry for command entries", () => {
      const entry = { type: "item", labelKey: "desktop.menu.exportLogs", command: "logs.export" } as const

      expect(desktopMenuItemDisabled(entry, { commandDisabled: (id) => id === "logs.export" })).toBe(true)
      expect(desktopMenuItemDisabled(entry, { commandDisabled: never })).toBe(false)
    })

    test("leaves link and role entries alone", () => {
      expect(
        desktopMenuItemDisabled(
          { type: "item", labelKey: "desktop.menu.reportBug", href: "https://example.test" },
          {
            commandDisabled: never,
          },
        ),
      ).toBe(false)
      expect(desktopMenuItemDisabled({ type: "item", role: "quit" }, { commandDisabled: never })).toBe(false)
    })
  })

  test("leaves the macOS help menu without a trailing separator", () => {
    const help = DESKTOP_MENU.find((menu) => menu.id === "help")!
    const visible = help.items!.filter((item) => desktopMenuVisible(item, "macos"))

    expect(visible.at(-1)?.type).toBe("item")
  })

  test("provides translated labels for role-backed entries", () => {
    const windowMenu = DESKTOP_MENU.find((menu) => menu.role === "windowMenu")
    const roleItems = DESKTOP_MENU.flatMap((menu) => menu.items ?? []).filter(
      (item) => item.type === "item" && item.role && item.labelKey,
    )

    expect(windowMenu?.labelKey).toBe("desktop.menu.window")
    expect(roleItems.length).toBeGreaterThan(0)
  })
})
