import { util } from '@kit.ArkTS';
import { fileIo, picker } from '@kit.CoreFileKit';
import { image } from '@kit.ImageKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { camera, cameraPicker } from '@kit.CameraKit';
import { common } from '@kit.AbilityKit';

export interface RelayPhoto { mediaType: string; data: string; name: string }

// The phone app sends up to eight attachments, and an image has to stay under 10 MiB.
export const MAX_PHOTOS = 8;
export const IMAGE_LIMIT = 10 * 1024 * 1024;
// Anything larger is re-encoded as JPEG before it travels.
const DIRECT_LIMIT = 1500 * 1024;

function sniff(buffer: ArrayBuffer): string {
  const view = new DataView(buffer);
  if (buffer.byteLength >= 3 && view.getUint8(0) === 0xff && view.getUint8(1) === 0xd8) return 'image/jpeg';
  if (buffer.byteLength >= 8 && view.getUint8(0) === 0x89 && view.getUint8(1) === 0x50 && view.getUint8(2) === 0x4e) return 'image/png';
  if (buffer.byteLength >= 6 && view.getUint8(0) === 0x47 && view.getUint8(1) === 0x49 && view.getUint8(2) === 0x46) return 'image/gif';
  if (buffer.byteLength >= 12 && view.getUint8(0) === 0x52 && view.getUint8(1) === 0x49 && view.getUint8(8) === 0x57 && view.getUint8(9) === 0x45) return 'image/webp';
  return '';
}

// Encoding a few megabytes blocks the UI thread, so it never runs synchronously.
async function encode(buffer: ArrayBuffer): Promise<string> {
  return new util.Base64Helper().encodeToString(new Uint8Array(buffer));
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
  const file = await fileIo.open(uri, fileIo.OpenMode.READ_ONLY);
  try {
    const size = (await fileIo.stat(file.fd)).size;
    if (size <= 0 || size > IMAGE_LIMIT) throw new Error('这张图片太大，无法发送。');
    const buffer = new ArrayBuffer(size);
    const read = await fileIo.read(file.fd, buffer);
    if (read !== size) throw new Error('无法读取所选图片。');
    const mediaType = sniff(buffer);
    if (mediaType !== '' && size <= DIRECT_LIMIT) return { mediaType, data: await encode(buffer), name: fileName(uri, mediaType) };
    const packed = await packJpeg(buffer);
    if (packed.byteLength <= 0 || packed.byteLength > IMAGE_LIMIT) throw new Error('这张图片压缩后仍然太大。');
    return { mediaType: 'image/jpeg', data: await encode(packed), name: 'photo.jpg' };
  } finally {
    await fileIo.close(file);
  }
}

/** Uses the system photo picker. Cancelling returns no photos and does not throw. */
export async function pickRelayPhotos(): Promise<RelayPhoto[]> {
  const options = new photoAccessHelper.PhotoSelectOptions();
  options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE;
  options.maxSelectNumber = MAX_PHOTOS;
  const picker = new photoAccessHelper.PhotoViewPicker();
  let uris: Array<string> = [];
  try {
    const result = await picker.select(options);
    uris = result.photoUris;
  } catch {
    return [];
  }
  const photos: RelayPhoto[] = [];
  // One photo at a time: each read holds its whole file in memory.
  for (let index = 0; index < uris.length && photos.length < MAX_PHOTOS; index++) photos.push(await readRelayPhoto(uris[index]));
  return photos;
}

/** Opens the system camera picker and returns the captured photo (no gallery permission needed). */
export async function pickRelayPhotoFromCamera(context: common.UIAbilityContext): Promise<RelayPhoto[]> {
  try {
    const result = await cameraPicker.pick(context, [cameraPicker.PickerMediaType.PHOTO], {
      cameraPosition: camera.CameraPosition.CAMERA_POSITION_BACK,
    });
    if (!result || !result.resultUri) return [];
    return [await readRelayPhoto(result.resultUri)];
  } catch {
    return [];
  }
}

/** Lets the person pick image files through the system document picker. */
export async function pickRelayImagesFromFiles(context: common.UIAbilityContext): Promise<RelayPhoto[]> {
  try {
    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = MAX_PHOTOS;
    options.fileSuffixFilters = ['图片|.jpg,.jpeg,.png,.webp,.gif'];
    const documentPicker = new picker.DocumentViewPicker(context);
    const uris = await documentPicker.select(options);
    const photos: RelayPhoto[] = [];
    for (let index = 0; index < uris.length && photos.length < MAX_PHOTOS; index++) photos.push(await readRelayPhoto(uris[index]));
    return photos;
  } catch {
    return [];
  }
}

/** Saves a received data:image/... URL through the system document save picker. */
export async function saveRelayImage(context: common.UIAbilityContext, dataUrl: string, name: string): Promise<boolean> {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:image/') || comma < 0) return false;
  try {
    const bytes = new util.Base64Helper().decodeSync(dataUrl.slice(comma + 1));
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [name || 'photo.jpg'];
    const documentPicker = new picker.DocumentViewPicker(context);
    const uris = await documentPicker.save(options);
    if (!uris || uris.length === 0) return false;
    const file = await fileIo.open(uris[0], fileIo.OpenMode.READ_WRITE);
    try {
      await fileIo.write(file.fd, bytes.buffer);
    } finally {
      await fileIo.close(file);
    }
    return true;
  } catch {
    return false;
  }
}
