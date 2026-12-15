# Dictation through the connected server

Relay sends M4A and native macOS Rune sends mono 16 kHz WAV to the connected
OpenCode server. Both use `POST /api/experimental/voice/transcribe?format=wav&sessionID=…`
with the actual format, raw bytes (`application/octet-stream`, at most 8 MiB),
and the active session ID when available. The response is `data.text`. The
server resolves the OpenAI API key separately from the chat login.

Set `experimental.dictation` in `opencode.jsonc` to configure the model, `languages`,
`prompt`, and `keywords`. With `gpt-transcribe`, `session_keywords: true` also
sends up to 20 extracted terms from the latest 10 messages to OpenAI. Leave the
flag off to send only the configured vocabulary. Set `SEER_HEX=1` to use the
original Hex path in Rune instead.
