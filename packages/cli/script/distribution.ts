import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

export function distribution() {
  const registry = process.env.OPENCODE_TRUSTED_COMPONENTS
  const approved = registry ? JSON.parse(readFileSync(registry, "utf8")).packages : {}
  if (
    !approved ||
    typeof approved !== "object" ||
    Array.isArray(approved) ||
    Object.values(approved).some((hash) => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash))
  )
    throw new Error("Expected a packages map with SHA-256 digests in OPENCODE_TRUSTED_COMPONENTS")
  const build =
    process.env.OPENCODE_FORK_BUILD ??
    `bigexxx-${execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8", cwd: import.meta.dirname }).trim()}`
  return {
    OPENCODE_MANUAL_UPDATES_ONLY: JSON.stringify(process.env.OPENCODE_MANUAL_UPDATES_ONLY !== "0"),
    OPENCODE_FORK_BUILD: JSON.stringify(build),
    OPENCODE_TRUSTED_PACKAGES: JSON.stringify(approved),
  }
}
