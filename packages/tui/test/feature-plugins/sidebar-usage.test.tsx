/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { OpenCode } from "@opencode/client"
import type { Context } from "@opencode/plugin/tui/context"
import type { Provider } from "@opencode/schema/provider"
import { SidebarUsage } from "../../src/feature-plugins/sidebar/usage"

test("sidebar renders subscription windows and hides unsupported accounts", async () => {
  const cases: Provider.Usage[] = [
    {
      status: "available",
      windows: [
        { name: "Weekly", remainingPercent: 25, resetsAt: 1800500000000 },
        { name: "5-hour", remainingPercent: 0, resetsAt: 1800000000000 },
      ],
    },
    { status: "unavailable", windows: [] },
    { status: "unsupported", windows: [] },
  ]
  for (const usage of cases) {
    const loaded = Promise.withResolvers<void>()
    const color = RGBA.fromInts(200, 200, 200)
    const context = {
      theme: {
        text: {
          base: color,
          muted: color,
          feedback: {
            error: { base: color },
            warning: { base: color },
            success: { base: color },
          },
        },
      },
      data: {
        session: { get: () => ({ location: { directory: "/workspace" } }) },
        location: { provider: { list: () => [{ id: "openai" }] } },
      },
      client: OpenCode.make({
        baseUrl: "http://localhost:4096",
        fetch: Object.assign(
          async (input: Parameters<typeof fetch>[0]) => {
            const url = new URL(input instanceof Request ? input.url : String(input))
            expect(url.pathname).toBe("/api/provider/openai/usage")
            expect(url.searchParams.get("location[directory]")).toBe("/workspace")
            loaded.resolve()
            return Response.json({ location: { directory: "/workspace" }, data: usage })
          },
          { preconnect: fetch.preconnect },
        ),
      }),
    } as unknown as Context
    const app = await testRender(() => <SidebarUsage context={context} sessionID="session" />, {
      width: 33,
      height: 16,
    })
    try {
      await loaded.promise
      for (let attempt = 0; attempt < 20; attempt++) {
        await app.renderOnce()
        if (app.captureCharFrame().includes("account-wide")) break
        await Bun.sleep(5)
      }
      const frame = app.captureCharFrame()
      if (usage.status === "unsupported") {
        expect(frame).not.toContain("Usage")
        continue
      }
      expect(frame).toContain("OpenAI account-wide limits")
      if (usage.status === "unavailable") {
        expect(frame).toContain("Usage limits unavailable")
        continue
      }
      expect(frame).toContain("Weekly: 25% left")
      expect(frame).toContain("━━━━━───────────────")
      expect(frame).toContain("5-hour: 0% left")
      expect(frame).toContain("Resets")
    } finally {
      app.renderer.destroy()
    }
  }
})
