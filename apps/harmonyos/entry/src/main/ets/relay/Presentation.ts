import type { RelayConversation, RelayChatItem, RelayImageRef } from './RelayAppModel';

export interface PhonePalette {
 main:string; sidebar:string; card:string; bubble:string; ink:string; secondary:string; muted:string;
 user:string; userInk:string; accent:string; accentInk:string; line:string; hover:string; danger:string; green:string;
}
/** The native projection of the repository's DeepSeek light/dark mobile palette. */
export function phonePalette(dark=false):PhonePalette {
 return dark?{main:'#141414',sidebar:'#1b1b1b',card:'#1f1f1f',bubble:'#262626',ink:'#f2f2f2',secondary:'#99f2f2f2',muted:'#5cf2f2f2',user:'#f2f2f2',userInk:'#141414',accent:'#3964fe',accentInk:'#ffffff',line:'#26f2f2f2',hover:'#171f1f1f',danger:'#ff7070',green:'#00c972'}:
 {main:'#fcfcfc',sidebar:'#f7f7f7',card:'#ffffff',bubble:'#eeeeee',ink:'#141414',secondary:'#99141414',muted:'#5c141414',user:'#070707',userInk:'#fcfcfc',accent:'#3964fe',accentInk:'#ffffff',line:'#1f141414',hover:'#17777777',danger:'#e02135',green:'#00a35c'};
}
export function visibleConversations(list:RelayConversation[],query:string,kind='all'):RelayConversation[]{
 const needle=query.trim().toLocaleLowerCase();
 return list.filter(item=>(kind==='all'||item.kind===kind)&&(!needle||[item.name,item.role??'',item.preview??''].some(text=>text.toLocaleLowerCase().includes(needle))))
  .slice().sort((a,b)=>Number(Boolean(b.main))-Number(Boolean(a.main))||Number(Boolean(b.pinned))-Number(Boolean(a.pinned))||(b.lastAt??0)-(a.lastAt??0));
}
export function conversationKey(item:RelayConversation):string{return item.kind+':'+item.id;}
export function initials(name:string):string{return Array.from(name.trim()).slice(0,1).join('').toLocaleUpperCase()||'·';}
/** The fixed home entry always renders, with its pending count even when that count is zero. */
export function needsEntryText(template:string,count:number):string{return template.replace('{n}',String(Math.max(0,count)));}
export function conversationPreview(item:RelayConversation):string {
 if(item.working)return item.kind==='room'?'成员正在协作…':'正在工作…';
 return (item.preview||item.role||(item.kind==='room'?'群聊':'开始对话')).replace(/\s+/g,' ').slice(0,120);
}
export function conversationTime(at?:number,now=Date.now()):string {
 if(!at||!Number.isFinite(at))return '';
 const date=new Date(at),today=new Date(now);
 return date.toDateString()===today.toDateString()?String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0'):(date.getMonth()+1)+'/'+date.getDate();
}
export function chatItemKey(item:RelayChatItem,index:number):string{
 return item.id?item.kind+':'+item.id:item.kind+':'+(item.sessionId??'')+':'+(item.seq??item.time??item.turn??index);
}
export function itemImages(item:RelayChatItem):RelayImageRef[]{return item.imageRefs??[];}
export function mergeChatItems(previous:RelayChatItem[],incoming:RelayChatItem[]):RelayChatItem[]{
 const result=previous.slice(),index=new Map<string,number>();
 result.forEach((item,i)=>index.set(chatItemKey(item,i),i));
 for(const item of incoming){const key=chatItemKey(item,result.length),at=index.get(key);if(at===undefined){index.set(key,result.length);result.push(item);}else result[at]=item;}
 return result.sort((a,b)=>a.sessionId===b.sessionId&&a.seq!==undefined&&b.seq!==undefined?a.seq-b.seq:(a.time??0)-(b.time??0));
}
/** Prefixes shared with the desktop client's EventLine (ds-bot client.js). */
export function eventPrefix(role:string|undefined,zh:boolean):string {
 switch(role??''){
  case 'stopped':return zh?'叫停者：':'Stopped by';
  case 'cancelled':return zh?'已由以下成员取消：':'Cancelled by';
  case 'note':return zh?'静默留言来自':'Note from';
  case 'ask_back':return zh?'追问来自':'Question from';
  case 'answer':return zh?'答复来自':'Answer from';
  case 'reply':return zh?'收到回复：':'Reply from';
  case 'schedule':return zh?'例行任务开始':'Routine started';
  default:return zh?'收到消息：':'Message from';
 }
}
function roomEventLabel(event:string|undefined,zh:boolean):string {
 switch(event??''){
  case 'done':return zh?'已完成':'Done';
  case 'stopped':return zh?'已停止':'Stopped';
  case 'working':return zh?'开始工作':'Working';
  case 'approval':return zh?'需要审批':'Needs approval';
  case 'failed':return zh?'失败':'Failed';
  case 'missed':return zh?'未送达':'Missed';
  case 'lookup':return zh?'查找中':'Looking up';
  case 'resumed':return zh?'已恢复':'Resumed';
  case 'cut':return zh?'已中断':'Cut short';
  default:return '';
 }
}
/** Desktop EventLine semantics: localized prefix plus the sending Bot's name; never a bare name bubble. */
export function eventLineText(item:RelayChatItem,zh:boolean,nameOf?:(item:RelayChatItem)=>string):string {
 if(item.role==='schedule'){
  const body=(item.text??'').trim();
  return body===''?eventPrefix('schedule',zh):eventPrefix('schedule',zh)+' · '+body;
 }
 if(item.role!==undefined&&item.role!==''){
  const resolved=nameOf?nameOf(item):'';
  const name=resolved!==''?resolved:(item.name??item.botId??'');
  return name===''?eventPrefix(item.role,zh):eventPrefix(item.role,zh)+' '+name;
 }
 const label=roomEventLabel(item.event,zh);
 const who=(item.name??'').trim();
 const extra=(item.text??'').trim();
 if(label!=='')return [who,label,extra].filter(part=>part!=='').join(' · ');
 if(extra!=='')return extra;
 if(who!=='')return who;
 return zh?'系统事件':'System event';
}
/** Kinds that render as a muted system line, never as an empty chat bubble. */
export function isSystemChatItem(item:RelayChatItem):boolean {
 const kind=item.kind;
 if(kind==='event'||kind==='divider'||kind==='view'||kind==='closed'||kind==='deliverables'||kind==='relay')return true;
 if(kind==='answer')return (item.text??'').trim()===''&&(item.texts??[]).length===0;
 if(kind==='steps')return false;
 if(kind==='user'||kind==='post'||kind==='bot'){
  if((item.text??'').trim()!==''||(item.texts??[]).length>0||itemImages(item).length>0)return false;
  if(kind==='bot'&&((item.tools??[]).length>0||(item.files??[]).length>0))return false;
  return true;
 }
 return rowText(item).trim()==='';
}
export function systemLineText(item:RelayChatItem,zh:boolean,nameOf?:(item:RelayChatItem)=>string):string {
 const kind=item.kind;
 if(kind==='event')return eventLineText(item,zh,nameOf);
 if(kind==='divider')return (item.text??'').trim()!==''?(item.text as string):'—';
 if(kind==='view'){
  const title=(item.title??'').trim();
  return (zh?'视图：':'View: ')+(title!==''?title:(zh?'交互视图':'Interactive view'));
 }
 if(kind==='closed'){
  const title=(item.title??'').trim();
  const question=(item.question?.question??'').trim();
  const detail=title!==''?title:question;
  return (zh?'已处理：':'Resolved: ')+(detail!==''?detail:(zh?'卡片':'card'));
 }
 if(kind==='deliverables'){
  const names=(item.files??[]).map(file=>(file.name??'').trim()).filter(name=>name!=='');
  return (zh?'交付文件：':'Deliverables: ')+(names.length>0?names.join('、'):(zh?'文件':'files'));
 }
 if(kind==='relay'){
  const text=(item.reply?.text??'').trim();
  if(text!=='')return text;
  const who=(item.reply?.name??item.name??'').trim();
  return (zh?'群聊回复':'Group reply')+(who!==''?' · '+who:'');
 }
 const text=rowText(item).trim();
 if(text!=='')return text;
 return zh?'不支持显示的消息':'Unsupported message';
}
export function rowText(item:RelayChatItem):string{
 if(item.text)return item.text;
 if(item.texts?.length)return item.texts.join('\n\n');
 if(item.tools?.length)return item.tools.map(tool=>tool.label??tool.name).join('\n');
 if(item.files?.length){const names=item.files.map(file=>file.name??'').filter(name=>name!=='');if(names.length>0)return names.join('、');}
 if(item.kind==='event')return eventLineText(item,false);
 if(item.kind==='view')return item.title??'';
 if(item.kind==='closed')return item.title??item.question?.question??'';
 if(item.kind==='deliverables')return (item.files??[]).map(file=>file.name??'').filter(name=>name!=='').join('、');
 if(item.kind==='relay')return item.reply?.text??item.reply?.name??'';
 return '';
}
export function lastMessageSignature(items:RelayChatItem[]):string{
 const last=items[items.length-1];return last?chatItemKey(last,items.length-1)+':'+rowText(last):'';
}
