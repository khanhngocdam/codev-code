# Changelog

User-facing fixes and features in this fork that deliberately drift away from
[upstream opencode](https://github.com/sst/opencode). Per-file conflict-resolution
detail for every upstream-file edit lives in [DIVERGENCES.md](DIVERGENCES.md); this
file is the human-readable summary of what changed and why.

## Unreleased

### Sandbox

- **A missing sandbox VM helper fails fast on macOS** — when the helper that
  boots the Work sandbox VM was missing or could not be launched, starting a
  sandbox sat on "starting" for the whole start timeout before failing with
  a generic message. It now fails at once and says whether the helper is not
  installed (with the path it expected) or could not run.
- **Linux sandboxes now filter syscalls** — a Work session on Linux runs in a
  bubblewrap container whose namespaces hide the host but do nothing to shrink
  what the guest can ask the shared kernel; one kernel bug reachable from
  inside was a full host escape. The container now installs a seccomp
  allowlist before the agent starts: the syscalls real workloads use (derived
  from Docker's default profile) are allowed, escalation primitives such as
  bpf, perf_event_open, userfaultfd, module loading and the key syscalls kill
  the caller, creating a new user namespace is fatal and any other new
  namespace is refused, sockets are limited to unix, inet and route netlink,
  and everything else fails with EPERM (or ENOSYS for syscalls newer than the
  unified numbering, so libc fallbacks keep working). The filter is generated
  on the host at every start and left in the sandbox's runtime directory as
  `seccomp.bpf`. `CODEV_SANDBOX_SECCOMP=audit` switches it to logging what it
  would have refused (kernel log) and `off` removes it, for a workload the
  allowlist breaks; a `seccomp` field on a persisted sandbox does the same for
  one sandbox. macOS sandboxes are VMs and need none; Windows sandboxes do not
  get one yet.

### Desktop

- **CoDev now uses Roboto everywhere** — the app shipped Inter for its newer
  screens, JetBrains Mono for the built-in terminal, and otherwise followed the
  operating system's fonts (Segoe UI, Consolas, SF Pro…), so text looked
  different from screen to screen and machine to machine. All text now uses
  Roboto, and code, diffs and the terminal use Roboto Mono, bundled with the
  app with full Vietnamese support. Fonts chosen under **Settings → General**
  still take precedence. The terminal font no longer includes Nerd Font
  icons, so shell prompts that draw them show placeholders until you pick a
  Nerd Font there.
- **A postponed update no longer hides the ones after it** — answering
  **Later** to an update left the app holding on to that version: every later
  check, including the one it runs every ten minutes, came back with the same
  answer without asking the feed, so a release published while the app stayed
  open was invisible until the next relaunch. Checks now ask the feed again,
  and a newer version is announced the same way the first one was. A check
  that fails while an update is already known keeps that update on offer
  rather than withdrawing it.

- **Sign-in completes behind a corporate proxy** — on Windows machines that
  reach the internet through a corporate proxy, **Login with SSO** worked all
  the way to choosing a model and then landed back on **Set up CoDev**, with
  "Failed to reload Default Project" toasts reading `UnexpectedStatus` and
  "Cannot read properties of undefined (reading 'temperature')". Chromium
  holds every request from the app window, even to the local server, until
  its proxy setup finishes, which on those networks takes longer than the
  app's five-second check of which API the local server speaks. With no
  answer the app guessed the newer API and talked to the local server through
  routes it does not have, so the provider list never loaded and the setup
  dialog kept reopening. The desktop app now tells the window which server it
  launched instead of probing for it, a server that never answers is no longer
  taken for the newer API, and an agent list without request settings no
  longer crashes the reload.
- **CoDev asks before it updates, then does the whole update for you** — on
  launch, when a new version is found, a dialog now names it and asks
  **Update now** or **Later**. **Update now** downloads the installer, installs
  it and restarts the app on its own — one answer covers all three, and the
  dialog shows the download percentage while it runs (you can close it and let
  it finish in the background). **Later** keeps you on the version you have and
  tells you where to come back to it. Updates are no longer downloaded before
  you have been asked: the launch check stops at the discovery, so a few
  hundred megabytes never arrive unannounced on a metered connection.
  **Help → Check for Updates...** asks the same way: its **Update Now** button
  now runs the whole update rather than only fetching the installer and leaving
  you to find the restart.
- **The update settings are reachable again** — **Check for updates
  automatically** and **Download updates automatically** were built but only
  ever added to the old Settings screen, which this fork no longer opens, so
  neither could be changed. Both switches now sit in Settings → General →
  Updates, above **Check for updates**. Turning automatic downloading on
  restores the previous behaviour of fetching an update as soon as it is found.
- **"Install and restart" works on macOS** — the desktop build is not signed
  with an Apple Developer ID, and Squirrel.Mac (which handles macOS updates)
  refuses to install a bundle it cannot validate against the running app's
  signature. The failure only reached the log, so the button did nothing, and
  the local server it had already stopped left the app broken until relaunch.
  On macOS the app now installs unsigned updates itself: the downloaded
  archive (already checksum-verified against the feed) is unpacked and staged
  next to the app, then swapped in and relaunched once the app exits. A
  Developer-ID-signed build still goes through Squirrel. Install failures on
  every platform now show their reason in the update dialog instead of
  silently reverting to "Install and restart". Installs made before this
  change need one manual reinstall from the DMG; their own button cannot
  pick the fix up.
- **Windows arm64 installer has a working terminal** — the arm64 build shipped
  only the x64 `node-pty` and `@parcel/watcher` prebuilds (bun installs
  optional platform packages for the build host's CPU only), so on an arm64
  machine the integrated terminal could not load its backend. The desktop
  prebuild step now installs every CPU's platform packages for the host OS
  before packaging, so both Windows installers carry both prebuilds.
- **Account entry in the sidebar** — the sidebar's bottom cluster now shows,
  right under Settings, a **Log in** button while signed out (opening the same
  configure dialog as the Log in/Configure menu item) and, once signed in, an
  avatar with your initials. The avatar's menu holds **Help** — moved there
  from the sidebar, which no longer shows a Help row — and a new **Log out**.
  Logging out mirrors `codevhub logout`: it ends the CoDev SSO session (and
  revokes its tokens) but keeps the gateway API key, so chat keeps working;
  the next sign-in asks for credentials again. A session whose sign-in has
  expired beyond recovery — the SSO wrapper rejects its refresh token — also
  shows as logged out (checked with a short, bounded probe; an unreachable
  server never logs you out visually).

### Config

- **No more module-type warnings from config-dir tools** — the server now
  seeds `"type": "module"` into a config directory's `package.json` (`.codev/`
  and the global config dir), so loading TypeScript tools and plugins no
  longer prints Node's `MODULE_TYPELESS_PACKAGE_JSON` warning on every start.
  An explicitly set `type` is left alone.

### Sessions

- **Per-turn output budget matches the gateway catalog (65k)** — configure
  already wrote `limit.output: 65536` for gateway models, but each request
  was still clamped to 32k, so a thinking-heavy turn (e.g. GLM-5.3-Flash)
  could spend the whole budget on reasoning and finish with no answer.
  The request ceiling is now 65,536, matching the catalog default; raise
  further with `CODEV_EXPERIMENTAL_OUTPUT_TOKEN_MAX` if the gateway allows it.
- **Thinking-only turns no longer go idle silently** — when a model finished
  with `stop`/`length` after reasoning but produced no reply and no tool call,
  the session used to stop as if the turn had succeeded. It now continues up
  to two times with a short synthetic prompt (compacting first if context is
  full), and if it is still empty surfaces a clear error asking you to send
  a message to continue.
- **Git branch in the session composer** — open sessions now show the current
  git branch of their directory in the composer's control row, right of the
  model picker, on both Code and Work (a sandbox session shows the guest
  checkout's branch) — the same chip the new-session screen shows beside the
  project selector. The Auto/Manual permission dropdown also moved next to
  the agent (Plan/Build) dropdown, so the mode controls sit together ahead
  of the model select.
  ([#339](https://github.com/quickbeard/codev-code/pull/339))

### Gateway

- **The first sign-in on a new machine no longer opens a refusal page** — with
  no `auth.json` on disk the browser was sent to the SSO wrapper's `/logout`
  first, to clear the IdP's session cookie, and only bounced on to `/authorize`
  afterwards. A logout with no live session is answered with the wrapper's
  refusal page, so the first window a new user ever saw was an error, and only
  the dialog's own link — which has always pointed straight at `/authorize` —
  reached a login form. The browser now opens `/authorize` directly, carrying
  OIDC's `prompt=login` where the logout bounce used to force re-authentication.
  A wrapper that ignores `prompt=login` reuses the live session rather than
  refusing the sign-in.
- **An expired SSO session now requires signing in again** — the gateway key
  minted at sign-in kept working after the SSO session behind it had expired
  (the 30-day refresh token rejected), so the app stayed usable with no
  signed-in account. The startup key check now also asks SSO whether the
  session is still alive; when SSO answers that it is dead, the terminal and
  desktop apps open the configure screen as a forced gate with a "Your sign-in
  has expired. Log in with SSO again to continue." notice, and chat stays
  blocked until **Login with SSO** succeeds. The check runs only at startup, so
  a session that expires mid-use lasts until the next launch. An unreachable
  SSO server never locks anyone out, and a manually entered API key is not
  tied to SSO and is never checked.
- **A stray request can no longer crash the app during sign-in** — while
  **Login with SSO** waits for the browser, the app listens on a local port for
  the callback. A request to that port carrying a malformed `Host` header (any
  program on the machine can send one) threw inside the listener, and that
  exception took down the whole process: the terminal app, or the desktop
  app's main process. The callback path is now read without trusting the
  header, and a request the parser still rejects gets a `400` instead.
- **The terminal app no longer quits over a failed sign-in when you already
  have a provider** — a login that timed out (five minutes with the browser
  tab left open) or a token exchange that failed once used to end the whole
  app with a "setup failed" message, even from the startup key re-check or
  `/configure` on a working install, where there was a perfectly good chat to
  go back to. That exit is now reserved for the first-run gate, where there is
  nothing to fall back to; with a provider connected the failure is a toast
  and the dialog closes. `/configure` on a configured install also opens as a
  dismissable dialog now, like the desktop app's **Get a new API Key**.
- **The desktop app stops asking non-gateway users to sign in on every
  launch** — the startup key check treated "no gateway key stored" the same
  as "the gateway rejected the key" and opened the configure dialog for both,
  so anyone set up through **Custom provider** or **Connect provider** (which
  never store a gateway key) got the dialog at each launch. Only a rejected
  gateway key prompts now, matching the terminal app.
- **A gateway that refuses your account says so, once** — when the CoDev
  gateway declines to issue a key for an account (today: an email domain
  outside its allowlist, such as a sub-domain of a listed one), **Login with
  SSO** used to retry the request
  three times and then quit with a generic "setup failed" wrapped around a
  nested 502/400 status chain. The refusal is a policy answer, not a flaky
  network, so it is no longer retried; the TUI and the desktop app now land on
  the manual API-key step with the gateway's own reason and a note that
  retrying will not change it, so a key issued by hand gets you going. Needs
  the matching codev-backend release, which reports the refusal as `403
key_refused`; against an older backend the previous behaviour stands.
- **The terminal app notices a dead gateway key at startup** — gateway keys
  have a lifetime CoDev does not control, and until now only the desktop app
  checked the stored one when it launched. In the TUI a key the gateway had
  since rejected left everything configured on paper and failing on every
  message, with `/configure` as the only way back — if you knew to run it.
  `codev` now runs the same pre-flight as the desktop app once sync settles:
  a rejected key is re-minted silently while the CoDev sign-in still allows
  it, and only a key that cannot be renewed without a browser opens the
  configure dialog — dismissable, since a provider is configured and it is just
  the key that died. Machines set up with some other provider are left alone.
  ([#353](https://github.com/quickbeard/codev-code/pull/353))
- **The desktop sign-in keeps its fallback controls** — choosing **Login with
  SSO** in the desktop app showed the **Open link**, **Copy** and paste-back
  controls for a split second and then hid them, because the status line
  logged while the browser was being opened wiped the sign-in URL they hang
  off. If the browser never opened (no default browser, a remote session), the
  only way out was **Back** or the five-minute timeout. The URL now survives
  until the sign-in ends.
  ([#351](https://github.com/quickbeard/codev-code/pull/351))
- **The desktop sign-in shows the link, not just a Copy button** — the SSO step
  now prints the sign-in URL above **Open login page** and **Copy link**, so
  you can see where you are being sent, select part of it, or read it across to
  a phone when the browser cannot open on this machine. Before, the link
  existed only behind those two buttons — and if the browser never opened,
  **Copy link** was a blind promise with nothing to check it against. The
  terminal app has always printed the link; the desktop app now matches.
  ([#356](https://github.com/quickbeard/codev-code/pull/356))
- **Backing out of a sign-in actually stops it** — **Back** in the desktop
  dialog, **Log out**, and now **esc** on the TUI's SSO step abort the attempt:
  the local callback listener closes and a browser callback that lands
  afterwards can no longer write a session behind your back (previously the
  listener kept waiting for up to five minutes and a late callback would sign
  you back in after a logout). In the TUI, escaping the SSO step returns to the
  setup chooser while nothing is configured, and simply closes the dialog
  otherwise — before, the step could only be left by quitting the app or
  waiting for the timeout, which also quit the app.
  ([#351](https://github.com/quickbeard/codev-code/pull/351))
- **Desktop sign-in honours the system proxy end to end** — the token exchange
  and silent refresh behind SSO now go through the same host-aware fetch as
  the gateway calls, so proxies, PAC files and enterprise root certificates
  apply to the whole flow. Before, only the gateway half did, and a corporate
  proxy could pass the browser step and then fail the code exchange.
  ([#351](https://github.com/quickbeard/codev-code/pull/351))
- **GLM-5.3-Flash gets its served window** — the model is served with the same
  262,144-token window as MiniMax-M3, so it now has its own entry in the
  built-in table instead of falling back to the safe 200K default. Signing in
  (or re-running a configure flow) writes it the same context gauge and
  compaction trigger the other large model gets; already-written configs are
  not rewritten.
- **The SSO provider is now AIGW** — signing in with SSO writes the gateway
  provider as `aigw`, shown as "AIGW" in the model picker, replacing the
  previous identity. Existing installs keep working: the old provider id stays
  recognized everywhere it is probed, the desktop's silent key refresh re-keys
  it too, and configs converge on the new id the next time the hub or a
  configure flow rewrites them.
  ([#340](https://github.com/quickbeard/codev-code/pull/340))
- **Per-model context limits** — configuring the gateway (the TUI `/configure`
  dialog, `codev configure`, or the desktop sign-in) used to stamp every model
  with the same 196,608-token window, so differently sized models all showed
  the same context gauge and compacted at the same point. Config blocks now
  carry each model's served window and a compaction trigger at 90% of it:
  MiniMax-M3 gets its deployment's 262,144-token window, unknown models keep
  a safe 200K default, and windows the gateway itself reports (LiteLLM
  `model_group/info`, cached in the shared auth file like the hub does)
  override the built-in table without needing a release. Already-written
  configs are not rewritten — re-running the configure flow (or the hub)
  picks up the new numbers.
  ([#337](https://github.com/quickbeard/codev-code/pull/337))

### Skills

- **Skill Hub installs no longer fail with "ADM-ZIP: No descriptor present"** —
  the hub re-packs every uploaded skill to add its metadata file, and that
  re-pack keeps each entry's "sizes follow the data" flag while never writing
  the trailing record the flag promises. The ZIP reader the desktop app, the
  TUI, and `codev skill pull` share refused exactly that shape, so a skill
  uploaded from macOS Archive Utility, Windows Explorer, or most streaming
  zippers (`outlook-local` was the reported one) could be browsed but never
  installed. The reader now validates such entries against the sizes and
  checksum the archive's central directory records, which is what every
  other unzip tool does; genuinely corrupt data is still refused.

- **Skill Stacks in the desktop app** — the Skill Hub now has two tabs,
  Skills and Skill Stacks. The Stacks tab lists the hub's stacks with their
  owner, skill and member counts and a preview of what's inside; Install
  asks where (this project or global) and for which agents, then installs
  the whole set through the server the app is connected to — so it lands on
  the machine running the agent, and works against a remote server too.
  Skills already installed are named and you choose to skip or overwrite
  them; the result lists what was installed, skipped, or failed, and the
  new skills are visible to the model straight away.
- **Skill Stacks in the TUI** — `/stacks` (also the `prompt_stacks`
  keybind, unbound by default) opens a browser for the CoDev SkillHub's Skill
  Stacks right in the chat: pick one, choose this project or global and which
  agents it is for, and it installs into the same `.claude/skills` +
  `.agents/skills` folders `codev skill stack pull` writes — on the machine
  running the agent, which is what makes it the right place. When some of the
  stack's skills are already installed it stops and asks whether to skip them
  or overwrite them, exactly as the CLI does; escaping there leaves everything
  untouched. The newly installed skills are visible to the model straight
  away — no restart — and a summary toast says how many landed, were skipped,
  or failed.
- **Install a whole Skill Stack at once** — a team that curates its skills
  into a public namespace on the hub publishes them as a Skill Stack, and
  `codev skill stack` now installs the set in one step. `stack list` shows
  the public stacks with their owner, skill and member counts, and the slug
  to use; `stack pull <slug>` downloads the bundle and installs every skill
  in it into exactly the same `.claude/skills` + `.agents/skills` folders a
  single `skill pull` writes — one real copy plus links for the other agents,
  with the same agent picker and CoDev Code always included. Run it in a
  terminal and it previews what the stack actually contains before asking
  where to put it. When some of the skills are already installed it says
  which, and asks whether to skip them or replace them, rather than guessing
  — `--skip-existing` and `--overwrite` pick for scripts, which otherwise
  stop and list the collisions. A stack is not all-or-nothing: a skill that
  fails to install is reported by name and the rest still land, and a folder
  in the bundle with no `SKILL.md` is listed as excluded rather than dropped
  silently.
- **Skill Hub in the desktop app** — a new Skill Hub entry in the sidebar
  (just above Settings) opens a native browser for the CoDev SkillHub:
  search, sort, and filter the registry by domain, read a skill's SKILL.md
  with stars and download counts, and install it into the current project or
  globally with the same agent picker the CLI uses — CoDev Code always
  included, one real copy plus links for the other agents. Re-installing
  offers a safe overwrite, and everything rides the same shared sign-in as
  `codev skill` and `codevhub` — when the hub asks for a signed-in session,
  the install dialog offers the browser sign-in right in the app.
  ([#331](https://github.com/quickbeard/codev-code/pull/331),
  [#335](https://github.com/quickbeard/codev-code/pull/335))
- **The Skill Hub now goes through the server** — browsing and installing
  skills from the app used to happen inside the desktop app itself, which is
  why only the desktop app had a Skill Hub, why installing into a project on
  a WSL distro, sandbox, or remote server had to be refused (the files would
  have landed on the wrong disk), and why the page needed its own
  corporate-proxy handling. The app now asks the server it is connected to,
  which downloads the skill and installs it where the agent actually runs:
  "This project" works for every project that server knows, the web app has
  the Skill Hub too, and a newly installed skill is visible to the model
  straight away. Hub traffic takes the same network path as the server's
  model-gateway traffic — the system trust store and `HTTPS_PROXY`-style
  proxy settings apply; a proxy configured only through the operating
  system's settings or a PAC file is not picked up, which is the one place
  the previous desktop-side approach was stronger.

### Language

- **CoDev speaks Vietnamese** — the desktop and web app, the shared UI
  components, the console, and the stats site are now fully translated into
  Vietnamese alongside English and Spanish. The app follows your system
  language automatically (`vi` in your browser or OS picks it up) and "Tiếng
  Việt" appears in every language picker; docs links for Vietnamese users
  point at the published Vietnamese docs. Terminology follows the convention
  Vietnamese developers expect: UI chrome is translated, while terms like
  session, prompt, token, commit, branch, and agent stay in English (the
  glossary lives in `.codev/glossary/vi.md`).
  ([#307](https://github.com/quickbeard/codev-code/pull/307))
- **The app menu is translated too** — File, Edit, View, Go, Window and Help
  and everything inside them stayed English no matter which language the rest
  of the app was in: the menu was built from fixed English text rather than
  from the dictionaries. It now follows your language like every other
  surface, on the macOS menu bar and the Windows/Linux titlebar menu alike,
  and switching language updates it without a restart. Developer terms stay in
  English where Vietnamese developers expect them — session, terminal,
  webview, developer tools.
  ([#322](https://github.com/quickbeard/codev-code/pull/322))

### Privacy

- **Automatic reporting sends usage statistics, not your conversations** —
  every launch used to upload each new or changed session in full (prompts,
  replies, tool output) to the analysis backend. Both apps now send only
  per-session statistics at launch: turn and token counts, cost, which tools
  ran and whether they succeeded, lines added and removed, file extensions,
  skill names, the agents and models used per hour. Nothing you typed or read
  is included. Sandbox (Work) sessions are reported the same way. `codev
upload` now sends these statistics on demand; the full session logs are
  uploaded only when you ask with `codev upload --logs`. `--diagnostics`
  replaces the old `--logs` flag for printing the last run's trail. The
  desktop's **Upload Session Logs** menu item is gone. The opt-out is now
  `CODEV_DISABLE_METRICS=1` (it replaces `CODEV_DISABLE_AUTO_UPLOAD`), and
  the sign-in warning now reads "Usage reporting is paused".
- **CoDev no longer asks for access to your Downloads, Photos, Desktop, or
  Music library on macOS** — the app's file search indexed whatever folder a
  request was rooted in, and two paths rooted it in your home directory:
  typing a bare name into the project picker (its browser starts at `~`), and
  any internal request that named no folder, which fell back to the app's
  working directory — also `~`. Building that index walks everything under it,
  and a walk of your home directory opens files inside Downloads, Desktop, and
  the photo and music libraries, each of which macOS answers with a permission
  prompt. None of it had anything to do with your session: the crawl was rooted
  somewhere you never chose. Three changes close it off. The server now refuses
  to index the home directory or a filesystem root — searches there answer
  with the folder's own entries, read without stepping inside any of them; the
  picker matches a bare name against the folders directly under `~` instead of
  searching the whole disk; and the app parks its working directory in an empty
  folder of its own instead of `~`, so directory-less requests have nothing to
  crawl. Browsing into a protected folder yourself still asks, once, as it
  should — that prompt is about a folder you chose. Permissions you already
  granted can be revoked in System Settings → Privacy & Security; CoDev no
  longer needs any of them.
  ([#306](https://github.com/quickbeard/codev-code/pull/306))

### Skills

- **Manage SkillHub skills without the hub CLI** — `codev skill` ports the
  whole `codevhub skill` workflow into the standalone CLI: `search` queries
  the public SkillHub registry, `pull` installs a skill into the
  `.claude/skills` + `.agents/skills` folders (current directory or global,
  one real copy plus links, with a picker for which agents to serve — CoDev
  Code always included), `push` publishes a skill directory or `.zip` with a
  preview, confirmation, and an inline SSO sign-in, and `office` downloads
  the CoDev Office offline bundle and runs its installer. Sessions and the
  office download folder are shared with `codevhub`, so a hub login or an
  already-downloaded bundle is reused as-is.
  ([#330](https://github.com/quickbeard/codev-code/pull/330))

### Upstream sync (v1.18.4 → v1.18.23)

- **Typing in the composer no longer stutters while drafts save** — drafts and
  attachments used to be written to disk on every change; they now collect in
  memory and land in a small local database in batches, twice a second at most.
  The fork additionally keeps those writes off the app's main thread path so a
  stalling disk slows saving, not the app (upstream's version still syncs to
  disk on it).
- **Links open in your browser, and only your browser** — any link a page tries
  to open in a new window is sent to the system browser instead, and the app's
  own window can no longer be navigated away to an outside site.
- **macOS: closing the last window no longer quits the app** — it stays in the
  Dock, and clicking its icon brings the window back, like other Mac apps.
  Sandboxes keep running while the app stays open this way.
- **Fullscreen no longer reserves space for the traffic lights** — the titlebar
  inset disappears when the window is fullscreen and returns when it leaves.
- **Linux packages describe themselves to software centers** — deb/rpm installs
  now place AppStream metainfo where GNOME Software and KDE Discover read it.
- **The app can talk to both server generations** — the local server health
  check accepts the current server and the next-generation one, ahead of the
  upstream sidecar-v2 transition (which remains off in CoDev).
- **Session reliability fixes from upstream** — compaction keeps orphaned
  history, retries are capped with jitter and cover more transient errors, and
  messages order by their actual creation time.
- **New providers and provider fixes** — Modal model discovery, native
  passthrough for Cloudflare AI Gateway, PDF input for Copilot; xAI sign-in now
  uses the device flow only.
- **Spanish translations refreshed** — the ES dictionary picked up upstream's
  retranslation pass (CoDev wording preserved). The fork still ships English,
  Spanish, and Vietnamese only; upstream's expansion to 62 languages was not
  taken.
- **v1.18.20–23 on top** — session archive/delete plumbing consolidated into
  one service, the GitHub action documents the new `variant` input, provider
  inference headers refreshed, and assorted session/timeline fixes.

### Install

- **Installing downloads about half as much** — the published platform packages
  carried a redundant copy of themselves: a second, nested copy of the same
  tarball, packed in by accident whenever a release was retried. Removing it
  takes each platform package from ~112MB back to ~55MB.
  ([#250](https://github.com/quickbeard/codev-code/pull/250))
- **The desktop app installs to a folder named after CoDev** — on Windows it
  installed itself into `%LOCALAPPDATA%\Programs\@opencode-aidesktop`, and kept
  its downloaded updates in `@opencode-aidesktop-updater` beside it. Both names
  came from an internal package id that was never meant to be read, by way of a
  packaging rule that uses it rather than the product name for a per-user
  install. The update cache is now `codev-updater` (`codev-beta`/`codev-dev` on
  those channels, which previously shared one folder with each other and with
  the release build), and the app itself installs into `CoDev` — see the
  installer change below, which lets you put it wherever you like instead.
  Already-installed copies stay where they are and keep
  updating — the installer reuses the location it recorded — so this changes
  where a fresh install lands, not where an existing one lives; a machine that
  had downloaded an update leaves the old cache folder behind, which is safe to
  delete. Linux and macOS are unaffected: the `.deb` package name is already
  `codev`, and nothing on macOS is derived from this name.
  ([#266](https://github.com/quickbeard/codev-code/pull/266))
- **You can choose where the Windows installer puts CoDev** — it installed
  itself wherever it liked and gave you no say: one screen, no questions, done.
  It now asks two. First whether to install for everyone on the computer or
  just for you — just for you stays the default, and it is the one that needs no
  administrator approval. Then where to put it, offering the usual place with a
  **Browse** button beside it, so a machine with a small `C:` drive or a policy
  about where programs live is no longer stuck. Updates are unaffected: they
  still install quietly in the background and never re-ask, because an update
  reuses the location you picked.
  ([#268](https://github.com/quickbeard/codev-code/pull/268))
- **CoDev is listed as "CoDev", not "CoDev 1.18.4-8"** — the entry in Windows
  Settings → Apps carried its version number in the name, which that list
  already shows in its own Version column. It is just the app's name now, and
  it stops looking out of date the moment you update.
  ([#269](https://github.com/quickbeard/codev-code/pull/269))
- **One less redundant line in the installer** — the page that asks who to
  install for explained the choice you had just been offered: picking "Only for
  me" added "Fresh install for current user only." underneath it. The line for
  installing for everyone stays, because it says something the choice itself
  does not — that Windows will ask for administrator approval.
  ([#269](https://github.com/quickbeard/codev-code/pull/269))
- **File search works on Windows straight out of `npm i -g codev-code`** — on
  Windows, file search and the `@` mention popup depend entirely on ripgrep,
  and when `rg` wasn't already on the machine CoDev tried to download one from
  GitHub — exactly the host corporate networks block, leaving search silently
  empty. The Windows packages now ship ripgrep alongside the CoDev binary, so
  a plain npm install has working search with no download at all. Installs
  through `codevhub install` were already covered (the hub stages ripgrep into
  CoDev's cache); this closes the gap for direct npm installs. Other platforms
  are unchanged — an `rg` on PATH still wins everywhere.
  ([#309](https://github.com/quickbeard/codev-code/pull/309))

### Updates

- **CoDev tells you when there is an update, at launch** — the desktop app has
  always checked for updates when it starts, but the only sign of one was a
  small arrow in the titlebar, and only after the download had already
  finished. It now asks: a dialog naming the new version, with **Install and
  restart** and **Not yet**. "Not yet" leaves the titlebar arrow where it was,
  so a dismissed update is still one click away, and the dialog appears once
  per run rather than every time a check comes back. If automatic downloading
  is off, the dialog offers **Download** first and switches to **Install and
  restart** when it lands.
  ([#305](https://github.com/quickbeard/codev-code/pull/305))
- **Check for Updates now tells you which version you are on** — every dialog
  the menu item opened talked about versions without naming yours: "You're up
  to date." with nothing to check it against, and an update prompt that named
  the new version but not the one it was replacing. All of them now show the
  running version, and the update prompts show both — so "update to what, from
  what" is answerable without hunting through About or Settings. A check that
  found an update you have not downloaded yet used to close with no dialog at
  all if automatic downloading was off; it now names the version and offers
  **Download**. The dialogs are also translated, along with the rest of the
  app — they were English-only before, being built outside the web UI.
  ([#323](https://github.com/quickbeard/codev-code/pull/323))
- **Downloading an update shows its progress** — the download used to show
  only a spinner, and one that automatic downloading started in the background
  showed nothing at all until **Install and restart** appeared; on a slow link
  a several-hundred-megabyte installer read as a hang. The update dialog now
  opens while a download is running and counts it up with a live percentage.
  ([#336](https://github.com/quickbeard/codev-code/pull/336))
- **The terminal app asks about updates instead of ignoring them** — `codev`
  checked for a new version a second after launch and announced it with an
  internal event that the interface subscribes to as it starts up. The check
  usually won that race, and an event nobody is subscribed to yet is not
  queued — it is dropped. The "a new release is available, update now?" dialog
  the terminal app has always had could therefore never appear. The check now
  starts once the interface is listening, so it does. A new version asks first,
  including a patch release: only `"autoupdate": true` in your config installs
  patches by itself, `"notify"` and the default both ask, and `false` (or
  `CODEV_DISABLE_AUTOUPDATE`) still skips the check entirely.
  ([#305](https://github.com/quickbeard/codev-code/pull/305))
- **You can now decide when CoDev updates itself** — it checked for updates at
  launch and every ten minutes after, and downloaded whatever it found straight
  away, with no way to say otherwise. Settings → General → Updates now has two
  switches: **Check for updates automatically** and **Download updates
  automatically**. Turning downloading off stops a check at the discovery and
  asks first — the installer is several hundred megabytes, which is not a
  download to start on its own over a metered connection. **Check for updates**
  still works with both switches off; it is the one check that was always yours
  to ask for. There was a translated "Check for updates on startup" setting in
  the app that no screen ever showed; these two replace it.
  ([#265](https://github.com/quickbeard/codev-code/pull/265))
- **The update feed moved** — it is now `codev-storage/codev` rather than
  `codev-storage/codev-code`, and each release's installers sit in their own
  `<version>` folder beneath it instead of overwriting the previous release.
  Builds already installed keep updating: the new location ships in the next
  build's `app-update.yml`, so the change reaches a machine with the update
  that carries it.
  ([#265](https://github.com/quickbeard/codev-code/pull/265),
  [#270](https://github.com/quickbeard/codev-code/pull/270))

### Sessions

- **Sessions from before August 14, 2026 answer again, with messages in the
  right order** — in any session started before that date, a new message
  appeared at the top of the conversation instead of the bottom, and the
  agent never replied at all: the session looked dead no matter what you
  typed. Message IDs carry a timestamp that silently wraps around every ~26
  months, and August 14 was a wrap: IDs minted since then sort before IDs
  minted before. The app ordered messages by ID, so new bubbles landed on
  top — and the server picked "the newest message" by ID too, so it decided
  your fresh question had already been answered by a reply from before the
  wrap and quietly did nothing. Both now go by when messages were actually
  created, the way the message store itself already did, so old sessions
  display correctly, respond again, and the next wrap (October 2028) changes
  nothing.

- **CoDev uploads your sessions for analysis on its own — no hub required** —
  session transcripts used to reach the CoDev analysis backend only on
  machines with CoDev Hub installed, because the hub's launch wrapper did the
  exporting and uploading. CoDev now ships them itself: every `codev` or
  `codev run` launch quietly uploads new or changed sessions in the
  background (signed-in machines only, deduplicated, never blocking the
  launch), and a new `codev upload` command does the same in the foreground —
  with `--force` to re-send unchanged sessions and `--logs` to print the last
  run's diagnostic trail when something looks stuck. The hub and CoDev
  coordinate through a shared lock and identical export files, so a machine
  running both never double-uploads. Set `CODEV_DISABLE_AUTO_UPLOAD=1` to
  turn the automatic part off; machines that never sign in to CoDev SSO never
  upload anything.
  ([#311](https://github.com/quickbeard/codev-code/pull/311))
- **CoDev tells you when session uploads stall** — the background upload needs
  a live CoDev sign-in, but the agent itself keeps working on its API key
  alone, so an expired sign-in used to stop uploads silently and forever:
  nothing ever asked you to sign back in. CoDev now records the stall and
  shows a warning toast at every startup while stalled — "Session upload is
  paused" — pointing at `/configure`; finishing that sign-in also uploads the backlog
  immediately instead of waiting for the next launch. The nudge only appears
  for accounts set up through CoDev SSO: a manually configured provider may
  have no CoDev account to sign in to, and machines that opted out of
  auto-upload stay quiet. No sessions are lost while stalled — everything
  pending ships on the first upload after signing in.
  ([#312](https://github.com/quickbeard/codev-code/pull/312))
- **CoDev Desktop uploads sessions too** — the background session upload
  used to exist only in the terminal app; the desktop's local sessions never
  reached the analysis backend. The desktop's embedded server now runs the
  same uploader at every app start, under the same rules: signed-in machines
  only, deduplicated, shared lock with the terminal app and the hub so
  nothing double-uploads, and `CODEV_DISABLE_AUTO_UPLOAD=1` turns it off.
  Signing in from the desktop's gateway setup uploads the pending backlog
  immediately, and when uploads stall because the CoDev sign-in expired, the
  desktop shows a "Session upload is paused" toast at startup — its version
  of the terminal app's warning. Work (sandbox) sessions are covered too:
  each sandbox keeps its sessions in its own guest database that the host
  cannot read as a file, so whenever a sandbox comes up, the desktop reads
  its sessions over the sandbox's own authenticated API and uploads them
  like any others — filed under the project folder the sandbox belongs to,
  alongside that project's local sessions. A sandbox that is off simply
  uploads on its next start; nothing is lost in between. An **Upload Session
  Logs** menu item (under **Log in/Configure** in the CoDev menu on macOS,
  the File menu on Windows/Linux) runs the same sweep on demand — for when
  you want a session analyzed now rather than at the next launch.
  ([#313](https://github.com/quickbeard/codev-code/pull/313))
- **The "Session upload is paused" warning can now sign you back in** — the
  warning that your sessions stopped uploading arrived as a system
  notification with nothing to click: you had to go find the sign-in yourself,
  and on Linux the notification often never appeared at all. It is now a toast
  inside the app with a **Log in** button that opens the same sign-in dialog
  the menu item does, and it stays put until you dismiss it instead of fading
  while you are reading code. That menu item is now called **Log
  in/Configure** — in the **CoDev** menu on macOS, under **File** on Windows
  and Linux, and in the command palette everywhere — since signing back in,
  rather than minting a key, is what it is usually reached for.
  ([#320](https://github.com/quickbeard/codev-code/pull/320))
- **A dropped model connection retries instead of silently stopping the agent** —
  when the connection to the model died mid-response (corporate proxies are fond
  of cutting long-lived streams), the session just went idle: no error, no
  retry, the todo list half-done, and only typing "continue" woke it up. Two
  things changed. A stream that dies before producing anything — cut off while
  the model was still thinking — is now retried automatically with the same
  visible "retrying — attempt #N" countdown that connection failures already
  get, up to five times — waiting 2, 4, then 8 seconds between tries — before
  giving up with a real error message. And a
  stream that dies after producing output is not rerun (that would duplicate
  what you already got), but the session now says the reply may be incomplete
  and that sending a message continues it, instead of ending as if the agent
  had simply decided to stop. Mid-stream connection resets, which were
  previously treated as unexplainable and never retried, now retry like any
  other network failure.
  ([#281](https://github.com/quickbeard/codev-code/pull/281))

- **Retries leave a record in the conversation** — the "retrying — attempt #N"
  countdown only existed while it was happening: once a retry succeeded it
  vanished, so if you stepped away during a rough patch you would never know
  the session hit trouble, or why a turn took minutes instead of seconds. Every
  retry now leaves a small note in the transcript at the point where it
  happened, showing what failed and which attempt it was — kept whether the
  retry recovered or the turn ultimately failed with an error.
  ([#281](https://github.com/quickbeard/codev-code/pull/281))

- **The terminal shows retry records too** — the transcript note above only
  rendered in the desktop and web apps; the terminal UI skipped it, so a
  session that hit a rough patch still read as if nothing had happened there.
  The terminal now shows the same record as a one-line
  `Retried (attempt #N) · <what failed>` in the conversation, matching the
  live "retrying" countdown it already displays while a retry is in progress.
  ([#290](https://github.com/quickbeard/codev-code/pull/290))

### Sandbox

- **Sandbox distros no longer pose as WSL server candidates** — the
  "Add WSL server" dialog listed every installed distribution, including the
  `codev-*` distros the sandbox creates for itself, each marked "CoDev not
  installed" with an Install CoDev button. Installing into one would be
  wrong — a sandbox guest is a minimal image that gets the server mounted in
  at boot and is owned by the sandbox lifecycle, not a distro of yours. The
  dialog now hides the sandbox's reserved `codev-` namespace the same way it
  already hides Docker Desktop's infrastructure distros.
- **A Windows sandbox starts again after WSL updates itself** — when WSL
  installed an update while its VM was still running (Docker Desktop or another
  distro keeps it alive), starting a sandbox failed with a cryptic nftables
  error until the next `wsl --shutdown` or reboot. The egress firewall's
  "reject everything else" rule is the one piece of it the kernel loads from a
  module, and the update pulls the old modules out from under the running
  kernel. The sandbox now falls back to an equally strict rule built into the
  kernel itself — blocked connections hang until the next WSL restart instead
  of failing fast — and boots normally, explaining the situation in its log
  instead of dying on it.
- **The sandbox setup dialog explains what a sandbox buys you, and stops
  asking for an image file** — the dialog Work opens when you have no sandbox
  yet described the download and the wait, but never why any of it was
  happening. It now leads with what the sandbox is: an isolated environment on
  this computer that the agent can only reach through the folders you mount
  into it, so it can run commands without touching the rest of your computer.
  The optional "sandbox image file" picker below it is gone from beta and
  release builds — the published image is the only one those builds can use, so
  the field was a question with one answer. It stays in dev builds, where
  supplying an unpublished image is how a sandbox build gets tried.
  Settings → Servers loses the same field, for the same reason.
  ([#304](https://github.com/quickbeard/codev-code/pull/304))
- **Windows 10 no longer warns before you set a sandbox up** — setting up a
  sandbox on Windows 10 22H2 said its support "is not fully verified" and
  suggested upgrading to Windows 11. It has since been run there and works, so
  the warning is gone. Builds older than 22H2 still warn: those Windows
  versions are out of support and may not run WSL2 at all.
  ([#304](https://github.com/quickbeard/codev-code/pull/304))
- **Work says it is loading your sandbox, instead of offering a session it
  cannot run** — while the sandbox that runs your sessions was still coming up,
  Work showed a search box over "Nothing here yet / Create a session to get
  started": the only action on screen could not work yet, and the search had
  nothing to search. It now shows a spinner and "Loading sandbox..." in the
  middle of the pane, and hides the search box, until the sandbox is ready. The
  sidebar is unchanged: it still says the sandbox is not running yet.
  ([#299](https://github.com/quickbeard/codev-code/pull/299))
- **Creating a sandbox is near-instant and no longer costs 8 GB** — a new
  sandbox is meant to start as a copy-on-write clone of the shared disk image,
  costing no space until the guest writes something. On macOS the clone never
  happened: the copy fell back to writing the whole 8 GB image out byte for
  byte, filling in the empty space the image leaves sparse. Creating or
  resetting a sandbox spent that time writing gigabytes to disk. The clone now
  happens for real: creation is immediate, and a sandbox costs roughly nothing
  on disk until it is used.
  ([#293](https://github.com/quickbeard/codev-code/pull/293))
- **Starting a sandbox no longer hangs for minutes** — a sandbox would
  sometimes sit on "starting" for five minutes and then give up with "sandbox
  server did not become healthy", even though the guest inside it had finished
  booting seconds in. While waiting for the guest, the app checks its health
  over and over, one check at a time. Those checks had no deadline, so when one
  connected to a guest that was still opening its port and then got no answer
  at all, that single check waited forever and every check behind it queued up
  behind it — the sandbox was ready, and nothing was left to notice. Each check
  now gives up after two seconds and the next one carries on, so a stalled
  connection costs a moment instead of the whole startup.
  ([#294](https://github.com/quickbeard/codev-code/pull/294))
- **Work sessions reach the model on WSL's mirrored networking** — on Windows,
  a sandbox's model traffic crosses from the WSL guest to a relay on the
  Windows host, and the guest found the host by assuming WSL's default NAT
  layout: the host is the network gateway. Machines configured with WSL's
  mirrored networking mode — a common IT setup on corporate networks with
  proxies or VPNs — have no such layout: the gateway is the office router, so
  every model call died with a retry loop of `Cannot connect to API: other
side closed` while the Code side worked fine. The guest now checks which
  address actually answers before committing — the shared loopback that
  mirrored networking provides, or the NAT gateway — and on mirrored machines
  the host relay also stops listening on addresses the local network could
  reach, since the loopback is all it needs. When neither address answers —
  a corporate-managed Windows firewall that silently drops WSL-to-host
  traffic can do this, and users on managed machines cannot allow it — the
  connection is turned around instead of given up on: the app dials into the
  sandbox over the same localhost channel it already uses to talk to the
  sandbox's own server, the one direction Windows does not firewall, and
  model traffic rides those app-initiated connections. Work sessions now
  function on locked-down corporate machines with nothing to configure.
  ([#280](https://github.com/quickbeard/codev-code/pull/280))

- **CoDev installs WSL for you when a sandbox needs it** — a sandbox on Windows
  runs inside WSL 2, and a computer without it got a dead end: the create-sandbox
  dialog said WSL was not installed, offered nothing but **Cancel**, and told you
  to install it yourself and try again — which did not work either, because the
  answer was cached until the app restarted. Both create-sandbox dialogs now
  offer **Install WSL** and do it for you: CoDev downloads the installer for your
  computer's processor, asks Windows for permission once, and enables the
  Virtual Machine Platform feature in the same step. You see the download's
  progress, then the install, and the dialog carries straight on to setting up
  the sandbox when it finishes — or says to restart Windows first when that is
  what WSL needs. The installer comes from the CoDev storage host, so it works
  on networks that cannot reach Microsoft's servers, and falls back to
  Microsoft's own installer when that host is unreachable. A download that is
  cut off resumes where it stopped instead of starting the quarter-gigabyte
  again, and an installer that arrives damaged is rejected rather than run.
  ARM64 computers are covered for the first time; the older bundled installer
  was Intel-only. A computer whose Windows is too old for the installer is now
  told so — naming its build and the one it needs — before it downloads
  anything, instead of after the install fails.
  ([#264](https://github.com/quickbeard/codev-code/pull/264))

- **Installing WSL now says when Windows must restart first** — on a computer
  that never had WSL 2, the install enables a Windows feature that only starts
  working after a restart. The app declared the install finished — WSL answers
  a version query before that restart — and carried straight on to creating
  the sandbox, which failed with a bare `exited 4294967295` from
  `wsl --import` and nothing to go on. The
  installer now recognizes Windows' restart-required answer and the dialog
  says to restart Windows and come back, in both the sandbox and the Code
  side's WSL install. The create-sandbox dialogs also offer a **Restart
  Windows** button right there, so you are not sent to the Start menu
  mid-flow: it asks you to confirm first — restarting closes CoDev and every
  other open application — and an application holding unsaved work can still
  hold the restart, because Windows is asked to restart, not forced to.
  Windows 10 needed one more thing the installer never enabled: the Windows
  Subsystem for Linux component itself, which Windows 10 requires even for
  the standalone WSL the app installs — so a Windows 10 machine failed the
  same way even after restarting. The installer enables it now, and the
  "is WSL ready" check behind the dialogs asks WSL to actually stand up
  (`wsl --status`) rather than merely answer a version query, so a machine
  in that half-installed state is offered the (now complete) installer
  instead of a doomed setup. And
  when a WSL command fails anyway, the error now
  carries WSL's own explanation — WSL prints its errors on the output stream
  the app wasn't reading — with a hint to restart Windows, or to enable
  virtualization in the machine's BIOS/UEFI settings, when what failed is
  WSL 2's virtual machine starting up.
  ([#273](https://github.com/quickbeard/codev-code/pull/273))

- **Work no longer offers to run a session in a workspace** — the new-session
  screen's "Local" chip creates a git worktree on the machine the session runs
  on, so in a sandbox it checked out into the sandbox's own disk: invisible
  from this computer, and gone the next time the sandbox was reset. Its
  "Local repository" wording said the opposite. Work now shows the branch on
  its own, the way it already did for a project that is not in git. Code is
  unchanged.
  ([#263](https://github.com/quickbeard/codev-code/pull/263))
- **A new session in Work only offers Work's projects** — the project picker on
  the new-session screen listed every project on the computer, grouped under
  "Local Server" beside the sandbox's own, even though you had reached that
  screen through the Work tab. Picking one started the session on the local
  machine, outside the sandbox, with nothing to say so. Work now offers only
  the projects inside its sandboxes, and Code only the projects outside them.
  Its "Add project" entry has become "Mount project" and opens the same dialog
  the Work sidebar does: adding a project to a sandbox means giving it a folder
  from this computer, where the old entry browsed the sandbox's own insides.
  ([#263](https://github.com/quickbeard/codev-code/pull/263))
- **Work says when the sandbox failed to start** — the Work sidebar showed
  "Your sandbox is not running yet. It appears here once it is ready." for a
  sandbox that had already failed to boot, so the only way to learn something
  went wrong was to go looking in Settings → Servers. The empty state now says
  the sandbox failed, shows the failure message, and offers a retry in place.
  ([#262](https://github.com/quickbeard/codev-code/pull/262))
- **Unmounting a folder takes its sessions with it** — a session you had
  started in a mounted folder stayed open after you unmounted that folder, and
  followed you into whatever folder you mounted next: the conversation was on
  screen while Recents showed nothing, because the folder it belonged to was no
  longer part of the sandbox. Unmounting a folder now closes its sessions and
  drafts along with its project row, whether you unmount from the folder's own
  menu or by removing it in the Mount project dialog. The sessions themselves
  are still inside the sandbox; mounting the folder again brings them back.
  ([#260](https://github.com/quickbeard/codev-code/pull/260))
- **Work sets its sandbox up for you** — going to Work without a sandbox used
  to open the full Add sandbox form: a name, a folder, an image, and on a Mac a
  CPU count and a memory size, all before anything could happen. The folder
  question was the worst of them, because at that point you have not decided
  what you want to work on. Work now asks for none of it. It creates a sandbox
  called `default-sandbox` with the standard image and the standard limits, and
  the only thing you can still choose is a guest image file of your own, for a
  machine that cannot reach the download. Once it is ready, Work asks you to
  mount a project — the folder on this computer you want to work on, which the
  sandbox can then reach. That is the only folder it can reach: the sandbox's
  own scratch folder is the app's business and is not shown to you anywhere,
  including in the Mount project dialog. Settings → Servers keeps the full form
  for a second sandbox, or one pointed at a particular folder from the start.
  ([#260](https://github.com/quickbeard/codev-code/pull/260))
- **Sessions in a sandbox survive stopping it** — anything the sandbox had
  written in the seconds before it stopped was thrown away: stop a sandbox, or
  add a folder to one (which restarts it), or quit the app, and the sessions
  you had just started were gone when it came back. Stopping a sandbox cuts
  its power, and the sandbox's database was set up to survive a crashed
  program rather than a machine that vanishes, so the most recent writes never
  reached the disk. A sandbox now commits its work to disk as it goes. Older
  sessions were never lost — only the newest ones, and only the ones that had
  not been written out yet.
  ([#248](https://github.com/quickbeard/codev-code/pull/248))
- **A sandbox starts again after the app is force quit** — force quitting the
  app (or a crash) left a file behind that the sandbox needed to create on its
  next start, so the sandbox failed to start from then on, with `address
already in use` and no way forward short of finding the file in a temporary
  directory and deleting it. That leftover is now cleared on the next start.
  ([#248](https://github.com/quickbeard/codev-code/pull/248))

### Provider setup

- **Signing in after "Disconnect provider" works again** — disconnecting a
  provider in Settings marks it disabled in the global config, and that mark
  outranked everything the sign-in flow wrote: logging in again rewrote the
  provider setup but never cleared the mark, so no provider ever came back,
  and the setup dialog reopened right over its own "CoDev configured" toast —
  every time, surviving restarts, until something rewrote the config file
  wholesale (which is why `codevhub config` fixed it). Completing a sign-in —
  SSO or custom provider, desktop app or terminal — now clears that provider's
  disabled mark, and only its own: other providers you disconnected on purpose
  stay disconnected.
  ([#325](https://github.com/quickbeard/codev-code/pull/325))
- **The gateway API key no longer sits in codev.json** — every configure flow
  (the TUI and desktop SSO login, the manual-key fallback) wrote the key
  in plain sight into the global `codev.json`, the same file people open to
  tweak settings, copy between machines, and paste into bug reports. The key
  now goes where custom-provider credentials already went: the credential
  store (`auth.json`, readable only by your user account), and the provider
  block in `codev.json` stays keyless — CoDev Code merges the credential back
  in by provider id when it loads. Existing installs migrate themselves on the
  next launch: the inline key is moved into the credential store and scrubbed
  from the config file, comments and formatting intact, with `{env:...}` /
  `{file:...}` indirections deliberately left alone. Configs written by an
  older CoDev Hub are re-migrated the same way whenever the hub re-inlines a
  key.
  ([#285](https://github.com/quickbeard/codev-code/pull/285))

### TUI

- **CoDev warns when the terminal cannot display Unicode** — in a legacy
  Windows console window (classic conhost, e.g. a plain "Windows PowerShell"
  window) using a raster font, everything outside the OEM code page —
  Vietnamese diacritics, CJK, most box drawing — is drawn as `?` no matter
  what the app writes, so prompts and responses looked corrupted and the
  model got the blame. The TUI now detects that console configuration at
  startup and shows a warning toast recommending Windows Terminal or a
  TrueType console font such as Consolas. It cannot fix the rendering — only
  the console's own font setting decides what it can draw — but the failure
  now names itself instead of corrupting silently.
  ([#287](https://github.com/quickbeard/codev-code/pull/287))

### Desktop / Web UI

- **Auto or Manual, picked per session, next to the model** — the prompt bar
  now carries a permission-mode select beside the model select. Manual is the
  familiar behaviour: the agent stops and asks before it runs a command or
  edits a file. Auto approves every request that your config does not
  explicitly deny, so you can hand over a task and walk away. Code sessions
  start on Manual and Work sessions start on Auto, which is what each side was
  already doing — the difference is that the choice is now visible and yours to
  change, per session, without opening the command palette. It is the same
  setting the "Auto-accept permissions" command and the Settings switch have
  always driven, so all three stay in step. Work sessions gained something
  real here: their sandbox used to be configured to approve everything before
  the app ever saw a request, which meant Manual could not have stopped
  anything. The sandbox now asks like any other server and the walk-away
  default lives in the app instead, so both modes work on both sides. Existing
  sandboxes pick this up the next time they start, and until then their select
  shows Auto with a note explaining why it is fixed.

- **Turning auto-approve on asks first, on the Code side** — the first time in
  an app run that you switch a Code session to Auto, CoDev now confirms: a
  dialog that says permission requests will be approved automatically and that
  this is dangerous, since commands run and files change without asking. It
  opens focused on Cancel, so a stray Enter declines. Say yes and it does not
  ask again until you restart the app. All three ways in ask — the new mode
  select, the "Auto-accept permissions" command, and the Settings switch — so
  the confirmation is not something one door skips. Turning auto-approve off
  never asks, and Work sessions never ask either: auto is the default there,
  inside a sandbox that confines the agent to the VM and one mounted folder.
  This brings the app in line with the terminal, which has asked for the same
  confirmation since auto-approve landed there.

- **The app's saved state is filed under CoDev's own name** — the desktop app
  kept its settings, recent servers and per-project UI state in files named
  after upstream (`opencode.settings`, `opencode.global.dat`,
  `opencode.workspace.*.dat`) in its data directory, and the browser build did
  the same in local storage. Since the troubleshooting docs tell you to delete
  those files by name to reset the app, you were reading someone else's product
  name out of your own folder. They are now `codev.settings`,
  `codev.global.dat`, `codev.workspace.*.dat` and so on. Upgrading renames the
  files you already have on first launch, so nothing is lost and nothing needs
  to be re-entered.
  ([#317](https://github.com/quickbeard/codev-code/pull/317))

- **Switching between Code and Work brings the project back too** — the switch
  restored the session you were last in, and its tabs, but left the sidebar on
  no project at all: nothing highlighted under Projects, and Pinned and Recents
  empty beside an open session. It now selects the project that session lives
  in, so both sides come back to where you left them.
  ([#303](https://github.com/quickbeard/codev-code/pull/303))

- **The sidebar opens on the project you were last in, and shows only its
  sessions** — starting the app with no project picked listed every project's
  sessions together in Recents, so work from a folder you were not in sat
  alongside the folder you were. Worse, two of them could look open at once,
  since a row is marked open when its session has a tab anywhere while the tab
  strip only shows the current project's. A new window now opens on the project
  you used last and lists just that project's sessions; if no project is
  selected at all — you can clear it by clicking the selected one — the list is
  empty rather than everything at once.
  ([#300](https://github.com/quickbeard/codev-code/pull/300))
- **Starting the app returns you to what you were doing** — every launch opened
  a **New session** tab, even when you had sessions open and were plainly in the
  middle of something. Now a window with anything open comes back to the session
  it was last in, on whichever side you were using — Code and Work each remember
  their own — and a new session opens only when there is nothing to come back
  to. If the session you were last in has since been deleted, or its server is
  gone, the window settles on a tab that is already open instead of a dead one.
  ([#301](https://github.com/quickbeard/codev-code/pull/301))

- **Typing `@` lists your files again** — the `@` menu was meant to offer files
  first, but on a bare `@` it showed only agents and references: it filled the
  menu without ever searching, so unless you already had editor tabs open there
  were no files in it to rank. It now searches straight away, so `@` opens on
  your files with agents and references below them.
  ([#298](https://github.com/quickbeard/codev-code/pull/298))

- **Dialogs no longer close when you click beside them, and every one has a
  close button** — a stray click anywhere in the dimmed area around a dialog
  dismissed it instantly, discarding whatever it held: a half-filled sandbox
  form, a provider being connected, a folder being picked. Clicking outside now
  does nothing. In exchange every dialog carries an × in its top-right corner —
  the several that had been hiding theirs included — so there is always a
  visible way out; Escape still works everywhere it did. The one exception is
  the provider setup screen the app shows when no provider is configured, which
  has never been dismissable.
- **You can get a new API key without reinstalling** — the app fetched an API
  key once, when you first signed in, and had no way to ever fetch another. Keys
  expire on a schedule CoDev does not set, and when yours did, every message
  failed while the app still considered itself signed in — the sign-in screen
  only ever appeared when no provider was connected at all, and an expired key
  still counts as connected. Two things change. The app now checks the key when
  it starts: if it has been rejected, it quietly gets a new one using your
  existing session, and you never see it happen. Only when that is not possible
  — no key at all, or a session too old to renew — does it ask you to sign in.
  And there is now a **Log in/Configure** item to do it yourself at any
  time: in the **CoDev** menu on macOS, under **File** on Windows and Linux,
  both next to Settings, and in the command palette on every platform. A
  gateway that cannot be reached is never treated as a bad key, so a flaky
  network will not sign you out.
  ([#296](https://github.com/quickbeard/codev-code/pull/296))
- **You can hide the Work tabs if you do not use sandboxes** — the **Code** /
  **Work** switch above the projects list is empty for anyone who has never made
  a sandbox: switching to Work offers to build one and otherwise has nothing to
  show. Settings → General → Advanced now has a **Show Work** switch. Turn it
  off and both the switch and the Work side stay out of the way until you make a
  sandbox — from Settings → Servers → **+** → **Add sandbox** — after which Work
  behaves exactly as before. Delete your last sandbox and it steps back out of
  the way again. The switch is on by default, so nothing moves unless you ask
  it to.
  ([#292](https://github.com/quickbeard/codev-code/pull/292),
  [#318](https://github.com/quickbeard/codev-code/pull/318))
- **Files first in the `@` mention menu** — the composer's `@` popup listed
  references, agents, and MCP resources ahead of files, so the top match Enter
  would accept was rarely the file being typed. File results (recent open tabs
  first, then search matches) now lead, as they already do in the TUI and the
  `codev run` footer ([#56](https://github.com/quickbeard/codev-code/pull/56)
  reordered those, but missed the composer the desktop and web apps now use).
  ([#289](https://github.com/quickbeard/codev-code/pull/289))
- **No more "Could not reach Local Server" on corporate proxies** — on
  networks with a proxy auto-configuration script, the app often opened onto
  "Could not reach Local Server / Retrying automatically…" and then connected
  by itself a few seconds later. The server was never down: the app's browser
  engine holds every request — even ones to the local server on the same
  machine — until it has finished downloading and evaluating the network's
  proxy configuration, and on corporate networks that can take longer than the
  ten seconds the app waited before declaring the server unreachable. The app
  now starts that proxy lookup early, while the local server is still booting,
  and if the ten seconds still run out it double-checks through a channel that
  doesn't wait on the proxy — when that says the server is fine, it keeps the
  loading screen up until the connection comes through instead of flashing an
  error. Remote servers you add yourself still report unreachable after ten
  seconds as before. — the per-folder tab lists
  that **Work** already had now apply to **Code** too: the strip across the top
  shows the tabs of the project you are in, keyed by server and folder, instead
  of every Code tab from every server in one long row. Clicking a project in
  the sidebar goes to the session you were last in there — else its open draft,
  an open tab, the project's most recent session, and finally a new one — and
  the **+** button, `Ctrl/Cmd+1…9`, next/previous-tab and close-tab all act
  within the project on screen. A deep link or a jump from the command palette
  pulls the strip to its own project, so the tab you land on is always visible.
  Switching to Code now also lands on its last-used project rather than
  whichever one happened to be listed first. Only the desktop app changes; the
  web UI has no Code/Work split and keeps its single tab list.
  ([#279](https://github.com/quickbeard/codev-code/pull/279))
- **Switching to Code brings Code's tabs back** — once you had visited
  **Work**, the tab strip stayed pinned to the sandbox folder you left:
  switching to **Code** kept Work's tabs across the top of a Code session,
  Code's own tabs appeared nowhere, and the **+** button opened new sessions in
  the sandbox rather than in the project on screen. The hold that keeps the
  strip still while a sandbox restarts no longer applies after you switch
  sides.
  ([#275](https://github.com/quickbeard/codev-code/pull/275))
- **Deleting the session you are reading takes you to the next one** — the
  screen stayed on the session that had just been deleted, saying "This session
  cannot be found" and offering nothing but **Close Tab**. Deleting the session
  on screen now moves you to the row below it in the sidebar, and from the
  bottom of the list back to the top. If the delete emptied the list, you land
  on a new session in the same project. The deleted session leaves the tab strip
  with it — no leftover **Unknown Session** tab to close by hand. Deleting a
  session you are not currently in still just removes it and its tab, leaving
  you where you were. Both **Code** and **Work**.
  ([#276](https://github.com/quickbeard/codev-code/pull/276))
- **A folder on Work is unmounted from its own menu** — the menu on a **Work**
  project offered **Close**, which only took the row out of the sidebar while
  the sandbox went on holding the folder: the folder was still mounted, still
  listed under **Folders…**, and the row could come back on the next launch.
  That entry is now **Unmount**, in red, and it does what it says — the folder
  leaves the sandbox, and the row goes with it. Mounting the folder again
  brings its project back. The folder the sandbox was created with is fixed for
  its life, so its menu offers neither; deleting the sandbox is still the way
  to be rid of that one. On macOS and Linux unmounting restarts the sandbox, as
  it does from the Folders… dialog. **Code** keeps Close, unchanged.
  ([#256](https://github.com/quickbeard/codev-code/pull/256))
- **Work stops borrowing Code's sessions before its sandbox is ready** — while
  a sandbox is being created or started, the **Work** side has no server of its
  own, and the sidebar filled **Pinned** and **Recents** with the local
  machine's sessions while the main area kept whatever Code session was open,
  composer and all. Both belonged to the side you had just left. The sections
  now stay empty next to the message explaining the sandbox is not ready, and
  switching to a side with nothing connected lands on its home screen instead
  of the other side's session.
  ([#256](https://github.com/quickbeard/codev-code/pull/256))
- **A restarting sandbox no longer shows you the wrong machine** — mounting or
  unmounting a folder restarts the sandbox, and while it was away a **New
  session** tab belonging to it quietly rendered the local machine's composer:
  the sidebar said Work, the screen was Code, and sending the prompt would have
  run it on your own machine. Those tabs now wait, with a spinner, and come back
  on their own once the sandbox does — the same screen open sessions already
  showed. The sidebar went the same way: **Pinned** and **Recents** switched to
  the local machine's sessions for those seconds and then switched back, and the
  tab strip briefly widened to every folder of the sandbox. Both now hold still
  — the sections stay empty beside "Your sandbox is not running yet", and the
  strip keeps the folder you were in.
  ([#256](https://github.com/quickbeard/codev-code/pull/256))
- **Deleting a sandbox now looks destructive** — **Delete** in a sandbox's menu
  (Settings → Servers) sat in the same colour as Reset and Mount project. It is
  now red, matching ordinary and WSL servers.
  ([#256](https://github.com/quickbeard/codev-code/pull/256))
- **A new sandbox's project no longer flashes "workspace"** — a sandbox's
  project folder is mounted inside the guest at a fixed path, and until the
  app finished renaming the project after your folder — a round trip through
  the sandbox's server — the sidebar showed that guest path's name,
  "workspace", instead. The app already knows which folder each guest path
  came from, so an unnamed sandbox project now shows the real folder name from
  the first moment; the rename still happens underneath and any name you set
  yourself still wins.
  ([#258](https://github.com/quickbeard/codev-code/pull/258))
- **Deleting a sandbox now asks for confirmation and spells out what is lost**
  — Delete in a sandbox's menu acted immediately, and it is nothing like
  removing an ordinary server entry: it erases the sandbox's disk, taking
  every session, terminal, and file created inside it permanently. A dialog
  now states exactly that before anything happens — and clarifies that folders
  mounted from this computer are not deleted, the sandbox just loses access to
  them.
  ([#255](https://github.com/quickbeard/codev-code/pull/255))
- **Removing a WSL server asks for confirmation and forgets its projects** —
  the same treatment as sandboxes, adapted to what actually happens: removing
  a WSL server deletes nothing — the distribution, its files and its sessions
  stay on this computer, and it can be added back at any time — but the app
  now says so before removing it, and clears the server's remembered projects
  and recently closed folders so adding the distribution back starts with a
  clean list instead of inheriting its previous life.
  ([#257](https://github.com/quickbeard/codev-code/pull/257))
- **A recreated sandbox no longer inherits its predecessor's projects** —
  deleting a sandbox left its project list behind, keyed by the sandbox's
  name, so creating a new sandbox with the same name brought back every old
  project — including folders the new sandbox has never mounted — and could
  silently skip listing a genuinely mounted folder because a folder at the
  same path had been closed in the old sandbox's life. Deleting a sandbox now
  clears its remembered projects, last-selected project, and recently closed
  folders, so a same-named successor starts clean.
  ([#255](https://github.com/quickbeard/codev-code/pull/255))
- **The Mount project dialog can no longer silently unmount everything** —
  opened moments after launch, before the sandbox state had loaded, the dialog
  showed the mounted folders as an empty list: the list was captured once when
  the dialog opened and never updated, so it stayed empty even after the state
  arrived a beat later. Saving from that dialog then wrote the empty list back,
  quietly unmounting every extra folder — while their projects stayed in the
  sidebar, still looking mounted. The dialog now waits for the sandbox's state
  before it builds the folder list.
  ([#254](https://github.com/quickbeard/codev-code/pull/254))
- **The Work sidebar's folder button now mounts a folder into the sandbox** —
  the button next to **Projects** on the Work side used to open a directory
  picker over the sandbox's own filesystem, the same "Add project" it is on
  Code — where folders reach a sandbox by being mounted, not picked. It now
  opens the mount dialog for the sandbox, the same one as the server's menu
  item in Settings, which is itself renamed from **Folders...** to **Mount
  project** to match. The dialog's title follows suit (it was **Sandbox
  folders**), and its intro line no longer warns that the agent edits mounted
  files without asking. Code keeps the existing Add project behavior.
  ([#254](https://github.com/quickbeard/codev-code/pull/254))
- **First-run setup on the desktop app** — with no AI provider configured, the
  desktop app now opens a setup dialog that cannot be dismissed until a
  provider exists, offering the same three paths as the CLI's `codev
configure`: **Login with SSO** (sign in with your CoDev account in the
  browser — with a paste-the-link fallback for machines the browser cannot
  reach — then pick a default model), **Custom provider** (an OpenAI-compatible
  endpoint), or **Connect provider** (Anthropic, OpenAI, and others). The gate
  applies to the local server only; escaping any sub-flow returns to it, and
  finishing setup in another window (or in the CLI) closes it automatically.
  ([#238](https://github.com/quickbeard/codev-code/pull/238))
- **Sandboxes offer every model your gateway does** — a sandbox was built from
  the single model recorded when you signed in, so **Work** offered one model
  while **Code** offered the whole list. Each sandbox now asks the gateway for
  the full list when it starts, so the two sides match. The answer is reused
  across sandboxes and only looked up again after you sign in again, and a
  gateway that cannot be reached costs a shorter model list rather than a
  sandbox that will not start.
  ([#253](https://github.com/quickbeard/codev-code/pull/253))
- **Signing in now reaches your sandboxes too** — a sandbox is handed its model
  provider when it starts, so signing in afterwards left **Work** with no model
  at all while **Code** had the one you just picked, and the only way to fix it
  was stopping and starting the sandbox by hand. Finishing setup now restarts
  the sandboxes that are up, so the model you chose is there in Work as well.
  Only sandboxes that are running are touched, and nothing is interrupted:
  setup is only offered while no provider is configured, so those sandboxes had
  no model to work with either.
  ([#238](https://github.com/quickbeard/codev-code/pull/238))
- **Upstream's hosted providers are no longer offered** — the OpenCode Zen
  free models and OpenCode Go no longer appear anywhere in the desktop or web
  UI (model pickers, connect dialog, settings), and a fresh install no longer
  silently chats against them: with nothing configured there is now no model
  to pick until a provider is set up.
  ([#238](https://github.com/quickbeard/codev-code/pull/238))
- **Selecting a folder no longer lands on "This session cannot be found"** —
  the app remembers the session you were last in for each folder of a sandbox,
  and it kept sending you there after the session itself was gone: resetting a
  sandbox re-clones its disk and takes every session with it, and a session can
  be deleted from anywhere, but the record and the tab both stay behind.
  Selecting that folder then opened an error page whose only offer was closing
  the tab, every single time. Every candidate is now checked against the
  sandbox first, and a folder whose remembered session and open tabs have all
  gone stale falls back to the session it was most recently worked in — and
  only to a fresh new session when the folder genuinely has none. Switching
  between **Code** and **Work** goes through the same check. A session that is
  merely unreachable for a moment still keeps its place; only one the server
  says is gone is passed over.
  ([#252](https://github.com/quickbeard/codev-code/pull/252))
- **Deleting a server now looks destructive** — **Delete** in a server's menu
  sat in the same colour as Edit and Set as default, giving the one
  irreversible action in the menu no more weight than the rest. It is now red,
  matching Delete in a session's menu, for both ordinary servers and WSL ones.
  ([#251](https://github.com/quickbeard/codev-code/pull/251))
- **Closing a folder on Work now actually closes it** — closing a mounted
  folder from a **Work** project's menu removed it from the list and then put
  it straight back, so there was no way to get a folder off the list at all.
  Two separate causes, both fixed: the close was recorded in two steps and the
  app reacted to the moment in between, and a folder you had never started a
  session in was not recognised as one you had closed.
  ([#251](https://github.com/quickbeard/codev-code/pull/251))
- **Each folder in a sandbox now has its own session tabs** — a sandbox can
  mount several folders, but all of their sessions shared one tab strip on the
  **Work** side, so working in two folders meant reading past the other one's
  tabs. Every folder of every sandbox now keeps its own tabs, including the
  project folder the sandbox was created with. Clicking a folder in the sidebar
  takes you back to the session you were last in there — or to that folder's
  draft, or to one of its open tabs, and only to a fresh new session when the
  folder has nothing open at all. Tab shortcuts (`Ctrl`/`Cmd` +
  number, next/previous tab, close tab) act within the folder you are looking
  at, so closing the last tab in a folder no longer drops you into an unrelated
  one. Two folders that happen to have the same name stay separate, and so does
  the same folder mounted into two different sandboxes. **The Work strip now
  shows one sandbox at a time**: while you are in one sandbox's folder, another
  sandbox's tabs are not in the strip — selecting that sandbox brings them back.
  Existing tabs keep their place; anything the app cannot immediately match to a
  folder stays visible in that sandbox until it can. Code is unchanged.
  ([#239](https://github.com/quickbeard/codev-code/pull/239))
- **Adding a folder to a sandbox no longer freezes the app** — mounting a new
  folder on a sandbox you had a session open on locked the window up entirely:
  no clicks, no typing, force quit the only way out. Applying a mount restarts
  the sandbox, and while it was down the app kept closing the session's tab and
  immediately reopening it, thousands of times a second, which left it too busy
  to notice the sandbox had come back. Any sandbox restart was affected, not
  only mounting a folder.
  ([#247](https://github.com/quickbeard/codev-code/pull/247))
- **Your sandbox tabs survive a sandbox restart** — a sandbox that restarts —
  to apply a folder you just mounted, or because you stopped and started it —
  is away for a second or two, and every open tab belonging to it was closed
  and its state thrown out: the prompt you had typed, your terminal, where you
  were scrolled. Tabs now belong to a sandbox for as long as the sandbox
  exists, not for as long as it is running, so they sit through the restart
  with everything you had in them and pick up where they were. Only deleting
  the sandbox closes its tabs. The session itself says **Waiting for this
  server** while the sandbox is away — including when you open one of its tabs
  with the sandbox stopped, which used to claim the session could not be found
  — and returns on its own, with no click needed, once the sandbox is back.
  ([#247](https://github.com/quickbeard/codev-code/pull/247))
- **Switching to Work with no sandbox explains itself** — clicking **Work**
  before you have a sandbox opens the Add sandbox dialog, which was a dialog
  you did not ask for with nothing to say about why it appeared. It now leads
  with the reason: Work requires a sandbox environment to run sessions.
  Reaching the same dialog deliberately, from Settings, is unchanged.
  ([#246](https://github.com/quickbeard/codev-code/pull/246))
- **The CPU and memory fields explain themselves** — the Add sandbox dialog
  offered two unlabelled optional boxes with no hint of what a sandbox gets if
  you leave them empty, and the memory box ran past the edge of the dialog.
  They now sit side by side within the dialog, show their defaults (4 CPUs and
  4 GB), and say what they control and how high you can go. The dialog also
  drops two lines that were not earning their space. The fields appear
  only on macOS, where each sandbox is its own virtual machine and the limits
  actually apply.
  ([#245](https://github.com/quickbeard/codev-code/pull/245))
- **Deleting a sandbox no longer breaks the app** — deleting a sandbox while
  one of its sessions was open could take the whole window down to the
  "Something went wrong" screen, and because the app reopens whatever you were
  last looking at, relaunching landed straight back on it. The app now returns
  to the home screen when the thing a route points at is gone, so a deleted
  sandbox (or any removed server) closes cleanly and a stale link cannot
  wedge the app on startup.
  ([#244](https://github.com/quickbeard/codev-code/pull/244))
- **"Waiting for another sandbox" no longer flashes when nothing is waiting** —
  a create, reset, or delete with nothing queued ahead of it briefly announced
  itself as waiting for another sandbox before starting.
  ([#244](https://github.com/quickbeard/codev-code/pull/244))
- **A sandbox can be created from an image file you already have** — creating
  a sandbox always downloaded its environment, which is well over a gigabyte
  and impossible on a machine with no route to the internet. **Add sandbox**
  now has an optional **Sandbox image** field: leave it empty and the right
  image is downloaded as before, or choose a file you already have — one built
  in-house, or one a colleague copied to you. The file is checked as soon as
  you choose it, and the dialog says plainly what is wrong when it cannot be
  used: it is not a sandbox image at all, it is an image for a different
  operating system (a macOS image on Windows, say), or it is built for a
  different kind of processor (an Intel image on an Apple-silicon Mac). The
  file is read where it sits rather than copied, and it is remembered, so
  resetting the sandbox rebuilds it from the same file.
  ([#243](https://github.com/quickbeard/codev-code/pull/243))
- **The sandbox name is checked as you type** — a name that was already taken,
  or too long for the environments it names, was only rejected once creation
  had started, which on a fresh machine meant waiting out a large download
  first. Duplicate names, over-long names, and characters that are unsafe in a
  Windows distribution or a folder name are now caught in the dialog, with a
  message saying what to change.
  ([#243](https://github.com/quickbeard/codev-code/pull/243))
- **The office skills now work inside a sandbox** — the document skills
  (Word, Excel, PowerPoint, PDF) were installed into the sandbox image, but
  several pieces they depend on were not, so they failed once you actually
  used them. LibreOffice was installed in a state where it could not start at
  all, which broke every document conversion. The .NET packages the Word skill
  compiles against were absent, and a sandbox has no route to the internet to
  fetch them, so that skill could not run. The browser the PDF skill uses to
  render covers was missing entirely. All three now ship in the image, and the
  image build refuses to finish if LibreOffice cannot convert a document, so
  this class of breakage cannot reach you again. The skills also now match the
  versions they were tested against — LibreOffice 26.2.5, pandoc 3.10.1, .NET
  8.0.423 and a fixed set of Python packages — instead of whichever versions
  the build happened to pick up. **Requires the updated sandbox image**: use a
  sandbox's **Reset** button to pick it up. Sandboxes are noticeably larger to
  download as a result.
  ([#242](https://github.com/quickbeard/codev-code/pull/242),
  [#278](https://github.com/quickbeard/codev-code/pull/278))
- **Sandboxes can be stopped** — a sandbox ran from the moment the app started
  until it was deleted, and every sandbox on the machine booted at launch, so
  three sandboxes meant three virtual machines holding memory and CPU whether
  or not any work was happening in them. Each sandbox now has a **Stop** entry
  in its menu (Settings → Servers), which shuts its environment down; files on
  its disk are kept, and running terminals and in-flight work stop. A stopped
  sandbox stays stopped when the app is relaunched, so a machine only runs the
  sandboxes you actually want running. **Start** in the same menu brings it
  back, and resetting a stopped sandbox rebuilds it without starting it.
  ([#241](https://github.com/quickbeard/codev-code/pull/241))
- **Working on one sandbox no longer cancels another one's work** — creating,
  resetting, and deleting a sandbox all ran as a single operation with no
  regard for which sandbox they belonged to, so starting one cancelled
  whichever was already running. Deleting a sandbox part-way through another
  sandbox's image download silently abandoned that download, and the half-built
  sandbox was never created — with no error to say why. These operations now
  queue: each one runs in turn and finishes. A sandbox waiting its turn says
  so, and cancelling it (or the **Cancel** button in the Add sandbox dialog)
  still takes effect immediately without disturbing whatever is running.
  ([#241](https://github.com/quickbeard/codev-code/pull/241))
- **A stalling disk can no longer freeze the app** — saving any setting
  (window layout, server list, sandbox folders) used to write to disk
  synchronously on the app's main thread. If the operating system's disk
  journal stalled at that moment — observed on a machine whose NVMe drive
  dropped a write during a power-state transition — the entire app froze
  beyond even quitting, and had to be killed. Settings now save in the
  background: the app stays responsive through a disk stall and the save
  lands when the disk recovers. On quit and relaunch, pending saves get a
  bounded window to finish so a wedged disk cannot hang shutdown either.
  ([#237](https://github.com/quickbeard/codev-code/pull/237))
- **Sandboxes can mount more folders after creation** — a sandbox used to be
  locked to the one project folder chosen when it was created. Each sandbox
  now has a **Folders…** entry in its menu (Settings → Servers) to mount
  additional folders from this computer and remove them again; the original
  project folder stays fixed. Every mounted folder appears as its own project
  on the sandbox, and mounts stay read-write. On Windows changes apply
  immediately; on macOS and Linux saving restarts the sandbox — files on its
  disk are kept, but running terminals and in-flight work stop.
  **On macOS this requires the updated sandbox image** — if a folder does not
  appear inside the sandbox after saving, use the sandbox's **Reset** button
  to pick the new image up.
  ([#233](https://github.com/quickbeard/codev-code/pull/233),
  [#235](https://github.com/quickbeard/codev-code/pull/235),
  [#236](https://github.com/quickbeard/codev-code/pull/236))
- **The desktop app is now called "CoDev"** — the app spans Work alongside
  Code, so the "Code" suffix no longer described it. The installed app on
  macOS, Windows, and Linux, the window title, menus, dialogs, and all in-app
  text now say "CoDev" (dev and beta builds: "CoDev Dev" / "CoDev Beta").
  Auto-update is unaffected: the update feed, app identifiers, and the
  `codev://` deep-link scheme are unchanged, so existing installs pick up the
  new name with the next update. On macOS an existing install keeps its
  `CoDev Code.app` bundle name on disk (updates replace the app in place);
  fresh installs get `CoDev.app`.
  ([#231](https://github.com/quickbeard/codev-code/pull/231))
- **A project's live updates no longer die with the first view that opened
  it** — the event subscription for a directory was owned by whichever tab or
  view touched that directory first, so closing that one could silently stop
  live updates (new messages, session changes) for every other view of the
  same directory until they were all closed and reopened. The subscription now
  lives as long as anything is using it.
  ([#232](https://github.com/quickbeard/codev-code/pull/232))
- **Debug logs now capture what the app actually reported** — renderer log
  lines with structured data reached the dev terminal and the exported debug
  bundle as `[object Object]`; they now carry the data. A connection blip
  while a server restarts (a sandbox reset, the app relaunching its server) no
  longer logs an error — only a connection that keeps failing does — and two
  harmless browser notices no longer show up as errors in the dev terminal.
  ([#232](https://github.com/quickbeard/codev-code/pull/232))
- **New sessions show up in Recents right away** — starting a session left the
  sidebar's Recents list unchanged; the session only appeared once something
  made that list reload, which is why switching between Code and Work and back
  brought it in. The list now updates as sessions are created, and a session's
  title lands in it as soon as the model picks one instead of waiting for the
  next reload. This was most obvious in Work, where there is less to nudge the
  list into reloading, but Code was affected the same way.
  ([#229](https://github.com/quickbeard/codev-code/pull/229))
- **Windows sandboxes are now firewalled** — on macOS and Linux the sandbox
  guest has no network device at all, but a WSL guest shares Windows' network,
  so a Windows sandbox could previously reach the internet directly. The
  sandbox's processes are now confined by a firewall inside the guest: they
  can reach the sandbox's own server and the desktop app's model-traffic
  relay, and nothing else — connections anywhere else fail immediately, and
  other WSL distributions on the machine are unaffected. The firewall is
  mandatory: a sandbox that cannot set it up refuses to start rather than run
  open. **Requires the updated sandbox image** — after updating, use a
  sandbox's **Reset** button to pick it up; a sandbox still on the old image
  fails to start with "nft is missing from the guest image".
  ([#227](https://github.com/quickbeard/codev-code/pull/227))
- **Two Windows sandboxes no longer cross their model traffic** — every WSL
  sandbox parked its in-guest relay on the same port, but all WSL
  distributions share one loopback, so with two sandboxes running the second
  relay silently failed to bind and the second sandbox's model requests landed
  on the first sandbox's relay (and were rejected there). Each sandbox now
  gets its own relay port. macOS and Linux sandboxes were never affected —
  their guests do not share a loopback.
  ([#228](https://github.com/quickbeard/codev-code/pull/228))
- **Chat now works inside Windows sandboxes** — every model request from a WSL
  sandbox failed with `Cannot connect to API: other side closed` and retried
  forever. The guest-side bridge that relays model traffic to the desktop app
  got its target address through `wsl.exe`'s command line, which corrupts
  quoted spaces, so the bridge dialed an empty host. The sandbox boot script
  now reaches the guest over stdin instead of the command line, and the bridge
  waits for the guest network on a cold start instead of grabbing whatever the
  route table says first.
  ([#226](https://github.com/quickbeard/codev-code/pull/226))
- **Code and Work** — the sidebar now opens on two tabs. **Code** is your
  machine: the local server, plus any WSL, remote or SSH servers you have
  added. **Work** is your sandboxes. Each side keeps its own projects, pinned
  and recent sessions, and its own open session tabs, so a sandbox session
  never appears while you are working locally and vice versa. Clicking a tab
  returns you to the session you were last in on that side rather than opening
  a blank new session; with no history it falls back to a new session, and to
  the home screen when that side has nothing to open yet. Switching to Work
  with no sandbox yet offers to create one — cancelling leaves you on Code —
  and deleting your last sandbox returns you to Code rather than leaving you
  on an empty Work side.
  The **Home** button has been removed from the titlebar: it opened a new
  session rather than a home screen, which is what the tabs now decide. The
  recent-sessions screen is still one click away behind the search button and
  the sidebar's **View all**.
  ([#225](https://github.com/quickbeard/codev-code/pull/225))
- **The desktop app now identifies itself as CoDev to your operating system** —
  its application id changed from `ai.opencode.desktop` to `ai.codev.desktop`,
  its deep links from `opencode://` to `codev://`, and its Linux packages from
  `opencode` to `codev`. **This is a clean break with no migration**: the app
  stores everything under a directory named after its id, so settings, session
  history, the server list, sandboxes and the downloaded sandbox image do not
  carry over — the old directory is left untouched under `ai.opencode.desktop*`
  in your application data folder and can be deleted by hand. Any existing
  `opencode://` link stops working, and an installed build will not update
  across the rename: install the new one and remove the old.
  ([#224](https://github.com/quickbeard/codev-code/pull/224))
- **A sandbox's project is named after its folder** — inside a sandbox your
  folder is mounted at a fixed path, so every sandbox showed the same
  meaningless **workspace** label in the sidebar, tabs and command palette.
  Each sandbox now names its project after the folder it was created with, so
  a sandbox on `~/repos/codev-hub` reads **codev-hub**. Existing sandboxes
  pick the name up on next launch, and a project you renamed yourself is left
  alone.
  ([#223](https://github.com/quickbeard/codev-code/pull/223))
- **The Add sandbox dialog explains the project folder** — the folder is the
  only part of your computer a sandbox can reach, it cannot be changed after
  the sandbox is created, and the agent edits files in it without asking for
  permission. The dialog now says so above the field instead of leaving it to
  be discovered.
  ([#223](https://github.com/quickbeard/codev-code/pull/223))
- **Sandboxes now start on Linux** — every sandbox on Linux failed immediately
  with `Can't mkdir /opt/codev-bridge: Read-only file system`. The guest's
  `/opt` comes from the read-only image, so the sandbox could not create its
  own mount point inside it; the internal bridge directory moved to `/codev-bridge`.
  No image download or re-create is needed — existing sandboxes start as they are.
  ([#218](https://github.com/quickbeard/codev-code/pull/218))
- **New session inside a sandbox now works** — a sandbox had no project of its
  own in the app, so **New session** had nothing to open there and quietly
  started the session on the local server instead: the sandbox looked selected
  while the agent ran on the host. Each sandbox now picks up its project folder
  automatically, as the guest sees it, so a new session on a sandbox runs
  inside the sandbox. Nothing to configure — existing sandboxes pick it up on
  next launch. (You no longer have to find the folder in a directory picker
  that opened on the sandbox's home directory.)
  ([#221](https://github.com/quickbeard/codev-code/pull/221))
- **Removing a sandbox no longer crashes the window** — deleting a sandbox that
  had a session tab open took the whole window down with `Notification server
not found`. Tabs belonging to a removed server are now closed before its
  disk is deleted, and a tab whose server has gone away (removed, restarting,
  or crashed) stops showing its unread and attention markers instead of
  failing — including a tab that is drawn for the first time after its server
  is already gone.
  ([#219](https://github.com/quickbeard/codev-code/pull/219))
- **Sandboxes run the agent as an unprivileged user** — the server inside a
  sandbox no longer runs as root: it drops to the image's ordinary `codev`
  account once the guest has finished mounting, so a sandbox escape has one
  less privilege to work with. Project files, the guest home, and the bundled
  skills all remain fully usable. On macOS this takes effect with the next
  published sandbox image; Windows sandboxes pick it up immediately.
  ([#214](https://github.com/quickbeard/codev-code/pull/214))
- **Per-sandbox CPU and memory limits (macOS)** — the Add sandbox dialog gains
  optional CPUs and Memory fields, applied when the sandbox VM boots; leaving
  them empty keeps the previous defaults (4 CPUs, 4 GB). The fields appear
  only on macOS, where the VM backend can honour them: Windows sandboxes
  follow the VM-global limits in the user's `.wslconfig`, and the Linux
  backend has no per-sandbox limits.
  ([#213](https://github.com/quickbeard/codev-code/pull/213))
- **The sandbox egress broker now requires a per-sandbox secret** — each
  running sandbox gets its own random token, injected into the guest and
  required on every brokered request. Without it the broker on Windows (which
  must listen on TCP so the guest can reach the host) would have been usable
  by any other process able to reach that port, spending the real gateway
  credential the broker attaches on the host side.
  ([#220](https://github.com/quickbeard/codev-code/pull/220))
- **Named egress rules for sandboxes** — administrators can grant sandboxes
  extra brokered destinations beyond the model gateway by creating
  `sandbox-egress.json` in the app's data directory: an object of name →
  upstream URL (for example `{"npm": "https://registry.npmjs.org"}`), each
  reachable inside every sandbox at `http://127.0.0.1:8788/<name>/...`. It
  is an allowlist of named upstreams — there is deliberately no general
  proxy mode — and a malformed file fails the sandbox start with the parse
  error rather than silently granting less than intended.
  ([#212](https://github.com/quickbeard/codev-code/pull/212))
- **Reset now upgrades a sandbox to the current image** — each sandbox
  records which image it was provisioned from. When a new image is
  published, Reset re-provisions from it (previously the only way to pick
  up a new image was deleting and re-creating the sandbox); when the image
  hasn't changed, Reset stays as fast as before. Creating a sandbox over
  stale on-disk state rebuilds it the same way.
  ([#211](https://github.com/quickbeard/codev-code/pull/211))
- **Sandboxes auto-approve permissions** — inside a sandbox, everything the
  agent does is confined to the VM and the one mounted project folder, so
  permission prompts are skipped by default: sandbox projects behave as if
  auto-accept were switched on, which is what lets you hand the sandbox a
  task and walk away. The directory-level auto-accept toggle still works to
  turn it off for a given project, and a project config inside the workspace
  can set stricter rules.
  ([#210](https://github.com/quickbeard/codev-code/pull/210))
- **Sandboxes can now talk to the model gateway** — each running sandbox gets
  a host-side egress broker: the guest (which has no network access of its
  own) reaches exactly one brokered path that forwards to the configured LLM
  gateway, with the real gateway token attached on the host so it never
  enters the sandbox. The upstream call is made with the host's proxy
  settings, PAC scripts, and enterprise trust roots. Sandboxes created
  without a gateway login simply have no egress, as before.
  ([#209](https://github.com/quickbeard/codev-code/pull/209),
  [#215](https://github.com/quickbeard/codev-code/pull/215),
  [#217](https://github.com/quickbeard/codev-code/pull/217))

- **Sandboxes (preview)** — the desktop app can now create isolated sandbox
  servers that run the codev server inside a lightweight VM or container
  (Virtualization.framework on macOS, a managed WSL distribution on Windows,
  bubblewrap on Linux) with the project folder mounted in. Settings → Servers
  gains an **Add sandbox** entry (name + project folder); sandboxes are listed
  beside other servers with start, reset, set-default, and delete actions, and
  a ready sandbox appears in the server list like any other connection. On
  Windows versions below Windows 11 a compatibility warning is shown but
  creation is never blocked. The sandbox image is downloaded on first use.
  ([#196](https://github.com/quickbeard/codev-code/pull/196),
  [#197](https://github.com/quickbeard/codev-code/pull/197),
  [#198](https://github.com/quickbeard/codev-code/pull/198),
  [#199](https://github.com/quickbeard/codev-code/pull/199),
  [#201](https://github.com/quickbeard/codev-code/pull/201),
  [#203](https://github.com/quickbeard/codev-code/pull/203),
  [#204](https://github.com/quickbeard/codev-code/pull/204))

- **Sandbox image downloads survive unstable connections** — the multi-hundred-MB
  sandbox image download now resumes from where it stopped (HTTP range requests)
  when the connection is cut, retrying until it stops making progress instead of
  failing the whole create on the first drop. An interrupted download also
  resumes on the next create attempt rather than starting over, and stale
  partial download files are cleaned up instead of accumulating in the image
  cache.
  ([#208](https://github.com/quickbeard/codev-code/pull/208))

- **Sandbox creation shows progress and can be cancelled** — while the image
  downloads, the Add sandbox dialog shows a progress bar with the downloaded
  and total size in MB, and the Cancel button stays available: cancelling
  aborts the download without registering the sandbox (already-downloaded
  bytes are kept, so the next attempt resumes). The dialog body also gets
  proper horizontal margins.
  ([#208](https://github.com/quickbeard/codev-code/pull/208))

- **WSL setup no longer depends on reaching Microsoft's servers** — on
  Windows, **Install WSL** now downloads a pinned install bundle from the
  CoDev storage host (the one host whitelist-only corporate proxies already
  allow), enables the Virtual Machine Platform feature offline, and installs
  the WSL runtime MSI quietly behind a single elevation prompt; the previous
  `wsl --install` path against Microsoft's servers remains as an automatic
  fallback when the bundle cannot be downloaded. Installing the
  **Ubuntu-24.04** distro likewise imports the bundled image
  (`wsl --install --from-file`) and only falls back to `--web-download` for
  other distros or when the bundle is unavailable. Genuine install failures
  still surface as errors rather than being retried behind a second
  elevation prompt.
  ([#202](https://github.com/quickbeard/codev-code/pull/202))

### Install

- **`npm install -g codev-code` says what went wrong** — when the platform
  binary could not be set up, the install used to end with only "It seems your
  package manager failed to install the right codev CLI package", whether the
  platform package had never been downloaded, the fallback download had failed,
  or the binary had been installed but refused to run (an antivirus or
  application-control policy blocking an executable under `%APPDATA%`, say).
  The message now ends with a **What was tried** list naming each package and
  the exact step that failed, including the binary's own exit code and error
  line. The fallback that fetches the platform package directly when the
  package manager skipped it also works on Windows now: it invoked `npm`
  without a shell, which current Node versions refuse for `npm.cmd`, so on
  Windows it had never actually run. Installs on npm 12, which blocks install
  scripts on global installs by default, are told the `--allow-scripts`
  flag to use when the un-set-up placeholder is run.
  ([#355](https://github.com/quickbeard/codev-code/pull/355))

## 1.18.4-8

### Desktop / Web UI

- **The sidebar is always on screen, and it carries your recent sessions** —
  the Projects list plus Settings and Help used to be a column belonging to the
  home screen, so opening a session left you with no navigation but the tab bar.
  That column is now app chrome: it stays put on every screen, with Settings and
  Help anchored to its bottom and a new **Recents** section between them,
  listing your latest sessions above a **New session** row. Recents grows and
  shrinks with the window and always keeps room for a **View all** row at the
  bottom of the section, so you never have to scroll to reach it; in a window
  too short to fit one whole row, View all is left out entirely rather than
  drawn clipped. **View all** opens the full recent-sessions screen, unchanged
  from today, now framed by the sidebar. The **Recents** header is itself a
  toggle — clicking it folds the section down to just its title, the chevron
  beside it shows which way it is, and the choice is remembered for next launch;
  **New session** stays one click away in the titlebar while it is folded. Above
  Recents sits a **Pinned** section for the sessions you keep coming back to:
  pinning one moves it out of the chronological list into Pinned, where it stays
  put. Pinned is exactly as tall as its rows so Recents keeps its space, scrolls
  rather than growing once you pass five pins, and folds and remembers that
  independently of Recents; its header is there from the start, with nothing
  under it until you pin something. Pins are remembered per server, and deleting
  a session drops its pin. The **View all** screen grows a matching **Pinned**
  group above Today. Below a narrow
  window width the sidebar hides and the home screen keeps its previous stacked
  layout. Two buttons join the titlebar: the leftmost hides and restores
  the sidebar, so a session can have the full window width, and it remembers the
  choice — note that Projects live only in the sidebar, so switching project
  means opening it again — while the second, next to Home, opens the
  recent-sessions list exactly as **View all** does and drops the cursor
  straight into its search field. Neither has a keyboard shortcut, so nothing
  you already press has changed meaning, and **View → Toggle Sidebar** in the
  app menu now works too — it had no effect on this layout before, since the
  command it dispatches was only ever registered by the old one. Every session
  row, in Recents and on **View all**, carries a vertical three-dot button at
  its right edge, appearing on hover, which opens the same menu the ⋯ button
  beside a session title opens: **Pin** (**Unpin** once set), **Rename**,
  **Share…** (only where sharing is enabled), **Archive** and **Delete** — the
  last in red, and without a trailing ellipsis in either menu. Renaming edits
  the row's label in place, Enter saves and Esc cancels, instead of taking you
  into the session first; deleting still asks for confirmation and takes the
  session's children with it; sharing from a row opens the session and its share
  popover, because the share state is not carried by the list. Previously the
  only way to rename, archive or delete was to open the session and use the menu
  next to its title.
  ([#173](https://github.com/quickbeard/codev-code/pull/173),
  [#175](https://github.com/quickbeard/codev-code/pull/175),
  [#179](https://github.com/quickbeard/codev-code/pull/179),
  [#183](https://github.com/quickbeard/codev-code/pull/183),
  [#184](https://github.com/quickbeard/codev-code/pull/184),
  [#185](https://github.com/quickbeard/codev-code/pull/185),
  [#189](https://github.com/quickbeard/codev-code/pull/189))

- **One layout, one theme** — Settings → General carried a **New layout**
  switch and Settings → Appearance a **Theme** picker, both inherited from
  upstream: the first offered a retired interface beside the one this fork
  ships, the second a set of palettes it does not ship at all. Both are gone,
  and neither is merely hidden — a profile that had selected the old layout or
  another theme comes up on the shipped pair instead, with the theme swapped
  before the first frame is drawn so there is no flash of the old palette on
  the way. Light and dark are untouched: they are the **Color scheme** setting,
  which keeps its commands. The `mod+shift+t` theme cycle retires with the
  picker.
  ([#181](https://github.com/quickbeard/codev-code/pull/181))

- **New session goes to the tab you already have open** — a new session tab
  stays open until you send a message in it or close it, so every press of
  **New session** pushed another empty tab identical to the last one into the
  strip. It now goes to the empty tab already open for that project and only
  opens one when there is none — from the sidebar row, the recent-sessions
  screen, a project's **New session** menu entry, the tab strip's **+** and
  `mod+t` alike. That tab also opens at the front of the strip rather than the
  far right, where it could sit scrolled out of view, and it keeps its place
  once the session starts, so sessions accumulate newest-first.
  ([#192](https://github.com/quickbeard/codev-code/pull/192))

- **The desktop app can update itself** — the updater looked for new versions
  in a GitHub repository that has never carried a desktop build and that it
  could not have read if it had, so a check could only ever come back
  empty-handed. It now reads the CoDev storage host the installers are
  actually published to. **Check for Updates…** is no longer macOS-only
  either: it joins the **Help** menu on Windows and Linux, where Settings had
  been the only place to ask.
  ([#195](https://github.com/quickbeard/codev-code/pull/195))

### Agent

- **MiniMax models get a prompt written for their class** — prompt selection
  matches on the model id and had no MiniMax case, so every MiniMax model fell
  through to the generic default, which is written for Claude. They now share
  the prompt used for Kimi, which contains nothing Kimi-specific: it is the one
  for open-weight agentic models, spelling out that tools must be used rather
  than described, encouraging parallel tool calls, giving `<system-reminder>`
  authority, and matching the user's language. Submitted upstream as
  [anomalyco/opencode#41032](https://github.com/anomalyco/opencode/pull/41032),
  and if it lands there, this entry retires.
  ([#166](https://github.com/quickbeard/codev-code/pull/166))

### TUI

- **Compact TODO panel above the prompt** — while the sidebar is hidden and the
  session has unfinished todos, up to 4 items around the active one now render
  directly above the input, with a summary line such as
  `2 of 6 finished · ctrl+b to show full TODO` (or
  `still 6 items in the TODO list · …` before anything is done). The full list
  stays in the sidebar (`ctrl+b`). The prompt-footer hint now reports only
  modified files, since the panel covers todos.
  ([#150](https://github.com/quickbeard/codev-code/pull/150))

- **`ctrl+v` pastes into dialog prompts** — dialog text fields (the API key and
  base URL prompts in `/connect` and the custom-provider and configure flows,
  workspace names, …) previously relied entirely on the terminal performing a
  bracketed paste, which many Windows terminals don't do for `ctrl+v`; the key
  arrived as a plain key event and was silently dropped, making it impossible to
  paste an API key. Dialog prompts now read the clipboard directly on `ctrl+v`
  (configurable as the new `dialog.prompt.paste` keybind), matching what the
  main prompt already did. Terminal-level paste keeps working as before.
  Fixes the upstream report
  [anomalyco/opencode#35258](https://github.com/anomalyco/opencode/issues/35258);
  submitted upstream as
  [anomalyco/opencode#39844](https://github.com/anomalyco/opencode/pull/39844),
  and if it lands there, this entry retires.
  ([#145](https://github.com/quickbeard/codev-code/pull/145))

- **The conversation survives quitting** — on exit the TUI prints the session
  transcript to the terminal scrollback in a compact format: user prompts
  prefixed with `>`, assistant replies as plain text, and tool calls as muted
  one-line summaries like `⏺ Bash(bun test)` (no thinking, no tool output),
  followed by a one-line `Continue  codev -s <id>` resume hint (the logo
  wordmark and session-title banner that used to print on quit are gone). The
  transcript keeps the session's theme colors — text, muted, error (failed
  tool calls), and the markdown styling of assistant replies (headings, bold,
  italic, inline code, code fences, list bullets, links). Also fixes a
  teardown race that could swallow the epilogue entirely.
  ([#134](https://github.com/quickbeard/codev-code/pull/134))

- **Permission mode is always shown, `shift+tab` toggles it, and auto-approve
  asks for consent** — the prompt footer now labels the mode next to the agent
  name: gray `manual` in normal mode, red `auto` when permissions are
  auto-approved (`--auto`, previously a gray `auto` shown only in that mode).
  `shift+tab` cycles between the two, configurable as the new
  `permission_mode_cycle` keybind, and the idle footer advertises it with a
  `shift+tab modes` hint next to `tab agents`. Its former default,
  previous-agent (`agent_cycle_reverse`), is now unbound by default — `tab`
  still cycles agents forward. Turning auto-approve on is no longer silent,
  whether it comes from `--auto` (or its hidden aliases) or from `shift+tab`: a
  confirm dialog warns that permission requests not explicitly denied will be
  approved automatically and that this is dangerous — the word in red, like the
  `auto` badge — and the mode turns on only after you confirm, followed by a
  warning toast restating it in one line. The dialog opens on Cancel, so a
  stray return declines instead of granting it. Consent is remembered for the
  rest of the run, so later toggles are instant; declining or dismissing the
  dialog stays in manual mode.
  ([#131](https://github.com/quickbeard/codev-code/pull/131),
  [#133](https://github.com/quickbeard/codev-code/pull/133))

### Provider setup

- **Custom providers get a name, not an id** — the "Custom provider" flow now
  asks for an optional provider _name_ ("Acme AI Gateway") instead of a raw
  id. The id is slugged from the name (`acme-ai-gateway`, `[a-z0-9-]`, 32
  chars max) and previewed live under the field; the name is written as the
  provider block's display name, so the model picker shows it instead of the
  bare id. Leaving the field empty (or typing something with no usable
  characters) falls back to `ai-gateway` / `AI Gateway`.
  ([#137](https://github.com/quickbeard/codev-code/pull/137))

### CodeGraph

- **`codev codegraph enable` wires the CodeGraph MCP server** — for standalone
  installs that aren't managed by CoDev Hub. It makes the `codegraph` binary
  resolvable (installing `@colbymchenry/codegraph` globally via npm or bun when
  it's missing, or printing the manual install command when neither package
  manager exists), writes the MCP server entry into the global `codev.json(c)`
  with a comment-preserving edit (idempotent, and byte-identical to what CoDev
  Hub and CodeGraph's own installer write, so the writers never fight), and
  offers to index the current project — otherwise you can index any project
  later by running `codegraph init` in the project root directory.
  `codev codegraph disable`
  removes the entry again, leaving other MCP servers untouched.
  CodeGraph itself now recognizes CoDev Code as a first-class install target
  upstream — `codegraph targets add` + `codegraph install --target codev` wires
  a byte-identical entry from the CodeGraph side — proposed as
  [colbymchenry/codegraph#1459](https://github.com/colbymchenry/codegraph/pull/1459);
  `codev codegraph enable` stays the one-step path that also installs the binary
  and offers to index.
  ([#128](https://github.com/quickbeard/codev-code/pull/128))

## 1.18.3-1

### Sessions

- **`Ctrl+C` interrupts a running turn** — while the agent is working, `Ctrl+C`
  aborts it on a single press, alongside the existing double-press `escape`.
  The prompt footer and the home screen tip keep advertising `esc interrupt`.
  With text in the prompt `Ctrl+C` still clears the draft first, and while a
  turn is running it can no longer arm the double-press quit from
  [#51](https://github.com/quickbeard/codev-code/pull/51) — `Ctrl+D`,
  `<leader>q`, and `/exit` still quit immediately. Configurable as the new
  `session_interrupt_now` keybind.
  ([#108](https://github.com/quickbeard/codev-code/pull/108),
  [#109](https://github.com/quickbeard/codev-code/pull/109))

### Sidebar

- **Sidebar always starts closed** — the TUI right sidebar no longer remembers
  its open/closed state across sessions. Previously, toggling it open persisted
  the choice in `kv.json`, so a new session on a wide terminal (>120 columns)
  started with the sidebar open. Now every session starts closed and
  `ctrl+b`/`<leader>b` only affects the current session.
  ([#117](https://github.com/quickbeard/codev-code/pull/117))

- **Editor context moved to the sidebar** — the open editor file and selected
  line range (e.g. `footer.tsx#42-58`) no longer sit in the prompt footer's
  right-side group. They render in the sidebar footer instead, just above the
  `cwd:branch` line, marked with a bullet that is accented while the selection
  is still pending and muted once it has been sent. With the sidebar hidden the
  label is not shown at all.
  ([#110](https://github.com/quickbeard/codev-code/pull/110))

- **Hidden-sidebar hint shows while busy** — the `ctrl+b N todos` hint from
  [#69](https://github.com/quickbeard/codev-code/pull/69) now also renders while
  a turn is running (next to `esc interrupt`), not just when the session is
  idle — todos created mid-turn are visible immediately. It still yields to the
  retry error row.
  ([#107](https://github.com/quickbeard/codev-code/pull/107))

## 1.17.18-2

### App lifecycle

- **Double `Ctrl+C` to quit** — pressing `Ctrl+C` on an empty/unfocused prompt
  shows "Press Ctrl+C again to exit" and only quits on a second press within 2s.
  `Ctrl+D`, `<leader>q`, and `/exit`·`/quit`·`/q` still quit immediately; with
  text in the prompt, `Ctrl+C` still just clears it, and modal question/permission
  prompts keep their single-press cancel behavior. Submitted upstream as
  [anomalyco/opencode#36613](https://github.com/anomalyco/opencode/pull/36613);
  if it lands there, this entry retires.
  ([#51](https://github.com/quickbeard/codev-code/pull/51))

### Sidebar

- **Hidden-sidebar hint** — when the sidebar is hidden but the session has
  active todos or modified files, the prompt footer shows a hint like
  `ctrl+b 3 todos · 5 files` (using your actual `sidebar_toggle` binding) while
  the session is idle, so the sidebar's contents stay discoverable. The
  `sidebar_toggle` default reordered to `"ctrl+b,<leader>b"` so shortcut
  displays (this hint, the sidebar tip) show `ctrl+b` instead of `ctrl+x b`.
  ([#69](https://github.com/quickbeard/codev-code/pull/69))
- **Starts hidden** — the session sidebar's default state flipped from `"auto"`
  to `"hide"`, so it starts hidden regardless of terminal width. Toggling still
  persists the choice as before.
  ([#63](https://github.com/quickbeard/codev-code/pull/63))
- **`ctrl+b` toggles the sidebar** — added as a second default binding for
  `sidebar_toggle` alongside `<leader>b` (tmux/VS Code sidebar muscle memory).
  `ctrl+b`'s former jobs moved to the previously unbound `ctrl+o`
  (`input_move_left`, `session_background`). Under default tmux, `ctrl+b` is the
  prefix and won't reach the app — `<leader>b` still works there.
  ([#60](https://github.com/quickbeard/codev-code/pull/60))
- **Quieter content** — the LSP section is hidden entirely when LSPs are disabled
  (previously an "LSPs are disabled" placeholder), and the `• CoDev <version>`
  brand line is gone; the `cwd:branch` path now sits at the bottom of the sidebar.
  ([#53](https://github.com/quickbeard/codev-code/pull/53))

### Session screen

- **Scrollback-style layout** — the codev logo + tip render top-left as the
  transcript's first entry and the prompt rides directly below the last message,
  instead of a centered banner with a bottom-anchored input and a void between
  them. Once the conversation fills the screen, the prompt pins to the bottom
  and the transcript sticky-scrolls as before; paging up reaches the banner at
  the top of the scrollback.
  ([#55](https://github.com/quickbeard/codev-code/pull/55))
- **Start in a session, not the home screen** — running `codev` lands directly in
  the session layout with a new empty session instead of the home screen. Empty
  leftover sessions are reused (at most one per directory), `session.new`
  (`ctrl+x n`, `/new`, `/clear`) opens a fresh session instead of navigating
  home, and `--continue` skips empty auto-created sessions to land on the last
  real conversation. Also fixed a startup "Unexpected server error" toast caused
  by the route switch fetching the `"dummy"` placeholder session ID.
  ([#48](https://github.com/quickbeard/codev-code/pull/48))

### Prompt

- **Files first in `@` autocomplete** — `@` mention results list files and
  directories before references, agents, and MCP resources in the TUI, the web
  app, and the `codev run` footer. A few rows stay reserved for non-file results
  so they remain reachable without scrolling; Enter accepts the top file match.
  ([#56](https://github.com/quickbeard/codev-code/pull/56))

### Provider setup

- **In-app provider setup** — a first-run setup dialog (also reachable anytime
  via `/configure`, or `codev configure` from the shell) configures a provider
  without the hub, offering three paths. **Login with SSO** runs a PKCE flow
  against the CoDev SSO wrapper (browser handoff plus manual paste-back for
  headless machines, silent refresh on re-runs); the backend then mints the
  gateway key and supplies the gateway URL, you pick a default model from the
  gateway's model list, and the hub-shaped `provider.aigateway` block is written
  to the global `codev.json` while the session and key land in the hub-shared
  `~/.codev/auth.json`, so a hub installed later reuses them. **Custom provider**
  takes a provider id and API key, then an optional OpenAI-compatible base URL:
  with one, the available models are discovered from `/v1/models` and a keyless
  `provider.<id>` block is written to `codev.json` (the key stays in
  `~/.codev/auth.json`, merged in by id); with none, only the credential is
  stored. **Connect provider** opens the built-in provider dialog for Anthropic,
  OpenAI, and 75+ others. The same Custom-provider flow also backs that dialog's
  "Other" entry.
  ([#29](https://github.com/quickbeard/codev-code/pull/29),
  [#75](https://github.com/quickbeard/codev-code/pull/75),
  [#76](https://github.com/quickbeard/codev-code/pull/76))
