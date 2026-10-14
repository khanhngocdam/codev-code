import type { ElectronAPI } from "../preload/types"

declare global {
  interface Window {
    api: ElectronAPI
    __CODEV__?: {
      deepLinks?: string[]
    }
  }
}
