export * as FileSystemSearch from "./search"

import { makeLocationNode } from "../effect/app-node"
import path from "path"
import { Context, Effect, Layer, Schedule, Scope } from "effect"
import { Fff } from "#fff"
import fuzzysort from "fuzzysort"
import { FileSystem } from "../filesystem"
import { FSUtil } from "../fs-util"
import { Location } from "../location"
import { Ripgrep } from "../ripgrep"
import { RelativePath } from "../schema"
import { Flag } from "../flag/flag"
import { Global } from "../global"

export interface Interface {
  readonly find: (input: FileSystem.FindInput) => Effect.Effect<FileSystem.Entry[]>
  readonly glob: (input: FileSystem.GlobInput) => Effect.Effect<readonly FileSystem.Entry[]>
  readonly grep: (input: FileSystem.GrepInput) => Effect.Effect<readonly FileSystem.Match[]>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/FileSystem/Search") {}

// A directory whose file index must never be built: the home directory and
// filesystem roots. Materializing the search service walks everything under
// its location — fff at creation, ripgrep as an eagerly forked scan — and a
// walk of the home directory opens files inside Downloads, Desktop, Documents
// and the photo/music library bundles, which macOS answers with a permission
// prompt for each. The desktop app hits this whenever a search lands on a
// location it never deliberately chose (the picker's `~` base, or the
// cwd fallback for requests that name no directory).
export function unindexableDirectory(directory: string) {
  const resolved = path.resolve(directory)
  if (resolved === path.parse(resolved).root) return true
  return resolved === path.resolve(Global.Path.home)
}

// glob and grep run ripgrep on demand against the requested path; only find
// answers from an eager index. Shared between ripgrepLayer and the shallow
// layer for unindexable directories, which keeps these and drops the index.
const ripgrepGlobGrep = Effect.gen(function* () {
  const fs = yield* FSUtil.Service
  const location = yield* Location.Service
  const ripgrep = yield* Ripgrep.Service
  return {
    glob: (input: FileSystem.GlobInput) =>
      Effect.gen(function* () {
        const target = path.resolve(location.directory, input.path ?? ".")
        const info = yield* fs.stat(target).pipe(Effect.orDie)
        const cwd = info.type === "File" ? path.dirname(target) : target
        return yield* ripgrep
          .glob({
            cwd,
            pattern: input.pattern,
            limit: input.limit ?? Number.MAX_SAFE_INTEGER,
          })
          .pipe(
            Effect.map((result) =>
              result.map((entry) =>
                FileSystem.Entry.make({
                  ...entry,
                  path: RelativePath.make(path.relative(location.directory, path.resolve(cwd, entry.path))),
                }),
              ),
            ),
            Effect.orDie,
          )
      }),
    grep: (input: FileSystem.GrepInput) =>
      Effect.gen(function* () {
        const target = path.resolve(location.directory, input.path ?? ".")
        const info = yield* fs.stat(target).pipe(Effect.orDie)
        const cwd = info.type === "File" ? path.dirname(target) : target
        return yield* ripgrep
          .grep({
            cwd,
            pattern: input.pattern,
            file: info.type === "File" ? path.basename(target) : undefined,
            include: input.include,
            limit: input.limit ?? Number.MAX_SAFE_INTEGER,
          })
          .pipe(
            Effect.map((result) =>
              result.map((match) =>
                FileSystem.Match.make({
                  ...match,
                  entry: FileSystem.Entry.make({
                    ...match.entry,
                    path: RelativePath.make(path.relative(location.directory, path.resolve(cwd, match.entry.path))),
                  }),
                }),
              ),
            ),
            Effect.orDie,
          )
      }),
  }
})

export const ripgrepLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const ripgrep = yield* Ripgrep.Service
    const scope = yield* Scope.Scope
    const base = yield* ripgrepGlobGrep
    const state = {
      files: [] as string[],
      directories: [] as string[],
    }
    const directories = new Set<string>()
    const scan = Effect.suspend(() => {
      // Reset so a retried scan does not duplicate entries from a partial walk.
      state.files = []
      state.directories = []
      directories.clear()
      return ripgrep.find({
        cwd: location.directory,
        pattern: "*",
        limit: location.vcs ? Number.MAX_SAFE_INTEGER : 100_000,
        onEntry: (entry) =>
          Effect.sync(() => {
            state.files.push(entry.path)
            const parts = entry.path.split("/")
            parts.slice(0, -1).forEach((_, index) => directories.add(parts.slice(0, index + 1).join("/") + "/"))
            state.directories = Array.from(directories)
          }),
      })
    })
    // A dead scan leaves find() permanently empty (the "@" mention popup shows
    // nothing), so log failures and keep retrying: ripgrep may need a binary
    // download that failed transiently or an install that happens mid-session.
    yield* scan.pipe(
      Effect.tapError((error) => Effect.logWarning("file index scan failed, file search may be empty", { error })),
      Effect.retry(Schedule.exponential("1 second").pipe(Schedule.either(Schedule.spaced("30 seconds")))),
      Effect.asVoid,
      Effect.forkIn(scope),
    )
    return Service.of({
      ...base,
      find: (input) =>
        Effect.gen(function* () {
          const items =
            input.type === "file"
              ? state.files
              : input.type === "directory"
                ? state.directories
                : [...state.files, ...state.directories]
          const entry = (relative: string) =>
            FileSystem.Entry.make({
              path: RelativePath.make(relative),
              type: relative.endsWith("/") ? "directory" : "file",
            })
          // fuzzysort matches nothing on an empty needle; mirror fff, which
          // returns its top-ranked entries for an empty query.
          if (!input.query) return items.slice(0, input.limit ?? 50).map(entry)
          // Windows habits and directory tab-expansion produce "\" and "//" in
          // queries; the index is "/"-normalized, so those could never match.
          const query = input.query
            .split("\\")
            .join("/")
            .replace(/\/{2,}/g, "/")
          return fuzzysort.go(query, items, { limit: input.limit ?? 50 }).map((item) => entry(item.target))
        }),
    })
  }),
)

