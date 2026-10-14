import { type ComponentProps } from "solid-js"

// Fork: the codev "C" instead of upstream's square "o" — the block art
// `█▀▀▀ / █ / ▀▀▀▀` on a 4x5 grid with a one-unit stroke, the same geometry the
// app icon (packages/desktop/icons/icon.svg) and the `codev --mini` badge draw.
// The C has no enclosed counter, so upstream's second path — which shaded the
// lower half of the "o"'s hole — has nowhere to live and is dropped, matching
// the TUI badge's flat outline (packages/tui/src/logo.ts `badge`).
//
// Stays on --icon-strong-base rather than the brand red `Splash` uses: two of
// this component's three call sites are opacity-10 watermarks in the session
// side panel, where brand red renders as a pink wash instead of a neutral
// texture.
export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 16 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path data-slot="logo-mark-c" d="M0 0H16V4H4V16H16V20H0Z" fill="var(--icon-strong-base)" />
    </svg>
  )
}

// Fork: the same codev "C" as `Mark`, at 80x100 (unit 20), brand-locked rather
// than tokenized — see --logo-splash in logo.css.
export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 80 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path data-slot="logo-splash-c" d="M0 0H80V20H20V80H80V100H0Z" fill="var(--logo-splash)" />
    </svg>
  )
}

// Fork: lowercase "codev" wordmark instead of upstream's "opencode". The paths
// are the pixel glyphs of `packages/tui/src/logo.ts` (`wordmarkHalves`) resolved
// to a 24x6 grid at one unit per pixel, so the banner is the same art the TUI
// and the landing page draw. Colors come from logo.css: "co" is brand navy on
// light and the theme foreground on dark, "dev" is always brand red, and neither
// half takes upstream's drop shadow.
export const Logo = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-wordmark"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 6"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <path
        data-slot="logo-wordmark-co"
        d="M0 1h4v1h-4zM5 1h4v1h-4zM0 2h1v3h-1zM5 2h1v3h-1zM8 2h1v3h-1zM0 5h4v1h-4zM5 5h4v1h-4z"
        fill="var(--logo-wordmark-co)"
      />
      <path
        data-slot="logo-wordmark-dev"
        d="M13 0h1v1h-1zM10 1h4v1h-4zM15 1h4v1h-4zM20 1h1v4h-1zM23 1h1v4h-1zM10 2h1v3h-1zM13 2h1v3h-1zM15 2h1v1h-1zM18 2h1v1h-1zM15 3h4v1h-4zM15 4h1v1h-1zM10 5h4v1h-4zM15 5h4v1h-4zM21 5h2v1h-2z"
        fill="var(--logo-wordmark-dev)"
      />
    </svg>
  )
}
