import { scanBarcode, scanCore } from '@kit.ScanKit';
import { appVersionLabel } from '../relay/AppInfo';
import { util } from '@kit.ArkTS';
import { KeyboardAvoidMode } from '@kit.ArkUI';
import { RelayAppModel, RelayViewState, RelayConversation, RelayChatItem, RelayImageRef, RelayNeed, initialRelayView } from '../relay/RelayAppModel';
import { RelayConnection } from '../relay/RelayConnection';
import { NativeRelaySocket } from '../relay/NativeRelaySocket';
import { RelayStore } from '../relay/RelayStore';
import type { PhonePrefs } from '../relay/RelayStore';
import { verifyNativeRelayCrypto } from '../relay/RelaySelfTest';
import { SettingsPanel } from '../components/SettingsPanel';
import { CharacterAvatar } from '../components/CharacterAvatar';
import { AppIconButton } from '../components/AppIcon';
import type { BotLook } from '../relay/Characters';
import { PhonePalette, phonePalette, visibleConversations, conversationKey, conversationPreview, conversationTime,
  initials, rowText, chatItemKey, lastMessageSignature, itemImages, needsEntryText, isSystemChatItem, systemLineText } from '../relay/Presentation';
import { pickRelayPhotos, pickRelayPhotoFromCamera, pickRelayImagesFromFiles, saveRelayImage, MAX_PHOTOS } from '../relay/ImageAttach';
import type { RelayPhoto } from '../relay/ImageAttach';
import { common } from '@kit.AbilityKit';
import { cloudAuthFor } from '../relay/CloudAuth';
import { openAuthStartInBrowser, openDefaultDeviceBrowser } from '../relay/BrowserLauncher';
import type { ChromeTarget } from '../relay/BrowserLauncher';
import { authCallbackInbox } from '../relay/AuthCallbackInbox';
import type { CloudAuthClient } from '../relay/CloudAuth';
import { DEFAULT_CLOUD_AUTH_ISSUER } from '../relay/CloudAuthCore';
import type { CloudAuthProviderId } from '../relay/CloudAuthCore';

interface AvatarAnswer { botId?: string; roomId?: string; ref?: string; image?: string; }
interface AvatarQuery { botId?: string; roomId?: string; }
interface AvatarRef { imageRef?: string; shape?: string; color?: string; }
interface ConversationWithAvatar extends RelayConversation { avatar?: AvatarRef; color?: string; }

@Entry
@Component
struct RelayIndex {
  @State private state: RelayViewState = initialRelayView();
  @State private palette: PhonePalette = phonePalette(false);
  @State private pairingInput: string = '';
  @State private localError: string = '';
  @State private scanning: boolean = false;
  @StorageLink('harmonyRelayForeground') @Watch('foregroundChanged') private foreground: boolean = true;
  private detachAuthCallback: (() => void) | undefined;
  @State private showAccount: boolean = false;
  @State private accountBusy: boolean = false;
  @State private accountSignedIn: boolean = false;
  @State private accountName: string = '';
  @State private accountEmail: string = '';
  @State private accountProviders: string = '';
  @State private accountError: string = '';
  @State private accountLabel: string = '';
  @State private deviceStep: string = 'idle';
  @State private deviceUserCode: string = '';
  @State private deviceMessage: string = '';
  private deviceCode: string = '';
  private deviceVerifyUri: string = '';
  private authStartUri: string = '';
  private chromeTarget: ChromeTarget | undefined = undefined;
  private deviceProvider: CloudAuthProviderId = 'google';
  private deviceTimer: number = -1;
  private deviceIssuer: string = '';
  @State private showConnectionInfo: boolean = false;
  @State private showPaste: boolean = false;
  @State private showSettings: boolean = false;
  @State private settingsInitialPage: string = 'hub';
  @State private settingsBotId: string = '';
  @State private phoneTheme: string = 'system';
  @State private phoneLang: string = 'zh';
  @State private phoneNotify: boolean = true;
  @State private hostLocale: string = '';
  @State private systemLang: string = '';
  @State private showNeeds: boolean = false;
  @State private searching: boolean = false;
  @State private query: string = '';
  @State private roomTitle: string = '';
  @State private roomId: string = '';
  @State private roomMembers: string[] = [];
  @State private photoCount: number = 0;
  @State private imageCache: Record<string, string> = {};
  @State private avatarCache: Record<string, string> = {};
  @State private approvalBusy: string = '';
  @State private needDraft: string = '';
  @State private zoomUri: string = '';
  @State private showNewMenu: boolean = false;
  @State private homeScrolled: boolean = false;
  @State private showAttachMenu: boolean = false;
  private photos: RelayPhoto[] = [];
  private systemDark: boolean = false;
  private dark: boolean = false;
  @State private newMessages: boolean = false;
  @State private expandedProcesses: string[] = [];
  private chatScroller: Scroller = new Scroller();
  private homeScroller: Scroller = new Scroller();
  private followTail: boolean = true;
  private scrollTimer: number = -1;
  private alive: boolean = true;
  private store: RelayStore = new RelayStore();
  private connection: RelayConnection = new RelayConnection({ createSocket: (address: string) => new NativeRelaySocket(address) });
  private model: RelayAppModel = new RelayAppModel(this.connection, this.store,
    (): string => util.generateRandomUUID(true), () => { this.acceptSnapshot(); });
  private auth: CloudAuthClient | undefined = undefined;

  private acceptSnapshot(): void {
    if (!this.alive) return;
    const next = this.model.snapshot();
    const changedChat = next.selected?.id !== this.state.selected?.id || next.selected?.kind !== this.state.selected?.kind;
    const changedTail = lastMessageSignature(next.items) !== lastMessageSignature(this.state.items);
    if (next.screen === 'chat' && (changedChat || (changedTail && this.followTail))) {
      this.followTail = true; this.newMessages = false; this.scheduleScroll();
    } else if (next.screen === 'chat' && changedTail) {
      this.newMessages = true;
    }
    if (this.stateChanged(this.state, next)) {
      this.state = next;
      void this.loadAvatars();
      if (next.screen === 'chat') { void this.loadImages(next.items); }
    }
  }

