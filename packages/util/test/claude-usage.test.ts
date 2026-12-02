import { expect, test } from "bun:test"
import { claudeWeeklyWindows } from "../src/claude-usage.js"

test("keeps the weekly plan and Fable counters separate even when Fable is not the active restriction", () => {
  const resets_at = "2026-11-30T01:00:00Z"

  const output = JSON.stringify({
    type: "control_response",
    response: {
      request_id: "weekly-usage",
      subtype: "success",
      response: {
        rate_limits_available: true,
        rate_limits: {
          limits: [
            { kind: "five_hour", percent: 0, resets_at },
            { kind: "weekly_all", percent: 27, resets_at },
            {
              kind: "weekly_scoped",
              percent: 80,
              resets_at,
              scope: { model: { display_name: "Fable" } },
              is_active: false,
            },
          ],
        },
      },
    },
  })

  expect(claudeWeeklyWindows(`{}\n${output}`)).toEqual([
    { name: "Weekly", remainingPercent: 73, resetsAt: Date.parse(resets_at) },
    { name: "Fable", remainingPercent: 20, resetsAt: Date.parse(resets_at) },
  ])
  expect(claudeWeeklyWindows("")).toEqual([])
})
