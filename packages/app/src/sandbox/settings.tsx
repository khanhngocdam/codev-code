import { useDialog } from "@opencode-ai/ui/context/dialog"
import { Tag } from "@opencode-ai/ui/v2/badge-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { MenuV2 } from "@opencode-ai/ui/v2/menu-v2"
import { useMutation } from "@tanstack/solid-query"
import fuzzysort from "fuzzysort"
import { type Accessor, For, Show, createMemo } from "solid-js"
import type { useServerManagementController } from "@/components/dialog-select-server"
import { ServerHealthIndicator } from "@/components/server/server-row"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { showToast } from "@/utils/toast"
import { useSandboxes } from "./context"
import { DialogSandboxMounts } from "./dialog-mounts"
import type { SandboxRuntime } from "./types"

type Controller = ReturnType<typeof useServerManagementController>

export function isSandboxServer(server: ServerConnection.Any) {
  return server.type === "sidecar" && server.variant === "sandbox"
}

export function sandboxRuntimeRetryable(runtime: SandboxRuntime) {
  return runtime.kind === "failed" || runtime.kind === "stopped"
}

// Stopping is offered while it is still coming up too: a start that hangs on a
// slow image or a wedged VM is exactly when the user wants out of it.
export function sandboxRuntimeStoppable(runtime: SandboxRuntime) {
  return runtime.kind === "ready" || runtime.kind === "starting"
}

export function useFilteredSandboxes(filter: Accessor<string>) {
  const sandboxes = useSandboxes()
  return createMemo(() => {
    const items = sandboxes.state.data?.sandboxes ?? []
    const query = filter().trim()
    if (!query) return items
    return fuzzysort
      .go(query, items, { keys: [(item) => item.config.name, (item) => item.config.id] })
      .map((x) => x.obj)
  })
}

export function SandboxServerSettings(props: {
  controller: Controller
  sandboxes: ReturnType<typeof useFilteredSandboxes>
}) {
  const platform = usePlatform()
  const language = useLanguage()
  const dialog = useDialog()
  const sandboxes = useSandboxes()
  const api = platform.sandboxes

  const request = useMutation(() => ({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onError: (error) =>
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      }),
  }))

  return (
    <Show when={api}>
      <For each={props.sandboxes()}>
        {(item) => {
          const key = ServerConnection.Key.make(item.config.id)
          // A sandbox has at most one job, running or queued behind another
          // sandbox's; either way its lifecycle actions must wait.
          const job = () => sandboxes.state.data?.jobs.find((entry) => entry.id === item.config.id)
          const busy = () => !!job()
          const meta = () => {
            const current = job()
            if (current)
              return current.status === "queued"
                ? language.t("sandbox.job.queued")
                : language.t(`sandbox.job.${current.kind}`)
            if (item.runtime.kind === "failed") return item.runtime.message
            return `${item.config.backend} · ${language.t(`sandbox.status.${item.runtime.kind}`)}`
          }
          return (
            <div class="settings-v2-servers-row">
              <div class="settings-v2-servers-lead">
                <ServerHealthIndicator health={props.controller.status()[key]} />
                <div class="settings-v2-servers-copy">
                  <span class="flex min-w-0 items-center gap-1">
                    <span class="settings-v2-servers-name">{item.config.name}</span>
                    <span class="shrink-0 rounded-[3px] border border-v2-border-border-base px-1 py-0.5 text-[9px] leading-none text-v2-text-text-muted">
                      {language.t("sandbox.server.label")}
                    </span>
                  </span>
                  <span class="settings-v2-servers-meta">{meta()}</span>
                </div>
              </div>
              <div class="settings-v2-servers-actions">
                <Show when={props.controller.canDefault() && props.controller.defaultKey() === key}>
                  <Tag>{language.t("dialog.server.status.default")}</Tag>
                </Show>
                <MenuV2 gutter={4} modal={false} placement="bottom-end">
                  <MenuV2.Trigger
                    as={IconButtonV2}
                    variant="ghost-muted"
                    size="small"
                    icon={<IconV2 name="outline-dots" />}
                    aria-label={language.t("common.moreOptions")}
                  />
                  <MenuV2.Portal>
                    <MenuV2.Content>
                      <MenuV2.Group>
                        <MenuV2.GroupLabel>{language.t("sandbox.server.menu.label")}</MenuV2.GroupLabel>
                        <Show when={sandboxRuntimeRetryable(item.runtime)}>
                          <MenuV2.Item disabled={busy()} onSelect={() => api && request.mutate(() => api.start(key))}>
                            {language.t("sandbox.server.start")}
                          </MenuV2.Item>
                        </Show>
                        <Show when={sandboxRuntimeStoppable(item.runtime)}>
                          <MenuV2.Item disabled={busy()} onSelect={() => api && request.mutate(() => api.stop(key))}>
                            {language.t("sandbox.server.stop")}
                          </MenuV2.Item>
                        </Show>
                        <MenuV2.Item disabled={busy()} onSelect={() => api && request.mutate(() => api.reset(key))}>
                          {language.t("sandbox.server.reset")}
                        </MenuV2.Item>
                        <MenuV2.Item
                          disabled={busy()}
                          onSelect={() => dialog.push(() => <DialogSandboxMounts id={item.config.id} />)}
                        >
                          {language.t("sandbox.server.mounts")}
                        </MenuV2.Item>
                        <Show when={props.controller.canDefault() && props.controller.defaultKey() !== key}>
                          <MenuV2.Item onSelect={() => props.controller.setDefault(key)}>
                            {language.t("dialog.server.menu.default")}
                          </MenuV2.Item>
                        </Show>
                        <Show when={props.controller.canDefault() && props.controller.defaultKey() === key}>
                          <MenuV2.Item onSelect={() => props.controller.setDefault(null)}>
                            {language.t("dialog.server.menu.defaultRemove")}
                          </MenuV2.Item>
                        </Show>
                        <MenuV2.Separator />
                        {/* Same danger hook the generic and WSL server rows
                            use: menu-v2.css colours the label span, so a text
                            utility on the item would not reach it. */}
                        <MenuV2.Item
                          disabled={busy()}
                          style={{ "--menu-v2-fg": "var(--v2-state-fg-danger)" }}
                          onSelect={() => request.mutate(() => props.controller.handleRemove(key))}
                        >
                          {language.t("dialog.server.menu.delete")}
                        </MenuV2.Item>
                      </MenuV2.Group>
                    </MenuV2.Content>
                  </MenuV2.Portal>
                </MenuV2>
              </div>
            </div>
          )
        }}
      </For>
    </Show>
  )
}
