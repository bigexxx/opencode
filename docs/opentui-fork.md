# OpenTUI fork dependency

OpenCode uses the versioned packages attached to
[OpenTUI v0.5.17-bigexxx.1](https://github.com/bigexxx/opentui/releases/tag/v0.5.17-bigexxx.1).
The release points to source commit `63082cb13e156173a4ae91f9bee200a9b6f7c1d3`
in `bigexxx/opentui`, based on upstream OpenTUI 0.5.17.

## Installation

Run the normal install from the OpenCode root:

```sh
bun install --frozen-lockfile
```

No sibling OpenTUI checkout, Zig compiler, local package archives, or special
build step is required. The package catalog downloads `@opentui/core`,
`@opentui/solid`, and `@opentui/keymap` from explicit release-asset URLs.
An override selects the matching `@opentui/core-darwin-arm64` artifact.
`bun.lock` pins the SHA-512 integrity of every archive. The release also includes
`SHA256SUMS` for independent verification.

The package manifests retain version `0.5.17` for compatibility with existing
peer dependencies; the fork revision is identified by the release URL and
integrity hash, not by that manifest version alone. Do not replace these URLs
with a moving branch, a `latest` URL, or a local `file:` dependency.

## Scope and provenance

The native fix currently ships for **macOS arm64** only. Other native platforms
continue to use upstream 0.5.17. The release artifacts were built locally using
Bun 1.4.2 and Zig 0.16.0; they are not CI-attested builds.

The native code in OpenTUI's `packages/native/src/clipboard/macos-shim.m` and
`macos.zig` exposes copied local file references as `text/uri-list`. It uses
AppKit and the existing OpenTUI size, timeout, cancellation, and ownership
rules. OpenCode passes the URLs to its existing attachment reader. No CrossCopy
dependency or `osascript` is used. Native regression tests use private
pasteboards without changing the user's clipboard.

Before publishing another fork release, check current upstream support, review
and commit the source changes, build and test the platform artifacts, and use a
new release tag rather than replacing existing assets. Update the explicit
URLs and lockfile together. Normal OpenCode builds embed the selected native
library in the standalone executable.