  private stateChanged(cur: RelayViewState, next: RelayViewState): boolean {
    return cur.ready !== next.ready ||
      cur.busy !== next.busy ||
      cur.refreshing !== next.refreshing ||
      cur.connected !== next.connected ||
      cur.running !== next.running ||
      cur.reconnecting !== next.reconnecting ||
      cur.connectionCode !== next.connectionCode ||
      cur.connectionStage !== next.connectionStage ||
      cur.lastDisconnectCode !== next.lastDisconnectCode ||
      cur.screen !== next.screen ||
      cur.status !== next.status ||
      cur.error !== next.error ||
      cur.hostName !== next.hostName ||
      cur.draft !== next.draft ||
      cur.pending !== next.pending ||
      cur.pendingForCurrent !== next.pendingForCurrent ||
      cur.storageUnreadable !== next.storageUnreadable ||
      conversationKey(next.selected ?? { kind: '', id: '' } as RelayConversation) !== conversationKey(cur.selected ?? { kind: '', id: '' } as RelayConversation) ||
      (next.items?.length ?? 0) !== (cur.items?.length ?? 0) ||
      lastMessageSignature(next.items) !== lastMessageSignature(cur.items);
  }
  aboutToAppear(): void {
    this.alive = true;
    this.model.setForeground(this.foreground, false);
    this.getUIContext().setKeyboardAvoidMode(KeyboardAvoidMode.RESIZE);
    const context = this.getUIContext().getHostContext();
    if (!context) { this.localError = '无法取得应用上下文。'; return; }
    context.resourceManager.getConfiguration().then(configuration => {
      this.systemDark = configuration.colorMode === 0;
      const loc = configuration.locale;
      if (loc) this.systemLang = loc;
      this.applyTheme();
    });
    this.store.init(context).then(async (): Promise<void> => {
      verifyNativeRelayCrypto();
      this.auth = cloudAuthFor(this.store.credentials());
      this.model.setCloudAuth({ mode: (server: string) => this.accountMode(server), token: (server: string, force?: boolean) => this.accountAccessToken(server, force === true), clear: () => this.finishSignOut(false) });
      void this.refreshAccount();
      const prefs = await this.store.phonePrefs();
      if (prefs) this.applyPrefs(prefs);
      await this.model.init();
      this.detachAuthCallback = authCallbackInbox.attach((uri: string) => this.finishAccount(uri));
      if (!this.state.selected) {
        if (this.state.conversations.length > 0) {
          this.followTail = true;
          this.newMessages = false;
          this.model.select(this.state.conversations[0]);
        } else {
          if (this.state.conversations.length > 0) {
            this.followTail = true;
            this.newMessages = false;
            this.model.select(this.state.conversations[0]);
          }
        }
      }
    }).catch((error: Error): void => { this.localError = '启动自检失败：' + error.message; });
  }
  private foregroundChanged(): void { this.model.setForeground(this.foreground, !this.scanning); }
  aboutToDisappear(): void {
    this.alive = false;
    this.detachAuthCallback?.(); this.detachAuthCallback = undefined;
    this.stopDeviceTimer();
    if (this.auth && this.deviceCode !== '') this.auth.cancelDevice(this.deviceCode);
    if (this.scrollTimer >= 0) clearTimeout(this.scrollTimer);
    this.model.dispose();
  }
  private openSettings(page: string, botId: string = ''): void {
    this.settingsInitialPage = page; this.settingsBotId = botId; this.showSettings = true;
  }
  private openComputerConnection(): void {
    this.showSettings = false; this.showNeeds = false; this.showAccount = false; this.showConnectionInfo = true;
  }
  private openAccount(): void {
    this.showSettings = false; this.showNeeds = false; this.showConnectionInfo = false; this.showAccount = true; void this.refreshAccount();
  }
  private async accountMode(server: string): Promise<'off' | 'optional' | 'required'> {
    return this.auth ? (await this.auth.authInfo(server)).authMode : 'off';
  }
  private async accountAccessToken(server: string, force: boolean): Promise<string | undefined> {
    if (!this.auth) return undefined;
    const issuer = await this.auth.trustedIssuer(server);
    return issuer ? this.auth.accessToken(issuer, force) : undefined;
  }
  private async refreshAccount(): Promise<void> {
    if (!this.auth) return;
    const session = await this.auth.loadSession();
    this.accountSignedIn = session !== undefined;
    this.accountName = session?.user?.displayName || session?.user?.email || '';
    this.accountEmail = session?.user?.email || '';
    this.accountProviders = (session?.user?.providers || []).join(' / ');
    this.accountLabel = session === undefined ? this.label('需要登录', 'Sign in needed') : (this.accountName || this.label('已登录', 'Signed in'));
  }
  private async beginAccount(provider: CloudAuthProviderId): Promise<void> {
    if (!this.auth || this.accountBusy) return;
    this.accountBusy = true; this.accountError = ''; this.deviceMessage = '';
    this.deviceProvider = provider;
    try {
      this.stopDeviceTimer();
      if (this.deviceCode !== '') { this.auth.cancelDevice(this.deviceCode); this.deviceCode = ''; }
      const saved = await this.store.host();
      const issuer = saved ? await this.auth.trustedIssuer(saved.server) : DEFAULT_CLOUD_AUTH_ISSUER;
      this.deviceIssuer = issuer || DEFAULT_CLOUD_AUTH_ISSUER;
      const startUrl = await this.auth.beginSignIn(provider, this.deviceIssuer);
      this.authStartUri = startUrl;
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      await openAuthStartInBrowser(context, startUrl, this.deviceIssuer, this.chromeTarget);
      this.deviceStep = 'deeplink';
      this.deviceMessage = '';
    } catch (error) { this.accountError = '无法打开登录页，可改用设备码登录'; this.deviceStep = 'idle'; }
    finally { this.accountBusy = false; }
  }
  private async startDeviceAccount(provider: CloudAuthProviderId): Promise<void> {
    if (!this.auth || this.accountBusy) return;
    this.accountBusy = true; this.accountError = ''; this.deviceMessage = '';
    this.deviceProvider = provider;
    try {
      this.stopDeviceTimer();
      if (this.deviceCode !== '') this.auth.cancelDevice(this.deviceCode);
      const saved = await this.store.host();
      const issuer = saved ? await this.auth.trustedIssuer(saved.server) : DEFAULT_CLOUD_AUTH_ISSUER;
      this.deviceIssuer = issuer || DEFAULT_CLOUD_AUTH_ISSUER;
      const start = await this.auth.deviceStart(provider, this.deviceIssuer, 'HarmonyOS app');
      this.deviceCode = start.deviceCode;
      this.deviceVerifyUri = start.verificationUri;
      this.deviceUserCode = start.userCode;
      this.deviceStep = 'waiting';
      // Chrome has no verified NEXT bundle identity here. Let the user explicitly
      // choose the default browser or copy the validated link into Chrome.
      this.scheduleDevicePoll(start.interval);
    } catch (error) { this.accountError = '无法开始登录，请重试'; this.deviceStep = 'idle'; }
    finally { this.accountBusy = false; }
  }
  private scheduleDevicePoll(intervalSeconds: number): void {
    this.stopDeviceTimer();
    const delay = Math.max(2, intervalSeconds) * 1000;
    this.deviceTimer = setTimeout(() => { void this.pollDevice(); }, delay);
  }
  private stopDeviceTimer(): void {
    if (this.deviceTimer >= 0) { clearTimeout(this.deviceTimer); this.deviceTimer = -1; }
  }
  private async pollDevice(): Promise<void> {
    if (!this.auth || this.deviceCode === '' || this.deviceStep !== 'waiting') return;
    const result = await this.auth.devicePoll(this.deviceCode);
    if (this.deviceStep !== 'waiting') return;
    if (result.status === 'approved') {
      this.deviceStep = 'idle'; this.deviceUserCode = ''; this.deviceCode = ''; this.deviceMessage = '';
      await this.refreshAccount(); this.showAccount = false; this.model.reconnect(); return;
    }
    if (result.status === 'pending') { this.scheduleDevicePoll(result.interval || 3); return; }
    if (result.status === 'denied') { this.deviceStep = 'denied'; this.deviceMessage = '登录已被取消'; return; }
    if (result.status === 'expired') { this.deviceStep = 'expired'; this.deviceMessage = '设备码已过期，请重新获取'; return; }
    this.deviceStep = 'error'; this.deviceMessage = '登录未完成，请重试';
  }
  private cancelDeviceLogin(): void {
    this.stopDeviceTimer();
    if (this.auth && this.deviceCode !== '') this.auth.cancelDevice(this.deviceCode);
    this.deviceCode = ''; this.deviceUserCode = ''; this.deviceStep = 'idle'; this.deviceMessage = ''; this.authStartUri = '';
  }
  private reopenAuthStart(): void {
    if (this.authStartUri === '') return;
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    void openAuthStartInBrowser(context, this.authStartUri, this.deviceIssuer, this.chromeTarget).catch(() => {
      this.accountError = '无法打开浏览器，可长按复制登录链接后在 Chrome 中打开。';
    });
  }
  private reopenDevicePage(): void {
    if (this.deviceVerifyUri === '') return;
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    void openDefaultDeviceBrowser(context, this.deviceVerifyUri, this.deviceIssuer).catch(() => {
      this.accountError = '默认浏览器无法打开，请长按复制登录链接，在 Chrome 中打开。';
    });
  }
  private async finishAccount(uri: string): Promise<boolean> {
    if (!this.auth || !this.alive) return false;
    try {
      const result = await this.auth.completeFromUrl(uri);
      if (!result.ok) {
        this.accountError = result.error || '登录未完成；现有配对和账号记录已保留。';
        this.showSettings = false; this.showConnectionInfo = false; this.showNeeds = false; this.showAccount = true;
        return false;
      }
      await this.refreshAccount();
      this.accountError = ''; this.showAccount = false; this.showSettings = false; this.showConnectionInfo = false;
      await this.model.reconnect();
      return true;
    } catch {
      this.accountError = '无法完成登录回调，请检查网络后重试；现有数据已保留。'; this.showAccount = true;
      return false;
    }
  }
  private async finishSignOut(reconnect: boolean): Promise<void> {
    if (this.auth) await this.auth.signOut();
    this.accountSignedIn = false; this.accountName = ''; this.accountEmail = ''; this.accountProviders = '';
    if (reconnect) this.model.reconnect();
  }
  private applyTheme(): void {
    const dark = this.phoneTheme === 'dark' || (this.phoneTheme !== 'light' && this.systemDark);
    this.dark = dark;
    this.palette = phonePalette(dark);
  }
  private applyPrefs(prefs: PhonePrefs): void {
    if (prefs.theme === 'light' || prefs.theme === 'dark' || prefs.theme === 'system') this.phoneTheme = prefs.theme;
    if (prefs.lang === 'en' || prefs.lang === 'zh' || prefs.lang === 'host' || prefs.lang === 'system') this.phoneLang = prefs.lang;
    this.phoneNotify = prefs.notify === true;
    this.applyTheme();
  }
  private savePhone(theme: string, lang: string, notify: boolean): void {
    this.phoneTheme = theme; this.phoneLang = lang; this.phoneNotify = notify; this.applyTheme();
    void this.store.savePhonePrefs({ theme, lang, notify });
  }
  private openCurrentDetail(): void {
    const selected = this.state.selected;
    if (!selected) return;
    if (selected.kind === 'room') {
      const names: string[] = [];
      (selected.members ?? []).forEach((id: string) => {
        const member = this.state.conversations.find(item => item.id === id);
        names.push(member ? member.name : id);
      });
      this.roomTitle = selected.name; this.roomId = selected.id; this.roomMembers = names; this.openSettings('room');
      return;
    }
    if (selected.kind === 'agent') {
      this.localError = this.label('DSH Agent 详情请在电脑端查看。', 'Open DSH Agent details on the computer.');
      return;
    }
    this.openSettings('bot', selected.id);
  }
  private label(zh: string, en: string): string {
    const lang = this.phoneLang;
    // The host does not report its own language, so "follow host" uses the phone until it does.
    if (lang === 'host' && this.hostLocale !== '') return this.hostLocale.startsWith('zh') ? zh : en;
    if (lang === 'host' || lang === 'system') return this.systemLang?.startsWith('zh') ? zh : en;
    return lang === 'en' ? en : zh;
  }
  private txText(zh: string, en: string): string { return this.label(zh, en); }
  private needKindLabel(item: RelayNeed): string {
    if (item.key.startsWith('a-')) return this.txText('需要审批', 'Approval needed');
    if (item.key.startsWith('q-')) return this.txText('需要你回答', 'Needs your answer');
    return item.target?.kind === 'room' ? this.txText('群聊', 'Group') : this.txText('机器人', 'Bot');
  }
  private async loadImages(items: RelayChatItem[]): Promise<void> {
    const sessionId = this.state.selected?.sessionId ?? '';
    if (sessionId === '') return;
    const refs: RelayImageRef[] = [];
    for (let i = 0; i < items.length; i++) {
      for (const ref of itemImages(items[i])) {
        const key = sessionId + ':' + ref.attachmentId;
        if (this.imageCache[key] !== undefined) continue;
        refs.push(ref);
      }
    }
    const pending = refs.map(async (ref) => {
      const key = sessionId + ':' + ref.attachmentId;
      try {
        const value = await this.connection.call<Record<string, string>>('image', { sessionId, attachmentId: ref.attachmentId, preview: true });
        const mime = typeof value.mime === 'string' ? value.mime : (ref.mime ?? 'image/png');
        const data = typeof value.data === 'string' ? value.data : '';
        if (data !== '') this.imageCache[key] = 'data:' + mime + ';base64,' + data;
      } catch (error) {
        this.imageCache[key] = '';
      }
    });
    await Promise.all(pending);
    // 保持缓存上限，避免长时间聊天后内存持续增长
    const keys = Object.keys(this.imageCache);
    if (keys.length > 60) {
      const next: Record<string, string> = {};
      for (let i = keys.length - 60; i < keys.length; i++) next[keys[i]] = this.imageCache[keys[i]];
      this.imageCache = next;
    } else {
      const copy: Record<string, string> = {};
      for (let i = 0; i < keys.length; i++) copy[keys[i]] = this.imageCache[keys[i]];
      this.imageCache = copy;
    }
  }
  private imageUri(item: RelayChatItem): string[] {
    const sessionId = this.state.selected?.sessionId ?? '';
    const out: string[] = [];
    const refs = itemImages(item);
    for (let j = 0; j < refs.length; j++) {
      const key = sessionId + ':' + refs[j].attachmentId;
      const uri = this.imageCache[key];
      if (uri !== undefined && uri !== '') out.push(uri);
    }
    return out;
  }
  private imageKey(item: RelayChatItem, index: number): string {
    const sessionId = this.state.selected?.sessionId ?? '';
    const refs = itemImages(item);
    return index < refs.length ? sessionId + ':' + refs[index].attachmentId : '';
  }
  private imageUriAt(item: RelayChatItem, index: number): string {
    const key = this.imageKey(item, index);
    return key === '' ? '' : (this.imageCache[key] ?? '');
  }
  private async retryImage(item: RelayChatItem, index: number): Promise<void> {
    const key = this.imageKey(item, index);
    if (key === '') return;
    const next: Record<string, string> = {};
    const keys = Object.keys(this.imageCache);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i] !== key) next[keys[i]] = this.imageCache[keys[i]];
    }
    this.imageCache = next;
    await this.loadImages([item]);
  }
  private async saveZoom(): Promise<void> {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    const saved = await saveRelayImage(context, this.zoomUri, 'dsbot-photo-' + Date.now() + '.jpg');
    if (!saved) this.localError = this.label('图片未保存（未选择位置或写入失败）。', 'The image was not saved (no destination chosen or the write failed).');
  }
  private openNeed(item: RelayNeed): void {
    const target = item.target;
    if (!target) { this.localError = '待处理事项缺少目标会话，无法进入。'; return; }
    const conv = this.state.conversations.find(c => {
      if (target.kind === 'room') {
        return c.kind === 'room' && (c.id === target.id || c.sessionId === target.id);
      }
      return c.kind !== 'room' && (c.id === target.id || c.sessionId === target.id);
    });
    if (!conv) { this.localError = '找不到对应会话，请先刷新侧边栏列表。'; return; }
    this.followTail = true;
    this.newMessages = false;
    this.showNeeds = false;
    this.model.select(conv);
  }
  private async resolveApproval(item: RelayNeed, choice: string): Promise<void> {
    if (this.approvalBusy !== '') return;
    const id = item.id || (item.key.startsWith('a-') ? item.key.substring(2) : item.key);
    this.approvalBusy = item.key;
    try {
      await this.connection.call('approval-answer', { id, choice });
      await this.model.refresh(true);
    } catch (error) {
      this.localError = error instanceof Error ? error.message : '审批提交失败。';
    } finally { this.approvalBusy = ''; }
  }
  private async answerQuestion(item: RelayNeed, skip: boolean = false): Promise<void> {
    if (this.approvalBusy !== '') return;
    const sessionId = item.sessionId || this.state.selected?.sessionId || '';
    const questionId = item.questionId || item.id || item.key.substring(2);
    if (!sessionId || !questionId) return;
    this.approvalBusy = item.key;
    try {
      await this.connection.call('answer-question', { sessionId, questionId, answer: { selected: skip ? [] : [this.needDraft.trim()] } });
      this.needDraft = '';
      await this.model.refresh(true);
    } catch (error) { this.localError = error instanceof Error ? error.message : '问题回答提交失败。'; }
    finally { this.approvalBusy = ''; }
  }
  private appendPhotos(picked: RelayPhoto[]): void {
    if (picked.length === 0) return;
    const room = MAX_PHOTOS - this.photos.length;
    if (room <= 0) { this.localError = '最多选择 8 张图片。'; return; }
    const accepted = picked.slice(0, room);
    this.photos = this.photos.concat(accepted);
    this.photoCount = this.photos.length;
    if (accepted.length < picked.length) this.localError = '最多选择 8 张图片，超出部分未添加。';
  }
  private async attachPhotos(): Promise<void> {
    try {
      this.appendPhotos(await pickRelayPhotos());
    } catch (error) {
      this.localError = error instanceof Error ? error.message : '无法读取所选图片。';
    }
  }
  private async attachCameraPhoto(): Promise<void> {
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      this.appendPhotos(await pickRelayPhotoFromCamera(context));
    } catch (error) {
      this.localError = error instanceof Error ? error.message : '无法拍照。';
    }
  }
  private async attachFileImages(): Promise<void> {
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      this.appendPhotos(await pickRelayImagesFromFiles(context));
    } catch (error) {
      this.localError = error instanceof Error ? error.message : '无法读取所选文件。';
    }
  }
  private removePhoto(index: number): void {
    this.photos = this.photos.filter((_photo, i) => i !== index);
    this.photoCount = this.photos.length;
  }
  private async submitComposer(): Promise<void> {
    this.latest();
    const ready = this.state.draft.trim().length > 0 || this.photoCount > 0;
    if (ready) {
      const sending = this.photos.slice();
      const accepted = await this.model.send(sending);
      if (accepted) { this.photos = []; this.photoCount = 0; }
    } else if (this.state.running) {
      this.model.stop();
    }
  }
  onBackPress(): boolean {
    if (this.showNeeds) { this.showNeeds = false; return true; }
    if (this.showSettings) { this.showSettings = false; return true; }
    if (this.showConnectionInfo) { this.showConnectionInfo = false; return true; }
    if (this.state.screen === 'chat') { this.model.showHome(); return true; }
    return false;
  }
  private scheduleScroll(): void {
    if (this.scrollTimer >= 0) clearTimeout(this.scrollTimer);
    this.scrollTimer = setTimeout(() => {
      this.scrollTimer = -1;
      if (this.alive && this.state.screen === 'chat') {
        try { this.chatScroller.scrollEdge(Edge.Bottom); } catch { /* List may be leaving the screen. */ }
      }
    }, 40);
  }
  private latest(): void { this.followTail = true; this.newMessages = false; this.scheduleScroll(); }
  private async scan(): Promise<void> {
    if (!this.state.ready || this.state.busy || this.scanning || this.state.pending) return;
    const context = this.getUIContext().getHostContext();
    if (!context) return;
    this.scanning = true; this.localError = '';
    try {
      const result = await scanBarcode.startScanForResult(context, {
        scanTypes: [scanCore.ScanType.QR_CODE], enableMultiMode: false, enableAlbum: true
      });
      this.pairingInput = '';
      await this.model.pair(result.originalValue);
      if (this.state.connected) this.showConnectionInfo = false;
    } catch (_error) { this.localError = '扫码未完成，可重新扫描或粘贴手机配对链接。'; }
    finally { this.scanning = false; this.model.setForeground(this.foreground, true); }
  }
  private async pair(): Promise<void> {
    const input = this.pairingInput;
    this.pairingInput = ''; this.localError = '';
    await this.model.pair(input);
    if (this.state.connected) this.showConnectionInfo = false;
  }
  private processKey(item: RelayChatItem): string { return chatItemKey(item, 0); }
  private toggleProcess(item: RelayChatItem): void {
    const key = this.processKey(item);
    this.expandedProcesses = this.expandedProcesses.includes(key) ? this.expandedProcesses.filter(value => value !== key) : this.expandedProcesses.concat(key);
  }
  private rowRevision(item: RelayChatItem, index: number): string {
    const text = rowText(item); let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return chatItemKey(item, index) + ':' + (hash >>> 0);
  }
  private conversationRevision(item: RelayConversation): string {
    const text = item.name + conversationPreview(item) + item.lastAt + item.main + item.pinned; let hash = 0;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash, 31) + text.charCodeAt(i) | 0;
    return conversationKey(item) + ':' + hash;
  }
  @Builder private avatar(name: string, size: number) {
    Text(initials(name)).fontSize(size > 40 ? 23 : 17).fontWeight(FontWeight.Medium)
      .fontColor(this.palette.accent).textAlign(TextAlign.Center)
      .width(size).height(size).backgroundColor(this.palette.hover).borderRadius(size / 2)
  }
  // A main Bot is marked by its avatar ring, never by a text tag.
  @Builder private avatarMain(name: string, size: number) {
    Text(initials(name)).fontSize(size > 40 ? 23 : 17).fontWeight(FontWeight.Medium)
      .fontColor(this.palette.accent).textAlign(TextAlign.Center)
      .width(size).height(size).backgroundColor(this.palette.hover).borderRadius(size / 2)
      .border({ width: 2, color: this.palette.accent })
  }
  // The Bot's own picture when the host has one, its character otherwise, and an
  // initial only when the host has neither.
  @Builder private botAvatar(item: RelayConversation, size: number) {
    if (this.avatarCache[item.id] !== undefined && this.avatarCache[item.id] !== '') {
      Stack() {
        Image(this.avatarCache[item.id]).width(size).height(size).borderRadius(size / 2).objectFit(ImageFit.Cover)
        if (item.main === true) {
          Circle().width(size * 0.36).height(size * 0.36).fill(Color.Transparent)
            .stroke('#e2a227').strokeWidth(2)
            .margin({ right: -size * 0.05, bottom: -size * 0.05 })
            .alignSelf(ItemAlign.End)
        }
      }.alignContent(Alignment.BottomEnd)
    } else if (item.kind === 'agent') {
      this.avatar('DSH', size)
    } else if (item.kind !== 'room') {
      Stack({ alignContent: Alignment.BottomEnd }) {
        CharacterAvatar({ look: this.lookOf(item), botId: item.id, edge: size, dark: this.dark, main: item.main === true })
        if (item.main === true) {
          Text('★').fontSize(size * 0.3).fontColor('#e2a227')
        }
      }.width(size).height(size)
    } else {
      this.avatar('群', size)
    }
  }
  private lookOf(item: RelayConversation): BotLook {
    const bot = item as ConversationWithAvatar;
    return { shape: bot.avatar?.shape ?? '', color: bot.color || '' };
  }
  private async loadAvatars(): Promise<void> {
    for (const item of this.state.conversations) {
      const ref = (item as ConversationWithAvatar).avatar?.imageRef;
      if (ref === undefined || ref === '') continue;
      if (this.avatarCache[item.id] !== undefined) continue;
      try {
        const query: AvatarQuery = item.kind === 'room' ? { roomId: item.id } : { botId: item.id };
        const answer = await this.connection.call<AvatarAnswer>('avatar', query);
        const image = answer?.image;
        this.avatarCache[item.id] = (typeof image === 'string' && image !== '') ? image : '';
      } catch {
        this.avatarCache[item.id] = '';
      }
    }
  }
  private chiefConversation(): RelayConversation | undefined {
    return this.state.conversations.find(item => item.main === true);
  }
  private homeRows(): RelayConversation[] {
    const chief = this.chiefConversation();
    return visibleConversations(this.state.conversations, this.query, 'all').filter(item => item.id !== chief?.id);
  }
  private unreadOf(item: RelayConversation): number {
    return this.state.noticeUnread[conversationKey(item)] ?? 0;
  }
  private homeUnreadCount(): number {
    let count = 0;
    for (const item of this.homeRows()) count += this.unreadOf(item);
    return count;
  }
  private jumpToUnread(): void {
    const rows = this.homeRows();
    for (let index = 0; index < rows.length; index++) {
      if (this.unreadOf(rows[index]) > 0) { this.homeScroller.scrollToIndex(index); return; }
    }
  }
  private async addAgent(): Promise<void> {
    this.localError = '';
    this.showNewMenu = false;
    const id = await this.model.addAgent();
    if (id === '') this.localError = this.state.error || this.label('新建 DSH Agent 失败。', 'Could not create the DSH Agent.');
  }
  @Builder private statusDot() {
    Row({ space: 5 }) {
      Circle().width(6).height(6).fill(this.state.connected ? this.palette.green : this.palette.muted)
      Text(this.state.connected ? '已连接' : (this.state.reconnecting || this.state.busy ? '重连中' : '离线')).fontSize(12).fontColor(this.palette.secondary)
    }
  }
  @Builder private errorNotice() {
    if (this.localError || this.state.error) {
      Text(this.localError || this.state.error).fontSize(13).fontColor(this.palette.danger)
        .width('100%').padding({ left: 16, right: 16, top: 8, bottom: 8 })
        .backgroundColor(this.palette.sidebar)
    }
  }
  @Builder private conversationRow(item: RelayConversation) {
    Row({ space: 12 }) {
      this.botAvatar(item, 44)
      Column({ space: 5 }) {
        Text(item.name).fontSize(16).fontColor(this.palette.ink).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(conversationPreview(item)).fontSize(13).fontColor(item.working ? this.palette.accent : this.palette.secondary)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
      Column({ space: 6 }) {
        if (item.lastAt) { Text(conversationTime(item.lastAt)).fontSize(12).fontColor(this.palette.muted) }
        if (this.unreadOf(item) > 0) {
          Circle().width(10).height(10).fill(this.palette.accent).accessibilityText(this.label('未读', 'Unread'))
        } else if (item.pinned) {
          Text('📌').fontSize(12)
        }
      }.alignItems(HorizontalAlign.End).justifyContent(FlexAlign.Start)
    }.width('100%').padding({ left: 16, right: 16, top: 12, bottom: 12 })
      .onClick(() => { this.followTail = true; this.newMessages = false; this.model.select(item); })
  }
  @Builder private home() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Column() {
        Row({ space: 8 }) {
          AppIconButton({ iconName: 'settings', caption: this.label('打开设置', 'Open settings'), edge: 44, glyphSize: 21, fillColor: this.palette.card, lineColor: this.palette.line, ink: this.palette.ink, onTap: () => { this.openSettings('hub'); } })
          Blank()
          Text('DS Bot').fontSize(20).fontWeight(FontWeight.Bold).fontColor(this.palette.ink).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Blank()
          AppIconButton({ iconName: 'search', caption: this.label('搜索会话', 'Search conversations'), edge: 44, glyphSize: 21, fillColor: this.palette.card, lineColor: this.palette.line, ink: this.palette.ink, onTap: () => { this.searching = !this.searching; if (!this.searching) this.query = ''; } })
          AppIconButton({ iconName: 'plus', caption: this.label('新建', 'New'), edge: 44, glyphSize: 26, fillColor: this.palette.card, lineColor: this.palette.line, ink: this.palette.ink, onTap: () => { this.showNewMenu = !this.showNewMenu; } })
        }.width('100%').padding({ left: 16, right: 16, top: 12, bottom: 8 })
        if (this.searching) {
          Row() {
            TextInput({ text: this.query, placeholder: this.label('搜索会话', 'Search conversations') }).height(44).fontSize(15)
              .fontColor(this.palette.ink).placeholderColor(this.palette.muted).backgroundColor(this.palette.sidebar).borderRadius(10)
              .layoutWeight(1).onChange((value: string) => { this.query = value; })
          }.width('100%').padding({ left: 16, right: 16, bottom: 8 })
        }
        this.errorNotice()
        Button(needsEntryText(this.label('需要处理 · {n} 项', 'Needs you · {n}'), this.state.needs.length))
          .width('100%').height(42).fontSize(14).fontColor(this.palette.accentInk).backgroundColor(this.palette.accent)
          .margin({ left: 16, right: 16, top: 8, bottom: 4 })
          .accessibilityText(needsEntryText(this.label('打开需要处理列表，共 {n} 项', 'Open needs list, {n} items'), this.state.needs.length))
          .onClick(() => { this.showNeeds = true; })
        if (!this.state.connected && this.state.lastDisconnectCode !== '') {
          Text('连接诊断：' + this.state.lastDisconnectCode).fontSize(12).fontColor(this.palette.secondary)
            .width('100%').padding({ left: 16, right: 16, top: 8, bottom: 8 })
            .onClick(() => { this.openComputerConnection(); })
        }
        if (this.homeScrolled && this.homeUnreadCount() > 0) {
          Button(this.label('{n} 个未读 ↑', '{n} unread ↑').replace('{n}', String(this.homeUnreadCount())))
            .height(34).fontSize(13).fontColor(this.palette.accentInk).backgroundColor(this.palette.accent)
            .borderRadius(17).margin({ top: 4, bottom: 4 }).onClick(() => { this.jumpToUnread(); })
        }
        if (this.query.trim() === '' && this.chiefConversation() !== undefined) {
          Column({ space: 6 }) {
            this.botAvatar(this.chiefConversation() as RelayConversation, 100)
            Text(this.chiefConversation()?.name ?? '').fontSize(16).fontColor(this.palette.muted)
          }
          .width('100%').padding({ top: 4, bottom: 8 }).alignItems(HorizontalAlign.Center)
          .onClick(() => { const chief = this.chiefConversation(); if (chief !== undefined) this.model.select(chief); })
        }
        if (this.homeRows().length > 0) {
          List({ scroller: this.homeScroller }) {
            ForEach(this.homeRows(), (item: RelayConversation) => {
              ListItem() { this.conversationRow(item) }
            }, (item: RelayConversation) => conversationKey(item) + ':' + String(this.unreadOf(item)))
          }.width('100%').layoutWeight(1).scrollBar(BarState.Off)
            .onScrollIndex((start: number) => { this.homeScrolled = start > 0; })
        } else {
          Column({ space: 12 }) {
            Text(this.label('DS', 'DS')).fontSize(24).fontWeight(FontWeight.Medium).fontColor(this.palette.accent)
            Text(this.label('还没有会话', 'No conversations yet')).fontSize(16).fontColor(this.palette.secondary)
            Button(this.label('新建 Bot', 'New Bot')).height(44).fontSize(15)
              .backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
              .onClick(() => { this.openSettings('newbot'); })
            Button(this.label('新建 DSH Agent', 'New DSH Agent')).height(44).fontSize(15)
              .backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
              .onClick(() => { void this.addAgent(); })
            Button(this.label('重新连接', 'Reconnect')).height(44).fontSize(15)
              .backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
              .onClick(() => { void this.model.refresh(true); })
          }.width('100%').padding({ top: 48, bottom: 48 }).alignItems(HorizontalAlign.Center)
        }
      }.width('100%').height('100%').backgroundColor(this.palette.main)
      if (this.showNewMenu) {
        Column() {
          Column({ space: 4 }) {
            Button(this.label('新建 Bot', 'New Bot')).width('100%').height(48).fontSize(16).backgroundColor(this.palette.card).fontColor(this.palette.ink)
              .onClick(() => { this.showNewMenu = false; this.openSettings('newbot'); })
            Button(this.label('新建群聊', 'New group')).width('100%').height(48).fontSize(16).backgroundColor(this.palette.card).fontColor(this.palette.ink)
              .onClick(() => { this.showNewMenu = false; this.openSettings('newgroup'); })
            Button(this.label('新建 DSH Agent', 'New DSH Agent')).width('100%').height(48).fontSize(16).backgroundColor(this.palette.card).fontColor(this.palette.ink)
              .onClick(() => { void this.addAgent(); })
          }
          .width(220).padding(8).backgroundColor(this.palette.card).borderRadius(16)
          .shadow({ radius: 24, color: '#66000000', offsetY: 8 })
          .margin({ top: 92, right: 16 })
        }
        .width('100%').height('100%').alignItems(HorizontalAlign.End)
        .backgroundColor('#55000000')
        .onClick(() => { this.showNewMenu = false; })
      }
    }.width('100%').height('100%').backgroundColor(this.palette.main)
  }
  @Builder private chatHeader() {
    Row({ space: 8 }) {
      Button('←').width(44).height(44).fontSize(22)
        .backgroundColor(this.palette.card).fontColor(this.palette.ink).accessibilityText('返回首页')
        .onClick(() => { this.model.showHome(); })
      if (this.state.selected) { this.botAvatar(this.state.selected, 36) }
      Column({ space: 3 }) {
        Text(this.state.selected?.name ?? '').fontSize(17).fontWeight(FontWeight.Medium).fontColor(this.palette.ink)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.state.running ? '正在回复…' : (this.state.connected ? '在线' : (this.state.reconnecting ? '正在恢复连接…' : '离线，草稿已保留')))
          .fontSize(12).fontColor(this.state.running ? this.palette.accent : this.palette.secondary)
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        .accessibilityText('打开当前会话详情')
        .onClick(() => { this.openCurrentDetail(); })
      if (this.state.refreshing || this.state.busy || this.state.reconnecting) { LoadingProgress().width(16).height(16).color(this.palette.accent) }
    }.width('100%').padding({ left: 12, right: 12, top: 8, bottom: 10 }).backgroundColor(this.palette.main)
  }
  private isZh(): boolean { return this.label('zh', 'en') === 'zh'; }
  private eventBotName(item: RelayChatItem): string {
    const id = item.botId ?? '';
    if (id !== '') {
      for (const conversation of this.state.conversations) {
        if (conversation.id === id || conversation.sessionId === id || conversation.agentId === id) {
          if (conversation.name !== '') return conversation.name;
        }
      }
    }
    return item.name ?? '';
  }
  @Builder private message(item: RelayChatItem, index: number) {
    if (item.kind === 'steps') {
      Column({ space: 8 }) {
        Button((this.expandedProcesses.includes(this.processKey(item)) ? '▾ ' : '▸ ') + '思考与工具过程')
          .fontSize(13).fontColor(this.palette.secondary).backgroundColor(this.palette.sidebar)
          .onClick(() => { this.toggleProcess(item); })
        if (this.expandedProcesses.includes(this.processKey(item))) {
          Text(rowText(item)).fontSize(14).fontColor(this.palette.secondary).copyOption(CopyOptions.LocalDevice)
        }
      }.alignItems(HorizontalAlign.Start).width('100%').padding({ top: 4, bottom: 4 })
    } else if (isSystemChatItem(item)) {
      // Bot-to-bot messages (desktop EventLine), room round events and cards without
      // chat text render as a muted system line instead of an empty bubble.
      Column({ space: 3 }) {
        Text(systemLineText(item, this.isZh(), (value: RelayChatItem) => this.eventBotName(value)))
          .fontSize(12).fontColor(this.palette.muted).textAlign(TextAlign.Center)
          .maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
          .padding({ left: 16, right: 16, top: 2, bottom: 2 })
          .copyOption(CopyOptions.LocalDevice)
        if (item.time) { Text(conversationTime(item.time)).fontSize(10).fontColor(this.palette.muted) }
      }.width('100%').alignItems(HorizontalAlign.Center).padding({ top: 4, bottom: 4 })
    } else {
      Row() {
        if (item.kind === 'user') { Blank() }
        Column({ space: 5 }) {
          if (this.state.selected?.kind === 'room' && item.kind !== 'user') {
            Text(item.name || this.state.conversations.find(value => value.id === item.botId)?.name || 'Bot')
              .fontSize(12).fontColor(this.palette.secondary)
          }
          if (rowText(item) !== '') {
            Text(rowText(item)).fontSize(16).fontColor(item.kind === 'user' ? this.palette.userInk : this.palette.ink)
              .copyOption(CopyOptions.LocalDevice)
              .padding({ left: 13, right: 13, top: 10, bottom: 10 })
              .backgroundColor(item.kind === 'user' ? this.palette.user : this.palette.bubble).borderRadius(18)
          }
          if (itemImages(item).length > 0) {
            Flex({ wrap: FlexWrap.Wrap }) {
              ForEach(itemImages(item), (ref: RelayImageRef, index: number) => {
                Column() {
                  if (this.imageUriAt(item, index) !== '') {
                    Image(this.imageUriAt(item, index)).width('92%').height('auto').borderRadius(10).objectFit(ImageFit.Contain)
                      .onClick(() => { this.zoomUri = this.imageUriAt(item, index); })
                  } else if (this.imageCache[this.imageKey(item, index)] === '') {
                    Row({ space: 8 }) {
                      Text(this.label('图片加载失败', 'Image failed to load')).fontSize(12).fontColor(this.palette.secondary)
                      Button(this.label('重试', 'Retry')).height(28).fontSize(12).backgroundColor(this.palette.card).fontColor(this.palette.accent)
                        .onClick(() => { void this.retryImage(item, index); })
                    }.padding(8).backgroundColor(this.palette.sidebar).borderRadius(8)
                  } else {
                    Text(this.label('图片加载中…', 'Loading image…')).fontSize(12).fontColor(this.palette.muted).padding(8)
                  }
                }
              }, (ref: RelayImageRef, index: number) => ref.attachmentId + ':' + index)
            }.width('100%').constraintSize({ maxWidth: '100%' })
          }
          if (item.time) { Text(conversationTime(item.time)).fontSize(11).fontColor(this.palette.muted) }
        }.alignItems(item.kind === 'user' ? HorizontalAlign.End : HorizontalAlign.Start)
          .constraintSize({ maxWidth: item.kind === 'user' ? '86%' : '93%' })
        if (item.kind !== 'user') { Blank() }
      }.width('100%')
    }
  }
  @Builder private inlineNeeds() {
    ForEach(this.state.needs.filter((item: RelayNeed) => !item.target || item.target.id === this.state.selected?.id || item.target.id === this.state.selected?.sessionId), (item: RelayNeed) => {
      Column({ space: 8 }) {
        if (item.type === 'approval') {
          Text(item.toolName || '').fontSize(14).fontWeight(FontWeight.Medium).fontColor(this.palette.ink).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(item.reason || '').fontSize(13).fontColor(this.palette.secondary).maxLines(4).textOverflow({ overflow: TextOverflow.Ellipsis })
          if (item.input && item.input !== '') Text(item.input).fontSize(12).fontColor(this.palette.ink).backgroundColor(this.palette.sidebar).padding(8).maxLines(6).textOverflow({ overflow: TextOverflow.Ellipsis })
          Row({ space: 8 }) {
            Button(this.label('允许一次', 'Allow once')).enabled(this.approvalBusy === '').onClick(() => { this.resolveApproval(item, 'allow'); })
            Button(this.label('拒绝', 'Reject')).enabled(this.approvalBusy === '').onClick(() => { this.resolveApproval(item, 'reject'); })
          }
        } else if (item.type === 'question') {
          Text(item.summary).fontSize(14).fontColor(this.palette.ink).maxLines(4).textOverflow({ overflow: TextOverflow.Ellipsis })
          TextInput({ text: this.needDraft, placeholder: this.label('输入回答', 'Type an answer') }).onChange((value: string) => { this.needDraft = value; }).enabled(this.approvalBusy === '')
          Row({ space: 8 }) {
            Button(this.label('提交', 'Submit')).enabled(this.approvalBusy === '' && this.needDraft.trim() !== '').onClick(() => { this.answerQuestion(item); })
            Button(this.label('跳过', 'Skip')).enabled(this.approvalBusy === '').onClick(() => { this.answerQuestion(item, true); })
          }
        } else {
          Text(item.summary).fontSize(14).fontColor(this.palette.ink).maxLines(4).textOverflow({ overflow: TextOverflow.Ellipsis })
        }
      }.width('100%').padding(12).backgroundColor(this.palette.card).borderRadius(12)
    }, (item: RelayNeed) => item.key)
  }
  @Builder private composer() {
    Column({ space: 8 }) {
      if (this.state.screen === 'chat' && this.state.needs.length > 0) { this.inlineNeeds() }
      if (this.state.pending) {
        Row({ space: 10 }) {
          Text(this.state.pendingForCurrent ? '上次发送结果待确认，原消息已保留。' : '其他会话有一条消息待确认。')
            .fontSize(12).fontColor(this.palette.secondary).layoutWeight(1)
          Button(this.state.pendingForCurrent ? '重试原消息' : '查看')
            .height(34).fontSize(13).fontColor(this.palette.accent).backgroundColor(this.palette.sidebar)
            .enabled(!this.state.busy && (this.state.pendingForCurrent ? this.state.connected : true))
            .onClick(() => { if (this.state.pendingForCurrent) this.model.retry(); else this.model.openPending(); })
        }.width('100%')
      }
      if (this.showAttachMenu && !this.state.pendingForCurrent && !this.state.busy) {
        Row({ space: 8 }) {
          Button(this.label('相册', 'Gallery')).height(34).fontSize(13).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
            .onClick(() => { this.showAttachMenu = false; void this.attachPhotos(); })
          Button(this.label('拍照', 'Camera')).height(34).fontSize(13).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
            .onClick(() => { this.showAttachMenu = false; void this.attachCameraPhoto(); })
          Button(this.label('文件', 'File')).height(34).fontSize(13).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
            .onClick(() => { this.showAttachMenu = false; void this.attachFileImages(); })
        }.width('100%').justifyContent(FlexAlign.Start)
      }
      if (this.photoCount > 0) {
        Row({ space: 8 }) {
          Text('已选 ' + this.photoCount + ' 张图片').fontSize(13).fontColor(this.palette.secondary).layoutWeight(1)
          Button('清除').height(32).fontSize(13).fontColor(this.palette.accent).backgroundColor(this.palette.sidebar)
            .onClick(() => { this.photos = []; this.photoCount = 0; })
        }.width('100%')
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.photos, (photo: RelayPhoto, index: number) => {
            Stack({ alignContent: Alignment.TopEnd }) {
              Image('data:' + photo.mediaType + ';base64,' + photo.data).width(72).height(72).borderRadius(8).objectFit(ImageFit.Cover)
                .onClick(() => { this.zoomUri = 'data:' + photo.mediaType + ';base64,' + photo.data; })
              Button('×').width(20).height(20).fontSize(13).backgroundColor('#66000000').fontColor('#ffffff')
                .onClick(() => { this.removePhoto(index); })
            }.margin(4)
          }, (photo: RelayPhoto, index: number) => photo.name + index)
        }.width('100%')
      }
      Row({ space: 8 }) {
        Button('＋', { type: ButtonType.Circle }).width(44).height(44).fontSize(24)
          .backgroundColor(this.palette.sidebar).fontColor(this.palette.ink).accessibilityText('添加图片')
          .enabled(!this.state.pendingForCurrent && !this.state.busy)
          .onClick(() => { this.showAttachMenu = !this.showAttachMenu; })
        TextArea({ text: this.state.draft, placeholder: '发消息给 ' + (this.state.selected?.name ?? '机器人') })
          .fontSize(16).fontColor(this.palette.ink).placeholderColor(this.palette.muted)
          .backgroundColor(this.palette.card).layoutWeight(1).maxLength(100000).maxLines(5)
          .constraintSize({ minHeight: 44, maxHeight: 130 }).padding({ left: 8, right: 4, top: 9, bottom: 9 })
          .enabled(!this.state.pendingForCurrent)
          .onChange((value: string) => { this.model.setDraft(value); })
          .onFocus(() => { this.latest(); })
          .accessibilityText('消息输入框')
        if (this.state.running) {
          // One compact row: the stop control takes the send button's slot while replying.
          Button('■', { type: ButtonType.Circle })
            .width(40).height(40).fontSize(20)
            .fontColor(this.palette.accentInk).backgroundColor(this.palette.danger)
            .enabled(this.state.connected && !this.state.busy && !this.state.pending)
            .accessibilityText('停止回复')
            .onClick(() => { this.model.stop(); })
        } else {
          Button('↑', { type: ButtonType.Circle })
            .width(40).height(40).fontSize(21).fontWeight(FontWeight.Medium)
            .fontColor(this.palette.accentInk).backgroundColor(this.palette.accent)
            .enabled(this.state.connected && !this.state.busy && !this.state.pending && (this.state.draft.trim().length > 0 || this.photoCount > 0))
            .accessibilityText('发送消息')
            .onClick(() => { this.submitComposer(); })
        }
      }.alignItems(VerticalAlign.Center).padding({ left: 6, right: 6, top: 6, bottom: 6 }).width('100%').borderRadius(22)
        .backgroundColor(this.palette.card).border({ width: 0.5, color: this.palette.line })
    }.padding({ left: 12, right: 12, top: 8, bottom: 8 }).width('100%').backgroundColor(this.palette.main)
  }
  @Builder private chat() {
    Column() {
      this.chatHeader()
      this.errorNotice()
      Stack({ alignContent: Alignment.Bottom }) {
        List({ space: 10, scroller: this.chatScroller }) {
          if (this.state.cursor) {
            ListItem() {
              Button(this.state.busy ? '加载中…' : '加载更早的消息').fontSize(13).fontColor(this.palette.secondary)
                .backgroundColor(this.palette.main).width('100%').constraintSize({ minHeight: 44 })
                .enabled(this.state.connected && !this.state.busy).onClick(() => { this.followTail = false; this.model.older(); })
            }
          }
          ForEach(this.state.items, (item: RelayChatItem, index: number) => {
            ListItem() { this.message(item, index) }.padding({ left: 16, right: 16 })
          }, (item: RelayChatItem, index: number) => this.rowRevision(item, index))
          if (this.state.items.length === 0) {
            ListItem() {
              Column({ space: 12 }) {
                if (this.state.selected) { this.botAvatar(this.state.selected, 56) }
                Text(this.state.busy ? '正在读取消息…' : '开始和 ' + (this.state.selected?.name ?? '机器人') + ' 对话')
                  .fontSize(16).fontColor(this.palette.secondary)
              }.width('100%').padding({ top: 64, bottom: 64 })
            }
          }
        }.width('100%').height('100%').scrollBar(BarState.Off)
          .onAppear(() => { if (this.followTail) this.scheduleScroll(); })
          .onScrollIndex((_start: number, end: number) => {
            this.followTail = end >= this.state.items.length - 1 + (this.state.cursor ? 1 : 0);
            if (this.followTail) this.newMessages = false;
          })
          .onAreaChange(() => { if (this.followTail) this.scheduleScroll(); })
        if (this.newMessages) {
          Button('回到最新 ↓').fontSize(13).height(36).fontColor(this.palette.accent)
            .backgroundColor(this.palette.card).margin({ bottom: 12 }).onClick(() => { this.latest(); })
        }
      }.layoutWeight(1).width('100%')
      this.composer()
    }.width('100%').height('100%').backgroundColor(this.palette.main)
  }
  @Builder private accountPage() {
    Column({ space: 16 }) {
      Row({ space: 12 }) {
        Button('‹', { type: ButtonType.Circle }).width(44).height(44).fontSize(32)
          .backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.showAccount = false; })
        Text('DS Bot').fontSize(20).fontWeight(FontWeight.Medium).fontColor(this.palette.ink)
      }.width('100%')
      if (this.accountSignedIn) {
        Text(this.accountName || '已登录').fontSize(20).fontColor(this.palette.ink)
        if (this.accountEmail !== '') { Text(this.accountEmail).fontSize(14).fontColor(this.palette.secondary) }
        if (this.accountProviders !== '') { Text(this.accountProviders).fontSize(13).fontColor(this.palette.muted) }
        Button('退出登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
          .onClick(() => { void this.finishSignOut(true); this.showAccount = false; })
      } else if (this.deviceStep === 'deeplink') {
        Text('已用默认浏览器打开登录页。完成后浏览器会跳转回鸿蒙 DS Bot，App 会自动检测并完成登录；若没有自动跳回，请切回本页等待。').fontSize(14).fontColor(this.palette.secondary)
        if (this.chromeTarget === undefined) {
          Text('未找到鸿蒙版Chrome，将用默认浏览器；可复制登录链接到Chrome打开。').fontSize(12).fontColor(this.palette.muted)
          Text(this.authStartUri).fontSize(12).fontColor(this.palette.secondary).copyOption(CopyOptions.InApp)
        }
        Button('重新打开登录页').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(!this.accountBusy).onClick(() => { this.reopenAuthStart(); })
        Button('改用设备码登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.card).fontColor(this.palette.ink)
          .enabled(!this.accountBusy).onClick(() => { void this.startDeviceAccount(this.deviceProvider); })
        Button('取消登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
          .onClick(() => { void this.auth?.cancelSignIn(); this.cancelDeviceLogin(); })
      } else if (this.deviceStep === 'waiting') {
        Text('在浏览器中确认以下代码').fontSize(15).fontColor(this.palette.secondary)
        Text(this.deviceUserCode).fontSize(30).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
          .copyOption(CopyOptions.InApp)
        Text('此版本无法确定 Chrome 的鸿蒙应用标识，不能指定 Chrome。长按复制下方登录链接，在 Chrome 中打开；或主动选择默认浏览器。').fontSize(12).fontColor(this.palette.muted)
        Text(this.deviceVerifyUri).fontSize(12).fontColor(this.palette.secondary).copyOption(CopyOptions.InApp)
        Text('登录完成后请手动返回鸿蒙 DS Bot，本页会自动更新；不会用深链跳到安卓版。').fontSize(12).fontColor(this.palette.muted)
        Button('用默认浏览器打开').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .onClick(() => { this.reopenDevicePage(); })
        Button('取消登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
          .onClick(() => { this.cancelDeviceLogin(); })
      } else if (this.deviceStep === 'expired') {
        Text(this.deviceMessage || '设备码已过期').fontSize(15).fontColor(this.palette.danger)
        Button('重新获取设备码').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(!this.accountBusy).onClick(() => { void this.startDeviceAccount(this.deviceProvider); })
        Button('取消登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
          .onClick(() => { this.cancelDeviceLogin(); })
      } else if (this.deviceStep === 'denied' || this.deviceStep === 'error') {
        Text(this.deviceMessage || '登录未完成').fontSize(15).fontColor(this.palette.danger)
        Button('重新获取设备码').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(!this.accountBusy).onClick(() => { void this.startDeviceAccount(this.deviceProvider); })
        Button('取消登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
          .onClick(() => { this.cancelDeviceLogin(); })
      } else {
        if (this.accountBusy) { LoadingProgress().width(24).height(24).color(this.palette.accent) }
        Button('使用 Google 登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(!this.accountBusy).onClick(() => { void this.beginAccount('google'); })
        Button('使用 GitHub 登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.card).fontColor(this.palette.ink)
          .enabled(!this.accountBusy).onClick(() => { void this.beginAccount('github'); })
        Button('使用知乎登录').width('100%').constraintSize({ minHeight: 48 }).backgroundColor(this.palette.card).fontColor(this.palette.ink)
          .enabled(!this.accountBusy).onClick(() => { void this.beginAccount('zhihu'); })
        if (this.chromeTarget === undefined) {
          Text('未找到鸿蒙版Chrome，将用默认浏览器；登录页打开后可复制链接到Chrome。').fontSize(12).fontColor(this.palette.muted)
        }
        Button('改用设备码登录（备用）').width('100%').constraintSize({ minHeight: 44 }).backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
          .enabled(!this.accountBusy).onClick(() => { void this.startDeviceAccount('google'); })
      }
      if (this.accountError !== '') { Text(this.accountError).fontSize(13).fontColor(this.palette.danger) }
      Text('登录在系统浏览器完成，手机不接收粘贴的令牌或密码。').fontSize(12).fontColor(this.palette.muted)
    }.width('100%').height('100%').padding({ left: 20, right: 20, top: 12, bottom: 24 }).backgroundColor(this.palette.main)
  }
  @Builder private pairing() {
    Scroll() {
      Column({ space: 20 }) {
        this.avatar('DS', 72)
        Text('连接你的电脑').fontSize(28).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
        Text('在电脑 DS Bot 的「设置 → 连接 → 手机」\n显示二维码，再用手机扫描。')
          .fontSize(16).textAlign(TextAlign.Center).fontColor(this.palette.secondary)
        this.errorNotice()
        if (!this.state.ready && !this.localError && !this.state.error) { LoadingProgress().width(24).height(24).color(this.palette.accent) }
        Button(this.scanning ? '正在扫码…' : '扫描电脑端二维码').width('100%').constraintSize({ minHeight: 50 })
          .fontSize(17).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(this.state.ready && !this.state.busy && !this.scanning && !this.state.pending).onClick(() => { this.scan(); })
        Button(this.showPaste ? '收起手动输入' : '粘贴配对链接').fontSize(15).backgroundColor(this.palette.main)
          .fontColor(this.palette.secondary).onClick(() => { this.showPaste = !this.showPaste; })
        if (this.showPaste) {
          TextArea({ text: this.pairingInput, placeholder: 'dsbot://pair?…' }).fontSize(15)
            .constraintSize({ minHeight: 90 }).backgroundColor(this.palette.sidebar)
            .onChange((value: string) => { this.pairingInput = value; })
          Button('配对并连接').width('100%').constraintSize({ minHeight: 46 }).fontSize(16)
            .backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
            .enabled(this.state.ready && !this.state.busy && !this.scanning && !this.state.pending).onClick(() => { this.pair(); })
        }
        Text('配对链接是临时凭据，请勿公开分享。\n电脑保持运行，手机即可使用已有团队。')
          .fontSize(12).textAlign(TextAlign.Center).fontColor(this.palette.muted)
      }.width('100%').padding({ left: 28, right: 28, top: 56, bottom: 40 })
    }.width('100%').height('100%').backgroundColor(this.palette.main)
  }
  @Builder private connectionInfo() {
    Column({ space: 20 }) {
      Row({ space: 12 }) {
        Button('‹', { type: ButtonType.Circle }).width(44).height(44).fontSize(32)
          .backgroundColor(this.palette.card).fontColor(this.palette.ink).accessibilityText('返回')
          .onClick(() => { this.showConnectionInfo = false; })
        Text('连接信息').fontSize(20).fontWeight(FontWeight.Medium).fontColor(this.palette.ink)
      }.width('100%')
      this.avatar(this.state.hostName || '电脑', 64)
      Text(this.state.hostName || '尚未配对').fontSize(21).fontWeight(FontWeight.Medium).fontColor(this.palette.ink)
      this.statusDot()
      if (this.state.lastDisconnectCode) { Text('最近连接提示：' + this.state.lastDisconnectCode).fontSize(12).fontColor(this.palette.secondary) }
      if (this.state.connectionStage !== '') { Text('连接阶段：' + this.state.connectionStage).fontSize(12).fontColor(this.palette.secondary) }
      Text('扫描会替换当前保存的电脑配对，但不会清除未确认消息。')
        .fontSize(13).textAlign(TextAlign.Center).fontColor(this.palette.secondary)
      if (this.state.pending) {
        Text('仍有未确认消息，暂不能重新扫码；请先重新连接原电脑处理。')
          .fontSize(13).textAlign(TextAlign.Center).fontColor(this.palette.danger)
      }
      Text('手机负责连接与显示，机器人在电脑上执行工作。\n使用时请保持电脑开机并运行 DS Bot。')
        .fontSize(15).textAlign(TextAlign.Center).fontColor(this.palette.secondary)
      this.errorNotice()
      if (this.state.connectionCode === 'ACCOUNT_AUTH_REQUIRED' || this.state.connectionCode === 'ACCOUNT_AUTH_INVALID' || this.state.error === '用 DS Bot 账号登录此中继') {
        Button('用 DS Bot 账号登录此中继').width('100%').constraintSize({ minHeight: 48 })
          .backgroundColor(this.palette.accent).fontColor(this.palette.accentInk).onClick(() => { this.openAccount(); })
      }
      Button(this.state.reconnecting || this.state.busy ? '连接中…' : '重新连接').width('100%').constraintSize({ minHeight: 48 })
        .backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
        .enabled(this.state.ready && !this.state.busy && !this.scanning && this.state.hostName.length > 0)
        .onClick(() => { this.model.reconnect(); })
      Button('重新扫描电脑二维码').width('100%').constraintSize({ minHeight: 48 })
        .backgroundColor(this.palette.sidebar).fontColor(this.palette.ink)
        .enabled(this.state.ready && !this.state.busy && !this.scanning && !this.state.pending)
        .onClick(() => { this.scan(); })
      Blank()
      Text(appVersionLabel()).fontSize(12).fontColor(this.palette.muted)
    }.width('100%').height('100%').padding({ left: 20, right: 20, top: 12, bottom: 24 }).backgroundColor(this.palette.main)
  }
  @Builder private needsPage() {
    Column() {
      Row({ space: 10 }) {
        Button('‹', { type: ButtonType.Circle }).width(44).height(44).fontSize(30).backgroundColor(this.palette.card).fontColor(this.palette.ink)
          .onClick(() => { this.showNeeds = false; })
        Text(this.label('需要你', 'Needs you')).fontSize(20).fontWeight(FontWeight.Medium).fontColor(this.palette.ink).layoutWeight(1)
      }.width('100%').padding({ left: 12, right: 16, top: 10, bottom: 10 })
      if (this.state.needs.length === 0) {
        Column({ space: 8 }) {
          Text(this.label('没有待处理的事项', 'Nothing needs you right now')).fontSize(16).fontColor(this.palette.secondary)
          Text(this.label('工具审批和问题会显示在这里。', 'Tool approvals and questions appear here.')).fontSize(13).fontColor(this.palette.muted)
        }.width('100%').padding({ top: 48, left: 24, right: 24 }).alignItems(HorizontalAlign.Center)
      }
      List() {
        ForEach(this.state.needs, (item: RelayNeed) => {
          ListItem() {
            Column({ space: 8 }) {
              Column({ space: 3 }) {
                Text(item.summary).fontSize(15).fontColor(this.palette.ink).maxLines(3)
                Text(this.needKindLabel(item)).fontSize(11).fontColor(this.palette.muted)
              }.alignItems(HorizontalAlign.Start).width('100%')
                .onClick(() => { this.openNeed(item); })
              if (item.key.startsWith('a-')) {
                Row({ space: 8 }) {
                  Button(this.txText('允许一次', 'Allow once')).height(36).fontSize(13)
                    .backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
                    .enabled(this.approvalBusy === '')
                    .onClick(() => { this.resolveApproval(item, 'allow'); })
                  Button(this.txText('拒绝', 'Reject')).height(36).fontSize(13)
                    .backgroundColor(this.palette.card).fontColor(this.palette.danger)
                    .enabled(this.approvalBusy === '')
                    .onClick(() => { this.resolveApproval(item, 'reject'); })
                }.width('100%')
              }
            }.padding({ left: 20, right: 20, top: 14, bottom: 14 })
          }
        }, (item: RelayNeed) => item.key)
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').backgroundColor(this.palette.main)
  }
  build() {
    Stack() {
      if (this.showNeeds) {
        this.needsPage()
      } else if (this.showAccount) {
        this.accountPage()
      } else if (this.showSettings) {
        SettingsPanel({ connection: this.connection, palette: this.palette, initialPage: this.settingsInitialPage, initialBotId: this.settingsBotId, roomTitle: this.roomTitle, roomId: this.roomId, roomMembers: this.roomMembers, phoneTheme: this.phoneTheme, phoneLang: this.phoneLang, phoneNotify: this.phoneNotify, onPhoneChange: (theme: string, lang: string, notify: boolean) => { this.savePhone(theme, lang, notify); }, onManageComputer: () => { this.openComputerConnection(); }, onOpenAccount: () => { this.openAccount(); }, accountLabel: this.accountLabel, onClose: () => { this.showSettings = false; void this.model.refresh(true); }, onCreated: () => { this.showSettings = false; void this.model.refresh(true); } })
      } else if (this.showConnectionInfo) {
        this.connectionInfo()
      } else if (this.state.screen === 'chat' && this.state.selected) {
        this.chat()
      } else if (this.state.hostName || this.state.connected) {
        this.home()
      } else {
        this.pairing()
      }
      if (this.zoomUri !== '') {
        Column() {
          Image(this.zoomUri).width('92%').objectFit(ImageFit.Contain).borderRadius(12)
          Row({ space: 10 }) {
            Button(this.label('保存图片', 'Save image')).height(40).fontSize(15).margin({ top: 16 })
              .backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
              .onClick(() => { void this.saveZoom(); })
            Button(this.label('关闭', 'Close')).height(40).fontSize(15).margin({ top: 16 })
              .backgroundColor(this.palette.card).fontColor(this.palette.ink)
              .onClick(() => { this.zoomUri = ''; })
          }
        }.width('100%').height('100%').justifyContent(FlexAlign.Center)
          .backgroundColor('#cc000000')
      }
    }.width('100%').height('100%').backgroundColor(this.palette.main)
  }
}
