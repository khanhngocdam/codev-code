import { app, ipcMain } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import type { GatewaySsoController } from "./controller"

// consumeSignInNudge reports whether the launch-time stats push stalled for
// lack of an SSO session, once per app launch (see index.ts) — the renderer
// turns it into the "Usage reporting is paused" toast.
export function registerGatewaySsoIpcHandlers(
  controller: GatewaySsoController,
  consumeSignInNudge: () => boolean,
) {
  const subscriptions = new Map<number, () => void>()
  const unsubscribe = (id: number) => {
    const off = subscriptions.get(id)
    if (!off) return
    off()
    subscriptions.delete(id)
  }

  app.once("will-quit", () => {
    subscriptions.forEach((off) => off())
    subscriptions.clear()
  })

  ipcMain.handle("gateway-sso-subscribe", (event) => {
    const id = event.sender.id
    if (subscriptions.has(id)) return
    subscriptions.set(
      id,
      controller.subscribe((state) => {
        if (event.sender.isDestroyed()) {
          unsubscribe(id)
          return
        }
        event.sender.send("gateway-sso-event", state)
      }),
    )
    event.sender.once("destroyed", () => unsubscribe(id))
  })
  ipcMain.handle("gateway-sso-unsubscribe", (event) => unsubscribe(event.sender.id))
  ipcMain.handle("gateway-sso-get-state", () => controller.getState())
  ipcMain.handle("gateway-sso-start-login", () => controller.startLogin())
  ipcMain.handle("gateway-sso-submit-code", (_event: IpcMainInvokeEvent, pasted: unknown) =>
    controller.submitCode(requireGatewayIpcString("pasted code", pasted)),
  )
  ipcMain.handle("gateway-sso-cancel-login", () => controller.cancelLogin())
  ipcMain.handle("gateway-sso-fetch-setup", () => controller.fetchSetup())
  ipcMain.handle("gateway-sso-set-manual-api-key", (_event: IpcMainInvokeEvent, key: unknown) =>
    controller.setManualApiKey(requireGatewayIpcString("API key", key)),
  )
  ipcMain.handle("gateway-sso-fetch-models", () => controller.fetchModels())
  ipcMain.handle("gateway-sso-ensure-key", () => controller.ensureKey())
  ipcMain.handle("gateway-sso-consume-signin-nudge", () => consumeSignInNudge())
  ipcMain.handle("gateway-sso-get-account", () => controller.getAccount())
  ipcMain.handle("gateway-sso-logout", () => controller.logout())
  ipcMain.handle("gateway-sso-complete", (_event: IpcMainInvokeEvent, model: unknown) =>
    controller.complete(requireGatewayIpcString("model", model)),
  )
}

function requireGatewayIpcString(name: string, value: unknown) {
  if (typeof value === "string" && value.length > 0) return value
  throw new Error(`Invalid ${name}`)
}
