import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cameraConstraints, listCameras, openCamera, usesNativeCamera } from './paperSheetCamera';

const saved = new Map(['navigator', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
const stub = (key: string, value: unknown) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
afterEach(() => {
  for (const [k, d] of saved) {
    if (d) Object.defineProperty(globalThis, k, d);
    else delete (globalThis as Record<string, unknown>)[k];
  }
});

/** 模擬 getUserMedia：依序回傳或丟出 results，並記下每次要求的 deviceId。 */
function stubCamera(results: unknown[]) {
  const asked: unknown[] = [];
  stub('navigator', {
    mediaDevices: {
      getUserMedia: async (c: MediaStreamConstraints) => {
        asked.push((c.video as MediaTrackConstraints).deviceId);
        const r = results.shift();
        if (r instanceof Error) throw r;
        return r;
      },
      enumerateDevices: async () => [{ kind: 'audioinput' }, { kind: 'videoinput', deviceId: 'a' }],
    },
  });
  return asked;
}
const failure = (name: string) => Object.assign(new Error(name), { name });

test('only touch-first devices use the native camera app', () => {
  stub('window', { matchMedia: () => ({ matches: true }) });
  assert.equal(usesNativeCamera(), true);
  stub('window', { matchMedia: () => ({ matches: false }) });
  assert.equal(usesNativeCamera(), false);
});

test('constraints ask for high resolution and only pin a device when one is chosen', () => {
  assert.equal('deviceId' in (cameraConstraints('').video as object), false);
  assert.deepEqual((cameraConstraints('x').video as MediaTrackConstraints).deviceId, { exact: 'x' });
  assert.deepEqual((cameraConstraints('').video as MediaTrackConstraints).height, { ideal: 2160 });
});

test('falls back to the default camera when the remembered one is gone', async () => {
  const asked = stubCamera([failure('OverconstrainedError'), 'stream']);
  assert.equal(await openCamera('gone'), 'stream');
  assert.deepEqual(asked, [{ exact: 'gone' }, undefined]);
});

test('does not retry when permission is denied', async () => {
  const asked = stubCamera([failure('NotAllowedError'), 'stream']);
  await assert.rejects(openCamera('x'), { name: 'NotAllowedError' });
  assert.equal(asked.length, 1);
});

test('lists only video inputs', async () => {
  stubCamera([]);
  assert.deepEqual((await listCameras()).map((d) => d.deviceId), ['a']);
});
