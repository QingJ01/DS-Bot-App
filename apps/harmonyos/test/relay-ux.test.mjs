import test from 'node:test';
import assert from 'node:assert/strict';
import {RelayAppModel,visibleConversations,mergeChatItems} from '../.relay-test/phone.mjs';
const team={bots:[{id:'b1',name:'Chief',role:'Main',sessionId:'s1',preview:'Latest reply'},{id:'b2',name:'Writer',sessionId:'s2'}],rooms:[{id:'r1',name:'Group'}],mainBotIds:['b1']};
function fixture(saved=true){
 let pending,drafts={};const calls=[],snapshots=[];
 const store={identity:async()=>saved?{deviceId:'phone'}:undefined,saveIdentity:async()=>{},host:async()=>saved?{hostDeviceId:'host',server:'wss://relay.example/v1/link',hostKey:'synthetic',name:'Desk'}:undefined,saveHost:async()=>{},pending:async()=>pending,savePending:async value=>{pending=value?structuredClone(value):undefined;},drafts:async()=>structuredClone(drafts),saveDrafts:async value=>{drafts=structuredClone(value);}};
 const connection={onClose:()=>()=>{},onEvent:()=>()=>{},close:async()=>{},connect:async()=>({api:1}),call:async(endpoint,payload)=>{calls.push([endpoint,structuredClone(payload)]);if(endpoint==='state')return structuredClone(team);if(endpoint==='chat'||endpoint==='room-chat')return{sessionId:payload.botId==='b2'?'s2':'s1',items:[],cursor:null};return true;}};
 let model;model=new RelayAppModel(connection,store,()=> 'stable-request',()=>{snapshots.push(model.snapshot());});
 return{model,connection,store,calls,snapshots,get pending(){return pending;}};
}
async function connected(t){const f=fixture();await f.model.init();t.after(()=>f.model.dispose());return f;}
test('fresh startup publishes ready even without a stored computer',async t=>{const f=fixture(false);t.after(()=>f.model.dispose());await f.model.init();assert.equal(f.snapshots.at(-1).ready,true);assert.equal(f.model.state.screen,'home');});
test('Android-style conversation order, type filter and search use real metadata without mutating state',()=>{
 const input=[{id:'recent',kind:'bot',name:'Recent',lastAt:100},{id:'pinned',kind:'room',name:'Team',pinned:true,lastAt:1},{id:'main',kind:'bot',name:'Chief',main:true,lastAt:0}];
 assert.deepEqual(visibleConversations(input,'').map(x=>x.id),['main','pinned','recent']);assert.deepEqual(visibleConversations(input,'team','room').map(x=>x.id),['pinned']);assert.deepEqual(input.map(x=>x.id),['recent','pinned','main']);
});
test('back and conversation switches retain independent drafts and restore encrypted-store drafts on restart',async t=>{
 const f=await connected(t);await f.model.select(f.model.state.conversations[0]);f.model.setDraft('Chief draft');f.model.showHome();assert.equal(f.model.state.screen,'home');
 await f.model.select(f.model.state.conversations[1]);assert.equal(f.model.state.draft,'');f.model.setDraft('Writer draft');
 await f.model.select(f.model.state.conversations[0]);assert.equal(f.model.state.draft,'Chief draft');await f.model.flushDrafts();
 const reopened=new RelayAppModel(f.connection,f.store,()=> 'unused',()=>{});t.after(()=>reopened.dispose());await reopened.init();await reopened.select(reopened.state.conversations[1]);assert.equal(reopened.state.draft,'Writer draft');
 assert.equal(f.calls.some(x=>x[0]==='send'),false);
});
test('silent feed refresh leaves the composer editable and keeps text entered while reading host state',async t=>{
 const f=await connected(t);await f.model.select(f.model.state.conversations[0]);let resolve;
 const state=new Promise(r=>resolve=r),original=f.connection.call;f.connection.call=(endpoint,payload)=>endpoint==='state'?state:original(endpoint,payload);
 const refreshing=f.model.refresh(true);assert.equal(f.model.state.busy,false);assert.equal(f.model.state.refreshing,true);f.model.setDraft('Typed during refresh');resolve(structuredClone(team));await refreshing;
 assert.equal(f.model.state.draft,'Typed during refresh');assert.equal(f.model.state.refreshing,false);assert.equal(f.calls.some(x=>x[0]==='send'),false);
});
test('navigation with an uncertain send never turns another draft into a new request or changes its owner',async t=>{
 const f=await connected(t);await f.model.select(f.model.state.conversations[0]);f.model.setDraft('Original');const original=f.connection.call;let fail=true;
 f.connection.call=async(endpoint,payload)=>{if(endpoint==='send'){f.calls.push([endpoint,structuredClone(payload)]);if(fail)throw new Error('Lost reply');return true;}return original(endpoint,payload);};
 await f.model.send();const record=structuredClone(f.pending);f.model.showHome();await f.model.select(f.model.state.conversations[1]);f.model.setDraft('Other draft');await f.model.send();assert.equal(f.calls.filter(x=>x[0]==='send').length,1);
 await f.model.openPending();assert.equal(f.model.state.draft,'Original');assert.equal(f.model.state.pendingForCurrent,true);fail=false;await f.model.retry();
 const payload=f.calls.filter(x=>x[0]==='send').at(-1)[1];assert.deepEqual(payload,{sessionId:record.sessionId,text:record.text,requestId:record.requestId});
 await f.model.select(f.model.state.conversations[1]);assert.equal(f.model.state.draft,'Other draft');
});
test('new head refresh preserves loaded earlier history and updates overlapping rows by stable identity',async t=>{
 const f=await connected(t);const row=(seq,text)=>({kind:'bot',seq,text,sessionId:'s1',time:seq});let head=[row(3,'three'),row(4,'four')];const original=f.connection.call;
 f.connection.call=async(endpoint,payload)=>endpoint==='chat'?{sessionId:'s1',items:payload.cursor?[row(1,'one'),row(2,'two')]:head,cursor:payload.cursor?null:{before:3}}:original(endpoint,payload);
 await f.model.select(f.model.state.conversations[0]);await f.model.older();head=[row(4,'updated four'),row(5,'five')];await f.model.refresh(true);
 assert.deepEqual(f.model.state.items.map(x=>x.seq),[1,2,3,4,5]);assert.equal(f.model.state.items[3].text,'updated four');
 assert.equal(mergeChatItems([row(1,'old')],[row(1,'new')]).length,1);
});
