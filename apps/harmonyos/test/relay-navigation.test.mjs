import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index=fs.readFileSync(new URL('../entry/src/main/ets/pages/RelayIndex.ets',import.meta.url),'utf8');
const settings=fs.readFileSync(new URL('../entry/src/main/ets/components/SettingsPanel.ets',import.meta.url),'utf8');

test('computer settings opens the real connection screen while offline and from the drawer',()=>{
 assert.match(index,/private openComputerConnection\(\): void \{[^}]*showConnectionInfo = true/s);
 assert.doesNotMatch(index,/Text\(this\.label\('电脑连接', 'Computer connection'\)\)/);
 assert.match(index,/Button\('电脑连接'\)[\s\S]*onClick\(\(\) => \{ this.openComputerConnection\(\); \}/);
 assert.match(settings,/onManageComputer: \(\) => void = \(\) => \{\}/);
 assert.match(settings,/page === 'computer'\) \{ this.computerPage\(\)/);
 assert.match(settings,/onClick\(\(\) => \{ this.onManageComputer\(\); \}/);
 assert.doesNotMatch(settings,/请在首页「连接信息」中操作/);
});

test('rescan preserves existing pairing and explains pending-message protection',()=>{
 assert.match(index,/扫描会替换当前保存的电脑配对，但不会清除未确认消息/);
 assert.match(index,/if \(this.state.pending\) \{[\s\S]*暂不能重新扫码/);
 assert.match(index,/if \(!this.state.ready \|\| this.state.busy \|\| this.scanning \|\| this.state.pending\) return/);
 assert.doesNotMatch(index,/resetLocalState\(/);
});
