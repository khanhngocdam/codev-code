# App Icons

`icon.svg` is the source of record: the brand-red CoDev "C" mark on a white tile.
Everything under `dev/`, `beta/` and `prod/` is generated from that geometry by

```sh
cd packages/desktop
bun ./scripts/generate-icons.ts
```

The three channels are currently identical — the same red C on white ships as the
dev, beta and prod icon. `generate-icons.ts` still writes each channel separately,
so giving a channel its own treatment later is a change to that script alone.

The same run also regenerates the web and PWA favicon set in
`packages/ui/src/assets/favicon/`, whose `favicon-v3.svg` is the hand-written 512-unit
copy of this geometry. One generator for both sets is deliberate: the dock icon and the
favicon drew different marks in different colors for a while, which is the drift a
shared source prevents. The tab and `.ico` icons keep the rounded tile; the
apple-touch and maskable manifest icons are square, because those platforms apply
their own mask and a pre-rounded icon leaves transparent corners that render black.

The generator rasterizes, encodes the PNGs and builds the `.ico` itself, so the only
external tool it needs is `iconutil` for `.icns`. That one is macOS-only, so off macOS
the script skips `.icns` (leaving the committed file alone) and regenerates everything
else. This replaces the old Tauri-CLI + [Image2Icon](https://img2icnsapp.com/) workflow;
the Big Sur inset and drop shadow that step used to add are now applied directly to
the `.icns` members and to `dock.png` (824/1024 rounded square), while the Windows,
Linux and Store assets stay full-bleed.

`dock.png` exists because unpackaged Electron on macOS sets its Dock icon from a PNG
via `app.dock.setIcon()` — it is the macOS-inset render, so the dev Dock icon matches
the packaged app.

`build` copies the channel folder to the gitignored `resources/icons` (see
`scripts/copy-icons.ts`), which is what `electron-builder.config.ts` points at.

The `android/` and `ios/` folders in each channel are leftovers from the Tauri era.
Nothing in the Electron build reads them and the generator does not touch them.
