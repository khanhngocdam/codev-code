import { describe, expect, test } from "bun:test"

import { pickLocale } from "./locale"

describe("pickLocale", () => {
  // The shape the app actually persists (checked against a real
  // codev.global.dat): the language record, JSON-stringified.
  test("reads the locale out of the stored language record", () => {
    expect(pickLocale('{"locale":"vi","direction":"ltr"}', "en-US")).toBe("vi")
    expect(pickLocale('{ "locale" : "es" }', "en-US")).toBe("es")
  })

  test("accepts a bare locale and an already-parsed record", () => {
    expect(pickLocale("vi", "en-US")).toBe("vi")
    expect(pickLocale({ locale: "es" }, "en-US")).toBe("es")
  })

  test("falls back to the system locale when nothing was chosen", () => {
    expect(pickLocale(undefined, "vi-VN")).toBe("vi")
    expect(pickLocale(null, "es-ES")).toBe("es")
    expect(pickLocale(undefined, "fr-FR")).toBe("en")
  })

  test("ignores a locale the menu has no dictionary for", () => {
    expect(pickLocale('{"locale":"de"}', "vi-VN")).toBe("vi")
    expect(pickLocale("th", "fr-FR")).toBe("en")
  })
})
