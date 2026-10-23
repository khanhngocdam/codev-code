// Fork-only: the open-condition for the forced first-run configure gate.
//
// The gate re-asserts itself whenever setup is incomplete and nothing else is
// on screen, so escaping any gate-launched flow (Custom provider / Connect
// provider) or a credential-only save bounces back to it instead of an
// unconfigured chat. Split out as a pure predicate so app.tsx's effect reads as
// a single intent and the three conditions are unit-testable in isolation:
//   - syncComplete: `connected` only reflects real provider state once sync has
//     loaded; before that the provider list is transiently empty.
//   - connected:    a real (non-free) provider ends the forced setup.
//   - sessionExpired: the gateway key's SSO session is dead; a connected
//     provider does not end the gate until the user signs in again.
//   - dialogOpen:   never stack on top of an in-progress step — only reopen
//     once the stack has emptied.
export function shouldOpenConfigureGate(input: {
  syncComplete: boolean
  connected: boolean
  sessionExpired?: boolean
  dialogOpen: boolean
}) {
  return input.syncComplete && (!input.connected || !!input.sessionExpired) && !input.dialogOpen
}
