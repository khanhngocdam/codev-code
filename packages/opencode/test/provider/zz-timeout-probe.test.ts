// TEMPORARY probe — measures real timeout behaviour against a fake LLM server.
// Delete after use.
import { afterEach, expect } from "bun:test"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { streamText } from "ai"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { Effect } from "effect"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { ModelV2 } from "@opencode-ai/core/model"
import { disposeAllInstances, provideTmpdirInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { testProviderConfig } from "../lib/test-provider"
import { Env } from "@/env"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"
import { MessageV2 } from "@/session/message-v2"
import { SessionRetry } from "@/session/retry"

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(
  LayerNode.compile(LayerNode.group([Provider.node, Env.node, Plugin.node, CrossSpawnSpawner.node])),
)

const HANG_MS = Number(process.env.PROBE_HANG_MS ?? 15_000)
const CHUNK = (text: string) => `data: {"choices":[{"delta":{"content":"${text}"}}]}\n\n`

type Handler = (req: IncomingMessage, res: ServerResponse) => void

const servers: Record<string, Handler> = {
  // Never answers: no status line, no headers.
  noHeaders: () => {},
  // Headers + one chunk, then silence forever (connection stays open).
  stallAfterFirst: (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" })
    res.write(CHUNK("first"))
  },
  // Keeps streaming a chunk every 500ms, never finishes.
  slowForever: (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" })
    const id = setInterval(() => res.write(CHUNK(".")), 500)
    res.on("close", () => clearInterval(id))
  },
  // One chunk, then the socket is destroyed (network drop).
  dropMid: (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" })
    res.write(CHUNK("first"))
    setTimeout(() => res.socket?.destroy(), 200)
  },
  // Clean close with no data and no [DONE].
  cleanEmpty: (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" })
    res.end()
  },
  // Gateway timeout status.
  status504: (_, res) => {
    res.writeHead(504, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: { message: "Gateway Timeout" } }))
  },
}

function probe(name: string, kind: keyof typeof servers, options: Record<string, unknown>, stopAfter: number) {
  return Effect.gen(function* () {
    const server = yield* Effect.acquireRelease(
      Effect.promise(() => listen(servers[kind])),
      (s) =>
        Effect.sync(() => {
          s.server.closeAllConnections()
          s.server.close()
        }),
    )
    return yield* provideTmpdirInstance(
      () =>
        Effect.gen(function* () {
          const provider = yield* Provider.Service
          const model = yield* provider.getModel(ProviderV2.ID.make("test"), ModelV2.ID.make("test-model"))
          const language = yield* provider.getLanguage(model)
          return yield* Effect.promise(async () => {
            const started = Date.now()
            const ctl = new AbortController()
            const timer = setTimeout(() => ctl.abort(new Error("probe-stop")), stopAfter)
            const result = streamText({
              model: language,
              onError() {},
              abortSignal: ctl.signal,
              maxRetries: 0,
              messages: [{ role: "user", content: "hello" }],
            })
            const state = { text: "", error: undefined as unknown, finish: undefined as string | undefined }
            try {
              for await (const part of result.fullStream) {
                if (part.type === "text-delta") state.text += part.text
                if (part.type === "finish") state.finish = part.finishReason
                if (part.type === "error") {
                  state.error = part.error
                  break
                }
              }
            } catch (e) {
              state.error = e
            }
            clearTimeout(timer)
            const stoppedByProbe = ctl.signal.aborted
            const classified =
              state.error && !stoppedByProbe
                ? MessageV2.fromError(state.error, { providerID: ProviderV2.ID.make("test") })
                : undefined
            const retry = classified ? SessionRetry.retryable(classified, "test") : undefined
            const report = {
              name,
              elapsedMs: Date.now() - started,
              stoppedByProbe,
              text: state.text.slice(0, 20),
              finish: state.finish ?? null,
              error:
                state.error instanceof Error
                  ? `${state.error.name}: ${state.error.message}`
                  : state.error
                    ? String(state.error)
                    : null,
              classified: classified?.name ?? null,
              autoRetry: retry ? `yes (${retry.message})` : classified ? "no" : null,
            }
            console.log("PROBE " + JSON.stringify(report))
            return report
          })
        }),
      { config: providerConfig(server.url, options) },
    )
  })
}

// ── Gateway-like config (no timeout options at all) ──────────────────────────
it.live(
  "hang: gateway config, server never sends headers",
  () =>
    Effect.gen(function* () {
      const r = yield* probe("gateway/noHeaders", "noHeaders", {}, HANG_MS)
      expect(r.stoppedByProbe).toBe(true)
    }),
  HANG_MS + 30_000,
)

it.live(
  "hang: gateway config, stream stalls after first chunk",
  () =>
    Effect.gen(function* () {
      const r = yield* probe("gateway/stallAfterFirst", "stallAfterFirst", {}, HANG_MS)
      expect(r.stoppedByProbe).toBe(true)
    }),
  HANG_MS + 30_000,
)

// ── Each timeout option, when configured ─────────────────────────────────────
it.live(
  "headerTimeout=2000 with no headers",
  () => probe("headerTimeout=2000/noHeaders", "noHeaders", { headerTimeout: 2000 }, 20_000),
  40_000,
)

it.live(
  "chunkTimeout=2000 with stalled stream",
  () => probe("chunkTimeout=2000/stallAfterFirst", "stallAfterFirst", { chunkTimeout: 2000 }, 20_000),
  40_000,
)

it.live(
  "timeout=3000 with slow endless stream",
  () => probe("timeout=3000/slowForever", "slowForever", { timeout: 3000 }, 20_000),
  40_000,
)

it.live(
  "timeout=3000 with no headers",
  () => probe("timeout=3000/noHeaders", "noHeaders", { timeout: 3000 }, 20_000),
  40_000,
)

// ── Connection failures (gateway config) ─────────────────────────────────────
it.live("gateway config, socket dropped mid-stream", () => probe("gateway/dropMid", "dropMid", {}, 20_000), 40_000)
it.live("gateway config, clean empty stream", () => probe("gateway/cleanEmpty", "cleanEmpty", {}, 20_000), 40_000)
it.live("gateway config, HTTP 504", () => probe("gateway/status504", "status504", {}, 20_000), 40_000)

// ── Retry backoff as computed by the real policy ─────────────────────────────
it.live("retry delays", () =>
  Effect.sync(() => {
    const attempts = [1, 2, 3, 4, 5]
    const vanished = MessageV2.fromError(new (require("@/provider/error").ProviderError.StreamVanishedError)(), {
      providerID: ProviderV2.ID.make("test"),
    })
    console.log(
      "PROBE " +
        JSON.stringify({
          name: "retry delays",
          maxRetries: SessionRetry.RETRY_MAX_RETRIES,
          noHeaders_minJitter: attempts.map((a) => SessionRetry.delay(a, undefined, 0)),
          noHeaders_maxJitter: attempts.map((a) => SessionRetry.delay(a, undefined, 1)),
          vanished: attempts.map((a) => SessionRetry.delay(a, vanished as never, 0)),
          vanished_attempt6_retryable: Boolean(SessionRetry.retryable(vanished, "test", 6)),
        }),
    )
  }),
)

function providerConfig(url: string, options: Record<string, unknown>) {
  const config = testProviderConfig(url)
  return {
    ...config,
    provider: { test: { ...config.provider.test, options: { ...config.provider.test.options, ...options } } },
  }
}

async function listen(handler: Handler): Promise<{ server: Server; url: string }> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("server did not bind to a TCP port")
  return { server, url: `http://127.0.0.1:${address.port}` }
}
