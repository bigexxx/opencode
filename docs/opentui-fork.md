# OpenTUI and Finder paste

The Rune branch uses matching upstream OpenTUI 0.9.18 packages. The older
[macOS fork](https://github.com/bigexxx/opentui/releases/tag/v0.9.13-bigexxx.1)
predates the native program-resume API. Do not mix its native library with the new JS client.

## Installation

Run the normal install from the OpenCode root:

```sh
bun install --frozen-lockfile
```

No sibling OpenTUI checkout, Zig compiler, local package archives, or special
build step is required.

On macOS, the Bun TUI reads Finder's `public.file-url` representations via
ApplicationServices in `packages/tui/src/finder-files.bun.ts`. It passes the
local URLs to the attachment reader as a CRLF-separated list. OpenTUI handles
all other clipboard reads and writes. Verify file paste on a private pasteboard
so the check never overwrites the user's clipboard.
