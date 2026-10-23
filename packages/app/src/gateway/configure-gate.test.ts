import { expect, test } from "bun:test"
import { shouldOpenConfigureGate } from "./configure-gate"

const base = { enabled: true, isLocal: true, syncReady: true, connected: false, dialogOpen: false }

test("opens when unconfigured on the local server with no dialog up", () => {
  expect(shouldOpenConfigureGate(base)).toBe(true)
})

test("stays closed without the platform capability (web)", () => {
  expect(shouldOpenConfigureGate({ ...base, enabled: false })).toBe(false)
})

test("stays closed on non-local servers", () => {
  expect(shouldOpenConfigureGate({ ...base, isLocal: false })).toBe(false)
})

test("waits for provider data before judging", () => {
  expect(shouldOpenConfigureGate({ ...base, syncReady: false })).toBe(false)
})

test("stays closed once a provider is connected", () => {
  expect(shouldOpenConfigureGate({ ...base, connected: true })).toBe(false)
})

test("does not fight an open dialog", () => {
  expect(shouldOpenConfigureGate({ ...base, dialogOpen: true })).toBe(false)
})

test("an expired SSO session re-traps a connected install until sign-in", () => {
  expect(shouldOpenConfigureGate({ ...base, connected: true, sessionExpired: true })).toBe(true)
  expect(shouldOpenConfigureGate({ ...base, connected: true, sessionExpired: true, dialogOpen: true })).toBe(false)
  expect(shouldOpenConfigureGate({ ...base, connected: true, sessionExpired: true, isLocal: false })).toBe(false)
})
