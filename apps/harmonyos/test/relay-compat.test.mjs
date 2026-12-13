import test from 'node:test';
import assert from 'node:assert/strict';
import reference from '../.relay-test/reference.cjs';
import {RelayConnection,createRelayIdentity,parsePhoneOffer,verifyNativeRelayCrypto} from '../.relay-test/phone.mjs';

test('bundled native runtime self-test completes Noise handshake and Unicode ciphertext roundtrip',()=>{assert.doesNotThrow(()=>verifyNativeRelayCrypto());});

async function fixture(t,handler){
 const server=await reference.startRelayServer({host:'127.0.0.1',port:0});
 const keys=reference.generateKeyPair();
 const self={...keys,deviceId:reference.deviceIdFor(keys.publicKey)};
 const registry=new reference.DeviceRegistry();
 const frames=[];let calls=0;
 const host=new reference.HostLink({url:server.url,identity:self,accessToken:reference.randomToken(),name:'Isolated test host',
  createSocket:url=>new reference.WebSocket(url),admits:(id,key)=>registry.admits(id,key),authorize:(id,key,hello)=>registry.authorize(id,key,hello),
  handle:async(method,params,request)=>{calls++;assert.equal(method,'bot');if(params.endpoint==='hello')return{ok:true,value:{api:1,capabilities:['state','chat','send']}};return handler?handler(params,request):{ok:true,value:params};},retryMs:[20,50]});
 host.start();
 const clients=[];
 t.after(async()=>{for(const client of clients)await client.close();await host.stop();await server.close();});
 await host.waitOnline();
 const hostInfo={server:server.url,hostDeviceId:self.deviceId,hostKey:self.publicKey,name:'Isolated test host'};
 function phone(){const identity=createRelayIdentity();const client=new RelayConnection({allowLoopback:true,timeoutMs:3000,createSocket:address=>{const socket=new reference.WebSocket(address);const original=socket.send.bind(socket);socket.send=(frame,...args)=>{frames.push(String(frame));return original(frame,...args);};return socket;}});clients.push(client);return{client,identity};}
 return{server,registry,host,hostInfo,phone,frames,calls:()=>calls};
}
test('Harmony protocol pairs with official 0.4.7 host, sends encrypted RPC and reconnects without the QR code',async t=>{
 const f=await fixture(t);const {code}=f.registry.openPairing();const phone=f.phone();
 assert.equal((await phone.client.connect(f.hostInfo,phone.identity,code)).api,1);
 const payload={text:'Private test message 中文🐟',id:1};
 assert.deepEqual(await phone.client.call('state',payload),{endpoint:'state',payload});
 assert.equal(f.registry.list().length,1);
 assert.equal(f.frames.some(frame=>frame.includes(payload.text)||frame.includes(code)),false);
 await phone.client.close();await phone.client.connect(f.hostInfo,phone.identity);
 assert.deepEqual(await phone.client.call('state',{resume:true}),{endpoint:'state',payload:{resume:true}});
});
test('large encrypted RPC is reassembled identically across secure fragments',async t=>{
 const f=await fixture(t,async params=>({ok:true,value:params.payload}));const {code}=f.registry.openPairing();const phone=f.phone();
 await phone.client.connect(f.hostInfo,phone.identity,code);
 const value='long message 中文'.repeat(20000);
 assert.equal(await phone.client.call('state',{large:value}).then(x=>x.large),value);
});
test('wrong pairing code and a reused code never authorize another phone',async t=>{
 const f=await fixture(t);const {code}=f.registry.openPairing();const rejected=f.phone();
 await assert.rejects(rejected.client.connect(f.hostInfo,rejected.identity,'wrong-code'));
 assert.equal(f.registry.list().length,0);
 const first=f.phone();await first.client.connect(f.hostInfo,first.identity,code);
 const second=f.phone();await assert.rejects(second.client.connect(f.hostInfo,second.identity,code));
 assert.equal(f.registry.list().length,1);
});
test('forged computer identity is rejected before opening a socket',async t=>{
 const f=await fixture(t);const phone=f.phone();
 const different=reference.generateKeyPair();
 await assert.rejects(phone.client.connect({...f.hostInfo,hostKey:different.publicKey},phone.identity,'not-sent'),/identity/);
 assert.equal(f.frames.length,0);
});
test('production pairing rejects insecure relay URLs and browser-only links',()=>{
 const keys=reference.generateKeyPair();
 const offer={server:'wss://relay.example/v1/link',hostDeviceId:reference.deviceIdFor(keys.publicKey),hostKey:keys.publicKey,code:'test-only',name:'Test'};
 assert.equal(parsePhoneOffer(reference.pairingUri(offer)).hostDeviceId,offer.hostDeviceId);
 assert.throws(()=>parsePhoneOffer(reference.pairingUri({...offer,server:'ws://relay.example/v1/link'})));
 assert.throws(()=>parsePhoneOffer(reference.pairingUri({...offer,device:'browser'})),/(browser|浏览器)/);
 assert.throws(()=>parsePhoneOffer(reference.pairingUri({...offer,hostDeviceId:'forged'})));
});
