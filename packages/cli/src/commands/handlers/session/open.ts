import { execFile } from "node:child_process"
import { EOL } from "node:os"
import { promisify } from "node:util"
import { Effect, Option } from "effect"
import { createSessionLink, validSessionLinkID } from "@opencode/util/session-link"
import { Commands, Server, Standalone } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export default Runtime.handler(
  Commands.commands.session.commands.open,
  Effect.fn("cli.session.open")(function* (input) {
    const sessionID = Option.getOrElse(input.sessionID, () => process.env.OPENCODE_SESSION_ID ?? "")

    if (!sessionID)
      return yield* Effect.fail(new Error("Pass a session ID or run this command from a session with OPENCODE_SESSION_ID."))

    if (!validSessionLinkID(sessionID)) return yield* Effect.fail(new Error("Invalid OpenCode session ID."))

    const standalone = yield* Effect.serviceOption(Standalone)

    if (Option.getOrElse(standalone, () => false))
      return yield* Effect.fail(new Error("Desktop cannot open a private --standalone server. Use a shared server."))

    const server = yield* Effect.serviceOption(Server).pipe(Effect.map(Option.flatten))
    const link = createSessionLink({ sessionID, server: Option.getOrUndefined(server) })

    if (!link)
      return yield* Effect.fail(new Error("Expected an HTTP(S) --server URL without credentials, query, or fragment."))

    yield* Effect.tryPromise({
      try: () => openDesktop(link),
      catch: (cause) =>
        new Error(
          "Could not open OpenCode Desktop. Check that it is installed on this computer and registered to open opencode:// links.",
          { cause },
        ),
    })
    process.stdout.write("Opening request sent to OpenCode Desktop." + EOL)
  }),
)

async function openDesktop(url: string) {
  const run = promisify(execFile)
  const options = { timeout: 10_000, windowsHide: true }

  if (process.platform === "darwin") return run("/usr/bin/open", [url], options)

  if (process.platform === "win32") {
    await run("reg.exe", ["query", "HKCR\\opencode\\shell\\open\\command", "/ve"], options)

    return run("rundll32.exe", ["url.dll,FileProtocolHandler", url], options)
  }

  const handler = await run("xdg-mime", ["query", "default", "x-scheme-handler/opencode"], options)

  if (!handler.stdout.trim()) throw new Error("No application is registered for opencode://.")

  return run("xdg-open", [url], options)
}
