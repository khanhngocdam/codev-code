import { createStore } from "solid-js/store"
import { createSimpleContext } from "./helper"

export type PermissionMode = "auto" | "normal"

export const { use: usePermission, provider: PermissionProvider } = createSimpleContext({
  name: "Permission",
  init: () => {
    // Auto-approve requires explicit consent, so `--auto` no longer sets the
    // mode here — app.tsx asks on startup and enables it only after the user
    // confirms (enableAutoApprove).
    const [store, setStore] = createStore<{ mode: PermissionMode; consented: boolean }>({
      mode: "normal",
      consented: false,
    })
    return {
      get mode() {
        return store.mode
      },
      get consented() {
        return store.consented
      },
      consent() {
        setStore("consented", true)
      },
      set(mode: PermissionMode) {
        setStore("mode", mode)
      },
    }
  },
})
