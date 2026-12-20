import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { compileFunction } from 'node:vm';
const root = '../entry/src/main/ets/network/';
function load(name, imports, exports) {
 const text = readFileSync(new URL(root + name + '.ts', import.meta.url), 'utf8').replace(/^import \{[\s\S]*?\} from '[^']+';\r?\n/gm, '');
 const js = stripTypeScriptTypes(text, { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
 return compileFunction(js + '\nreturn {' + exports.join(',') + '};', Object.keys(imports))(...Object.values(imports));
}
const p = load('Protocol', {}, ['MobileError','validateServerUrl','validateTlsPin','requireString','validSession','mergeMessages','applyConversationEvent']);
const c = load('Cancellation', {}, ['CancellationController','CancellationSignal']);
const { MobileClient, TokenStoreMemory } = load('MobileClient', {...p,...c}, ['MobileClient','TokenStoreMemory']);
const origin='https://example.test';
const session={accessToken:'mock',refreshToken:'mock-refresh',serverId:'server',deviceId:'device',expiresAt:Date.now()+100000};
const reply = value => ({status:200,ok:true,headers:{},json:async()=>value,blob:async()=>value,text:async()=>JSON.stringify(value)});

test('a supplied TLS pin requires an explicitly verifying HTTP and WSS adapter',()=>{
 const pin='sha256:'+'a'.repeat(64);
 const transport={fetch:async()=>reply({})};
 assert.throws(()=>new MobileClient({baseUrl:origin,tokenStore:new TokenStoreMemory(),transport,tlsPin:pin}),e=>e.code==='missing_pinned_transport');
 assert.throws(()=>new MobileClient({baseUrl:origin,tokenStore:new TokenStoreMemory(),transport:{...transport,tlsPin:pin},connectSocket:()=>{},tlsPin:pin}),e=>e.code==='missing_pinned_transport');
});
test('expected server identity is checked before any pairing code or credentials leave',async()=>{
 const calls=[];
 const client=new MobileClient({baseUrl:origin,expectedServerId:'expected',tokenStore:new TokenStoreMemory(),transport:{fetch:async(url,opts)=>{calls.push([url,opts]);return reply({protocolVersion:1,serverId:'different'});}}});
 await assert.rejects(client.pair('code','phone'),e=>e.code==='server_changed');
 assert.equal(calls.length,1);
 assert.equal(calls[0][0],origin+'/mobile/v1/info');
 assert.equal(calls[0][1].headers.Authorization,undefined);
});
test('binary download returns the exact original bytes',async()=>{
 const bytes=new Uint8Array([0,255,1,128,0]).buffer;
 const store=new TokenStoreMemory();await store.set(session);
 const client=new MobileClient({baseUrl:origin,tokenStore:store,transport:{fetch:async(url)=>reply(url.endsWith('/info')?{protocolVersion:1,serverId:'server'}:bytes)}});
 const result=await client.download('/mobile/v1/attachments/file_1');
 assert.equal(result,bytes);
 assert.throws(()=>client.download('https://attacker.test/file'),e=>e.code==='invalid_download');
});
test('logout during an outstanding binary read rejects the old session result',async()=>{
 let release, entered;
 const wait=new Promise(r=>release=r),ready=new Promise(r=>entered=r);
 const store=new TokenStoreMemory();await store.set(session);
 const client=new MobileClient({baseUrl:origin,tokenStore:store,transport:{fetch:async(url)=>{
  if(url.endsWith('/info'))return reply({protocolVersion:1,serverId:'server'});
  const r=reply({});r.blob=async()=>{entered();await wait;return new ArrayBuffer(1);};return r;
 }}});
 const pending=client.download('/mobile/v1/attachments/file_1');
 await ready;await client.logout();release();
 await assert.rejects(pending,e=>e.code==='session_changed');
});



