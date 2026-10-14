import { expect, test } from "bun:test"
import type { ServerConnection } from "@/context/server"
import { forgetSandboxFolder } from "./forget-folder"

const server = "sandbox:default-sandbox" as unknown as ServerConnection.Key

function recorder() {
  const removedProjects: string[] = []
  const removedTabs: { server: ServerConnection.Key; directory: string }[] = []
  return {
    removedProjects,
    removedTabs,
    projects: { remove: (directory: string) => void removedProjects.push(directory) },
    tabs: {
      removeDirectory: (input: { server: ServerConnection.Key; directory: string }) => void removedTabs.push(input),
    },
  }
}

test("a folder leaving a sandbox takes its project row and its tabs with it", () => {
  const seen = recorder()
  forgetSandboxFolder({ server, directory: "/mnt/api", projects: seen.projects, tabs: seen.tabs })
  expect(seen.removedProjects).toEqual(["/mnt/api"])
  // Without this the session tabs survive: their sessions are still in the
  // guest, so they reopen against a folder the sandbox no longer has, showing
  // in every remaining folder and in no folder's Recents.
  expect(seen.removedTabs).toEqual([{ server, directory: "/mnt/api" }])
})
