import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Source-level guard: while the page's audio cannot load, the animation timer is the playback
 * clock, and the <audio> element's `timeupdate` must not overwrite it. Every retry load fires a
 * `timeupdate` at 0, which dragged deck XWa9U7auJD's custom animation back to its first frame
 * every ~0.8 s (2026-11-12).
 */
const here = path.dirname(new URL(import.meta.url).pathname);

test('onTimeUpdate ignores the audio element while the page audio is unusable', () => {
  const src = fs.readFileSync(path.resolve(here, '../PlayPage.tsx'), 'utf8');
  const start = src.indexOf('onTimeUpdate={');
  assert.ok(start > 0, 'the <audio> onTimeUpdate handler is found');
  const handler = src.slice(start, src.indexOf('onPlay={', start));
  const guard = handler.indexOf('if (!currentPageAudioUsable) return;');
  const set = handler.indexOf('setCurrentTime(');
  assert.ok(guard >= 0, 'the handler checks currentPageAudioUsable');
  assert.ok(set > guard, 'and returns before setting the playback time');
});
