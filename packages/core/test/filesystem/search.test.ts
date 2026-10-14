import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Effect, Layer } from "effect"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { FileSystem } from "@opencode-ai/core/filesystem"
import { FileSystemSearch } from "@opencode-ai/core/filesystem/search"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { Location } from "@opencode-ai/core/location"
import { Ripgrep } from "@opencode-ai/core/ripgrep"
import { AbsolutePath, PositiveInt, RelativePath } from "@opencode-ai/core/schema"
import { location } from "../fixture/location"
import { tmpdir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(Ripgrep.node))

const withTmp = <A, E, R>(f: (directory: AbsolutePath) => Effect.Effect<A, E, R>) =>
  Effect.acquireRelease(
    Effect.promise(() => tmpdir()),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  ).pipe(Effect.flatMap((tmp) => f(AbsolutePath.make(tmp.path))))

describe("Ripgrep", () => {
  it.live("globs files as an array", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(path.join(cwd, "src")))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "src", "match.ts"), "needle\n"))
        const result = yield* (yield* Ripgrep.Service).glob({ cwd, pattern: "**/*.ts", limit: 10 })
        expect(result.map((item) => item.path)).toEqual([RelativePath.make("src/match.ts")])
      }),
    ),
  )

  it.live("greps files with include filtering", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(path.join(cwd, "src")))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "src", "match.ts"), "needle\n"))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "src", "skip.txt"), "needle\n"))
        const result = yield* (yield* Ripgrep.Service).grep({ cwd, pattern: "needle", include: "*.ts", limit: 10 })
        expect(result).toHaveLength(1)
        expect(result[0]?.entry.path).toBe(RelativePath.make("src/match.ts"))
        expect(result[0]?.submatches[0]?.text).toBe("needle")
      }),
    ),
  )
})

const searchLayer = (directory: AbsolutePath) =>
  FileSystemSearch.ripgrepLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        LayerNode.compile(FSUtil.node),
        LayerNode.compile(Ripgrep.node),
        Layer.succeed(Location.Service, Location.Service.of(location({ directory }))),
      ),
    ),
  )

// The layer scans files in a background fiber; poll until entries appear.
const findSettled = (query: string, limit?: number) =>
  Effect.gen(function* () {
    const search = yield* FileSystemSearch.Service
    for (let i = 0; i < 100; i++) {
      const found = yield* search.find(
        FileSystem.FindInput.make({ query, limit: limit === undefined ? undefined : PositiveInt.make(limit) }),
      )
      if (found.length > 0) return found
      yield* Effect.sleep("50 millis")
    }
    return []
  })

describe("FileSystemSearch ripgrep fallback", () => {
  it.live("returns entries for an empty query", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(path.join(cwd, "src")))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "src", "match.ts"), "needle\n"))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "README.md"), "# readme\n"))
        const entries = yield* findSettled("")
        // Directory entries are "/"-suffixed and "/"-normalized on every platform.
        expect(entries.map((entry) => entry.path).sort()).toEqual(
          [RelativePath.make("README.md"), RelativePath.make("src/"), RelativePath.make("src/match.ts")].sort(),
        )
        expect(entries.find((entry) => entry.path === "src/")?.type).toBe("directory")
      }).pipe(Effect.provide(searchLayer(cwd))),
    ),
  )

  it.live("respects the limit for an empty query", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "a.ts"), "a\n"))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "b.ts"), "b\n"))
        const entries = yield* findSettled("", 1)
        expect(entries).toHaveLength(1)
      }).pipe(Effect.provide(searchLayer(cwd))),
    ),
  )

  it.live("still fuzzy-matches a non-empty query", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(path.join(cwd, "src")))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "src", "match.ts"), "needle\n"))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "unrelated.md"), "x\n"))
        const entries = yield* findSettled("match")
        expect(entries.map((entry) => entry.path)).toContain(RelativePath.make("src/match.ts"))
        expect(entries.map((entry) => entry.path)).not.toContain(RelativePath.make("unrelated.md"))
      }).pipe(Effect.provide(searchLayer(cwd))),
    ),
  )

  it.live("normalizes backslashes and doubled slashes in queries", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(path.join(cwd, "src")))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "src", "match.ts"), "needle\n"))
        const backslash = yield* findSettled("src\\match")
        expect(backslash.map((entry) => entry.path)).toContain(RelativePath.make("src/match.ts"))
        // Directory tab-expansion appends "/" to the "/"-suffixed entry, producing "//".
        const doubled = yield* findSettled("src//match")
        expect(doubled.map((entry) => entry.path)).toContain(RelativePath.make("src/match.ts"))
      }).pipe(Effect.provide(searchLayer(cwd))),
    ),
  )

  it.live("retries the scan after a failed walk without duplicating entries", () =>
    Effect.gen(function* () {
      const entry = FileSystem.Entry.make({ path: RelativePath.make("src/match.ts"), type: "file" })
      const stale = FileSystem.Entry.make({ path: RelativePath.make("stale.ts"), type: "file" })
      const attempts = { count: 0 }
      const ripgrep = Ripgrep.Service.of({
        find: (input) =>
          Effect.gen(function* () {
            attempts.count++
            if (attempts.count === 1) {
              yield* input.onEntry?.(stale) ?? Effect.void
              return yield* new Ripgrep.Error({ message: "walk failed" })
            }
            yield* input.onEntry?.(entry) ?? Effect.void
            return [entry]
          }),
        glob: () => Effect.succeed([]),
        grep: () => Effect.succeed([]),
      })
      const layer = FileSystemSearch.ripgrepLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            LayerNode.compile(FSUtil.node),
            Layer.succeed(Ripgrep.Service, ripgrep),
            Layer.succeed(
              Location.Service,
              Location.Service.of(location({ directory: AbsolutePath.make(process.cwd()) })),
            ),
          ),
        ),
      )
      yield* Effect.gen(function* () {
        const search = yield* FileSystemSearch.Service
        // The first walk emits a partial entry and dies; the retry (1s backoff)
        // must reset that partial state and repopulate the index.
        for (let i = 0; i < 100; i++) {
          const found = yield* search.find(FileSystem.FindInput.make({ query: "" }))
          if (found.some((item) => item.path === "src/match.ts")) break
          yield* Effect.sleep("100 millis")
        }
        const found = yield* search.find(FileSystem.FindInput.make({ query: "" }))
        expect(found.map((item) => item.path).sort()).toEqual([
          RelativePath.make("src/"),
          RelativePath.make("src/match.ts"),
        ])
        expect(attempts.count).toBe(2)
      }).pipe(Effect.provide(layer))
    }),
  )
})

