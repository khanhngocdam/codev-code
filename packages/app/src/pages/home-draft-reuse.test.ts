import { describe, expect, test } from "bun:test"
import { findOpenDraft } from "./home-draft-reuse"

const server = "http://127.0.0.1:4096"
const other = "http://127.0.0.1:4097"
const directory = "C:/project"

const draft = (overrides: { draftID?: string; server?: string; directory?: string } = {}) => ({
  type: "draft",
  draftID: "draft-1",
  server,
  directory,
  ...overrides,
})
// Session tabs carry no directory at all, which is why the helper treats it as
// optional rather than requiring it of every tab.
const session = (sessionId = "ses_1") => ({ type: "session", server, sessionId })

describe("findOpenDraft", () => {
  test("finds the draft already open for this project", () => {
    const open = draft()
    expect(findOpenDraft([session(), open], { server, directory })).toBe(open)
  })

  test("ignores session tabs", () => {
    expect(findOpenDraft([session("a"), session("b")], { server, directory })).toBeUndefined()
  })

  test("will not reuse a draft pointing at another project", () => {
    // Jumping to a draft for the wrong directory is worse than opening a new
    // one, so this has to miss.
    expect(findOpenDraft([draft({ directory: "C:/elsewhere" })], { server, directory })).toBeUndefined()
  })

  test("will not reuse a draft belonging to another server", () => {
    expect(findOpenDraft([draft({ server: other })], { server, directory })).toBeUndefined()
  })

  test("takes the first match when several drafts exist for one project", () => {
    const first = draft({ draftID: "draft-1" })
    const second = draft({ draftID: "draft-2" })
    expect(findOpenDraft([first, second], { server, directory })).toBe(first)
  })

  test("is undefined with no tabs at all", () => {
    expect(findOpenDraft([], { server, directory })).toBeUndefined()
  })
})
