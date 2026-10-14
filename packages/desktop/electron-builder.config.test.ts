import { expect, test } from "bun:test"
import { createRequire } from "node:module"
import path from "node:path"
import type { Configuration } from "electron-builder"
import type { GenericServerOptions } from "builder-util-runtime"
import { GenericProvider } from "electron-updater/out/providers/GenericProvider"

const channels = [
  { channel: "dev", appId: "ai.codev.desktop.dev", packageName: "codev-dev" },
  { channel: "beta", appId: "ai.codev.desktop.beta", packageName: "codev-beta" },
  { channel: "prod", appId: "ai.codev.desktop", packageName: "codev" },
] as const

for (const channel of channels) {
  test(`uses one Linux desktop identity for ${channel.channel}`, async () => {
    const previous = process.env.CODEV_CHANNEL
    process.env.CODEV_CHANNEL = channel.channel

    const module = await import(`./electron-builder.config.ts?channel=${channel.channel}`)
    const config = module.default as Configuration

    if (previous === undefined) delete process.env.CODEV_CHANNEL
    else process.env.CODEV_CHANNEL = previous

    expect(config.appId).toBe(channel.appId)
    expect(config.extraMetadata?.desktopName).toBe(`${channel.appId}.desktop`)
    expect(config.linux?.executableName).toBe(channel.appId)
    expect(config.linux?.desktop?.entry?.StartupWMClass).toBe(channel.appId)
    expect(config.rpm?.packageName).toBe(channel.packageName)
    expect(config.deb?.fpm).toContainEqual(expect.stringContaining(`/usr/share/metainfo/${channel.appId}.metainfo.xml`))
    expect(config.rpm?.fpm).toContainEqual(expect.stringContaining(`/usr/share/metainfo/${channel.appId}.metainfo.xml`))
  })
}

// electron-builder derives the updater cache directory (<name>-updater, baked
// into app-update.yml) from package.json `name`, not from productName. Left
// alone that is "@opencode-aidesktop" — the upstream package id, on screen. It
// has to be per channel, or dev/beta/prod share one cache. The install
// directory used to come from here too; it is productFilename now that the
// installer is assisted, which the nsis test below pins.
for (const channel of channels) {
  test(`brands the updater cache directory for ${channel.channel}`, async () => {
    const previous = process.env.CODEV_CHANNEL
    process.env.CODEV_CHANNEL = channel.channel

    const module = await import(`./electron-builder.config.ts?metadata=${channel.channel}`)
    const config = module.default as Configuration

    if (previous === undefined) delete process.env.CODEV_CHANNEL
    else process.env.CODEV_CHANNEL = previous

    expect(config.extraMetadata?.name).toBe(channel.packageName)
    expect(config.extraMetadata?.name).not.toInclude("opencode")
  })
}

// The installer offers the default location or one the user browses to. That
// needs an assisted installer: electron-builder throws
// "allowToChangeInstallationDirectory makes sense only for assisted installer"
// when it is set with oneClick, and oneClick alone drops the directory page
// silently. perMachine stays false so the default is still a per-user install
// that needs no admin rights and updates without a UAC prompt.
test("lets the user choose the install location", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "prod"

  const module = await import("./electron-builder.config.ts?nsis=prod")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  expect(config.nsis?.oneClick).toBe(false)
  expect(config.nsis?.allowToChangeInstallationDirectory).toBe(true)
  expect(config.nsis?.perMachine).toBe(false)
})

// Apps & Features shows DisplayName, which electron-builder defaults to
// "${productName} ${version}". That list already has its own Version column,
// fed by the DisplayVersion the installer writes separately, so the default
// prints the version twice.
test("keeps the version out of the Apps & Features name", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "prod"

  const module = await import("./electron-builder.config.ts?uninstall=prod")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  expect(config.nsis?.uninstallDisplayName).toBe("${productName}")
  expect(config.nsis?.uninstallDisplayName).not.toInclude("version")
})

