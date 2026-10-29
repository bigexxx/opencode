# Local OpenTUI fork

This fork of OpenCode uses <https://github.com/bigexxx/opentui>, checked out next
to this repository at `../opentui`. The reviewed source revision is pinned in
`script/build-opentui.ts`. It is based on OpenTUI 0.5.17, not the newer upstream
0.7 API.

## Build order

Install Bun and **Zig 0.16.0**, with `zig` available on `PATH`, and the macOS SDK.
Check out the pinned OpenTUI revision, then run from the OpenCode root:

```sh
bun run build:opentui
bun install
bun run check
bun run dev:live
```

`build:opentui` checks the source commit and rejects modified tracked files. It
installs dependencies from OpenTUI's frozen lockfile and runs its existing build
pipeline. Commit and review future OpenTUI changes before updating the pin.

The build packs `@opentui/core`, `@opentui/solid`, `@opentui/keymap`, and the
macOS Apple Silicon native package into `.cache/opentui`. The OpenCode catalog
and native-package override resolve these local tarballs, with their integrity
hashes recorded in `bun.lock`. Packing avoids duplicate class identities from
Bun's directory-dependency peer resolution. Including the native package is
important: linking only JavaScript would still use the original clipboard code.

Other native targets remain at the upstream version until explicitly built and
connected. This local integration is configured for the Apple Silicon Mac used
to build this fork; it is not a published cross-platform npm release.

## Clipboard fix

The native code lives in OpenTUI's
`packages/native/src/clipboard/macos-shim.m` and `macos.zig`. It exposes copied
file references as `text/uri-list` using AppKit and the existing OpenTUI size,
timeout, cancellation, and ownership rules. OpenCode passes these URLs to its
existing attachment reader. No CrossCopy dependency or `osascript` is used.

The native regression test uses private pasteboards and runs with OpenTUI's
native test target. It does not alter the user's clipboard.

To create an installable local OpenCode binary with the linked packages, run
from `packages/cli`:

```sh
bun script/build.ts --single --skip-install
```

Keep `--skip-install`: dependencies were already resolved by the root
`bun install`, and the build must use the reviewed local artifacts. The native
library is embedded in the resulting standalone executable, so the installed
client does not depend on the checkout remaining at the same path.
