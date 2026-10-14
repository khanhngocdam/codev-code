import path from "path"
import { Context, Effect, Layer, Semaphore, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/unstable/http"
import { ChildProcess } from "effect/unstable/process"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { CrossSpawnSpawner } from "../cross-spawn-spawner"
import { makeGlobalNode } from "../effect/app-node"
import { httpClient } from "../effect/app-node-platform"
import { FSUtil } from "../fs-util"
import { Global } from "../global"
import { which } from "../util/which"

export namespace RipgrepBinary {
  const VERSION = "15.1.0"
  // Fallback for networks where GitHub is blocked: the CoDev landing page
  // mirrors the official executables for this VERSION (raw, not archived) at
  // rg-<version>-<platform>-<arch>[.exe]. Bumping VERSION requires hosting the
  // new binaries there first; codevhub pins the same version in lib/ripgrep.ts.
  // Base64 (like codev-gateway's const.ts) to keep the host out of casual
  // greps, not as a secret.
  const MIRROR = atob("aHR0cHM6Ly9uZXRtaW5kLnZpZXR0ZWwudm4vY29kZXYvZG9jcy9jb2RlL2Rvd25sb2Fkcw==")
  const PLATFORM = {
    "arm64-darwin": { platform: "aarch64-apple-darwin", extension: "tar.gz" },
    "arm64-linux": { platform: "aarch64-unknown-linux-gnu", extension: "tar.gz" },
    "x64-darwin": { platform: "x86_64-apple-darwin", extension: "tar.gz" },
    "x64-linux": { platform: "x86_64-unknown-linux-musl", extension: "tar.gz" },
    "arm64-win32": { platform: "aarch64-pc-windows-msvc", extension: "zip" },
    "ia32-win32": { platform: "i686-pc-windows-msvc", extension: "zip" },
    "x64-win32": { platform: "x86_64-pc-windows-msvc", extension: "zip" },
  } as const

  interface Interface {
    readonly filepath: Effect.Effect<string, Error>
  }

  export class Service extends Context.Service<Service, Interface>()("@opencode/RipgrepBinary") {}

  const layer = Layer.effect(
    Service,
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
      const spawner = yield* ChildProcessSpawner

      const run = Effect.fnUntraced(function* (command: string, args: string[]) {
        const handle = yield* spawner.spawn(ChildProcess.make(command, args, { extendEnv: true, stdin: "ignore" }))
        const [stdout, stderr, code] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        )
        return { stdout, stderr, code }
      }, Effect.scoped)

      const extract = Effect.fnUntraced(function* (
        archive: string,
        config: (typeof PLATFORM)[keyof typeof PLATFORM],
        target: string,
      ) {
        const dir = yield* fs.makeTempDirectoryScoped({ directory: Global.Path.bin, prefix: "ripgrep-" })

        if (config.extension === "zip") {
          const shell = (yield* Effect.sync(() => which("powershell.exe") ?? which("pwsh.exe"))) ?? "powershell.exe"
          const result = yield* run(shell, [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `$global:ProgressPreference = 'SilentlyContinue'; Expand-Archive -LiteralPath '${archive.replaceAll("'", "''")}' -DestinationPath '${dir.replaceAll("'", "''")}' -Force`,
          ])
          if (result.code !== 0)
            throw new Error(
              result.stderr.trim() || result.stdout.trim() || `ripgrep extraction failed with code ${result.code}`,
            )
        }

        if (config.extension === "tar.gz") {
          const result = yield* run("tar", ["-xzf", archive, "-C", dir])
          if (result.code !== 0)
            throw new Error(
              result.stderr.trim() || result.stdout.trim() || `ripgrep extraction failed with code ${result.code}`,
            )
        }

        const extracted = path.join(
          dir,
          `ripgrep-${VERSION}-${config.platform}`,
          process.platform === "win32" ? "rg.exe" : "rg",
        )
        if (!(yield* fs.isFile(extracted))) throw new Error(`ripgrep archive did not contain executable: ${extracted}`)

        yield* fs.copyFile(extracted, target)
        if (process.platform !== "win32") yield* fs.chmod(target, 0o755)
      }, Effect.scoped)

      // Effect.cached memoizes failures for the process lifetime: one failed
      // download (offline, blocked proxy) would leave every ripgrep consumer
      // broken until restart. Cache successful resolution only.
      const resolved = { filepath: undefined as string | undefined }
      const semaphore = Semaphore.makeUnsafe(1)
      const download = Effect.fnUntraced(function* (url: string) {
        yield* Effect.logInfo("downloading ripgrep", { url })
        const bytes = yield* HttpClientRequest.get(url).pipe(
          http.execute,
          Effect.flatMap((response) => response.arrayBuffer),
          // Bounded per attempt: a proxy that blackholes instead of refusing
          // would otherwise sit on OS-level TCP timeouts for minutes before
          // the fallback source is even tried.
          Effect.timeout("30 seconds"),
          Effect.mapError((cause) => (cause instanceof Error ? cause : new Error(String(cause)))),
        )
        if (bytes.byteLength === 0) return yield* Effect.fail(new Error(`failed to download ripgrep from ${url}`))
        return new Uint8Array(bytes)
      })

      const resolve = Effect.gen(function* () {
        const system = yield* Effect.sync(() => which(process.platform === "win32" ? "rg.exe" : "rg"))
        if (system && (yield* fs.isFile(system).pipe(Effect.orDie))) return system

        // The Windows platform packages bundle rg.exe next to the codev binary
        // (script/build.ts stages it at build time under its own RG_VERSION
        // pin; postinstall.mjs copies both into the wrapper's bin — bun standalone
        // executables report process.execPath as the compiled binary's own
        // location). Checked before the cache so the bundled copy beats a stale
        // download, and before the network so a bare `npm i -g codev-code` has
        // working file search even where both GitHub and the mirror are
        // blocked.
        if (process.platform === "win32") {
          const bundled = path.join(path.dirname(process.execPath), "rg.exe")
          if (yield* fs.isFile(bundled).pipe(Effect.orDie)) return bundled
        }

        const target = path.join(Global.Path.bin, `rg${process.platform === "win32" ? ".exe" : ""}`)
        if (yield* fs.isFile(target).pipe(Effect.orDie)) return target

        const platformKey = `${process.arch}-${process.platform}` as keyof typeof PLATFORM
        const config = PLATFORM[platformKey]
        if (!config) throw new Error(`unsupported platform for ripgrep: ${platformKey}`)

        yield* fs.ensureDir(Global.Path.bin).pipe(Effect.orDie)

        const fromGithub = Effect.gen(function* () {
          const filename = `ripgrep-${VERSION}-${config.platform}.${config.extension}`
          const archive = path.join(Global.Path.bin, filename)
          const bytes = yield* download(
            `https://github.com/BurntSushi/ripgrep/releases/download/${VERSION}/${filename}`,
          )
          yield* fs.writeWithDirs(archive, bytes)
          yield* extract(archive, config, target)
          yield* fs.remove(archive, { force: true }).pipe(Effect.ignore)
        })

        // The mirror hosts the raw executable (no archive), named with node's
        // platform/arch vocabulary — see codev-landing-page
        // public/docs/code/downloads. Staged into a scoped temp dir first: the
        // cache check above is bare existence, so partial bytes written to
        // `target` directly would permanently satisfy it.
        const fromMirror = Effect.gen(function* () {
          const bytes = yield* download(
            `${MIRROR}/rg-${VERSION}-${process.platform}-${process.arch}${process.platform === "win32" ? ".exe" : ""}`,
          )
          const dir = yield* fs.makeTempDirectoryScoped({ directory: Global.Path.bin, prefix: "ripgrep-" })
          const staged = path.join(dir, path.basename(target))
          yield* fs.writeWithDirs(staged, bytes)
          yield* fs.copyFile(staged, target)
          if (process.platform !== "win32") yield* fs.chmod(target, 0o755)
        }).pipe(Effect.scoped)

        // catchCause, not catch: a proxy serving a block page returns 200 with
        // HTML, which passes filterStatusOk and dies in extract as a defect —
        // that case must reach the mirror too.
        yield* fromGithub.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("github ripgrep download failed, trying the CoDev mirror", { cause }).pipe(
              Effect.flatMap(() => fromMirror),
            ),
          ),
        )
        return target
      })
      return Service.of({
        filepath: semaphore.withPermit(
          Effect.suspend(() => {
            if (resolved.filepath) return Effect.succeed(resolved.filepath)
            return resolve.pipe(Effect.tap((filepath) => Effect.sync(() => (resolved.filepath = filepath))))
          }),
        ),
      })
    }),
  )

  export const node = makeGlobalNode({
    service: Service,
    layer: layer,
    deps: [FSUtil.node, httpClient, CrossSpawnSpawner.node],
  })
}
