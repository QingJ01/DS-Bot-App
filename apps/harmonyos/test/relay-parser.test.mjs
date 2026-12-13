import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { compileFunction, createContext } from 'node:vm';
import reference from '../.relay-test/reference.cjs';

const source=readFileSync(new URL('../entry/src/main/ets/relay/RelayConnection.ts',import.meta.url),'utf8')
 .replace(/^\uFEFF/,'').replace(/^import .*;\r?\n/gm,'');
const javascript=stripTypeScriptTypes(source,{mode:'transform'}).replace(/^export /gm,'');
const sandbox=createContext({URL:undefined,URLSearchParams:undefined});
const {parsePhoneOffer,validateRelayServer}=compileFunction(javascript+'\nreturn {parsePhoneOffer,validateRelayServer};',['deviceIdFor'],{parsingContext:sandbox})(reference.deviceIdFor);
const keys=reference.generateKeyPair(new Uint8Array(32).fill(1));
const offer={server:'wss://relay.example/v1/link',hostDeviceId:reference.deviceIdFor(keys.publicKey),hostKey:keys.publicKey,code:'synthetic-only',name:'桌面 + % & 🐟'};
const uri=reference.pairingUri(offer);

test('official phone QR parses without any WHATWG URL implementation',()=>{
 const result=parsePhoneOffer(uri);assert.equal(result.hostDeviceId,offer.hostDeviceId);assert.equal(result.hostKey,offer.hostKey);
 assert.equal(result.code,offer.code);assert.equal(result.name,offer.name);assert.equal(result.server,offer.server);
});
test('encoded HTTPS fragment wrapper preserves Unicode and exactly-once decoding',()=>{
 assert.equal(parsePhoneOffer('https://relay.example/#pair='+encodeURIComponent(uri)).name,offer.name);
 const percent=reference.pairingUri({...offer,name:'literal %20'});
 assert.equal(parsePhoneOffer(percent).name,'literal %20');
});
test('duplicate fields, unsupported versions, browser codes and malformed encoding fail closed',()=>{
 for(const bad of [uri+'&host=duplicate',uri.replace('v=1','v=2'),uri+'&device=browser',uri+'&device=phone',uri.replace('name=','name=%zz'),uri.replace('dsbot://pair','https://example.test')])assert.throws(()=>parsePhoneOffer(bad));
 assert.throws(()=>parsePhoneOffer(reference.pairingUri({...offer,hostDeviceId:'forged'})),/身份标识/);
});
test('missing fields and insecure relays are rejected without echoing the pairing secret',()=>{
 const empty=reference.pairingUri({...offer,code:''});assert.throws(()=>parsePhoneOffer(empty),/缺少必要字段/);
 for(const server of ['ws://relay.example/v1/link','wss://user@relay.example/v1/link','wss://relay.example:0/v1/link','wss://relay.example:65536/v1/link','wss://relay.example/v1/link#fragment'])assert.throws(()=>parsePhoneOffer(reference.pairingUri({...offer,server})));
 const error=(()=>{try{parsePhoneOffer(uri+'&code=second-secret');}catch(e){return e;}})();
 assert.ok(!error.message.includes(offer.code));assert.ok(!error.message.includes('second-secret'));
});
test('loopback WS is permitted only under the explicit isolated-test flag',()=>{
 assert.throws(()=>validateRelayServer('ws://127.0.0.1:1234/v1/link'));
 assert.doesNotThrow(()=>validateRelayServer('ws://127.0.0.1:1234/v1/link',true));
 assert.throws(()=>validateRelayServer('ws://relay.example/v1/link',true));
});
