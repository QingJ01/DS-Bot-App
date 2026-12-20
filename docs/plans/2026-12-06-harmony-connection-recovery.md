# HarmonyOS connection recovery aligned with Android 0.4.7

User feedback: the phone disconnects too easily; keep Android's interaction and recovery logic as the reference. Inspection found that the HarmonyOS model only marked an unexpected close offline and required manual reconnect. The canonical link layer already included heartbeat/probes, but model-level recovery and native foreground/background coordination were missing. State reads also omitted Android's `avatars: 'ref'` option.

Implemented in 0.3.1:

- Reuse the existing phone identity and paired computer public key. After a previously healthy link closes, attempt recovery immediately, then retry every two seconds as Android 0.4.7 does. Serialize connection attempts and retain only one retry timer.
- On foreground resume, probe an existing relay socket with a 2500 ms deadline and refresh host state, or resume the saved pairing if no live link remains.
- Coordinate UIAbility foreground/background events through app-local AppStorage. Use a four-second background grace period; pause retries and feed refresh in background, and release the foreground socket after pending foreground activity permits it. No claim of always-on background service or notifications is made.
- Reconnect operations only authenticate and read state/history. They never resubmit an unknown send, change its request ID, replace the identity, clear pairing records, or replay a settings mutation.
- Stop automatic retries on revoked pairing, public-key mismatch, invalid keys, or incompatible API; leave repair to an explicit user action.
- Read avatar references instead of repeatedly transmitting full photos. Record only disconnect/native error codes for support; do not log URIs, credentials, pairing input, or RPC/message bodies.

Verification: 179 local tests passed; DevEco CompileArkTS, assembleHap and signing passed; 0.3.1 installed and started on Mate70 Pro; read-only device inspection showed the saved pairing connected successfully. A Home/background check confirmed the app left the foreground. Before the return/resume action, USB debugging disconnected (`Device not found or connected`), so real-device foreground-resume, lock-screen and network-switch acceptance remain pending. USB transport failure is not evidence of a relay/network failure. The user's desktop configuration was not modified.
