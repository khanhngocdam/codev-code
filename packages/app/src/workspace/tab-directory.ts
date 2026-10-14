import type { ServerConnection } from "@/context/server"
import type { Tab } from "@/context/tabs"
import { pathKey } from "@/utils/path-key"

// The tabs belonging to one mounted folder of one sandbox. Its own module,
// importing nothing but types and pathKey, so it can be unit-tested: both
// context/tabs.tsx and workspace/side.ts reach the router at import time.
//
// A tab that has not learned its directory is deliberately not matched. It
// belongs to whichever folder it resolves to later, and guessing would take a
// tab the user is still working in — the opposite of the mistake this exists to
// fix.
export function tabsInDirectory(tabs: Tab[], server: ServerConnection.Key, directory: string) {
  const key = pathKey(directory)
  return tabs.filter((tab) => tab.server === server && !!tab.directory && pathKey(tab.directory) === key)
}
