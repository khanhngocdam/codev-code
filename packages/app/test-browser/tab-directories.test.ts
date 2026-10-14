import { expect, test } from "bun:test"
import { backfillTabDirectories, tabKey, type Tab, type TabInfo } from "@/context/tabs"

const sessionTab = (server: string, sessionId: string, directory?: string): Tab =>
  ({ type: "session", server, sessionId, directory }) as unknown as Tab

const draftTab = (server: string, draftID: string, directory: string): Tab =>
  ({ type: "draft", server, draftID, directory }) as unknown as Tab

const info = (entries: [Tab, TabInfo][]) => Object.fromEntries(entries.map(([tab, value]) => [tabKey(tab), value]))

// Session tabs persisted before the field existed, and tabs added from a route
// before their session resolved, recover their folder from the info record the
// strip already writes for every tab it renders.
test("fills in the directory of session tabs that lack one", () => {
  const tabs = [sessionTab("sandbox:a", "a1"), sessionTab("sandbox:a", "a2")]
  const records = info([
    [tabs[0], { title: "One", directory: "/workspace" }],
    [tabs[1], { title: "Two", directory: "/mnt/shared" }],
  ])
  expect(backfillTabDirectories(tabs, records)).toEqual([
    { index: 0, directory: "/workspace" },
    { index: 1, directory: "/mnt/shared" },
  ])
})

test("leaves a tab that already knows its directory alone", () => {
  const tabs = [sessionTab("sandbox:a", "a1", "/workspace")]
  expect(backfillTabDirectories(tabs, info([[tabs[0], { directory: "/mnt/shared" }]]))).toEqual([])
})

// A draft's directory is required and set at creation, so there is nothing to
// recover and nothing to overwrite.
test("ignores draft tabs", () => {
  const tabs = [draftTab("sandbox:a", "d1", "/workspace")]
  expect(backfillTabDirectories(tabs, info([[tabs[0], { directory: "/mnt/shared" }]]))).toEqual([])
})

test("ignores info records that carry no directory", () => {
  const tabs = [sessionTab("sandbox:a", "a1")]
  expect(backfillTabDirectories(tabs, info([[tabs[0], { title: "Untitled" }]]))).toEqual([])
  expect(backfillTabDirectories(tabs, {})).toEqual([])
})

// Indexes address the live store, so they have to survive gaps.
test("reports the store index, not the position among the unresolved", () => {
  const tabs = [sessionTab("sandbox:a", "a1", "/workspace"), sessionTab("sandbox:a", "a2")]
  expect(backfillTabDirectories(tabs, info([[tabs[1], { directory: "/mnt/shared" }]]))).toEqual([
    { index: 1, directory: "/mnt/shared" },
  ])
})
