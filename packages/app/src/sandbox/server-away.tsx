import { LoaderV2 } from "@opencode-ai/ui/v2/loader-v2"
import { useLanguage } from "@/context/language"

// Stands in for a server-scoped route whose server exists but is not connected
// right now — a sandbox restarting to apply a mounted folder is gone for a
// second or two, and its tabs stay open across that gap (context/tabs.tsx).
//
// The alternative is what the routes did before: mount their providers with no
// connection, which sends the tab's requests to whichever server is selected
// instead — answering "this session cannot be found" about a session that is
// fine, or handing a sandbox draft the local machine's composer. This says what
// is actually happening, and the route swaps back to the real thing on its own
// the moment the server answers again.
//
// The spinner is the point: this state always ends by itself, so it should read
// as waiting rather than as something the user has to act on.
//
// Deliberately says nothing about *which* server. The only name available here
// is the routing key (`sandbox:<name>`) — the connection that would carry a
// display name is exactly what is missing — and printing an internal id at
// someone waiting a second or two is noise. The tab they are looking at already
// says which one it is.
export function ServerAway() {
  const language = useLanguage()
  // `w-full` because the shell's <main> is `flex flex-col items-start`: a child
  // that does not claim the width shrinks to its content and sits against the
  // sidebar, which centred this block inside its own 496px instead of in the
  // pane. The session page claims the width the same way.
  return (
    <div class="w-full flex-1 min-h-0 overflow-hidden">
      {/* No bottom padding, unlike the session-not-found screen it is modelled
          on: that one sits above a composer and has to clear it, while this
          replaces the whole route, so the offset only pushed the block off
          centre. */}
      <div class="h-full px-6 flex flex-col items-center justify-center text-center gap-2">
        <LoaderV2 class="mb-1 text-v2-icon-icon-muted" width={20} height={20} />
        <div class="text-16-medium text-text max-w-md">{language.t("session.error.disconnected")}</div>
        <div class="text-13-regular text-text-weak max-w-md">
          {language.t("session.error.disconnected.description")}
        </div>
      </div>
    </div>
  )
}
