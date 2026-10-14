import electron from "electron"
import { rmSync } from "node:fs"
import { join } from "node:path"

import { SETTINGS_STORE } from "./store-keys"
import { deleteStoreFileIfEmpty } from "./store-cleanup"
import { createFileStore, type FileStore } from "./store-file"

const cache = new Map<string, FileStore>()

// We cannot instantiate a store at module load time because module import
// hoisting causes this to run before app.setPath("userData", ...) in index.ts
// has executed, which would result in files being written to the default
// directory (e.g. bad: %APPDATA%\@opencode-ai\desktop\codev.settings vs
// good: %APPDATA%\ai.codev.desktop.dev\codev.settings).
//
// Stores write asynchronously (see store-file.ts): a synchronous fsync on the
// main thread froze the whole app when a kernel journal stall never woke it,
// and renderers persist through store-set at exactly the busy moments (e.g.
// a sandbox restart).
export function getStore(name = SETTINGS_STORE) {
  const cached = cache.get(name)
  if (cached) return cached
  const next = createFileStore(join(electron.app.getPath("userData"), name), {
    // Lazy: logging drags in electron named exports, which this module's
    // test-importers cannot load outside the electron runtime.
    onError: async (error) => {
      const { write } = await import("./logging")
      write("main", "store write failed", { name, error }, "error")
    },
  })
  cache.set(name, next)
  return next
}

// Awaited from stopSidecars so relaunch/exit paths keep pending settings;
// bounded so a wedged disk delays shutdown by at most the timeout instead of
// hanging it. Quit via window close stays fire-and-forget, matching the
// sidecar teardown it rides with.
export async function flushStoreWrites(timeoutMs: number) {
  await Promise.all([...cache.values()].map((store) => store.writer.flush(timeoutMs)))
}

export async function removeStoreFileIfEmpty(name: string) {
  // The on-disk file may trail the in-memory state; settle it first so the
  // emptiness check reads the truth.
  await cache.get(name)?.writer.flush()
  if (!(await deleteStoreFileIfEmpty(electron.app.getPath("userData"), name))) return
  cache.get(name)?.writer.discard()
  cache.delete(name)
}

export function removeStoreFile(name: string) {
  // Discard first: a pending or in-flight flush finishing after the rm would
  // resurrect the file.
  cache.get(name)?.writer.discard()
  cache.delete(name)
  rmSync(join(electron.app.getPath("userData"), name), { force: true })
}
