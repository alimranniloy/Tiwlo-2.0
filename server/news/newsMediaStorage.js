import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scanPayloadForMalwareOrWebShell } from '../security/malwareGuardService.js';
import { createNewsId, queryNews } from './newsDb.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const NEWS_UPLOAD_FOLDERS = Object.freeze(['avatars', 'photos', 'files', 'media', 'posts']);
export const DEFAULT_NEWS_UPLOAD_ROOT = path.resolve(__dirname, '../../news/upload');

let activeUploadRoot = DEFAULT_NEWS_UPLOAD_ROOT;

export function setNewsUploadRootForTest(customRoot) {
  activeUploadRoot = customRoot ? path.resolve(customRoot) : DEFAULT_NEWS_UPLOAD_ROOT;
}

export function getNewsUploadRoot() {
  return activeUploadRoot;
}

export function ensureNewsUploadFolders() {
  const root = getNewsUploadRoot();
  fs.mkdirSync(root, { recursive: true });
  for (const folder of NEWS_UPLOAD_FOLDERS) {
    fs.mkdirSync(path.join(root, folder), { recursive: true });
  }
  return root;
}

function sanitizeSegment(value, fallback = 'item') {
  const clean = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64);
  return clean || fallback;
}

function parseBinaryUpload({ dataUrl, base64, buffer, mimeType }) {
  if (Buffer.isBuffer(buffer)) {
    return { buffer, declaredMime: String(mimeType || '').toLowerCase() };
  }
  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
    const match = /^data:([a-z0-9.+\-\/]+);base64,(.+)$/i.exec(dataUrl.trim());
    if (!match) {
      throw Object.assign(new Error('Invalid data URL upload payload.'), { statusCode: 400 });
    }
    return {
      buffer: Buffer.from(match[2], 'base64'),
      declaredMime: match[1].toLowerCase()
    };
  }
  if (typeof base64 === 'string' && base64.trim()) {
    return {
      buffer: Buffer.from(base64.trim(), 'base64'),
      declaredMime: String(mimeType || '').toLowerCase()
    };
  }
  throw Object.assign(new Error('Missing file payload for upload.'), { statusCode: 400 });
}

function detectTrustedBinaryFormat(buffer, { allowDocuments = false } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: 'png', mimeType: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' };
  }

  // WEBP: RIFF .... WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp' };
  }

  // GIF: GIF87a / GIF89a
  const gifHeader = buffer.subarray(0, 6).toString('ascii');
  if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
    return { ext: 'gif', mimeType: 'image/gif' };
  }

  // PDF (allowed only in 'files' verification bucket)
  if (allowDocuments && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { ext: 'pdf', mimeType: 'application/pdf' };
  }

  return null;
}

