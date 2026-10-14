import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import type { AfterPackContext, Configuration } from "electron-builder"

const execFileAsync = promisify(execFile)
const packageDir = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(packageDir, "../..")
const signScript = path.join(rootDir, "script", "sign-windows.ps1")

const metainfoFpm = (appId: string) =>
  `${path.join(packageDir, "resources", `${appId}.metainfo.xml`)}=/usr/share/metainfo/${appId}.metainfo.xml`

async function signWindows(configuration: { path: string }) {
  if (process.platform !== "win32") return
  if (process.env.GITHUB_ACTIONS !== "true") return

  await execFileAsync(
    "pwsh",
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", signScript, configuration.path],
    { cwd: rootDir },
  )
}

// The Virtualization.framework helper for the sandbox vz backend, built by
// scripts/prebuild.ts on macOS. It must carry com.apple.security.virtualization
// — an entitlement the Electron app itself neither has nor needs — so the app
// signing pass cannot cover it: afterSign re-signs it with its own entitlements
// under the same identity, before electron-builder's built-in notarization.
const vmmHelperSource = path.join(rootDir, "packages", "codev-sandbox", "native", "vzhelper", "dist", "codev-vmm")
const vmmEntitlements = path.join(rootDir, "packages", "codev-sandbox", "native", "vzhelper", "vzhelper.entitlements")

async function signVmmHelper(context: AfterPackContext) {
  if (context.electronPlatformName !== "darwin") return
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const helper = path.join(appPath, "Contents", "Resources", "codev-vmm")
  if (!existsSync(helper)) return
  // codesign reports on stderr; reuse whatever identity signed the app so the
  // helper stays notarizable (or ad-hoc in local unsigned builds).
  const report = await execFileAsync("codesign", ["--display", "--verbose=2", appPath])
  const adhoc = report.stderr.includes("Signature=adhoc")
  const identity = adhoc ? "-" : report.stderr.match(/^Authority=(.+)$/m)?.[1]
  if (!identity) throw new Error(`could not determine the signing identity of ${appPath}`)
  await execFileAsync("codesign", [
    "--force",
    "--options",
    "runtime",
    // The timestamp service rejects ad-hoc signatures.
    ...(adhoc ? [] : ["--timestamp"]),
    "--entitlements",
    vmmEntitlements,
    "--sign",
    identity,
    helper,
  ])
}

const channel = (() => {
  const raw = process.env.CODEV_CHANNEL
  if (raw === "dev" || raw === "beta" || raw === "prod") return raw
  return "dev"
})()

const APP_IDS = {
  dev: "ai.codev.desktop.dev",
  beta: "ai.codev.desktop.beta",
  prod: "ai.codev.desktop",
} as const

// The package name electron-builder derives user-visible names from. Per
// channel like appId: one shared value installs every channel over the same
// directory. Matches rpm.packageName, which is the same identity on Linux.
const PACKAGE_NAMES = {
  dev: "codev-dev",
  beta: "codev-beta",
  prod: "codev",
} as const

// Base64 (like packages/codev-brand/src/index.ts) to keep the host out of
// casual greps, not as a secret — the decoded URL ships in every packaged
// build's app-update.yml.
//
// Deliberately unversioned. This is the one URL an installed build ever reads
// (app-update.yml is baked at package time and nothing calls setFeedURL), so a
// version in it would leave that build looking only at its own release folder,
// unable to see any later one. The manifests sit here; the artifacts they name
// live under <version>/, which scripts/stage-release.ts arranges.
const UPDATE_URL = atob("aHR0cHM6Ly9uZXRtaW5kLnZpZXR0ZWwudm4vY29kZXYtc3RvcmFnZS9jb2Rldg==")

