import { util } from '@kit.ArkTS';
import { AppModel, NativeDeps, AppState, initialState } from '../AppModel';
import { Conversation, Message, Session } from '../network/Types';
import { RcpTransport, connectSocket } from '../network/TransportKit';
import { HostPanels } from '../components/HostPanels';
import { parsePairing } from '../logic/Pairing';
import { PreferencesTokenStore, PreferencesCache, PreferencesSubmissionJournal } from '../network/Storage';

@Entry
@Component
struct Index {
  @State private viewState: AppState = initialState();
  private model: AppModel = new AppModel(() => { this.viewState = this.model.snapshot(); });
  @State private tick: number = 0;
  @State private showAdvanced: boolean = false;
  @State private pairingJson: string = '';
  private importPairing(): void {
    try {
      const value = parsePairing(this.pairingJson);
      this.model.setField('host', value.url);
      this.model.setField('serverId', value.serverId);
      this.model.setField('tlsPin', value.tlsPin ?? '');
      this.model.setField('code', value.code);
      this.pairingJson = '';
      this.verifyHost();
    } catch (error) { this.storageError = (error as Error).message; }
  }

  private tokenStore: PreferencesTokenStore = new PreferencesTokenStore();
  private cache: PreferencesCache = new PreferencesCache();
  private journal: PreferencesSubmissionJournal = new PreferencesSubmissionJournal();
  private transport: RcpTransport | undefined = undefined;
  @State private storageReady: boolean = false;
  @State private storageError: string = '';
  aboutToAppear(): void {
    const context = getContext(this);
    this.tokenStore.init(context).then(() => this.cache.init(context)).then(() => this.journal.init(context)).then(async (): Promise<void> => {
      this.storageReady = true;
      const saved = await this.tokenStore.get() as Session | null;
      if (saved && saved.serverUrl) {
        this.model.setField('host', saved.serverUrl);
        this.model.setField('serverId', saved.serverId);
        this.model.setField('tlsPin', saved.tlsPin ?? '');
        this.verifyHost();
      }
    }).catch((error: Error): void => { this.storageError = error.message; });
  }
  private verifyHost(): void {
    if (!this.storageReady) return;
    try {
      this.transport?.close();
      const pin = this.viewState.tlsPin || undefined;
      const transport = new RcpTransport(this.viewState.host, pin);
      this.transport = transport;
      const deps: NativeDeps = {
        transport: transport,
        connectSocket: pin ? undefined : connectSocket,
        tokenStore: this.tokenStore, cache: this.cache, journal: this.journal,
        requestId: (): string => util.generateRandomUUID(true)
      };
      this.model.configure(deps);
      this.model.restorePending().then(() => this.model.info()).then(() => this.model.resumePaired()).catch((error: Error): void => { this.storageError = error.message; });
    } catch (error) { this.storageError = (error as Error).message; }
  }

  aboutToDisappear(): void { this.model.stopStream(); }

  onPageShow(): void {
    if (this.viewState.approved && !this.viewState.busy) this.model.refresh();
  }

  private s() { this.tick; return this.model.state; }

  @Builder
  private action(label: string, enabled: boolean, handler: () => void) {
    Button(label)
      .width('100%').constraintSize({ minHeight: 48 })
      .padding({ top: 12, bottom: 12, left: 16, right: 16 })
      .fontSize(16).fontColor('#FFFFFF')
      .backgroundColor(enabled ? '#2457C5' : '#596579')
      .borderRadius(16).enabled(enabled).onClick(handler)
  }

  private scaled(base: number): number {
    // Mate70 Pro: respect system font scale instead of fixed heights.
    return base;
  }
  @StorageProp('fontScale') fontScale: number = 1;

