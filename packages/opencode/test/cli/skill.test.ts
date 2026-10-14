import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { cliIt } from "../lib/cli-process"

// Fork-only `codev skill` (cli/cmd/skill.ts). Everything here is offline:
// flag validation and TTY-gating fail before any network or filesystem work,
// which is also what the assertions prove (the hub's own tests cover the
// install/publish engines in @codev/skillhub).

describe("codev skill (subprocess)", () => {
  cliIt.concurrent(
    "demands a subcommand",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill"])
        expect(result.exitCode).not.toBe(0)
      }),
    60_000,
  )

  cliIt.concurrent(
    "pull without a location on a non-TTY names the flags that fix it",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "pull", "some-skill"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("pass --here, --global, or --dir <path>")
      }),
    60_000,
  )

  cliIt.concurrent(
    "pull rejects --here with --global",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "pull", "some-skill", "--here", "--global"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("Pass either --here or --global, not both.")
      }),
    60_000,
  )

  cliIt.concurrent(
    "pull rejects --dir combined with a location flag",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "pull", "some-skill", "--dir", "x", "--here"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("Pass either --dir or --here/--global, not both.")
      }),
    60_000,
  )

  cliIt.concurrent(
    "pull rejects --dir combined with --agent",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "pull", "some-skill", "--dir", "x", "--agent", "claude"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("--dir installs to an exact path; it can't be combined with --agent.")
      }),
    60_000,
  )

  cliIt.concurrent(
    "pull rejects an unknown agent name",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "pull", "some-skill", "--here", "--agent", "bogus"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("Unknown agent: bogus. Valid: claude, codex, opencode, codev.")
      }),
    60_000,
  )

  cliIt.concurrent(
    "search rejects a non-positive --limit",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "search", "pdf", "--limit", "0"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("Invalid --limit: expected a positive integer.")
      }),
    60_000,
  )

  cliIt.concurrent(
    "search without a query fails with usage",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "search"])
        expect(result.exitCode).not.toBe(0)
      }),
    60_000,
  )

  cliIt.concurrent(
    "push without a path fails with usage",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "push"])
        expect(result.exitCode).not.toBe(0)
      }),
    60_000,
  )

  cliIt.concurrent(
    "office rejects uninstall-only passthroughs without --uninstall",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "office", "--yes"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("--yes/--skills-only/--purge-downloads require --uninstall")
      }),
    60_000,
  )

  cliIt.concurrent(
    "office rejects install-only flags with --uninstall",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "office", "--uninstall", "--skip-verify"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("--skip-verify/--force-skills do not apply with --uninstall")
      }),
    60_000,
  )

  cliIt.concurrent(
    "office rejects --arch on a non-macOS platform",
    ({ opencode }) =>
      Effect.gen(function* () {
        const result = yield* opencode.spawn(["skill", "office", "--platform", "ubuntu", "--arch", "arm64"])
        opencode.expectExit(result, 1)
        expect(result.stderr).toContain("--arch only applies to macOS bundles")
      }),
    60_000,
  )
})
