import { describe, expect, test } from "bun:test"
import type { Provider } from "@opencode-ai/sdk/v2"
import { filterHiddenProviders } from "./hidden-providers"

const provider = (id: string, costInput: number) =>
  ({
    id,
    name: id,
    models: { "model-1": { id: "model-1", name: "model-1", cost: { input: costInput, output: 0 } } },
  }) as unknown as Provider

const list = (providers: Provider[], connected: string[], defaults: Record<string, string>) => ({
  all: new Map(providers.map((p) => [p.id, p])),
  connected,
  default: defaults,
})

describe("filterHiddenProviders", () => {
  test("drops the hosted providers from the catalog and defaults", () => {
    const input = list([provider("opencode", 0), provider("opencode-go", 3), provider("anthropic", 3)], ["anthropic"], {
      opencode: "model-1",
      "opencode-go": "model-1",
      anthropic: "model-1",
    })
    const result = filterHiddenProviders(input)
    expect([...result.all.keys()]).toEqual(["anthropic"])
    expect(result.default).toEqual({ anthropic: "model-1" })
  })

  test("drops the unauthenticated free tier from connected", () => {
    const input = list([provider("opencode", 0)], ["opencode"], {})
    expect(filterHiddenProviders(input).connected).toEqual([])
  })

  test("keeps a paid opencode account counted as connected", () => {
    const input = list([provider("opencode", 3)], ["opencode"], {})
    expect(filterHiddenProviders(input).connected).toEqual(["opencode"])
  })

  test("keeps other connected providers and is idempotent", () => {
    const input = list([provider("opencode", 0), provider("aigw", 3)], ["opencode", "aigw"], {})
    const once = filterHiddenProviders(input)
    expect(once.connected).toEqual(["aigw"])
    const twice = filterHiddenProviders(once)
    expect(twice.connected).toEqual(["aigw"])
    expect([...twice.all.keys()]).toEqual(["aigw"])
  })

  test("handles an empty catalog", () => {
    const result = filterHiddenProviders(list([], [], {}))
    expect(result.all.size).toBe(0)
    expect(result.connected).toEqual([])
  })
})