  @Builder
  private pairingForm() {

    Text('Connect your desktop').fontSize(this.scaled(22)).fontWeight(FontWeight.Bold)
    TextArea({ text: this.pairingJson, placeholder: 'Paste complete pairing JSON' }).constraintSize({ minHeight: 90 })
      .onChange((value: string) => { this.pairingJson = value; })
    this.action('Import pairing', !this.viewState.busy && this.pairingJson.length > 0, () => { this.importPairing(); })
    Text('Use a host with a certificate trusted by this phone. Copy the server ID, TLS pin (from the pairing QR) and pairing code from your desktop.')
      .fontSize(this.scaled(16)).fontColor('#465267')
    Text('Trusted HTTPS host').fontSize(16).fontColor('#465267')
    TextInput({ text: this.viewState.host, placeholder: 'https://host:8788' })
      .height(this.scaled(56)).fontSize(this.scaled(16)).enabled(!this.viewState.paired && !this.viewState.busy)
      .accessibilityText('Trusted HTTPS host').onChange((v: string) => { this.model.setField('host', v); })
    Text('Expected server ID').fontSize(16).fontColor('#465267')
    TextInput({ text: this.viewState.serverId, placeholder: 'Server ID from desktop' })
      .height(this.scaled(56)).fontSize(this.scaled(16)).enabled(!this.viewState.paired && !this.viewState.busy)
      .accessibilityText('Expected server ID').onChange((v: string) => { this.model.setField('serverId', v); })
    Text('TLS pin (optional, from QR)').fontSize(16).fontColor('#465267')
    TextInput({ text: this.viewState.tlsPin, placeholder: 'sha256:…' })
      .height(this.scaled(56)).fontSize(this.scaled(16)).enabled(!this.viewState.paired && !this.viewState.busy)
      .accessibilityText('TLS pin').onChange((v: string) => { this.model.setField('tlsPin', v); })
    if (!this.viewState.paired) {
      Text('Pairing code').fontSize(16).fontColor('#465267')
      TextInput({ text: this.viewState.code, placeholder: 'Pairing code from desktop' })
        .type(InputType.Password).height(this.scaled(56)).fontSize(this.scaled(16)).enabled(!this.viewState.busy)
        .accessibilityText('Pairing code').onChange((v: string) => { this.model.setField('code', v); })
      this.action('Verify host', !this.viewState.busy && this.viewState.host.length > 0 && this.viewState.serverId.length > 0,
        () => { this.verifyHost(); });
      this.action('Pair phone', !this.viewState.busy && this.viewState.code.length > 0 && this.viewState.serverName.length > 0,
        () => { this.model.pair(); });
    } else if (!this.viewState.approved) {
      this.action('Check desktop approval', !this.viewState.busy, () => { this.model.checkApproval(); });
    }
  }

  @Builder
  private conversationList() {

    Text('Conversations').fontSize(this.scaled(22)).fontWeight(FontWeight.Bold)
    this.action('Refresh', !this.viewState.busy, () => { this.model.refresh(); })
    if (this.viewState.conversations.length === 0) {
      Text('No conversations. Create a Bot or group on your desktop, then refresh.').fontSize(this.scaled(16))
    }
    ForEach(this.viewState.conversations, (conv: Conversation) => {
      Button((conv.id === this.viewState.selectedId ? 'Selected: ' : '') + conv.name + ' · ' + conv.kind)
        .width('100%').constraintSize({ minHeight: 48 }).padding(12).fontSize(this.scaled(16))
        .fontColor('#172238')
        .backgroundColor(conv.id === this.viewState.selectedId ? '#DCE7FF' : '#FFFFFF')
        .borderRadius(12)
        .enabled(!this.viewState.busy && !this.viewState.pending && this.viewState.draft.length === 0)
        .onClick(() => { this.model.select(conv); })
    }, (conv: Conversation) => conv.id)
  }

