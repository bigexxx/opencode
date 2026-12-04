# OpenTUI fork dependency

OpenCode uses upstream OpenTUI 0.9.13, with a macOS arm64 native package from
[OpenTUI v0.9.13-bigexxx.1](https://github.com/bigexxx/opentui/releases/tag/v0.9.13-bigexxx.1).
That release is based on upstream OpenTUI 0.9.13 and carries the Finder clipboard patch.

## Installation

Run the normal install from the OpenCode root:

```sh
bun install --frozen-lockfile
```

No sibling OpenTUI checkout, Zig compiler, local package archives, or special
build step is required. The package catalog uses upstream `@opentui/core`,
`@opentui/solid`, and `@opentui/keymap`. An override selects the fork's
`@opentui/core-darwin-arm64` archive at an explicit release-asset URL.
`bun.lock` pins the archive's SHA-512 integrity. The release also includes
`SHA256SUMS` for independent verification.

The native package retains version `0.9.13`; the fork revision is identified
by the release URL and integrity hash. Do not replace the release URL with
a moving branch, a `latest` URL, or a local `file:` dependency.

## Scope and provenance

The native fix currently ships for **macOS arm64** only. Other native platforms
continue to use upstream 0.9.13. The native archive was built locally with
Bun 1.4.4 and Zig 0.17.1; it is not CI-attested.

The native code in OpenTUI's `packages/native/src/clipboard/macos-shim.m` and
`macos.zig` exposes copied local file references as `text/uri-list`. It uses
AppKit and the existing OpenTUI size, timeout, cancellation, and ownership
rules. OpenCode passes the URLs to its existing attachment reader. No CrossCopy
dependency or `osascript` is used. Native regression tests use private
pasteboards without changing the user's clipboard.

Before publishing another fork release, check current upstream support, review
and commit the source changes, build and test the platform artifacts, and use a
new release tag rather than replacing existing assets. Update the release
URL and lockfile together. Normal OpenCode builds embed the selected native
library in the standalone executable.
