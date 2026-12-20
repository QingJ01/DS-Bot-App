/** Configuration surfaced by the 0.4.7 `bot` RPC. Network is injected so it can be tested without a host. */
import { UsageView, UsageRow, UsageSum, ranges, customRange, summarizeUsage } from '../features/usage-model';
import { localZone } from '../features/schedule-model';
export interface SettingsApi { call<T>(endpoint: string, payload?: Object): Promise<T>; }
export interface ModelOption { ref: string; name: string; providerName?: string; }
export interface PermissionOption { value: string; name?: string; }
export interface BotConfig {
 id:string; name:string; role?:string; instructions?:string; model?:string; effort?:string;
 permission?:string; workDir?:string; main:boolean; private?:boolean; capabilities:string[];
}
export interface ScheduleWhen { kind:string; time?:string; timeZone?:string; weekdays?:number[]; at?:string; minutes?:number; }
export interface MemoryRow { scope:string; topic?:string; text:string; }
export interface ScheduleRow { id:string; sessionId:string; title:string; prompt:string; kind:string; scheduledAt?:string; time?:string; timeZone?:string; botId?:string; roomId?:string; status?:string; }
export interface SecretRow { name:string; scope?:Object; }
export interface ConnectorRow { id:string; name:string; connected?:boolean; state:string; authKind:string; hasClient:boolean; tokenOk:boolean; account?:string|null; error?:string|null; }
export interface CapabilityRow { name:string; kind?:string; description?:string; attached?:boolean; }
export interface GroupRow { id:string; name:string; members:string[]; memberNames:string[]; admin?:string; }
export interface UsageBucketRow { key:string; total:number; input:number; output:number; calls:number; ratio:number; }
export interface UsageRankRow { key:string; name:string; total:number; calls:number; share:number; deleted:boolean; }
export interface UsagePageData {
 loaded:boolean; rangeId:string; from:string; to:string; total:UsageSum; previous:number; maxTotal:number;
 buckets:UsageBucketRow[]; owners:UsageRankRow[]; models:UsageRankRow[]; scanning:boolean;
}
export function emptyUsageSum():UsageSum{return{input:0,cacheRead:0,output:0,calls:0,total:0};}
export function initialUsagePage():UsagePageData{return{loaded:false,rangeId:'7d',from:'',to:'',total:emptyUsageSum(),previous:0,maxTotal:1,buckets:[],owners:[],models:[],scanning:false};}
export interface UsageSummary { [key:string]: number|string|undefined; }
export interface UsageOwner { key:string; name?:string; kind?:string; deleted?:boolean; }
export interface SettingsState {
 loading:boolean; error:string; notice:string;
 bots:BotConfig[]; groups:GroupRow[]; models:ModelOption[]; permissions:PermissionOption[];
 memory:MemoryRow[]; memorySummary:string; schedules:ScheduleRow[]; schedulesAvailable:boolean;
 secrets:SecretRow[]; connectors:ConnectorRow[]; capabilities:CapabilityRow[];
 usageLines:string[]; usageModels:string[]; usageOwners:UsageOwner[]; updateAvailable:boolean; updateVersion:string; version:string; enterMode:string;
 usage:UsagePageData; usageRangeId:string; usageOwnerKey:string; usageModelKey:string; usageFrom:string; usageTo:string;
 diagnosticsMarkdown:string; diagnosticsTotal:number;
}
export function initialSettings():SettingsState{return{loading:false,error:'',notice:'',bots:[],groups:[],models:[],permissions:[],memory:[],memorySummary:'',schedules:[],schedulesAvailable:false,secrets:[],connectors:[],capabilities:[],usageLines:[],usageModels:[],usageOwners:[],updateAvailable:false,updateVersion:'',version:'',enterMode:'follow',usage:initialUsagePage(),usageRangeId:'7d',usageOwnerKey:'',usageModelKey:'',usageFrom:'',usageTo:'',diagnosticsMarkdown:'',diagnosticsTotal:0};}
function num(value:Object|undefined):number{return typeof value==='number'&&Number.isFinite(value)?value:0;}
export function compactCount(value:number):string{
 if(value>=1e9)return (Math.round(value/1e8)/10)+'B';
 if(value>=1e6)return (Math.round(value/1e5)/10)+'M';
 if(value>=1e3)return (Math.round(value/1e2)/10)+'K';
 return String(Math.round(value));
}
/** usage-summary returns day/week/month totals plus per-model rows, not flat tokens. */
export function normalizeUsage(value:Object|undefined):{lines:string[];models:string[];owners:UsageOwner[]}{
 const v=record(value);
 const line=(label:string,obj:Object|undefined):string=>{
  const t=record(obj);const input=num(t.input),cache=num(t.cacheRead),output=num(t.output),calls=num(t.calls);
  if(calls===0&&input===0&&output===0)return label+'：暂无用量';
  return label+'：输入 '+compactCount(input)+' · 缓存 '+compactCount(cache)+' · 输出 '+compactCount(output)+' · 请求 '+String(calls);
 };
 const models=asArray(v.models).map(entry=>{const m=record(entry);return (text(m.name)||text(m.key))+'  '+(num(m.input)+num(m.output)===0?'0':compactCount(num(m.input)+num(m.output)));});
 const owners=asArray(v.owners).map(entry=>{const o=record(entry);return{key:text(o.key),name:text(o.name)||undefined,kind:text(o.kind),deleted:o.deleted===true};}).filter(o=>o.key!=='');
 return {lines:[line('今天',v.day),line('近 7 天',v.week),line('近 30 天',v.month)],models,owners};
}
export function normalizeEnterMode(prefs:Object|undefined):string{
 const value=record(prefs).enterToSend;
 if(value==='send')return 'send';
 if(value==='newline')return 'newline';
 if(value==='follow')return 'follow';
 if(value===true)return 'send';
 if(value===false)return 'newline';
 return 'follow';
}

