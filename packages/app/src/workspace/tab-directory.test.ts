import { describe, expect, test } from "bun:test"
import type { ServerConnection } from "@/context/server"
import type { Tab } from "@/context/tabs"
import { tabsInDirectory } from "./tab-directory"

const server = "sandbox:default-sandbox" as ServerConnection.Key

describe("tabs of a mounted folder", () => {
  const other = "sandbox:other" as ServerConnection.Key
  const tabs: Tab[] = [
    { type: "session", server, sessionId: "a", directory: "/mnt/api" },
    { type: "draft", draftID: "d1", server, directory: "/mnt/api" },
    { type: "session", server, sessionId: "b", directory: "/mnt/web" },
    // Never learned where it belongs: it resolves later, and taking it now
    // would close a tab the user is still working in.
    { type: "session", server, sessionId: "c" },
    { type: "session", server: other, sessionId: "d", directory: "/mnt/api" },
  ]

  test("matches sessions and drafts of that folder, on that server only", () => {
    expect(tabsInDirectory(tabs, server, "/mnt/api")).toEqual([tabs[0]!, tabs[1]!])
    expect(tabsInDirectory(tabs, server, "/mnt/web")).toEqual([tabs[2]!])
    expect(tabsInDirectory(tabs, other, "/mnt/api")).toEqual([tabs[4]!])
  })

  test("ignores a folder the sandbox never had", () => {
    expect(tabsInDirectory(tabs, server, "/mnt/gone")).toEqual([])
  })

  test("compares folders the way the rest of the app does", () => {
    // A guest path reaches this from a project row on one side and a resolved
    // mount on the other, so a trailing separator must not decide the match.
    expect(tabsInDirectory(tabs, server, "/mnt/api/")).toEqual([tabs[0]!, tabs[1]!])
  })

  test("does not take a nested folder's tabs", () => {
    // /mnt/api-v2 starts with /mnt/api as a string, and is a different mount.
    expect(
      tabsInDirectory([{ type: "session", server, sessionId: "e", directory: "/mnt/api-v2" }], server, "/mnt/api"),
    ).toEqual([])
  })
})
