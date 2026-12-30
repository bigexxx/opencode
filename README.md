<p align="center">
  <a href="https://opencode.ai">
    <picture>
      <source srcset=".github/assets/logo-ornate-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/assets/logo-ornate-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/assets/logo-ornate-light.svg" alt="OpenCode logo">
    </picture>
  </a>
</p>
<p align="center">The open source AI coding agent.</p>
<p align="center">
  <a href="https://opencode.ai/discord"><img alt="Discord" src="https://img.shields.io/discord/1391832426048651334?style=flat-square&label=discord" /></a>
  <a href="https://www.npmjs.com/package/@opencode/cli"><img alt="npm" src="https://img.shields.io/npm/v/@opencode/cli?style=flat-square" /></a>
  <a href="https://github.com/anomalyco/opencode/actions/workflows/release.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/anomalyco/opencode/release.yml?style=flat-square&branch=dev" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zht.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.br.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.gr.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

[![OpenCode Terminal UI](services/site/public/v1/docs/assets/lander/screenshot.png)](https://opencode.ai)

---

### What this fork adds

This is an independently maintained fork of [OpenCode](https://github.com/anomalyco/opencode/tree/dev). These are the main differences from upstream `dev`.

#### Sessions and Desktop

- **Fork an entire session.** Choose **⋯ → Fork entire session** in the session header to open a copy with the full conversation history. Use `/fork` to choose a specific message.
- **See uncommitted Git changes.** The Desktop chat header shows how many files changed in the current Git worktree, including new files, and how many lines were added and removed. Click the counter to open the Git diff. It refreshes every five seconds while the chat is visible and disappears when the worktree is clean.
- **Search across conversations.** Search the current server from Home or use the search palette to include other connected servers. To search one project, open its menu on Home and choose **View session history…**. Desktop groups matching titles and messages by root session, including subagent conversations. Click a snippet or press Enter on the selected result to jump to the message. Enable `experimental.sqlite_fts` on the server to index message text.
- **Preview a rewind.** Choose messages only or messages and files. Desktop shows a collapsible line-by-line diff for the selected option before you confirm. If an earlier file rewind is still pending, the preview shows which files undoing it would change. You can retry a failed preview.
- **Read the timeline.** Each delivered prompt and reply shows local time, including consecutive prompts and image-only messages. Hover for the date and seconds. Tool cards describe the action and its status, with technical details you can expand.
- **View files and images.** File previews show a selectable, wrapping workspace-relative path. Image thumbnails fit the whole picture. Open an image at actual size or fit it to the window. For path-only attachments, Desktop reads the current file through the connected server.
- **Navigate Home.** Back and Forward include Home. Closing the last tab returns you to Home.
- **Inspect context.** The Context panel estimates input tokens for the last model request and breaks them down by source, including instructions, skills, messages, tool definitions and results, and media.
- **Track subscription limits.** The session header and usage dialog show remaining weekly allowances for ChatGPT, Claude Code and Fable when available. Desktop refreshes them every five minutes and when you open the dialog. To share Claude usage with authenticated clients, enable `experimental.claude_subscription_usage` in the server's global config.

#### Server and integrations

- **Automatic push muting on macOS.** The local server skips phone alerts across all sessions while OpenCode Desktop (`ai.opencode.desktop`) is in front with a visible window and the Mac has received input in the last two minutes. New alerts resume when you switch apps, minimize all Desktop windows, lock the Mac or go idle.
- **Full support for Relay on iPhone and iPad.** [Download Relay for OpenCode on the App Store](https://apps.apple.com/app/relay-for-opencode/id6838230151) and pair it with this fork's server. You can continue Desktop sessions on your phone or tablet, search message history, dictate prompts, preview file changes before a rewind and take control of a Desktop browser tab.
- **Quick replies.** On servers with `quick_replies`, Desktop and Relay show up to three suggestions from the model below the latest successful answer. Clicking a button immediately sends the text shown under its label (`prompt`) or the label itself (`label`) if there’s no extra text. Your draft and attachments stay in the composer. Both clients send `metadata.experimental.quickReplies: true` with prompts. This setting survives context compaction. The model calls `quick_replies` directly, even when Code Mode is off, and finishes without waiting for a choice.
- **[Dictation](./docs/ios-server-dictation.md).** On macOS, Desktop shows a recording timer and audio levels. Desktop and Relay can send audio through the connected server to OpenAI using the server's API key. `experimental.dictation` supports multiple languages, a custom vocabulary and optional hints from recent session messages.
- **Browser control.** While a paired client controls a Desktop tab, the agent pauses browser actions in that session. Setting a User-Agent per tab requires this fork's browser engine (revision `76001`). The local macOS build pins that engine. Builds with automatic downloads enabled also accept upstream engine `76` for standard browsing.
- **Image generation.** Automatic model selection in `generate_image` prefers GPT Image 2 through a Codex subscription. With Codex connected, using a separate paid OpenAI key requires an explicit `model` in the call, such as `openai/gpt-image-2.6-flare` or `openai/gpt-image-2.6-sunburst`. A configured default alone won't charge that key. You can set the size, quality, output format, animation settings and edit mask.

#### Terminal

- **Open a session in Desktop.** Run `opencode session open <sessionID>` or omit the ID inside a session to open the current one. The command uses Desktop's `opencode://session/<sessionID>` links. The native Rust CLI delegates this command to the fork's TypeScript companion (`opencode-server` or `opencode`).
- **Terminal UI.** The sidebar shows OpenAI allowances and reset times. Compaction summaries identify the model used. Leader sequences work with a Russian keyboard layout, local file links reveal files in the file manager, and the macOS Bun TUI supports [pasting files from Finder](./docs/opentui-fork.md).

#### [Manual updates and local builds](./docs/manual-updates.md)

We review upstream changes before bringing them into the fork manually. Updating even one component can break a fork feature. For example, the upstream browser engine could load pages, but Relay could no longer set a User-Agent per tab. Two CLI builds also shared the same version number, yet only one supported quick replies.

- **Desktop, CLI and server.** Building with `OPENCODE_MANUAL_UPDATES_ONLY=1` disables background update checks and self-updates in Desktop and the CLI, including `opencode upgrade`. Project settings and runtime environment variables cannot override this policy. When builds differ, the client warns you and keeps using the running local server until you explicitly restart it. Compare the shared `OPENCODE_FORK_BUILD` ID with `experimental.build` in `GET /api/info`.
- **Browser and Office on macOS.** Desktop verifies signatures and runs only the preinstalled engine versions pinned at build time. Install missing engines manually. Desktop keeps older versions for rollback. The [local signing script](./packages/desktop/script/sign-local-macos.py) bundles the matching CLI, signs the app and CLI with Developer ID, and sets both `OPENCODE_MANUAL_UPDATES_ONLY=1` and `OPENCODE_DESKTOP_NO_UPDATER=1` (Desktop only).
- **Plugins and MCP.** The server does not install or update npm packages automatically. It reads plugins and local MCP commands from global configuration. For package plugins and MCP servers that Node runs directly from `node_modules`, the server checks the SHA-256 digest of the entire local dependency tree against the list compiled from `OPENCODE_TRUSTED_COMPONENTS`. This catches changes to dependencies even when the plugin version is pinned. Desktop does not download GUI plugins from remote servers or install the CLI over SSH or in WSL.
- **Model catalog.** Prices, limits and availability can refresh independently. New models are accepted only for known providers with reviewed endpoints and SDKs. This keeps model data current without letting a catalog update redirect requests to a new server.

> [!NOTE]
> The installation commands and downloads below provide upstream builds. To use these changes, build from this checkout: [CLI and server](./CONTRIBUTING.md#development) · [Desktop](./packages/desktop/README.md#run-from-source).

### Installation

```bash
# YOLO
curl -fsSL https://opencode.ai/v2/install | bash

# Package managers
npm i -g @opencode/cli@latest      # or bun/pnpm/yarn
brew install anomalyco/tap/opencode-v2 # macOS and Linux (recommended, always up to date)
brew install opencode              # macOS and Linux (official brew formula, updated less)
sudo pacman -S opencode            # Arch Linux (Stable)
paru -S opencode-beta              # Arch Linux (Latest from AUR)
mise use -g opencode               # Any OS
nix run github:anomalyco/opencode  # Nix
```

> [!TIP]
> Remove versions older than 0.1.x before installing.

### Desktop App (BETA)

OpenCode is also available as a desktop application. Download it from [opencode.ai/download](https://opencode.ai/download).

| Platform              | Download                           |
| --------------------- | ---------------------------------- |
| macOS (Apple Silicon) | `opencode-desktop-mac-arm64.dmg`   |
| macOS (Intel)         | `opencode-desktop-mac-x64.dmg`     |
| Windows               | `opencode-desktop-win-x64.exe`     |
| Linux                 | `.deb`, `.rpm`, or `.AppImage`     |

```bash
# macOS (Homebrew)
brew install --cask opencode-desktop
```

To build OpenCode (Rune) from source or try `dev` desktop builds, see [`packages/desktop`](./packages/desktop).

#### Installation Directory

The install script installs OpenCode to `$HOME/.opencode/bin`.

### Agents

OpenCode includes two built-in agents you can switch between with the `Tab` key.

- **build** - Default, full-access agent for development work
- **plan** - Read-only agent for analysis and code exploration
  - Denies file edits by default
  - Asks permission before running bash commands
  - Ideal for exploring unfamiliar codebases or planning changes

Also included is a **general** subagent for complex searches and multistep tasks.
This is used internally and can be invoked using `@general` in messages.

Learn more about [agents](https://opencode.ai/docs/agents).

### Documentation

For more info on how to configure OpenCode, [**head over to our docs**](https://opencode.ai/docs).

### Contributing

If you're interested in contributing to OpenCode, please read our [contributing docs](./CONTRIBUTING.md) before submitting a pull request.

### Building on OpenCode

If you are working on a project that's related to OpenCode and is using "opencode" as part of its name, for example "opencode-dashboard" or "opencode-mobile", please add a note to your README to clarify that it is not built by the OpenCode team and is not affiliated with us in any way.

---

**Join our community** [Discord](https://discord.gg/opencode) | [X.com](https://x.com/opencode)