// resources/installer.nsh blanks the install-mode page's description line by
// redefining a LangString, which NSIS reports as warning 6030 — fatal under
// makensis's default -WX. The two have to travel together: without the
// override the flag is a needless loss of a safety net, and without the flag
// the override fails the build outright.
test("permits the LangString override it depends on", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "prod"

  const module = await import("./electron-builder.config.ts?warnings=prod")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  expect(config.nsis?.warningsAsErrors).toBe(false)
  expect(await Bun.file(new URL("./resources/installer.nsh", import.meta.url)).exists()).toBe(true)
})

// The override has to cover every language electron-builder bundles: the
// string is emitted once per language, so an English-only override would leave
// the other 25 showing it. Pin that against app-builder-lib's own list rather
// than a hardcoded count, so a language added upstream fails here instead of
// silently reintroducing the line for its users.
test("blanks the install-mode description in every bundled language", async () => {
  // Resolved through electron-builder rather than declared: app-builder-lib is
  // its internals, already in the tree, and promoting it to a direct
  // devDependency re-hoists the whole lockfile — it pins older @electron/get,
  // env-paths and friends, which would displace the versions electron itself
  // resolves. Not a trade worth making for one import in one test.
  const nodeRequire = createRequire(import.meta.url)
  const { bundledLanguages, lcid } = nodeRequire(
    nodeRequire.resolve("app-builder-lib/out/util/langs.js", { paths: [nodeRequire.resolve("electron-builder")] }),
  )
  const script = await Bun.file(new URL("./resources/installer.nsh", import.meta.url)).text()

  const covered = new Set(
    script
      .split("\n")
      .map((line) => /^LangString\s+freshInstallForCurrent\s+(\d+)\s+""\s*$/.exec(line)?.[1])
      .filter((id) => id !== undefined),
  )

  expect([...bundledLanguages].filter((lang) => !covered.has(String(lcid[lang])))).toEqual([])
  expect(covered.size).toBe(bundledLanguages.length)
})

// The scheme the OS hands back to us on a deep link. It is registered here and
// consumed by app.setAsDefaultProtocolClient plus parseUrl in the renderer's
// deep-links module: all three have to agree or the link opens nothing.
for (const channel of channels) {
  test(`registers the codev deep-link scheme for ${channel.channel}`, async () => {
    const previous = process.env.CODEV_CHANNEL
    process.env.CODEV_CHANNEL = channel.channel

    const module = await import(`./electron-builder.config.ts?scheme=${channel.channel}`)
    const config = module.default as Configuration

    if (previous === undefined) delete process.env.CODEV_CHANNEL
    else process.env.CODEV_CHANNEL = previous

    const protocols = config.protocols as { schemes: string[] }
    expect(protocols.schemes).toEqual(["codev"])
  })
}

for (const channel of ["beta", "prod"] as const) {
  test(`points ${channel} at the bucket update feed`, async () => {
    const previous = process.env.CODEV_CHANNEL
    process.env.CODEV_CHANNEL = channel

    const module = await import(`./electron-builder.config.ts?publish=${channel}`)
    const config = module.default as Configuration

    if (previous === undefined) delete process.env.CODEV_CHANNEL
    else process.env.CODEV_CHANNEL = previous

    const publish = config.publish as GenericServerOptions
    expect(publish.provider).toBe("generic")
    expect(publish.url).toStartWith("https://")
    // Without an explicit channel, detectUpdateChannel derives one from the
    // version's first prerelease component ("8" for 1.18.4-8) and names the
    // metadata 8.yml, which no client ever requests.
    expect(publish.channel).toBe("latest")
    // MinIO answers a multipart range request with the whole file.
    expect(publish.useMultipleRangeRequest).toBe(false)
  })
}

