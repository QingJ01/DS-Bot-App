import { util } from '@kit.ArkTS';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import nativeUrl from '@ohos.url';

/** Only platform services; protocol cryptography remains the upstream Noise implementation. */
export const nativeWebCrypto = {
  getRandomValues<T extends Uint8Array>(array: T): T {
    if (array.byteLength > 65536) throw new Error('Random request exceeds 65536 bytes.');
    if (array.byteLength) array.set(cryptoFramework.createRandom().generateRandomSync(array.byteLength).data);
    return array;
  },
  randomUUID(): string { return util.generateRandomUUID(true); }
};
export class TextEncoder {
  encode(text = ''): Uint8Array { return new util.TextEncoder().encodeInto(text); }
}
export class TextDecoder {
  private decoder: util.TextDecoder;
  constructor(encoding = 'utf-8', options?: { fatal?: boolean; ignoreBOM?: boolean }) {
    this.decoder = new util.TextDecoder(encoding, options);
  }
  decode(bytes?: Uint8Array | ArrayBuffer): string {
    if (!bytes) return '';
    const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return this.decoder.decodeToString(input);
  }
}
export const URL = nativeUrl.URL;
export const URLSearchParams = nativeUrl.URLSearchParams;
const base64 = new util.Base64Helper();
export function btoa(binary: string): string {
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    const value = binary.charCodeAt(i);
    if (value > 255) throw new Error('Invalid binary string.');
    data[i] = value;
  }
  return base64.encodeToStringSync(data);
}
export function atob(encoded: string): string {
  const data = base64.decodeSync(encoded);
  let result = '';
  for (let i = 0; i < data.length; i++) result += String.fromCharCode(data[i]);
  return result;
}
export function queueMicrotask(callback: () => void): void { Promise.resolve().then(callback); }
