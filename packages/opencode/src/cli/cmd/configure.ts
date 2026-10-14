import { cmd } from "./cmd"
import { TuiThreadCommand } from "./tui"

// Fork-only: `codev configure` opens the TUI with the CoDev gateway configure
// dialog (SSO or own API key) already on screen — the standalone equivalent of
// `codevhub config`. The env flag is read by the TUI's app mount
// (packages/tui/src/app.tsx); everything else is the normal TUI startup, so
// finishing (or dismissing) the dialog lands in the regular chat.
export const ConfigureCommand = cmd({
  command: "configure",
  describe: "configure the CoDev AI gateway (SSO or API key)",
  handler: async () => {
    process.env.CODEV_CONFIGURE = "1"
    await TuiThreadCommand.handler({
      _: [],
      $0: "codev",
    } as unknown as Parameters<typeof TuiThreadCommand.handler>[0])
  },
})