export async function storeNewsUpload({
  folder = 'photos',
  section = '',
  articleId = '',
  userId = '',
  reporterId = '',
  ownerScope = '',
  name = 'upload',
  dataUrl,
  base64,
  buffer,
  mimeType = '',
  source = 'uploaded'
} = {}) {
  const targetFolder = String(folder || '').trim().toLowerCase();
  if (!NEWS_UPLOAD_FOLDERS.includes(targetFolder)) {
    throw Object.assign(new Error(`Invalid upload folder "${folder}".`), { statusCode: 400 });
  }

  const allowDocuments = targetFolder === 'files';
  const parsed = parseBinaryUpload({ dataUrl, base64, buffer, mimeType });
  const maxBytes = allowDocuments ? 12 * 1024 * 1024 : 8 * 1024 * 1024;
  if (!parsed.buffer.length || parsed.buffer.length > maxBytes) {
    throw Object.assign(
      new Error(`File must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))}MB.`),
      { statusCode: 400 }
    );
  }

  const detected = detectTrustedBinaryFormat(parsed.buffer, { allowDocuments });
  if (!detected) {
    throw Object.assign(
      new Error(
        allowDocuments
          ? 'Only PNG, JPG, WEBP, GIF, or PDF verification files are allowed.'
          : 'Only verified PNG, JPG, WEBP, or GIF images are allowed.'
      ),
      { statusCode: 400 }
    );
  }

  // Run Tiwlo malware & web-shell signature check on uploaded head/tail bytes
  const inspectionWindow = parsed.buffer.length <= 65536
    ? parsed.buffer.toString('latin1')
    : `${parsed.buffer.subarray(0, 32768).toString('latin1')}\n${parsed.buffer.subarray(-32768).toString('latin1')}`;
  const malwareMatch = scanPayloadForMalwareOrWebShell(inspectionWindow, {
    filename: `${name}.${detected.ext}`,
    mimeType: detected.mimeType
  });
  if (malwareMatch?.detected) {
    throw Object.assign(new Error('Upload rejected by malware security guard.'), { statusCode: 400 });
  }

  ensureNewsUploadFolders();
  const root = getNewsUploadRoot();
  const folderRoot = path.resolve(root, targetFolder);

  const cleanBase = sanitizeSegment(path.parse(String(name || 'image')).name, 'asset').slice(0, 40);
  const stamp = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const filename = `${cleanBase}-${stamp}.${detected.ext}`;

  const relSegments = [];
  if (targetFolder === 'posts') {
    relSegments.push(sanitizeSegment(section || 'general', 'general'));
    if (articleId) relSegments.push(sanitizeSegment(articleId, 'draft'));
  } else if (targetFolder === 'files') {
    relSegments.push(sanitizeSegment(ownerScope || reporterId || userId || 'applicant', 'applicant'));
  } else if (targetFolder === 'avatars' && (userId || reporterId)) {
    relSegments.push(sanitizeSegment(reporterId || userId, 'member'));
  }
  relSegments.push(filename);

  const destPath = path.resolve(folderRoot, ...relSegments);
  if (!destPath.startsWith(folderRoot + path.sep)) {
    throw Object.assign(new Error('Invalid upload target path.'), { statusCode: 400 });
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, parsed.buffer);

  const storageRelPath = relSegments.join('/');
  const publicUrl = `/api/news/uploads/${targetFolder}/${storageRelPath}`;
  const sha256 = crypto.createHash('sha256').update(parsed.buffer).digest('hex');
  const id = createNewsId('med');
  const addedAt = new Date().toISOString().slice(0, 10);

  const { rows } = await queryNews(
    `INSERT INTO news_media (
       id, name, folder, category, section, article_id, user_id, reporter_id,
       storage_rel_path, url, mime_type, size_bytes, sha256, source, added_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING *`,
    [
      id,
      String(name || filename).slice(0, 180),
      targetFolder,
      targetFolder,
      String(section || '').slice(0, 128),
      articleId || null,
      userId || null,
      reporterId || null,
      `${targetFolder}/${storageRelPath}`,
      publicUrl,
      detected.mimeType,
      parsed.buffer.length,
      sha256,
      source === 'social_card' ? 'social_card' : 'uploaded',
      addedAt
    ]
  );

  const row = rows[0];
  return {
    id: row?.id || id,
    name: row?.name || String(name || filename),
    folder: targetFolder,
    section: section || '',
    articleId: articleId || undefined,
    url: publicUrl,
    storageRelPath: `${targetFolder}/${storageRelPath}`,
    mimeType: detected.mimeType,
    sizeBytes: parsed.buffer.length,
    source: row?.source || 'uploaded',
    addedAt
  };
}

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf'
};

export function resolveNewsUploadDiskPath(folder, subPath) {
  const cleanFolder = String(folder || '').trim().toLowerCase();
  if (!NEWS_UPLOAD_FOLDERS.includes(cleanFolder)) return null;

  const rawParts = String(subPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg.length > 0);
  if (rawParts.length === 0) return null;

  for (const part of rawParts) {
    if (part === '.' || part === '..' || part.includes('\0') || !/^[a-zA-Z0-9._-]+$/.test(part)) {
      return null;
    }
  }

  ensureNewsUploadFolders();
  const folderRoot = fs.realpathSync(path.resolve(getNewsUploadRoot(), cleanFolder));
  const candidate = path.resolve(folderRoot, ...rawParts);
  if (!candidate.startsWith(folderRoot + path.sep)) return null;
  if (!fs.existsSync(candidate)) return null;

  const realTarget = fs.realpathSync(candidate);
  if (!realTarget.startsWith(folderRoot + path.sep)) return null;
  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) return null;

  const ext = path.extname(realTarget).toLowerCase();
  const mimeType = MIME_BY_EXT[ext] || 'application/octet-stream';
  return { fullPath: realTarget, mimeType, size: stat.size };
}

export async function getNewsUploadFolderSummary() {
  ensureNewsUploadFolders();
  const { rows } = await queryNews(
    `SELECT folder, COUNT(*)::int AS file_count, COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes
     FROM news_media
     GROUP BY folder`
  );
  const byFolder = Object.fromEntries(
    NEWS_UPLOAD_FOLDERS.map((folder) => [folder, { folder, fileCount: 0, totalBytes: 0 }])
  );
  for (const row of rows) {
    if (byFolder[row.folder]) {
      byFolder[row.folder] = {
        folder: row.folder,
        fileCount: Number(row.file_count || 0),
        totalBytes: Number(row.total_bytes || 0)
      };
    }
  }
  return Object.values(byFolder);
}
