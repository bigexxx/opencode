import { createEffect, createMemo, onCleanup, untrack } from "solid-js"
import { useNavigate } from "@solidjs/router"
import type { SessionLinkTarget } from "@opencode/util/session-link"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { isSessionNotFoundError } from "@/runtime/server/errors"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { showToast } from "@/shell/notifications/toast"
import { sessionHref } from "@/shell/routes/session"
import { useTabs } from "@/shell/tabs/tabs"
import { INITIAL_DEEP_LINK_STATE, transitionDeepLinks, type DeepLinkEffect, type DeepLinkEvent } from "./machine"

/** Opens the `opencode://` links the desktop app receives, for as long as the shell lives. */
export function useDeepLinks() {
  const platform = usePlatform()

  if (!platform.onDeepLinks) return

  const servers = useServers()
  const global = useGlobal()
  const tabs = useTabs()
  const navigate = useNavigate()
  const language = useLanguage()
  const lifetime = new AbortController()

  onCleanup(() => lifetime.abort())

  const own = createMemo(() => servers.list.find(ServerConnection.builtin))

  // The app's own server can open projects: connected, with its project list loaded.
  const ready = createMemo(() => {
    const conn = own()
    const ctx = conn && global.serverCtx(ServerConnection.key(conn))

    return !!ctx && ctx.sdk.connection.status() === "connected" && ctx.sync.project.ready()
  })

  const machine = { state: INITIAL_DEEP_LINK_STATE }

  const dispatch = (event: DeepLinkEvent) => {
    const next = transitionDeepLinks(machine.state, event)
    machine.state = next.state
    next.effects.forEach(run)
  }

  // Run ready links in order so overlapping lookups cannot race to open or select a tab.
  const opening = { last: Promise.resolve() }

  const run = ({ link }: DeepLinkEffect) => {
    opening.last = opening.last.then(async () => {
      if (lifetime.signal.aborted) return

      if (link.type === "open-session") return openSession(link)

      const conn = own()
      const ctx = conn && global.serverCtx(ServerConnection.key(conn))

      if (!conn || !ctx) return
      const project = await ctx.projects.add(link.directory)

      if (!project || lifetime.signal.aborted) return

      const prompt = link.type === "new-session" ? link.prompt : undefined

      await tabs.newDraft({ server: ServerConnection.key(conn), directory: project.worktree }, prompt)
    })
    // A tab that failed to open must not stop the links after it.
    opening.last = opening.last.catch(() => undefined)
  }

  async function openSession(link: SessionLinkTarget) {
    // Use an existing connection. The link cannot add a server or supply credentials.
    const conn = link.server ? ServerConnection.forSessionLink(servers.list, link.server) : own()
    const server = conn && ServerConnection.key(conn)
    const ctx = server && global.serverCtx(server)

    const fail = (reason: "notFound" | "unavailable") =>
      showToast({
        variant: "error",
        title: language.t("deepLink.session.failed"),
        description: language.t(`deepLink.session.${reason}`, { sessionID: link.sessionID }),
      })

    if (!server || !ctx) {
      fail("unavailable")

      return
    }

    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)])

    const session = await ctx.sdk.api.session.get({ sessionID: link.sessionID }, { signal }).catch((cause) => {
      if (!lifetime.signal.aborted) fail(isSessionNotFoundError(cause, link.sessionID) ? "notFound" : "unavailable")
    })

    if (!session || lifetime.signal.aborted) return
    ctx.data.session.remember(session)
    navigate(sessionHref(server, session.id))
  }

  createEffect(() => {
    const value = !tabs.ready() || !servers.hydrated() ? "starting" : ready() ? "projects-ready" : "shell-ready"
    const event: DeepLinkEvent = { type: "readiness", value }
    untrack(() => dispatch(event))
  })

  onCleanup(platform.onDeepLinks((urls) => dispatch({ type: "links.received", urls })))
}
