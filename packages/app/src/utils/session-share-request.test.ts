import { expect, test } from "bun:test"
import { consumeSessionShareRequest, requestSessionShare } from "./session-share-request"

// A session row cannot host the share popover itself, so "Share" on a row opens
// the session and parks the intent here for the timeline to pick up on mount.
// The handoff is one shared slot, so the rules that matter are: exactly one
// consumer wins, and a request meant for another session is never swallowed.

test("consumes nothing when no share was requested", () => {
  expect(consumeSessionShareRequest("ses_idle")).toBe(false)
})

test("hands the request to the session it names, once", () => {
  requestSessionShare("ses_one")

  expect(consumeSessionShareRequest("ses_one")).toBe(true)
  // The second consumer is the same timeline remounting — it must not reopen
  // the popover the first one already handled.
  expect(consumeSessionShareRequest("ses_one")).toBe(false)
})

test("leaves a pending request alone when another session asks", () => {
  requestSessionShare("ses_target")

  // Background tabs mount their own timelines; the wrong one asking first must
  // not consume the request the right one is still waiting to see.
  expect(consumeSessionShareRequest("ses_other")).toBe(false)
  expect(consumeSessionShareRequest("ses_target")).toBe(true)
})

test("keeps only the newest request when two are made back to back", () => {
  requestSessionShare("ses_first")
  requestSessionShare("ses_second")

  expect(consumeSessionShareRequest("ses_first")).toBe(false)
  expect(consumeSessionShareRequest("ses_second")).toBe(true)
})
