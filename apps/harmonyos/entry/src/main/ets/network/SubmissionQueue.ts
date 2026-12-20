import { Submission, SubmissionReceipt } from './Types';

interface StatusFailure { status?: number; }
export interface DeviceIdentity { serverId: string; deviceId: string; }
export interface PendingSubmission {
  serverId: string;
  deviceId: string;
  submission: Submission;
}
export interface SubmissionJournal {
  load(): Promise<PendingSubmission | undefined>;
  save(value: PendingSubmission | undefined): Promise<void>;
}
export class MemorySubmissionJournal implements SubmissionJournal {
  private value: PendingSubmission | undefined;
  async load(): Promise<PendingSubmission | undefined> { return this.value; }
  async save(value: PendingSubmission | undefined): Promise<void> { this.value = value; }
}
export interface SubmissionApi {
  deviceIdentity(): Promise<DeviceIdentity>;
  submit(value: Submission): Promise<SubmissionReceipt>;
  submission(requestId: string): Promise<SubmissionReceipt>;
}
/** Write-ahead submission record; only a receipt lookup returning 404 permits a replay. */
export class SubmissionQueue {
  pending: PendingSubmission | undefined;
  private active: boolean = false;
  private journal: SubmissionJournal;
  constructor(journal: SubmissionJournal) { this.journal = journal; }
  async restore(): Promise<void> { this.pending = await this.journal.load(); }
  private async requireOwner(api: SubmissionApi, value: PendingSubmission): Promise<void> {
    const identity = await api.deviceIdentity();
    if (identity.serverId !== value.serverId || identity.deviceId !== value.deviceId) {
      throw new Error('This unresolved send belongs to an earlier pairing. It cannot be replayed.');
    }
  }
  private async accept(receipt: SubmissionReceipt, value: PendingSubmission): Promise<string> {
    if (receipt.requestId !== value.submission.requestId ||
        !['accepted', 'rejected', 'unknown'].includes(receipt.status)) {
      throw new Error('The host returned an invalid submission receipt.');
    }
    if (receipt.status !== 'unknown') {
      await this.journal.save(undefined);
      this.pending = undefined;
    }
    return receipt.status;
  }
  async send(api: SubmissionApi, submission: Submission): Promise<string> {
    if (this.active || this.pending) throw new Error('Resolve the pending submission first.');
    if (!submission.text.trim() || submission.text.length > 100000 || !submission.requestId) {
      throw new Error('A request ID and message of 1 to 100000 characters are required.');
    }
    this.active = true;
    try {
      const identity = await api.deviceIdentity();
      const value: PendingSubmission = { serverId: identity.serverId, deviceId: identity.deviceId, submission: submission };
      // If persistence fails, do not submit. Keep the in-memory record so a partial storage write cannot cause a new send.
      this.pending = value;
      await this.journal.save(value);
      return await this.accept(await api.submit(submission), value);
    } finally { this.active = false; }
  }
  async retry(api: SubmissionApi): Promise<string> {
    if (this.active || !this.pending) throw new Error('There is no retryable pending submission.');
    const value = this.pending;
    this.active = true;
    try {
      await this.requireOwner(api, value);
      let receipt: SubmissionReceipt;
      try { receipt = await api.submission(value.submission.requestId); }
      catch (error) {
        const failure = error as StatusFailure;
        if (failure.status !== 404) throw error;
        // Re-pairing can occur while waiting for a receipt.
        await this.requireOwner(api, value);
        receipt = await api.submit(value.submission);
      }
      return await this.accept(receipt, value);
    } finally { this.active = false; }
  }
}
