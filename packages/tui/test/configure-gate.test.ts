import { describe, expect, test } from "bun:test"
import { shouldOpenConfigureGate } from "../src/component/configure-gate"

describe("shouldOpenConfigureGate", () => {
  test("opens only when setup is complete, no provider is connected, and no dialog is open", () => {
    expect(shouldOpenConfigureGate({ syncComplete: true, connected: false, dialogOpen: false })).toBe(true)
  })

  test("stays closed until sync has loaded (connected is not yet meaningful)", () => {
    expect(shouldOpenConfigureGate({ syncComplete: false, connected: false, dialogOpen: false })).toBe(false)
  })

  test("stays closed once a real provider is connected", () => {
    expect(shouldOpenConfigureGate({ syncComplete: true, connected: true, dialogOpen: false })).toBe(false)
    // A configured user running /configure or /connect is never re-trapped.
    expect(shouldOpenConfigureGate({ syncComplete: true, connected: true, dialogOpen: true })).toBe(false)
  })

  test("never stacks on top of an in-progress step — waits for the stack to empty", () => {
    expect(shouldOpenConfigureGate({ syncComplete: true, connected: false, dialogOpen: true })).toBe(false)
  })

  test("an expired SSO session re-traps a connected install until sign-in", () => {
    expect(
      shouldOpenConfigureGate({ syncComplete: true, connected: true, sessionExpired: true, dialogOpen: false }),
    ).toBe(true)
    expect(
      shouldOpenConfigureGate({ syncComplete: true, connected: true, sessionExpired: true, dialogOpen: true }),
    ).toBe(false)
    expect(
      shouldOpenConfigureGate({ syncComplete: false, connected: true, sessionExpired: true, dialogOpen: false }),
    ).toBe(false)
  })
})
