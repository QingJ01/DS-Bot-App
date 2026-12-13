import { MobileClient } from '../network/MobileClient';
import { Bot, Room, ApprovalRequest, TeamState } from '../network/Types';
import { MemoryEntry, MemoryView, MemoryAnswer, ScheduleTask, ScheduleView } from './contracts';
import { initialSchedule, ScheduleForm, schedulePayload } from './schedule-model';
import { UsageView, UsageSum, summarizeUsage, ranges } from './usage-model';

export interface PluginRow { id: string; name: string; enabled: boolean; bundle: boolean; readOnlyReason?: string; }
export interface SkillRow { name: string; description?: string; invocation?: { userInvocable: boolean; modelInvocable: boolean }; }
export interface ConnectorRow { id: string; name: string; description?: string; connected?: boolean; }
export interface HostPanelState {
 tab: string; busy: boolean; error: string; notice: string;
 bots: Bot[]; rooms: Room[]; selectedBot: string;
 approvals: ApprovalRequest[]; memoryEntries: MemoryEntry[]; memorySummary: string;
 memoryQuestion: string; memoryReply: string;
 tasks: ScheduleTask[]; schedulesAvailable: boolean; scheduleForm: ScheduleForm;
 usage: UsageSum; usageRange: number;
 plugins: PluginRow[]; skills: SkillRow[]; connectors: ConnectorRow[];
 botName: string; botInstructions: string; groupName: string; groupMembers: string[];
 readOnly: boolean;
}
export function initialPanelState(): HostPanelState {
 return { tab:'team',busy:false,error:'',notice:'',bots:[],rooms:[],selectedBot:'',approvals:[],
 memoryEntries:[],memorySummary:'',memoryQuestion:'',memoryReply:'',tasks:[],schedulesAvailable:false,
 scheduleForm:initialSchedule(),usage:{input:0,cacheRead:0,output:0,calls:0,total:0},usageRange:0,
 plugins:[],skills:[],connectors:[],botName:'',botInstructions:'',groupName:'',groupMembers:[],readOnly:false };
}
export class HostPanelModel {
 state: HostPanelState = initialPanelState();
 private client: MobileClient | undefined;
 private update: () => void;
 constructor(update: () => void) { this.update=update; }
 configure(client:MobileClient): void { this.client=client; }
 snapshot():HostPanelState { return {...this.state,scheduleForm:{...this.state.scheduleForm}}; }
 field(key:'memoryQuestion'|'botName'|'botInstructions'|'groupName',value:string):void { this.state[key]=value;this.update(); }
 scheduleField(key:'target'|'title'|'prompt'|'kind'|'date'|'time'|'timeZone'|'count'|'unit',value:string):void { this.state.scheduleForm[key]=value;this.update(); }
 selectBot(id:string):void { if(this.state.busy)return;this.state.selectedBot=id;this.state.scheduleForm.target=id;this.update(); }
 toggleMember(id:string):void { const a=this.state.groupMembers;this.state.groupMembers=a.includes(id)?a.filter(x=>x!==id):a.concat(id);this.update(); }
 private async run(operation:(client:MobileClient)=>Promise<void>):Promise<void> {
  if(!this.client||this.state.busy)return;
  this.state.busy=true;this.state.error='';this.state.notice='';this.update();
  try { await operation(this.client); }
  catch(error){this.state.error=error instanceof Error?error.message:'The host request failed.';}
  finally{this.state.busy=false;this.update();}
 }
 async load(tab:string):Promise<void> {
  if(this.state.busy)return;this.state.tab=tab;
  await this.run(async client=>{
   if(tab==='team'){
    const team=await client.state() as TeamState;
    this.state.bots=team.bots??[];this.state.rooms=team.rooms??[];this.state.readOnly=Boolean(team.readOnly);
    if(!this.state.selectedBot&&this.state.bots.length){this.state.selectedBot=this.state.bots[0].id;this.state.scheduleForm.target=this.state.selectedBot;}
   }else if(tab==='approvals'){
    const result=await client.approvals() as {requests:ApprovalRequest[]};this.state.approvals=result.requests??[];
   }else if(tab==='memory'){
    if(!this.state.selectedBot)throw new Error('Choose a Bot in Team first.');
    this.applyMemory(await client.action('memory-view',{botId:this.state.selectedBot,summarize:true}) as MemoryView);
   }else if(tab==='schedules'){
    const result=await client.action('schedules') as ScheduleView;this.state.tasks=result.tasks??[];this.state.schedulesAvailable=result.available;
    if(!this.state.scheduleForm.target)this.state.scheduleForm.target=this.state.selectedBot;
   }else if(tab==='usage'){
    const result=await client.action('usage',{timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'}) as UsageView;
    this.state.usage=summarizeUsage(result,ranges[this.state.usageRange]).total;
   }else if(tab==='plugins'){
    const result=await client.action('plugins-list') as {plugins:{entryId:string;moduleName?:string;enabled:boolean;readOnlyReason?:string}[];bundles:{name:string;enabled:boolean;readOnlyReason?:string}[]};
    this.state.plugins=[...(result.plugins??[]).map(p=>({id:p.entryId,name:p.moduleName??p.entryId,enabled:p.enabled,bundle:false,readOnlyReason:p.readOnlyReason})),
     ...(result.bundles??[]).map(p=>({id:p.name,name:p.name,enabled:p.enabled,bundle:true,readOnlyReason:p.readOnlyReason}))];
   }else if(tab==='skills'){
    const result=await client.action('skills-list') as {skills:SkillRow[]};this.state.skills=result.skills??[];
   }else if(tab==='connectors'){
    const result=await client.state() as {connectors:ConnectorRow[]};this.state.connectors=result.connectors??[];
   }
  });
 }
 private applyMemory(value:MemoryView):void { this.state.memoryEntries=value.entries??[];this.state.memorySummary=value.summary?.text??''; }
 async answerApproval(id:string,decision:string):Promise<void>{
  await this.run(async client=>{await client.resolveApproval(id,decision);this.state.approvals=this.state.approvals.filter(x=>x.id!==id);});
 }
 async askMemory():Promise<void>{
  await this.run(async client=>{
   if(!this.state.selectedBot||!this.state.memoryQuestion.trim())throw new Error('Choose a Bot and enter a memory question or change.');
   const result=await client.action('memory-ask',{botId:this.state.selectedBot,text:this.state.memoryQuestion.trim()}) as MemoryAnswer;
   this.state.memoryReply=result.reply;this.applyMemory(result.view);this.state.memoryQuestion='';
  });
 }
 async forget(entry:MemoryEntry):Promise<void>{
  await this.run(async client=>this.applyMemory(await client.action('memory-forget',{botId:this.state.selectedBot,scope:entry.scope,topic:entry.topic,text:entry.text}) as MemoryView));
 }
 async createSchedule():Promise<void>{
  await this.run(async client=>{const payload=schedulePayload(this.state.scheduleForm);const result=await client.action('schedule-create',payload) as ScheduleView;this.state.tasks=result.tasks??[];this.state.notice='Task created.';});
 }
 async deleteSchedule(task:ScheduleTask):Promise<void>{
  await this.run(async client=>{const result=await client.action('schedule-delete',{sessionId:task.sessionId,id:task.id}) as ScheduleView;this.state.tasks=result.tasks??[];});
 }
 async createBot():Promise<void>{
  await this.run(async client=>{
   const name=this.state.botName.trim();if(!name)throw new Error('Enter a Bot name.');
   await client.action('create-bot',{name,role:'',instructions:this.state.botInstructions});this.state.notice='Bot created.';this.state.botName='';
   const team=await client.state() as TeamState;this.state.bots=team.bots??[];
  });
 }
 async createGroup():Promise<void>{
  await this.run(async client=>{
   if(this.state.groupMembers.length<2)throw new Error('Choose at least two Bot members.');
   await client.action('create-room',{name:this.state.groupName.trim(),members:this.state.groupMembers,admin:null,greet:true});this.state.notice='Group created.';
   const team=await client.state() as TeamState;this.state.rooms=team.rooms??[];
  });
 }
 async togglePlugin(row:PluginRow):Promise<void>{
  await this.run(async client=>{
   const result=await (row.bundle?client.setBundleEnabled(row.id,!row.enabled):client.setPluginEnabled(row.id,!row.enabled)) as {application?:string};
   // A host may require restart or reject the change. Do not pretend it was applied locally.
   this.state.notice='Host result: '+(result.application??'requested');
  });
 }
}
