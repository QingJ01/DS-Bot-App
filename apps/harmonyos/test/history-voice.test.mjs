import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { compileFunction } from 'node:vm';
function load(file, names) {
 const source=readFileSync(new URL('../entry/src/main/ets/'+file,import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
 const js=stripTypeScriptTypes(source,{mode:'strip'}).replace(/^export /gm,'');
 return compileFunction(js+'\nreturn {'+names.join(',')+'};',[])();
}
const {collectHistory,conversationExport}=load('logic/HistoryExport.ts',['collectHistory','conversationExport']);
const {voiceReply,endVoiceTurn,speechText}=load('logic/Voice.ts',['voiceReply','endVoiceTurn','speechText']);
const message=(id,seq,text)=>({id,sessionId:'s',seq,role:'assistant',text,createdAt:seq});
test('history export traverses saved parts, excludes unfinished streams and updates tool records',async()=>{
 const pages=[
  {messages:[message('new',3,'新消息'),{...message('stream',4,'partial'),pending:true}],cursor:'older',sessionId:'s'},
  {messages:[message('old',1,'Earlier'),{...message('new',2,'stale')}],cursor:null,sessionId:'s'}
 ];
 const calls=[];
 const result=await collectHistory({messages:async(id,opts)=>{calls.push(opts.cursor);return pages.shift();}},'bot');
 assert.deepEqual(calls,[undefined,'older']);
 assert.deepEqual(result.map(m=>m.id),['old','new']);
 assert.equal(result[1].text,'新消息');
 const conv={id:'bot',kind:'bot',name:'中文🐟'};
 const text=conversationExport(conv,result,'markdown',new Date('2026-12-05T00:00:00Z'));
 assert.ok(text.includes('新消息')); assert.ok(text.startsWith('# 中文🐟'));
 assert.equal(JSON.parse(conversationExport(conv,result,'json')).messages.length,2);
});
test('export rejects repeated cursors and does not silently truncate a large history',async()=>{
 const reader={messages:async()=>({messages:[message('1',1,'x')],cursor:'repeated',sessionId:'s'})};
 await assert.rejects(collectHistory(reader,'bot'),/repeated/);
 await assert.rejects(collectHistory({messages:async()=>({messages:[message('1',1,'中文🐟')],cursor:null,sessionId:'s'})},'bot',{maxBytes:1}),/too large/);
});
test('voice response stops at the next user message and excludes pending or interrupted replies',()=>{
 const submission={requestId:'req',sessionId:'s'};
 const messages=[{...message('user',1,'question'),role:'user',requestId:'req'},message('a',2,'answer'),
  {...message('p',3,'unfinished'),pending:true},{...message('u2',4,'next'),role:'user'},message('a2',5,'different answer')];
 assert.equal(voiceReply(messages,submission),'answer');
 assert.equal(voiceReply(messages,{requestId:'missing',sessionId:'s'}),null);
 assert.equal(endVoiceTurn({heard:false,lastSound:0},60000),true);
 assert.equal(endVoiceTurn({heard:true,lastSound:1000},2200),true);
 assert.equal(speechText('**Hello** [world](https://example.test)\n```js\nsecret\n```'),'Hello world');
});

