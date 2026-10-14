import { createRoot, getOwner, onCleanup } from "solid-js"

export function createRefCountMap<T>(
  create: (key: string) => T,
  remove?: (key: string) => void,
  identity: (key: string) => string = (key) => key,
) {
  const owner = getOwner()
  const items = new Map<string, { value: T; dispose: () => void }>()
  const refCounts = new Map<string, number>()

  return (key: string) => {
    const id = identity(key)
    // Callers without a reactive owner (event handlers, async continuations)
    // borrow the item without pinning it: they have no scope whose disposal
    // could release the pin, so counting them would leak the item forever and
    // make Solid warn that the cleanup can never run.
    if (getOwner()) {
      refCounts.set(id, (refCounts.get(id) ?? 0) + 1)
      onCleanup(() => {
        const next = (refCounts.get(id) ?? 0) - 1
        refCounts.set(id, next)
        if (next > 0) return
        refCounts.delete(id)
        const item = items.get(id)
        items.delete(id)
        remove?.(id)
        item?.dispose()
      })
    }

    const cached = items.get(id)
    if (cached) return cached.value
    // The item is shared by every caller, so its internal cleanups must not
    // land in the first caller's scope (they would run on that caller's
    // disposal while other holders still use the item). Each item gets its own
    // root under the scope that created the map, disposed when the last
    // pinning caller releases it.
    const item = createRoot((dispose) => ({ value: create(key), dispose }), owner ?? undefined)
    items.set(id, item)
    return item.value
  }
}
