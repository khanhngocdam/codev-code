import { afterEach, beforeEach, describe, expect } from "bun:test"
import { Effect, Exit, Layer, Ref } from "effect"
import { HttpClient, HttpClientResponse } from "effect/unstable/http"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode-ai/core/effect/app-node-platform"
import { Global } from "@opencode-ai/core/global"
import { RipgrepBinary } from "@opencode-ai/core/ripgrep/binary"
import { it } from "./lib/effect"
import { readdir, readFile, rm, stat } from "fs/promises"
import path from "path"

// Pins the mirror filename contract: these names must match what
// codev-landing-page hosts under public/docs/code/downloads.
const MIRROR_URL = `${atob("aHR0cHM6Ly9uZXRtaW5kLnZpZXR0ZWwudm4vY29kZXYvZG9jcy9jb2RlL2Rvd25sb2Fkcw==")}/rg-15.1.0-${process.platform}-${process.arch}${process.platform === "win32" ? ".exe" : ""}`
const GITHUB_PREFIX = "https://github.com/BurntSushi/ripgrep/releases/download/15.1.0/"

const target = path.join(Global.Path.bin, process.platform === "win32" ? "rg.exe" : "rg")
const binaryBytes = new TextEncoder().encode("fake-rg-binary")

interface MockState {
  github: { status: number; body?: Uint8Array }
  mirror: { status: number; body?: Uint8Array }
  calls: string[]
}

const makeMockClient = (state: Ref.Ref<MockState>) =>
  HttpClient.make((request) =>
    Effect.gen(function* () {
      yield* Ref.update(state, (s) => ({ ...s, calls: [...s.calls, request.url] }))
      const s = yield* Ref.get(state)
      const route = request.url.startsWith(GITHUB_PREFIX) ? s.github : s.mirror
      return HttpClientResponse.fromWeb(
        request,
        new Response(route.body ?? (route.status === 200 ? new Uint8Array() : "error"), { status: route.status }),
      )
    }),
  )

// Layer.fresh: RipgrepBinary.layer is a module-level constant holding the
// success-only resolution cache and its semaphore — without fresh, every test
// would see the first test's cached filepath through the global layer MemoMap.
const buildLayer = (state: Ref.Ref<MockState>) =>
  Layer.fresh(
    AppNodeBuilder.build(RipgrepBinary.node, [
      [LayerNodePlatform.httpClient, Layer.succeed(HttpClient.HttpClient, makeMockClient(state))],
    ]),
  )

const targetExists = Effect.promise(() =>
  stat(target).then(
    () => true,
    () => false,
  ),
)

// Resolution prefers a PATH rg; blank it so the download path always runs.
// which() appends Global.Path.bin (redirected to a temp dir by preload.ts) to
// its search path, so target cleanup in beforeEach keeps that empty too.
const env = { PATH: process.env.PATH, Path: process.env.Path }
beforeEach(async () => {
  process.env.PATH = ""
  delete process.env.Path
  await rm(target, { force: true })
})
afterEach(async () => {
  if (env.PATH === undefined) delete process.env.PATH
  else process.env.PATH = env.PATH
  if (env.Path === undefined) delete process.env.Path
  else process.env.Path = env.Path
  // The fake binary must not outlive this file: later suites (ripgrep.test.ts)
  // resolve the real rg through the same Global.Path.bin.
  await rm(target, { force: true })
})

describe("RipgrepBinary mirror fallback", () => {
  it.live("falls back to the CoDev mirror when the GitHub download fails", () =>
    Effect.gen(function* () {
      const state = yield* Ref.make<MockState>({
        github: { status: 500 },
        mirror: { status: 200, body: binaryBytes },
        calls: [],
      })
      const resolved = yield* Effect.gen(function* () {
        const binary = yield* RipgrepBinary.Service
        return yield* binary.filepath
      }).pipe(Effect.provide(buildLayer(state)))
      expect(resolved).toBe(target)
      const written = yield* Effect.promise(() => readFile(target))
      expect(new Uint8Array(written)).toEqual(binaryBytes)
      const final = yield* Ref.get(state)
      expect(final.calls).toHaveLength(2)
      expect(final.calls[0]?.startsWith(GITHUB_PREFIX)).toBe(true)
      expect(final.calls[1]).toBe(MIRROR_URL)
      // The scoped staging temp dir must be gone; only the executable remains.
      expect(yield* Effect.promise(() => readdir(Global.Path.bin))).toEqual([path.basename(target)])
      if (process.platform !== "win32") {
        const mode = yield* Effect.promise(() => stat(target).then((s) => s.mode))
        expect(mode & 0o111).not.toBe(0)
      }
    }),
  )

  it.live("caches success: a second resolution makes no further requests", () =>
    Effect.gen(function* () {
      const state = yield* Ref.make<MockState>({
        github: { status: 500 },
        mirror: { status: 200, body: binaryBytes },
        calls: [],
      })
      yield* Effect.gen(function* () {
        const binary = yield* RipgrepBinary.Service
        expect(yield* binary.filepath).toBe(target)
        expect(yield* binary.filepath).toBe(target)
      }).pipe(Effect.provide(buildLayer(state)))
      const final = yield* Ref.get(state)
      expect(final.calls).toHaveLength(2)
    }),
  )

  it.live("does not cache failure, and an empty mirror body never creates the target", () =>
    Effect.gen(function* () {
      // Empty 200 from the mirror: the degenerate corporate-proxy response.
      // It must fail resolution rather than write a zero-byte rg that the
      // bare-existence cache check would trust forever.
      const state = yield* Ref.make<MockState>({
        github: { status: 500 },
        mirror: { status: 200, body: new Uint8Array() },
        calls: [],
      })
      yield* Effect.gen(function* () {
        const binary = yield* RipgrepBinary.Service
        const first = yield* binary.filepath.pipe(Effect.exit)
        expect(Exit.isFailure(first)).toBe(true)
        expect(yield* targetExists).toBe(false)
        // The failure must not be memoized: with the mirror healthy again the
        // same service instance recovers without a restart.
        yield* Ref.update(state, (s) => ({ ...s, mirror: { status: 200, body: binaryBytes } }))
        expect(yield* binary.filepath).toBe(target)
      }).pipe(Effect.provide(buildLayer(state)))
      const final = yield* Ref.get(state)
      expect(final.calls).toHaveLength(4)
    }),
  )
})