  @Builder
  private chat() {

    Text(this.viewState.selectedName).fontSize(this.scaled(22)).fontWeight(FontWeight.Bold)
    Row({ space: 12 }) {
      this.action('Refresh history', !this.viewState.busy, () => { this.model.refresh(); })
      Button(this.viewState.status.indexOf('Stream:') >= 0 ? 'Stop stream' : 'Live stream')
        .constraintSize({ minHeight: 44 }).padding({ left: 12, right: 12 })
        .fontSize(this.scaled(14)).backgroundColor('#2457C5').fontColor('#FFFFFF')
        .onClick(() => { this.model.stopStream(); this.model.startStream(); })
    }
    if (this.viewState.cursor) this.action('Load earlier', !this.viewState.busy, () => { this.model.loadOlder(); })
    ForEach(this.viewState.history, (message: Message) => {
      Column({ space: 8 }) {
        Text(message.role).fontSize(this.scaled(14)).fontWeight(FontWeight.Bold).fontColor('#465267')
        Text(message.text).fontSize(this.scaled(16)).fontColor('#172238').copyOption(CopyOptions.InApp)
        if (message.pending) Text('streaming…').fontSize(this.scaled(12)).fontColor('#8a94a6')
      }
      .alignItems(HorizontalAlign.Start).width('100%').padding(16)
      .backgroundColor(message.role === 'user' ? '#E7EEFC' : '#FFFFFF').borderRadius(16)
    }, (message: Message) => message.id)
    TextArea({ text: this.viewState.draft, placeholder: 'Write to this conversation' })
      .width('100%').constraintSize({ minHeight: 144 }).fontSize(this.scaled(16)).maxLength(100000)
      .enabled(!this.viewState.busy && !this.viewState.pending)
      .accessibilityText('Message draft').onChange((v: string) => { this.model.setField('draft', v); })
    if (this.viewState.pending) {
      this.action('Check/retry pending', !this.viewState.busy, () => { this.model.retryPending(); })
    } else {
      this.action('Send message', !this.viewState.busy && this.viewState.draft.trim().length > 0, () => { this.model.send(); })
    }
    this.action('Cancel current work', !this.viewState.busy && !this.viewState.pending, () => { this.model.cancel(); })
  }

  build() {

    Scroll() {
      Column({ space: 16 }) {
        Text('DS Bot').fontSize(this.scaled(32)).fontWeight(FontWeight.Bold).fontColor('#172238')
        Text('HarmonyOS NEXT · Native client').fontSize(this.scaled(16)).fontColor('#465267')
        if (this.storageError) { Text(this.storageError).fontColor('#c32a2a').fontSize(16) }
        if (this.viewState.tlsPin) { Text('Pinned HTTPS · Live stream is unavailable; refresh history to see replies.').fontSize(14) }
        Text('Protocol v1 · ' + (this.viewState.busy ? 'Working…' : this.viewState.status))
          .fontSize(this.scaled(16)).fontColor('#172238').width('100%')
          .padding(16).backgroundColor('#E7EEFC').borderRadius(16)
          .accessibilityText(this.viewState.status)
        if (!this.viewState.approved) {
          this.pairingForm()
        } else {
          Text('Connected to ' + this.viewState.serverName).fontSize(this.scaled(16)).fontColor('#465267')
          Button(this.showAdvanced ? 'Back to conversations' : 'Host management')
            .onClick(() => { this.showAdvanced = !this.showAdvanced; })
          if (this.showAdvanced) {
            HostPanels({ client: this.model.activeClient() })
          } else {
            this.conversationList()
            if (this.viewState.selectedId) this.chat()
          }
        }
        if (this.viewState.paired) {
          this.action('Disconnect', !this.viewState.busy && !this.viewState.pending && this.viewState.draft.length === 0,
            () => { this.model.disconnect(); })
        }
      }
      .alignItems(HorizontalAlign.Start).width('100%').constraintSize({ maxWidth: 640 })
      .padding({ left: 24, right: 24, top: 24, bottom: 32 })
    }
    .width('100%').height('100%').backgroundColor('#F7F9FC')
  }
}


