import { open, rename, unlink } from "node:fs/promises"

// Serialized, latest-wins, asynchronous atomic file writer for the settings
// stores. Exists because a synchronous fsync on the Electron main thread can
// park the whole app in uninterruptible disk sleep when the kernel's journal
// stalls — observed live: an NVMe write the drive never completed wedged the
// ext4 journal, fast-commit lost the wakeup, and the event loop never ran
// again. The same temp-write → fsync → rename dance done through fs.promises
// runs on the libuv threadpool, so a wedged disk stalls one pool thread while
// the app stays interactive and the flush lands whenever the disk recovers.
type WriterFs = {
  open: typeof open
  rename: typeof rename
  unlink: typeof unlink
}

export type AsyncAtomicWriter = ReturnType<typeof createAsyncAtomicWriter>

export function createAsyncAtomicWriter(
  path: string,
  options?: { onError?: (error: unknown) => void; fsImpl?: WriterFs },
) {
  const fsImpl = options?.fsImpl ?? { open, rename, unlink }
  let pending: string | undefined
  let flushing: Promise<void> | undefined
  let dropped = false
  let sequence = 0

  const flushLoop = async () => {
    while (pending !== undefined) {
      const data = pending
      pending = undefined
      // Unique temp names: a slow flush must never clobber a newer one's
      // temp file mid-write.
      const temp = `${path}.${process.pid}.${sequence++}.tmp`
      try {
        const handle = await fsImpl.open(temp, "w")
        try {
          await handle.writeFile(data)
          await handle.sync()
        } finally {
          await handle.close()
        }
        // A discard while this payload was in flight means the store file is
        // being deleted; renaming now would resurrect it.
        if (dropped) {
          await fsImpl.unlink(temp).catch(() => undefined)
          continue
        }
        await fsImpl.rename(temp, path)
      } catch (error) {
        options?.onError?.(error)
        await fsImpl.unlink(temp).catch(() => undefined)
      }
    }
    flushing = undefined
  }

  return {
    // Never blocks: queues the payload and returns. Writes queued while a
    // flush is in flight coalesce to the newest payload.
    write(data: string) {
      pending = data
      dropped = false
      flushing ??= flushLoop()
    },
    // Drops queued and in-flight payloads without writing them, so deleting
    // the store file cannot race a late flush that brings it back.
    discard() {
      pending = undefined
      dropped = true
    },
    // Resolves true when everything queued so far is on disk (or failed and
    // was reported), false when the timeout elapsed first — shutdown must
    // not hang on a wedged disk.
    async flush(timeoutMs?: number) {
      const current = flushing
      if (!current) return true
      if (timeoutMs === undefined) {
        await current
        return true
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      const outcome = await Promise.race([
        current.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs)
        }),
      ])
      clearTimeout(timer)
      return outcome
    },
  }
}
