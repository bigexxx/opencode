// Substituted by the CLI compiler. A project or a runtime environment cannot opt a release out.
declare const OPENCODE_MANUAL_UPDATES_ONLY: boolean
declare const OPENCODE_FORK_BUILD: string
declare const OPENCODE_TRUSTED_PACKAGES: Record<string, string>

export const manualUpdates = typeof OPENCODE_MANUAL_UPDATES_ONLY === "boolean" && OPENCODE_MANUAL_UPDATES_ONLY
export const forkBuild = typeof OPENCODE_FORK_BUILD === "string" ? OPENCODE_FORK_BUILD : undefined
export const trustedPackages = new Map(
  Object.entries(typeof OPENCODE_TRUSTED_PACKAGES === "object" ? OPENCODE_TRUSTED_PACKAGES : {}),
)
