import { createUniqueId, type ComponentProps } from "solid-js"
import "./wordmark-v2.css"

// Fork: lowercase "codev" wordmark instead of upstream's "opencode". The paths
// are the pixel glyphs of `packages/tui/src/logo.ts` (`wordmarkHalves`) resolved
// to a 24x6 grid at one unit per pixel, the same art `Logo` draws. Upstream's
// watermark treatment is kept: the 0.6 outer opacity and the gradient mask that
// fades the wordmark out into the background over its bottom half. "co" keeps
// `currentColor` so it still follows whatever the caller sets (the new-session
// view passes the inverse background); only "dev" takes a fixed brand color, in
// logo.css's palette.
export function WordmarkV2(props: Pick<ComponentProps<"svg">, "class">) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()

  return (
    <svg
      data-component="wordmark-v2"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 6"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <g opacity="0.6">
        <g mask={`url(#${mask})`}>
          <path
            data-slot="wordmark-v2-co"
            d="M0 1h4v1h-4zM5 1h4v1h-4zM0 2h1v3h-1zM5 2h1v3h-1zM8 2h1v3h-1zM0 5h4v1h-4zM5 5h4v1h-4z"
            fill="currentColor"
          />
          <path
            data-slot="wordmark-v2-dev"
            d="M13 0h1v1h-1zM10 1h4v1h-4zM15 1h4v1h-4zM20 1h1v4h-1zM23 1h1v4h-1zM10 2h1v3h-1zM13 2h1v3h-1zM15 2h1v1h-1zM18 2h1v1h-1zM15 3h4v1h-4zM15 4h1v1h-1zM10 5h4v1h-4zM15 5h4v1h-4zM21 5h2v1h-2z"
            fill="#ee0033"
          />
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="6">
          <rect width="24" height="6" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="12" y1="3.163" x2="12" y2="6" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
