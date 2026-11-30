// 응가 사진 줄이기: 원본(긴 변 720px)과 썸네일(160px 정사각형)을 data URL로 만든다.
// 720px·품질 0.6이면 한 장에 대략 40~80KB.
const FULL = 720;
const THUMB = 160;
const QUALITY = 0.6;

function encode(canvas) {
  const webp = canvas.toDataURL('image/webp', QUALITY);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', QUALITY);
}

export async function compressPhoto(file) {
  const bmp = await createImageBitmap(file);
  try {
    const r = Math.min(1, FULL / Math.max(bmp.width, bmp.height));
    const full = document.createElement('canvas');
    full.width = Math.round(bmp.width * r);
    full.height = Math.round(bmp.height * r);
    full.getContext('2d').drawImage(bmp, 0, 0, full.width, full.height);

    const thumb = document.createElement('canvas');
    thumb.width = thumb.height = THUMB;
    const s = Math.min(bmp.width, bmp.height);
    thumb.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, THUMB, THUMB);

    return { data: encode(full), thumb: encode(thumb) };
  } finally {
    bmp.close?.();
  }
}

/** 바이트를 사람이 읽기 쉬운 단위로 */
export function fmtBytes(n) {
  if (n < 1024 * 1024) return `${Math.max(0, Math.round(n / 1024))}KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 100 * 1024 * 1024 ? 1 : 0)}MB`;
  return `${(n / 1024 ** 3).toFixed(2)}GB`;
}
