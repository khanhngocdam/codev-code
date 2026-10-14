// Fork: regenerates every app icon in icons/{dev,beta,prod}/ — and the web/PWA
// favicon set in packages/ui/src/assets/favicon/ — from the geometry in
// icons/icon.svg: the brand-red CoDev "C" on a white tile.
//
// Both sets come from this one script on purpose. They drew different marks in
// different colors for a while (dock icon red, favicon cyan), which is exactly
// the drift a shared generator prevents.
//
// Replaces the manual Tauri-CLI + Image2Icon workflow the old icons/README.md
// described. Everything here is self-contained (raw rasterizer, PNG encoder, ICO
// container) except `iconutil`, which is macOS-only and only needed for .icns.
//
// Run from packages/desktop: `bun ./scripts/generate-icons.ts`
import { deflateSync } from "node:zlib"
import { mkdir, rm } from "node:fs/promises"
import { $ } from "bun"

const RED = [238, 0, 51] as const
const WHITE = [255, 255, 255] as const

// Fractions of the tile, taken from icons/icon.svg (and matching
// sdks/vscode/images/icon.svg): a 4x5 pixel grid with a one-unit stroke.
const UNIT = 120 / 1024
const CORNER = 229 / 1024
// macOS Big Sur draws app icons in an 824/1024 rounded square with a drop
// shadow; anything full-bleed reads as oversized next to native icons.
const MACOS_TILE = 824 / 1024

// "square" is full-bleed with no corner radius: iOS rounds apple-touch-icon
// itself and a pre-rounded one leaves transparent corners that render black,
// and maskable PWA icons are cropped by the launcher for the same reason.
type Style = "flat" | "macos" | "square"

// Coverage of the rounded rect and of the "C" for one pixel, supersampled.
function coverage(size: number, style: Style) {
  const samples = size <= 256 ? 8 : 4
  const tile = size * (style === "macos" ? MACOS_TILE : 1)
  const origin = (size - tile) / 2
  const radius = style === "square" ? 0 : tile * CORNER
  const unit = tile * UNIT
  const mark = {
    x: origin + (tile - unit * 4) / 2,
    y: origin + (tile - unit * 5) / 2,
  }

  // The glyph is three axis-aligned bars: top, left column, bottom.
  const bars = [
    { x: mark.x, y: mark.y, w: unit * 4, h: unit },
    { x: mark.x, y: mark.y, w: unit, h: unit * 5 },
    { x: mark.x, y: mark.y + unit * 4, w: unit * 4, h: unit },
  ]

  const inTile = (x: number, y: number) => {
    if (x < origin || y < origin || x > origin + tile || y > origin + tile) return false
    // Only the four corner boxes need the radius test; the cross in the middle
    // of the square is always inside.
    const dx = Math.max(origin + radius - x, x - (origin + tile - radius), 0)
    const dy = Math.max(origin + radius - y, y - (origin + tile - radius), 0)
    return dx * dx + dy * dy <= radius * radius
  }

  const inMark = (x: number, y: number) =>
    bars.some((bar) => x >= bar.x && x < bar.x + bar.w && y >= bar.y && y < bar.y + bar.h)

  const tileAlpha = new Float32Array(size * size)
  const markAlpha = new Float32Array(size * size)
  const step = 1 / samples
  const total = samples * samples

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let hitTile = 0
      let hitMark = 0
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = px + (sx + 0.5) * step
          const y = py + (sy + 0.5) * step
          if (inTile(x, y)) hitTile += 1
          if (inMark(x, y)) hitMark += 1
        }
      }
      tileAlpha[py * size + px] = hitTile / total
      markAlpha[py * size + px] = hitMark / total
    }
  }

  return { tileAlpha, markAlpha }
}

// Three box-blur passes approximate a gaussian closely enough for a drop shadow.
function blur(source: Float32Array, size: number, radius: number) {
  const span = Math.max(1, Math.round(radius))
  const pass = (input: Float32Array, horizontal: boolean) => {
    const out = new Float32Array(input.length)
    for (let a = 0; a < size; a += 1) {
      for (let b = 0; b < size; b += 1) {
        let sum = 0
        let count = 0
        for (let d = -span; d <= span; d += 1) {
          const at = b + d
          if (at < 0 || at >= size) continue
          sum += horizontal ? input[a * size + at] : input[at * size + a]
          count += 1
        }
        const value = sum / count
        if (horizontal) out[a * size + b] = value
        else out[b * size + a] = value
      }
    }
    return out
  }

  return [0, 1, 2].reduce((acc) => pass(pass(acc, true), false), source)
}

function render(size: number, style: Style) {
  const { tileAlpha, markAlpha } = coverage(size, style)
  const shadow =
    style === "macos"
      ? blur(
          // Offset down by 2% of the canvas so the tile appears to sit on the surface.
          Float32Array.from({ length: size * size }, (_, index) => {
            const y = Math.floor(index / size) - Math.round(size * 0.02)
            return y < 0 ? 0 : tileAlpha[y * size + (index % size)]
          }),
          size,
          size * 0.018,
        )
      : undefined

  const out = new Uint8Array(size * size * 4)
  for (let index = 0; index < size * size; index += 1) {
    // Bottom-up "over" compositing in straight alpha: shadow, tile, then mark.
    const layers: Array<{ rgb: readonly number[]; a: number }> = [
      { rgb: WHITE, a: tileAlpha[index] },
      { rgb: RED, a: markAlpha[index] * tileAlpha[index] },
    ]
    if (shadow) layers.unshift({ rgb: [0, 0, 0], a: shadow[index] * 0.3 })

    const pixel = layers.reduce(
      (dst, src) => {
        const a = src.a + dst.a * (1 - src.a)
        if (a === 0) return { rgb: [0, 0, 0], a: 0 }
        return {
          rgb: [0, 1, 2].map((c) => (src.rgb[c] * src.a + dst.rgb[c] * dst.a * (1 - src.a)) / a),
          a,
        }
      },
      { rgb: [0, 0, 0] as readonly number[], a: 0 },
    )

    out[index * 4] = Math.round(pixel.rgb[0])
    out[index * 4 + 1] = Math.round(pixel.rgb[1])
    out[index * 4 + 2] = Math.round(pixel.rgb[2])
    out[index * 4 + 3] = Math.round(pixel.a * 255)
  }

  return out
}

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, index) =>
  Array.from({ length: 8 }).reduce((c) => (c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1), index),
)

