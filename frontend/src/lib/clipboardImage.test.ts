import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataUrlToFile, extractImageFileFromDataTransfer } from './clipboardImage';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

function fakeTransfer(items: Array<Partial<DataTransferItem>>, files: File[] = []): DataTransfer {
  return { items, files } as unknown as DataTransfer;
}

test('dataUrlToFile decodes mime and bytes', () => {
  const file = dataUrlToFile(PNG_DATA_URL);
  assert.ok(file);
  assert.equal(file.type, 'image/png');
  assert.equal(file.size, 8);
});

test('prefers a real image file on the clipboard', async () => {
  const img = new File([new Uint8Array([1, 2])], 'shot.png', { type: 'image/png' });
  const got = await extractImageFileFromDataTransfer(
    fakeTransfer([{ kind: 'file', type: 'image/png', getAsFile: () => img }]),
  );
  assert.equal(got, img);
});

test('falls back to an <img> data URL inside pasted HTML', async () => {
  const got = await extractImageFileFromDataTransfer(
    fakeTransfer([
      { kind: 'string', type: 'text/html', getAsString: (cb: (s: string) => void) => cb(`<p><img src="${PNG_DATA_URL}"></p>`) } as Partial<DataTransferItem>,
    ]),
  );
  assert.equal(got?.type, 'image/png');
});

test('uses dropped files when items is empty, and returns null for text only', async () => {
  const img = new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' });
  assert.equal(await extractImageFileFromDataTransfer(fakeTransfer([], [img])), img);
  const none = await extractImageFileFromDataTransfer(
    fakeTransfer([{ kind: 'string', type: 'text/plain', getAsString: (cb: (s: string) => void) => cb('hi') } as Partial<DataTransferItem>]),
  );
  assert.equal(none, null);
});
