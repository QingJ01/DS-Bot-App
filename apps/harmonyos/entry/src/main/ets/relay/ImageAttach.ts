import { util } from '@kit.ArkTS';
import { fileIo } from '@kit.CoreFileKit';
import { image } from '@kit.ImageKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';

export interface RelayPhoto { mediaType: string; data: string; name: string }

const READ_LIMIT = 20 * 1024 * 1024;
const DIRECT_LIMIT = 1500 * 1024;

function sniff(buffer: ArrayBuffer): string {
  const view = new DataView(buffer);
  if (buffer.byteLength >= 3 && view.getUint8(0) === 0xff && view.getUint8(1) === 0xd8) return 'image/jpeg';
  if (buffer.byteLength >= 8 && view.getUint8(0) === 0x89 && view.getUint8(1) === 0x50 && view.getUint8(2) === 0x4e) return 'image/png';
  if (buffer.byteLength >= 6 && view.getUint8(0) === 0x47 && view.getUint8(1) === 0x49 && view.getUint8(2) === 0x46) return 'image/gif';
  if (buffer.byteLength >= 12 && view.getUint8(0) === 0x52 && view.getUint8(1) === 0x49 && view.getUint8(8) === 0x57 && view.getUint8(9) === 0x45) return 'image/webp';
  return '';
}

function encode(buffer: ArrayBuffer): string {
  return new util.Base64Helper().encodeToStringSync(new Uint8Array(buffer));
}

function fileName(uri: string, mediaType: string): string {
  const slash = uri.lastIndexOf('/');
  const raw = slash >= 0 ? uri.substring(slash + 1) : '';
  if (raw !== '' && raw.indexOf('.') > 0) return raw;
  if (mediaType === 'image/png') return 'photo.png';
  if (mediaType === 'image/webp') return 'photo.webp';
  if (mediaType === 'image/gif') return 'photo.gif';
  return 'photo.jpg';
}

async function packJpeg(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const source = image.createImageSource(buffer);
  const pixel = await source.createPixelMap();
  const packer = image.createImagePacker();
  const packed = await packer.packing(pixel, { format: 'image/jpeg', quality: 80 });
  await pixel.release();
  await source.release();
  if (packed instanceof ArrayBuffer) return packed;
  throw new Error('图片压缩失败。');
}

async function readRelayPhoto(uri: string): Promise<RelayPhoto> {
  const file = fileIo.openSync(uri, fileIo.OpenMode.READ_ONLY);
  try {
    const size = fileIo.statSync(file.fd).size;
    if (size <= 0 || size > READ_LIMIT) throw new Error('这张图片太大，无法发送。');
    const buffer = new ArrayBuffer(size);
    const read = fileIo.readSync(file.fd, buffer);
    if (read !== size) throw new Error('无法读取所选图片。');
    const mediaType = sniff(buffer);
    if (mediaType !== '' && size <= DIRECT_LIMIT) return { mediaType, data: encode(buffer), name: fileName(uri, mediaType) };
    const packed = await packJpeg(buffer);
    if (packed.byteLength <= 0 || packed.byteLength > READ_LIMIT) throw new Error('这张图片压缩后仍然太大。');
    return { mediaType: 'image/jpeg', data: encode(packed), name: 'photo.jpg' };
  } finally {
    fileIo.closeSync(file);
  }
}

/** Uses the system photo picker. Cancelling returns no photos and does not throw. */
export async function pickRelayPhotos(): Promise<RelayPhoto[]> {
  const options = new photoAccessHelper.PhotoSelectOptions();
  options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE;
  options.maxSelectNumber = 9;
  const picker = new photoAccessHelper.PhotoViewPicker();
  let uris: Array<string> = [];
  try {
    const result = await picker.select(options);
    uris = result.photoUris;
  } catch {
    return [];
  }
  const photos: RelayPhoto[] = [];
  for (let index = 0; index < uris.length; index++) photos.push(await readRelayPhoto(uris[index]));
  return photos;
}