export const fffLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const result = yield* Effect.try({
      try: () =>
        Fff.create({
          basePath: location.directory,
          aiMode: true,
          disableMmapCache: true,
          disableContentIndexing: true,
        }),
      catch: (cause) => cause,
    }).pipe(
      Effect.catch((error) => Effect.logWarning("failed to initialize fff", { error }).pipe(Effect.as(undefined))),
    )
    if (!result?.ok) {
      if (result) yield* Effect.logWarning("failed to initialize fff", { error: result.error })
      return Service.of({
        find: () => Effect.succeed([]),
        glob: () => Effect.succeed([]),
        grep: () => Effect.succeed([]),
      })
    }
    yield* Effect.addFinalizer(() => Effect.sync(() => result.value.destroy()).pipe(Effect.ignore))
    return Service.of({
      glob: (input) =>
        Effect.sync(() => {
          const prefix = input.path?.replaceAll("\\", "/").replace(/\/$/, "")
          const found = result.value.glob(prefix ? `${prefix}/${input.pattern}` : input.pattern, {
            pageIndex: 0,
            pageSize: input.limit,
          })
          if (!found.ok) throw found.error
          return found.value.items.map((item) =>
            FileSystem.Entry.make({
              path: RelativePath.make(item.relativePath.replaceAll("\\", "/")),
              type: "file",
            }),
          )
        }),
      grep: (input) =>
        Effect.sync(() => {
          const prefix = input.path?.replaceAll("\\", "/").replace(/\/$/, "")
          const found = result.value.grep(
            [prefix ? `${prefix}/**` : undefined, input.include, input.pattern]
              .filter((value) => value !== undefined)
              .join(" "),
            { mode: "regex", pageSize: input.limit, timeBudgetMs: 1_500 },
          )
          if (!found.ok) throw found.error
          return found.value.items.map((match) => {
            const bytes = Buffer.from(match.lineContent)
            return FileSystem.Match.make({
              entry: FileSystem.Entry.make({
                path: RelativePath.make(match.relativePath.replaceAll("\\", "/")),
                type: "file",
              }),
              line: match.lineNumber,
              offset: match.byteOffset,
              text: match.lineContent.length > 2_000 ? match.lineContent.slice(0, 2_000) + "..." : match.lineContent,
              submatches: match.matchRanges.map(([start, end]) => ({
                text: bytes.subarray(start, end).toString("utf8"),
                start,
                end,
              })),
            })
          })
        }),
      find: (input) =>
        Effect.sync(() => {
          const options = { pageIndex: 0, pageSize: input.limit ?? 50 }
          const items = (() => {
            if (input.type === "file") {
              const found = result.value.fileSearch(input.query.trim(), options)
              if (!found.ok) throw found.error
              return found.value.items.map((item, index) => ({
                path: item.relativePath,
                type: "file" as const,
                score: found.value.scores[index]?.total ?? 0,
              }))
            }
            if (input.type === "directory") {
              const found = result.value.directorySearch(input.query.trim(), options)
              if (!found.ok) throw found.error
              return found.value.items.map((item, index) => ({
                path: item.relativePath,
                type: "directory" as const,
                score: found.value.scores[index]?.total ?? 0,
              }))
            }
            const found = result.value.mixedSearch(input.query.trim(), options)
            if (!found.ok) throw found.error
            return found.value.items.map((item, index) => ({
              path: item.item.relativePath,
              type: item.type,
              score: found.value.scores[index]?.total ?? 0,
            }))
          })()
          return (
            items
              .sort((a, b) => b.score - a.score || a.path.length - b.path.length)
              .map((item) => {
                const relative = item.path.replaceAll("\\", "/").replace(/\/$/, "")
                return FileSystem.Entry.make({
                  path: RelativePath.make(relative + (item.type === "directory" ? "/" : "")),
                  type: item.type,
                })
              })
              // fff ranks the worktree root itself into an empty-query result,
              // where it leads every list as a bare "/" — a mention that names no
              // file. The ripgrep fallback never emits it, so drop it here and
              // let both layers answer the same way.
              .filter((entry) => entry.path !== "/")
          )
        }),
    })
  }),
)

