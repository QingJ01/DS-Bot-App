# HarmonyOS interaction alignment with Android

User direction: after confirming relay messaging works on Mate70 Pro, align the native interaction with the Android client rather than the diagnostic single-scroll form. Reference: official DS Bot v0.4.7 mobile `ShellB`, `TeamList`, `ChatView`, `Composer`, and shared palette/type/radius tokens. This change does not alter the verified Noise, relay protocol, identity, pairing, or request-ID contract.

- Separate conversation home and full-screen chat, with explicit and system Back navigation. Connection details live behind a small header action; normal pages do not show ready/busy diagnostics.
- Conversation home has search, meaningful list rows with initials, role/preview, pinned/main markers and host-provided activity; names and messages remain host-owned data.
- Chat has a fixed compact header, independently scrolling transcript, directional message bubbles, collapsed process rows, and a fixed multiline composer above the system keyboard. Send and Stop share the composer action area according to real host work state. Do not invent attachment/voice actions that are not implemented.
- Keep per-conversation drafts on navigation and encrypt local persisted drafts. Unknown sends retain the original encrypted pending record and cannot silently become fresh requests when switching chats.
- Background feed refresh never marks the foreground operation busy or disables the composer. Refresh preserves already loaded messages. Scroll follows the latest only while the user is at the bottom; reading earlier history is not interrupted.
- Use the existing mobile palette and typography in a native theme module. Keep all boolean enabled conditions directly bound to native state, retaining the previously verified fix for by-value Builder arguments.

Validation: focused model tests for navigation/drafts/silent refresh/pending-send safety; complete local regression; real DevEco CompileArkTS/assembleHap; read-only device layout and visual review. Do not send test prompts or mutate the user's desktop team during UI verification.

## Device finding during interaction rollout

Reading a stored encrypted identity failed on the device with HUKS code 401 while a fresh encrypt/decrypt self-test passed. That means the stored ciphertext was produced under a different key: earlier builds called `generateKeyItem` on every startup and this device replaced the existing alias, orphaning prior encrypted records. From 0.2.0 on, the key is reused when it exists and is never replaced; a key is created only when none exists and no encrypted records are present. Because the orphaned ciphertext cannot be recovered, 0.2.1 adds an explicit user action, shown only after a decrypt failure, that clears this app's own unreadable pairing/draft records and starts a fresh phone identity so the user can scan a new QR. The old pairing and drafts are not recoverable; that is disclosed in the UI and is not silently applied.
