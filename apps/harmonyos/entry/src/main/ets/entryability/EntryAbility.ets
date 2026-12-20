import { UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { authCallbackInbox } from '../relay/AuthCallbackInbox';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want): void { this.captureAuth(want); }
  onNewWant(want: Want): void { this.captureAuth(want); }
  private captureAuth(want: Want): void {
    const uri = want.uri;
    if (uri) authCallbackInbox.capture(uri);
  }
  onForeground(): void { AppStorage.setOrCreate('harmonyRelayForeground', true); }
  onBackground(): void { AppStorage.setOrCreate('harmonyRelayForeground', false); }
  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/RelayIndex', (error) => {
      if (error.code) {
        console.error('Unable to open DS Bot Preview.');
      }
    });
  }
}
