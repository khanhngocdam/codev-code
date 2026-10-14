import { describe, expect, test } from "bun:test"
import { autoAcceptNeedsConsent } from "./dialog-auto-accept"

describe("autoAcceptNeedsConsent", () => {
  test("Code asks the first time and stays quiet after", () => {
    expect(autoAcceptNeedsConsent({ side: "code", consented: false })).toBe(true)
    expect(autoAcceptNeedsConsent({ side: "code", consented: true })).toBe(false)
  })

  // Auto is the Work default nobody picked, so a dialog there would greet every
  // new sandbox session.
  test("Work never asks", () => {
    expect(autoAcceptNeedsConsent({ side: "work", consented: false })).toBe(false)
    expect(autoAcceptNeedsConsent({ side: "work", consented: true })).toBe(false)
  })
})
