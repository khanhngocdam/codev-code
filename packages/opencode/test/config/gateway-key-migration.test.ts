import { afterEach, describe, expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"
import { Global } from "@opencode-ai/core/global"
import {
  collectInlineGatewayKeys,
  migrateInlineGatewayKeys,
  removeInlineGatewayKeys,
} from "@/config/gateway-key-migration"
import type { Auth } from "@/auth"

const inline = (id: string, key: string) =>
  JSON.stringify(
    {
      $schema: "https://opencode.ai/config.json",
      provider: {
        [id]: {
          npm: "@ai-sdk/openai-compatible",
          name: "netGate",
          options: { baseURL: "https://gw.test/v1", apiKey: key },
          models: { m: { name: "m" } },
        },
      },
    },
    null,
    2,
  )

describe("collectInlineGatewayKeys", () => {
  test("finds candidate inline keys and ignores everything else", () => {
    const text = JSON.stringify({
      provider: {
        netgate: { options: { baseURL: "https://gw.test/v1", apiKey: "sk-inline" } },
        anthropic: { options: { apiKey: "sk-other" } },
        keyless: { options: { baseURL: "https://gw.test/v1" } },
      },
    })
    expect(collectInlineGatewayKeys(text, ["netgate", "ai-gateway"])).toEqual([
      { providerID: "netgate", key: "sk-inline" },
    ])
  })

  test("skips substitution placeholders and empty keys", () => {
    const text = JSON.stringify({
      provider: {
        netgate: { options: { apiKey: "{env:GATEWAY_KEY}" } },
        "ai-gateway": { options: { apiKey: "{file:~/key.txt}" } },
        aigateway: { options: { apiKey: "" } },
      },
    })
    expect(collectInlineGatewayKeys(text, ["netgate", "ai-gateway", "aigateway"])).toEqual([])
  })

  test("tolerates configs without a provider block and invalid json", () => {
    expect(collectInlineGatewayKeys("{}", ["netgate"])).toEqual([])
    expect(collectInlineGatewayKeys("not json", ["netgate"])).toEqual([])
  })
})

describe("removeInlineGatewayKeys", () => {
  test("strips only the apiKey and preserves jsonc comments", () => {
    const text = [
      "{",
      "  // user comment",
      '  "provider": {',
      '    "netgate": {',
      '      "options": { "baseURL": "https://gw.test/v1", "apiKey": "sk-inline" }',
      "    }",
      "  }",
      "}",
    ].join("\n")
    const next = removeInlineGatewayKeys(text, ["netgate"])
    expect(next).toContain("// user comment")
    expect(next).toContain("https://gw.test/v1")
    expect(next).not.toContain("sk-inline")
    expect(next).not.toContain("apiKey")
  })
})

describe("migrateInlineGatewayKeys", () => {
  const file = path.join(Global.Path.config, "codev.json")

  const harness = () => {
    const sets: { providerID: string; info: Auth.Info }[] = []
    const writes: string[] = []
    return {
      sets,
      writes,
      auth: {
        set: (providerID: string, info: Auth.Info) => Effect.sync(() => void sets.push({ providerID, info })),
      },
      fs: {
        readFileStringSafe: (target: string) =>
          Effect.promise(() =>
            fs.readFile(target, "utf-8").then(
              (text): string | undefined => text,
              () => undefined,
            ),
          ),
        writeFileString: (target: string, content: string) =>
          Effect.promise(() => {
            writes.push(content)
            return fs.writeFile(target, content)
          }),
      },
    }
  }

  afterEach(async () => {
    await fs.rm(file, { force: true })
    await fs.rm(path.join(Global.Path.config, "codev.jsonc"), { force: true })
  })

  test("moves the inline key into the auth store and scrubs the file", async () => {
    await fs.mkdir(Global.Path.config, { recursive: true })
    await fs.writeFile(file, inline("netgate", "sk-inline"))

    const h = harness()
    await Effect.runPromise(migrateInlineGatewayKeys(h.auth, h.fs))

    expect(h.sets).toEqual([{ providerID: "netgate", info: { type: "api", key: "sk-inline" } }])
    const scrubbed = await fs.readFile(file, "utf-8")
    expect(scrubbed).not.toContain("sk-inline")
    expect(scrubbed).toContain("https://gw.test/v1")

    // Second run is a no-op: nothing left to move, nothing rewritten.
    const again = harness()
    await Effect.runPromise(migrateInlineGatewayKeys(again.auth, again.fs))
    expect(again.sets).toEqual([])
    expect(again.writes).toEqual([])
  })

  test("does nothing without a global config file", async () => {
    const h = harness()
    await Effect.runPromise(migrateInlineGatewayKeys(h.auth, h.fs))
    expect(h.sets).toEqual([])
    expect(h.writes).toEqual([])
  })

  test("prefers codev.jsonc when both exist, like the config loader", async () => {
    const jsonc = path.join(Global.Path.config, "codev.jsonc")
    await fs.mkdir(Global.Path.config, { recursive: true })
    await fs.writeFile(jsonc, inline("ai-gateway", "sk-jsonc"))
    await fs.writeFile(file, inline("netgate", "sk-json"))

    const h = harness()
    await Effect.runPromise(migrateInlineGatewayKeys(h.auth, h.fs))

    expect(h.sets).toEqual([{ providerID: "ai-gateway", info: { type: "api", key: "sk-jsonc" } }])
    expect(await fs.readFile(jsonc, "utf-8")).not.toContain("sk-jsonc")
    // The .json sibling is left for the next launch, matching globalConfigFile.
    expect(await fs.readFile(file, "utf-8")).toContain("sk-json")
  })

  test("includes the provider id saved by the hub's manual-key path", async () => {
    // The shared auth file lives under CODEV_TEST_HOME (per-call resolution in
    // @codev/gateway), so this never touches the real home directory.
    const sharedDir = path.join(process.env.CODEV_TEST_HOME!, ".codev")
    await fs.mkdir(sharedDir, { recursive: true })
    await fs.writeFile(
      path.join(sharedDir, "auth.json"),
      JSON.stringify({ api_key: "sk-shared", provider_id: "my-proxy", provider_name: "My Proxy" }),
    )
    await fs.mkdir(Global.Path.config, { recursive: true })
    await fs.writeFile(file, inline("my-proxy", "sk-manual"))

    const h = harness()
    await Effect.runPromise(migrateInlineGatewayKeys(h.auth, h.fs)).finally(() =>
      fs.rm(path.join(sharedDir, "auth.json"), { force: true }),
    )

    expect(h.sets).toEqual([{ providerID: "my-proxy", info: { type: "api", key: "sk-manual" } }])
    expect(await fs.readFile(file, "utf-8")).not.toContain("sk-manual")
  })
})
