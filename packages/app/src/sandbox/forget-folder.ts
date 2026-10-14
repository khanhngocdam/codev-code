import type { ServerConnection } from "@/context/server"

// What has to happen when a folder leaves a sandbox, wherever the user did it
// from — the project row's Unmount, or removing it in the Mount project dialog.
//
// The row is only half of it. Sessions that ran in the folder stay in the
// guest's database, but the folder is no longer part of the sandbox, so a tab
// left open on one is a conversation that cannot be continued in a folder that
// no longer exists. Worse, it is a tab whose directory the sandbox no longer
// lists, and workspace/side.ts shows those in *every* folder — so it follows
// the user into whatever they mount next while appearing in no folder's
// Recents, which is exactly how it looks like a session that came back from
// nowhere.
//
// Structural parameters rather than the contexts themselves, so the rule is
// testable without standing up a ctx (same reason src/sandbox/projects.ts
// takes its ctx slice structurally).
export function forgetSandboxFolder(input: {
  server: ServerConnection.Key
  directory: string
  projects: { remove: (directory: string) => void }
  tabs: { removeDirectory: (input: { server: ServerConnection.Key; directory: string }) => void }
}) {
  // remove(), not close(): the row is going because its folder left the
  // sandbox, which is the "internal, non-user removal" the project store
  // documents. close() would record it as closed, and the seeding effect
  // honours that — mounting the folder again would leave the user with no
  // project for it.
  input.projects.remove(input.directory)
  input.tabs.removeDirectory({ server: input.server, directory: input.directory })
}
