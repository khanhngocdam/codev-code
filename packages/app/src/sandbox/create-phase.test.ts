import { expect, test } from "bun:test"
import { sandboxCreatePhase } from "./create-phase"
import type { SandboxJob } from "./types"

const job = (over: Partial<SandboxJob>): SandboxJob => ({
  kind: "create",
  id: "sandbox:work",
  startedAt: 0,
  status: "running",
  ...over,
})

test("is idle before the create starts", () => {
  expect(sandboxCreatePhase({ adding: false })).toBe("idle")
  // A job belonging to some other sandbox must not make this dialog busy.
  expect(sandboxCreatePhase({ adding: false, job: job({}) })).toBe("idle")
})

test("waits while the job is queued behind another sandbox", () => {
  expect(sandboxCreatePhase({ adding: true, job: job({ status: "queued" }) })).toBe("queued")
})

test("downloads only while bytes are still arriving", () => {
  expect(sandboxCreatePhase({ adding: true, job: job({ progress: { bytes: 5, totalBytes: 100 } }) })).toBe(
    "downloading",
  )
})

// The bug this exists for: progress stops updating at 100% and stays there for
// the whole unpack, so the dialog used to claim it was still downloading.
test("switches to creating once the download completes", () => {
  expect(sandboxCreatePhase({ adding: true, job: job({ progress: { bytes: 100, totalBytes: 100 } }) })).toBe("creating")
})

// A cached image reports nothing at all, and a custom image reports its full
// size in one go — neither is a download.
test("is creating when no bytes are ever fetched", () => {
  expect(sandboxCreatePhase({ adding: true, job: job({}) })).toBe("creating")
  expect(sandboxCreatePhase({ adding: true })).toBe("creating")
})
