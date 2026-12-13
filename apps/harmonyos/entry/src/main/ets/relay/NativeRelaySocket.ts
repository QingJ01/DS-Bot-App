import { webSocket } from '@kit.NetworkKit';
import { TextEncoder } from './NativeRuntime';
import type { LinkSocket } from './native-link';

/** Browser-compatible event surface for the upstream relay transport, implemented with the native NetworkKit. */
export class NativeRelaySocket implements LinkSocket {
  readyState = 0;
  binaryType = 'arraybuffer';
  bufferedAmount = 0;
  lastErrorCode:string|undefined;
  lastCloseCode:number|undefined;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
  onerror: ((event?: Object) => void) | null = null;
  onclose: ((event?: Object) => void) | null = null;
  private socket = webSocket.createWebSocket();
  private sendTail: Promise<void> = Promise.resolve();
  constructor(address: string) {
    this.socket.on('open', (error) => {
      if (this.readyState !== 0) return;
      if (error?.code) { this.fail(error); return; }
      this.readyState = 1; this.onopen?.();
    });
    this.socket.on('message', (error, data) => {
      if (this.readyState !== 1) return;
      if (error?.code) { this.fail(error); return; }
      this.onmessage?.({ data });
    });
    this.socket.on('error', error => this.fail(error));
    this.socket.on('close', (error, result) => { if(error?.code)this.lastErrorCode=String(error.code);this.finish(result?.code??1006,result?.reason??''); });
    this.socket.connect(address).catch(error => this.fail(error));
  }
  send(data: string): void {
    if (this.readyState !== 1) throw new Error('The relay socket is not open.');
    const bytes = new TextEncoder().encode(data).byteLength;
    this.bufferedAmount += bytes;
    this.sendTail = this.sendTail.then(async () => {
      if (this.readyState !== 1) throw new Error('The relay socket closed.');
      const sent = await this.socket.send(data);
      if (sent === false) throw new Error('Native WebSocket did not accept the frame.');
    }).catch(error => this.fail(error)).finally(() => { this.bufferedAmount = Math.max(0, this.bufferedAmount - bytes); });
  }
  close(): void {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.socket.close().catch(() => {}).finally(() => this.finish(1000, ''));
  }
  private fail(error?:Object): void {
    if (this.readyState === 3) return;
    const code=(error as {code?:number|string}|undefined)?.code;
    this.lastErrorCode=code===undefined?'NATIVE_SOCKET_ERROR':String(code);
    this.onerror?.({code:this.lastErrorCode});
    this.close();
  }
  private finish(code: number, reason: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.lastCloseCode=code;
    this.onclose?.({ code, reason });
  }
}
