import test from 'node:test';
import assert from 'node:assert/strict';
import { needsFromTeam, needsEntryText } from '../.relay-test/phone.mjs';

test('the fixed needs entry shows its count even at zero and two', () => {
  assert.equal(needsEntryText('需要处理 · {n} 项', 0), '需要处理 · 0 项');
  assert.equal(needsEntryText('需要处理 · {n} 项', 2), '需要处理 · 2 项');
  assert.equal(needsEntryText('Needs you · {n}', 2), 'Needs you · 2');
  assert.equal(needsEntryText('需要处理 · {n} 项', -1), '需要处理 · 0 项');
});

test('needsFromTeam maps approvals with toolName, reason, input and room target', () => {
  const team = {
    work: { approvals: [{ id: 'a1', toolName: 'Bash', reason: 'run tests', input: 'npm test', botId: 'b1' }, { id: 'a2', tool: 'edit_file', reason: 'patch', roomId: 'r1' }, { id: 'a3', answerable: false, tool: 'skip' }] },
  };
  const needs = needsFromTeam(team);
  const approvals = needs.filter((item) => item.type === 'approval');
  assert.equal(approvals.length, 2);
  assert.equal(approvals[0].id, 'a1');
  assert.equal(approvals[0].toolName, 'Bash');
  assert.equal(approvals[0].reason, 'run tests');
  assert.equal(approvals[0].input, 'npm test');
  assert.equal(approvals[0].target?.kind, 'bot');
  assert.equal(approvals[1].toolName, 'edit_file');
  assert.equal(approvals[1].target?.kind, 'room');
});

test('needsFromTeam maps questions with sessionId/questionId/options', () => {
  const team = { questions: { s1: { id: 'q1', sessionId: 's1', botId: 'b1', question: 'Pick one', options: ['A', 'B'], multiSelect: true } } };
  const needs = needsFromTeam(team);
  const questions = needs.filter((item) => item.type === 'question');
  assert.equal(questions.length, 1);
  assert.equal(questions[0].sessionId, 's1');
  assert.equal(questions[0].questionId, 'q1');
  assert.deepEqual(questions[0].options, ['A', 'B']);
  assert.equal(questions[0].multiSelect, true);
});

test('needsFromTeam falls back to inbox items and plain prompts without inventing fields', () => {
  const team = { inbox: { items: [{ id: 'x1', group: 'decide', kind: 'room', roomId: 'r9', text: 'choose' }] } };
  const needs = needsFromTeam(team);
  assert.equal(needs.length, 1);
  assert.equal(needs[0].target?.id, 'r9');
  assert.equal(needs[0].target?.kind, 'room');
  assert.equal(needs[0].type, undefined);
});

test('needsFromTeam keeps approvals and questions when inbox is present but empty', () => {
  const team = { inbox: { items: [] }, questions: { s2: { id: 'q2', question: 'continue?' } }, work: { approvals: [{ id: 'a2', tool: 'Bash' }] } };
  const needs = needsFromTeam(team);
  assert.deepEqual(needs.map((item) => item.key), ['q-q2', 'a-a2']);
});

test('needsFromTeam skips unanswerable approvals and missing ids', () => {
  const team = { work: { approvals: [{ answerable: false }, { tool: 'x' }] } };
  assert.deepEqual(needsFromTeam(team), []);
});
