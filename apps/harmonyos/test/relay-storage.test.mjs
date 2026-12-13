import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureStorageKey,storageFailure,RelayAppModel} from '../.relay-test/phone.mjs';

function lifecycle(overrides={}){
 const calls={exists:0,create:0,state:0};
 const operations={exists:async()=>{calls.exists++;return overrides.exists??true;},hasEncryptedState:async()=>{calls.state++;return overrides.state??false;},create:async()=>{calls.create++;if(overrides.createError)throw overrides.createError;}};
 return{calls,operations};
}
const businessError=code=>Object.assign(new Error('native failure'),{code});

test('an existing key is reused and never replaced by a new create',async()=>{
 const f=lifecycle({exists:true});await ensureStorageKey(f.operations);assert.equal(f.calls.create,0);assert.equal(f.calls.state,0);
});
test('a missing key with no encrypted records is created once',async()=>{
 const f=lifecycle({exists:false});await ensureStorageKey(f.operations);assert.equal(f.calls.create,1);
});
test('a missing key with existing encrypted records fails closed instead of replacing stored pairing',async()=>{
 const f=lifecycle({exists:false,state:true});await assert.rejects(ensureStorageKey(f.operations),/未创建替代密钥/);assert.equal(f.calls.create,0);
});
test('a missing-entity throw from exists is treated as absence and creates; other codes propagate',async()=>{
 let created=0;await ensureStorageKey({exists:async()=>{throw businessError(12000011);},hasEncryptedState:async()=>false,create:async()=>{created++;}});
 assert.equal(created,1);
 await assert.rejects(ensureStorageKey({exists:async()=>{throw businessError(12000005);},hasEncryptedState:async()=>false,create:async()=>{}}),/native failure/);
});
test('a concurrent create that loses the race is accepted only after confirming the alias now exists',async()=>{
 const f=lifecycle({exists:false,createError:businessError(12000017)});f.operations.exists=async()=>f.calls.exists++>0;await ensureStorageKey(f.operations);
 const bad=lifecycle({exists:false});bad.operations.exists=async()=>false;bad.operations.create=async()=>{throw businessError(12000017);};
 await assert.rejects(ensureStorageKey(bad.operations),/密钥创建未能确认/);
});
test('storage errors keep their code and are never presented as a computer connection failure',()=>{
 const error=storageFailure('读取加密数据',businessError(12000011));assert.match(error.message,/读取加密数据失败（错误码 12000011）/);assert.match(error.message,/现有数据未清除/);
 assert.doesNotMatch(error.message,/电脑端/);
});
function modelWithFailingStore(rejectAt){const store={identity:async()=>{if(rejectAt==='identity')throw new Error('identity read failed');return{deviceId:'p'};},host:async()=>{if(rejectAt==='host')throw new Error('host read failed');return undefined;},pending:async()=>undefined,drafts:async()=>({}),saveIdentity:async()=>{},saveHost:async()=>{},savePending:async()=>{},saveDrafts:async()=>{}};const connection={onClose:()=>()=>{},onEvent:()=>()=>{},close:async()=>{},connect:async()=>({api:1}),call:async()=>({bots:[]})};let model;model=new RelayAppModel(connection,store,()=> 'r',()=>{});return model;}
test('user-confirmed reset clears only local encrypted records and starts a fresh identity',async()=>{
 const cleared=[];let identity;let pendingUndefined=true;
 const store={identity:async()=>{throw new Error('decrypt failed (401)');},host:async()=>undefined,pending:async()=>{if(!pendingUndefined)return{requestId:'old'};return undefined;},drafts:async()=>({}),saveIdentity:async value=>{identity=value;},saveHost:async()=>{},savePending:async()=>{},saveDrafts:async()=>{},resetLocalState:async()=>{cleared.push('all');}};
 const connection={onClose:()=>()=>{},onEvent:()=>()=>{},close:async()=>{},connect:async()=>({api:1}),call:async()=>({bots:[]})};
 let model;model=new RelayAppModel(connection,store,()=> 'r',()=>{});await model.init();
 assert.equal(model.state.storageUnreadable,true);assert.deepEqual(cleared,[]);
 await model.resetAndRepair();assert.deepEqual(cleared,['all']);assert.ok(identity&&identity.deviceId);assert.equal(model.state.ready,true);assert.equal(model.state.storageUnreadable,false);assert.match(model.state.status,/重新扫描/);
});
test('initialization names the failing stage without clearing data',async()=>{
 const identity=modelWithFailingStore('identity');await identity.init();assert.match(identity.state.error,/读取手机身份：identity read failed/);assert.match(identity.state.status,/现有加密数据已保留/);
 const host=modelWithFailingStore('host');await host.init();assert.match(host.state.error,/读取电脑配对：host read failed/);
});
