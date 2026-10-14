import { runStartupStats } from "@codev/upload"
import { InstallationVersion } from "@opencode-ai/core/installation/version"
import { cmd } from "../cmd"

// Fork-only: the background stats-push entry that spawnStatsDaemon
// fire-and-forgets (detached) at agent startup. Silent by design — its
// diagnostics land in the stats NDJSON log (`codev upload --diagnostics`);
// gates (opt-out env, signed-in, shared lock) live in @codev/upload's
// runStartupStats.
export const StatsCommand = cmd({
  command: "stats",
  describe: "push session statistics (spawned automatically at launch)",
  handler: async () => {
    process.exitCode = await runStartupStats({ client: { app: "cli", version: InstallationVersion } })
  },
})
