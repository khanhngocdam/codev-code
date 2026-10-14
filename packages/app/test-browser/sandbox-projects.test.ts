import { expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { createServerProjects, ServerConnection } from "@/context/server"
import { pathKey } from "@/utils/path-key"
import { ServerScope } from "@/utils/server-scope"
import { seedSandboxProjects } from "@/sandbox/projects"

function sandboxConnection(name: string, projectDir?: string): ServerConnection.Any {
  return {
    displayName: name,
    type: "sidecar",
    variant: "sandbox",
    name,
    ...(projectDir ? { projectDir } : {}),
    http: { url: "http://127.0.0.1:1234" },
  }
}

const localConnection: ServerConnection.Any = {
  displayName: "Local Server",
  type: "sidecar",
  variant: "base",
  http: { url: "http://127.0.0.1:4321" },
}

function serverCtx(input: {
  directory?: string
  worktree?: string
  open?: string[]
  closed?: string[]
  project?: { id: string; worktree: string; name?: string }[]
  updateFails?: boolean
}) {
  const opened: string[] = []
  const renamed: { projectID: string; directory: string; name: string }[] = []
  return {
    opened,
    renamed,
    ctx: {
      sdk: {
        client: {
          project: {
            update: async (update: { projectID: string; directory: string; name: string }) => {
              if (input.updateFails) throw new Error("nope")
              renamed.push(update)
            },
          },
        },
      },
      projects: {
        list: () => (input.open ?? []).map((worktree) => ({ worktree })),
        recentlyClosed: () => (input.closed ?? []).map((worktree) => ({ worktree })),
        open: (directory: string) => opened.push(directory),
      },
      sync: {
        data: {
          path: { directory: input.directory ?? "", worktree: input.worktree ?? "" },
          project: input.project ?? [],
        },
      },
    },
  }
}

// Effects flush when the root's update cycle completes, so every assertion
// belongs outside createRoot rather than inside its callback.
function seed(connections: () => ServerConnection.Any[], ctx: ReturnType<typeof serverCtx>) {
  return createRoot((dispose) => {
    seedSandboxProjects(connections, () => ctx.ctx)
    return dispose
  })
}

test("seeds a sandbox with the directory the guest server reports", () => {
  const sandbox = serverCtx({ directory: "/workspace" })
  const dispose = seed(() => [sandboxConnection("work")], sandbox)
  expect(sandbox.opened).toEqual(["/workspace"])
  dispose()
})

test("falls back to the worktree when the server reports no directory", () => {
  const sandbox = serverCtx({ worktree: "/mnt/c/Users/dev/project" })
  const dispose = seed(() => [sandboxConnection("work")], sandbox)
  expect(sandbox.opened).toEqual(["/mnt/c/Users/dev/project"])
  dispose()
})

test("leaves non-sandbox servers alone", () => {
  const local = serverCtx({ directory: "/home/dev/project" })
  const dispose = seed(() => [localConnection], local)
  expect(local.opened).toEqual([])
  dispose()
})

test("does not seed a sandbox that already has a project", () => {
  const sandbox = serverCtx({ directory: "/workspace", open: ["/workspace"] })
  const dispose = seed(() => [sandboxConnection("work")], sandbox)
  expect(sandbox.opened).toEqual([])
  dispose()
})

// Without this the only project in a sandbox could never be removed: closing it
// empties the list, which is exactly the condition the seed fires on.
test("respects a project the user closed", () => {
  const sandbox = serverCtx({ directory: "/workspace", closed: ["/workspace"] })
  const dispose = seed(() => [sandboxConnection("work")], sandbox)
  expect(sandbox.opened).toEqual([])
  dispose()
})

// Inside the guest the project is the mount point, so every sandbox would read
// "workspace" without this.
test("names the project after the host folder the sandbox works on", async () => {
  const sandbox = serverCtx({
    directory: "/workspace",
    project: [{ id: "p1", worktree: "/workspace" }],
  })
  const dispose = seed(() => [sandboxConnection("work", "/home/dev/repos/codev-hub")], sandbox)
  await Promise.resolve()
  expect(sandbox.renamed).toEqual([{ projectID: "p1", directory: "/workspace", name: "codev-hub" }])
  dispose()
})

test("takes the last segment of a Windows host path", async () => {
  const sandbox = serverCtx({
    directory: "/mnt/c/Users/dev/project",
    project: [{ id: "p1", worktree: "/mnt/c/Users/dev/project" }],
  })
  const dispose = seed(() => [sandboxConnection("work", "C:\\Users\\dev\\project")], sandbox)
  await Promise.resolve()
  expect(sandbox.renamed.map((update) => update.name)).toEqual(["project"])
  dispose()
})

test("never renames over a name the user chose", async () => {
  const sandbox = serverCtx({
    directory: "/workspace",
    project: [{ id: "p1", worktree: "/workspace", name: "My project" }],
  })
  const dispose = seed(() => [sandboxConnection("work", "/home/dev/repos/codev-hub")], sandbox)
  await Promise.resolve()
  expect(sandbox.renamed).toEqual([])
  dispose()
})

test("does not rename when the server has no project for the directory yet", async () => {
  const sandbox = serverCtx({ directory: "/workspace", project: [] })
  const dispose = seed(() => [sandboxConnection("work", "/home/dev/repos/codev-hub")], sandbox)
  await Promise.resolve()
  expect(sandbox.renamed).toEqual([])
  dispose()
})

test("renames once even when the effect re-runs", async () => {
  const sandbox = serverCtx({
    directory: "/workspace",
    project: [{ id: "p1", worktree: "/workspace" }],
  })
  const [connections, setConnections] = createSignal<ServerConnection.Any[]>([
    sandboxConnection("work", "/home/dev/repos/codev-hub"),
  ])
  const dispose = seed(connections, sandbox)
  await Promise.resolve()
  setConnections([sandboxConnection("work", "/home/dev/repos/codev-hub")])
  await Promise.resolve()
  expect(sandbox.renamed.length).toBe(1)
  dispose()
})

test("retries the rename after a failed attempt", async () => {
  const input = {
    directory: "/workspace",
    project: [{ id: "p1", worktree: "/workspace" }],
    updateFails: true,
  }
  const sandbox = serverCtx(input)
  const [connections, setConnections] = createSignal<ServerConnection.Any[]>([
    sandboxConnection("work", "/home/dev/repos/codev-hub"),
  ])
  const dispose = seed(connections, sandbox)
  await Promise.resolve()
  expect(sandbox.renamed).toEqual([])
  input.updateFails = false
  setConnections([sandboxConnection("work", "/home/dev/repos/codev-hub")])
  await Promise.resolve()
  expect(sandbox.renamed.map((update) => update.name)).toEqual(["codev-hub"])
  dispose()
})

test("seeds a sandbox that becomes ready later", () => {
  const sandbox = serverCtx({ directory: "/workspace" })
  const [connections, setConnections] = createSignal<ServerConnection.Any[]>([localConnection])
  const dispose = seed(connections, sandbox)
  expect(sandbox.opened).toEqual([])
  setConnections([localConnection, sandboxConnection("work")])
  expect(sandbox.opened).toEqual(["/workspace"])
  dispose()
})

// The fakes above hand seedSandboxProjects a friendly ctx. These two drive the
// real project store and the real recentlyClosed shape instead, because that is
// where closing a mounted folder actually broke: the row came back on its own,
// and once the unmount that followed it landed, the menu had fallen back to
// Close. Two independent causes, so two tests.
function realStore(serverProjects: string[]) {
  const [store, setStore] = createStore({ projects: {}, lastProject: {}, recentlyClosed: {} })
  const projects = createServerProjects({ scope: () => ServerScope.local, store, setStore })
  // context/global.tsx enriches recentlyClosed by filtering it down to the
  // directories the guest server reports as projects. A mounted folder that has
  // never held a session has no such record.
  const known = new Set(serverProjects.map((worktree) => pathKey(worktree)))
  const ctx = {
    sdk: { client: { project: { update: async () => {} } } },
    projects: {
      ...projects,
      recentlyClosed: () =>
        projects
          .recentlyClosed()
          .filter((worktree) => known.has(pathKey(worktree)))
          .map((worktree) => ({ worktree })),
    },
    sync: {
      data: {
        path: { directory: "/workspace", worktree: "/workspace" },
        project: serverProjects.map((worktree, index) => ({ id: `p${index}`, worktree })),
      },
    },
  }
  const conn = {
    displayName: "work",
    type: "sidecar",
    variant: "sandbox",
    name: "work",
    projectDir: "/home/dev/proj",
    mounts: [{ path: "/home/dev/shared", guestPath: "/mnt/shared" }],
    http: { url: "http://127.0.0.1:1234" },
  } as ServerConnection.Any
  const dispose = createRoot((d) => {
    seedSandboxProjects(
      () => [conn],
      () => ctx as never,
    )
    return d
  })
  return { projects, dispose, open: () => projects.list().map((project) => project.worktree) }
}

// close() writes the open list and the recently-closed list separately, and
// Solid flushes effects between them: without a batch this effect saw a project
// that was in neither list and seeded it again.
test("closing a mounted folder sticks when the guest knows the project", () => {
  const harness = realStore(["/workspace", "/mnt/shared"])
  expect(harness.open()).toContain("/mnt/shared")
  harness.projects.close("/mnt/shared")
  expect(harness.open()).not.toContain("/mnt/shared")
  harness.dispose()
})

// The harder half: no server-side project record means the folder never appears
// in recentlyClosed at all, so `closed` can never carry the user's decision.
test("closing a mounted folder sticks when the guest has no project for it", () => {
  const harness = realStore(["/workspace"])
  expect(harness.open()).toContain("/mnt/shared")
  harness.projects.close("/mnt/shared")
  expect(harness.open()).not.toContain("/mnt/shared")
  harness.dispose()
})
