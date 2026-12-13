import { validateServerUrl, validateTlsPin } from '../network/Protocol';
export interface PairingConfig { url: string; serverId: string; code: string; tlsPin?: string; }
/** The same payload is accepted from a QR scan or clipboard paste. */
export function parsePairing(input: string): PairingConfig {
  if (input.length > 16384) throw new Error('配对内容过长，请重新生成配对二维码。');
  let value: PairingConfig;
  try { value = JSON.parse(input.trim()) as PairingConfig; }
  catch { throw new Error('请粘贴电脑端生成的完整配对 JSON。'); }
  if (!value || typeof value.url !== 'string' || typeof value.code !== 'string' ||
      typeof value.serverId !== 'string' || !value.code.trim() || !value.serverId.trim()) {
    throw new Error('配对信息缺少主机地址、主机标识或配对码。');
  }
  const url = validateServerUrl(value.url);
  const result: PairingConfig = { url: url, code: value.code, serverId: value.serverId };
  if (value.tlsPin !== undefined) result.tlsPin = validateTlsPin(value.tlsPin);
  return result;
}
