// Pure predicate for the desktop configure gate, the app twin of the TUI's
// packages/tui/src/component/configure-gate.ts. The gate is a stateless
// invariant: while it holds, the configure dialog is (re)opened, so escaping
// any sub-flow bounces back until a provider is configured.
export function shouldOpenConfigureGate(input: {
  // Platform capability present (desktop) — the web deployment never gates.
  enabled: boolean
  // Only the local sidecar server gates; remote/WSL/sandbox servers do not.
  isLocal: boolean
  // Provider data has loaded; an empty list before bootstrap is not evidence.
  syncReady: boolean
  connected: boolean
  // The gateway key's SSO session is dead: a connected provider does not end
  // the gate until the user signs in again.
  sessionExpired?: boolean
  dialogOpen: boolean
}) {
  return (
    input.enabled &&
    input.isLocal &&
    input.syncReady &&
    (!input.connected || !!input.sessionExpired) &&
    !input.dialogOpen
  )
}
