import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { existsSync } from "node:fs"
import { chmod, mkdir, writeFile } from "node:fs/promises"
import path from "path"
import { cliIt } from "../lib/cli-process"

// The canonical entry — must stay byte-identical to what CoDev Hub's shim and
// codegraph's own installer write for CoDev Code, so the three writers treat
// each other's work as already done.
const SERVER_ENTRY = {
  type: "local",
  command: ["codegraph", "serve", "--mcp"],
  enabled: true,
}

// Enable needs a resolvable `codegraph` binary (and probes npm when it is
// missing), so these tests seed fake executables on PATH — posix shell
// scripts, hence the win32 skip. Disable is pure config editing and runs on
// every platform.
const describePosix = process.platform === "win32" ? describe.skip : describe

// The missing-binary test only works when the host has no real codegraph on
// PATH — the child inherits the tail of PATH so the harness can still resolve
// `bun`, and a real codegraph there would short-circuit the install probe.
const describeNoRealCodegraph = process.platform === "win32" || Bun.which("codegraph") ? describe.skip : describe

const FAKE_CODEGRAPH = '#!/bin/sh\nif [ "$1" = "init" ]; then mkdir -p .codegraph; fi\nexit 0\n'

async function seedBin(home: string, name: string, script: string) {
  const dir = path.join(home, "bin")
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await writeFile(file, script)
  await chmod(file, 0o755)
  return dir
}

function configPath(home: string, name = "codev.json") {
  return path.join(home, ".config", "codev", name)
}

describePosix("codev codegraph enable (subprocess)", () => {
  cliIt.concurrent(
    "wires the MCP server and indexes the project with --yes",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        const bin = yield* Effect.promise(() => seedBin(home, "codegraph", FAKE_CODEGRAPH))
        const result = yield* opencode.spawn(["codegraph", "enable", "--yes"], {
          env: { PATH: `${bin}:${process.env.PATH ?? ""}` },
        })
        opencode.expectExit(result, 0)

        const config = yield* Effect.promise(() => Bun.file(configPath(home)).json())
        expect(config.mcp.codegraph).toEqual(SERVER_ENTRY)
        // --yes accepted the indexing prompt: the fake binary created
        // .codegraph in the spawn cwd (home).
        expect(existsSync(path.join(home, ".codegraph"))).toBe(true)
      }),
    60_000,
  )

  cliIt.concurrent(
    "is idempotent — a second run reports already configured and leaves the file byte-identical",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        const bin = yield* Effect.promise(() => seedBin(home, "codegraph", FAKE_CODEGRAPH))
        const env = { PATH: `${bin}:${process.env.PATH ?? ""}` }
        opencode.expectExit(yield* opencode.spawn(["codegraph", "enable", "--yes"], { env }), 0)
        const before = yield* Effect.promise(() => Bun.file(configPath(home)).text())

        const second = yield* opencode.spawn(["codegraph", "enable", "--yes"], { env })
        opencode.expectExit(second, 0)
        expect(second.stdout).toContain("already configured")
        expect(yield* Effect.promise(() => Bun.file(configPath(home)).text())).toBe(before)
      }),
    60_000,
  )

  cliIt.concurrent(
    "edits an existing codev.jsonc in place, preserving comments and sibling servers",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        const bin = yield* Effect.promise(() => seedBin(home, "codegraph", FAKE_CODEGRAPH))
        const jsonc = configPath(home, "codev.jsonc")
        yield* Effect.promise(async () => {
          await mkdir(path.dirname(jsonc), { recursive: true })
          await writeFile(
            jsonc,
            `{
  // keep me
  "mcp": {
    "mine": { "type": "local", "command": ["mine"], "enabled": true }
  }
}
`,
          )
        })

        const result = yield* opencode.spawn(["codegraph", "enable"], {
          env: { PATH: `${bin}:${process.env.PATH ?? ""}` },
        })
        opencode.expectExit(result, 0)

        const text = yield* Effect.promise(() => Bun.file(jsonc).text())
        expect(text).toContain("// keep me")
        expect(text).toContain('"mine"')
        expect(text).toContain('"codegraph"')
        // The existing .jsonc is the write target — no shadowing codev.json.
        expect(existsSync(configPath(home))).toBe(false)
      }),
    60_000,
  )

  cliIt.concurrent(
    "skips indexing without --yes in a non-interactive run and prints the later hint",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        const bin = yield* Effect.promise(() => seedBin(home, "codegraph", FAKE_CODEGRAPH))
        const result = yield* opencode.spawn(["codegraph", "enable"], {
          env: { PATH: `${bin}:${process.env.PATH ?? ""}` },
        })
        opencode.expectExit(result, 0)
        expect(result.stdout).toContain("codegraph init")
        expect(existsSync(path.join(home, ".codegraph"))).toBe(false)
      }),
    60_000,
  )
})

describeNoRealCodegraph("codev codegraph enable — missing binary (subprocess)", () => {
  cliIt.concurrent(
    "attempts an npm install and still wires when the binary stays unresolvable",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        // A fake npm that "succeeds" without installing anything: enable
        // trusts the exit code, warns that codegraph isn't on PATH, and
        // wires the entry anyway (it works once PATH is fixed).
        const bin = yield* Effect.promise(() => seedBin(home, "npm", "#!/bin/sh\nexit 0\n"))
        const result = yield* opencode.spawn(["codegraph", "enable"], {
          env: { PATH: `${bin}:${process.env.PATH ?? ""}` },
        })
        opencode.expectExit(result, 0)
        expect(result.stdout).toContain("not on PATH")

        const config = yield* Effect.promise(() => Bun.file(configPath(home)).json())
        expect(config.mcp.codegraph).toEqual(SERVER_ENTRY)
      }),
    60_000,
  )
})

describe("codev codegraph disable (subprocess)", () => {
  cliIt.concurrent(
    "removes the entry and drops an emptied mcp wrapper",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        const file = configPath(home)
        yield* Effect.promise(async () => {
          await mkdir(path.dirname(file), { recursive: true })
          await writeFile(file, JSON.stringify({ theme: "dark", mcp: { codegraph: SERVER_ENTRY } }, null, 2))
        })

        const result = yield* opencode.spawn(["codegraph", "disable"])
        opencode.expectExit(result, 0)

        const config = yield* Effect.promise(() => Bun.file(file).json())
        expect(config.mcp).toBeUndefined()
        expect(config.theme).toBe("dark")
      }),
    60_000,
  )

  cliIt.concurrent(
    "preserves sibling servers",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        const file = configPath(home)
        yield* Effect.promise(async () => {
          await mkdir(path.dirname(file), { recursive: true })
          await writeFile(
            file,
            JSON.stringify(
              {
                mcp: {
                  codegraph: SERVER_ENTRY,
                  mine: { type: "local", command: ["mine"], enabled: true },
                },
              },
              null,
              2,
            ),
          )
        })

        const result = yield* opencode.spawn(["codegraph", "disable"])
        opencode.expectExit(result, 0)

        const config = yield* Effect.promise(() => Bun.file(file).json())
        expect(config.mcp.codegraph).toBeUndefined()
        expect(config.mcp.mine.command).toEqual(["mine"])
      }),
    60_000,
  )

  cliIt.concurrent(
    "no-ops when nothing is wired",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["codegraph", "disable"])
        opencode.expectExit(result, 0)
        expect(result.stdout).toContain("not configured")
      }),
    60_000,
  )
})