// The bucket prefix has no trailing slash, and `new URL(name, base)` would drop
// its last segment without one — every artifact would resolve a directory too
// high and 404. electron-updater normalises that in newBaseUrl, which is
// internal, so drive the real provider instead of restating the rule.
test("resolves artifacts against the bucket prefix, not its parent", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "prod"

  const module = await import("./electron-builder.config.ts?feed=prod")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  // resolveFiles touches neither the updater nor the executor; it only reads the
  // base URL the constructor derived from our publish config.
  const provider = new GenericProvider(config.publish as GenericServerOptions, undefined as never, {
    platform: "darwin",
    isUseMultipleRangeRequest: false,
    executor: undefined as never,
  })

  const resolved = provider.resolveFiles({
    version: "1.18.4-9",
    // Staged manifests name artifacts under their version (stage-release.ts);
    // this pins the relative resolution the whole layout depends on.
    files: [{ url: "1.18.4-8/codev-code-desktop-mac-universal.zip", sha512: "x", size: 1 }],
    path: "1.18.4-8/codev-code-desktop-mac-universal.zip",
    sha512: "x",
    releaseDate: "2026-08-11T00:00:00.000Z",
  })

  expect(resolved[0]?.url.href).toBe(
    "https://netmind.viettel.vn/codev-storage/codev/1.18.4-8/codev-code-desktop-mac-universal.zip",
  )
})

test("leaves dev builds without an update feed", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "dev"

  const module = await import("./electron-builder.config.ts?publish=dev")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  expect(config.publish).toBeUndefined()
})

// The sandbox providers mount this directory into guests; serverBundleDir()
// (src/main/sandbox/bundle.ts) resolves it under process.resourcesPath in
// packaged builds, so the resource must exist and keep its name. The filter is
// load-bearing too: node.js.map is larger than the bundle itself.
test("ships the server bundle as a mountable resource", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "prod"

  const module = await import("./electron-builder.config.ts?sandbox=prod")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  const resources = config.extraResources
  expect(Array.isArray(resources)).toBe(true)
  const bundle = (resources as Exclude<typeof resources, string | undefined>)
    .filter((entry) => typeof entry !== "string")
    .find((entry) => entry.to === "server-bundle")
  expect(bundle?.from).toBe("../opencode/dist/node")
  expect(bundle?.filter).toEqual(["node.js", "*.wasm"])
})

// The vz sandbox backend spawns this helper from process.resourcesPath; it
// must ship under its exact name, and afterSign must be wired so it gets
// re-signed with the virtualization entitlement before notarization.
test("ships and re-signs the codev-vmm helper on macOS", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "prod"

  const module = await import("./electron-builder.config.ts?vmm=prod")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  const resources = config.mac?.extraResources
  expect(Array.isArray(resources)).toBe(true)
  const helper = (resources as Exclude<typeof resources, string | undefined>)
    .filter((entry) => typeof entry !== "string")
    .find((entry) => entry.to === "codev-vmm")
  // The config builds this with path.join, so the separators are the build
  // host's. Joining the expectation too keeps the assertion about the location
  // rather than about which platform is running the test.
  expect(helper?.from).toEndWith(path.join("codev-sandbox", "native", "vzhelper", "dist", "codev-vmm"))
  expect(typeof config.afterSign).toBe("function")
})

test("bundles the CLI outside the dev app archive", async () => {
  const previous = process.env.CODEV_CHANNEL
  process.env.CODEV_CHANNEL = "dev"
  const module = await import("./electron-builder.config.ts?cli-resource")
  const config = module.default as Configuration
  if (previous === undefined) delete process.env.CODEV_CHANNEL
  else process.env.CODEV_CHANNEL = previous

  expect(config.files).toContain("!resources/opencode-cli*")
  expect(config.extraResources).toContainEqual({
    from: "resources/",
    to: "",
    filter: ["opencode-cli*"],
  })
})

for (const channel of ["beta", "prod"] as const) {
  test(`does not bundle the CLI in ${channel} builds`, async () => {
    const previous = process.env.CODEV_CHANNEL
    process.env.CODEV_CHANNEL = channel
    const module = await import(`./electron-builder.config.ts?no-cli-resource=${channel}`)
    const config = module.default as Configuration
    if (previous === undefined) delete process.env.CODEV_CHANNEL
    else process.env.CODEV_CHANNEL = previous

    expect(config.extraResources).not.toContainEqual({
      from: "resources/",
      to: "",
      filter: ["opencode-cli*"],
    })
  })
}
