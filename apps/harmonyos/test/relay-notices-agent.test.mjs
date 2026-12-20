import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayAppModel } from '../.relay-test/phone.mjs';

const team={bots:[{id:'b1',name:'Chief',role:'Main',sessionId:'s1'}],rooms:[],mainBotIds:['b1']};

function fixture(){
 const calls=[];let added=false;
 const notices=[{seq:11,time:1,kind:'message',botId:'b1',text:'hello'},{seq:12,time:2,kind:'done',roomId:'r1',text:''}];
 const store={identity:async()=>({deviceId:'phone'}),host:async()=>({hostDeviceId:'host',server:'wss://relay.example/v1/link',hostKey:'x',name:'Desk'}),pending:async()=>undefined,savePending:async()=>{},drafts:async()=>({}),saveDrafts:async()=>{},saveIdentity:async()=>{},saveHost:async()=>{}};
 const connection={onClose:()=>()=>{},onEvent:()=>()=>{},close:async()=>{},connect:async()=>({api:1,boot:'boot-1',seq:10}),call:async(endpoint,payload)=>{
  calls.push([endpoint,payload?structuredClone(payload):payload]);
  if(endpoint==='state')return added?{...team,agents:[{id:'ag1',name:'DSH Agent',sessions:['s9']}]}:structuredClone(team);
  if(endpoint==='notices')return{boot:'boot-1',seq:12,reset:false,notices};
  if(endpoint==='add-agent'){added=true;return{id:'ag1',name:'DSH Agent',sessions:['s9']};}
  if(endpoint==='agent-chat')return{sessionId:'s9',items:[{kind:'assistant',text:'hi from agent',seq:1}],cursor:null};
  if(endpoint==='chat'||endpoint==='room-chat')return{sessionId:'s1',items:[],cursor:null};
  return true;
 }};
 let model;model=new RelayAppModel(connection,store,()=> 'req-1',()=>{});
 return{model,calls};
}

test('notices feed real unread counts and opening a conversation marks its notices read',async t=>{
 const f=fixture();t.after(()=>f.model.dispose());
 await f.model.init();
 const noticeCall=f.calls.find(c=>c[0]==='notices');
 assert.deepEqual(noticeCall[1],{since:10,boot:'boot-1'});
 assert.equal(f.model.state.notices.length,2);
 assert.equal(f.model.state.noticeUnread['bot:b1'],1);
 assert.equal(f.model.state.noticeUnread['room:r1'],1);
 assert.equal(f.model.state.noticeUnreadTotal,2);
 await f.model.select(f.model.state.conversations.find(c=>c.id==='b1'));
 assert.equal(f.model.state.noticeUnread['bot:b1'],undefined);
 assert.equal(f.model.state.noticeUnreadTotal,1);
});

test('add-agent creates a DSH Agent conversation, reads agent-chat and stops via stop-agent',async t=>{
 const f=fixture();t.after(()=>f.model.dispose());
 await f.model.init();
 const id=await f.model.addAgent();
 assert.equal(id,'agent:ag1:s9');
 const agent=f.model.state.conversations.find(c=>c.id==='agent:ag1:s9');
 assert.equal(agent.kind,'agent');
 assert.equal(agent.agentId,'ag1');
 assert.equal(agent.name,'DSH Agent');
 assert.equal(f.model.state.selected.id,'agent:ag1:s9');
 const chat=f.calls.find(c=>c[0]==='agent-chat');
 assert.equal(chat[1].agentId,'ag1');
 assert.equal(f.model.state.items[0].text,'hi from agent');
 await f.model.stop();
 const stop=f.calls.find(c=>c[0]==='stop-agent');
 assert.deepEqual(stop[1],{agentId:'ag1',sessionId:'s9'});
});

test('successful reconnect clears the previous disconnect code and error banner',async t=>{
 const f=fixture();t.after(()=>f.model.dispose());
 await f.model.init();
 f.model.state.error='RPC bot ended because the link closed';
 f.model.state.lastDisconnectCode='HOST_OFFLINE';
 await f.model.refresh(true);
 assert.equal(f.model.state.error,'');
 assert.equal(f.model.state.lastDisconnectCode,'');
});
