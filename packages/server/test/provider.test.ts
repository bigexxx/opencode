import { expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { Plugin } from "@opencode/plugin/effect"
import { Context, Deferred, Effect, Layer } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { withEnv } from "../../core/test/fixture/env"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"
import { createRoutes } from "../src/routes"

it.live("only the global server opt-in exposes Claude subscription usage to authenticated clients", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped("opencode-provider-usage-")
    const global = path.join(tmp.path, "global")
    const project = path.join(tmp.path, "project")
    const config = JSON.stringify({ experimental: { claude_subscription_usage: true } })
    yield* Effect.promise(() => fs.mkdir(global))
    yield* Effect.promise(() => fs.mkdir(project))
    yield* Effect.promise(() => fs.writeFile(path.join(project, "opencode.json"), config))
    const options = {
      password: "secret",
      database: { path: ":memory:" },
      config: { directory: global },
      fs: { filewatcher: false },
      models: { fetch: false },
    } as const
    const url = new URL("/api/provider/claude-agent/usage", "http://opencode.local")
    url.searchParams.set("location[directory]", project)
    const request = () => new Request(url, { headers: { authorization: `Basic ${btoa("opencode:secret")}` } })
    yield* withEnv({ OPENCODE_CLAUDE_PATH: path.join(tmp.path, "missing-claude"), OPENCODE_FLAGS: undefined }, () =>
      Effect.gen(function* () {
        const disabled = yield* ServerFetch.make(options)
        const denied = yield* Effect.promise(() => disabled(request()))
        expect(yield* Effect.promise(() => denied.json())).toMatchObject({
          data: { status: "unsupported", windows: [] },
        })
        const enabled = yield* ServerFetch.make({ ...options, config: { ...options.config, content: config } })
        const unauthenticated = yield* Effect.promise(() => enabled(new Request(url)))
        expect(unauthenticated.status).toBe(401)
        const missing = yield* Effect.promise(() => enabled(request()))
        expect(missing.status).toBe(200)
        expect(yield* Effect.promise(() => missing.json())).toMatchObject({
          data: { status: "unavailable", windows: [] },
        })
      }),
    )
  }),
)

it.live(
  "catalog reads answer while plugins are still activating",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("opencode-provider-endpoints-")
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const context = yield* Layer.build(
        createRoutes({
          password: "secret",
          database: { path: ":memory:" },
          models: { fetch: false },
          fs: { filewatcher: false },
          config: {
            directory: tmp.path,
            project: false,
            content: JSON.stringify({
              providers: {
                custom: {
                  name: "Configured Custom Provider",
                  package: "@opencode/ai/providers/openai-compatible",
                  settings: { apiKey: "secret" },
                  models: { chat: {} },
                },
              },
              agents: { reviewer: { description: "Reviews changes" } },
            }),
          },
        }).pipe(Layer.provide(HttpServer.layerServices)),
      )
      const sdk = Context.get(context, SdkPlugins.Service)
      yield* sdk.register(
        Plugin.define({
          id: "slow-plugin",
          effect: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(release)
            }),
        }),
      )
      const handler = Context.get(context, HttpRouter.HttpRouter)
        .asHttpEffect()
        .pipe(HttpEffect.toWebHandlerWith(context))
      const request = (method: "GET" | "POST", route: string) =>
        Effect.promise((signal) => {
          const url = new URL(route, "http://opencode.local")
          url.searchParams.set("location[directory]", tmp.path)
          return handler(
            new Request(url, {
              method,
              headers: { authorization: `Basic ${btoa("opencode:secret")}` },
              signal,
            }),
          )
        })
      // Config providers and agents activate after SDK plugins. Reads return the current snapshot without waiting,
      // and clients refresh on the matching *.updated events.
      yield* request("GET", "/api/provider").pipe(Effect.timeout("2 seconds"))
      yield* Deferred.await(started)
      for (const route of ["/api/provider", "/api/agent", "/api/model", "/api/skill", "/api/integration"]) {
        const response = yield* request("GET", route).pipe(Effect.timeout("2 seconds"))
        expect(response.status).toBe(200)
      }
      const list = yield* request("GET", "/api/provider").pipe(Effect.timeout("2 seconds"))
      expect(yield* Effect.promise(() => list.json())).toMatchObject({
        location: { directory: tmp.path },
        data: expect.not.arrayContaining([expect.objectContaining({ id: "custom" })]),
      })
      const get = yield* request("GET", "/api/provider/custom").pipe(Effect.timeout("2 seconds"))
      expect(get.status).toBe(404)
      expect(yield* Effect.promise(() => get.json())).toMatchObject({
        _tag: "ProviderNotFoundError",
        providerID: "custom",
      })
      yield* Deferred.succeed(release, undefined)
    }),
  15_000,
)
