import { Flag } from "@opencode/core/flag"
import { Integration } from "@opencode/core/integration"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Provider } from "@opencode/core/provider"
import { ProviderUsage } from "@opencode/core/provider/usage"
import { AbsolutePath } from "@opencode/core/schema"
import { ProviderNotFoundError } from "@opencode/protocol/errors"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { locationErrors, response } from "../location"

export const ProviderHandler = HttpApiBuilder.group(Api, "server.provider", (handlers) =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    const locations = yield* LocationServiceMap.Service
    const services = locations.get(Location.Ref.make({ directory: AbsolutePath.make(global.config) }))
    const claudeEnabled = Flag.enabled("claude_subscription_usage").pipe(Effect.provide(services), locationErrors)
    return handlers
      .handle(
        "provider.usage",
        Effect.fn(function* (ctx) {
          if (ctx.params.providerID === Provider.ID.claudeAgent && (yield* claudeEnabled))
            return yield* response(ProviderUsage.readClaude())
          const integration = yield* Integration.Service
          return yield* response(ProviderUsage.read(integration, ctx.params.providerID))
        }),
      )
      .handle(
        "provider.list",
        Effect.fnUntraced(function* () {
          const providers = yield* Provider.Service
          return yield* response(providers.available())
        }),
      )
      .handle(
        "provider.get",
        Effect.fnUntraced(function* (ctx) {
          const providers = yield* Provider.Service
          const provider = yield* providers.get(ctx.params.providerID)
          if (!provider)
            return yield* new ProviderNotFoundError({
              providerID: ctx.params.providerID,
              message: `Provider not found: ${ctx.params.providerID}`,
            })
          return yield* response(Effect.succeed(provider))
        }),
      )
  }),
)
