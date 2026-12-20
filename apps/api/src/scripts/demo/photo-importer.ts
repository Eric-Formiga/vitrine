import sharp from 'sharp';

import type { DemoPhoto } from './photos.js';

// Busca a foto na origem e a prepara para o Storage: lado maior de até 1600 px, em WebP
// (ASM-039). Fica fora do seed para o teste trocar a rede por uma foto de mentira.

export const LONGEST_SIDE_PX = 1600;
const WEBP_QUALITY = 82;
/** Uma foto original de câmera passa de 10 MB; acima disto, desconfie do endereço. */
const DOWNLOAD_MAX_BYTES = 40 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;

export interface PreparedPhoto {
  body: Uint8Array;
  contentType: 'image/webp';
}

/** De onde o seed tira os bytes de cada foto. */
export interface PhotoSource {
  load(photo: DemoPhoto): Promise<PreparedPhoto>;
}

/** Reduz e converte: respeita a orientação do arquivo e nunca amplia. */
export async function reducePhoto(original: Uint8Array): Promise<PreparedPhoto> {
  const body = await sharp(original)
    .rotate()
    .resize({ width: LONGEST_SIDE_PX, height: LONGEST_SIDE_PX, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();
  return { body, contentType: 'image/webp' };
}

export class PhotoDownloadError extends Error {
  constructor(photo: Pick<DemoPhoto, 'id' | 'imageUrl'>, reason: string) {
    super(`Não consegui baixar a foto ${photo.id} (${photo.imageUrl}): ${reason}`);
    this.name = 'PhotoDownloadError';
  }
}

export class HttpPhotoSource implements PhotoSource {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async load(photo: DemoPhoto): Promise<PreparedPhoto> {
    const response = await this.fetchImpl(photo.imageUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) throw new PhotoDownloadError(photo, `a origem respondeu ${response.status}`);
    if (!response.headers.get('content-type')?.startsWith('image/')) {
      throw new PhotoDownloadError(photo, 'a resposta não é uma imagem');
    }
    const original = new Uint8Array(await response.arrayBuffer());
    if (original.byteLength > DOWNLOAD_MAX_BYTES) throw new PhotoDownloadError(photo, 'o arquivo é grande demais');
    return reducePhoto(original);
  }
}
