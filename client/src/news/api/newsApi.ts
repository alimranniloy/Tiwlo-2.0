import { applicationFetch } from '../../api/graphqlTransport.js';
import type {
  Article,
  AutoPostLogEntry,
  CategoryItem,
  FacebookPublicConfig,
  MarketMetric,
  MediaAsset,
  NewsUploadFolder,
  PollData,
  ReaderComment,
  ReporterProfile,
  SignedInUser,
  SiteSettings,
  SubscriberRecord,
  UploadFolderStat,
} from '../types/news';

export interface NewsBootstrapResponse {
  settings: SiteSettings;
  categories: CategoryItem[];
  articles: Article[];
  reporters: ReporterProfile[];
  comments: ReaderComment[];
  poll: PollData | null;
  votedOptionId: string | null;
  savedIds: string[];
  followedReporterIds: string[];
  viewer: SignedInUser | null;
  subscribers?: SubscriberRecord[];
  media?: MediaAsset[];
  uploadFolders?: UploadFolderStat[];
  fbConfig?: FacebookPublicConfig;
  fbLogs?: AutoPostLogEntry[];
}

function withAuthHeaders(headers: Record<string, string> = {}) {
  const token = typeof window !== 'undefined' ? localStorage.getItem('stockpro_session') : null;
  return {
    ...headers,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function apiJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = withAuthHeaders({
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...((options.headers as Record<string, string>) || {}),
  });
  // Uses Tiwlo's unified /api/graphql bridge (applicationFetch) automatically for JSON calls
  const res = await applicationFetch(url, {
    ...options,
    credentials: 'include',
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchNewsBootstrap(): Promise<NewsBootstrapResponse> {
  return apiJson<NewsBootstrapResponse>('/api/news/bootstrap');
}

export async function fetchLiveMarkets(): Promise<{ items: MarketMetric[]; available: boolean; source?: string }> {
  return apiJson<{ items: MarketMetric[]; available: boolean; source?: string }>('/api/news/markets/live');
}

export async function updateNewsSettings(patch: Partial<SiteSettings>): Promise<{ settings: SiteSettings; message: string }> {
  return apiJson('/api/news/site-settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function createNewsArticle(article: Partial<Article>): Promise<{ article: Article }> {
  return apiJson('/api/news/articles', {
    method: 'POST',
    body: JSON.stringify(article),
  });
}

export async function updateNewsArticle(id: string, patch: Partial<Article>): Promise<{ article: Article }> {
  return apiJson(`/api/news/articles/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function deleteNewsArticle(id: string): Promise<void> {
  await apiJson(`/api/news/articles/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function recordArticleRead(id: string): Promise<{ views: number }> {
  return apiJson(`/api/news/articles/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export async function toggleSavedArticleApi(articleId: string, save: boolean): Promise<{ savedIds: string[] }> {
  return apiJson(`/api/news/saved/${encodeURIComponent(articleId)}`, {
    method: save ? 'POST' : 'DELETE',
  });
}

export async function createNewsCategory(payload: { name: string; description: string; showInNav: boolean }): Promise<{ category: CategoryItem }> {
  return apiJson('/api/news/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateNewsCategory(id: string, patch: Partial<CategoryItem>): Promise<{ category: CategoryItem }> {
  return apiJson(`/api/news/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteNewsCategory(id: string): Promise<void> {
  await apiJson(`/api/news/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchReportersAdminApi(): Promise<{ reporters: ReporterProfile[] }> {
  return apiJson('/api/news/reporters');
}

export async function submitReporterApplicationApi(payload: Record<string, unknown>): Promise<{ reporter: ReporterProfile; message: string }> {
  return apiJson('/api/news/reporters/apply', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function verifyReporterPressIdApi(pressId: string): Promise<{ reporter: ReporterProfile }> {
  return apiJson(`/api/news/reporters/verify/${encodeURIComponent(pressId)}`);
}

export async function updateReporterAdminApi(id: string, patch: Record<string, unknown>): Promise<{ reporter: ReporterProfile }> {
  return apiJson(`/api/news/reporters/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteReporterAdminApi(id: string): Promise<void> {
  await apiJson(`/api/news/reporters/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function toggleFollowReporterApi(id: string): Promise<{ following: boolean; followers: number }> {
  return apiJson(`/api/news/reporters/${encodeURIComponent(id)}/follow`, { method: 'POST' });
}

export async function addNewsCommentApi(payload: { articleId: string; author: string; text: string }): Promise<{ comment: ReaderComment }> {
  return apiJson('/api/news/comments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateNewsCommentStatusApi(id: string, status: 'approved' | 'pending' | 'hidden'): Promise<{ comment: ReaderComment }> {
  return apiJson(`/api/news/comments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function deleteNewsCommentApi(id: string): Promise<void> {
  await apiJson(`/api/news/comments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function subscribeNewsletterApi(email: string, editions: string[]): Promise<{ subscriber: SubscriberRecord }> {
  return apiJson('/api/news/subscribers', {
    method: 'POST',
    body: JSON.stringify({ email, editions }),
  });
}

export async function saveReaderPollApi(payload: { question: string; options: string[] } | null): Promise<{ poll: PollData | null }> {
  return apiJson('/api/news/poll', {
    method: 'PUT',
    body: JSON.stringify(payload || { question: '', options: [] }),
  });
}

export async function voteReaderPollApi(pollId: string, optionId: string): Promise<{ poll: PollData | null; votedOptionId: string | null }> {
  return apiJson('/api/news/poll/vote', {
    method: 'POST',
    body: JSON.stringify({ pollId, optionId }),
  });
}

export async function deleteNewsMediaApi(id: string): Promise<void> {
  await apiJson(`/api/news/media/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function getFacebookConfigApi(): Promise<{ config: FacebookPublicConfig; logs?: AutoPostLogEntry[] }> {
  return apiJson('/api/news/facebook/config');
}

export async function saveFacebookConfigApi(payload: Record<string, unknown>): Promise<{ config: FacebookPublicConfig; message: string }> {
  return apiJson('/api/news/facebook/config', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function testFacebookConnectionApi(): Promise<{ ok: boolean; pageId?: string; pageName?: string; pageLink?: string; message: string }> {
  return apiJson('/api/news/facebook/test', { method: 'POST' });
}

function dataUrlToBinaryFile(dataUrl: string, baseName: string): File | null {
  const match = /^data:([a-z0-9.+\-/]+);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const ext = mimeType.includes('jpeg') || mimeType.includes('jpg')
    ? 'jpg'
    : mimeType.includes('webp')
      ? 'webp'
      : 'png';
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], `${baseName}.${ext}`, { type: mimeType });
}

export async function publishFacebookCardApi(payload: Record<string, unknown>): Promise<{
  ok: boolean;
  fbPostId?: string;
  fbCommentId?: string;
  fbUrl?: string;
  message?: string;
  error?: string;
  entry?: AutoPostLogEntry;
  article?: Article;
}> {
  const outboundPayload: Record<string, unknown> = { ...payload };
  const rawCardDataUrl =
    typeof outboundPayload.cardImageDataUrl === 'string' ? outboundPayload.cardImageDataUrl : '';
  if (rawCardDataUrl.startsWith('data:')) {
    const file = dataUrlToBinaryFile(
      rawCardDataUrl,
      `social-card-${String(outboundPayload.articleId || 'dispatch').replace(/[^a-z0-9_-]+/gi, '-')}`,
    );
    if (file) {
      const asset = await uploadNewsAssetApi({
        folder: 'media',
        file,
        name: file.name,
        section: String(outboundPayload.section || 'social'),
        articleId: String(outboundPayload.articleId || ''),
        source: 'social_card',
      });
      delete outboundPayload.cardImageDataUrl;
      outboundPayload.cardStorageRelPath = asset.storageRelPath;
      outboundPayload.cardImageUrl = asset.url;
    }
  }
  return apiJson('/api/news/facebook/publish', {
    method: 'POST',
    body: JSON.stringify(outboundPayload),
  });
}

export async function uploadNewsAssetApi({
  folder = 'photos',
  file,
  dataUrl,
  name,
  section = '',
  articleId = '',
  ownerScope = '',
  source = 'uploaded',
}: {
  folder?: NewsUploadFolder;
  file?: File;
  dataUrl?: string;
  name?: string;
  section?: string;
  articleId?: string;
  ownerScope?: string;
  source?: 'uploaded' | 'social_card';
}): Promise<MediaAsset> {
  if (file) {
    const res = await fetch(`/api/news/uploads-raw/${encodeURIComponent(folder)}`, {
      method: 'POST',
      credentials: 'include',
      headers: withAuthHeaders({
        'Content-Type': file.type || 'application/octet-stream',
        'X-Upload-Name': file.name || name || 'asset',
        'X-Upload-Section': section,
        'X-Upload-Article-Id': articleId,
        'X-Upload-Owner-Scope': ownerScope,
        'X-Upload-Source': source,
      }),
      body: file,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload?.asset) {
      throw new Error(payload?.error || 'Could not upload file.');
    }
    return payload.asset as MediaAsset;
  }

  const res = await fetch(`/api/news/uploads/${encodeURIComponent(folder)}`, {
    method: 'POST',
    credentials: 'include',
    headers: withAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ dataUrl, name: name || 'asset', section, articleId, ownerScope, source }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.asset) {
    throw new Error(payload?.error || 'Could not upload asset.');
  }
  return payload.asset as MediaAsset;
}
