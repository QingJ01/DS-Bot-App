# Authentication return delivery: cold and warm starts

The public upstream `cloud-auth/src/index.js` builds the mobile return URL by appending `code` and `state` to the allowed `dsbot://auth/callback`. `oauth-pages.js::renderMobileHandoffPage` emits a normal anchor with that URL, `target="_blank"` and `rel="noopener noreferrer"`. It is not an Android-only `intent:` URL. Device-code completion instead displays a page asking the user to return to the app; it does not automatically switch applications.

## Proven local defect

The previously installed 0.3.4 code placed the callback URI into AppStorage from EntryAbility.onCreate/onNewWant. RelayIndex relied exclusively on an @Watch callback. On cold launch that value could arrive before the page existed, or while the asynchronous HUKS/auth initialization was still pending. The watcher returned when auth was undefined and never replayed the value after initialization. A valid code and the persisted PKCE verifier could therefore remain unused even when the OS had delivered the Want correctly. Duplicate callback deliveries also previously could submit the one-time code twice.

This proves a return-consumption defect. It does not prove that every browser's refusal to launch the app is caused by it. The old exported skill's dsbot/auth/callback configuration passed SDK build checks; the SDK's default launchType is already singleton. Android removal does not resolve the cold-start race, so Android scheme competition is not a complete diagnosis.

## Repair

- EntryAbility captures the incoming URI into AuthCallbackInbox, an in-process bounded mailbox. It never prints callback material. Both onCreate and onNewWant use the same handler.
- RelayIndex attaches the callback consumer only after the secure store, auth client and application model are initialized. Queued cold-start deliveries then run. Warm callbacks run immediately, single flight. Successful duplicates do not re-exchange the code.
- CloudAuthCore restores the persisted pending PKCE flow, checks state/TTL and issuer/redirect URI, coalesces concurrent duplicates and serializes callback writes with sign-out. Cancellation or a newer login invalidates a stale exchange.
- Callback completion refreshes account display and reconnects the saved computer. Error text does not include the URL, code, state or tokens. No pairing or private user data is cleared.
- module.json5 keeps the dsbot/auth `/callback` URI skill, exported EntryAbility, browsable/default entities and an explicit singleton launch mode.
- Device-code sign-in remains the main UI path; its page explicitly instructs the user to return to HarmonyOS DS Bot. Chrome selection remains an explicit default-browser choice or manual copy of the verified same-origin verification link; no Chrome NEXT bundle is guessed.

## Package evidence and limits

W50 last installed package: 0.3.4 (code 18), SHA256 D88D8AA809CAB2C720871220C6F0066207987D0DB5649BBC53C492F48CAB1932. W52 and W54 packages were compiled after that but not installed by this agent. All of them reused 0.3.4/code 18, so version strings alone cannot identify their code. The W55 package increments to 0.3.5/code 19 to avoid this ambiguity.

One read-only device enumeration during W55 found zero Connected targets. No retries, installation, launches, UI reads, screenshots or private-state access were performed. The actual currently installed package cannot be independently identified while disconnected; the W50 installation record is historical evidence only.

Tests use synthetic callbacks and stores, covering cold readiness, warm delivery, concurrent and later duplicates, wrong state, TTL expiry, cancellation, persisted verifier recovery and static skill/entry wiring. Runtime OS/browser resolution and real account/relay state still require device acceptance. Existing expired OAuth codes cannot be made valid by client code; no real callback or secret was inspected.
