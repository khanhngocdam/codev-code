import { expect, test } from "bun:test"
import { isConnectedProvider } from "../../src/component/use-connected"

const zenFree = {
  id: "opencode",
  models: { "big-pickle": { cost: { input: 0 } } },
}
const gateway = {
  id: "aigw",
  models: { "MiniMax/MiniMax-M3": {} },
}

test("the free Zen auto-registration does not count as connected", () => {
  expect(isConnectedProvider(zenFree)).toBe(false)
})

test("a deliberately-authenticated opencode counts via its paid models", () => {
  expect(
    isConnectedProvider({
      id: "opencode",
      models: { "big-pickle": { cost: { input: 0 } }, "heavy-pickle": { cost: { input: 3 } } },
    }),
  ).toBe(true)
})

test("fallbackModel's last resort prefers a configured provider over the Zen registration", () => {
  expect(isConnectedProvider(gateway)).toBe(true)
  // Zen registers first in the provider list; find(isConnectedProvider) must skip it.
  expect([zenFree, gateway].find(isConnectedProvider)).toBe(gateway)
})