function asArray(value:Object|undefined):Object[]{return Array.isArray(value)?value:[];}
function record(value:Object|undefined):Record<string,Object>{return value&&typeof value==='object'?value as Record<string,Object>:{};}
function text(value:Object|undefined):string{return typeof value==='string'?value:'';}

/** Flatten a model catalog that may be a flat list or provider groups into one option list. */
export function normalizeModels(catalog:Object|undefined):ModelOption[]{
 const result:ModelOption[]=[];
 for(const entry of asArray(catalog)){
  const item=record(entry);
  if(typeof item.ref==='string'){result.push({ref:item.ref,name:text(item.name)||item.ref,providerName:typeof item.providerName==='string'?item.providerName:undefined});continue;}
  const groupName=typeof item.name==='string'?item.name:undefined;
  for(const model of asArray(item.models)){const m=record(model);const ref=typeof m.id==='string'?m.id:(typeof m.ref==='string'?m.ref:'');if(ref)result.push({ref,name:text(m.name)||ref,providerName:groupName});}
 }
 return result;
}
export function normalizePermissions(catalog:Object|undefined):PermissionOption[]{
 const options=record(catalog).options;
 return asArray(options).map(entry=>{const item=record(entry);return{value:text(item.value),name:typeof item.name==='string'?item.name:undefined};}).filter(item=>item.value!=='');
}
export function normalizeBots(view:Object|undefined):BotConfig[]{
 const v=record(view);const mains=new Set(asArray(v.mainBotIds).map(x=>String(x)));
 if(typeof v.mainBotId==='string')mains.add(v.mainBotId);
 return asArray(v.bots).map(entry=>{const b=record(entry);return{
  id:text(b.id),name:text(b.name),role:typeof b.role==='string'?b.role:undefined,
  instructions:typeof b.instructions==='string'?b.instructions:undefined,
  model:typeof b.model==='string'?b.model:undefined,effort:typeof b.effort==='string'?b.effort:undefined,
  permission:typeof b.permission==='string'?b.permission:undefined,workDir:typeof b.workDir==='string'?b.workDir:undefined,
  main:mains.has(text(b.id)),private:b.private===true,
  capabilities:asArray(b.capabilities).map(value=>String(value)).filter(value=>value!==''),
 };}).filter(bot=>bot.id!=='');
}
export function normalizeMemory(value:Object|undefined):{entries:MemoryRow[];summary:string}{
 const v=record(value);const entries=asArray(v.entries).map(entry=>{const e=record(entry);return{scope:text(e.scope),topic:typeof e.topic==='string'?e.topic:undefined,text:text(e.text)};}).filter(e=>e.text!=='');
 const summary=record(v.summary);return{entries,summary:text(summary.text)};
}
export function normalizeSchedules(value:Object|undefined):{available:boolean;tasks:ScheduleRow[]}{
 const v=record(value);return{available:v.available===true,tasks:asArray(v.tasks).map(entry=>{const t=record(entry);return{id:text(t.id),sessionId:text(t.sessionId),title:text(t.title),prompt:text(t.prompt),kind:text(t.kind),scheduledAt:typeof t.scheduledAt==='string'?t.scheduledAt:undefined,time:typeof t.time==='string'?t.time:undefined,timeZone:typeof t.timeZone==='string'?t.timeZone:undefined,botId:typeof t.botId==='string'?t.botId:undefined,roomId:typeof t.roomId==='string'?t.roomId:undefined,status:typeof t.status==='string'?t.status:undefined};}).filter(t=>t.id!=='')};
}
export function normalizeSecrets(value:Object|undefined):SecretRow[]{
 const list=Array.isArray(value)?value:asArray(record(value).items);
 return list.map(entry=>{const s=record(entry);return{name:text(s.name),scope:s.scope};}).filter(s=>s.name!=='');
}
export function normalizeConnectors(value:Object|undefined):ConnectorRow[]{
 const holder=record(value);
 const list=Array.isArray(value)?value:(asArray(holder.connectors).length>0?asArray(holder.connectors):asArray(holder.items));
 return list.map(entry=>{const c=record(entry);const state=text(c.state)||text(c.status);const auth=record(c.auth);const client=record(auth.client);const kind=text(auth.kind);const connected=c.connected===true||state==='ready'||state==='connected'||state==='ok';return{id:text(c.id),name:text(c.name)||text(c.id),connected,state:state||(connected?'ready':'off'),authKind:kind,hasClient:text(client.id)!=='',tokenOk:auth.token===true,account:typeof c.account==='string'?c.account:null,error:typeof c.error==='string'?c.error:null};}).filter(c=>c.id!=='');
}
export function normalizeCapabilities(value:Object|undefined):CapabilityRow[]{
 return asArray(value).map(entry=>{const c=record(entry);return{name:text(c.name),kind:typeof c.kind==='string'?c.kind:undefined,description:typeof c.description==='string'?c.description:undefined};}).filter(c=>c.name!=='');
}
export function normalizeGroups(view:Object|undefined):GroupRow[]{
 const v=record(view);const names=new Map<string,string>();
 for(const entry of asArray(v.bots)){const b=record(entry);const id=text(b.id);if(id!=='')names.set(id,text(b.name)||id);}
 return asArray(v.rooms).map(entry=>{
  const r=record(entry);const members=asArray(r.members).map(value=>String(value));
  return {id:text(r.id),name:text(r.name)||text(r.id),members,memberNames:members.map(id=>names.get(id)??id),admin:typeof r.admin==='string'?r.admin:undefined};
 }).filter(room=>room.id!=='');
}
/** The `usage` endpoint returns rows as [hour, ownerIndex, modelIndex, kindIndex, input, cacheRead, cacheWrite, output, calls]. */
export function normalizeUsageView(value:Object|undefined):UsageView{
 const v=record(value);
 const owners=asArray(v.owners).map(entry=>{const o=record(entry);return{key:text(o.key),id:typeof o.id==='string'?o.id:undefined,name:typeof o.name==='string'?o.name:undefined,kind:text(o.kind)||'other',deleted:o.deleted===true};}).filter(o=>o.key!=='');
 const models=asArray(v.models).map(entry=>{const m=record(entry);return{key:text(m.key),name:text(m.name)||text(m.key),provider:typeof m.provider==='string'?m.provider:undefined,providerName:typeof m.providerName==='string'?m.providerName:undefined};}).filter(m=>m.key!=='');
 const kinds=asArray(v.kinds).map(k=>String(k));
 const rows:UsageRow[]=[];
 for(const entry of asArray(v.rows)){
  if(!Array.isArray(entry)||entry.length<9)continue;
  const row:UsageRow=[String(entry[0]??''),num(entry[1]),num(entry[2]),num(entry[3]),num(entry[4]),num(entry[5]),num(entry[6]),num(entry[7]),num(entry[8])];
  if(row[0]!=='')rows.push(row);
 }
 let now=text(v.now);
 if(now===''){const d=new Date();now=d.toISOString().slice(0,13).replace('T',' ');}
 return {now,scanning:v.scanning===true,owners,models,kinds,rows};
}
export function usageRangeById(id:string){for(const range of ranges)if(range.id===id)return range;return ranges[1];}
export function computeUsagePage(view:UsageView|null,rangeId:string,ownerKey:string,modelKey:string,from:string,to:string):UsagePageData{
 const page=initialUsagePage();
 page.loaded=view!==null;page.rangeId=rangeId;page.scanning=view?.scanning===true;
 if(view===null)return page;
 let range=ranges[1];
 if(rangeId==='custom')range=customRange(from,to);
 else range=usageRangeById(rangeId);
 const summary=summarizeUsage(view,range,ownerKey,modelKey);
 page.total=summary.total;page.previous=summary.previous;page.from=summary.from;page.to=summary.to;
 const top=Math.max(1,...summary.buckets.map(b=>b.sum.total));page.maxTotal=top;
 page.buckets=summary.buckets.map(b=>({key:b.key,total:b.sum.total,input:b.sum.input,output:b.sum.output,calls:b.sum.calls,ratio:b.sum.total/top}));
 const total=summary.total.total||1;
 const ownerRows:UsageRankRow[]=[];
 summary.owners.forEach((sum,index)=>{const owner=view.owners[index];const key=owner?.key??'';if(key==='')return;ownerRows.push({key,name:owner.name||(owner.kind==='room'?'Group chat':owner.kind==='agent'?'DSH Agent':'Other'),total:sum.total,calls:sum.calls,share:sum.total/total,deleted:owner.deleted===true});});
 ownerRows.sort((a,b)=>b.total-a.total);page.owners=ownerRows;
 const modelRows:UsageRankRow[]=[];
 summary.models.forEach((sum,index)=>{const model=view.models[index];const key=model?.key??'';if(key==='')return;modelRows.push({key,name:model.name||key,total:sum.total,calls:sum.calls,share:sum.total/total,deleted:false});});
 modelRows.sort((a,b)=>b.total-a.total);page.models=modelRows;
 return page;
}

