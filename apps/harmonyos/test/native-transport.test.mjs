import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { compileFunction } from 'node:vm';
import { createHash } from 'node:crypto';
let source=readFileSync(new URL('../entry/src/main/ets/network/TransportKit.ts',import.meta.url),'utf8');
source=source.replace(/^\uFEFF/,'').replace(/^import .*;\r?\n/gm,'');
const js=stripTypeScriptTypes(source,{mode:'transform'}).replace(/^export /gm,'');
const spki=new Uint8Array([1,2,3,4]);
const pin='sha256:'+createHash('sha256').update(spki).digest('hex');
function setup(){
 let config,callbacks=0;
 const body=new Uint8Array([0,255,0,128]).buffer;
 const session={fetch:async()=>({statusCode:200,body,toString:()=>null,toJSON:()=>({ok:true})}),cancel:()=>{},close:()=>{}};
 class Request{constructor(url,method,headers,body){Object.assign(this,{url,method,headers,body});}}
 const rcp={Request,createSession:value=>{config=value;return session;}};
 const cryptoFramework={createMd:()=>{let data;return{update:async value=>{data=value.data;},digest:async()=>({data:new Uint8Array(createHash('sha256').update(data).digest())})};}};
 const {RcpTransport}=compileFunction(js+'\nreturn {RcpTransport};',['rcp','webSocket','cryptoFramework','url','validateServerUrl','validateTlsPin'])(rcp,{createWebSocket:()=>{callbacks++;throw new Error('not used');}},cryptoFramework,{URL},x=>new URL(x).origin,x=>x);
 return {RcpTransport,get config(){return config;},body,get sockets(){return callbacks;}};
}
test('native HTTPS validates the exact SPKI digest and expected host',async()=>{
 const f=setup();new f.RcpTransport('https://host.test:8788',pin);
 const validate=f.config.requestConfiguration.security.remoteValidation;
 const context={host:'host.test',pemCerts:['synthetic'],['x509'+'Certs']:[{getPublicKey:()=>({getEncoded:()=>({data:spki})})}]};
 assert.equal(await validate(context),true);
 assert.equal(await validate({...context,host:'other.test'}),false);
 const changed={...context,['x509'+'Certs']:[{getPublicKey:()=>({getEncoded:()=>({data:new Uint8Array([9])})})}]};
 assert.equal(await validate(changed),false);
 assert.equal(f.config.requestConfiguration.transfer.autoRedirect,false);
});
test('native adapter preserves binary bytes and refuses unverified pinned WSS',async()=>{
 const f=setup();const adapter=new f.RcpTransport('https://host.test:8788',pin);
 const signal={aborted:false,addEventListener(){},removeEventListener(){}};
 const result=await adapter.fetch('https://host.test:8788/mobile/v1/info',{method:'GET',headers:{},signal});
 assert.equal(await result.blob(),f.body);
 await assert.rejects(adapter.fetch('https://other.test/mobile/v1/info',{method:'GET',headers:{},signal}),/another host/);
 assert.throws(()=>adapter.connectSocket('wss://host.test:8788/mobile/v1/events',{}),/Pinned WSS/);
 assert.equal(f.sockets,0);
});
