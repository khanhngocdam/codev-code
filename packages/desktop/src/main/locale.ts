// Fork: the locale the main process renders in — the menu bar and the updater
// dialogs, which are built here rather than in the renderer. Picked from the
// record the app persists into the global store. Kept apart from i18n.ts so it
// stays importable — and testable — outside the Electron runtime.

export const LOCALES = ["en", "es", "vi"] as const

export type Locale = (typeof LOCALES)[number]

// `stored` is whatever the store holds under `language`: the app writes the
// language record JSON-stringified, so matching the locale out of the text
// avoids a parse that would have to be guarded (renderer/index.tsx reads the
// same record the same way). A bare locale string and an already-parsed record
// both still resolve. `system` is the fallback when nothing was ever chosen —
// the main-process equivalent of the renderer detecting navigator.languages.
export function pickLocale(stored: unknown, system: string): Locale {
  const value =
    typeof stored === "string"
      ? (stored.match(/"locale"\s*:\s*"([^"]+)"/)?.[1] ?? stored)
      : (stored as { locale?: unknown } | null | undefined)?.locale
  const selected = LOCALES.find((locale) => locale === value)
  if (selected) return selected
  return LOCALES.find((locale) => system.toLowerCase().startsWith(locale)) ?? "en"
}
