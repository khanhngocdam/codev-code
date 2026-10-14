import { showToast } from "@opencode-ai/ui/toast"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import type { SandboxImageProblem } from "./types"

// Dev only: supplying your own image is how a sandbox build gets tried before
// it is published, which is not a choice a beta or release user has any way to
// make — the published image is the only one they can get. Gated here rather
// than at the two call sites so neither dialog can forget it; with the field
// hidden the path stays empty, which is the "download the published image"
// path both dialogs already take.
const CHANNEL = import.meta.env.VITE_CODEV_CHANNEL

// The optional custom-image field, shared by both create dialogs: the full one
// in Settings and the one Work opens when there is no sandbox yet. It is the
// only field the two have in common, and the only one with behaviour worth
// getting wrong twice — the verdict has to belong to the path it was made
// about, and a picker failure has to be visible.
export function createSandboxImageField() {
  const language = useLanguage()
  const platform = usePlatform()
  const api = platform.sandboxes!
  const [store, setStore] = createStore({
    path: "",
    checking: false,
    problem: null as SandboxImageProblem | null,
    // The path the verdict in problem belongs to. A field edited since then is
    // unchecked, not approved — without this a typed path would show as fine
    // until the create failed on it.
    checkedPath: null as string | null,
  })

  // The main process is the authority on what counts as usable here; the
  // dialog only renders its verdict. Runs when a file is picked and when a
  // hand-typed path is committed, never per keystroke.
  const check = async (path: string) => {
    if (!path || store.checkedPath === path) return
    setStore({ checking: true, problem: null })
    // A failed round-trip is reported as unreadable rather than as "fine":
    // null is the answer for a usable image, so it must not double as an error.
    const problem = await api.inspectImage(path).catch((): SandboxImageProblem => ({ code: "unreadable" }))
    // The field can move on during the round-trip; a stale verdict must not be
    // applied to a path the user has since changed.
    if (store.path !== path) return
    setStore({ checking: false, problem, checkedPath: path })
  }

  const pick = () => {
    if (platform.platform !== "desktop") return
    void platform
      .openFilePathDialog({ title: language.t("sandbox.add.image"), extensions: ["gz", "tgz"] })
      .then((path) => {
        if (!path) return
        setStore({ path, problem: null, checkedPath: null })
        return check(path)
      })
      // A picker that fails has to say so: swallowing it leaves the field empty
      // after the user chose a file, which reads as the app ignoring them.
      .catch((error) =>
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: error instanceof Error ? error.message : String(error),
        }),
      )
  }

  const message = () => {
    const problem = store.problem
    if (!problem) return null
    if (problem.code === "wrong-arch")
      return language.t("sandbox.add.imageWrongArch", {
        found: language.t(problem.found === "x64" ? "sandbox.arch.x64" : "sandbox.arch.arm64"),
      })
    if (problem.code === "wrong-os")
      return language.t(problem.found === "vz" ? "sandbox.add.imageWrongOsMac" : "sandbox.add.imageWrongOsOther")
    if (problem.code === "not-gzip") return language.t("sandbox.add.imageNotArchive")
    if (problem.code === "unreadable") return language.t("sandbox.add.imageUnreadable")
    return language.t("sandbox.add.imageNotSandbox")
  }

  return {
    // Empty means "download the published image", which is the normal path.
    path: () => store.path || undefined,
    // An unchecked image is not an approved one.
    usable: () => !store.path || (store.checkedPath === store.path && !store.problem),
    Field: (props: { disabled: boolean }) =>
      CHANNEL !== "dev" ? null : (
        <>
          {/* Optional: most people want the published image downloaded for them,
            so the hint leads with that and explains what the field is for
            before offering the picker. */}
          <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.add.imageHint")}</p>
          <div class="flex items-center gap-2">
            <TextInputV2
              class="flex-1"
              appearance="large"
              placeholder={language.t("sandbox.add.imagePlaceholder")}
              value={store.path}
              disabled={props.disabled}
              onInput={(event) => setStore({ path: event.currentTarget.value, problem: null, checking: false })}
              onChange={(event) => void check(event.currentTarget.value)}
            />
            <ButtonV2 variant="neutral" disabled={props.disabled} onClick={pick}>
              {language.t("sandbox.add.choose")}
            </ButtonV2>
            <Show when={store.path && !props.disabled}>
              <ButtonV2
                variant="neutral"
                onClick={() => setStore({ path: "", problem: null, checking: false, checkedPath: null })}
              >
                {language.t("sandbox.add.imageClear")}
              </ButtonV2>
            </Show>
          </div>
          <Show when={store.checking}>
            <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.add.imageChecking")}</p>
          </Show>
          {/* The only line here that reports a problem, so it is the only one
            in the danger colour — "checking" and "this image can be used" sit
            beside it in the muted one. role="alert" matches how the other v2
            dialogs announce an inline validation failure. */}
          <Show when={message()}>
            {(text) => (
              <p role="alert" class="text-12 text-v2-state-fg-danger">
                {text()}
              </p>
            )}
          </Show>
          <Show when={store.checkedPath === store.path && store.path && !store.problem}>
            <p class="text-12 text-v2-text-text-muted">{language.t("sandbox.add.imageOk")}</p>
          </Show>
        </>
      ),
  }
}