// What an unindexable directory gets instead of an index: find matches the
// location's direct children only, read with a single readdir of the location
// itself — which touches no protected folder. Deeper navigation stays with the
// callers (the pickers list level by level as the user drills in), and glob
// and grep keep their on-demand ripgrep behaviour: they run only when a caller
// explicitly asks for that path, never as a side effect of materializing the
// service.
export const shallowLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const location = yield* Location.Service
    const base = yield* ripgrepGlobGrep
    return Service.of({
      ...base,
      find: (input) =>
        Effect.gen(function* () {
          // Symlinks and specials are dropped rather than resolved: telling a
          // directory link from a file link takes a stat of the target, which
          // for a link out of `~` could itself land in a protected folder.
          const children = yield* fs
            .readDirectoryEntries(location.directory)
            .pipe(Effect.catch(() => Effect.succeed([])))
          const items = children
            .filter((child) =>
              input.type === "file"
                ? child.type === "file"
                : input.type === "directory"
                  ? child.type === "directory"
                  : child.type === "file" || child.type === "directory",
            )
            .map((child) => (child.type === "directory" ? child.name + "/" : child.name))
          const entry = (relative: string) =>
            FileSystem.Entry.make({
              path: RelativePath.make(relative),
              type: relative.endsWith("/") ? "directory" : "file",
            })
          // Same empty-query behaviour as the indexed layers: top entries.
          if (!input.query) return items.slice(0, input.limit ?? 50).map(entry)
          const query = input.query
            .split("\\")
            .join("/")
            .replace(/\/{2,}/g, "/")
          return fuzzysort.go(query, items, { limit: input.limit ?? 50 }).map((item) => entry(item.target))
        }),
    })
  }),
)

const layer = Layer.unwrap(
  Effect.gen(function* () {
    const location = yield* Location.Service
    // The home directory and filesystem roots never get an index — building
    // one walks everything under them, which on macOS opens files inside
    // Downloads and the photo/music libraries and triggers a permission
    // prompt for each. See unindexableDirectory above.
    if (unindexableDirectory(location.directory)) return shallowLayer
    return Flag.CODEV_DISABLE_FFF || !Fff.available() ? ripgrepLayer : fffLayer
  }),
)

export const locationLayer = layer

export const node = makeLocationNode({ service: Service, layer, deps: [FSUtil.node, Location.node, Ripgrep.node] })
