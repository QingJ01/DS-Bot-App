import { RelayConnection, createRelayIdentity, parsePhoneOffer } from './RelayConnection';
import type { SavedRelayHost, RelayHello } from './RelayConnection';
import type { RelayIdentity } from './native-link';
import type { RelayStateStore, RelayPending } from './RelayStore';
import { conversationKey, mergeChatItems } from './Presentation';
import { connectionErrorCode, LinkRecovery, RecoveryClock, recoveryClock, RecoveryPhase } from './LinkRecovery';
import type { RelayPhoto } from './ImageAttach';
export interface RelayCloudAuth { mode(server:string):Promise<'off'|'optional'|'required'>; token(server:string, force?:boolean):Promise<string|undefined>; clear():Promise<void>; }

export interface RelayConversation {
 id:string; name:string; kind:string; sessionId?:string; preview?:string; role?:string;
 lastAt?:number; pinned?:boolean; main?:boolean; working?:boolean; members?:string[]; agentId?:string;
}
export interface RelayNotice { seq:number; time?:number; kind:string; text?:string; botId?:string; roomId?:string; name?:string; title?:string; sessionId?:string; }
export interface RelayNeed {
 key:string; summary:string; target?:{id:string; kind:'bot'|'room'};
 type?:'approval'|'question'|'view'; id?:string; sessionId?:string; questionId?:string; viewId?:string;
 toolName?:string; reason?:string; input?:string; options?:string[]; multiSelect?:boolean;
}
export interface RelayImageRef { attachmentId:string; mime?:string; name?:string; }
export interface RelayChatQuestion { question?:string; detail?:string; options?:string[]; multiSelect?:boolean; }
export interface RelayChatFile { name?:string; }
export interface RelayChatReply { text?:string; name?:string; kind?:string; }
export interface RelayChatItem { id?:string; kind:string; text?:string; texts?:string[]; time?:number; seq?:number; turn?:number; name?:string; botId?:string; event?:string; sessionId?:string; role?:string; roomId?:string; title?:string; question?:RelayChatQuestion; files?:RelayChatFile[]; reply?:RelayChatReply; tools?:{name:string;label?:string}[]; imageRefs?:RelayImageRef[]; images?:number; }
export interface RelayChatPage { sessionId?:string; items:RelayChatItem[]; cursor?:Object|null; }
export interface RelayViewState {
 ready:boolean; busy:boolean; refreshing:boolean; connected:boolean; running:boolean; reconnecting:boolean; connectionCode:string; connectionStage:string; lastDisconnectCode:string;
 screen:'home'|'chat'; status:string; error:string; hostName:string;
 conversations:RelayConversation[]; selected:RelayConversation|undefined;
 items:RelayChatItem[]; cursor:Object|null; draft:string; pending:boolean; pendingForCurrent:boolean; storageUnreadable:boolean;
 needs:RelayNeed[]; notices:RelayNotice[]; noticeUnread:Record<string,number>; noticeUnreadTotal:number;
}
interface TeamMember { id:string; name:string; sessionId?:string; hidden?:boolean; preview?:string; role?:string; lastAt?:number; pinned?:boolean; members?:string[]; }
interface TeamWork { bots?:Record<string,{roomId?:string}>; rooms?:Record<string,Object[]>; }
interface TeamAgent { id:string; name?:string; sessions?:string[]; pinned?:boolean; hidden?:boolean; }
interface TeamView { bots:TeamMember[]; rooms?:TeamMember[]; agents?:TeamAgent[]; mainBotIds?:string[]; mainBotId?:string; work?:TeamWork; }
export function initialRelayView():RelayViewState{return{ready:false,busy:false,refreshing:false,connected:false,running:false,reconnecting:false,connectionCode:'',connectionStage:'',lastDisconnectCode:'',screen:'home',status:'扫描电脑端「连接 → 手机」的二维码开始配对。',error:'',hostName:'',conversations:[],selected:undefined,items:[],cursor:null,draft:'',pending:false,pendingForCurrent:false,storageUnreadable:false,needs:[],notices:[],noticeUnread:{},noticeUnreadTotal:0};}

