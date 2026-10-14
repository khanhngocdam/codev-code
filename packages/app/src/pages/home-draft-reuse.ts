// Draft tabs persist until they are promoted into a session or closed, so
// "New session" used to stack an identical empty draft beside the one already
// open. Find that one instead of making another.
//
// Matched on server *and* directory: a draft belongs to a project, and jumping
// to one pointing somewhere else would be a worse answer than opening a new
// draft. Typed structurally — `directory` is optional because session tabs
// carry none — so this needs nothing from the tabs context, at build time or
// run time.
export function findOpenDraft<T extends { type: string; server: string; directory?: string }>(
  tabs: readonly T[],
  target: { server: string; directory: string },
) {
  return tabs.find((tab) => tab.type === "draft" && tab.server === target.server && tab.directory === target.directory)
}
