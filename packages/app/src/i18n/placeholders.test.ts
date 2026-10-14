import { describe, expect, test } from "bun:test"

import { dict as en } from "./en"
import { dict as es } from "./es"
import { dict as vi } from "./vi"

// A dropped or renamed `{{placeholder}}` renders as literal text — the version
// number silently missing from "You're on CoDev {{version}}." rather than an
// error anyone would notice. The desktop main process is where that hurts
// most: its dialogs and menu bar are assembled from these strings with no
// renderer, no fallback, and no test rendering them.
const placeholders = (value: string) =>
  [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
    .map((match) => match[1])
    .sort()
    .join(",")

describe("locale placeholders", () => {
  for (const [locale, dict] of [
    ["es", es],
    ["vi", vi],
  ] as const) {
    test(`${locale} interpolates the same values as en`, () => {
      const translated: Record<string, string> = dict
      const mismatched = Object.entries(en as Record<string, string>).flatMap(([key, value]) => {
        const other = translated[key]
        if (other === undefined) return []
        if (placeholders(value) === placeholders(other)) return []
        return [`${key}: en has [${placeholders(value)}], ${locale} has [${placeholders(other)}]`]
      })

      expect(mismatched).toEqual([])
    })
  }
})