/** Build only the fields the user actually changed, so an update never clears untouched settings. */
export function cloneBot(b:BotConfig):BotConfig{return{id:b.id,name:b.name,role:b.role,instructions:b.instructions,model:b.model,effort:b.effort,permission:b.permission,workDir:b.workDir,main:b.main,private:b.private,capabilities:b.capabilities.slice()};}
export function isCapabilityAttached(bot:BotConfig|undefined,name:string):boolean{return Boolean(bot&&bot.capabilities.includes(name));}
export function botPatch(original:BotConfig, draft:BotConfig):Record<string,Object>{
 const patch:Record<string,Object>={id:original.id};
 const assign=(key:keyof BotConfig,value:Object)=>{patch[key as string]=value;};
 if(draft.name!==original.name)assign('name',draft.name.trim());
 if((draft.role??'')!==(original.role??''))assign('role',draft.role??'');
 if((draft.instructions??'')!==(original.instructions??''))assign('instructions',draft.instructions??'');
 if((draft.model??'')!==(original.model??''))assign('model',draft.model??'');
 if((draft.effort??'')!==(original.effort??''))assign('effort',draft.effort?draft.effort:null);
 if((draft.permission??'')!==(original.permission??''))assign('permission',draft.permission?draft.permission:null);
 if(Boolean(draft.private)!==Boolean(original.private))assign('private',draft.private===true);
 return patch;
}
export function validateBotDraft(draft:BotConfig):string|undefined{
 if(!draft.name.trim())return '给 Bot 起一个名字。';
 if(draft.name.trim().length>60)return '名字请控制在 60 个字符以内。';
 if((draft.instructions??'').length>20000)return '指令过长，请精简到 20000 字符以内。';
 return undefined;
}