function teamRecord(value:Object|undefined):Record<string,Object>{return value&&typeof value==='object'?value as Record<string,Object>:{};}
export function needsFromTeam(value:Object|undefined):RelayNeed[]{
  const team=teamRecord(value);const inbox=teamRecord(team.inbox);const listed=Array.isArray(inbox.items)?inbox.items as Object[]:[];
  const out:RelayNeed[]=[];const seen=new Set<string>();
  listed.forEach(entry=>{const item=teamRecord(entry);const group=String(item.group??'');const id=String(item.id??'');if(!id||(group!=='decide'&&group!=='fix'&&group!=='suggest'))return;const kind=(item.kind==='room'?'room':'bot') as 'bot'|'room';const tid=String(item.botId??item.roomId??item.id);const key='inbox-'+id;if(seen.has(key))return;seen.add(key);out.push({key,summary:String(item.text??item.kind??'待处理'),target:{id:tid,kind}});});
  const questions=teamRecord(team.questions);
  Object.keys(questions).forEach(session=>{const question=teamRecord(questions[session] as Object);const text=String(question.question??question.prompt??question.text??'');if(text){const key='q-'+String(question.id??session);if(seen.has(key))return;seen.add(key);out.push({key,type:'question',id:String(question.id??''),sessionId:String(question.sessionId??session),questionId:String(question.id??''),summary:text,options:Array.isArray(question.options)?question.options.map(value=>String(value)):[],multiSelect:question.multiSelect===true,target:{id:String(question.botId??session),kind:'bot'}});}});
  const approvals=Array.isArray(teamRecord(team.work).approvals)?teamRecord(team.work).approvals as Object[]:[];
  approvals.forEach(entry=>{const approval=teamRecord(entry);if(approval.answerable===false)return;const id=String(approval.id??'');if(!id)return;const key='a-'+id;if(seen.has(key))return;seen.add(key);const parts=[approval.taskTitle,approval.toolName??approval.tool,approval.reason].map(part=>typeof part==='string'?part:'').filter(part=>part!=='');out.push({key,type:'approval',id,summary:parts.join(' · ')||'待审批',toolName:typeof approval.toolName==='string'?approval.toolName:(typeof approval.tool==='string'?approval.tool:''),reason:typeof approval.reason==='string'?approval.reason:'',input:typeof approval.input==='string'?approval.input:'',sessionId:typeof approval.sessionId==='string'?approval.sessionId:'',target:{id:String(approval.botId??approval.roomId??''),kind:approval.roomId?'room':'bot'}});});
  return out;
}
export class RelayAppModel {
 state=initialRelayView();
 private identity:RelayIdentity|undefined;
 private savedHost:SavedRelayHost|undefined;
 private pending:RelayPending|undefined;
 private generation=0;
 private timer:ReturnType<typeof setTimeout>|undefined;
 private draftTimer:ReturnType<typeof setTimeout>|undefined;
 private closed=false;
 private foreground=true;
 private refreshInFlight=false;
 private drafts:Record<string,string>={};
 private draftWrites:Promise<void>=Promise.resolve();
 private history=new Map<string,RelayChatPage>();
 private work:TeamWork={};
 private noticeBoot='';private noticeSeq=0;private noticeRead:Record<string,number>={};
 private recovery:LinkRecovery;
  private cloud:RelayCloudAuth|undefined;
  setCloudAuth(cloud:RelayCloudAuth):void{this.cloud=cloud;}
 constructor(private connection:RelayConnection,private store:RelayStateStore,private requestId:()=>string,private update:()=>void,clock:RecoveryClock=recoveryClock){
  this.recovery=new LinkRecovery({
   canConnect:()=>!this.closed&&this.state.ready&&!this.state.busy&&Boolean(this.savedHost&&this.identity),
   isConnected:()=>this.state.connected&&this.connection.isLive?.()!==false,
   connect:()=>this.restoreSavedConnection(),
   disconnect:async()=>{await this.connection.close();this.state.connected=false;this.state.running=false;},
   canSuspend:()=>!this.state.busy,
   probe:()=>this.connection.probe?.(2500),
   phase:(phase,code)=>this.recoveryPhase(phase,code)
  },clock);
  connection.onClose(()=>{if(!this.closed){this.state.connected=false;this.state.running=false;this.recovery.disconnected(this.connection.closeDiagnostic?.().code||'TRANSPORT_CLOSED');}});
  connection.onEvent(()=>this.scheduleRefresh());
 }
 private recoveryPhase(phase:RecoveryPhase,code:string):void{
  if(this.closed)return;
  this.state.reconnecting=phase==='connecting'||phase==='retrying';this.state.connectionCode=code;if(code)this.state.connectionStage='recovery';
  if(code){const diagnostic=this.connection.closeDiagnostic?.();this.state.lastDisconnectCode=[code,diagnostic?.nativeCode,diagnostic?.closeCode].filter(value=>value!==undefined&&value!=='').join(' / ');}
  if(phase==='online'){this.state.connected=true;this.state.error='';this.state.lastDisconnectCode='';this.state.status='已连接';}
  else{
   this.state.connected=false;this.state.running=false;
   if(phase==='rejected'&&(code==='ACCOUNT_AUTH_REQUIRED'||code==='ACCOUNT_AUTH_INVALID')){this.state.error='用 DS Bot 账号登录此中继';this.state.status='需要 DS Bot 账号';}
    else if(phase==='rejected'){this.state.error='电脑未接受当前配对或身份校验失败，请在连接信息里重新扫码。';this.state.status='需要重新配对';}
   else if(phase==='background')this.state.status='已暂停连接，返回前台后恢复';
   else{this.state.status=code==='HOST_OFFLINE'?'电脑暂时离线，正在等待恢复…':'正在自动恢复连接…';}
  }
  this.emit();
 }
 setForeground(active:boolean,resume=true):void{
  if(this.closed)return;
  this.foreground=active;
  if(!active&&this.timer){clearTimeout(this.timer);this.timer=undefined;}
  const canResume=resume&&this.state.ready&&Boolean(this.savedHost&&this.identity);
  this.recovery.setForeground(active,canResume);
  if(active&&canResume&&this.state.connected)void this.refresh(true);
  if(!active)void this.flushDrafts().catch(()=>{});
 }
 snapshot():RelayViewState{return{...this.state,selected:this.state.selected?{...this.state.selected}:undefined};}
 private emit():void{this.update();}
 private error(error:Object):string{
  const detail=error as {message?:string;code?:number|string};
  const message=typeof detail?.message==='string'?detail.message:'请求未完成';
  return message.replace(/dsbot:\/\/pair\?[^\s]*/gi,'[配对链接已隐藏]')+(detail?.code!==undefined?'（错误码 '+String(detail.code)+'）':'');
 }
 private draftKey(conversation:RelayConversation):string{return JSON.stringify([this.savedHost?.hostDeviceId??'',this.savedHost?.server??'',conversation.kind,conversation.id]);}
 private stashDraft():void {
  if(!this.state.selected)return;
  const key=this.draftKey(this.state.selected);
  if(this.state.draft)this.drafts[key]=this.state.draft;else delete this.drafts[key];
 }
 private syncPending():void {
  this.state.pending=Boolean(this.pending);
  this.state.pendingForCurrent=Boolean(this.pending&&this.state.selected&&this.pending.conversationId===this.state.selected.id&&this.pending.kind===this.state.selected.kind);
 }
 private syncRunning():void {
  const selected=this.state.selected;
  if(!selected||!this.state.connected){this.state.running=false;return;}
  const own=this.work.bots?.[selected.id];
  this.state.running=selected.kind==='room'?(this.work.rooms?.[selected.id]?.length??0)>0:Boolean(own&&!own.roomId);
 }
 async init():Promise<void>{
  let stage='读取手机身份';
  try{
   this.identity=await this.store.identity();
   stage='读取电脑配对';this.savedHost=await this.store.host();
   stage='恢复待确认消息';this.pending=await this.store.pending();
   stage='读取草稿';this.drafts=this.store.drafts?await this.store.drafts():{};
   if(this.closed)return;
   this.state.ready=true;this.syncPending();this.emit();
   if(this.savedHost&&this.identity){this.state.hostName=this.savedHost.name;await this.reconnect();}
  }catch(error){this.state.error=stage+'：'+this.error(error);this.state.status='手机初始化未完成，现有加密数据已保留。';this.state.storageUnreadable=true;this.emit();}
 }
 /** User-confirmed recovery after the device key was replaced: clears only this app's unreadable local records and starts a fresh identity. */
 async resetAndRepair():Promise<void>{
  if(this.closed||this.state.busy)return;
  this.state.busy=true;this.state.error='';this.emit();
  try{
   await this.connection.close();
   if(this.store.resetLocalState)await this.store.resetLocalState();
   this.identity=undefined;this.savedHost=undefined;this.pending=undefined;this.drafts={};this.history.clear();
   this.state=initialRelayView();this.state.ready=true;
   this.identity=createRelayIdentity();await this.store.saveIdentity(this.identity);
   this.state.status='已清除旧的、无法解密的数据。请重新扫描电脑端二维码配对。';
  }catch(error){this.state.error='清除本地数据未完成：'+this.error(error);}
  finally{this.state.busy=false;this.emit();}
 }
 async pair(input:string):Promise<void>{
  if(this.closed||this.state.busy||!this.state.ready)return;
  if(this.pending){this.state.error='仍有未确认消息，请先连接原电脑处理，不要换配对。';this.emit();return;}
  const releaseRecovery=this.recovery.hold();
  this.state.busy=true;this.state.error='';this.state.status='正在验证电脑身份…';this.emit();
  try{
   const offer=parsePhoneOffer(input);
   if(!this.identity){this.identity=createRelayIdentity();await this.store.saveIdentity(this.identity);}
   const host:SavedRelayHost={server:offer.server,hostDeviceId:offer.hostDeviceId,hostKey:offer.hostKey,name:offer.name||'我的电脑'};
   if(this.closed)throw new Error('配对已取消。');
   this.state.connectionStage='websocket';this.emit();await this.connectWithAccount(host,this.identity,offer.code);
   if(this.closed)throw new Error('配对已取消。');
   await this.store.saveHost(host);this.savedHost=host;this.state.hostName=host.name;this.state.connected=true;
   this.state.selected=undefined;this.state.screen='home';this.state.items=[];this.state.draft='';this.history.clear();
   await this.readTeam();await this.readNotices();this.recovery.markOnline();this.state.status='已连接';
  }catch(error){this.state.connected=false;await this.connection.close();this.state.error=this.error(error);this.state.status='配对未完成';}
  finally{releaseRecovery();this.state.busy=false;this.emit();}
 }
 async reconnect():Promise<void>{
  if(this.closed||!this.savedHost||!this.identity)return;
  this.state.error='';await this.recovery.connectNow(true);
 }
 private async connectWithAccount(host:SavedRelayHost,identity:RelayIdentity,pairingCode?:string):Promise<void>{
   const token=await this.accountToken(host.server,false);
   try{await this.openLink(host,identity,pairingCode,token);}
   catch(error){
    const code=connectionErrorCode(error);
    if(code==='ACCOUNT_AUTH_EXPIRED'){const refreshed=await this.accountToken(host.server,true);if(!refreshed)throw Object.assign(new Error('DS Bot account session is invalid.'),{code:'ACCOUNT_AUTH_INVALID'});await this.openLink(host,identity,pairingCode,refreshed);return;}
    if(code==='ACCOUNT_AUTH_INVALID'&&this.cloud)await this.cloud.clear();
    throw error;
   }
  }
  private async openLink(host:SavedRelayHost,identity:RelayIdentity,pairingCode?:string,token?:string):Promise<void>{
    let hello:RelayHello;
    if(token)hello=await this.connection.connect(host,identity,pairingCode,token);
    else if(pairingCode)hello=await this.connection.connect(host,identity,pairingCode);
    else hello=await this.connection.connect(host,identity);
    if(hello)this.captureNoticeCursor(hello);
   }
  private captureNoticeCursor(hello:RelayHello):void{
   if(!hello.boot)return;
   if(hello.boot!==this.noticeBoot){
    this.noticeBoot=hello.boot;this.noticeSeq=typeof hello.seq==='number'?hello.seq:0;this.state.notices=[];this.recomputeNoticeUnread();
   }else if(this.noticeSeq===0&&typeof hello.seq==='number'){this.noticeSeq=hello.seq;}
  }
  private async readNotices():Promise<void>{
   try{
    const body:Record<string,Object>={since:this.noticeSeq};
    if(this.noticeBoot!=='')body.boot=this.noticeBoot;
    const res=await this.connection.call<Object>('notices',body);
    if(!res||typeof res!=='object')return;
    const r=res as Record<string,Object>;
    const boot=typeof r.boot==='string'?r.boot:this.noticeBoot;
    const seq=typeof r.seq==='number'?r.seq:this.noticeSeq;
    const list=Array.isArray(r.notices)?r.notices as Object[]:[];
    const reset=r.reset===true||boot!==this.noticeBoot;
    const merged:RelayNotice[]=[];
    if(!reset)for(const item of this.state.notices)merged.push(item);
    for(const entry of list){
     const o=teamRecord(entry);const sn=typeof o.seq==='number'?o.seq:0;if(sn<=0)continue;
     if(merged.some(n=>n.seq===sn))continue;
     merged.push({seq:sn,time:typeof o.time==='number'?o.time:0,kind:typeof o.kind==='string'?o.kind:'alert',text:typeof o.text==='string'?o.text:'',botId:typeof o.botId==='string'?o.botId:undefined,roomId:typeof o.roomId==='string'?o.roomId:undefined,name:typeof o.name==='string'?o.name:undefined,title:typeof o.title==='string'?o.title:undefined,sessionId:typeof o.sessionId==='string'?o.sessionId:undefined});
    }
    merged.sort((a,b)=>a.seq-b.seq);
    this.noticeBoot=boot;this.noticeSeq=Math.max(this.noticeSeq,seq);
    this.state.notices=merged.slice(-200);
    this.recomputeNoticeUnread();
   }catch{/* older hosts may not expose notices; unread stays empty */}
  }
  private recomputeNoticeUnread():void{
   const counts:Record<string,number>={};let total=0;
   for(const notice of this.state.notices){
    const key=notice.roomId?'room:'+notice.roomId:(notice.botId?'bot:'+notice.botId:'');if(key==='')continue;
    if(notice.seq<=(this.noticeRead[key]??0))continue;
    if(this.state.selected&&conversationKey(this.state.selected)===key)continue;
    counts[key]=(counts[key]??0)+1;total+=1;
   }
   this.state.noticeUnread=counts;this.state.noticeUnreadTotal=total;
  }
   private async accountToken(server:string,force:boolean):Promise<string|undefined>{
   if(!this.cloud)return undefined;
   const mode=await this.cloud.mode(server);
   if(mode==='off')return undefined;
   const token=await this.cloud.token(server,force);
   if(!token&&mode==='required')throw Object.assign(new Error('Sign in with your DS Bot account to use this Relay Server.'),{code:'ACCOUNT_AUTH_REQUIRED'});
   return token;
  }
  private async restoreSavedConnection():Promise<void>{
  const host=this.savedHost,identity=this.identity;
  if(!host||!identity)throw new Error('No saved pairing.');
   this.state.connectionStage='websocket';this.emit();
  await this.connectWithAccount(host,identity);
  if(this.closed){await this.connection.close();return;}
  this.state.connected=true;
  try{
   await this.readTeam();
   await this.readNotices();
   if(this.state.selected&&this.state.screen==='chat')await this.readChat(false);
   if(this.connection.isLive?.()===false)throw Object.assign(new Error('The restored link closed.'),{code:'TRANSPORT_CLOSED'});
   this.state.error='';this.state.lastDisconnectCode='';
  }catch(error){this.state.connected=false;throw error;}
 }
 private async readTeam():Promise<void>{
  const value=await this.connection.call<TeamView>('state',{avatars:'ref'});if(this.closed)return;
  this.work=value.work??{};this.state.needs=needsFromTeam(value);
  const mains=new Set(value.mainBotIds??(value.mainBotId?[value.mainBotId]:[]));
  this.state.conversations=[...(value.bots??[]).filter(bot=>!bot.hidden).map(bot=>({...bot,kind:'bot',sessionId:bot.sessionId??bot.id,main:mains.has(bot.id),working:Boolean(this.work.bots?.[bot.id])})),
   ...(value.rooms??[]).filter(room=>!room.hidden).map(room=>({...room,name:room.name||'群聊',kind:'room',sessionId:room.sessionId??room.id,working:(this.work.rooms?.[room.id]?.length??0)>0}))];
  const agentRows:RelayConversation[]=[];
  for(const agent of (value.agents??[])){
   if(agent.hidden)continue;
   const sessions=agent.sessions??[];const sid=sessions.length>0?sessions[sessions.length-1]:'';
   if(sid==='')continue;
   agentRows.push({id:'agent:'+agent.id+':'+sid,name:agent.name||'DSH Agent',role:'DSH Agent',kind:'agent',sessionId:sid,agentId:agent.id,pinned:agent.pinned===true});
  }
  this.state.conversations=this.state.conversations.concat(agentRows);
  this.recomputeNoticeUnread();
  if(this.state.selected){const updated=this.state.conversations.find(item=>conversationKey(item)===conversationKey(this.state.selected!));if(updated)Object.assign(this.state.selected,updated);}
  this.syncPending();this.syncRunning();
 }
 /** Feed refresh is deliberately independent of foreground busy, so typing and navigation stay usable. */
 async refresh(silent=false):Promise<void>{
  if(this.closed||this.state.busy||!this.state.connected||this.refreshInFlight)return;
  this.refreshInFlight=true;this.state.refreshing=true;if(!silent){this.state.busy=true;this.state.error='';}this.emit();
  try{await this.readTeam();await this.readNotices();if(this.state.selected&&this.state.screen==='chat')await this.readChat(false);this.state.error='';this.state.lastDisconnectCode='';}
  catch(error){if(!this.closed)this.state.error=this.error(error);}
  finally{this.refreshInFlight=false;this.state.refreshing=false;if(!silent)this.state.busy=false;if(!this.closed)this.emit();}
 }
 async select(conversation:RelayConversation):Promise<void>{
  if(this.closed||this.state.busy)return;
  this.stashDraft();this.queueDraftSave();this.generation++;
  this.state.selected=conversation;this.state.screen='chat';
  this.noticeRead[conversationKey(conversation)]=this.noticeSeq;this.recomputeNoticeUnread();
  const cached=this.history.get(conversationKey(conversation));
  this.state.items=cached?.items??[];this.state.cursor=cached?.cursor??null;
  this.syncPending();this.syncRunning();
  this.state.draft=this.state.pendingForCurrent?this.pending!.text:(this.drafts[this.draftKey(conversation)]??'');
  this.state.error='';this.emit();
  if(!this.state.connected)return;
  const generation=this.generation;this.state.busy=true;this.emit();
  try{await this.readChat(false);}catch(error){if(generation===this.generation)this.state.error=this.error(error);}
  finally{if(generation===this.generation){this.state.busy=false;this.emit();}}
 }
 showHome():void{this.stashDraft();this.queueDraftSave();this.generation++;this.state.screen='home';this.state.busy=false;this.emit();}
 async openPending():Promise<void>{
  if(!this.pending)return;
  const original=this.state.conversations.find(item=>item.id===this.pending!.conversationId&&item.kind===this.pending!.kind);
  if(original)await this.select(original);
 }
 private async readChat(older:boolean):Promise<void>{
  const selected=this.state.selected;if(!selected)return;const generation=this.generation;
  let page:RelayChatPage;
  if(selected.kind==='agent'){
   const agentPayload:Record<string,Object>={agentId:selected.agentId??'',steps:true};
   if(older&&this.state.cursor)agentPayload.cursor=this.state.cursor;
   page=await this.connection.call<RelayChatPage>('agent-chat',agentPayload);
  }else{
   const payload:Record<string,Object>={steps:true};payload[selected.kind==='room'?'roomId':'botId']=selected.id;
   if(older&&this.state.cursor)payload.cursor=this.state.cursor;
   page=await this.connection.call<RelayChatPage>(selected.kind==='room'?'room-chat':'chat',payload);
  }
  if(this.closed||generation!==this.generation||this.state.selected!==selected||this.state.screen!=='chat')return;
  const incoming=(page.items??[]).map(item=>({...item,sessionId:item.sessionId??page.sessionId}));
  const cached=this.history.get(conversationKey(selected));
  this.state.items=mergeChatItems(older?incoming:(cached?.items??[]),older?this.state.items:incoming);
  this.state.cursor=page.cursor??null;
  if(page.sessionId)selected.sessionId=page.sessionId;
  this.history.set(conversationKey(selected),{items:this.state.items,cursor:this.state.cursor,sessionId:selected.sessionId});
 }
 async older():Promise<void>{
  if(this.state.busy||!this.state.connected||!this.state.cursor)return;
  const generation=this.generation;this.state.busy=true;this.emit();
  try{await this.readChat(true);}catch(error){if(generation===this.generation)this.state.error=this.error(error);}
  finally{if(generation===this.generation){this.state.busy=false;this.emit();}}
 }
 setDraft(value:string):void{
  if(this.state.pendingForCurrent)return;
  this.state.draft=value;this.stashDraft();this.queueDraftSave();this.emit();
 }
 private queueDraftSave():void{
  if(this.draftTimer)clearTimeout(this.draftTimer);
  this.draftTimer=setTimeout(()=>{this.draftTimer=undefined;void this.flushDrafts().catch(()=>{this.state.error='草稿暂未保存到手机，请先保留未发送内容。';this.emit();});},700);
 }
 async flushDrafts():Promise<void>{
  if(this.draftTimer)clearTimeout(this.draftTimer);this.draftTimer=undefined;
  const snapshot={...this.drafts};
  const write=this.draftWrites.catch(()=>{}).then(async()=>{if(this.store.saveDrafts)await this.store.saveDrafts(snapshot);});
  this.draftWrites=write;await write;
 }
  async send(photos:RelayPhoto[]=[]):Promise<boolean>{
   const text=this.state.draft.trim();if(this.state.busy||!this.state.connected||this.pending||!this.state.selected||(!text&&photos.length===0))return false;
   const selected=this.state.selected;if(!selected.sessionId){this.state.error='请刷新历史后再发送。';this.emit();return false;}
   if(!this.identity||!this.savedHost)return false;
   this.state.busy=true;this.state.error='';this.emit();
   let accepted=false;
   try{
    const images:string[]=[];
    for(let index=0;index<photos.length;index++){
     const photo=photos[index];
     const staged=await this.connection.call<{id?:string}>('stage-image',{mediaType:photo.mediaType,data:photo.data,name:photo.name});
     const id=staged&&typeof staged.id==='string'?staged.id:'';
     if(!id)throw new Error('电脑没有接收这张图片。');
     images.push(id);
    }
    const record:RelayPending={hostDeviceId:this.savedHost.hostDeviceId,server:this.savedHost.server,deviceId:this.identity.deviceId,
     conversationId:selected.id,kind:selected.kind,sessionId:selected.sessionId,requestId:this.requestId(),text:this.state.draft};
    if(images.length>0)record.images=images;
    this.pending=record;this.syncPending();this.emit();accepted=true;
    await this.store.savePending(record);await this.deliverPending();
   }catch(error){this.state.error=this.error(error);this.state.status='发送结果未确认，原始消息已保留。';}
   finally{this.state.busy=false;this.emit();}
   return accepted;
  
}
private async deliverPending():Promise<void>{
  const record=this.pending;if(!record||!this.identity||!this.savedHost)throw new Error('没有待确认的消息。');
  if(record.hostDeviceId!==this.savedHost.hostDeviceId||record.server!==this.savedHost.server||record.deviceId!==this.identity.deviceId)throw new Error('此消息属于之前的配对，不允许重放。');
  const body:Record<string,Object>={sessionId:record.sessionId,text:record.text,requestId:record.requestId};
   if(record.images&&record.images.length>0)body.images=record.images;
   const confirmed=await this.connection.call('send',body);
  if(confirmed!==true)throw new Error('电脑没有确认消息已保存。');
  await this.store.savePending(undefined);this.pending=undefined;this.syncPending();
  const owner={id:record.conversationId,kind:record.kind,name:''};delete this.drafts[this.draftKey(owner)];
  if(this.state.selected&&conversationKey(this.state.selected)===conversationKey(owner))this.state.draft='';
  await this.flushDrafts();this.state.status='已发送';
  if(this.state.screen==='chat')await this.readChat(false);
 }
 async retry():Promise<void>{if(this.state.busy||!this.state.connected||!this.pending)return;this.state.busy=true;this.state.error='';this.emit();try{await this.store.savePending(this.pending);await this.deliverPending();}catch(error){this.state.error=this.error(error);}finally{this.state.busy=false;this.emit();}}
 async stop():Promise<void>{const c=this.state.selected;if(!c||this.state.busy||!this.state.connected)return;this.state.busy=true;this.emit();try{
  if(c.kind==='room')await this.connection.call('stop-room-work',{roomId:c.id});
  else if(c.kind==='agent')await this.connection.call('stop-agent',{agentId:c.agentId??'',sessionId:c.sessionId??''});
  else await this.connection.call('stop-chat',{botId:c.id});
  this.state.status='已请求停止当前工作';
 }catch(error){this.state.error=this.error(error);}finally{this.state.busy=false;this.emit();}}
 async addAgent():Promise<string>{
  if(this.closed||this.state.busy||!this.state.connected)return '';
  this.state.busy=true;this.state.error='';this.emit();
  try{
   const result=await this.connection.call<Object>('add-agent',{});
   const r=teamRecord(result);const id=typeof r.id==='string'?r.id:'';const sessions=Array.isArray(r.sessions)?r.sessions.map(String):[];
   await this.readTeam();
   const conversationId=id!==''&&sessions.length>0?'agent:'+id+':'+sessions[sessions.length-1]:'';
   if(conversationId!==''){const found=this.state.conversations.find(item=>item.id===conversationId);if(found){this.state.busy=false;await this.select(found);}}
   return conversationId;
  }catch(error){this.state.error=this.error(error);return '';}
  finally{this.state.busy=false;this.emit();}
 }
 private scheduleRefresh():void{if(this.closed||!this.foreground||this.timer||!this.state.connected)return;this.timer=setTimeout(()=>{this.timer=undefined;if(this.state.busy||this.refreshInFlight)this.scheduleRefresh();else void this.refresh(true);},500);}
 async dispose():Promise<void>{this.stashDraft();this.closed=true;this.recovery.dispose();this.generation++;if(this.timer)clearTimeout(this.timer);this.timer=undefined;try{await this.flushDrafts();}finally{await this.connection.close();}}
}
