import test from 'node:test';
import assert from 'node:assert/strict';
import {LinkRecovery,RelayAppModel} from '../.relay-test/phone.mjs';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function clock(){const jobs=[];return{jobs,after(delay,action){const job={delay,action,cancelled:false};jobs.push(job);return()=>{job.cancelled=true;};},pending(){return jobs.filter(job=>!job.cancelled);},async fire(){const job=jobs.find(item=>!item.cancelled);assert.ok(job,'expected one scheduled recovery');job.cancelled=true;job.action();await tick();return job;}};}
function fixture(){
 const timer=clock(),phases=[];let live=false,attempts=0,disconnections=0,probes=0,canSuspend=true;
 const hooks={canConnect:()=>true,isConnected:()=>live,connect:async()=>{attempts++;live=true;},disconnect:async()=>{disconnections++;live=false;},canSuspend:()=>canSuspend,probe:()=>{probes++;},phase:(phase,code)=>phases.push([phase,code])};
 const recovery=new LinkRecovery(hooks,timer);
 return{timer,phases,hooks,recovery,setLive:value=>{live=value;},setSuspend:value=>{canSuspend=value;},attempts:()=>attempts,disconnections:()=>disconnections,probes:()=>probes};
}
test('a previously online connection immediately recovers once, with no duplicate parallel attempts',async t=>{
 const f=fixture();t.after(()=>f.recovery.dispose());await f.recovery.connectNow();f.setLive(false);f.recovery.disconnected();assert.equal(f.timer.pending()[0].delay,0);await f.timer.fire();assert.equal(f.attempts(),2);assert.equal(f.timer.pending().length,0);assert.equal(f.phases.at(-1)[0],'online');
});
test('transient failure retries after two seconds and does not leave multiple timers',async t=>{
 const f=fixture();t.after(()=>f.recovery.dispose());let failure=true;const connect=f.hooks.connect;f.hooks.connect=async()=>{if(failure)throw Object.assign(new Error('network'),{code:'SERVER_UNREACHABLE'});await connect();};
 await f.recovery.connectNow();assert.equal(f.timer.pending().length,1);assert.equal(f.timer.pending()[0].delay,2000);failure=false;await f.timer.fire();assert.equal(f.attempts(),1);assert.equal(f.timer.pending().length,0);
});
test('foregrounding a live socket probes it without creating another tunnel',async t=>{
 const f=fixture();t.after(()=>f.recovery.dispose());await f.recovery.connectNow();f.recovery.setForeground(false);assert.equal(f.timer.pending()[0].delay,4000);f.recovery.setForeground(true);assert.equal(f.probes(),1);assert.equal(f.attempts(),1);assert.equal(f.timer.pending().length,0);
});
test('background grace closes once, then foreground resumes without a pairing code',async t=>{
 const f=fixture();t.after(()=>f.recovery.dispose());await f.recovery.connectNow();f.recovery.setForeground(false);await f.timer.fire();assert.equal(f.disconnections(),1);assert.equal(f.phases.at(-1)[0],'background');f.recovery.setForeground(true);await f.timer.fire();assert.equal(f.attempts(),2);
});
test('background suspension waits for an in-progress foreground operation',async t=>{
 const f=fixture();t.after(()=>f.recovery.dispose());await f.recovery.connectNow();f.setSuspend(false);f.recovery.setForeground(false);await f.timer.fire();assert.equal(f.disconnections(),0);assert.equal(f.timer.pending()[0].delay,1000);f.setSuspend(true);await f.timer.fire();assert.equal(f.disconnections(),1);
});
test('revoked pairing stops retrying and never silently grants a replacement identity',async t=>{
 const f=fixture();t.after(()=>f.recovery.dispose());f.hooks.connect=async()=>{throw Object.assign(new Error('revoked'),{code:'NOT_PAIRED'});};await f.recovery.connectNow();assert.equal(f.phases.at(-1)[0],'rejected');assert.equal(f.timer.pending().length,0);f.recovery.setForeground(true);assert.equal(f.timer.pending().length,0);
});
test('concurrent manual recovery requests share one attempt and dispose cancels retries',async()=>{
 const f=fixture();let release;const gate=new Promise(resolve=>release=resolve);const connect=f.hooks.connect;f.hooks.connect=async()=>{await gate;await connect();};const a=f.recovery.connectNow(),b=f.recovery.connectNow();await tick();release();await Promise.all([a,b]);assert.equal(f.attempts(),1);f.setLive(false);f.recovery.disconnected();assert.equal(f.timer.pending().length,1);f.recovery.dispose();assert.equal(f.timer.pending().length,0);
});
test('model auto-recovery preserves a draft and uncertain send without issuing another send RPC',async t=>{
 const timer=clock(),calls=[],connects=[];let closed=()=>{};
 const pending={hostDeviceId:'host',server:'wss://relay.example/v1/link',deviceId:'phone',conversationId:'b1',kind:'bot',sessionId:'s1',requestId:'original',text:'uncertain'};
 const store={identity:async()=>({deviceId:'phone'}),host:async()=>({hostDeviceId:'host',server:'wss://relay.example/v1/link',hostKey:'synthetic',name:'Desk'}),pending:async()=>structuredClone(pending),drafts:async()=>({}),savePending:async()=>{throw new Error('must not alter uncertain send during recovery');},saveIdentity:async()=>{throw new Error('must not replace identity');},saveHost:async()=>{},saveDrafts:async()=>{}};
 const connection={onClose:handler=>{closed=handler;return()=>{};},onEvent:()=>()=>{},connect:async(...args)=>{connects.push(args);},close:async()=>{},call:async(endpoint,payload)=>{calls.push([endpoint,payload]);if(endpoint==='state')return{bots:[{id:'b1',name:'Bot',sessionId:'s1'}],rooms:[]};return{items:[],cursor:null,sessionId:'s1'};}};
 const model=new RelayAppModel(connection,store,()=> 'new-id-not-used',()=>{},timer);t.after(()=>model.dispose());await model.init();await model.openPending();closed();assert.equal(model.state.reconnecting,true);await timer.fire();assert.equal(model.state.connected,true);assert.equal(model.state.draft,'uncertain');assert.equal(model.state.pending,true);assert.equal(calls.some(call=>call[0]==='send'),false);assert.equal(connects.length,2);assert.equal(connects.every(args=>args.length===2),true);assert.equal(calls.filter(call=>call[0]==='state').every(call=>call[1].avatars==='ref'),true);
});
