import { existsSync, readdirSync, renameSync } from "node:fs"
import { join } from "node:path"

const LEGACY_PREFIX = "opencode."
const PREFIX = "codev."

// Pre-rebrand store files were named after the upstream product (`opencode.settings`,
// `opencode.global.dat`, `opencode.workspace.<dir>.<sum>.dat`, …). Names without that
// prefix — Tauri's `default.dat`, the `window-state-*.json` files — are left alone.
export function rebrandStoreName(name: string) {
  if (!name.startsWith(LEGACY_PREFIX)) return name
  return PREFIX + name.slice(LEGACY_PREFIX.length)
}

// Rename every pre-rebrand store file in place, once, so an upgrading install keeps
// its settings, recent servers and per-project UI state instead of starting empty.
// MUST run before the first getStore() and before the onboarding scan: a store opened
// under the new name would write a fresh file, and the rename would then find the
// target occupied and leave the user's real state stranded under the old name.
export function renameLegacyStoreFiles(userDataPath: string) {
  const entries = existsSync(userDataPath) ? readdirSync(userDataPath, { withFileTypes: true }) : []
  return entries.flatMap((entry) => {
    if (!entry.isFile()) return []
    if (!entry.name.startsWith(LEGACY_PREFIX)) return []

    const renamed = rebrandStoreName(entry.name)
    // Both names present means a rebranded run already wrote state; that file is the
    // live one, so the leftover stays untouched rather than overwriting it.
    if (existsSync(join(userDataPath, renamed))) return []

    try {
      renameSync(join(userDataPath, entry.name), join(userDataPath, renamed))
    } catch {
      // A locked or vanished file must not stop the app from launching. The store
      // opens empty for this run and the next launch retries the rename.
      return []
    }
    return [renamed]
  })
}
