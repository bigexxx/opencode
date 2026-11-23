import { useQuery } from "@tanstack/solid-query"
import type { LocationRef } from "@opencode/client/promise"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"

export const weeklyPlans = ["ChatGPT", "Claude Code", "Fable"] as const

type Plan = (typeof weeklyPlans)[number]

/** Both surfaces observe the same counters. Inactive session tabs never start a timer or spawn Claude Code. */
export function useWeeklyUsage(location: () => LocationRef, surface: "header" | "dialog") {
  const platform = usePlatform()
  const sdk = useServerSDK()

  const options = () => ({
    enabled: platform.platform === "desktop",
    staleTime: 60_000,
    refetchInterval: surface === "header" ? 300_000 : (false as const),
    refetchOnMount: surface === "dialog" ? ("always" as const) : true,
    retry: false,
  })

  const chatgpt = useQuery(() => ({
    ...options(),
    queryKey: [sdk.scope, "weekly-chatgpt", location().directory, location().workspaceID],
    queryFn: async ({ signal }) => {
      const r = await sdk.api.provider.usage(
        { location: location(), providerID: "openai" },
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        },
      )

      return r.data.windows.find((w) => w.name === "Weekly") ?? null
    },
  }))

  const claude = useQuery(() => ({
    ...options(),
    queryKey: ["desktop", "weekly-claude"],
    queryFn: () => platform.claudeWeeklyUsage?.() ?? Promise.resolve([]),
  }))

  return {
    loading: (name: Plan) => (name === "ChatGPT" ? chatgpt.isLoading : claude.isLoading),
    window: (name: Plan) =>
      name === "ChatGPT"
        ? chatgpt.isSuccess && chatgpt.data
        : claude.isSuccess && claude.data.find((w) => (name === "Fable" ? /fable/i.test(w.name) : w.name === "Weekly")),
  }
}
