import type { SessionMessageAssistantTool } from "@opencode/client/promise"
import { type UiI18n, useI18n } from "@opencode/ui/context/i18n"
import { Predicate } from "effect"
import { createMemo, Show } from "solid-js"
import {
  currentToolFailed,
  currentToolInput,
  currentToolMetadata,
  executeToolCalls,
} from "../message/current-tool-state"
import { toolName, toolStopped } from "../timeline/facts"

// The preview surfaces a tool's target, not an arbitrary serialization of its arguments.
// SAFETY: tool input is an open record. Only the named scalar fields below are read, after narrowing.
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- see SAFETY above
type Input = Record<string, unknown>

export function activityText(text: string | undefined) {
  return text?.slice(0, 240).replace(/\s+/g, " ").trim() || undefined
}

export function describeActivity(name: string, input: Input | undefined, i18n: UiI18n) {
  const text = (key: string) => {
    const value = input?.[key]

    return Predicate.isString(value) ? activityText(value) : undefined
  }

  const path = () => text("path") ?? text("filePath") ?? text("file_path")
  const target = text("description")

  switch (toolName(name)) {
    case "shell":
      return { action: i18n.t("ui.tool.activity.runCommand"), target: text("command"), code: true }
    case "subagent":
      return { action: i18n.t("ui.tool.activity.delegate"), target: target ?? text("agent") }
    case "read":
      return { action: i18n.t("ui.tool.activity.readFile"), target: path(), code: true }
    case "list":
      return { action: i18n.t("ui.tool.activity.listFiles"), target: path(), code: true }
    case "glob":
      return { action: i18n.t("ui.tool.activity.findFiles"), target: text("pattern") ?? path(), code: true }
    case "grep":
      return { action: i18n.t("ui.tool.activity.searchFiles"), target: text("pattern") ?? path(), code: true }
    case "edit":
    case "write":
    case "patch":
      return { action: i18n.t("ui.tool.activity.changeFiles"), target: path(), code: true }
    case "skill":
      return { action: i18n.t("ui.tool.skill"), target: text("name") ?? text("id") }
    case "websearch":
      return { action: i18n.t("ui.tool.searchWeb"), target: text("query") }
    case "webfetch":
    case "browser.tabs.open":
    case "browser.navigate":
      return { action: i18n.t("ui.tool.activity.openPage"), target: path() ?? text("url"), code: true }
    case "browser.tabs.list":
      return { action: i18n.t("ui.tool.activity.listTabs") }
    case "browser.find":
      return { action: i18n.t("ui.tool.activity.findOnPage"), target: text("text") ?? text("query") }
    case "browser.click":
      return { action: i18n.t("ui.tool.activity.clickOnPage"), target }
    case "browser.snapshot":
      return { action: i18n.t("ui.tool.activity.readPage") }
    case "browser.screenshot":
      return { action: i18n.t("ui.tool.activity.screenshot") }
    case "execute":
      return { action: i18n.t("ui.tool.activity.runScript") }
  }

  const parts = name.split(".")
  const operation = parts.pop() || name

  const label = (value: string) =>
    value
      .replace(/([a-z\d])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .replace(/^./, (char) => char.toUpperCase())

  const source = parts[0]

  return {
    action: source
      ? i18n.t("ui.tool.activity.named", {
          action: operation === "exec" ? i18n.t("ui.tool.activity.runCommand") : label(operation),
          source: label(source),
        })
      : label(operation),
    target: target ?? text("query") ?? path() ?? text("url") ?? text("target") ?? text("name"),
  }
}

export function activeCall<T extends { status: string }>(calls: readonly T[]) {
  return (
    calls.findLast((call) => call.status === "running") ??
    calls.findLast((call) => call.status === "error") ??
    calls.at(-1)
  )
}

export function ToolActivityStatus(props: { status?: string }) {
  const i18n = useI18n()

  const label = () => {
    switch (props.status) {
      case "streaming":
        return i18n.t("ui.tool.activity.preparing")
      case "running":
        return i18n.t("ui.tool.execute.running")
      case "completed":
        return i18n.t("ui.tool.execute.completed")
      case "error":
        return i18n.t("ui.toolErrorCard.failed")
      case "stopped":
        return i18n.t("ui.timeline.shell.stopped")
    }
  }

  return (
    <Show when={label()}>
      <span data-slot="tool-activity-status" data-status={props.status}>
        {label()}
      </span>
    </Show>
  )
}

export function ToolGroupPreview(props: {
  parts: readonly (
    | SessionMessageAssistantTool
    | { type: "text" | "reasoning" | "notice" | "shell" | "file" | "event" }
  )[]
}) {
  const i18n = useI18n()

  const preview = createMemo(() => {
    const pending = props.parts.findLast(
      (part) => part.type === "tool" && (part.state.status === "running" || part.state.status === "streaming"),
    )

    const tool = pending ?? props.parts.findLast((part) => part.type === "tool")

    if (tool?.type !== "tool") return
    const meta = currentToolMetadata(tool)
    const call = tool.name === "execute" ? activeCall(executeToolCalls(meta)) : undefined
    const activity = describeActivity(call?.tool ?? tool.name, call?.input ?? currentToolInput(tool), i18n)

    const status = toolStopped(tool)
      ? "stopped"
      : currentToolFailed(tool)
        ? "error"
        : (call?.status ?? tool.state.status)

    return { ...activity, status }
  })

  return (
    <Show when={preview()}>
      {(activity) => (
        <div data-slot="tool-group-preview">
          <bdi data-slot="tool-activity-action">{activity().action}</bdi>
          <Show when={activity().target}>
            <bdi data-slot="tool-activity-target" dir={activity().code ? "ltr" : "auto"} data-code={activity().code}>
              {activity().target}
            </bdi>
          </Show>
          <ToolActivityStatus status={activity().status} />
        </div>
      )}
    </Show>
  )
}
