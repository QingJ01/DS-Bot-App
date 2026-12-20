import { RelayConnection } from '../relay/RelayConnection';
import { appVersionLabel } from '../relay/AppInfo';
import { RelaySettingsApi } from '../relay/RelaySettingsApi';
import { SettingsModel, SettingsState, initialSettings, BotConfig, GroupRow, MemoryRow, ScheduleRow, PermissionOption, SecretRow, ConnectorRow, CapabilityRow, ModelOption, UsageBucketRow, UsageRankRow, UsageOwner, ScheduleWhen, isCapabilityAttached, cloneBot, botPatch, validateBotDraft } from '../relay/SettingsModel';
import { compact, rangeLabels } from '../features/usage-model';
import { PhonePalette, phonePalette, initials } from '../relay/Presentation';
import { CharacterAvatar } from './CharacterAvatar';

const EFFORTS: string[] = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
const BOT_SHAPES: string[] = ['whale','star','moon','wave','squircle','zed','hex','gumdrop','peanut','saucer','bunny','kitty','beacon'];
const BOT_COLORS: string[] = ['black','brown','red','orange','yellow','green','cyan','blue','violet','magenta','gray'];
const USAGE_RANGES: string[] = ['24h','7d','30d','12w','12m','custom'];

@Component
export struct SettingsPanel {
  connection: RelayConnection | undefined = undefined;
  palette: PhonePalette = phonePalette(false);
  initialPage: string = 'hub';
  initialBotId: string = '';
  roomTitle: string = '';
  roomId: string = '';
  roomMembers: string[] = [];
  @Prop phoneTheme: string = 'system';
  @Prop phoneLang: string = 'zh';
  @Prop phoneNotify: boolean = true;
  onPhoneChange: (theme: string, lang: string, notify: boolean) => void = () => {};
  onManageComputer: () => void = () => {};
  onOpenAccount: () => void = () => {};
  accountLabel: string = '';
  onClose: () => void = () => {};
  onCreated: () => void = () => {};
  @State private createError: string = '';
  @State private page: string = 'hub';
  @State private s: SettingsState = initialSettings();
  @State private selectedBotId: string = '';
  @State private dName: string = '';
  @State private dRole: string = '';
  @State private dInstructions: string = '';
  @State private dModel: string = '';
  @State private dEffort: string = '';
  @State private dPermission: string = '';
  @State private dMain: boolean = false;
  @State private dPrivate: boolean = false;
  @State private memQuestion: string = '';
  @State private schTitle: string = '';
  @State private schPrompt: string = '';
  @State private schTime: string = '09:00';
  @State private secName: string = '';
  @State private secValue: string = '';
  @State private confirmDeleteBot: boolean = false;
  @State private disconnectConnectorId: string = '';
  @State private confirmDeleteRoom: boolean = false;
  @State private newBotName: string = '';
  @State private newBotRole: string = '';
  @State private newBotInstructions: string = '';
  @State private newBotColor: string = 'blue';
  @State private newBotShape: string = 'whale';
  @State private newBotModel: string = '';
  @State private newGroupName: string = '';
  @State private newGroupMembers: string[] = [];
  @State private newGroupAdmin: string = '';
  @State private newGroupQuery: string = '';
  @State private newGroupStep: 'members'|'details' = 'members';
  @State private formId: string = '';
  @State private formMode: string = '';
  @State private formValue: string = '';
  @State private clientId: string = '';
  @State private clientSecret: string = '';
  @State private usageCustomOpen: boolean = false;
  @State private usageFrom: string = '';
  @State private usageTo: string = '';
  @State private usageError: string = '';
  @State private confirmDiagnosticsClear: boolean = false;
  private model: SettingsModel = new SettingsModel(() => { this.s = this.model.snapshot(); this.syncDraft(); });
  private configured: boolean = false;

