// Matches the session links Desktop accepts (`packages/app/src/shell/deep-links/machine.ts`): one ID with no traversal,
// separators, whitespace, control or bidirectional characters.
export function validSessionLinkID(value: string) {
  return value.length <= 256 && !value.includes("..") && /^ses[A-Za-z0-9._-]+$/.test(value)
}

/** `opencode://session/<id>`: Desktop opens the session from its own server, else the first saved server that has it. */
export function createSessionLink(sessionID: string) {
  if (!validSessionLinkID(sessionID)) return

  return `opencode://session/${sessionID}`
}
