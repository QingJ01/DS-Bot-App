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
export function rowText(item:RelayChatItem):string{
 if(item.text)return item.text;
 if(item.texts?.length)return item.texts.join('\n\n');
 if(item.tools?.length)return item.tools.map(tool=>tool.label??tool.name).join('\n');
 return item.name??item.event??'';
}
export function lastMessageSignature(items:RelayChatItem[]):string{
 const last=items[items.length-1];return last?chatItemKey(last,items.length-1)+':'+rowText(last):'';
}
