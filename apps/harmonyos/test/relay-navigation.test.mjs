import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index=fs.readFileSync(new URL('../entry/src/main/ets/pages/RelayIndex.ets',import.meta.url),'utf8');
const settings=fs.readFileSync(new URL('../entry/src/main/ets/components/SettingsPanel.ets',import.meta.url),'utf8');

test('the connection screen opens from settings, and the home screen keeps no computer button',()=>{
  assert.match(index,/private openComputerConnection\(\): void \{[^}]*showConnectionInfo = true/s);
  // Android's home has no computer entry, so the home screen must not add one.
  assert.doesNotMatch(index,/Button\('电脑连接'\)/);
  assert.doesNotMatch(index,/Text\(this\.label\('电脑连接', 'Computer connection'\)\)/);
  assert.match(settings,/onManageComputer: \(\) => void = \(\) => \{\}/);
  assert.match(settings,/page === 'computer'\) \{ this.computerPage\(\)/);
  assert.match(settings,/onClick\(\(\) => \{ this.onManageComputer\(\); \}\)/);
  assert.doesNotMatch(settings,/请在首页「连接信息」中操作/);
});

test('the home screen marks a main Bot by its avatar ring and opens the main Bot from the top',()=>{
  assert.match(index,/private chiefConversation\(\): RelayConversation \| undefined/);
  assert.match(index,/this\.botAvatar\(item, 44\)/);
  assert.match(index,/this\.botAvatar\(this\.chiefConversation\(\) as RelayConversation, 100\)/);
  assert.match(index,/private async loadAvatars\(\): Promise<void>/);
  assert.match(index,/this\.connection\.call<AvatarAnswer>\('avatar', query\)/);
  assert.doesNotMatch(index,/Text\(this\.label\('主 Bot', 'Main Bot'\)\)/);
});

test('a new group never picks the admin for the person and lists every chosen Bot',()=>{
  assert.doesNotMatch(settings,/if \(this\.newGroupAdmin === ''\) this\.newGroupAdmin = id;/);
  assert.match(settings,/Scroll\(\) \{ Column\(\{ space: 8 \}\) \{[\s\S]*this\.newGroupMembers\.includes\(b\.id\)/);
  assert.match(settings,/this\.s\.loading\) \{ Text\(this\.tx\('正在读取 Bot 列表…'/);
  assert.match(settings,/if \(c\.state === 'needs-sign-in'\) return this\.tx\('需要登录', 'Sign in needed'\)/);
});

test('home always shows the fixed needs entry with its count and opens the list',()=>{
  assert.doesNotMatch(index,/if \(this\.state\.needs\.length > 0\) \{\s*Button\(/);
  assert.match(index,/Button\(needsEntryText\(this\.label\('需要处理 · \{n\} 项', 'Needs you · \{n\}'\), this\.state\.needs\.length\)\)/);
  assert.match(index,/this\.showNeeds = true;/);
  assert.match(index,/if \(this\.showNeeds\) \{\s*this\.needsPage\(\)/);
  assert.match(index,/没有待处理的事项|Nothing needs you right now/);
});

test('home search opens from a compact button and the main Bot is not listed twice',()=>{
  assert.match(index,/AppIconButton\(\{ iconName: 'search'[^\n]*this\.searching = !this\.searching/);
  assert.match(index,/this\.searching = !this\.searching/);
  assert.match(index,/if \(this\.searching\) \{\s*Row\(\) \{/);
  assert.match(index,/private homeRows\(\): RelayConversation\[\]/);
  assert.match(index,/\.filter\(item => item\.id !== chief\?\.id\)/);
  assert.match(index,/ForEach\(this\.homeRows\(\)/);
});

test('rescan preserves existing pairing and explains pending-message protection',()=>{
  assert.match(index,/扫描会替换当前保存的电脑配对，但不会清除未确认消息/);
  assert.match(index,/if \(this.state.pending\) \{[\s\S]*暂不能重新扫码/);
  assert.match(index,/if \(!this.state.ready \|\| this.state.busy \|\| this.scanning \|\| this.state.pending\) return/);
  assert.doesNotMatch(index,/resetLocalState\(/);
});
