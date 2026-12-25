const STORAGE_KEY = 'makeslide.paperSheetCamera';

/**
 * 手機、平板的 `<input capture>` 會開原生相機 App，畫質比頁面內拍照好，所以維持原做法；
 * 電腦版瀏覽器會忽略 `capture`、只開選檔視窗，要改用頁面內的攝影機。
 */
export function usesNativeCamera(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}

export function loadPreferredCamera(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function savePreferredCamera(deviceId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, deviceId);
  } catch {
    // 無痕模式等情況存不了：只是下次要重選。
  }
}

/** 答卷上的字很小：盡量要高解析度，不指定時多數攝影機只給 640×480。 */
export function cameraConstraints(deviceId: string): MediaStreamConstraints {
  return {
    audio: false,
    video: { width: { ideal: 3840 }, height: { ideal: 2160 }, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
  };
}

/** 開啟指定的攝影機；上次選的已經拔掉時退回瀏覽器預設的那一台。 */
export async function openCamera(deviceId: string): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia(cameraConstraints(deviceId));
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) {
      return navigator.mediaDevices.getUserMedia(cameraConstraints(''));
    }
    throw err;
  }
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
}
