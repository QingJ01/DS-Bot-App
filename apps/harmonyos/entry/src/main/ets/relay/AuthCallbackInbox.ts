export type AuthCallbackHandler = (uri: string) => Promise<boolean>;

/** Keeps one-time callback material in process memory until the native auth store is ready. */
export class AuthCallbackInbox {
  private pending: string[] = [];
  private completed: string[] = [];
  private handler: AuthCallbackHandler | undefined;
  private draining = false;
  capture(uri: string): boolean {
    if (uri.length > 16384 || !/^dsbot:\/\/auth\/callback\/?\?/i.test(uri)) return false;
    if (this.completed.includes(uri) || this.pending.includes(uri)) return true;
    // Bound unsolicited callbacks without discarding the first valid cold-start delivery.
    if (this.pending.length >= 8) return false;
    this.pending.push(uri);
    void this.drain();
    return true;
  }
  attach(handler: AuthCallbackHandler): () => void {
    this.handler = handler;
    void this.drain();
    return () => { if (this.handler === handler) this.handler = undefined; };
  }
  private async drain(): Promise<void> {
    if (this.draining || !this.handler) return;
    this.draining = true;
    try {
      while (this.handler && this.pending.length > 0) {
        const uri = this.pending[0];
        const handler = this.handler;
        let success = false;
        try { success = await handler(uri); } catch { success = false; }
        this.pending.shift();
        if (success) {
          this.completed.push(uri);
          if (this.completed.length > 16) this.completed.shift();
        }
      }
    } finally { this.draining = false; }
  }
}
export const authCallbackInbox = new AuthCallbackInbox();
