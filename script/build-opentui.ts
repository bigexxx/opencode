import path from "node:path"
import { mkdir } from "node:fs/promises"

// Update this together with the local file dependencies after reviewing the fork changes.
const commit = "63082cb13e156173a4ae91f9bee200a9b6f7c1d3"
const directory = path.resolve(import.meta.dirname, "../../opentui")
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: directory })
if (revision.exitCode !== 0 || revision.stdout.toString().trim() !== commit) {
  throw new Error(`Expected the OpenTUI checkout at ${directory} to be at ${commit}`)
}
const changes = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=no"], { cwd: directory })
if (changes.exitCode !== 0 || changes.stdout.length > 0) {
  throw new Error("Commit and review OpenTUI changes, then update the pinned revision before rebuilding")
}

for (const args of [
  ["install", "--frozen-lockfile"],
  ["run", "build"],
]) {
  const child = Bun.spawn([process.execPath, ...args], { cwd: directory, stdout: "inherit", stderr: "inherit" })
  if ((await child.exited) !== 0) throw new Error(`OpenTUI ${args.join(" ")} failed`)
}

// Pack the built distributions so Bun gives every consumer one package identity.
// Directory dependencies otherwise produce duplicate Renderable classes at peer boundaries.
const output = path.resolve(import.meta.dirname, "../.cache/opentui")
await mkdir(output, { recursive: true })
for (const relative of [
  "packages/core/dist",
  "packages/solid/dist",
  "packages/keymap/dist",
  "packages/core/node_modules/@opentui/core-darwin-arm64",
]) {
  const child = Bun.spawn([process.execPath, "pm", "pack", "--ignore-scripts", "--destination", output, "--quiet"], {
    cwd: path.join(directory, relative),
    stdout: "inherit",
    stderr: "inherit",
  })
  if ((await child.exited) !== 0) throw new Error(`Failed to pack ${relative}`)
}
