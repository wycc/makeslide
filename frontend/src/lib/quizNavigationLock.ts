import { useSyncExternalStore } from 'react';

/**
 * 作答鎖（docs/quiz-robustness-fixes.md #9）：學生作答中時，由測驗頁設定這把鎖，App 的路由不管網址
 * 被「上一頁」手勢或任何連結改成什麼，都繼續渲染同一個測驗頁並把網址改回來。測驗頁因此不會卸載，
 * 監考狀態、錄影、全螢幕與作答都不中斷——原本回到測驗頁是一次新的掛載，嚴格模式會直接鎖卷。
 *
 * 只放在記憶體：整頁重新載入後由測驗頁自己重新判斷；也不會因為殘留的狀態把學生困在測驗頁。
 */
export interface QuizNavigationLock {
  /** 測驗頁的路由路徑（含查詢字串，例如分享連結的 ?share=）。 */
  path: string;
}

let current: QuizNavigationLock | null = null;
const listeners = new Set<() => void>();

export function setQuizNavigationLock(lock: QuizNavigationLock | null): void {
  if (current === lock || (current && lock && current.path === lock.path)) return;
  current = lock;
  for (const listener of listeners) listener();
}

export function getQuizNavigationLock(): QuizNavigationLock | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useQuizNavigationLock(): QuizNavigationLock | null {
  return useSyncExternalStore(subscribe, getQuizNavigationLock, getQuizNavigationLock);
}

/** 目前網址（pathname＋search）是否已經是被鎖定的測驗頁。 */
export function isAtLockedPath(lock: QuizNavigationLock, pathname: string, search: string): boolean {
  return `${pathname}${search}` === lock.path;
}
