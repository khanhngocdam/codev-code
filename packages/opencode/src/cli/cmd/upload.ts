import { fetchCodevConfig, saveCodevConfig } from "@codev/gateway"
import { renderLastRun, runLockedPush, runUpload } from "@codev/upload"
import { InstallationVersion } from "@opencode-ai/core/installation/version"
import * as prompts from "@clack/prompts"
import { EOL } from "os"
import { UI } from "../ui"
import { cmd } from "./cmd"
import { interactiveAuth } from "./sso-prompt"

// Fork-only: `codev upload`. By default it sends per-session usage metrics
// (the same push the launch-time daemon runs); `--logs` instead exports every
// codev session to the shared agent-logs layout and ships new/changed ones —
// the standalone twin of `codevhub upload`. Signed out, either runs the
// interactive SSO login inline (browser + loopback, with a paste-back
// fallback for machines whose browser can't reach back).
export const UploadCommand = cmd({
  command: "upload",
  describe: "upload session usage metrics (or session logs with --logs) to the CoDev analysis backend",
  builder: (yargs) =>
    yargs
      .option("logs", {
        type: "boolean",
        default: false,
        describe: "upload session logs instead of usage metrics",
      })
      .option("force", {
        alias: ["f"],
        type: "boolean",
        default: false,
        describe: "re-send sessions even when they are unchanged",
      })
      .option("diagnostics", {
        type: "boolean",
        default: false,
        describe: "show the last run's diagnostic log (with --logs: the last log upload)",
      }),
  handler: async (args) => {
    if (args.diagnostics) {
      const rendered = renderLastRun(args.logs ? "upload" : "stats")
      process.stdout.write((rendered ?? `No ${args.logs ? "log upload" : "metrics upload"} runs logged yet.`) + EOL)
      return
    }

    UI.empty()
    if (args.logs) return uploadLogs(args.force)
    return uploadMetrics(args.force)
  },
})

// A fresh login also refreshes the cached CoDev config so the first attempt
// doesn't have to fail-and-retry just to learn the backend coordinates (hub
// ensureAuth parity).
function getAuth(spinner: ReturnType<typeof prompts.spinner>) {
  return interactiveAuth(spinner, {
    afterLogin: async (auth) => saveCodevConfig(await fetchCodevConfig(auth.access_token)),
  })
}

async function uploadMetrics(force: boolean) {
  prompts.intro("Upload usage metrics")
  const spinner = prompts.spinner()
  spinner.start("Preparing...")
  try {
    const summary = await runLockedPush({
      client: { app: "cli", version: InstallationVersion },
      force,
      onStatus: (message) => spinner.message(message),
      getAuth: () => getAuth(spinner),
    })
    if (!summary) {
      spinner.stop("A background metrics upload is already running")
      prompts.outro("It sends the same data — run this again once it finishes if you need to")
      return
    }
    if (summary.found === 0) {
      spinner.stop("No sessions found")
      prompts.outro("Start a codev session first")
      return
    }
    if (summary.unsupported) {
      spinner.stop("The analysis backend does not accept usage metrics yet", 1)
      prompts.outro("Nothing was sent; it will be retried at the next launch")
      process.exitCode = 1
      return
    }
    spinner.stop(`Sent metrics for ${summary.sent}/${summary.found} session(s) (${summary.unchanged} unchanged)`)
    prompts.outro("Done")
  } catch (err) {
    spinner.stop("Upload failed", 1)
    prompts.log.error(err instanceof Error ? err.message : String(err))
    prompts.outro("Run `codev upload --diagnostics` for the full trail")
    process.exitCode = 1
  }
}

async function uploadLogs(force: boolean) {
  prompts.intro("Upload session logs")
  const spinner = prompts.spinner()
  spinner.start("Preparing...")
  try {
    const summary = await runUpload({
      force,
      onStatus: (message) => spinner.message(message),
      getAuth: () => getAuth(spinner),
    })
    if (summary.found === 0) {
      spinner.stop("No sessions found")
      prompts.log.info(`Looked in ${summary.dbPath ?? "the codev session store"} — start a codev session first.`)
      prompts.outro("Done")
      return
    }
    spinner.stop(
      `Uploaded ${summary.uploaded}/${summary.found} (${summary.skipped} unchanged, ${summary.failed} failed)`,
    )
    for (const error of summary.errors) {
      prompts.log.error(`${error.file}: ${error.message}`)
    }
    prompts.outro(
      summary.failed > 0 ? "Done, with errors — run `codev upload --logs --diagnostics` for details" : "Done",
    )
    if (summary.failed > 0) process.exitCode = 1
  } catch (err) {
    spinner.stop("Upload failed", 1)
    prompts.log.error(err instanceof Error ? err.message : String(err))
    prompts.outro("Run `codev upload --logs --diagnostics` for the full trail")
    process.exitCode = 1
  }
}
