import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  rowText, eventPrefix, eventLineText, isSystemChatItem, systemLineText,
} from '../.relay-test/phone.mjs';

const index = fs.readFileSync(new URL('../entry/src/main/ets/pages/RelayIndex.ets', import.meta.url), 'utf8');

test('bot-to-bot events use the desktop EventLine prefixes in Chinese and English', () => {
  const cases = [
    ['request', '收到消息： REA Bot', 'Message from REA Bot'],
    ['report', '收到消息： REA Bot', 'Message from REA Bot'],
    ['reply', '收到回复： REA Bot', 'Reply from REA Bot'],
    ['stopped', '叫停者： REA Bot', 'Stopped by REA Bot'],
    ['ask_back', '追问来自 REA Bot', 'Question from REA Bot'],
    ['answer', '答复来自 REA Bot', 'Answer from REA Bot'],
    ['cancelled', '已由以下成员取消： REA Bot', 'Cancelled by REA Bot'],
    ['note', '静默留言来自 REA Bot', 'Note from REA Bot'],
  ];
  for (const [role, zh, en] of cases) {
    const item = { kind: 'event', role, botId: 's-rea', name: 'REA Bot', time: 1 };
    assert.equal(eventLineText(item, true), zh, `${role} zh`);
    assert.equal(eventLineText(item, false), en, `${role} en`);
    assert.equal(isSystemChatItem(item), true, `${role} is a system line`);
    assert.equal(systemLineText(item, true), zh);
    assert.equal(rowText(item), en);
  }
  assert.equal(eventPrefix('request', true), '收到消息：');
  assert.equal(eventPrefix(undefined, false), 'Message from');
});

test('event sender resolves from conversation data first and falls back to item.name', () => {
  const item = { kind: 'event', role: 'request', botId: 's-rea', name: 'Old name' };
  const resolve = (value) => value.botId === 's-rea' ? 'REA Bot' : '';
  assert.equal(eventLineText(item, true, resolve), '收到消息： REA Bot');
  assert.equal(eventLineText({ kind: 'event', role: 'request', name: 'DSBotAPP' }, true, resolve), '收到消息： DSBotAPP');
  assert.equal(eventLineText({ kind: 'event', role: 'request' }, true, resolve), '收到消息：');
  assert.equal(eventLineText({ kind: 'event', role: 'reply', botId: 'b1', name: 'X' }, false, resolve), 'Reply from X');
});

test('schedule and room round events keep their semantics and never become empty bubbles', () => {
  assert.equal(eventLineText({ kind: 'event', role: 'schedule', text: '晨间总结' }, true), '例行任务开始 · 晨间总结');
  assert.equal(eventLineText({ kind: 'event', role: 'schedule' }, false), 'Routine started');
  for (const event of ['done', 'stopped', 'working', 'approval', 'failed', 'missed', 'lookup', 'resumed', 'cut']) {
    const item = { kind: 'event', event, name: 'REA Bot' };
    assert.equal(isSystemChatItem(item), true);
    assert.match(eventLineText(item, true), /REA Bot/);
    assert.doesNotMatch(eventLineText(item, true), /REA Bot$/);
  }
  assert.match(eventLineText({ kind: 'event', event: 'approval', name: 'REA Bot', text: '等待确认' }, true), /需要审批/);
  assert.equal(eventLineText({ kind: 'event' }, true), '系统事件');
  assert.equal(eventLineText({ kind: 'event' }, false), 'System event');
});

test('view, closed, deliverables, relay, answer and divider kinds render meaningful system lines', () => {
  const view = { kind: 'view', title: '选择模型' };
  assert.equal(isSystemChatItem(view), true);
  assert.match(systemLineText(view, true), /选择模型/);
  assert.match(systemLineText({ kind: 'view' }, false), /Interactive view/);
  const closed = { kind: 'closed', question: { question: '继续吗？' } };
  assert.equal(isSystemChatItem(closed), true);
  assert.match(systemLineText(closed, true), /继续吗？/);
  assert.match(systemLineText({ kind: 'closed', title: '卡片' }, false), /Resolved: 卡片/);
  const deliverables = { kind: 'deliverables', files: [{ name: 'report.pdf' }, { name: '数据.csv' }] };
  assert.equal(isSystemChatItem(deliverables), true);
  assert.match(systemLineText(deliverables, true), /report\.pdf/);
  assert.match(systemLineText(deliverables, true), /数据\.csv/);
  const relay = { kind: 'relay', reply: { text: '' } };
  assert.equal(isSystemChatItem(relay), true);
  assert.notEqual(systemLineText(relay, true).trim(), '');
  assert.equal(systemLineText({ kind: 'relay', reply: { text: '群聊回复正文' } }, true), '群聊回复正文');
  assert.equal(isSystemChatItem({ kind: 'answer', text: '回答正文' }), false);
  assert.equal(isSystemChatItem({ kind: 'answer', questions: [] }), true);
  assert.equal(isSystemChatItem({ kind: 'divider' }), true);
  assert.equal(systemLineText({ kind: 'divider', text: '今天' }, true), '今天');
  assert.equal(isSystemChatItem({ kind: 'mystery' }), true);
  assert.equal(systemLineText({ kind: 'mystery' }, true), '不支持显示的消息');
});

test('posts, bot files and steps keep their bubbles without empty content', () => {
  assert.equal(isSystemChatItem({ kind: 'post', botId: 'b1', name: 'REA Bot', texts: ['hi'] }), false);
  assert.equal(rowText({ kind: 'post', texts: ['a', 'b'] }), 'a\n\nb');
  assert.equal(isSystemChatItem({ kind: 'post' }), true);
  assert.equal(isSystemChatItem({ kind: 'user', text: '', imageRefs: [{ attachmentId: 'a1' }] }), false);
  assert.equal(isSystemChatItem({ kind: 'user', text: '' }), true);
  assert.equal(rowText({ kind: 'bot', text: '', files: [{ name: 'a.pdf' }] }), 'a.pdf');
  assert.equal(isSystemChatItem({ kind: 'bot', text: '', files: [{ name: 'a.pdf' }] }), false);
  assert.equal(isSystemChatItem({ kind: 'bot', text: '' }), true);
  const steps = { kind: 'steps', tools: [{ name: 'read_file', label: 'Read file' }] };
  assert.equal(rowText(steps), 'Read file');
  assert.equal(isSystemChatItem(steps), false);
});

test('the chat view renders system lines for events and guards empty bubble text', () => {
  assert.match(index, /else if \(isSystemChatItem\(item\)\) \{/);
  assert.match(index, /systemLineText\(item, this\.isZh\(\), \(value: RelayChatItem\) => this\.eventBotName\(value\)\)/);
  assert.match(index, /private eventBotName\(item: RelayChatItem\): string \{/);
  assert.match(index, /private isZh\(\): boolean \{ return this\.label\('zh', 'en'\) === 'zh'; \}/);
  assert.match(index, /if \(rowText\(item\) !== ''\) \{/);
});
