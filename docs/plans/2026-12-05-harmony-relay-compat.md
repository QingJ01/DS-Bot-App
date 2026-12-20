# HarmonyOS relay compatibility

The user's installed desktop runs official DS Bot 0.4.7. This fork's original mobile client uses the older `/mobile/v1` direct HTTPS protocol and cannot connect to the desktop's relay QR. Changing the address cannot bridge those protocols.

The compatibility baseline is Fei-Craft/DS-Bot tag `v0.4.7`, commit `75ad7f7bd45573c1ed2c9b58dcd41f790c9eb104`. The new default HarmonyOS page accepts a phone pairing URI, uses the native ScanKit scanner or manual paste, validates host-key-derived device IDs, and opens a native WSS carrier to the relay. The unmodified upstream link implementation supplies Noise IK X25519/ChaCha20-Poly1305/SHA-256 and secure frame fragmentation; native adapters supply secure random bytes, encoding and NetworkKit WebSocket events.

Identity private keys and the relay access credential are generated on the phone and encrypted with HUKS in app storage. QR pairing codes are sent only inside the authenticated encrypted handshake and are never stored. Reconnection uses the saved identity and pinned computer public key. Host or device identity changes cannot replay an unresolved send. New RPC sends retain a stable `requestId`; explicit retry follows 0.4.7's durable request-ID deduplication rather than inventing an old `/submissions` lookup route.

All compatibility tests run against an isolated loopback relay and the official host implementation with synthetic identities. They never connect to the user's live relay registration, create a real pairing, invoke a model, or touch desktop data. Tests cover pairing, reconnect, large secure frames, wrong code, one-use code, identity mismatch, browser-link rejection, and retained request IDs.

The new native page initially covers connection, Bot/group lists, history, text send, explicit retry and stop. Existing advanced pages belong to the old protocol until separately adapted; their source presence does not establish new-protocol parity. Signed-device installation, the real ScanKit UI, HUKS self-tests on Mate70 Pro, and a user-authorized real QR handshake remain device acceptance steps. A successful build or isolated handshake is not a claim of those steps passing.