export class SettingsModel {
 state=initialSettings();
 private api:SettingsApi|undefined;
 constructor(private update:()=>void){}
 snapshot():SettingsState{return{...this.state,bots:this.state.bots.slice(),groups:this.state.groups.slice(),models:this.state.models.slice(),memory:this.state.memory.slice(),schedules:this.state.schedules.slice(),secrets:this.state.secrets.slice(),connectors:this.state.connectors.slice(),capabilities:this.state.capabilities.slice()};}
 configure(api:SettingsApi):void{this.api=api;}
 private emit():void{this.update();}
 private fail(error:Object):void{this.state.error=error instanceof Error?error.message:'设置加载失败';this.emit();}
 async load():Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{
   const view=await this.api.call<Object>('state',{avatars:'ref'});
   const v=record(view);
   this.state.bots=normalizeBots(v);this.state.groups=normalizeGroups(v);this.state.models=normalizeModels(v.models);this.state.permissions=normalizePermissions(v.permissions);
   this.state.secrets=normalizeSecrets(v.secrets);this.state.connectors=normalizeConnectors(v.connectors);this.state.capabilities=normalizeCapabilities(v.capabilities);
   this.state.enterMode=normalizeEnterMode(v.prefs);this.state.notice='';
  }catch(error){this.fail(error);}
  finally{this.state.loading=false;this.emit();}
 }
 async saveBot(draft:BotConfig):Promise<boolean>{
  if(!this.api)return false;
  const invalid=validateBotDraft(draft);if(invalid){this.state.error=invalid;this.emit();return false;}
  const original=this.state.bots.find(bot=>bot.id===draft.id);if(!original){this.state.error='找不到这个 Bot';this.emit();return false;}
  const patch=botPatch(original,draft);
  if(Object.keys(patch).length===1){this.state.notice='没有需要保存的修改';this.emit();return true;}
  this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('update-bot',patch);await this.load();this.state.notice='已保存';return true;}
  catch(error){this.fail(error);return false;}
  finally{this.state.loading=false;this.emit();}
 }
 async setMain(id:string,main:boolean):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('set-main',{id,main});await this.load();this.state.notice=main?'已设为主 Bot':'已取消主 Bot';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async duplicate(id:string):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{const created=await this.api.call<Object>('duplicate-bot',{id});await this.load();this.state.notice='已复制 Bot';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async remove(id:string):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('delete-bot',{id});await this.load();this.state.notice='已删除 Bot';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 /** Enter-to-send is a phone-local preference in Android 0.4.7; the host only has a boolean, so keep it local. */
 setEnterToSend(mode:string):void{
  if(!['follow','send','newline'].includes(mode)){this.state.error='无效的发送方式';this.emit();return;}
  this.state.enterMode=mode;this.state.notice='已更新发送方式';this.emit();
 }
 async createBot(name:string,model:string,color?:string,shape?:string,role?:string,instructions?:string):Promise<string|undefined>{
  if(!this.api)return undefined;
  if(!name.trim()){this.state.error='给新 Bot 起一个名字';this.emit();return undefined;}
  if(name.trim().length>40){this.state.error='名字请控制在 40 个字符以内';this.emit();return undefined;}
  this.state.loading=true;this.state.error='';this.emit();
  try{
   const payload:Record<string,Object>={name:name.trim(),role:role??'',instructions:instructions??''};
   if(model)payload.model=model;
   if(color)payload.color=color;
   if(shape)payload.avatar={shape};
   const created=await this.api.call<Object>('create-bot',payload);
   await this.load();this.state.notice='已新建 Bot';
   return text(record(created).id)||undefined;
  }catch(error){this.fail(error);return undefined;}finally{this.state.loading=false;this.emit();}
 }
 async createRoom(name:string,members:string[],admin?:string):Promise<string|undefined>{
  if(!this.api)return undefined;
  if(members.length<2){this.state.error='群聊至少需要两个 Bot 成员';this.emit();return undefined;}
  if(!admin||!members.includes(admin)){this.state.error='请选择一位管理员和至少一个其他 Bot。';this.emit();return undefined;}
  this.state.loading=true;this.state.error='';this.emit();
  try{
   const ordered=[admin].concat(members.filter(id=>id!==admin));
   const payload:Record<string,Object>={members:ordered,greet:true,name:name.trim()?name.trim():undefined,admin};
   const created=await this.api.call<Object>('create-room',payload);
   await this.load();this.state.notice='已新建群聊';
   return text(record(created).id)||undefined;
  }catch(error){this.fail(error);return undefined;}finally{this.state.loading=false;this.emit();}
 }
 async loadMemory(botId:string):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{const result=normalizeMemory(await this.api.call<Object>('memory-view',{botId,summarize:false}));this.state.memory=result.entries;this.state.memorySummary=result.summary;}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async askMemory(botId:string,text:string):Promise<void>{
  if(!this.api||!text.trim())return;this.state.loading=true;this.state.error='';this.emit();
  try{const reply=await this.api.call<Object>('memory-ask',{botId,text:text.trim()});const r=record(reply);const view=normalizeMemory(r.view);this.state.memory=view.entries;this.state.memorySummary=view.summary;this.state.notice=typeof r.reply==='string'?r.reply:'已更新记忆';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async forgetMemory(botId:string,row:MemoryRow):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{const result=normalizeMemory(await this.api.call<Object>('memory-forget',{botId,scope:row.scope,topic:row.topic,text:row.text}));this.state.memory=result.entries;this.state.memorySummary=result.summary;this.state.notice='已移除记忆';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async loadSchedules():Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{const result=normalizeSchedules(await this.api.call<Object>('schedules'));this.state.schedules=result.tasks;this.state.schedulesAvailable=result.available;}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async createSchedule(target:string,title:string,prompt:string,when:ScheduleWhen):Promise<boolean>{
  if(!this.api)return false;
  if(!target){this.state.error='先选择一个 Bot 或群聊';this.emit();return false;}
  if(!title.trim()){this.state.error='给任务起一个名字';this.emit();return false;}
  if(!prompt.trim()){this.state.error='写下要让 Bot 做的事';this.emit();return false;}
  this.state.loading=true;this.state.error='';this.emit();
  try{const result=normalizeSchedules(await this.api.call<Object>('schedule-create',{target,title:title.trim(),prompt:prompt.trim(),when}));this.state.schedules=result.tasks;this.state.schedulesAvailable=result.available;this.state.notice='已创建任务';return true;}
  catch(error){this.fail(error);return false;}finally{this.state.loading=false;this.emit();}
 }
 async deleteSchedule(task:ScheduleRow):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{const result=normalizeSchedules(await this.api.call<Object>('schedule-delete',{sessionId:task.sessionId,id:task.id}));this.state.schedules=result.tasks;this.state.notice='已删除任务';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async loadUsage(botId?:string):Promise<void>{
  if(!this.api)return;
  this.state.loading=true;this.state.error='';this.emit();
  try{
   const raw=await this.api.call<Object>('usage',{timeZone:localZone()});
   this.usageView=normalizeUsageView(raw);
   this.recomputeUsage();
   this.state.notice='';
  }
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 private usageView:UsageView|null=null;
 private recomputeUsage():void{
  try{this.state.usage=computeUsagePage(this.usageView,this.state.usageRangeId,this.state.usageOwnerKey,this.state.usageModelKey,this.state.usageFrom,this.state.usageTo);}
  catch(error){this.state.usage=initialUsagePage();this.state.error=error instanceof Error?error.message:'无法计算用量';}
 }
 chooseUsageRange(id:string):void{
  if(id==='custom'){this.state.usageRangeId='custom';return;}
  this.state.usageRangeId=usageRangeById(id).id;this.recomputeUsage();this.emit();
 }
 applyUsageCustom(from:string,to:string):string{
  try{const range=customRange(from.trim(),to.trim());this.state.usageRangeId='custom';this.state.usageFrom=range.from??'';this.state.usageTo=range.to??'';this.recomputeUsage();this.emit();return '';}
  catch(error){const message=error instanceof Error?error.message:'日期范围无效';this.state.error=message;this.emit();return message;}
 }
 setUsageOwner(key:string):void{this.state.usageOwnerKey=key;this.recomputeUsage();this.emit();}
 setUsageModel(key:string):void{this.state.usageModelKey=key;this.recomputeUsage();this.emit();}
 async loadDiagnostics():Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{
   const body:Record<string,Object>={client:{surface:'DS Bot HarmonyOS',language:'zh-CN',userAgent:'HarmonyOS'},clientErrors:[]};
   const report=record(await this.api.call<Object>('diagnostics',body));
   this.state.diagnosticsMarkdown=text(report.markdown);this.state.diagnosticsTotal=num(report.total);this.state.notice='';
  }catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async clearDiagnostics():Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('diagnostics-clear',{});this.state.diagnosticsMarkdown='';this.state.diagnosticsTotal=0;this.state.notice='已清除电脑端诊断日志';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async setSecret(name:string,value:string):Promise<boolean>{
  if(!this.api)return false;
  if(!/^[A-Z][A-Z0-9_]{0,63}$/.test(name.trim())){this.state.error='密钥名需为大写字母、数字或下划线';this.emit();return false;}
  if(!value){this.state.error='请输入密钥值';this.emit();return false;}
  this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('secret-set',{name:name.trim(),value});await this.load();this.state.notice='密钥已保存';return true;}
  catch(error){this.fail(error);return false;}finally{this.state.loading=false;this.emit();}
 }
 async deleteSecret(name:string):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('secret-delete',{name});await this.load();this.state.notice='密钥已删除';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async connector(id:string,action:string,extra?:Record<string,string>):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  const payload:Record<string,string>={id};if(extra){const keys=Object.keys(extra);for(let i=0;i<keys.length;i++)payload[keys[i]]=extra[keys[i]];}try{await this.api.call('connector-'+action,payload);await this.load();this.state.notice='已更新连接';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async deleteRoom(id:string):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('delete-room',{id});await this.load();this.state.notice='已删除群聊';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async toggleCapability(botId:string,name:string,attached:boolean):Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{await this.api.call('bot-capability',{botId,name,attached});await this.load();this.state.notice=attached?'已附加能力':'已移除能力';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
 async checkUpdates():Promise<void>{
  if(!this.api)return;this.state.loading=true;this.state.error='';this.emit();
  try{const value=record(await this.api.call<Object>('update-check'));const update=record(value.update);this.state.updateAvailable=update.available===true;this.state.updateVersion=text(update.version);this.state.notice=this.state.updateAvailable?('有新版本 '+this.state.updateVersion):'已是最新版本';}
  catch(error){this.fail(error);}finally{this.state.loading=false;this.emit();}
 }
}
