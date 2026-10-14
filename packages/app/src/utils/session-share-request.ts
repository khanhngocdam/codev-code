import { createSignal } from "solid-js"

// Lets a session row hand "open the share popover" to the session page. The
// share UI reads share.url off the fully synced session, which the recents
// index does not carry (SessionV2Info has no share field), so a row cannot host
// the popover itself — it opens the session and asks the page to do it.
//
// A signal rather than an event because the request is made before the target
// timeline mounts: the row opens the tab and requests in the same tick, and a
// CustomEvent fired then would land with nobody listening. The page consumes
// this on mount instead.
const [pending, setPending] = createSignal<string>()

export function requestSessionShare(sessionID: string) {
  setPending(sessionID)
}

// Returns true once, to the first caller matching the requested session.
export function consumeSessionShareRequest(sessionID: string) {
  if (pending() !== sessionID) return false
  setPending(undefined)
  return true
}
