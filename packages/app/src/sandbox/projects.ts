import { createEffect } from "solid-js"
import { getFilename } from "@opencode-ai/core/util/path"
import type { ServerConnection } from "@/context/server"

// The slice of a server ctx (context/global.tsx) these effects read. Structural
// on purpose: it keeps this testable without standing up a whole ctx, and a
// shape change upstream surfaces as a type error at the call site.
type SandboxServerCtx = {
  sdk: {
    client: {
      project: {
        update: (input: { projectID: string; directory: string; name: string }) => Promise<unknown>
      }
    }
  }
  projects: {
    list: () => { worktree: string }[]
    recentlyClosed: () => { worktree: string }[]
    open: (directory: string) => void
  }
  sync: {
    data: {
      path: { directory: string; worktree: string }
      project: { id: string; worktree: string; name?: string }[]
    }
  }
}

// True for a sandbox whose project folder the app made up rather than the user
// choosing it. Such a folder is never seeded as a project, never landed on when
// switching to Work, and never named in the UI — the sandbox's real folders are
// the ones the user mounts.
export function isPlaceholderSandbox(conn: ServerConnection.Any) {
  return conn.type === "sidecar" && conn.variant === "sandbox" && conn.placeholderProject === true
}

// The guest only ever sees its mount points, so until adoptFolderName's
// rename (below) lands, an unnamed sandbox project's label falls back to the
// guest path's basename — "workspace" for every primary folder. The app
// already knows which host folder each guest path came from; label with its
// name in the meantime. Display-only: the durable rename still goes through
// the server.
export function sandboxProjectHostName(
  conn: ServerConnection.Any,
  worktree: string,
  primaryDirectory: string | undefined,
) {
  if (conn.type !== "sidecar" || conn.variant !== "sandbox") return undefined
  // bwrap/vz guests mount the project folder at /workspace; WSL mounts it at
  // the translated host path, whose basename already matches the host folder.
  // The synced primary covers any backend; the /workspace literal covers the
  // moment before sync has loaded on a relaunch.
  const primary = worktree === "/workspace" || (!!primaryDirectory && worktree === primaryDirectory)
  if (primary) return getFilename(conn.projectDir ?? "") || undefined
  const mount = conn.mounts?.find((entry) => entry.guestPath === worktree)
  return mount ? getFilename(mount.path) || undefined : undefined
}

// A sandbox exposes the project folder it was created with — mounted at a
// fixed guest path: /workspace on macOS and Linux, the translated Windows
// path on WSL — plus any extra folders mounted later, each at its own guest
// path. The guest server reports the primary as its own directory, but the
// app's per-server project list starts empty and nothing ever fills it, so
// every "New session" entry point finds no project for the sandbox and falls
// back to another server: the sandbox looks selected while the session runs
// on the local one.
//
// Seed one project per mounted folder from the server itself rather than
// making the user find the paths in a directory picker that opens on the
// guest home (/home/codev) instead.
export function seedSandboxProjects(
  connections: () => ServerConnection.Any[],
  ensure: (conn: ServerConnection.Any) => SandboxServerCtx,
) {
  // A project is named once per app run. The rename lands back as a
  // project.updated event, but the effect can re-run before it arrives.
  const named = new Set<string>()
  // Folders this run has already opened. The `closed` check below cannot carry
  // that on its own: the ctx's recentlyClosed is filtered down to directories
  // the guest server reports as projects, and a folder that has never held a
  // session has no such record — so closing one reads as "never opened" on the
  // very next run of this effect, and it would be opened straight back up.
  // Seeding a folder at most once is what lets the user close it.
  const seeded = new Set<string>()

  createEffect(() => {
    for (const conn of connections()) {
      if (conn.type !== "sidecar" || conn.variant !== "sandbox") continue
      const ctx = ensure(conn)
      const primary = ctx.sync.data.path.directory || ctx.sync.data.path.worktree
      if (!primary) continue
      const mounted = [
        // A placeholder primary is a folder the app made up so the guest had
        // somewhere to boot. Seeding it would put a project in the sidebar
        // that means nothing to the user and cannot be unmounted; this
        // sandbox's folders are its mounts and nothing else.
        ...(conn.placeholderProject ? [] : [{ directory: primary, hostPath: conn.projectDir }]),
        ...(conn.mounts ?? []).map((mount) => ({ directory: mount.guestPath, hostPath: mount.path })),
      ]
      // Unmounting a folder forgets that it was seeded, so mounting it again
      // seeds it again rather than leaving the user with no project for it.
      const live = new Set(mounted.map((entry) => `${conn.name}\n${entry.directory}`))
      for (const key of seeded) {
        if (key.startsWith(`${conn.name}\n`) && !live.has(key)) seeded.delete(key)
      }
      for (const entry of mounted) {
        const key = `${conn.name}\n${entry.directory}`
        const open = ctx.projects.list().some((project) => project.worktree === entry.directory)
        // Reopening a project the user closed on purpose would make it
        // impossible to remove. A mount removed from the sandbox keeps its
        // project open until the user closes it — sessions may reference it.
        const closed = ctx.projects.recentlyClosed().some((project) => project.worktree === entry.directory)
        if (!open && !closed && !seeded.has(key)) {
          seeded.add(key)
          ctx.projects.open(entry.directory)
        }
        void adoptFolderName(ctx, entry.hostPath, entry.directory, named, key)
      }
    }
  })
}

// Inside the guest the mount point is all there is, so the project would read
// "workspace" in the sidebar, tabs and palette — the same label for every
// sandbox on the machine. Name it after the host folder the sandbox actually
// works on. Written through the server so the name persists in the guest and
// reaches every surface, exactly as renaming the project by hand would.
async function adoptFolderName(
  ctx: SandboxServerCtx,
  projectDir: string | undefined,
  directory: string,
  named: Set<string>,
  key: string,
) {
  if (!projectDir || named.has(key)) return
  const project = ctx.sync.data.project.find((item) => item.worktree === directory)
  // No name only ever means "never named": the guest leaves it unset, and a
  // name the user chose must survive the next launch.
  if (!project || project.name) return
  const name = getFilename(projectDir)
  if (!name) return
  named.add(key)
  await ctx.sdk.client.project.update({ projectID: project.id, directory, name }).catch(() => {
    // Best effort: a failed rename costs a label, not the sandbox.
    named.delete(key)
  })
}
