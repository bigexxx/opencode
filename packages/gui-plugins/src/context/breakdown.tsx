import { createMemo, For, Show } from "solid-js"
import type { SessionMessageContextEstimate } from "@opencode/client/promise"
import { usePlugin } from "@opencode/plugin/gui"
import { useI18n } from "@opencode/ui/context/i18n"

export function ContextBreakdown(props: { rows?: SessionMessageContextEstimate }) {
  const ctx = usePlugin()
  const i18n = useI18n()
  const number = createMemo(() => new Intl.NumberFormat(i18n.locale()))
  const percent = createMemo(() => new Intl.NumberFormat(i18n.locale(), { style: "percent", maximumFractionDigits: 1 }))

  const groups = createMemo(() => {
    const grouped = new Map<string, SessionMessageContextEstimate>()

    for (const row of props.rows ?? []) {
      const rows = grouped.get(row.category)

      if (rows) rows.push(row)
      else grouped.set(row.category, [row])
    }

    return Array.from(grouped, ([category, rows]) => ({
      category,
      tokens: rows.reduce((sum, row) => sum + row.tokens, 0),
      details: rows.filter((row) => row.name).toSorted((a, b) => b.tokens - a.tokens),
    })).toSorted((a, b) => b.tokens - a.tokens)
  })

  const total = createMemo(() => groups().reduce((sum, group) => sum + group.tokens, 0))

  return (
    <section class="flex flex-col gap-3">
      <h3 class="text-12-medium text-text-strong">{ctx.t("breakdown.title")}</h3>
      <Show
        when={total() > 0}
        fallback={<p class="text-12-regular text-text-weak">{ctx.t("breakdown.unavailable")}</p>}
      >
        <div class="text-12-regular text-text-weak">
          {ctx.t("breakdown.estimate", { tokens: number().format(total()) })}
        </div>
        <For each={groups()}>
          {(group) => {
            const line = () => (
              <span class="inline-flex w-full items-baseline justify-between gap-2">
                <span>{ctx.t(`breakdown.${group.category}`)}</span>
                <bdi class="shrink-0 tabular-nums">
                  {number().format(group.tokens)} · {percent().format(group.tokens / total())}
                </bdi>
              </span>
            )

            return (
              <div class="flex flex-col gap-1 text-12-regular text-text-base">
                <Show when={group.details.length} fallback={line()}>
                  <details open={group.category === "skills"}>
                    <summary class="cursor-pointer rounded-sm">
                      <span class="inline-block w-[calc(100%-1.5em)]">{line()}</span>
                    </summary>
                    <ul class="m-0 list-none ps-4 py-1">
                      <For each={group.details}>
                        {(row) => (
                          <li class="flex items-baseline justify-between gap-2 py-0.5 text-text-weak">
                            <bdi class="min-w-0 break-all">{row.name}</bdi>
                            <bdi class="shrink-0 tabular-nums">{number().format(row.tokens)}</bdi>
                          </li>
                        )}
                      </For>
                    </ul>
                  </details>
                </Show>
                <div class="h-1 rounded-full overflow-hidden bg-v2-background-bg-layer-03" aria-hidden="true">
                  <div class="h-full bg-v2-icon-icon-accent" style={{ width: `${(100 * group.tokens) / total()}%` }} />
                </div>
              </div>
            )
          }}
        </For>
      </Show>
    </section>
  )
}
