import { expect, test } from "bun:test"
import { createGatewayModelsCache } from "./gateway-models"

const deferred = () => {
  let resolve!: (models: string[]) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<string[]>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// Sandboxes start together at launch, so the concurrent case is the common one.
test("one lookup serves every start on the same credentials", async () => {
  const calls: string[][] = []
  const gate = deferred()
  const models = createGatewayModelsCache((apiKey, baseUrl) => {
    calls.push([apiKey, baseUrl])
    return gate.promise
  })

  const first = models("sk-live", "https://gw.test")
  const second = models("sk-live", "https://gw.test")
  gate.resolve(["a", "b"])
  expect(await first).toEqual(["a", "b"])
  expect(await second).toEqual(["a", "b"])
  expect(await models("sk-live", "https://gw.test")).toEqual(["a", "b"])
  expect(calls).toEqual([["sk-live", "https://gw.test"]])
})

// A rotated token or a different gateway is a different catalogue, and the key
// is what makes that impossible to get wrong.
test("new credentials miss the cache", async () => {
  let calls = 0
  const models = createGatewayModelsCache(async (apiKey) => {
    calls++
    return [apiKey]
  })

  expect(await models("sk-one", "https://gw.test")).toEqual(["sk-one"])
  expect(await models("sk-two", "https://gw.test")).toEqual(["sk-two"])
  expect(await models("sk-two", "https://other.test")).toEqual(["sk-two"])
  expect(calls).toBe(3)
})

// An unreachable gateway leaves the guest with the model the login recorded —
// which is what it had before the catalogue was fetched at all — and must never
// take the sandbox start down with it.
test("a failed lookup yields no models and is retried on the next start", async () => {
  let calls = 0
  const models = createGatewayModelsCache(async () => {
    calls++
    if (calls === 1) throw new Error("gateway unreachable")
    return ["a"]
  })

  expect(await models("sk-live", "https://gw.test")).toEqual([])
  expect(await models("sk-live", "https://gw.test")).toEqual(["a"])
  expect(calls).toBe(2)
})
