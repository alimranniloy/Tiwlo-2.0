import { uploadNewsAssetApi } from '../api/newsApi';
import type { MediaAsset, NewsUploadFolder } from '../types/news';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const ALLOWED_DOC_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf']);

export function isSafeImageSrc(url?: string): boolean {
  if (!url) return false;
  if (
    url.startsWith('/api/news/uploads/') ||
    url.startsWith('/api/uploads/') ||
    url.startsWith('/news-assets/')
  ) {
    return true;
  }
  return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function validateUploadFile(file: File, { allowPdf = false }: { allowPdf?: boolean } = {}): void {
  const allowed = allowPdf ? ALLOWED_DOC_TYPES : ALLOWED_TYPES;
  if (!allowed.has(file.type)) {
    throw new Error(
      allowPdf
        ? 'Only PNG, JPEG, WebP, GIF, or PDF documents are supported.'
        : 'Only PNG, JPEG, WebP, or GIF images are supported.',
    );
  }
  const limit = allowPdf ? 12 * 1024 * 1024 : MAX_IMAGE_BYTES;
  if (file.size > limit) {
    throw new Error(`File size must be under ${Math.round(limit / (1024 * 1024))} MB.`);
  }
}

export async function uploadImageFile(
  file: File,
  options: {
    folder?: NewsUploadFolder;
    section?: string;
    articleId?: string;
    ownerScope?: string;
    allowPdf?: boolean;
  } = {},
): Promise<MediaAsset> {
  validateUploadFile(file, { allowPdf: Boolean(options.allowPdf || options.folder === 'files') });
  return uploadNewsAssetApi({
    folder: options.folder || 'photos',
    file,
    name: file.name,
    section: options.section || '',
    articleId: options.articleId || '',
    ownerScope: options.ownerScope || '',
  });
}
