import { generateKeyPair, deviceIdFor, NoiseIkSession, createNoisePrologue } from './native-link';
import { TextEncoder, TextDecoder } from './NativeRuntime';
import { parsePhoneOffer } from './RelayConnection';
/** On-device runtime check before asking for a real QR. Fixed synthetic keys are never used as device identities. */
export function verifyNativeRelayCrypto(): void {
  const phone = generateKeyPair(new Uint8Array(32).fill(1));
  // Public deterministic vector from the official Node implementation, not a real device identity.
  if (deviceIdFor(phone.publicKey) !== 'd-GpLyOFLckI2XMWo7E1eCgQ') {
    throw new Error('本机公钥编码或身份指纹自检失败，未请求真实配对。');
  }
  const offer = parsePhoneOffer('dsbot://pair?v=1&server=' + encodeURIComponent('wss://relay.invalid/v1/link') +
    '&host=d-GpLyOFLckI2XMWo7E1eCgQ&key=' + phone.publicKey + '&code=native-self-test&name=' + encodeURIComponent('测试电脑'));
  if (offer.name !== '测试电脑' || offer.hostDeviceId !== 'd-GpLyOFLckI2XMWo7E1eCgQ') {
    throw new Error('本机配对链接解析自检失败，未请求真实配对。');
  }
  const host = generateKeyPair(new Uint8Array(32).fill(2));
  const prologue = createNoisePrologue('native-self-test', deviceIdFor(host.publicKey), deviceIdFor(phone.publicKey));
  const initiator = new NoiseIkSession({ role: 'initiator', localPrivateKey: phone.privateKey, localPublicKey: phone.publicKey, remotePublicKey: host.publicKey, prologue });
  const responder = new NoiseIkSession({ role: 'responder', localPrivateKey: host.privateKey, localPublicKey: host.publicKey, remotePublicKey: phone.publicKey, prologue });
  try {
    const codec = new TextEncoder();
    responder.readHandshake(initiator.writeHandshake(codec.encode('test-client')));
    const response = initiator.readHandshake(responder.writeHandshake(codec.encode('test-host')));
    if (!initiator.complete || !responder.complete || new TextDecoder().decode(response) !== 'test-host') throw new Error('Noise handshake runtime self-test failed.');
    const plain = codec.encode('加密互通 self-test 🐟');
    const decoded = responder.decrypt(initiator.encrypt(plain));
    if (new TextDecoder().decode(decoded) !== '加密互通 self-test 🐟') throw new Error('Noise encrypted transport runtime self-test failed.');
  } finally { initiator.destroy(); responder.destroy(); }
}
