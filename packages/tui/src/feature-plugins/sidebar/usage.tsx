import { Plugin } from "@opencode/plugin/tui"
import type { Provider } from "@opencode/schema/provider"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"

export function SidebarUsage(props: { context: Plugin.Context; sessionID: string }) {
  const theme = props.context.theme
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const location = createMemo(() => session()?.location)
  const enabled = createMemo(() =>
    (props.context.data.location.provider.list(location()) ?? []).some((provider) => provider.id === "openai"),
  )
  const [usage, setUsage] = createSignal<Provider.Usage>()

  createEffect(() => {
    const ref = location()
    setUsage(undefined)
    if (!ref || !enabled()) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      const result = await props.context.client.provider
        .usage({ providerID: "openai", location: ref }, { signal: controller.signal })
        .then((response) => response.data)
        .catch(() => undefined)
      if (controller.signal.aborted) return
      setUsage(result ?? { status: "unavailable", windows: [] })
      timer = setTimeout(refresh, 60_000)
    }
    void refresh()
    onCleanup(() => {
      controller.abort()
      clearTimeout(timer)
    })
  })

  return (
    <Show when={usage() && usage()?.status !== "unsupported"}>
      <box gap={1}>
        <box>
          <text fg={theme.text.base}>
            <b>Usage</b>
          </text>
          <text fg={theme.text.muted}>OpenAI account-wide limits</text>
        </box>
        <Show
          when={usage()?.status === "available"}
          fallback={<text fg={theme.text.muted}>Usage limits unavailable</text>}
        >
          <For each={usage()?.windows}>
            {(window) => {
              const filled = () => Math.round(window.remainingPercent / 5)
              const color = () =>
                window.remainingPercent <= 10
                  ? theme.text.feedback.error.base
                  : window.remainingPercent <= 25
                    ? theme.text.feedback.warning.base
                    : theme.text.feedback.success.base
              return (
                <box>
                  <text fg={theme.text.base}>
                    {window.name}: {Math.floor(window.remainingPercent)}% left
                  </text>
                  <text>
                    <span style={{ fg: color() }}>{"━".repeat(filled())}</span>
                    <span style={{ fg: theme.text.muted }}>{"─".repeat(20 - filled())}</span>
                  </text>
                  <text fg={theme.text.muted}>
                    Resets{" "}
                    {new Date(window.resetsAt).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </text>
                </box>
              )
            }}
          </For>
        </Show>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "opencode.sidebar.usage",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarUsage context={context} sessionID={props.sessionID} />,
    })
  },
})
