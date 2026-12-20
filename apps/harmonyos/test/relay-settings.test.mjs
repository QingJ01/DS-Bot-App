import test from 'node:test';
import assert from 'node:assert/strict';
import {SettingsModel,normalizeModels,normalizePermissions,normalizeBots,normalizeGroups,normalizeUsageView,botPatch,validateBotDraft,normalizeSchedules,normalizeSecrets,normalizeMemory,normalizeEnterMode,isCapabilityAttached,normalizeConnectors} from '../.relay-test/phone.mjs';

const state={
 bots:[{id:'b1',name:'Chief',role:'Main',instructions:'be careful',model:'m1',effort:'high',permission:'default',main:false},{id:'b2',name:'Writer'}],
 mainBotIds:['b1'],
 models:[{id:'p1',name:'Provider',models:[{id:'m1',name:'Model One'},{id:'m2',name:'Model Two'}]}],
 permissions:{defaultPreset:'default',options:[{value:'default'},{}]},
 capabilities:[{name:'skill-x',kind:'skill',description:'X'}],connectors:{items:[{id:'c1',name:'Conn',connected:false}]},secrets:{items:[{name:'OPENAI_KEY'}]},
};
const usageView={now:'2026-12-20 12',scanning:false,owners:[{key:'b1',name:'Chief',kind:'bot'},{key:'room:r1',name:'Group',kind:'room'}],models:[{key:'p/m1',name:'Model One',provider:'p',model:'m1'},{key:'p/m2',name:'Model Two',provider:'p',model:'m2'}],kinds:['chat'],rows:[['2026-12-20 10',0,0,0,1000,200,0,500,2],['2026-12-18 10',0,1,0,300,0,0,100,1],['2026-11-01 10',1,0,0,400,0,0,50,1]]};
function fixture(){const calls=[];const api={call:async(endpoint,payload)=>{calls.push([endpoint,payload?structuredClone(payload):payload]);if(endpoint==='state')return structuredClone(state);if(endpoint==='memory-view')return{entries:[{scope:'own',text:'likes tea'}],summary:{text:'summary'}};if(endpoint==='memory-ask')return{reply:'ok',view:{entries:[{scope:'own',text:'likes tea'},{scope:'own',text:'new'}],summary:{text:'s'}}};if(endpoint==='memory-forget')return{entries:[],summary:{text:''}};if(endpoint==='schedules')return{available:true,tasks:[{id:'t1',sessionId:'s1',title:'T',prompt:'P',kind:'daily'}]};if(endpoint==='schedule-create'||endpoint==='schedule-delete')return{available:true,tasks:[]};if(endpoint==='usage')return structuredClone(usageView);if(endpoint==='diagnostics')return{markdown:'hello diagnostics',issuesUrl:'https://example.invalid',total:1,entries:[]};if(endpoint==='update-check')return{update:{available:true,version:'1.2.3'}};if(endpoint==='create-bot')return{id:'new-bot'};if(endpoint==='create-room')return{id:'new-room'};return true;}};let model;model=new SettingsModel(()=>{});model.configure(api);return{model,calls};}
test('normalizers flatten provider groups, skip empties and read main flags',()=>{
 assert.deepEqual(normalizeModels(state.models).map(x=>x.ref),['m1','m2']);assert.equal(normalizeModels(state.models)[0].providerName,'Provider');
 assert.deepEqual(normalizePermissions(state.permissions),[{value:'default',name:undefined}]);
 const bots=normalizeBots(state);assert.equal(bots.length,2);assert.equal(bots[0].main,true);assert.equal(bots[0].instructions,'be careful');
 assert.deepEqual(normalizeSchedules({available:true,tasks:[{id:'t',sessionId:'s',title:'T',prompt:'P',kind:'daily'},{id:''}]}).tasks.map(t=>t.id),['t']);
 assert.deepEqual(normalizeSecrets({items:[{name:'A'},{name:''}]}).map(s=>s.name),['A']);
 assert.deepEqual(normalizeMemory({entries:[{scope:'own',text:'x'},{scope:'own',text:''}],summary:{text:'s'}}).entries.map(e=>e.text),['x']);
});
test('botPatch sends only changed fields and never clears untouched settings',()=>{
 const original={id:'b1',name:'Chief',role:'Main',instructions:'be careful',model:'m1',effort:'high',permission:'default',main:true};
 assert.deepEqual(botPatch(original,{...original,name:'Chief 2'}),{id:'b1',name:'Chief 2'});
 assert.deepEqual(Object.keys(botPatch(original,{...original})),['id']);
 assert.equal(validateBotDraft({...original,name:'   '}),'给 Bot 起一个名字。');
});
test('saveBot validates, posts minimal patch and reloads',async()=>{
 const f=fixture();await f.model.load();const bot=f.model.state.bots[0];assert.equal(await f.model.saveBot({...bot,name:'New Name',effort:''}),true);
 const update=f.calls.find(c=>c[0]==='update-bot');assert.deepEqual(update[1],{id:'b1',name:'New Name',effort:null});
});
test('memory and schedules use the real bot-scoped endpoints',async()=>{
 const f=fixture();await f.model.loadMemory('b1');assert.equal(f.model.state.memory[0].text,'likes tea');await f.model.askMemory('b1','remember');assert.equal(f.model.state.memory.length,2);
 await f.model.forgetMemory('b1',{scope:'own',text:'likes tea'});assert.equal(f.model.state.memory.length,0);
 await f.model.loadSchedules();assert.equal(f.model.state.schedules[0].title,'T');
 assert.equal(await f.model.createSchedule('b1','Title','Prompt',{kind:'daily',time:'09:00',timeZone:'Asia/Shanghai'}),true);
 await f.model.deleteSchedule({id:'t1',sessionId:'s1',title:'T',prompt:'P',kind:'daily'});
 assert.deepEqual(f.calls.filter(c=>c[0]==='schedule-create'||c[0]==='schedule-delete').map(c=>c[0]),['schedule-create','schedule-delete']);
});
test('secrets validate names, capabilities toggle and usage uses the real usage view with ranges and filters',async()=>{
 const f=fixture();assert.equal(await f.model.setSecret('lower','v'),false);assert.equal(await f.model.setSecret('GOOD_1','v'),true);
 assert.deepEqual(f.calls.find(c=>c[0]==='secret-set')[1],{name:'GOOD_1',value:'v'});
 await f.model.deleteSecret('GOOD_1');assert.deepEqual(f.calls.find(c=>c[0]==='secret-delete')[1],{name:'GOOD_1'});
 await f.model.toggleCapability('b1','skill-x',true);assert.deepEqual(f.calls.find(c=>c[0]==='bot-capability')[1],{botId:'b1',name:'skill-x',attached:true});
 await f.model.loadUsage();
 const call=f.calls.find(c=>c[0]==='usage');assert.equal(typeof call[1].timeZone,'string');
 assert.equal(f.model.state.usage.loaded,true);assert.equal(f.model.state.usageRangeId,'7d');
 assert.equal(f.model.state.usage.total.total,2100);assert.equal(f.model.state.usage.total.calls,3);
 assert.deepEqual(f.model.state.usage.owners.map(o=>[o.name,o.total]),[['Chief',2100]]);
 assert.deepEqual(f.model.state.usage.models.map(m=>[m.name,m.total]),[['Model One',1700],['Model Two',400]]);
 assert.equal(f.model.state.usage.buckets.length,7);
 f.model.setUsageModel('p/m2');assert.equal(f.model.state.usage.total.total,400);
 f.model.setUsageModel('');f.model.chooseUsageRange('12w');
 assert.equal(f.model.state.usage.total.total,2550);assert.ok(f.model.state.usage.owners.some(o=>o.name==='Group'));
 f.model.setUsageOwner('room:r1');assert.equal(f.model.state.usage.total.total,450);
 f.model.setUsageOwner('');assert.equal(f.model.applyUsageCustom('2026-11-01','2026-11-02'),'');
 assert.equal(f.model.state.usage.rangeId,'custom');assert.equal(f.model.state.usage.total.total,450);
 assert.match(f.model.applyUsageCustom('bad','2026-11-02'),/YYYY-MM-DD/);
 assert.ok(f.model.state.error.length>0);
});
test('usage normalizer keeps rows and indexes and groups map member names',()=>{
 const view=normalizeUsageView({now:'2026-12-20 12',owners:[{key:'b1',name:'Chief',kind:'bot'},{key:''}],models:[{key:'p/m1',name:'M1'}],kinds:['chat'],rows:[['2026-12-20 10',0,0,0,1,2,3,4,5],['bad']]});
 assert.equal(view.owners.length,1);assert.equal(view.rows.length,1);assert.equal(view.rows[0][6],3);
 const groups=normalizeGroups({bots:[{id:'b1',name:'Chief'}],rooms:[{id:'r1',name:'Team',members:['b1','gone']}]});
 assert.deepEqual(groups[0].memberNames,['Chief','gone']);
});
test('diagnostics preview and clear hit the host endpoints',async()=>{
 const f=fixture();await f.model.loadDiagnostics();
 assert.equal(f.model.state.diagnosticsMarkdown,'hello diagnostics');assert.equal(f.model.state.diagnosticsTotal,1);
 await f.model.clearDiagnostics();assert.equal(f.model.state.diagnosticsMarkdown,'');assert.ok(f.calls.some(c=>c[0]==='diagnostics-clear'));
});
test('enter-to-send is phone-local (no host write) with three modes and value guard',()=>{
 assert.equal(normalizeEnterMode({enterToSend:'send'}),'send');assert.equal(normalizeEnterMode({enterToSend:'newline'}),'newline');assert.equal(normalizeEnterMode({enterToSend:true}),'send');assert.equal(normalizeEnterMode(undefined),'follow');
 const f=fixture();f.model.setEnterToSend('newline');assert.equal(f.model.state.enterMode,'newline');assert.equal(f.calls.some(c=>c[0]==='set-prefs'),false);
 f.model.setEnterToSend('bogus');assert.match(f.model.state.error,/无效/);
});
test('create Bot and group use real create endpoints with required members',async()=>{
 const f=fixture();await f.model.load();const bot=await f.model.createBot('  New Bot  ','m1','blue','circle','writer','draft notes');assert.equal(bot,'new-bot');assert.deepEqual(f.calls.find(c=>c[0]==='create-bot')[1],{name:'New Bot',role:'writer',instructions:'draft notes',model:'m1',color:'blue',avatar:{shape:'circle'}});
 const empty=await f.model.createBot('   ','');assert.equal(empty,undefined);assert.match(f.model.state.error,/名字/);
 const room=await f.model.createRoom('Group',['b1','b2'],'b1');assert.equal(room,'new-room');assert.deepEqual(f.calls.find(c=>c[0]==='create-room')[1],{members:['b1','b2'],greet:true,name:'Group',admin:'b1'});
 const tooFew=await f.model.createRoom('',['b1']);assert.equal(tooFew,undefined);assert.match(f.model.state.error,/至少/);
});
test('connectors treat host status strings as connected',()=>{
 const rows=normalizeConnectors({items:[{id:'c1',name:'A',status:'connected'},{id:'c2',status:'error'}]});
 assert.equal(rows[0].connected,true);assert.equal(rows[1].connected,false);
 const host=normalizeConnectors({connectors:[{id:'github',name:'GitHub',state:'ready'},{id:'x',state:'off'}],mail:{accounts:[]}});
 assert.deepEqual(host.map(r=>[r.id,r.connected]),[['github',true],['x',false]]);
});
test('private toggle and per-bot attachments use real update payloads and reflect state',async()=>{
 const original={id:'b1',name:'B',role:'',instructions:'',model:'m',effort:'',permission:'',main:false,private:false,capabilities:['skill-a']};
 assert.deepEqual(botPatch(original,{...original,private:true}),{id:'b1',private:true});
 const bots=normalizeBots({bots:[{id:'b1',name:'B',capabilities:['skill-a','skill-b']}],mainBotIds:[]});
 assert.deepEqual(bots[0].capabilities,['skill-a','skill-b']);assert.equal(isCapabilityAttached(bots[0],'skill-b'),true);assert.equal(isCapabilityAttached(bots[0],'x'),false);
});
test('update-check reports availability and version',async()=>{
 const f=fixture();await f.model.checkUpdates();assert.equal(f.model.state.updateAvailable,true);assert.equal(f.model.state.updateVersion,'1.2.3');
});