// electron-builder bakes this into app-update.yml; the installers are uploaded
// to the bucket by hand, so `generic` (which has no publisher) is the whole
// story on the build side.
const publish = {
  provider: "generic",
  url: process.env.CODEV_UPDATE_URL ?? UPDATE_URL,
  // Required. Without it `detectUpdateChannel` derives the channel from the
  // first semver prerelease component of the app version — "8" for 1.18.4-8 —
  // and electron-builder writes 8.yml/8-mac.yml/8-linux.yml while the app asks
  // for latest.yml (autoUpdater.channel in src/main/updater.ts).
  channel: "latest",
  // MinIO does not serve multipart range requests, which breaks differential
  // downloads. electron-updater hardcodes the same false for its s3 provider
  // (electron-updater/out/providerFactory.js) citing minio/minio#5285, but
  // defaults it to true for generic URLs.
  useMultipleRangeRequest: false,
} as const

const getBase = (appId: string): Configuration => ({
  artifactName: "codev-code-desktop-${os}-${arch}.${ext}",
  directories: {
    output: "dist",
    buildResources: "resources",
  },
  extraMetadata: {
    // package.json `name` stays "@opencode-ai/desktop" — internal package ids
    // are deliberately not renamed — but electron-builder does not treat it as
    // internal. appInfo.sanitizedName strips the slash to "@opencode-aidesktop"
    // and that string reaches the user as the updater cache directory
    // ("<name>-updater", baked into app-update.yml on every platform).
    // Overriding the name here rebrands it without renaming the workspace
    // package.
    //
    // It no longer names the Windows install directory too. That is
    // getWindowsInstallationDirName(appInfo, !oneClick || isPerMachine), which
    // falls back to sanitizedName only for a one-click per-user install; this
    // installer is assisted, so the default directory is productFilename
    // ("CoDev") — and the user can change it anyway.
    //
    // It also feeds the Debian package name when deb.packageName is
    // unset, but that one was never wrong: fpm downcases and hyphenates what it
    // is given, so those packages already built as codev/codev-beta/codev-dev.
    name: PACKAGE_NAMES[channel],
    // Linux launchers are .desktop files, so this is the desktop file name,
    // not just the app id. For prod, app id "ai.codev.desktop" becomes
    // "ai.codev.desktop.desktop".
    // https://developer.gnome.org/documentation/guidelines/maintainer/integrating.html
    // https://www.electron.build/docs/linux/
    desktopName: `${appId}.desktop`,
  },
  files: ["out/**/*", "resources/**/*", "!resources/opencode-cli*"],
  extraResources: [
    ...(channel === "dev"
      ? [
          {
            from: "resources/",
            to: "",
            filter: ["opencode-cli*"],
          },
        ]
      : []),
    {
      from: "native/",
      to: "native/",
      filter: ["index.js", "index.d.ts", "build/Release/mac_window.node", "swift-build/**"],
    },
    // The sandbox providers (@codev/sandbox) mount a real dist/node directory
    // into the guest, which the server copy inlined into the main bundle via
    // virtual:codev-server cannot provide. The sourcemap is excluded: it is
    // larger than the bundle itself and the guest never reads it.
    {
      from: "../opencode/dist/node",
      to: "server-bundle",
      filter: ["node.js", "*.wasm"],
    },
  ],
  afterSign: signVmmHelper,
  mac: {
    category: "public.app-category.developer-tools",
    icon: `resources/icons/icon.icns`,
    // Merged with the global extraResources. The helper is a universal binary
    // (prebuild builds it with --universal), so `--universal` packaging copies
    // one already-fat Mach-O through instead of tripping the identical-file
    // check that x64ArchFiles below works around for the node_modules ones.
    extraResources: [
      {
        from: vmmHelperSource,
        to: "codev-vmm",
      },
    ],
    // Everything under the unpacked node_modules is a prebuilt binary shipped
    // for all platforms — node-pty (including its extension-less spawn-helper),
    // @parcel/watcher, msgpackr-extract — not a per-arch build output, so the
    // x64 and arm64 packages hold byte-identical copies. @electron/universal
    // reads a Mach-O file that is the same in both as a mistake and refuses to
    // merge unless told otherwise, which blocked `--universal` outright. Each
    // package picks its own binary from process.platform/process.arch at run
    // time. Scoped to the directory rather than to `*.node`: eight Mach-O files
    // trip the check and two of them have no extension.
    x64ArchFiles: "**/app.asar.unpacked/node_modules/**",
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: "resources/entitlements.plist",
    entitlementsInherit: "resources/entitlements.plist",
    notarize: true,
    target: ["dmg", "zip"],
  },
  dmg: {
    sign: true,
  },
  protocols: {
    name: "CoDev",
    schemes: ["codev"],
  },
  win: {
    icon: `resources/icons/icon.ico`,
    signtoolOptions: {
      sign: signWindows,
    },
    target: ["nsis"],
    verifyUpdateCodeSignature: false,
  },
  nsis: {
    // Assisted rather than one-click, so the user can accept the default
    // location or pick their own: allowToChangeInstallationDirectory adds the
    // directory page, and electron-builder rejects it outright when oneClick
    // is true. The wizard is install mode → directory → progress → finish;
    // both the directory and license pages carry skipPageIfUpdated, and
    // updates run with /S anyway (src/main/updater.ts), so a reinstall never
    // re-asks.
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    // Still per-user by default. Assisted installers always show the install
    // mode page (it is suppressed only by perMachine: true), so a user can
    // choose all-users from it and take the UAC prompt; nothing here forces
    // that on everyone. See the Windows install location notes in
    // DIVERGENCES.md for why per-user is the default.
    perMachine: false,
    // Just the product name in Apps & Features. The default is
    // "${productName} ${version}", which is the only place Windows shows a
    // version twice — the list already has a Version column, fed by the
    // DisplayVersion value the installer writes separately, so the suffix is
    // duplication that also goes stale-looking between releases.
    uninstallDisplayName: "${productName}",
    // The price of resources/installer.nsh overriding a built-in string.
    // Redefining a LangString is the only hook there is, and NSIS answers it
    // with "warning 6030: LangString ... set multiple times, wasting space" —
    // 26 of them, one per bundled language — which makensis's default -WX
    // turns into a failed build.
    //
    // Nothing else warned before the override (this build was clean under -WX),
    // so no existing warning is being hidden. But note what dropping the flag
    // costs: checkMakensisOutput only rethrows on "Error:" lines and never
    // prints makensis output on a successful run, so a NEW warning becomes
    // both non-fatal and invisible. To audit for one, flip this back to true
    // and rebuild — every warning then fails the build and is printed.
    warningsAsErrors: false,
    installerIcon: `resources/icons/icon.ico`,
    // No installerHeaderIcon: electron-builder reads it only for one-click
    // installers. The assisted wizard takes installerHeader/installerSidebar
    // bitmaps instead, and falls back to the stock NSIS sidebar without them.
  },
  linux: {
    icon: `resources/icons`,
    category: "Development",
    executableName: appId,
    desktop: {
      entry: {
        // Match the installed .desktop file and hicolor icon basename so
        // Linux shells can associate the running Electron window with its launcher.
        StartupWMClass: appId,
      },
    },
    target: ["AppImage", "deb", "rpm"],
  },
})

