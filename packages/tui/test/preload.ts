import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Fork-only: isolate every TUI test from the developer's real home directory.
// The app mount runs the CoDev gateway key pre-flight and the upload sign-in
// nudge at startup, both of which read the shared auth file under ~/.codev or
// ~/.codev-hub — and the pre-flight can write a re-minted key back. Point them
// at an empty home so booting the real app in a test neither reaches the
// gateway nor touches a real session. CODEV_TEST_HOME rather than HOME because
// Bun's homedir() ignores runtime HOME changes (same convention as core's
// Global and packages/opencode/test/preload.ts).
process.env["CODEV_TEST_HOME"] ??= mkdtempSync(join(tmpdir(), "codev-tui-test-home-"))
