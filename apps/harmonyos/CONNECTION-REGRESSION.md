# Connection cancellation and recovery regression (2026-12-13)

Scope: connection lifecycle only. No device installation, live host connection, data reset, pairing replacement, or publication was performed.

## Fixes

- `vendor/ds-bot-link-v047/src/relay-transport.ts`: closing a control handshake rejects the pending connection with `CLIENT_CLOSED` before clearing the socket. Its old timeout must not be the only way to settle it.
- `vendor/ds-bot-link-v047/src/rpc-client.ts`: connection failure cleanup tolerates a concurrent `close()` that already detached listeners. This preserves the original cancellation error instead of throwing a secondary TypeError.
- `entry/src/main/ets/relay/native-link.js`: regenerated from those vendor sources with `scripts/build-relay.cjs`; not edited by hand.
- `entry/src/main/ets/relay/LinkRecovery.ts`: track recovery demand across holds. Only the final release resumes one retry when still needed; online/rejected/background/disposed states prevent unwanted retries. Foreground resume waits for a pending background disconnect to finish, so its late completion cannot close the replacement connection.
- `entry/src/main/ets/relay/NativeRelaySocket.ts`: the installed NetworkKit SDK declares `send(): Promise<boolean>`; explicitly resolved `false` is now treated as a failed send. This is defensive handling of a negative result, not evidence that a Mate70 device actually returned false.

## Verification

Run from the repository root. This machine uses the existing isolated dependency directory; no dependency installation or download was needed:

```powershell
$env:DSBOT_LINK_NODE_MODULES='D:\deepseekbot_ws\relay-upstream-v047\link\node_modules'
node apps/harmonyos/scripts/build-relay.cjs
node apps/harmonyos/scripts/prepare-relay-tests.cjs
node --test apps/harmonyos/test/*.test.mjs
```

Result: 192 tests passed, zero failed. Nine new connection tests cover control handshake cancellation, reconnect after cancellation, first pairing with hello/state RPC, reconnect without a pairing code, one registered device, nested hold/release, rejection/online/dispose guards, foreground/background disconnect races and native send true/false results. Servers use random loopback ports and synthetic identities; fixtures close clients, host and server on teardown.

The earlier defect audit retains its original defect expectations and now accepts `--expect-fixed` to verify repaired behavior:

```powershell
node D:\deepseekbot_ws\w40-relay-audit.mjs --expect-fixed
```

All four audit scenarios passed. Running without that flag still asserts the old defects and therefore fails on the repaired code, intentionally.

Native build:

```powershell
& apps/harmonyos/scripts/build.ps1 -LogPath D:\deepseekbot_ws\w44-assembleHap.log
```

Result: CompileArkTS, PackageHap, SignHap and assembleHap passed using the existing local SDK/signing configuration. The signed package is at `entry/build/default/outputs/default/entry-default-signed.hap`. The build reported existing API-deprecation and throwing-API warnings; it did not fail.

These checks prove isolated interoperability and buildability. They do not prove the user's Mate70 connection has recovered; the user must open the app and confirm that separately. USB debugging status and earlier P40 Pro driver errors are not relay diagnosis evidence.
