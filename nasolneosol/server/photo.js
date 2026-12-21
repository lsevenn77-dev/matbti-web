// 프로필 사진 WebP 자동 변환
// - 브라우저가 WebP 로 못 만드는 경우(iPhone Safari 등 JPEG 로 올라옴)도 서버에서 WebP 로 바꿔 저장한다
// - 가운데 정사각형으로 잘라 MAX_SIDE 이하로 줄이고, 사진 속 회전 정보(EXIF)를 반영한다
// - sharp 가 없거나 변환에 실패하면 원본을 그대로 쓴다 (가입·프로필 수정이 막히지 않게)

const MAX_SIDE = 512;
const QUALITY = 82;

let sharpPromise = null;
function loadSharp() {
  sharpPromise ??= import('sharp').then((m) => m.default).catch(() => {
    console.warn('[photo] sharp 를 불러오지 못해 사진을 원본 형식으로 저장한다 (npm install 필요)');
    return null;
  });
  return sharpPromise;
}

/**
 * 폰이 보낸 원본 사진을 프로필용 작은 정사각형(360px WebP)으로. 저장하지 않고 돌려주기만 한다.
 * JPEG 은 sharp 가 줄이면서 읽으므로 큰 사진도 메모리를 적게 쓴다
 * @param {Buffer} buf
 * @returns {Promise<string>} data URL
 */
export async function shrinkPhoto(buf) {
  const sharp = await loadSharp();
  if (!sharp) throw new Error('sharp 없음');
  const { format } = await sharp(buf).metadata();
  if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error('지원하지 않는 형식');
  const out = await sharp(buf, { limitInputPixels: 210e6, sequentialRead: true }).rotate().resize(360, 360, { fit: 'cover', position: 'centre' }).webp({ quality: QUALITY }).toBuffer();
  return `data:image/webp;base64,${out.toString('base64')}`;
}

/**
 * @param {{ buf: Buffer, mime: string }} photo  decodeDataUrl 결과
 * @returns {Promise<{ buf: Buffer, mime: string }>}
 */
export async function toWebp({ buf, mime }) {
  if (mime === 'image/svg+xml') return { buf, mime };
  const sharp = await loadSharp();
  if (!sharp) return { buf, mime };
  try {
    const out = await sharp(buf, { failOn: 'error' })
      .rotate()
      .resize(MAX_SIDE, MAX_SIDE, { fit: 'cover', position: 'centre', withoutEnlargement: true })
      .webp({ quality: QUALITY })
      .toBuffer();
    return { buf: out, mime: 'image/webp' };
  } catch (e) {
    console.warn('[photo] WebP 변환 실패, 원본 저장:', e.message);
    return { buf, mime };
  }
}