  aboutToAppear(): void {
    if (this.initialPage === 'newbot' || this.initialPage === 'newgroup') this.page = this.initialPage;
    if (this.initialPage === 'bot') this.page = 'bot';
    if (this.initialBotId !== '') this.pendingBotId = this.initialBotId;
    this.connectModel();
  }
  private pendingBotId: string = '';
  private connectorLabel(c: ConnectorRow): string {
    if (c.state === 'ready') return c.account ? this.tx('已连接：', 'Connected: ') + c.account : this.tx('已连接', 'Connected');
    if (c.state === 'connecting') return this.tx('连接中', 'Connecting');
    if (c.state === 'error') return c.error ? c.error : this.tx('连接出错', 'Connection failed');
    if (c.state === 'needs-sign-in') return this.tx('需要登录', 'Sign in needed');
    if (c.state === 'needs-client') return this.tx('需要配置客户端', 'Client setup needed');
    return this.tx('未连接', 'Not connected');
  }
  aboutToUpdate(): void { this.connectModel(); }
  private connectModel(): void {
    if (this.connection && !this.configured) { this.configured = true; this.model.configure(new RelaySettingsApi(this.connection)); this.model.load(); }
  }
  private currentBot(): BotConfig | undefined { return this.s.bots.find(bot => bot.id === this.selectedBotId); }
  private pickBot(id: string): void {
    const bot = this.s.bots.find(item => item.id === id);
    if (!bot) return;
    this.selectedBotId = id; this.dName = bot.name; this.dRole = bot.role ?? ''; this.dInstructions = bot.instructions ?? '';
    this.dModel = bot.model ?? ''; this.dEffort = bot.effort ?? ''; this.dPermission = bot.permission ?? '';
    this.dMain = bot.main; this.dPrivate = bot.private === true; this.confirmDeleteBot = false;
  }
  private syncDraft(): void {
    if (this.pendingBotId !== '' && this.s.bots.some(b => b.id === this.pendingBotId)) { this.pickBot(this.pendingBotId); this.pendingBotId = ''; return; }
    if (this.selectedBotId && !this.s.bots.some(b => b.id === this.selectedBotId)) this.selectedBotId = '';
    if (this.selectedBotId === '' && this.s.bots.length > 0) this.pickBot(this.s.bots[0].id);
  }
  private draftBot(): BotConfig {
    const base = this.s.bots.find(b => b.id === this.selectedBotId);
    return { id: this.selectedBotId, name: this.dName, role: this.dRole, instructions: this.dInstructions, model: this.dModel,
      effort: this.dEffort, permission: this.dPermission, workDir: base ? base.workDir : undefined, main: this.dMain,
      private: this.dPrivate, capabilities: base ? base.capabilities.slice() : [] };
  }
  private openBot(id: string): void { this.pickBot(id); this.page = 'bot'; }
  private openGroup(group: GroupRow): void {
    this.roomTitle = group.name; this.roomId = group.id; this.roomMembers = group.memberNames; this.confirmDeleteRoom = false; this.page = 'room';
  }
  private async createBotNow(): Promise<void> {
    this.createError = '';
    const id = await this.model.createBot(this.newBotName, this.newBotModel, this.newBotColor, this.newBotShape, this.newBotRole, this.newBotInstructions);
    if (id !== undefined) {
      this.newBotName = ''; this.newBotRole = ''; this.newBotInstructions = '';
      this.onCreated();
    } else if (this.s.error !== '') {
      this.createError = this.s.error;
    } else {
      this.createError = this.tx('创建 Bot 失败，请稍后重试。', 'Could not create the Bot. Try again.');
    }
  }
  private async removeBotNow(): Promise<void> {
    this.createError = '';
    await this.model.remove(this.selectedBotId);
    this.confirmDeleteBot = false;
    if (this.s.error === '') this.onCreated();
    else this.createError = this.s.error;
  }
  private async removeRoomNow(): Promise<void> {
    this.createError = '';
    await this.model.deleteRoom(this.roomId);
    this.confirmDeleteRoom = false;
    if (this.s.error === '') this.onCreated();
    else this.createError = this.s.error;
  }
  private async createRoomNow(): Promise<void> {
    this.createError = '';
    if (this.newGroupMembers.length < 2) {
      this.createError = this.tx('群聊至少需要两个 Bot 成员', 'Pick at least two Bots.');
      return;
    }
    if (!this.newGroupAdmin || !this.newGroupMembers.includes(this.newGroupAdmin)) {
      this.createError = this.tx('请选择一位管理员和至少一个其他 Bot。', 'Choose an admin and at least one other Bot.');
      return;
    }
    const id = await this.model.createRoom(this.newGroupName, this.newGroupMembers, this.newGroupAdmin);
    if (id !== undefined) {
      this.newGroupName = '';
      this.newGroupMembers = [];
      this.newGroupAdmin = '';
      this.newGroupStep = 'members';
      this.onCreated();
    } else if (this.s.error !== '') {
      this.createError = this.s.error;
    } else {
      this.createError = this.tx('创建群聊失败，请稍后重试。', 'Could not create the group. Try again.');
    }
  }
  private toggleGroupMember(id: string): void {
    if (this.newGroupMembers.includes(id)) {
      this.newGroupMembers = this.newGroupMembers.filter(x => x !== id);
      if (this.newGroupAdmin === id) this.newGroupAdmin = '';
    } else {
      // The admin is never chosen for the person; they pick one on the details step.
      this.newGroupMembers = this.newGroupMembers.concat(id);
    }
  }
  private groupLead(): string {
    if (this.newGroupAdmin !== '' && this.newGroupMembers.includes(this.newGroupAdmin)) return this.newGroupAdmin;
    return this.newGroupMembers.length > 0 ? this.newGroupMembers[0] : '';
  }
  private confirmDisconnect(connector: ConnectorRow): void { this.disconnectConnectorId = connector.id; }
  private async doDisconnectConnector(): Promise<void> {
    if (!this.disconnectConnectorId) return;
    await this.model.connector(this.disconnectConnectorId, 'disconnect');
    this.disconnectConnectorId = '';
  }
  private tx(zh: string, en: string): string { return this.phoneLang === 'en' ? en : zh; }
  private usageRangeLabel(id: string): string {
    if (id === '24h') return this.tx('24 小时', '24 hours');
    if (id === '7d') return this.tx('近 7 天', '7 days');
    if (id === '30d') return this.tx('近 30 天', '30 days');
    if (id === '12w') return this.tx('12 周', '12 weeks');
    if (id === '12m') return this.tx('12 个月', '12 months');
    if (id === 'custom') return this.tx('自定义', 'Custom');
    return this.tx(rangeLabels[id] ?? id, rangeLabels[id] ?? id);
  }
  private usageChangeText(): string {
    const u = this.s.usage;
    if (u.previous <= 0) return '';
    const change = Math.round(((u.total.total - u.previous) * 100) / u.previous);
    return (change >= 0 ? '↑ ' : '↓ ') + Math.abs(change) + '% ' + this.tx('较上一周期', 'vs previous period');
  }
  private usageShare(part: number, total: number): string {
    return total > 0 ? Math.round((part * 100) / total) + '%' : '0%';
  }
  private usageModelName(key: string): string {
    for (const model of this.s.usage.models) if (model.key === key) return model.name;
    return '';
  }
  private chooseUsageRange(id: string): void {
    this.usageError = '';
    if (id === 'custom') {
      this.usageCustomOpen = true;
      if (this.usageFrom === '') this.usageFrom = this.s.usage.from.slice(0, 10);
      if (this.usageTo === '') this.usageTo = this.s.usage.to.slice(0, 10);
      return;
    }
    this.usageCustomOpen = false;
    this.model.chooseUsageRange(id);
  }
  private applyUsageCustom(): void {
    this.usageError = this.model.applyUsageCustom(this.usageFrom, this.usageTo);
    if (this.usageError === '') this.usageCustomOpen = false;
  }
  private title(): string {
    if (this.page === 'hub') return this.tx('设置', 'Settings');
    if (this.page === 'bots') return this.tx('机器人', 'Bots');
    if (this.page === 'groups') return this.tx('群聊', 'Group chats');
    if (this.page === 'newbot') return this.tx('新建 Bot', 'New Bot');
    if (this.page === 'newgroup') return this.tx('新建群聊', 'New group');
    if (this.page === 'bot') return this.dName !== '' ? this.dName : this.tx('机器人', 'Bot');
    if (this.page === 'room') return this.roomTitle !== '' ? this.roomTitle : this.tx('群聊', 'Group');
    if (this.page === 'computer') return this.tx('电脑', 'Computer');
    if (this.page === 'appearance') return this.tx('外观', 'Appearance');
    if (this.page === 'language') return this.tx('语言', 'Language');
    if (this.page === 'notifications') return this.tx('通知', 'Notifications');
    if (this.page === 'location') return this.tx('位置', 'Location');

    if (this.page === 'updates') return this.tx('更新与诊断', 'Updates & diagnostics');
    if (this.page === 'models') return this.tx('模型', 'Models');
    if (this.page === 'memory') return this.tx('记忆', 'Memory');
    if (this.page === 'schedules') return this.tx('定时任务', 'Schedules');
    if (this.page === 'usage') return this.tx('用量', 'Usage');
    if (this.page === 'feedback') return this.tx('反馈与诊断', 'Feedback');
    if (this.page === 'secrets') return this.tx('密钥', 'Secrets');
    if (this.page === 'connectors') return this.tx('连接器', 'Connectors');
    if (this.page === 'capabilities') return this.tx('能力', 'Capabilities');
    if (this.page === 'about') return this.tx('关于', 'About');
    return this.tx('设置', 'Settings');
  }
  private back(): void {
    if (this.page === 'hub') { this.onClose(); return; }
    if (this.page === 'bot') { this.page = 'bots'; return; }
    this.page = 'hub';
  }
  private openPage(page: string): void {
    this.page = page;
    if (page === 'memory' && this.selectedBotId !== '') this.model.loadMemory(this.selectedBotId);
    else if (page === 'schedules') this.model.loadSchedules();
    else if (page === 'usage') this.model.loadUsage();
    else if (page === 'feedback') this.model.loadDiagnostics();
  }
  @Builder private bar() {
    Row({ space: 10 }) {
      Button('‹', { type: ButtonType.Circle }).width(44).height(44).fontSize(30).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.back(); })
      Text(this.title()).fontSize(20).fontWeight(FontWeight.Medium).fontColor(this.palette.ink).layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      if (this.s.loading) { LoadingProgress().width(18).height(18).color(this.palette.accent) }
    }.width('100%').padding({ left: 12, right: 16, top: 10, bottom: 10 })
  }
  @Builder private notice() {
    if (this.s.error) { Text(this.s.error).fontSize(13).fontColor(this.palette.danger).width('100%').padding({ left: 20, right: 20, top: 6, bottom: 6 }) }
    else if (this.s.notice) { Text(this.s.notice).fontSize(13).fontColor(this.palette.secondary).width('100%').padding({ left: 20, right: 20, top: 6, bottom: 6 }) }
  }
  @Builder private sectionLabel(label: string) {
    Text(label).fontSize(12).fontColor(this.palette.muted).padding({ left: 20, right: 20, top: 16, bottom: 4 })
  }
  @Builder private row(label: string, value: string, onTap: () => void) {
    Row({ space: 10 }) {
      Text(label).fontSize(16).fontColor(this.palette.ink).layoutWeight(1)
      if (value !== '') { Text(value).fontSize(13).fontColor(this.palette.secondary).maxLines(1) }
      Text('›').fontSize(18).fontColor(this.palette.muted)
    }.width('100%').constraintSize({ minHeight: 48 }).padding({ left: 20, right: 20 }).backgroundColor(this.palette.card)
      .accessibilityText(label).onClick(() => { onTap(); })
  }
  @Builder private field(label: string, value: string, placeholder: string, onChange: (v: string) => void) {
    Text(label).fontSize(13).fontColor(this.palette.secondary)
    TextInput({ text: value, placeholder: placeholder }).height(44).fontSize(15).backgroundColor(this.palette.card)
      .fontColor(this.palette.ink).placeholderColor(this.palette.muted).onChange(onChange)
  }
  @Builder private chipRow(options: string[], current: string, labels: string[], onPick: (v: string) => void) {
    Scroll() { Row({ space: 8 }) {
      ForEach(options, (option: string, index: number) => {
        Button(labels[index] ?? option).height(34).fontSize(13)
          .fontColor(option === current ? this.palette.accent : this.palette.secondary)
          .backgroundColor(option === current ? this.palette.hover : this.palette.card).onClick(() => { onPick(option); })
      }, (option: string) => option)
    } }.scrollable(ScrollDirection.Horizontal).width('100%')
  }
  @Builder private botChooser() {
    Text('选择 Bot').fontSize(13).fontColor(this.palette.secondary)
    Scroll() { Row({ space: 8 }) {
      ForEach(this.s.bots, (bot: BotConfig) => {
        Button((bot.id === this.selectedBotId ? '● ' : '') + bot.name).height(34).fontSize(13)
          .fontColor(bot.id === this.selectedBotId ? this.palette.accent : this.palette.secondary)
          .backgroundColor(bot.id === this.selectedBotId ? this.palette.hover : this.palette.card).onClick(() => { this.pickBot(bot.id); })
      }, (bot: BotConfig) => bot.id)
    } }.scrollable(ScrollDirection.Horizontal).width('100%')
  }
  @Builder private computerPage() {
    Column({ space: 14 }) {
      Text(this.tx('管理已保存的电脑、重新连接、扫描新二维码并查看连接阶段。现有配对和待确认消息都会保留。', 'Manage the saved computer, reconnect, scan a new QR code, and view connection stages. Existing pairing and pending messages stay.'))
        .fontSize(13).fontColor(this.palette.secondary)
      Button(this.tx('打开电脑连接', 'Open computer connection')).width('100%').constraintSize({ minHeight: 48 })
        .backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
        .onClick(() => { this.onManageComputer(); })
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 12, bottom: 24 })
  }
  @Builder private hub() {
    Column({ space: 0 }) {
      this.sectionLabel(this.tx('手机', 'Phone'))
      this.row(this.tx('电脑', 'Computer'), '', () => { this.page = 'computer'; })
      this.row(this.tx('DS Bot 账号', 'DS Bot account'), this.accountLabel, () => { this.onOpenAccount(); })
      this.row(this.tx('外观', 'Appearance'), this.phoneTheme === 'light' ? this.tx('浅色', 'Light') : (this.phoneTheme === 'dark' ? this.tx('深色', 'Dark') : this.tx('跟随系统', 'System')), () => { this.page = 'appearance'; })
      this.row(this.tx('语言', 'Language'), this.languageLabel(), () => { this.page = 'language'; })
      this.row(this.tx('通知', 'Notifications'), this.phoneNotify ? this.tx('开', 'On') : this.tx('关', 'Off'), () => { this.page = 'notifications'; })
      this.row(this.tx('应用更新', 'App update'), '', () => { this.page = 'updates'; })
      Text(this.tx('回车发送消息', 'Enter sends message')).fontSize(14).fontColor(this.palette.secondary).padding({ left: 20, right: 20, top: 8, bottom: 6 })
      Column({ space: 8 }) {
        Button(this.tx('跟随电脑', 'Follow computer')).width('100%').height(40).fontSize(14)
          .backgroundColor(this.s.enterMode === 'follow' ? this.palette.accent : this.palette.card)
          .fontColor(this.s.enterMode === 'follow' ? this.palette.accentInk : this.palette.ink).onClick(() => { this.model.setEnterToSend('follow'); })
        Button(this.tx('总是发送', 'Always send')).width('100%').height(40).fontSize(14)
          .backgroundColor(this.s.enterMode === 'send' ? this.palette.accent : this.palette.card)
          .fontColor(this.s.enterMode === 'send' ? this.palette.accentInk : this.palette.ink).onClick(() => { this.model.setEnterToSend('send'); })
        Button(this.tx('总是换行', 'Always newline')).width('100%').height(40).fontSize(14)
          .backgroundColor(this.s.enterMode === 'newline' ? this.palette.accent : this.palette.card)
          .fontColor(this.s.enterMode === 'newline' ? this.palette.accentInk : this.palette.ink).onClick(() => { this.model.setEnterToSend('newline'); })
      }.width('100%').padding({ left: 20, right: 20 })
      this.sectionLabel(this.tx('团队', 'Team'))
      this.row(this.tx('机器人', 'Bots'), this.s.bots.length > 0 ? (this.s.bots.length + '') : '', () => { this.openPage('bots'); })
      this.row(this.tx('群聊', 'Group chats'), this.s.groups.length > 0 ? (this.s.groups.length + '') : '', () => { this.openPage('groups'); })
      this.row(this.tx('模型', 'Models'), this.s.models.length > 0 ? (this.s.models.length + '') : '', () => { this.openPage('models'); })
      this.row(this.tx('连接器', 'Connectors'), this.s.connectors.length > 0 ? (this.s.connectors.length + '') : '', () => { this.openPage('connectors'); })
      this.row(this.tx('能力', 'Capabilities'), this.s.capabilities.length > 0 ? (this.s.capabilities.length + '') : '', () => { this.openPage('capabilities'); })
      this.row(this.tx('定时任务', 'Scheduled tasks'), this.s.schedules.length > 0 ? (this.s.schedules.length + '') : '', () => { this.openPage('schedules'); })
      this.row(this.tx('用量', 'Usage'), '', () => { this.openPage('usage'); })
      this.row(this.tx('密钥', 'Secrets'), '', () => { this.openPage('secrets'); })
      this.row(this.tx('反馈与诊断', 'Feedback'), '', () => { this.openPage('feedback'); })
      this.row(this.tx('关于', 'About'), '', () => { this.openPage('about'); })
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  private languageLabel(): string {
    if (this.phoneLang === 'host') return this.tx('跟随主机', 'Follow host');
    if (this.phoneLang === 'system') return this.tx('跟随系统', 'Follow system');
    if (this.phoneLang === 'en') return 'English';
    return '简体中文';
  }
  @Builder private appearancePage() {
    Column({ space: 10 }) {
      Button(this.tx('跟随系统', 'System')).width('100%').height(44).backgroundColor(this.phoneTheme === 'system' ? this.palette.accent : this.palette.card).fontColor(this.phoneTheme === 'system' ? this.palette.accentInk : this.palette.ink)
        .onClick(() => { this.onPhoneChange('system', this.phoneLang, this.phoneNotify); })
      Button(this.tx('浅色', 'Light')).width('100%').height(44).backgroundColor(this.phoneTheme === 'light' ? this.palette.accent : this.palette.card).fontColor(this.phoneTheme === 'light' ? this.palette.accentInk : this.palette.ink)
        .onClick(() => { this.onPhoneChange('light', this.phoneLang, this.phoneNotify); })
      Button(this.tx('深色', 'Dark')).width('100%').height(44).backgroundColor(this.phoneTheme === 'dark' ? this.palette.accent : this.palette.card).fontColor(this.phoneTheme === 'dark' ? this.palette.accentInk : this.palette.ink)
        .onClick(() => { this.onPhoneChange('dark', this.phoneLang, this.phoneNotify); })
    }.width('100%').padding({ left: 20, right: 20, top: 12, bottom: 24 })
  }
  @Builder private languagePage() {
    Column({ space: 10 }) {
      Button(this.tx('跟随主机', 'Follow host')).width('100%').height(44).backgroundColor(this.phoneLang === 'host' ? this.palette.accent : this.palette.card).fontColor(this.phoneLang === 'host' ? this.palette.accentInk : this.palette.ink)
        .onClick(() => { this.onPhoneChange(this.phoneTheme, 'host', this.phoneNotify); })
      Button(this.tx('跟随系统', 'Follow system')).width('100%').height(44).backgroundColor(this.phoneLang === 'system' ? this.palette.accent : this.palette.card).fontColor(this.phoneLang === 'system' ? this.palette.accentInk : this.palette.ink)
        .onClick(() => { this.onPhoneChange(this.phoneTheme, 'system', this.phoneNotify); })
      Button('English').width('100%').height(44).backgroundColor(this.phoneLang === 'en' ? this.palette.accent : this.palette.card).fontColor(this.phoneLang === 'en' ? this.palette.accentInk : this.palette.ink)
        .onClick(() => { this.onPhoneChange(this.phoneTheme, 'en', this.phoneNotify); })
      Button('简体中文').width('100%').height(44).backgroundColor(this.phoneLang === 'zh' ? this.palette.accent : this.palette.card).fontColor(this.phoneLang === 'zh' ? this.palette.accentInk : this.palette.ink)
        .onClick(() => { this.onPhoneChange(this.phoneTheme, 'zh', this.phoneNotify); })
    }.width('100%').padding({ left: 20, right: 20, top: 12, bottom: 24 })
  }
  @Builder private notificationsPage() {
    Row({ space: 10 }) {
      Text(this.tx('接收通知', 'Receive notifications')).fontSize(16).fontColor(this.palette.ink).layoutWeight(1)
      Toggle({ type: ToggleType.Switch, isOn: this.phoneNotify }).onChange((on: boolean) => { this.onPhoneChange(this.phoneTheme, this.phoneLang, on); })
    }.width('100%').padding({ left: 20, right: 20, top: 16, bottom: 24 })
  }
  @Builder private roomPage() {
    Column({ space: 10 }) {
      Text(this.roomTitle).fontSize(20).fontWeight(FontWeight.Medium).fontColor(this.palette.ink)
      Text('成员').fontSize(13).fontColor(this.palette.secondary)
      ForEach(this.roomMembers, (name: string, index: number) => {
        Text(name).fontSize(16).fontColor(this.palette.ink).width('100%').padding({ top: 8, bottom: 8 })
      }, (name: string, index: number) => index + ':' + name)
      if (this.roomMembers.length === 0) { Text('没有读取到成员').fontSize(14).fontColor(this.palette.muted) }
      Button(this.confirmDeleteRoom ? this.tx('确认删除群聊', 'Confirm delete group') : this.tx('删除群聊', 'Delete group'))
        .width('100%').height(44).backgroundColor(this.palette.card).fontColor(this.palette.danger)
        .enabled(this.roomId !== '').onClick(() => {
          if (this.confirmDeleteRoom) { void this.removeRoomNow(); }
          else this.confirmDeleteRoom = true;
        })
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 12, bottom: 24 })
  }
  @Builder private groupsPage() {
    Column({ space: 0 }) {
      Button(this.tx('新建群聊', 'New group chat')).width('100%').height(44).fontSize(15).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
        .onClick(() => { this.newGroupName = ''; this.newGroupMembers = []; this.newGroupAdmin = ''; this.newGroupQuery = ''; this.newGroupStep = 'members'; this.page = 'newgroup'; })
      ForEach(this.s.groups, (group: GroupRow) => {
        Row({ space: 8 }) {
          Column({ space: 3 }) {
            Text(group.name).fontSize(16).fontColor(this.palette.ink).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(group.memberNames.join(' · ')).fontSize(12).fontColor(this.palette.muted).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Text('›').fontSize(18).fontColor(this.palette.muted)
        }.width('100%').constraintSize({ minHeight: 56 }).padding({ left: 20, right: 20, top: 8, bottom: 8 }).backgroundColor(this.palette.card)
          .onClick(() => { this.openGroup(group); })
      }, (group: GroupRow) => group.id)
      if (this.s.groups.length === 0 && !this.s.loading) {
        Text(this.tx('还没有群聊', 'No group chats yet')).fontSize(14).fontColor(this.palette.secondary).padding(24)
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder private feedbackPage() {
    Column({ space: 10 }) {
      Text(this.tx('预览诊断会读取电脑端生成的诊断摘要；不会自动发送到 GitHub。', 'Previewing reads a diagnostics summary generated on the computer. Nothing is sent to GitHub automatically.')).fontSize(13).fontColor(this.palette.secondary)
      Row({ space: 8 }) {
        Button(this.tx('预览诊断', 'Preview diagnostics')).height(40).fontSize(14).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(!this.s.loading).onClick(() => { this.model.loadDiagnostics(); })
        Button(this.confirmDiagnosticsClear ? this.tx('确认清除', 'Confirm clear') : this.tx('清除日志', 'Clear log')).height(40).fontSize(14).backgroundColor(this.palette.card).fontColor(this.palette.danger)
          .enabled(!this.s.loading).onClick(() => {
            if (this.confirmDiagnosticsClear) { this.confirmDiagnosticsClear = false; this.model.clearDiagnostics(); }
            else this.confirmDiagnosticsClear = true;
          })
      }.width('100%')
      if (this.s.diagnosticsTotal > 0) {
        Text(this.tx('共 {n} 条诊断记录', '{n} diagnostic entries').replace('{n}', String(this.s.diagnosticsTotal))).fontSize(12).fontColor(this.palette.muted)
      }
      if (this.s.diagnosticsMarkdown !== '') {
        Text(this.s.diagnosticsMarkdown).fontSize(12).fontColor(this.palette.ink).copyOption(CopyOptions.LocalDevice)
          .backgroundColor(this.palette.card).padding(10).borderRadius(8).width('100%')
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  @Builder private placeholderPage(title: string, body: string) {
    Column({ space: 10 }) {
      Text(title).fontSize(16).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
      Text(body).fontSize(14).fontColor(this.palette.secondary)
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 12, bottom: 24 })
  }
  @Builder private updatesPage() {
    Column({ space: 12 }) {
      Button('检查电脑端更新').height(44).width('100%').backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.model.checkUpdates(); })
      if (this.s.updateAvailable) { Text('电脑端有新版本 ' + this.s.updateVersion + '，请在电脑上更新。').fontSize(13).fontColor(this.palette.accent) }
      else if (this.s.notice !== '') { Text(this.s.notice).fontSize(13).fontColor(this.palette.secondary) }
      Text('诊断：日志和版本信息在电脑端查看；手机仅显示连接状态和最近错误码。').fontSize(13).fontColor(this.palette.muted)
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 12, bottom: 24 })
  }
  @Builder private botsList() {
    Column() {
      ForEach(this.s.bots, (bot: BotConfig) => {
        Row({ space: 10 }) {
          Text((bot.id === this.selectedBotId ? '● ' : '') + bot.name).fontSize(16).fontWeight(bot.main ? FontWeight.Medium : FontWeight.Normal)
            .fontColor(this.palette.ink).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
          if (bot.main) { Text('主 Bot').fontSize(11).fontColor(this.palette.accent) }
          if (bot.private) { Text('私有').fontSize(11).fontColor(this.palette.muted) }
          Text('编辑 ›').fontSize(13).fontColor(this.palette.secondary)
        }.width('100%').padding({ left: 20, right: 20, top: 13, bottom: 13 }).backgroundColor(this.palette.card)
          .onClick(() => { this.openBot(bot.id); })
      }, (bot: BotConfig) => bot.id)
      if (this.s.bots.length === 0 && !this.s.loading) { Text('没有可编辑的 Bot').fontSize(14).fontColor(this.palette.secondary).padding(24) }
    }.width('100%')
  }
  @Builder private botDetail() {
    Column({ space: 12 }) {
      this.field('名字', this.dName, 'Bot 名字', (v: string) => { this.dName = v; })
      this.field('标签', this.dRole, '例如：写作助手', (v: string) => { this.dRole = v; })
      Text('指令').fontSize(13).fontColor(this.palette.secondary)
      TextArea({ text: this.dInstructions, placeholder: '这个 Bot 的工作说明' }).constraintSize({ minHeight: 120 }).fontSize(15).backgroundColor(this.palette.card).onChange((v: string) => { this.dInstructions = v; })
      Text('模型').fontSize(13).fontColor(this.palette.secondary)
      this.chipRow(this.s.models.map((item: ModelOption) => item.ref), this.dModel, this.s.models.map((item: ModelOption) => item.name), (v: string) => { this.dModel = v; })
      Text('思考强度').fontSize(13).fontColor(this.palette.secondary)
      this.chipRow(EFFORTS, this.dEffort, ['默认', 'low', 'medium', 'high', 'xhigh', 'max'], (v: string) => { this.dEffort = v; })
      Text('权限预设').fontSize(13).fontColor(this.palette.secondary)
      Scroll() { Row({ space: 8 }) {
        ForEach(this.s.permissions, (option: PermissionOption) => {
          Button(option.name ?? option.value).height(34).fontSize(13)
            .fontColor(option.value === this.dPermission ? this.palette.accent : this.palette.secondary)
            .backgroundColor(option.value === this.dPermission ? this.palette.hover : this.palette.card).onClick(() => { this.dPermission = option.value; })
        }, (option: PermissionOption) => option.value)
      } }.scrollable(ScrollDirection.Horizontal).width('100%')
      Row({ space: 8 }) {
        Text('私有 Bot').fontSize(15).fontColor(this.palette.ink).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.dPrivate }).onChange((on: boolean) => { this.dPrivate = on; this.model.saveBot(this.draftBot()); })
      }.width('100%')
      if (!this.dPrivate) {
        Row({ space: 8 }) {
          Text('主 Bot').fontSize(15).fontColor(this.palette.ink).layoutWeight(1)
          Toggle({ type: ToggleType.Switch, isOn: this.dMain }).onChange((on: boolean) => { this.dMain = on; this.model.setMain(this.selectedBotId, on); })
        }.width('100%')
      }
      if (this.s.capabilities.length > 0) {
        Text('能力').fontSize(15).fontWeight(FontWeight.Bold).fontColor(this.palette.ink).margin({ top: 6 })
        ForEach(this.s.capabilities, (capability: CapabilityRow) => {
          Row({ space: 8 }) {
            Text(capability.name).fontSize(14).fontColor(this.palette.ink).layoutWeight(1)
            Button('附加到所选 Bot').height(32).fontSize(12).backgroundColor(this.palette.card).fontColor(this.palette.ink)
              .enabled(this.selectedBotId !== '').onClick(() => { this.model.toggleCapability(this.selectedBotId, capability.name, true); })
          }.width('100%')
        }, (capability: CapabilityRow) => capability.name)
      }
      Row({ space: 10 }) {
        Button('记忆').layoutWeight(1).height(40).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.openPage('memory'); })
        Button('定时任务').layoutWeight(1).height(40).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.openPage('schedules'); })
      }.width('100%')
      Button('保存修改').width('100%').height(46).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
        .enabled(!this.s.loading).onClick(() => { this.model.saveBot(this.draftBot()); })
      Row({ space: 10 }) {
        Button('复制').layoutWeight(1).height(42).backgroundColor(this.palette.card).fontColor(this.palette.ink).enabled(!this.s.loading && !this.dPrivate).onClick(() => { this.model.duplicate(this.selectedBotId); })
        Button(this.confirmDeleteBot ? '确认删除' : '删除').layoutWeight(1).height(42).backgroundColor(this.palette.card).fontColor(this.palette.danger)
          .enabled(!this.s.loading).onClick(() => { if (this.confirmDeleteBot) { void this.removeBotNow(); } else this.confirmDeleteBot = true; })
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 10, bottom: 24 })
  }
  @Builder private modelsPage() {
    Column({ space: 8 }) {
      Text('这些是电脑端可用的模型。修改 Bot 的模型请在机器人详情里选择。').fontSize(13).fontColor(this.palette.secondary)
      ForEach(this.s.models, (model: ModelOption) => {
        Column({ space: 3 }) {
          Text(model.name).fontSize(15).fontColor(this.palette.ink)
          Text((model.providerName ?? '') + (model.providerName ? ' · ' : '') + model.ref).fontSize(12).fontColor(this.palette.muted)
        }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 10, bottom: 10 })
      }, (model: ModelOption) => model.ref)
      if (this.s.models.length === 0 && !this.s.loading) { Text('未读取到模型列表').fontSize(14).fontColor(this.palette.secondary) }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  @Builder private memoryPage() {
    Column({ space: 12 }) {
      this.botChooser()
      Row({ space: 8 }) {
        Button('加载记忆').height(38).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink)
          .enabled(this.selectedBotId !== '').onClick(() => { this.model.loadMemory(this.selectedBotId); })
      }
      if (this.s.memorySummary !== '') { Text(this.s.memorySummary).fontSize(13).fontColor(this.palette.secondary).maxLines(6) }
      TextInput({ text: this.memQuestion, placeholder: '问或更新记忆，例如：记住我喜欢简洁' }).height(44).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.memQuestion = v; })
      Button('发送记忆请求').height(40).fontSize(14).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
        .enabled(this.selectedBotId !== '' && this.memQuestion.trim().length > 0).onClick(() => { this.model.askMemory(this.selectedBotId, this.memQuestion); this.memQuestion = ''; })
      ForEach(this.s.memory, (row: MemoryRow) => {
        Row({ space: 8 }) {
          Column({ space: 3 }) {
            Text(row.scope + (row.topic ? ' / ' + row.topic : '')).fontSize(11).fontColor(this.palette.muted)
            Text(row.text).fontSize(14).fontColor(this.palette.ink).maxLines(3)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Button('移除').height(32).fontSize(12).backgroundColor(this.palette.sidebar).fontColor(this.palette.danger).onClick(() => { this.model.forgetMemory(this.selectedBotId, row); })
        }.width('100%')
      }, (row: MemoryRow) => row.scope + ':' + (row.topic ?? '') + ':' + row.text)
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  @Builder private schedulesPage() {
    Column({ space: 12 }) {
      this.botChooser()
      Button('加载任务').height(38).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.model.loadSchedules(); })
      if (!this.s.schedulesAvailable && this.s.schedules.length === 0) { Text('电脑端未启用定时任务').fontSize(12).fontColor(this.palette.muted) }
      TextInput({ text: this.schTitle, placeholder: '任务名称' }).height(42).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.schTitle = v; })
      TextArea({ text: this.schPrompt, placeholder: '要让 Bot 做什么' }).constraintSize({ minHeight: 70 }).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.schPrompt = v; })
      Row({ space: 8 }) {
        Text('每天').fontSize(14).fontColor(this.palette.secondary)
        TextInput({ text: this.schTime, placeholder: 'HH:MM' }).width(90).height(40).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.schTime = v; })
        Button('创建').height(40).fontSize(14).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(this.selectedBotId !== '' && this.schTitle.trim().length > 0 && this.schPrompt.trim().length > 0)
          .onClick(() => { const when: ScheduleWhen = { kind: 'daily', time: this.schTime, timeZone: 'Asia/Shanghai' }; this.model.createSchedule(this.selectedBotId, this.schTitle, this.schPrompt, when); this.schTitle = ''; this.schPrompt = ''; })
      }.width('100%')
      ForEach(this.s.schedules, (task: ScheduleRow) => {
        Row({ space: 8 }) {
          Column({ space: 3 }) {
            Text(task.title).fontSize(14).fontColor(this.palette.ink)
            Text(task.kind + ' ' + (task.time ?? task.scheduledAt ?? '')).fontSize(11).fontColor(this.palette.muted)
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
          Button('删除').height(32).fontSize(12).backgroundColor(this.palette.sidebar).fontColor(this.palette.danger).onClick(() => { this.model.deleteSchedule(task); })
        }.width('100%')
      }, (task: ScheduleRow) => task.id)
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  @Builder private usageRankList(rows: UsageRankRow[]) {
    ForEach(rows, (row: UsageRankRow) => {
      Column({ space: 4 }) {
        Row({ space: 8 }) {
          Text(row.name + (row.deleted ? this.tx(' · 已删除', ' · Deleted') : '')).fontSize(14).fontColor(this.palette.ink).layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(compact(row.total)).fontSize(14).fontColor(this.palette.ink)
          Text(this.usageShare(row.total, this.s.usage.total.total)).fontSize(12).fontColor(this.palette.muted).width(44).textAlign(TextAlign.End)
        }.width('100%')
        Stack({ alignContent: Alignment.Start }) {
          Row().width('100%').height(3).backgroundColor(this.palette.hover).borderRadius(2)
          Row().width(this.usageShare(row.total, this.s.usage.total.total)).height(3).backgroundColor(this.palette.accent).borderRadius(2)
        }.width('100%')
        Text(this.tx('{n} 次调用', '{n} calls').replace('{n}', String(row.calls))).fontSize(11).fontColor(this.palette.muted)
      }.width('100%').padding({ top: 6, bottom: 6 })
    }, (row: UsageRankRow) => row.key)
  }
  @Builder private usagePage() {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Text(this.tx('电脑端记录的 Token 用量', 'Recorded token usage on the host')).fontSize(13).fontColor(this.palette.secondary).layoutWeight(1)
        Button(this.tx('刷新', 'Refresh')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.model.loadUsage(); })
      }.width('100%')
      Text(this.s.usage.scanning ? this.tx('正在读取更早会话…', 'Reading older conversations…') : this.tx('按电脑端时区统计', 'Grouped by the host time zone')).fontSize(11).fontColor(this.palette.muted)
      Scroll() {
        Row({ space: 8 }) {
          ForEach(USAGE_RANGES, (id: string) => {
            Button(this.usageRangeLabel(id)).height(34).fontSize(13)
              .fontColor(id === this.s.usageRangeId ? this.palette.accent : this.palette.secondary)
              .backgroundColor(id === this.s.usageRangeId ? this.palette.hover : this.palette.card)
              .onClick(() => { this.chooseUsageRange(id); })
          }, (id: string) => id)
        }
      }.scrollable(ScrollDirection.Horizontal).width('100%')
      if (this.usageCustomOpen) {
        Column({ space: 6 }) {
          Text(this.tx('开始日期 (YYYY-MM-DD)', 'From (YYYY-MM-DD)')).fontSize(13).fontColor(this.palette.secondary)
          TextInput({ text: this.usageFrom, placeholder: '2026-01-01' }).height(42).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.usageFrom = v; })
          Text(this.tx('结束日期 (YYYY-MM-DD)', 'To (YYYY-MM-DD)')).fontSize(13).fontColor(this.palette.secondary)
          TextInput({ text: this.usageTo, placeholder: '2026-01-31' }).height(42).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.usageTo = v; })
          Row({ space: 8 }) {
            Button(this.tx('取消', 'Cancel')).height(36).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.usageCustomOpen = false; this.usageError = ''; })
            Button(this.tx('应用范围', 'Apply range')).height(36).fontSize(13).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk).onClick(() => { this.applyUsageCustom(); })
          }.width('100%').justifyContent(FlexAlign.End)
          if (this.usageError !== '') {
            Text(this.usageError).fontSize(12).fontColor(this.palette.danger)
          }
        }.width('100%').padding(10).backgroundColor(this.palette.card).borderRadius(12)
      }
      Text(this.tx('Bot 或群聊', 'Bot or group')).fontSize(12).fontColor(this.palette.muted)
      Scroll() {
        Row({ space: 8 }) {
          Button(this.tx('全部会话', 'All conversations')).height(34).fontSize(13)
            .fontColor(this.s.usageOwnerKey === '' ? this.palette.accent : this.palette.secondary)
            .backgroundColor(this.s.usageOwnerKey === '' ? this.palette.hover : this.palette.card)
            .onClick(() => { this.model.setUsageOwner(''); })
          ForEach(this.s.usage.owners, (owner: UsageRankRow) => {
            Button(owner.name + (owner.deleted ? this.tx(' · 已删除', ' · Deleted') : '')).height(34).fontSize(13)
              .fontColor(this.s.usageOwnerKey === owner.key ? this.palette.accent : this.palette.secondary)
              .backgroundColor(this.s.usageOwnerKey === owner.key ? this.palette.hover : this.palette.card)
              .onClick(() => { this.model.setUsageOwner(owner.key); })
          }, (owner: UsageRankRow) => owner.key)
        }
      }.scrollable(ScrollDirection.Horizontal).width('100%')
      Text(this.tx('模型', 'Model')).fontSize(12).fontColor(this.palette.muted)
      Scroll() {
        Row({ space: 8 }) {
          Button(this.tx('全部模型', 'All models')).height(34).fontSize(13)
            .fontColor(this.s.usageModelKey === '' ? this.palette.accent : this.palette.secondary)
            .backgroundColor(this.s.usageModelKey === '' ? this.palette.hover : this.palette.card)
            .onClick(() => { this.model.setUsageModel(''); })
          ForEach(this.s.usage.models, (model: UsageRankRow) => {
            Button(model.name).height(34).fontSize(13)
              .fontColor(this.s.usageModelKey === model.key ? this.palette.accent : this.palette.secondary)
              .backgroundColor(this.s.usageModelKey === model.key ? this.palette.hover : this.palette.card)
              .onClick(() => { this.model.setUsageModel(model.key); })
          }, (model: UsageRankRow) => model.key)
        }
      }.scrollable(ScrollDirection.Horizontal).width('100%')
      if (!this.s.usage.loaded) {
        Text(this.tx('正在读取用量…', 'Loading usage…')).fontSize(13).fontColor(this.palette.muted)
      } else {
        Row({ space: 8 }) {
          Column({ space: 2 }) {
            Text(this.tx('Token 总量', 'Tokens')).fontSize(11).fontColor(this.palette.muted)
            Text(compact(this.s.usage.total.total)).fontSize(20).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          Column({ space: 2 }) {
            Text(this.tx('缓存命中率', 'Cache hit rate')).fontSize(11).fontColor(this.palette.muted)
            Text(this.usageShare(this.s.usage.total.cacheRead, this.s.usage.total.input + this.s.usage.total.cacheRead)).fontSize(20).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          Column({ space: 2 }) {
            Text(this.tx('输出', 'Output')).fontSize(11).fontColor(this.palette.muted)
            Text(compact(this.s.usage.total.output)).fontSize(20).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          Column({ space: 2 }) {
            Text(this.tx('调用', 'Calls')).fontSize(11).fontColor(this.palette.muted)
            Text(String(this.s.usage.total.calls)).fontSize(20).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        }.width('100%').padding({ top: 6, bottom: 6 })
        if (this.usageChangeText() !== '') {
          Text(this.usageChangeText()).fontSize(12).fontColor(this.palette.secondary)
        }
        if (this.s.usage.total.calls === 0) {
          Text(this.tx('所选范围暂无用量。', 'No usage in this range.')).fontSize(13).fontColor(this.palette.muted)
        }
        if (this.s.usage.buckets.length > 0) {
          Text(this.tx('随时间变化', 'Tokens over time')).fontSize(13).fontColor(this.palette.muted)
          Scroll() {
            Row({ space: 6 }) {
              ForEach(this.s.usage.buckets, (bucket: UsageBucketRow) => {
                Column({ space: 3 }) {
                  Column().width(12).height(2 + bucket.ratio * 110).backgroundColor(this.palette.accent).borderRadius(3)
                  Text(bucket.key.slice(-5)).fontSize(9).fontColor(this.palette.muted).width(44).textAlign(TextAlign.Center).maxLines(1)
                  Text(compact(bucket.total)).fontSize(9).fontColor(this.palette.secondary).width(44).textAlign(TextAlign.Center).maxLines(1)
                }.width(44).height(136).justifyContent(FlexAlign.End).alignItems(HorizontalAlign.Center)
              }, (bucket: UsageBucketRow) => bucket.key)
            }
          }.scrollable(ScrollDirection.Horizontal).width('100%')
        }
        if (this.s.usage.owners.length > 0) {
          Text(this.tx('按 Bot / 群聊', 'By Bot or group')).fontSize(13).fontColor(this.palette.muted)
          this.usageRankList(this.s.usage.owners)
        }
        if (this.s.usage.models.length > 0) {
          Text(this.tx('按模型', 'By model')).fontSize(13).fontColor(this.palette.muted)
          this.usageRankList(this.s.usage.models)
        }
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  @Builder private secretsPage() {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        TextInput({ text: this.secName, placeholder: 'KEY_NAME' }).layoutWeight(1).height(42).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.secName = v; })
        TextInput({ text: this.secValue, placeholder: '值' }).layoutWeight(1).height(42).fontSize(14).type(InputType.Password).backgroundColor(this.palette.card).onChange((v: string) => { this.secValue = v; })
        Button('保存').height(42).fontSize(14).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk).onClick(() => { this.model.setSecret(this.secName, this.secValue); this.secValue = ''; })
      }.width('100%')
      Text('密钥值只保存在电脑上，手机不显示已保存的值。').fontSize(12).fontColor(this.palette.muted)
      ForEach(this.s.secrets, (secret: SecretRow) => {
        Row({ space: 8 }) {
          Text(secret.name).fontSize(14).fontColor(this.palette.ink).layoutWeight(1)
          Button('删除').height(32).fontSize(12).backgroundColor(this.palette.sidebar).fontColor(this.palette.danger).onClick(() => { this.model.deleteSecret(secret.name); })
        }.width('100%')
      }, (secret: SecretRow) => secret.name)
      if (this.s.secrets.length === 0) { Text('没有已保存的密钥').fontSize(13).fontColor(this.palette.muted) }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  private beginConnect(connector: ConnectorRow): void {
    if (connector.authKind === 'key') { this.formId = connector.id; this.formMode = 'key'; this.formValue = ''; return; }
    if (connector.authKind === 'oauth' && !connector.hasClient && connector.tokenOk) { this.formId = connector.id; this.formMode = 'token'; this.formValue = ''; return; }
    if (connector.authKind !== 'none' && connector.authKind !== 'oauth' && connector.authKind !== '') { this.formId = connector.id; this.formMode = 'token'; this.formValue = ''; return; }
    this.model.connector(connector.id, 'connect');
  }
  @Builder private connectorsPage() {
    Column({ space: 12 }) {
      ForEach(this.s.connectors, (connector: ConnectorRow) => {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            Column({ space: 3 }) {
              Text(connector.name).fontSize(15).fontColor(this.palette.ink)
              Text(this.connectorLabel(connector)).fontSize(12).fontColor(connector.state === 'error' ? this.palette.danger : this.palette.secondary)
            }.alignItems(HorizontalAlign.Start).layoutWeight(1)
            if (connector.state === 'ready' || connector.state === 'connecting') {
              if (connector.state === 'connecting') {
                Button(this.tx('取消', 'Cancel')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink)
                  .onClick(() => { this.model.connector(connector.id, 'cancel'); })
              } else if (this.disconnectConnectorId === connector.id) {
                Row({ space: 8 }) {
                  Button(this.tx('确认断开', 'Confirm disconnect')).height(34).fontSize(13).backgroundColor(this.palette.danger).fontColor('#ffffff').onClick(() => { this.doDisconnectConnector(); })
                  Button(this.tx('取消', 'Cancel')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.disconnectConnectorId = ''; })
                }.width('100%')
              } else {
                Button(this.tx('断开', 'Disconnect')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink)
                  .onClick(() => { this.confirmDisconnect(connector); })
              }
            } else if (connector.state === 'error') {
              Button(this.tx('重试', 'Try again')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.model.connector(connector.id, 'retry'); })
              if (this.disconnectConnectorId === connector.id) {
                Row({ space: 8 }) {
                  Button(this.tx('确认断开', 'Confirm disconnect')).height(34).fontSize(13).backgroundColor(this.palette.danger).fontColor('#ffffff').onClick(() => { this.doDisconnectConnector(); })
                  Button(this.tx('取消', 'Cancel')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.disconnectConnectorId = ''; })
                }.width('100%')
              } else {
                Button(this.tx('断开', 'Disconnect')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.confirmDisconnect(connector); })
              }
            } else if (connector.state === 'needs-sign-in') {
              Button(this.tx('重新登录', 'Sign in again')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.accent).onClick(() => { this.beginConnect(connector); })
              if (this.disconnectConnectorId === connector.id) {
                Row({ space: 8 }) {
                  Button(this.tx('确认断开', 'Confirm disconnect')).height(34).fontSize(13).backgroundColor(this.palette.danger).fontColor('#ffffff').onClick(() => { this.doDisconnectConnector(); })
                  Button(this.tx('取消', 'Cancel')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.disconnectConnectorId = ''; })
                }.width('100%')
              } else {
                Button(this.tx('断开', 'Disconnect')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.confirmDisconnect(connector); })
              }
            } else {
              Button(this.tx('连接', 'Connect')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.accent).onClick(() => { this.beginConnect(connector); })
            }
          }.width('100%')
          if (connector.state === 'needs-client') {
            TextInput({ text: this.clientId, placeholder: '客户端 ID' }).height(40).fontSize(14).backgroundColor(this.palette.card).onChange((value: string) => { this.clientId = value; })
            TextInput({ text: this.clientSecret, placeholder: '客户端密钥（可选）' }).height(40).fontSize(14).type(InputType.Password).backgroundColor(this.palette.card).onChange((value: string) => { this.clientSecret = value; })
            Row({ space: 8 }) {
              Button('取消').height(36).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.model.connector(connector.id, 'cancel'); })
              Button('继续').height(36).fontSize(13).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
                .enabled(this.clientId.trim() !== '').onClick(() => { this.model.connector(connector.id, 'client', { clientId: this.clientId.trim(), clientSecret: this.clientSecret.trim() }); this.clientId = ''; this.clientSecret = ''; })
            }.width('100%')
          }
          if (this.formId === connector.id) {
            TextInput({ text: this.formValue, placeholder: this.formMode === 'key' ? '密钥' : '令牌' }).height(40).fontSize(14).type(InputType.Password).backgroundColor(this.palette.card).onChange((value: string) => { this.formValue = value; })
            Row({ space: 8 }) {
              Button('取消').height(36).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink).onClick(() => { this.formId = ''; this.formValue = ''; })
              Button('连接').height(36).fontSize(13).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
                .enabled(this.formValue.trim() !== '').onClick(() => {
                  const value = this.formValue.trim();
                  const mode = this.formMode;
                  this.formValue = ''; this.formId = '';
                  if (mode === 'key') this.model.connector(connector.id, 'connect', { key: value });
                  else this.model.connector(connector.id, 'connect', { token: value });
                })
            }.width('100%')
          }
        }.width('100%').alignItems(HorizontalAlign.Start)
      }, (connector: ConnectorRow) => connector.id)
      if (this.s.connectors.length === 0) { Text('电脑端未配置连接器').fontSize(13).fontColor(this.palette.muted) }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  @Builder private capabilitiesPage() {
    Column({ space: 10 }) {
      this.botChooser()
      ForEach(this.s.capabilities, (capability: CapabilityRow) => {
        Row({ space: 8 }) {
          Column({ space: 3 }) {
            Text(capability.name).fontSize(14).fontColor(this.palette.ink).layoutWeight(1)
            if (capability.description) { Text(capability.description).fontSize(12).fontColor(this.palette.muted).maxLines(2) }
          }.layoutWeight(1)
          Button(this.capabilityAttached(capability.name) ? this.tx('已附加', 'Attached') : this.tx('附加', 'Attach')).height(34).fontSize(13).backgroundColor(this.palette.card).fontColor(this.palette.ink)
            .enabled(this.selectedBotId !== '').onClick(() => { this.model.toggleCapability(this.selectedBotId, capability.name, !this.capabilityAttached(capability.name)); })
        }.width('100%')
      }, (capability: CapabilityRow) => capability.name)
      if (this.s.capabilities.length === 0) { Text(this.tx('电脑端没有可附加的能力', 'No attachable capabilities on this host.')).fontSize(13).fontColor(this.palette.muted) }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  @Builder private aboutPage() {
    Column({ space: 12 }) {
      Text(appVersionLabel()).fontSize(18).fontWeight(FontWeight.Bold).fontColor(this.palette.ink)
      Text('手机只负责连接与显示，机器人在电脑上执行。').fontSize(13).fontColor(this.palette.secondary)
      if (this.s.updateAvailable) { Text('电脑端有新版本 ' + this.s.updateVersion + '，请在电脑上更新。').fontSize(13).fontColor(this.palette.accent) }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 12, bottom: 24 })
  }
  @Builder private newBotPage() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Button(this.tx('取消', 'Cancel')).height(40).fontSize(15).backgroundColor(this.palette.card).fontColor(this.palette.ink)
          .onClick(() => { this.page = 'hub'; })
        Text(this.tx('新建 Bot', 'Create new Bot')).fontSize(18).fontWeight(FontWeight.Medium).fontColor(this.palette.ink).layoutWeight(1).textAlign(TextAlign.Center)
        Button(this.tx('创建', 'Create')).height(40).fontSize(15).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
          .enabled(!this.s.loading && this.newBotName.trim() !== '' && !this.botNameClash())
          .onClick(() => { this.createBotNow(); })
      }.width('100%').padding({ top: 4, bottom: 4 })
      Row() {
        CharacterAvatar({ look: { shape: this.newBotShape, color: this.newBotColor }, botId: '', edge: 88, dark: this.palette.main !== '#fcfcfc' })
      }.width('100%').height(96).justifyContent(FlexAlign.Center)
      this.field(this.tx('名字', 'Name'), this.newBotName, this.tx('新 Bot 名字（最多 40 字）', 'New Bot name (max 40 chars)'), (value: string) => { this.newBotName = value; })
      if (this.botNameClash()) { Text(this.tx('已有同名 Bot。', 'Another Bot has this name.')).fontSize(13).fontColor(this.palette.danger) }
      if (this.createError !== '') { Text(this.createError).fontSize(13).fontColor(this.palette.danger) }
      Text(this.tx('角色标签', 'Role label')).fontSize(13).fontColor(this.palette.secondary)
      this.field(this.tx('角色标签', 'Role label'), this.newBotRole, '例如：写作助手', (value: string) => { this.newBotRole = value; })
      Text(this.tx('指令', 'Instructions')).fontSize(13).fontColor(this.palette.secondary)
      TextArea({ text: this.newBotInstructions, placeholder: '希望这个 Bot 如何工作？' }).constraintSize({ minHeight: 70 }).fontSize(14).backgroundColor(this.palette.card).onChange((v: string) => { this.newBotInstructions = v; })
      Text(this.tx('角色形状', 'Character shape')).fontSize(13).fontColor(this.palette.secondary)
      Scroll() {
        Row({ space: 8 }) {
          ForEach(BOT_SHAPES, (shape: string) => {
            Column({ space: 2 }) {
              CharacterAvatar({ look: { shape, color: this.newBotColor }, botId: '', edge: 32, dark: this.palette.main !== '#fcfcfc' })
              Text(this.shapeLabel(shape)).fontSize(9).fontColor(this.newBotShape === shape ? this.palette.accent : this.palette.secondary)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            }.width(52).height(52).justifyContent(FlexAlign.Center)
              .backgroundColor(this.newBotShape === shape ? this.palette.hover : this.palette.card)
              .borderRadius(10).onClick(() => { this.newBotShape = shape; })
          }, (shape: string) => shape)
        }
      }.width('100%').scrollable(ScrollDirection.Horizontal)
      Text(this.tx('颜色', 'Character color')).fontSize(13).fontColor(this.palette.secondary)
      Row({ space: 10 }) {
        ForEach(BOT_COLORS, (name: string) => {
          Circle().width(34).height(34).fill(this.colorHex(name))
            .borderWidth(this.newBotColor === name ? 3 : 0).borderColor(this.palette.ink)
            .onClick(() => { this.newBotColor = name; })
        }, (name: string) => name)
      }.width('100%')
      Text(this.tx('模型', 'Model')).fontSize(13).fontColor(this.palette.secondary)
      this.chipRow(this.modelRefs(), this.newBotModel, this.modelNames(), (v: string) => { this.newBotModel = v; })
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  private shapeLabel(shape: string): string {
    if (shape === 'whale') return this.tx('鲸鱼', 'Whale');
    if (shape === 'star') return this.tx('星星', 'Star');
    if (shape === 'moon') return this.tx('月亮', 'Moon');
    if (shape === 'wave') return this.tx('波浪', 'Wave');
    if (shape === 'squircle') return this.tx('圆角', 'Squircle');
    if (shape === 'zed') return this.tx('公牛', 'Bull');
    if (shape === 'hex') return this.tx('花朵', 'Blossom');
    return shape;
  }
  private botNameClash(): boolean { const n = this.newBotName.trim(); return n !== '' && this.s.bots.some(b => b.name === n); }
  private modelRefs(): string[] { return [''].concat(this.s.models.map((item: ModelOption) => item.ref)); }
  private modelNames(): string[] { return [this.tx('默认', 'Default')].concat(this.s.models.map((item: ModelOption) => item.name)); }
  private colorHex(name: string): string {
    if (name === 'black') return '#141414';
    if (name === 'brown') return '#9a5b35';
    if (name === 'red') return '#e02135';
    if (name === 'orange') return '#f0883e';
    if (name === 'yellow') return '#e2a227';
    if (name === 'green') return '#00a35c';
    if (name === 'cyan') return '#00b8c8';
    if (name === 'violet') return '#8b5cf6';
    if (name === 'magenta') return '#ec4899';
    if (name === 'gray') return '#808080';
    return '#3964fe';
  }
  private initialsFor(name: string): string { const t = name.trim(); return t !== '' ? Array.from(t).slice(0, 1).join('').toLocaleUpperCase() : 'B'; }
  private capabilityAttached(name: string): boolean { return this.selectedBotId !== '' && isCapabilityAttached(this.currentBot(), name); }
  private groupRoster(): BotConfig[] {
    const needle = this.newGroupQuery.toLocaleLowerCase();
    return this.s.bots.filter(bot => `${bot.name} ${bot.role || ''}`.toLocaleLowerCase().includes(needle));
  }
  @Builder private newGroupPage() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Button(this.newGroupStep === 'members' ? this.tx('取消', 'Cancel') : this.tx('返回', 'Back')).height(40).fontSize(15).backgroundColor(this.palette.card).fontColor(this.palette.ink)
          .onClick(() => { if (this.newGroupStep === 'details') { this.newGroupStep = 'members'; } else { this.page = 'hub'; } })
        Text(this.newGroupStep === 'members' ? this.tx('新建群聊', 'New group chat') : this.tx('群详情', 'Group details')).fontSize(18).fontWeight(FontWeight.Medium).fontColor(this.palette.ink).layoutWeight(1).textAlign(TextAlign.Center)
        if (this.newGroupStep === 'members') {
          Button(this.tx('下一步', 'Next')).height(40).fontSize(15).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
            .enabled(!this.s.loading && this.newGroupMembers.length >= 2).onClick(() => { this.newGroupStep = 'details'; })
        } else {
          Button(this.tx('创建', 'Create group')).height(40).fontSize(15).backgroundColor(this.palette.accent).fontColor(this.palette.accentInk)
            .enabled(!this.s.loading && this.newGroupName.trim() !== '' && this.newGroupAdmin !== '' && this.newGroupMembers.length >= 2 && this.newGroupMembers.includes(this.newGroupAdmin))
            .onClick(() => { this.createRoomNow(); })
        }
      }.width('100%').padding({ top: 4, bottom: 4 })
      if (this.newGroupStep === 'members') {
        this.field(this.tx('搜索 Bot', 'Search Bots'), this.newGroupQuery, this.tx('搜索 Bot', 'Search Bots'), (value: string) => { this.newGroupQuery = value; })
        Scroll() { Column({ space: 0 }) {
          ForEach(this.groupRoster(), (bot: BotConfig) => {
            Row({ space: 8 }) {
              Button((this.newGroupMembers.includes(bot.id) ? '✓ ' : '') + bot.name).layoutWeight(1).height(48).fontSize(15)
                .backgroundColor(this.newGroupMembers.includes(bot.id) ? this.palette.hover : this.palette.card).fontColor(this.palette.ink)
                .onClick(() => { this.toggleGroupMember(bot.id); })
            }.width('100%')
          }, (bot: BotConfig) => bot.id)
          if (this.s.loading) { Text(this.tx('正在读取 Bot 列表…', 'Loading Bots…')).fontSize(14).fontColor(this.palette.muted).padding(24) }
          else if (this.groupRoster().length === 0) { Text(this.tx('没有找到 Bot。', 'No Bots found.')).fontSize(14).fontColor(this.palette.muted).padding(24) }
        } }.width('100%').layoutWeight(1)
        Text(this.newGroupMembers.length >= 2 ? this.tx('已选 {n} 个 Bot。继续下一步。', 'Selected {n} Bots. Continue to details.').replace('{n}',String(this.newGroupMembers.length)) : this.tx('至少选择两个 Bot。', 'Pick at least two Bots.')).fontSize(13).fontColor(this.palette.secondary).padding({ left: 20, right: 20, top: 6, bottom: 6 })
      } else {
        this.field(this.tx('群名', 'Group name'), this.newGroupName, this.tx('按成员命名或自定义群名（最多 60 字）', 'Group name (max 60 chars)'), (value: string) => { this.newGroupName = value; })
        Text(this.tx('选择管理员', 'Choose an admin')).fontSize(13).fontColor(this.palette.secondary)
        Scroll() { Column({ space: 8 }) {
          ForEach(this.s.bots.filter(b => this.newGroupMembers.includes(b.id)), (bot: BotConfig) => {
            Row({ space: 8 }) {
              Text(bot.name).fontSize(16).fontColor(this.palette.ink)
              if (this.newGroupAdmin === bot.id) { Text('✓').fontSize(14).fontColor(this.palette.accentInk) }
              Button(this.newGroupAdmin === bot.id ? this.tx('取消管理员', 'Unset admin') : this.tx('设为管理员', 'Make admin')).height(32).fontSize(12).backgroundColor(this.palette.card).fontColor(this.palette.ink)
                .onClick(() => { this.newGroupAdmin = bot.id; })
            }.width('100%')
          }, (bot: BotConfig) => bot.id)
        } }.width('100%')
        Text(this.newGroupAdmin !== '' ? this.tx('管理员带领群聊。', 'The admin leads the group.') : this.tx('请选择一位管理员和至少一个其他 Bot。', 'Choose an admin and at least one other Bot.')).fontSize(13).fontColor(this.palette.secondary).padding({ left: 20, right: 20, top: 6, bottom: 6 })
      }
      if (this.createError !== '') { Text(this.createError).fontSize(13).fontColor(this.palette.danger) }
    }.width('100%').height('100%').alignItems(HorizontalAlign.Start).padding({ left: 20, right: 20, top: 8, bottom: 24 })
  }
  build() {
    Column() {
      if (this.page !== 'newbot' && this.page !== 'newgroup') { this.bar() }
      this.notice()
      Scroll() {
        Column() {
          if (this.page === 'hub') { this.hub() }
          else if (this.page === 'bots') { this.botsList() }
          else if (this.page === 'groups') { this.groupsPage() }
          else if (this.page === 'newbot') { this.newBotPage() }
          else if (this.page === 'newgroup') { this.newGroupPage() }
          else if (this.page === 'bot') { this.botDetail() }
          else if (this.page === 'room') { this.roomPage() }
          else if (this.page === 'computer') { this.computerPage() }
          else if (this.page === 'appearance') { this.appearancePage() }
          else if (this.page === 'language') { this.languagePage() }
          else if (this.page === 'notifications') { this.notificationsPage() }
          else if (this.page === 'updates') { this.updatesPage() }
          else if (this.page === 'models') { this.modelsPage() }
          else if (this.page === 'memory') { this.memoryPage() }
          else if (this.page === 'schedules') { this.schedulesPage() }
          else if (this.page === 'usage') { this.usagePage() }
          else if (this.page === 'feedback') { this.feedbackPage() }
          else if (this.page === 'secrets') { this.secretsPage() }
          else if (this.page === 'connectors') { this.connectorsPage() }
          else if (this.page === 'capabilities') { this.capabilitiesPage() }
          else { this.aboutPage() }
        }.width('100%')
      }.layoutWeight(1).scrollBar(BarState.Off)
    }.width('100%').height('100%').backgroundColor(this.palette.main)
  }
}
