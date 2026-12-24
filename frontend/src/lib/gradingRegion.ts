import type { GradingRegion } from './api';

/** 照片上兩點（佔寬、高的比例）拖出的區域；超出照片的部分切掉，幾乎沒有拖動就當作誤觸。 */
export function regionFromDrag(photo: number, a: { x: number; y: number }, b: { x: number; y: number }): GradingRegion | null {
  const clamp = (n: number): number => Math.min(Math.max(n, 0), 1);
  const region = {
    photo,
    left: clamp(Math.min(a.x, b.x)),
    top: clamp(Math.min(a.y, b.y)),
    right: clamp(Math.max(a.x, b.x)),
    bottom: clamp(Math.max(a.y, b.y)),
  };
  return region.right - region.left < 0.01 || region.bottom - region.top < 0.005 ? null : region;
}