function crc32(bytes: Uint8Array) {
  return (bytes.reduce((c, byte) => CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array) {
  const body = new Uint8Array(type.length + data.length)
  body.set(Uint8Array.from(type, (char) => char.charCodeAt(0)))
  body.set(data, type.length)
  const out = new Uint8Array(body.length + 8)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(body, 4)
  view.setUint32(out.length - 4, crc32(body))
  return out
}

function png(rgba: Uint8Array, size: number) {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, size)
  view.setUint32(4, size)
  header.set([8, 6, 0, 0, 0], 8)

  // Filter type 0 (none) on every scanline; the art is flat enough that
  // predictors buy little and this keeps the encoder trivial.
  const raw = new Uint8Array(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) {
    raw.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1)
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ])
}

// PNG-compressed ICO entries, supported by Windows Vista and later.
function ico(entries: Array<{ size: number; data: Buffer }>) {
  const dir = Buffer.alloc(6 + entries.length * 16)
  dir.writeUInt16LE(0, 0)
  dir.writeUInt16LE(1, 2)
  dir.writeUInt16LE(entries.length, 4)

  entries.reduce((offset, entry, index) => {
    const at = 6 + index * 16
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at)
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at + 1)
    dir.writeUInt8(0, at + 2)
    dir.writeUInt8(0, at + 3)
    dir.writeUInt16LE(1, at + 4)
    dir.writeUInt16LE(32, at + 6)
    dir.writeUInt32LE(entry.data.length, at + 8)
    dir.writeUInt32LE(offset, at + 12)
    return offset + entry.data.length
  }, dir.length)

  return Buffer.concat([dir, ...entries.map((entry) => entry.data)])
}

const FLAT_PNGS = [
  ["32x32.png", 32],
  ["64x64.png", 64],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["icon.png", 512],
  ["StoreLogo.png", 50],
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((n) => [`Square${n}x${n}Logo.png`, n] as const),
] as const

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

// The web + PWA favicon set, served out of packages/app/public through symlinks.
// favicon-v3.svg next to these is the hand-written source of the same geometry.
// The tab/`.ico` icons keep the rounded tile so they read as an app icon; the
// apple-touch and maskable manifest icons are square, since their platforms
// apply their own mask.
const FAVICON_DIR = "../ui/src/assets/favicon"
const FAVICON_PNGS: ReadonlyArray<readonly [string, number, Style]> = [
  ["favicon-96x96-v3.png", 96, "flat"],
  ["apple-touch-icon-v3.png", 180, "square"],
  ["web-app-manifest-192x192.png", 192, "square"],
  ["web-app-manifest-512x512.png", 512, "square"],
]

// Apple's required iconset members: {logical size, @2x?}.
const ICONSET = [16, 32, 128, 256, 512].flatMap((n) => [
  { name: `icon_${n}x${n}.png`, size: n },
  { name: `icon_${n}x${n}@2x.png`, size: n * 2 },
])

// One render per distinct size, reused across every channel.
const flat = new Map(
  [...new Set([...FLAT_PNGS.map(([, size]) => size), ...ICO_SIZES])].map((size) => [
    size,
    png(render(size, "flat"), size),
  ]),
)
const macos = new Map(
  [...new Set([256, ...ICONSET.map((entry) => entry.size)])].map((size) => [size, png(render(size, "macos"), size)]),
)

for (const channel of ["dev", "beta", "prod"]) {
  const dir = `icons/${channel}`
  await Promise.all(FLAT_PNGS.map(([name, size]) => Bun.write(`${dir}/${name}`, flat.get(size)!)))
  await Bun.write(`${dir}/icon.ico`, ico(ICO_SIZES.map((size) => ({ size, data: flat.get(size)! }))))
  await Bun.write(`${dir}/dock.png`, macos.get(256)!)

  // iconutil ships with macOS only, so everything else regenerates on any
  // platform and the committed .icns is left as is.
  if (process.platform === "darwin") {
    const iconset = `${dir}/icon.iconset`
    await rm(iconset, { recursive: true, force: true })
    await mkdir(iconset, { recursive: true })
    await Promise.all(ICONSET.map((entry) => Bun.write(`${iconset}/${entry.name}`, macos.get(entry.size)!)))
    await $`iconutil -c icns -o ${dir}/icon.icns ${iconset}`
    await rm(iconset, { recursive: true, force: true })
  }

  console.log(
    `Generated ${channel} icons in ${dir}${process.platform === "darwin" ? "" : " (icon.icns skipped, needs macOS)"}`,
  )
}

await Promise.all(
  FAVICON_PNGS.map(([name, size, style]) => Bun.write(`${FAVICON_DIR}/${name}`, png(render(size, style), size))),
)
await Bun.write(`${FAVICON_DIR}/favicon-v3.ico`, ico(ICO_SIZES.map((size) => ({ size, data: flat.get(size)! }))))
console.log(`Generated favicons in ${FAVICON_DIR}`)
