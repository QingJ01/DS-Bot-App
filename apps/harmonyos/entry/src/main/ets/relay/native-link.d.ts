export interface KeyPair { publicKey: string; privateKey: string; }
export interface RelayIdentity extends KeyPair { deviceId: string; accessToken: string; }
export interface PairOffer { server: string; hostDeviceId: string; hostKey: string; code: string; name: string; device?: string; }
export interface LinkSocket {
 readyState: number; binaryType: string; bufferedAmount?: number; lastErrorCode?:string; lastCloseCode?:number;
 onopen: (() => void) | null;
 onmessage: ((event: { data: string | ArrayBuffer }) => void) | null;
 onerror: ((event?: Object) => void) | null;
 onclose: ((event?: Object) => void) | null;
 send(data: string): void; close(): void;
}
export interface RelayOptions { deviceId: string; identityKey: string; accessToken: string; accountToken?: string; targetDeviceId: string; createSocket?: (url: string) => LinkSocket; handshakeTimeoutMs?: number; }
export interface CloseableTransport { connect(): Promise<void>; send(data: Uint8Array): Promise<void>; close(): Promise<void>; onMessage(handler: (data: Uint8Array) => void): () => void; onClose(handler: () => void): () => void; getStats(): Object; }
export class RelayTransport implements CloseableTransport {
 readonly closeReason?:Error;
 constructor(url: string, options: RelayOptions);
 connect(): Promise<void>; send(data: Uint8Array): Promise<void>; close(): Promise<void>;
 onMessage(handler: (data: Uint8Array) => void): () => void; onClose(handler: () => void): () => void; getStats(): Object;
}
export class SecureTransport implements CloseableTransport {
 constructor(inner: RelayTransport, identity: RelayIdentity, host: { deviceId: string; identityKey: string }, options?: { hello?: { name?: string; pairingCode?: string }; handshakeTimeoutMs?: number });
 connect(): Promise<void>; send(data: Uint8Array): Promise<void>; close(): Promise<void>;
 onMessage(handler: (data: Uint8Array) => void): () => void; onClose(handler: () => void): () => void; getStats(): Object;
}
export class RpcClient {
 constructor(transport: CloseableTransport, timeoutMs?: number);
 connect(): Promise<void>; rpc<T = Object>(method: string, params: Object, options?: { timeoutMs?: number }): Promise<T>;
 onEvent(handler: (event: { event: string; data: Object; seq?: number }) => void): () => void;
 onClose(handler: () => void): () => void; close(): Promise<void>; getStats():Object; probe(timeoutMs?:number):void;
}
export function generateKeyPair(privateKeyBytes?: Uint8Array): KeyPair;
export function deviceIdFor(publicKey: string): string;
export function randomToken(bytes?: number): string;
export class NoiseIkSession {
 constructor(options: { role: 'initiator' | 'responder'; localPrivateKey: string; localPublicKey: string; remotePublicKey: string; prologue: Uint8Array });
 readonly complete: boolean;
 writeHandshake(payload?: Uint8Array): Uint8Array;
 readHandshake(message: Uint8Array): Uint8Array;
 encrypt(data: Uint8Array): Uint8Array;
 decrypt(data: Uint8Array): Uint8Array;
 destroy(): void;
}
export function createNoisePrologue(connectionId: string, hostId: string, clientId: string): Uint8Array;
export function encodeHandshakeHello(hello: { name?: string; pairingCode?: string }): Uint8Array;
export function decodeHandshakeHello(bytes: Uint8Array): { name?: string; pairingCode?: string };
export function parsePairingUri(input: string): PairOffer;
export function pairingUri(offer: PairOffer): string;
