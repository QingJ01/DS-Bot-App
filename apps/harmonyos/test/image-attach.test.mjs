import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(
  new URL('../entry/src/main/ets/relay/ImageAttach.ts', import.meta.url),
  'utf8',
);

test('the picker allows eight photos and an image stays under 10 MiB', () => {
  assert.match(source, /export const MAX_PHOTOS = 8;/);
  assert.match(source, /export const IMAGE_LIMIT = 10 \* 1024 \* 1024;/);
  assert.match(source, /options\.maxSelectNumber = MAX_PHOTOS;/);
  assert.match(source, /size > IMAGE_LIMIT/);
  assert.match(source, /packed\.byteLength > IMAGE_LIMIT/);
  assert.doesNotMatch(source, /maxSelectNumber = 9/);
  assert.doesNotMatch(source, /20 \* 1024 \* 1024/);
});

test('reading and encoding never block the UI thread', () => {
  assert.doesNotMatch(source, /encodeToStringSync/);
  assert.doesNotMatch(source, /openSync/);
  assert.doesNotMatch(source, /statSync/);
  assert.doesNotMatch(source, /readSync/);
  assert.doesNotMatch(source, /closeSync/);
  assert.match(source, /await fileIo\.open\(uri, fileIo\.OpenMode\.READ_ONLY\)/);
  assert.match(source, /await fileIo\.stat\(file\.fd\)/);
  assert.match(source, /await fileIo\.read\(file\.fd, buffer\)/);
  assert.match(source, /await fileIo\.close\(file\)/);
  assert.match(source, /encodeToString\(new Uint8Array\(buffer\)\)/);
});

test('the exported shape callers depend on stays the same', () => {
  assert.match(source, /export interface RelayPhoto \{ mediaType: string; data: string; name: string \}/);
  assert.match(source, /export async function pickRelayPhotos\(\): Promise<RelayPhoto\[\]>/);
  assert.match(source, /photos\.length < MAX_PHOTOS/);
  assert.match(source, /catch \{\s*return \[\];/);
});

test('the composer caps selection at MAX_PHOTOS across repeated picks', () => {
  const page = fs.readFileSync(
    new URL('../entry/src/main/ets/pages/RelayIndex.ets', import.meta.url),
    'utf8',
  );
  assert.match(page, /import \{ pickRelayPhotos, pickRelayPhotoFromCamera, pickRelayImagesFromFiles, saveRelayImage, MAX_PHOTOS \} from '\.\.\/relay\/ImageAttach';/);
  assert.doesNotMatch(page, /slice\(0, 9\)/);
  const room = /const room = MAX_PHOTOS - this\.photos\.length;\s*if \(room <= 0\) \{ this\.localError = '[^']*'; return; \}\s*const accepted = picked\.slice\(0, room\);/;
  assert.match(page, room);
  assert.match(page, /removePhoto\(index: number\): void/);
  assert.match(page, /最多选择 8 张图片/);
});

test('camera, document image picker and save-to-file entry points exist and honour MAX_PHOTOS', () => {
  assert.match(source, /export async function pickRelayPhotoFromCamera\(context: common\.UIAbilityContext\)/);
  assert.match(source, /cameraPicker\.pick\(context, \[cameraPicker\.PickerMediaType\.PHOTO\]/);
  assert.match(source, /export async function pickRelayImagesFromFiles\(context: common\.UIAbilityContext\)/);
  assert.match(source, /options\.fileSuffixFilters = \['图片\|\.jpg,\.jpeg,\.png,\.webp,\.gif'\]/);
  assert.match(source, /export async function saveRelayImage\(context: common\.UIAbilityContext, dataUrl: string, name: string\)/);
  assert.match(source, /DocumentSaveOptions/);
  const page = fs.readFileSync(new URL('../entry/src/main/ets/pages/RelayIndex.ets', import.meta.url), 'utf8');
  assert.match(page, /private appendPhotos\(picked: RelayPhoto\[\]\): void/);
  assert.match(page, /attachCameraPhoto\(\)/);
  assert.match(page, /attachFileImages\(\)/);
  assert.match(page, /saveZoom\(\)/);
  assert.match(page, /retryImage\(item: RelayChatItem, index: number\)/);
  assert.match(page, /imageUriAt\(item, index\)/);
});