function getConfig() {
  const appId = APP_IDS[channel]
  const base = getBase(appId)

  switch (channel) {
    case "dev": {
      return {
        ...base,
        appId,
        productName: "CoDev Dev",
        deb: { fpm: [metainfoFpm(appId)] },
        rpm: { packageName: PACKAGE_NAMES.dev, fpm: [metainfoFpm(appId)] },
      }
    }
    case "beta": {
      return {
        ...base,
        appId,
        productName: "CoDev Beta",
        protocols: { name: "CoDev Beta", schemes: ["codev"] },
        // The fork ships no beta installers, but UPDATER_ENABLED covers this
        // channel, and a build with no publish config gets no app-update.yml at
        // all — every check would fail with ENOENT. Sharing prod's feed keeps
        // the unused channel functional rather than broken.
        publish,
        deb: { fpm: [metainfoFpm(appId)] },
        rpm: { packageName: PACKAGE_NAMES.beta, fpm: [metainfoFpm(appId)] },
      }
    }
    case "prod": {
      return {
        ...base,
        appId,
        productName: "CoDev",
        protocols: { name: "CoDev", schemes: ["codev"] },
        publish,
        deb: { fpm: [metainfoFpm(appId)] },
        rpm: { packageName: PACKAGE_NAMES.prod, fpm: [metainfoFpm(appId)] },
      }
    }
  }
}

export default getConfig()
