import { expect, test } from "bun:test"
import { sessionEpilogue } from "../../src/util/presentation"

test("formats session continuation summary", () => {
  const epilogue = sessionEpilogue({ sessionID: "ses_123" })
  expect(epilogue).toContain("Continue")
  expect(epilogue).toContain("codev -s ses_123")
})
