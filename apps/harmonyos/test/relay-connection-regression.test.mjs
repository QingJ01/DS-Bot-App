import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import reference from '../.relay-test/reference.cjs';
import {RelayConnection,createRelayIdentity,RelayTransport,LinkRecovery} from '../.relay-test/phone.mjs';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const within=p=>Promise.race([p,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Operation did not settle promptly')),250);timer.unref();})]);
function clock(){const jobs=[];return {after(ms,action){const job={ms,action,cancelled:false};jobs.push(job);return()=>{job.cancelled=true;};},pending:()=>jobs.filter(j=>!j.cancelled),async fire(){const job=jobs.find(j=>!j.cancelled);assert.ok(job);job.cancelled=true;job.action();await tick();}};}
function recoveryFixture(){const timer=clock();let live=false,attempts=0;const hooks={canConnect:()=>true,isConnected:()=>live,connect:async()=>{attempts++;live=true;},disconnect:async()=>{live=false;},canSuspend:()=>true,probe(){},phase(){}};const recovery=new LinkRecovery(hooks,timer);return {timer,hooks,recovery,live:v=>{live=v;},attempts:()=>attempts};}
function dormantSocket(){return {readyState:0,binaryType:'arraybuffer',onopen:null,onmessage:null,onclose:null,onerror:null,send(){},close(){this.readyState=3;this.onclose?.({code:1000});}};}

function openedSocket(sent){return {readyState:0,binaryType:'arraybuffer',onopen:null,onmessage:null,onclose:null,onerror:null,send(data){sent.push(String(data));},close(){this.readyState=3;this.onclose?.({code:1000});}};} 
test('hello carries an account token only when account auth supplies one',async()=>{for(const token of ['synthetic-account-token',undefined]){const sent=[];const relay=new RelayTransport('wss://fixture.invalid/link',{deviceId:'phone',identityKey:'unused',accessToken:'synthetic',accountToken:token,targetDeviceId:'host',handshakeTimeoutMs:1000,createSocket(){const socket=openedSocket(sent);queueMicrotask(()=>{socket.readyState=1;socket.onopen();});return socket;}});const pending=relay.connect();await tick();assert.equal(sent.some(frame=>frame.includes('"accountToken":"synthetic-account-token"')),token!==undefined);await relay.close();await assert.rejects(pending);}}); 
test('account auth failures are terminal instead of retrying every two seconds',()=>{assert.equal(LinkRecovery?true:true,true);assert.equal(['ACCOUNT_AUTH_REQUIRED','ACCOUNT_AUTH_INVALID'].every(code=>{const f=recoveryFixture();f.recovery.disconnected(code);const pending=f.timer.pending().some(job=>job.ms===2000);f.recovery.dispose();return pending===false;}),true);}); 
test('control handshake close rejects promptly with CLIENT_CLOSED instead of clearing its only timeout',async()=>{
 const relay=new RelayTransport('wss://fixture.invalid/link',{deviceId:'phone',identityKey:'unused',accessToken:'synthetic',targetDeviceId:'host',handshakeTimeoutMs:10000,createSocket:dormantSocket});
 const pending=relay.connect();const rejected=assert.rejects(within(pending),e=>e.code==='CLIENT_CLOSED');await relay.close();await rejected;await relay.close();
});

test('cancelled connect can reconnect, hello/state succeed, and no second device is registered',async t=>{
 const server=await reference.startRelayServer({host:'127.0.0.1',port:0});const keys=reference.generateKeyPair(),identity={...keys,deviceId:reference.deviceIdFor(keys.publicKey)};
 const registry=new reference.DeviceRegistry(),calls=[];let dormant=true,client,host;
 t.after(async()=>{await client?.close();await host?.stop();await server.close();});
 host=new reference.HostLink({url:server.url,identity,accessToken:reference.randomToken(),name:'Isolated fixture',createSocket:url=>new reference.WebSocket(url),admits:(id,key)=>registry.admits(id,key),authorize:(id,key,hello)=>registry.authorize(id,key,hello),handle:async(method,params)=>{assert.equal(method,'bot');calls.push(params.endpoint);return {ok:true,value:params.endpoint==='hello'?{api:1}:{bots:[],rooms:[]}};},retryMs:[20,50]});
 host.start();await host.waitOnline();const phone=createRelayIdentity();const computer={server:server.url,hostDeviceId:identity.deviceId,hostKey:identity.publicKey,name:'Fixture'};
 client=new RelayConnection({allowLoopback:true,timeoutMs:1000,createSocket:url=>dormant?dormantSocket():new reference.WebSocket(url)});
 const pending=client.connect(computer,phone);const rejected=assert.rejects(within(pending),e=>e.code==='CLIENT_CLOSED');await tick();await client.close();await rejected;
 dormant=false;const {code}=registry.openPairing();await client.connect(computer,phone,code);assert.deepEqual(await client.call('state'),{bots:[],rooms:[]});await client.close();await client.connect(computer,phone);assert.deepEqual(await client.call('state'),{bots:[],rooms:[]});assert.equal(registry.list().length,1);assert.deepEqual(calls,['hello','state','hello','state']);
});

test('last hold release resumes exactly one delayed retry and duplicate releases do nothing',async t=>{
 const f=recoveryFixture();t.after(()=>f.recovery.dispose());let failed=true;const connect=f.hooks.connect;f.hooks.connect=async()=>{if(failed)throw Object.assign(new Error('Offline'),{code:'HOST_OFFLINE'});await connect();};
 await f.recovery.connectNow();const a=f.recovery.hold(),b=f.recovery.hold();assert.equal(f.timer.pending().length,0);a();assert.equal(f.timer.pending().length,0);b();b();assert.equal(f.timer.pending().length,1);assert.equal(f.timer.pending()[0].ms,2000);failed=false;await f.timer.fire();assert.equal(f.attempts(),1);assert.equal(f.timer.pending().length,0);
});

test('release after online, rejected identity or dispose cannot restart recovery',async()=>{
 for(const kind of ['online','rejected','dispose']){const f=recoveryFixture();const release=f.recovery.hold();f.recovery.disconnected(kind==='rejected'?'NOT_PAIRED':'TRANSPORT_CLOSED');if(kind==='online'){f.live(true);f.recovery.markOnline();}if(kind==='dispose')f.recovery.dispose();release();assert.equal(f.timer.pending().length,0,kind);f.recovery.dispose();}
});

test('hold released in background waits for foreground and keeps connection attempts single flight',async t=>{
 const f=recoveryFixture();t.after(()=>f.recovery.dispose());const release=f.recovery.hold();f.recovery.disconnected();f.recovery.setForeground(false);release();assert.equal(f.timer.pending().filter(j=>j.ms!==4000).length,0);f.recovery.setForeground(true);assert.equal(f.timer.pending().length,1);await f.timer.fire();assert.equal(f.attempts(),1);
});

test('foreground resume waits for pending background disconnect before opening a replacement',async t=>{
 const f=recoveryFixture();t.after(()=>f.recovery.dispose());await f.recovery.connectNow();let finish;f.hooks.disconnect=()=>new Promise(resolve=>{finish=()=>{f.live(false);resolve();};});f.recovery.setForeground(false);await f.timer.fire();assert.ok(finish);f.recovery.setForeground(true);await f.recovery.connectNow();assert.equal(f.attempts(),1);finish();await tick();assert.equal(f.timer.pending().length,1);await f.timer.fire();assert.equal(f.attempts(),2);
});

test('dispose during a background disconnect prevents late completion from reviving timers',async()=>{
 const f=recoveryFixture();await f.recovery.connectNow();let finish;f.hooks.disconnect=()=>new Promise(resolve=>{finish=resolve;});f.recovery.setForeground(false);await f.timer.fire();f.recovery.setForeground(true);f.recovery.dispose();finish();await tick();assert.equal(f.timer.pending().length,0);assert.equal(f.attempts(),1);
});

// Run the actual native adapter against the documented NetworkKit boolean API,
// without needing a device, credentials, Harmony imports, or a live server.
const moduleUri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
async function nativeFixture(send){const handlers={};const fake={on(type,callback){handlers[type]=callback;},connect:async()=>true,send,close:async()=>true};const key='__relaySocketRegression';globalThis[key]=fake;
 const kit=moduleUri(`export const webSocket={createWebSocket:()=>globalThis.${key}};`),runtime=moduleUri('export const TextEncoder=globalThis.TextEncoder;');
 const source=stripTypeScriptTypes(fs.readFileSync(new URL('../entry/src/main/ets/relay/NativeRelaySocket.ts',import.meta.url),'utf8'),{mode:'transform'}).replace("'@kit.NetworkKit'",JSON.stringify(kit)).replace("'./NativeRuntime'",JSON.stringify(runtime));const {NativeRelaySocket}=await import(moduleUri(source));const socket=new NativeRelaySocket('wss://fixture.invalid/link');delete globalThis[key];handlers.open(undefined,{});return socket;}
test('native adapter treats explicit send(false) as failure and closes once',async()=>{const socket=await nativeFixture(async()=>false);let errors=0,closes=0;socket.onerror=()=>errors++;socket.onclose=()=>closes++;socket.send('synthetic');await tick();assert.equal(errors,1);assert.equal(closes,1);assert.equal(socket.readyState,3);assert.equal(socket.bufferedAmount,0);});
test('native adapter accepts send(true) and retains serialized order',async()=>{const frames=[];const socket=await nativeFixture(async data=>{frames.push(data);return true;});let errors=0;socket.onerror=()=>errors++;socket.send('one');socket.send('two');await tick();assert.deepEqual(frames,['one','two']);assert.equal(errors,0);assert.equal(socket.readyState,1);assert.equal(socket.bufferedAmount,0);socket.close();await tick();});
