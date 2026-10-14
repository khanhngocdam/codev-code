import { readFileSync } from "node:fs"
import { createAsyncAtomicWriter } from "./store-writer"

// In-memory JSON store flushed through the async atomic writer, replacing
// electron-store. conf v15 rereads the file on every access and fsyncs on
// every set from the main thread: the sync fsync parked the app in
// uninterruptible disk sleep when a kernel journal stall lost its wakeup,
// and the reread makes queued asynchronous writes unsound — a set on one key
// would load a stale file and drop a still-queued update to another. Keeping
// the state in memory gives read-your-writes for free and makes the disk a
// write-behind copy. The on-disk format is byte-compatible with what
// electron-store wrote for these options (flat keys, tab-indented JSON, no
// extension): existing files load as-is.
export type FileStore = ReturnType<typeof createFileStore>

export function createFileStore(path: string, options?: { onError?: (error: unknown) => void }) {
  const writer = createAsyncAtomicWriter(path, { onError: options?.onError })
  const state = loadState(path, options?.onError)
  const persist = () => writer.write(JSON.stringify(state, undefined, "\t"))
  return {
    path,
    writer,
    get(key: string): unknown {
      return state[key]
    },
    has(key: string) {
      return key in state
    },
    set(key: string, value: unknown) {
      // Matches electron-store: undefined is a bug at the call site, not a
      // delete.
      if (value === undefined) throw new TypeError(`Use delete() to clear "${key}"`)
      state[key] = value
      persist()
    },
    delete(key: string) {
      delete state[key]
      persist()
    },
    clear() {
      for (const key of Object.keys(state)) delete state[key]
      persist()
    },
    get store(): Record<string, unknown> {
      return { ...state }
    },
  }
}

function loadState(path: string, onError?: (error: unknown) => void): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"))
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      // Null prototype so stored keys like "constructor" stay plain data.
      return Object.assign(Object.create(null) as Record<string, unknown>, parsed)
    }
    return Object.create(null) as Record<string, unknown>
  } catch (error) {
    // A missing file is the normal first run. A corrupt one is reported and
    // starts empty — it regenerates on the next write, instead of throwing
    // from every accessor the way conf without clearInvalidConfig does.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") onError?.(error)
    return Object.create(null) as Record<string, unknown>
  }
}
