import { For } from "solid-js"
import type { LocationRef } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { Tooltip } from "@opencode/ui/tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import { useWeeklyUsage, weeklyPlans } from "./weekly"

export function WeeklyUsageIndicators(props: { location: LocationRef; compact: boolean; open: () => void }) {
  const language = useLanguage()
  const usage = useWeeklyUsage(() => props.location, "header")
  const short = { ChatGPT: "GPT", "Claude Code": "Claude", Fable: "Fable" }

  return (
    <div role="group" aria-label={language.t("usage.weeklySubscriptions")} class="flex shrink-0 items-center">
      <For each={weeklyPlans}>
        {(name) => {
          const percent = () => {
            const row = usage.window(name)

            return row ? Math.round(row.remainingPercent) : undefined
          }

          const label = () => {
            const value = percent()

            const status =
              value === undefined
                ? language.t(usage.loading(name) ? "usage.weeklyLoading" : "usage.weeklyUnavailable")
                : language.t("usage.weeklyRemaining", { percent: value })

            return `${name} · ${status}`
          }

          return (
            <Tooltip value={label()} placement="bottom">
              <Button
                variant="ghost-muted"
                class="px-1.5!"
                aria-label={label()}
                aria-haspopup="dialog"
                onClick={props.open}
              >
                <span class="flex flex-col gap-0.5 text-v2-text-text-muted">
                  <span class="flex items-center gap-1 text-[11px] leading-4 tabular-nums">
                    <span>{props.compact ? short[name][0] : short[name]}</span>
                    <bdi>{percent() === undefined ? "—" : `${percent()}%`}</bdi>
                  </span>
                  <span aria-hidden="true" class="flex h-0.5 overflow-hidden rounded-full bg-v2-background-bg-layer-04">
                    <span class="bg-current" style={{ width: `${percent() ?? 0}%` }} />
                  </span>
                </span>
              </Button>
            </Tooltip>
          )
        }}
      </For>
    </div>
  )
}
