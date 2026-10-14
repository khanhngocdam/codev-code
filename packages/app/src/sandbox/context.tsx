import { createSimpleContext } from "@opencode-ai/ui/context"
import { queryOptions, useQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect, onCleanup } from "solid-js"
import type { SandboxAvailability, SandboxesState, WslInstallState } from "./types"
import { usePlatform } from "../context/platform"

const sandboxesQueryKey = ["platform", "sandboxes"] as const
const sandboxAvailabilityQueryKey = ["platform", "sandboxAvailability"] as const
const wslInstallQueryKey = ["platform", "sandboxWslInstall"] as const

export const { use: useSandboxes, provider: SandboxesProvider } = createSimpleContext({
  name: "Sandboxes",
  init: () => {
    const platform = usePlatform()
    const queryClient = useQueryClient()
    const state = useQuery(() => {
      const api = platform.sandboxes
      return queryOptions<SandboxesState>({
        queryKey: sandboxesQueryKey,
        queryFn: () => api!.getState(),
        enabled: !!api,
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
      })
    })
    const availability = useQuery(() => {
      const api = platform.sandboxes
      return queryOptions<SandboxAvailability>({
        queryKey: sandboxAvailabilityQueryKey,
        queryFn: () => api!.availability(),
        enabled: !!api,
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
      })
    })
    const wslInstall = useQuery(() => {
      const api = platform.sandboxes
      return queryOptions<WslInstallState>({
        queryKey: wslInstallQueryKey,
        queryFn: () => api!.wslInstallState(),
        enabled: !!api,
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
      })
    })

    createEffect(() => {
      const api = platform.sandboxes
      if (!api) return
      const off = api.subscribe((event) => {
        queryClient.setQueryData(sandboxesQueryKey, event.state)
      })
      onCleanup(off)
    })

    createEffect(() => {
      const api = platform.sandboxes
      if (!api) return
      const off = api.subscribeWslInstall((state) => {
        queryClient.setQueryData(wslInstallQueryKey, state)
      })
      onCleanup(off)
    })

    return {
      state: state as typeof state & { readonly data: SandboxesState | undefined },
      availability: availability as typeof availability & { readonly data: SandboxAvailability | undefined },
      wslInstall: wslInstall as typeof wslInstall & { readonly data: WslInstallState | undefined },
      // Availability is answered once per app run and cached forever, which is
      // right for a verdict that only a Windows install can change — and wrong
      // the moment this app performs that install. Anything that makes WSL
      // appear has to say so here, or the dialog goes on reporting the machine
      // it found at launch.
      refreshAvailability: () => queryClient.invalidateQueries({ queryKey: sandboxAvailabilityQueryKey }),
    }
  },
})
