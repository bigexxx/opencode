# Follow-up: iOS dictation through the connected server

Status: waiting for the current iOS client source. This checkout contains the desktop app and the server. The old `opencode-remote-voice` branch records with on-device Whisper; it is not the client that asks for an OpenAI API key.

- [ ] Use the existing authenticated OpenCode server connection to send the finished recording to `POST /api/experimental/voice/transcribe?format=m4a`. Send the raw bytes with `Content-Type: application/octet-stream`; `wav` and `webm` are also supported. Maximum upload: 8 MiB.
- [ ] Insert `data.text` in the draft. Cancelling or leaving the draft must not insert a late result.
- [ ] Remove the requirement for a user-supplied OpenAI key. Show the server's missing-key error when appropriate; do not retrieve credentials on the phone.
- [ ] Verify on iOS with a connected server, no local OpenAI key, and ChatGPT OAuth still active for chat.
