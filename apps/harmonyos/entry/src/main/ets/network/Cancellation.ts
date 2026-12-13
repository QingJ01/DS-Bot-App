/** Small platform-neutral cancellation signal for HTTP adapters (no browser globals). */
export class CancellationSignal {
  aborted: boolean = false;
  private listeners: (() => void)[] = [];
  addEventListener(event: string, listener: () => void): void {
    if (event !== 'abort') return;
    if (this.aborted) { listener(); return; }
    this.listeners.push(listener);
  }
  removeEventListener(event: string, listener: () => void): void {
    if (event === 'abort') this.listeners = this.listeners.filter((entry: () => void) => entry !== listener);
  }
  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    const listeners = this.listeners;
    this.listeners = [];
    for (const listener of listeners) listener();
  }
}
export class CancellationController {
  readonly signal: CancellationSignal = new CancellationSignal();
  abort(): void { this.signal.abort(); }
}
