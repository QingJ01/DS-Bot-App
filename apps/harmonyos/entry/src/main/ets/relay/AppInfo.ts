import { bundleManager } from '@kit.AbilityKit';

export const APP_NAME: string = 'DS Bot HS';

export function appVersionLabel(): string {
  try {
    const info = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);
    return APP_NAME + ' · HarmonyOS ' + info.versionName + ' (' + info.versionCode.toString() + ')';
  } catch {
    return APP_NAME + ' · HarmonyOS';
  }
}
