import test from 'node:test';
import assert from 'node:assert/strict';
import { enqueuePendingAttempt, hasPendingAttempt, listPendingAttempts, removePendingAttempt } from './quizPendingAttempts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    map,
  };
}

const item = (clientId: string, answers: Record<string, number[]>, pdfId = 'pdf-1') => ({
  pdfId,
  quizId: 7,
  payload: { client_id: clientId, session_id: 'qs-1', code: 'S01', answers },
});

test('queued attempts survive until removed and keep only the newest per client', () => {
  const store = memoryStorage();
  enqueuePendingAttempt(item('c1', { q1: [0] }), store);
  enqueuePendingAttempt(item('c1', { q1: [1] }), store);
  enqueuePendingAttempt(item('c2', { q1: [1] }), store);
  enqueuePendingAttempt(item('c3', { q1: [1] }, 'pdf-2'), store);
  const list = listPendingAttempts('pdf-1', store);
  assert.equal(list.length, 2);
  assert.deepEqual(list.find((a) => a.payload.client_id === 'c1')?.payload.answers, { q1: [1] });
  assert.ok(hasPendingAttempt('pdf-1', 7, 'qs-1', 'c2', store));

  removePendingAttempt('pdf-1', 7, 'qs-1', 'c1', store);
  removePendingAttempt('pdf-1', 7, 'qs-1', 'c2', store);
  assert.equal(listPendingAttempts('pdf-1', store).length, 0);
  assert.equal(listPendingAttempts('pdf-2', store).length, 1);
  removePendingAttempt('pdf-2', 7, 'qs-1', 'c3', store);
  assert.equal(store.map.size, 0, 'an empty queue removes the key');
});

test('corrupt or foreign data is ignored', () => {
  const store = memoryStorage();
  store.setItem('makeslide.quiz_pending_attempts', '{not json');
  assert.deepEqual(listPendingAttempts('pdf-1', store), []);
  store.setItem('makeslide.quiz_pending_attempts', JSON.stringify([{ pdfId: 'pdf-1' }, 3, null]));
  assert.deepEqual(listPendingAttempts('pdf-1', store), []);
  enqueuePendingAttempt(item('c1', {}), store);
  assert.equal(listPendingAttempts('pdf-1', store).length, 1);
});
