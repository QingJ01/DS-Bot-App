import test from 'node:test';
import assert from 'node:assert/strict';
import {RelayAppModel} from '../.relay-test/phone.mjs';

function fixture(){
 const calls=[],writes=[];
 let pending,identity,host;
 const store={identity:async()=>identity,saveIdentity:async value=>{identity=value;writes.push('identity');},host:async()=>host,saveHost:async value=>{host=value;writes.push('host');},pending:async()=>pending,savePending:async value=>{pending=value?structuredClone(value):undefined;writes.push(value?'pending':'cleared');}};
 const connection={onClose:()=>()=>{},onEvent:()=>()=>{},close:async()=>{},connect:async()=>({api:1}),call:async(endpoint,payload)=>{calls.push([endpoint,payload]);if(endpoint==='state')return{bots:[{id:'b1',name:'Bot',sessionId:'s1'}],rooms:[{id:'r1',name:'Room'}]};if(endpoint==='chat'||endpoint==='room-chat')return{items:[],cursor:null,sessionId:endpoint==='chat'?'s1':undefined};if(endpoint==='send')return true;return{};}};
 const model=new RelayAppModel(connection,store,()=> 'original-request',()=>{});
 return{model,store,connection,calls,writes,get pending(){return pending;},setIdentity:value=>{identity=value;},setHost:value=>{host=value;}};
}
async function connectedFixture(){
 const f=fixture();f.setIdentity({deviceId:'phone1'});f.setHost({server:'wss://relay.example/v1/link',hostDeviceId:'host1',hostKey:'test',name:'Desk'});
 await f.model.init();return f;
}
test('new RPC state and history endpoint shapes select the correct Bot and room send target',async()=>{
 const f=await connectedFixture();assert.equal(f.model.state.connected,true);
 const room=f.model.state.conversations.find(x=>x.kind==='room');
 await f.model.select(room);assert.equal(f.calls.at(-1)[0],'room-chat');assert.deepEqual(f.calls.at(-1)[1],{steps:true,roomId:'r1'});
 assert.equal(f.model.state.selected.sessionId,'r1');
});
test('unknown relay send retains the persisted original requestId and a retry never mints a new one',async()=>{
 const f=await connectedFixture();await f.model.select(f.model.state.conversations[0]);f.model.setDraft('Message');
 const original=f.connection.call;let fail=true;
 f.connection.call=async(endpoint,payload)=>{if(endpoint==='send'){f.calls.push([endpoint,structuredClone(payload)]);assert.equal(f.pending.requestId,'original-request');if(fail)throw new Error('Lost acknowledgement');return true;}return original(endpoint,payload);};
 await f.model.send();assert.equal(f.model.state.pending,true);assert.equal(f.model.state.draft,'Message');
 const first=f.calls.filter(x=>x[0]==='send')[0][1];
 fail=false;await f.model.retry();const last=f.calls.filter(x=>x[0]==='send').at(-1)[1];assert.deepEqual(last,first);
 assert.equal(f.model.state.pending,false);assert.equal(f.pending,undefined);assert.equal(f.model.state.draft,'');
 await f.model.dispose();
});
test('a changed pairing owner cannot replay a saved unresolved message',async()=>{
 const f=fixture();f.setIdentity({deviceId:'new-phone'});f.setHost({server:'wss://relay.example/v1/link',hostDeviceId:'host1',hostKey:'test',name:'Desk'});
 await f.store.savePending({hostDeviceId:'host1',deviceId:'old-phone',server:'wss://relay.example/v1/link',requestId:'old-request',conversationId:'b1',kind:'bot',sessionId:'s1',text:'old draft'});
 await f.model.init();await f.model.retry();assert.equal(f.calls.some(x=>x[0]==='send'),false);assert.match(f.model.state.error,/之前的配对/);
 await f.model.dispose();
});
