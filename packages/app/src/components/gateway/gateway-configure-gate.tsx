import { createEffect, createSignal, onCleanup, onMount, untrack } from "solid-js"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { shouldOpenConfigureGate } from "@/gateway/configure-gate"
import { dismissToast, showToast } from "@/utils/toast"
import { DialogConfigure } from "./dialog-configure"

// ServerScopedProviders can be mounted by the legacy and new shells at the
// same time on /:dir routes, so the mounted gates elect a single driver
// reactively: if the driver unmounts, the next instance takes over.
const [instances, setInstances] = createSignal<object[]>([])

export function GatewayConfigureGate() {
  const platform = usePlatform()
  // No platform capability means no way to run the SSO flow (the browser web
  // deployment): never gate there.
  if (!platform.gatewaySso) return null

  const self = {}
  setInstances((list) => [...list, self])
  onCleanup(() => setInstances((list) => list.filter((item) => item !== self)))

  const server = useServer()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const dialog = useDialog()
  const command = useCommand()
  const language = useLanguage()

  // Plain flag, deliberately non-reactive: both effects are (re)triggered by
  // their reactive reads; this only records whether the active dialog is ours.
  let gateDialogOpen = false
  // One-shot guard for the key pre-flight below.
  let checked = false
  // Set by the key pre-flight when the SSO session behind the gateway key is
  // dead: the gate then holds a connected install too. A completed SSO
  // sign-in (phase "ready", set only by startLogin's success) releases it.
  const [sessionExpired, setSessionExpired] = createSignal(false)
  onMount(() =>
    onCleanup(
      platform.gatewaySso!.subscribe((state) => {
        if (state.phase === "ready") setSessionExpired(false)
      }),
    ),
  )

  // Stateless invariant (twin of the TUI gate in packages/tui/src/app.tsx):
  // whenever the dialog stack empties while unconfigured, reopen the gate —
  // escaping any sub-flow bounces back until a provider is configured.
  createEffect(() => {
    if (instances()[0] !== self) return
    const open = shouldOpenConfigureGate({
      enabled: true,
      isLocal: server.isLocal(),
      syncReady: serverSync().data.ready,
      connected: serverSync().data.provider.connected.length > 0,
      sessionExpired: sessionExpired(),
      dialogOpen: dialog.active !== undefined,
    })
    if (!open) return
    gateDialogOpen = true
    const expired = sessionExpired()
    void dialog.show(
      () => <DialogConfigure expired={expired} />,
      () => {
        gateDialogOpen = false
      },
    )
  })

  // Setup finished elsewhere (another window, the CLI) propagates through the
  // provider store; drop our gate dialog when it does. An expired session is
  // not "finished" — the provider was connected all along. Read untracked: the
  // flag clears as soon as the sign-in succeeds, mid-flow, and must not close
  // the dialog before the model step.
  createEffect(() => {
    if (serverSync().data.provider.connected.length === 0) return
    if (untrack(sessionExpired)) return
    if (!gateDialogOpen) return
    dialog.setPersistent(false)
    dialog.close()
  })

  // The only manual way into the sign-in flow: the gate below opens
  // DialogConfigure on its own only while no provider is connected, and a key
  // the gateway has rejected still counts as connected. Registered as a command
  // so the desktop menus (desktop-menu.ts) can dispatch it and the command
  // palette lists it on every platform.
  //
  // Options are empty for a non-driver instance: both shells can mount this gate
  // on /:dir routes, and a second registration of the same id is a duplicate the
  // command registry warns about.
  // Dismissable, unlike the gate's copy below: this one was opened on purpose,
  // so changing your mind has to be possible.
  const openConfigure = () => void dialog.show(() => <DialogConfigure dismissable />)
  command.register("gateway-api-key", () =>
    instances()[0] !== self
      ? []
      : [
          {
            id: "gateway.apiKey.new",
            title: language.t("command.gateway.apiKey.new"),
            category: language.t("command.category.settings"),
            onSelect: openConfigure,
          },
        ],
  )

  // The launch-time stats push stalls when the CoDev SSO session dies, and
  // nothing else notices — the gateway api key the app runs on keeps working. Main
  // reports that stall once per launch (index.ts consumes the flag), so this
  // fires in exactly one window even though the gate mounts in each. Persistent
  // rather than timed: a toast that auto-dismisses while the user is reading
  // code is the same silence the nudge exists to break.
  onMount(() => {
    // Signing back in is the toast's entire ask, from whichever entry point —
    // its own action, the sidebar's Log in, the menu item — so a completed
    // login (phase "ready", set only by startLogin's success) retires it
    // instead of leaving it to the close button. Subscribed synchronously so
    // the cleanup stays under this component's owner.
    let nudgeToast: number | undefined
    onCleanup(
      platform.gatewaySso!.subscribe((state) => {
        if (state.phase !== "ready") return
        if (nudgeToast === undefined) return
        dismissToast(nudgeToast)
        nudgeToast = undefined
      }),
    )
    void platform.gatewaySso?.consumeSignInNudge().then((stalled) => {
      if (!stalled) return
      nudgeToast = showToast({
        persistent: true,
        icon: "cloud-upload",
        title: language.t("toast.usageReporting.paused.title"),
        description: language.t("toast.usageReporting.paused.description"),
        actions: [{ label: language.t("toast.usageReporting.paused.action.login"), onClick: openConfigure }],
      })
    })
  })

  // Startup key pre-flight. The gate above only fires when no provider is
  // connected, so a stored key that the gateway has since rejected left the app
  // configured on paper and 401ing on every message, with no way back to the
  // sign-in flow. ensureKey re-mints silently where it can; the dialog is for
  // the case it cannot.
  //
  // Deliberately once per window and after sync settles: it reads the same
  // local-server auth registry the refresh writes to, and re-running it on
  // every provider change would re-check a key nothing has touched.
  createEffect(() => {
    if (instances()[0] !== self) return
    if (!server.isLocal()) return
    if (!serverSync().data.ready) return
    if (checked) return
    checked = true
    void ensureKey()
  })

  async function ensureKey() {
    const result = await platform.gatewaySso?.ensureKey().catch(() => undefined)
    if (!result || result.status === "ok") return
    if (result.status === "refreshed") {
      // Only the credential changed — the keyless config block still points at
      // the same gateway and model — so merge it into the auth registry and
      // reload the server, skipping the config patch the full flow does. Every
      // id the controller names gets the key (the current SSO identity plus
      // its pre-rename spellings), so a legacy config block is re-keyed too.
      const client = serverSDK().client
      await Promise.all(
        result.providerIDs.map((providerID) =>
          client.auth.set({ providerID, auth: { type: "api", key: result.apiKey } }),
        ),
      )
        .then(() => client.global.dispose())
        .catch(() => undefined)
      return
    }
    // A dead SSO session ends use of CoDev even while the gateway still
    // accepts its key: the gate above takes over, non-dismissable.
    if (result.reason === "expired") {
      setSessionExpired(true)
      return
    }
    // "no-key" is a machine set up with some other provider (the Custom and
    // Connect provider paths never write the shared auth file) or not at all —
    // the gate above owns that case. Prompting for it here asked every
    // non-gateway user to sign in on each launch; only a rejected gateway key
    // is worth interrupting for, same as the TUI.
    if (result.reason !== "rejected") return
    if (dialog.active !== undefined) return
    gateDialogOpen = true
    // Dismissable: unlike the gate above, a provider *is* configured here — its
    // key is just dead — so this is not the setup screen the app traps you on.
    // The menu item is still there for whoever waves it away.
    void dialog.show(
      () => <DialogConfigure dismissable />,
      () => {
        gateDialogOpen = false
      },
    )
  }

  return null
}