const shallowSearchLayer = (directory: AbsolutePath) =>
  FileSystemSearch.shallowLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        LayerNode.compile(FSUtil.node),
        LayerNode.compile(Ripgrep.node),
        Layer.succeed(Location.Service, Location.Service.of(location({ directory }))),
      ),
    ),
  )

describe("FileSystemSearch home guard", () => {
  it.live("refuses to index the home directory and filesystem roots", () =>
    withTmp((cwd) =>
      Effect.sync(() => {
        const previous = process.env.CODEV_TEST_HOME
        process.env.CODEV_TEST_HOME = cwd
        try {
          expect(FileSystemSearch.unindexableDirectory(cwd)).toBe(true)
          // Trailing slashes and dot segments must not defeat the comparison.
          expect(FileSystemSearch.unindexableDirectory(path.join(cwd, "."))).toBe(true)
          expect(FileSystemSearch.unindexableDirectory(path.join(cwd, "sub"))).toBe(false)
          expect(FileSystemSearch.unindexableDirectory(path.parse(path.resolve("/")).root)).toBe(true)
        } finally {
          if (previous === undefined) delete process.env.CODEV_TEST_HOME
          else process.env.CODEV_TEST_HOME = previous
        }
      }),
    ),
  )

  it.live("find answers with direct children only, without walking deeper", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(path.join(cwd, "Downloads")))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "Downloads", "secret.txt"), "x\n"))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "note.md"), "x\n"))
        const search = yield* FileSystemSearch.Service
        const empty = yield* search.find(FileSystem.FindInput.make({ query: "" }))
        expect(empty.map((entry) => entry.path).sort()).toEqual([
          RelativePath.make("Downloads/"),
          RelativePath.make("note.md"),
        ])
        // The nested file is invisible: nothing ever descended to see it.
        const nested = yield* search.find(FileSystem.FindInput.make({ query: "secret" }))
        expect(nested).toHaveLength(0)
        const directories = yield* search.find(FileSystem.FindInput.make({ query: "down", type: "directory" }))
        expect(directories.map((entry) => entry.path)).toEqual([RelativePath.make("Downloads/")])
      }).pipe(Effect.provide(shallowSearchLayer(cwd))),
    ),
  )

  it.live("glob still answers on demand for an explicitly requested path", () =>
    withTmp((cwd) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(path.join(cwd, "sub")))
        yield* Effect.promise(() => fs.writeFile(path.join(cwd, "sub", "match.ts"), "x\n"))
        const search = yield* FileSystemSearch.Service
        const found = yield* search.glob(FileSystem.GlobInput.make({ pattern: "**/*.ts" }))
        expect(found.map((entry) => entry.path)).toEqual([RelativePath.make("sub/match.ts")])
      }).pipe(Effect.provide(shallowSearchLayer(cwd))),
    ),
  )
})
