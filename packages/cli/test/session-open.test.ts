import { expect, test } from "bun:test"
import path from "node:path"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { isolatedEnv } from "./fixture/environment"

test("takes the ID from the shell but rejects a server URL with credentials before opening Desktop", async () => {
  const result = await cli(["--server", "https://user:fixture@backend.example"], "ses_current")

  expect(result.stderr).toContain("Expected an HTTP(S) --server URL without credentials")
  expect(result.code).not.toBe(0)
  expect(result.stdout).not.toContain("Opening request sent")
})

test("requires an ID rather than selecting the last session", async () => {
  const result = await cli([])

  expect(result.stderr).toContain("Pass a session ID")
  expect(result.code).not.toBe(0)
  expect(result.stdout).not.toContain("opencode://")
})

async function cli(args: string[], sessionID?: string) {
  await using directory = await tmpdir("opencode-session-open-")
  const child = Bun.spawn([process.execPath, "run", "src/index.ts", "session", "open", ...args], {
    cwd: path.resolve(import.meta.dir, ".."),
    env: isolatedEnv(directory.path, { OPENCODE_SESSION_ID: sessionID }),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  return { stdout, stderr, code }
}
