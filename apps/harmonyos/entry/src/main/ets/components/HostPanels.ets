import { MobileClient } from '../network/MobileClient';
import { HostPanelModel, HostPanelState, initialPanelState, PluginRow, SkillRow, ConnectorRow } from '../features/HostPanelModel';
import { Bot, Room, ApprovalRequest } from '../network/Types';
import { MemoryEntry, ScheduleTask } from '../features/contracts';

interface NavigationItem { id: string; label: string; }
@Component
export struct HostPanels {
  client: MobileClient | undefined = undefined;
  @State private state: HostPanelState = initialPanelState();
  @State private confirmation: string = '';
  private model: HostPanelModel = new HostPanelModel(() => { this.state = this.model.snapshot(); });
  private navigation: NavigationItem[] = [
    { id: 'team', label: 'Team' }, { id: 'approvals', label: 'Approvals' },
    { id: 'memory', label: 'Memory' }, { id: 'schedules', label: 'Tasks' },
    { id: 'usage', label: 'Usage' }, { id: 'plugins', label: 'Plugins' },
    { id: 'skills', label: 'Skills' }, { id: 'connectors', label: 'Connectors' }
  ];
  private configured: MobileClient | undefined = undefined;
  aboutToAppear(): void { this.syncClient(); }
  aboutToUpdate(): void { this.syncClient(); }
  private syncClient(): void {
    if (!this.client || this.configured === this.client) return;
    this.configured = this.client;
    this.model.configure(this.client);
    this.model.load('team');
  }
  @Builder private button(label: string, handler: () => void) {
    Button(label).fontSize(15).constraintSize({ minHeight: 44 }).margin({ top: 4, bottom: 4 })
      .enabled(!this.state.busy && !this.state.readOnly).onClick(handler)
  }
  @Builder private team() {
    Text('Bots').fontSize(22).fontWeight(FontWeight.Bold)
    ForEach(this.state.bots, (bot: Bot) => {
      Button((bot.id === this.state.selectedBot ? '● ' : '') + bot.name + (bot.role ? ' · ' + bot.role : ''))
        .width('100%').constraintSize({ minHeight: 44 }).onClick(() => { this.model.selectBot(bot.id); })
    }, (bot: Bot) => bot.id)
    TextInput({ text: this.state.botName, placeholder: 'New Bot name' })
      .onChange((value: string) => { this.model.field('botName', value); })
    TextArea({ text: this.state.botInstructions, placeholder: 'Instructions' })
      .constraintSize({ minHeight: 90 }).onChange((value: string) => { this.model.field('botInstructions', value); })
    this.button('Create Bot', () => { this.model.createBot(); })
    Text('Groups').fontSize(22).fontWeight(FontWeight.Bold)
    ForEach(this.state.rooms, (room: Room) => {
      Text(room.name + ' · ' + room.members.length + ' members').fontSize(16)
    }, (room: Room) => room.id)
    TextInput({ text: this.state.groupName, placeholder: 'Group name (optional)' })
      .onChange((value: string) => { this.model.field('groupName', value); })
    ForEach(this.state.bots, (bot: Bot) => {
      Button((this.state.groupMembers.includes(bot.id) ? '✓ ' : '+ ') + bot.name)
        .onClick(() => { this.model.toggleMember(bot.id); })
    }, (bot: Bot) => bot.id)
    this.button('Create group', () => { this.model.createGroup(); })
  }
  @Builder private approvals() {
    Text('Pending tool approvals').fontSize(22).fontWeight(FontWeight.Bold)
    if (this.state.approvals.length === 0) Text('No pending approvals.').fontSize(16)
    ForEach(this.state.approvals, (request: ApprovalRequest) => {
      Column({ space: 8 }) {
        Text(request.toolName).fontWeight(FontWeight.Bold).fontSize(18)
        Text(request.reason ?? '').fontSize(16)
        Text(request.conversationId).fontSize(12)
        this.button('Allow once', () => { this.model.answerApproval(request.id, 'allowed-once'); })
        this.button('Reject', () => { this.model.answerApproval(request.id, 'rejected'); })
      }.width('100%').padding(12).border({ width: 1, color: '#dddddd' }).borderRadius(12)
    }, (request: ApprovalRequest) => request.id)
  }
  @Builder private memory() {
    Text('Memory').fontSize(22).fontWeight(FontWeight.Bold)
    Text(this.state.memorySummary || 'No summary.').fontSize(16).copyOption(CopyOptions.InApp)
    TextArea({ text: this.state.memoryQuestion, placeholder: 'Ask about or update this Bot’s memory' })
      .constraintSize({ minHeight: 90 }).onChange((value: string) => { this.model.field('memoryQuestion', value); })
    this.button('Send memory request', () => { this.model.askMemory(); })
    if (this.state.memoryReply) Text(this.state.memoryReply).fontSize(16)
    ForEach(this.state.memoryEntries, (entry: MemoryEntry) => {
      Column({ space: 6 }) {
        Text(entry.scope + ' / ' + (entry.topic ?? '')).fontSize(12)
        Text(entry.text).fontSize(16).copyOption(CopyOptions.InApp)
        this.button(this.confirmation === entry.text ? 'Confirm removal' : 'Remove entry', () => {
          if (this.confirmation === entry.text) { this.confirmation = ''; this.model.forget(entry); }
          else this.confirmation = entry.text;
        })
      }.width('100%').padding(12).border({ width: 1, color: '#dddddd' }).borderRadius(12)
    }, (entry: MemoryEntry) => entry.scope + ':' + (entry.topic ?? '') + ':' + entry.text)
  }
  @Builder private schedules() {
    Text('Scheduled tasks').fontSize(22).fontWeight(FontWeight.Bold)
    if (!this.state.schedulesAvailable) Text('The host Schedule service is unavailable.').fontSize(16)
    ForEach(this.state.tasks, (task: ScheduleTask) => {
      Column({ space: 6 }) {
        Text(task.title).fontSize(18).fontWeight(FontWeight.Bold)
        Text(task.prompt).fontSize(16)
        Text(task.status + ' · ' + task.scheduledAt).fontSize(13)
        this.button(this.confirmation === task.id ? 'Confirm deletion' : 'Delete task', () => {
          if (this.confirmation === task.id) { this.confirmation = ''; this.model.deleteSchedule(task); }
          else this.confirmation = task.id;
        })
      }.width('100%').padding(12)
    }, (task: ScheduleTask) => task.id)
    if (this.state.schedulesAvailable) {
      Text('Create task for the selected Bot').fontSize(18)
      TextInput({ text: this.state.scheduleForm.title, placeholder: 'Task title' })
        .onChange((value: string) => { this.model.scheduleField('title', value); })
      TextArea({ text: this.state.scheduleForm.prompt, placeholder: 'What should the Bot do?' })
        .constraintSize({ minHeight: 90 }).onChange((value: string) => { this.model.scheduleField('prompt', value); })
      Row({ space: 4 }) {
        this.button('Once', () => { this.model.scheduleField('kind', 'at'); })
        this.button('Daily', () => { this.model.scheduleField('kind', 'daily'); })
        this.button('Weekly', () => { this.model.scheduleField('kind', 'weekly'); })
        this.button('Interval', () => { this.model.scheduleField('kind', 'every'); })
      }
      Text('Mode: ' + this.state.scheduleForm.kind).fontSize(14)
      if (this.state.scheduleForm.kind === 'at') {
        TextInput({ text: this.state.scheduleForm.date, placeholder: 'YYYY-MM-DD' })
          .onChange((value: string) => { this.model.scheduleField('date', value); })
      }
      if (this.state.scheduleForm.kind === 'every') {
        TextInput({ text: this.state.scheduleForm.count, placeholder: 'Every N hours' }).type(InputType.Number)
          .onChange((value: string) => { this.model.scheduleField('count', value); })
      } else {
        TextInput({ text: this.state.scheduleForm.time, placeholder: 'HH:MM' })
          .onChange((value: string) => { this.model.scheduleField('time', value); })
        TextInput({ text: this.state.scheduleForm.timeZone, placeholder: 'Time zone' })
          .onChange((value: string) => { this.model.scheduleField('timeZone', value); })
      }
      if (this.state.scheduleForm.kind === 'weekly') Text('Weekly: Monday–Friday.').fontSize(14)
      this.button('Create scheduled task', () => { this.model.createSchedule(); })
    }
  }
  @Builder private usage() {
    Text('Token usage').fontSize(22).fontWeight(FontWeight.Bold)
    Row({ space: 4 }) {
      this.button('24h', () => { this.model.state.usageRange = 0; this.model.load('usage'); })
      this.button('7d', () => { this.model.state.usageRange = 1; this.model.load('usage'); })
      this.button('30d', () => { this.model.state.usageRange = 2; this.model.load('usage'); })
    }
    Text('Input: ' + this.state.usage.input).fontSize(18)
    Text('Cache read: ' + this.state.usage.cacheRead).fontSize(18)
    Text('Output: ' + this.state.usage.output).fontSize(18)
    Text('Requests: ' + this.state.usage.calls).fontSize(18)
    Text('Total: ' + this.state.usage.total).fontSize(20).fontWeight(FontWeight.Bold)
  }
  @Builder private plugins() {
    ForEach(this.state.plugins, (row: PluginRow) => {
      Column({ space: 6 }) {
        Text(row.name).fontSize(17)
        Text(row.enabled ? 'Enabled' : 'Disabled').fontSize(14)
        if (row.readOnlyReason) Text(row.readOnlyReason).fontSize(14)
        else this.button(row.enabled ? 'Disable' : 'Enable', () => { this.model.togglePlugin(row); })
      }.width('100%').padding(12)
    }, (row: PluginRow) => row.id)
  }
  build() {
    Column({ space: 12 }) {
      Text('Host management').fontSize(24).fontWeight(FontWeight.Bold)
      Scroll() {
        Row({ space: 6 }) {
          ForEach(this.navigation, (item: NavigationItem) => {
            Button(item.label).enabled(!this.state.busy).onClick(() => { this.confirmation = ''; this.model.load(item.id); })
          }, (item: NavigationItem) => item.id)
        }
      }.scrollable(ScrollDirection.Horizontal).width('100%')
      Button(this.state.busy ? 'Loading…' : 'Refresh').enabled(!this.state.busy).onClick(() => { this.model.load(this.state.tab); })
      if (this.state.error) Text(this.state.error).fontColor('#c32a2a').fontSize(16)
      if (this.state.notice) Text(this.state.notice).fontSize(16)
      if (this.state.tab === 'team') this.team()
      else if (this.state.tab === 'approvals') this.approvals()
      else if (this.state.tab === 'memory') this.memory()
      else if (this.state.tab === 'schedules') this.schedules()
      else if (this.state.tab === 'usage') this.usage()
      else if (this.state.tab === 'plugins') this.plugins()
      else if (this.state.tab === 'skills') {
        ForEach(this.state.skills, (skill: SkillRow) => {
          Text('/' + skill.name).fontSize(18).fontWeight(FontWeight.Bold)
          Text(skill.description ?? '').fontSize(16)
        }, (skill: SkillRow) => skill.name)
      } else if (this.state.tab === 'connectors') {
        ForEach(this.state.connectors, (connector: ConnectorRow) => {
          Text(connector.name).fontSize(18)
          Text(connector.description ?? '').fontSize(16)
        }, (connector: ConnectorRow) => connector.id)
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding(12)
  }
}
