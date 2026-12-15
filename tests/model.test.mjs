import test from 'node:test';
import assert from 'node:assert/strict';
import { agentStatus, matchesQuery, matchesAgent, compareRecent, chatTitle, visibleWorkspace, workspaceGroup } from '../client/model.ts';
const agent = (overrides = {}) => ({ ref: { key: 'home:a' }, title: '检查输入框', cwd: 'D:/demo/paseo', provider: 'codex', model: 'gpt', background: false, status: 'idle', lastActivityAt: '2026-12-07T02:00:00Z', ...overrides });
test('search handles Chinese, full-width letters, case, and all query terms', () => {
  assert.equal(matchesQuery(' ＰＡＳＥＯ  输入框 ', 'Paseo 输入框'), true);
  assert.equal(matchesAgent(agent(), 'paseo 输入框'), true);
  assert.equal(matchesAgent(agent(), '输入框 不存在'), false);
  assert.equal(matchesAgent(agent({ background: true }), ''), false);
  assert.equal(matchesAgent(agent({ status: 'closed' }), ''), true);
  assert.equal(matchesAgent(agent({ status: 'closed', title: '新增 AI 智囊团页面' }), '智囊'), true);
  assert.equal(matchesAgent(agent({ status: 'closed', title: '新增 AI 智囊团页面' }), 'AI智囊团'), true);
  assert.equal(matchesAgent(agent({ status: 'closed', background: true }), ''), false);
});
test('recent sorting is deterministic across hosts and does not mix identity', () => {
  const a = agent({ ref: { key: 'host-a:same-id' } });
  const b = agent({ ref: { key: 'host-b:same-id' } });
  const newest = agent({ lastActivityAt: '2026-12-07T03:00:00Z' });
  assert.deepEqual([b, a, newest].sort(compareRecent), [newest, a, b]);
});
test('title fallback never exposes an empty sidebar row', () => {
  assert.equal(chatTitle(agent(), { title: '工作区' }), '检查输入框');
  assert.equal(chatTitle(agent({ title: ' ' }), { title: '工作区' }), '工作区');
  assert.equal(chatTitle(agent({ title: null }), { title: '', name: 'paseo' }), 'paseo');
  assert.equal(chatTitle(agent({ title: null }), null), '新会话');
});
test('workspace pins and visibility control the sidebar sections', () => {
  assert.equal(workspaceGroup({ pinnedAt: null }), 'recent');
  assert.equal(workspaceGroup({ pinnedAt: '2026-12-07' }), 'pinned');
  assert.equal(visibleWorkspace({ background: true, archivingAt: null }), false);
  assert.equal(visibleWorkspace({ background: false, archivingAt: '2026-12-07' }), false);
  assert.equal(visibleWorkspace({ background: false, archivingAt: null }), true);
});
test('closed search and agent IDs find resumable chats without exposing background agents', () => {
  const old = agent({id:'62a7cee8-abcd',status:'closed',title:'新增 AI 智囊团页面'});
  for (const query of ['已关闭', 'CLOSED', '已关闭 AI智囊团', 'closed paseo', '62a7cee8']) {
    assert.equal(matchesAgent(old, query), true);
    assert.equal(matchesAgent({...old,background:true}, query), false);
  }
  assert.equal(matchesAgent(agent({title:'已关闭'}), '已关闭'), false);
  assert.equal(matchesAgent(old, 'closed 找不到'), false);
});
test('unread completion is per agent and follows the host acknowledgement', () => {
  const finished = agent({requiresAttention:true,attentionReason:'finished'});
  const read = {...finished, requiresAttention:false};
  assert.equal(agentStatus(finished), 'finished');
  assert.equal(agentStatus(read), 'idle');
  assert.equal(agentStatus({...finished,status:'closed'}), 'finished');
  assert.equal(agentStatus({...read,status:'closed'}), 'closed');
  assert.equal(agentStatus({...finished,status:'running'}), 'running');
  assert.equal(agentStatus(agent({status:'initializing'})), 'running');
  assert.equal(agentStatus(agent({status:'error'})), 'failed');
  assert.equal(agentStatus({...finished,attentionReason:'error'}), 'failed');
  assert.equal(agentStatus({...finished,status:'running',attentionReason:'permission'}), 'needs_input');
});

import { chatPinKey, chatPinned, pinPatch, comparePins } from '../client/model.ts';

test('single-chat pins leave sibling chats in the same workspace alone', () => {
  const sibling = agent({ workspace: {key:'w1'}, metadata:{} });
  const pinned = agent({ workspace: sibling.workspace, metadata:pinPatch(true,false) });
  assert.equal(chatPinned(pinned,false),true);
  assert.equal(chatPinned(sibling,false),false);
  assert.equal(chatPinned(agent({metadata:pinPatch(false,false)}),false),false);
  assert.equal(pinPatch(false,false)[chatPinKey],null);
});

test('old workspace pins are honored and individual chats can opt out', () => {
  assert.equal(chatPinned(agent(),true),true);
  assert.equal(chatPinned(agent({metadata:pinPatch(false,true)}),true),false);
  assert.equal(chatPinned(agent({metadata:pinPatch(true,true)}),true),true);
  assert.equal(chatPinned(agent({metadata:{'foreign.key':true}}),false),false);
});

test('new pins appear above older pins regardless of recent activity', () => {
  const earlier=agent({metadata:{[chatPinKey]:123},lastActivityAt:'2026-12-09'});
  const latest=agent({metadata:{[chatPinKey]:124},lastActivityAt:'2026-12-02'});
  const inherited=agent({metadata:{},lastActivityAt:'2026-12-10'});
  assert.deepEqual([inherited,earlier,latest].sort(comparePins),[latest,earlier,inherited]);
});
