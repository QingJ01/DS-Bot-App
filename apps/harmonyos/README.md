# DS Bot for HarmonyOS NEXT

Native ArkTS / ArkUI Stage client for DS Bot. The default page connects to a desktop running official **DS Bot 0.4.7** through its relay (`wss://relay.dsbot.app/v1/link`) using the Noise IK end-to-end encrypted channel; the older `/mobile/v1` direct-HTTPS pages remain in the tree but are not the entry point. It does not run Bots or models on the phone; the computer keeps running DSH and holds the team, tools and models.

**Port status:** development. Protocol helpers and injected-client tests are not proof of an installable or complete mobile application. Native build status, device checks and per-feature gaps must be recorded separately; see [porting plan](PORTING.md) and [feature comparison](FEATURE_PARITY.md).

## Open and build

The app is named **DS Bot HS**, version **0.3.7 (21)**. Its About screen reads the installed bundle version at runtime.

Copy `build-profile.example.json5` to `build-profile.json5`, then open this directory as a project in DevEco Studio. Configure your own device signing in DevEco; the local build profile and signing material are excluded from Git. The template targets HarmonyOS 6.1.1 (API 24), with minimum compatibility API 12. Use the SDK version matching the project.

- Run `node --test --test-timeout=8000` with Node 22.18+ to run mock protocol and state tests.
- Run `assembleHap` using the configured DevEco hvigor toolchain to validate ArkTS/ArkUI and create a native HAP.
- An unsigned HAP is not a device-installable release. Configure your own signing profile in DevEco and test on a HarmonyOS NEXT device before distributing.
- Keep signing keys, provisioning profiles and local toolchain configuration out of Git.

## Connect to a host (DS Bot 0.4.7)

1. On the computer open DS Bot → **Settings → Connect → Phone** and choose **Show QR code**.
2. On the phone, tap **扫描电脑端二维码** to scan with the system ScanKit, or paste the `dsbot://pair?…` link into the box and press 配对并连接.
3. The phone verifies the computer identity from its public key, then opens the encrypted relay channel. No model API key is entered on the phone.

Do not paste the pairing QR or link into a chat or share it; it carries a short-lived credential. The relay only forwards end-to-end encrypted frames. Keep the computer awake and DS Bot running.

## Reliability and data

- Sends keep one stable `requestId`; an unconfirmed send is written to HUKS-encrypted storage and retried with the same id (0.4.7 deduplicates by it). A re-paired device cannot replay an earlier send.
- Identity private keys, relay token and pending sends live in HUKS-encrypted app storage; the app runs a HUKS and Noise self-test on start and refuses on failure rather than falling back to plaintext.
- Tests use synthetic identities against an isolated loopback relay and the official host implementation; they never touch the user's desktop data or live relay.

## Validation still required

Successful native compilation and mock tests do not prove pairing against a real certificate, signed-device installation, system font scaling, keyboard behavior, microphone/camera permission handling, background lifecycle, notifications or audible TTS. These need a connected device and explicit native acceptance results.
