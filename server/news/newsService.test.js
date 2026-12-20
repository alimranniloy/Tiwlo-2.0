import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import {
  DEFAULT_NEWS_DOMAIN,
  getNewsDatabaseUrl,
  getNewsEmailBrandConfig,
  isValidNewsDomain,
  normalizeNewsDomainInput,
  resolveNewsHost,
  setNewsDbTestExecutor,
  updateNewsSiteSettings
} from './newsDb.js';
import { renderBaseEmail } from '../email/baseTemplate.js';
import {
  NEWS_UPLOAD_FOLDERS,
  resolveNewsUploadDiskPath,
  setNewsUploadRootForTest,
  storeNewsUpload
} from './newsMediaStorage.js';
import newsRoutes, { setNewsRouteAuthForTest } from './newsRoutes.js';
import { isAllowedWebSsoReturnUrl } from '../security/webSsoReturnUrl.js';
import { createApplicationGraphQL } from '../graphql/applicationApi.js';

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createMemoryNewsExecutor() {
  const tables = {
    settings: {
      id: 'default',
      site_domain: DEFAULT_NEWS_DOMAIN,
      site_name: 'Daily Bulletin',
      active_theme: 'daily-bulletin',
      tagline: 'Independent English reporting',
      edition_label: 'Digital Edition',
      contact_email: 'desk@dailybulletin.site',
      copyright_text: '© Daily Bulletin Media Group',
      facebook_page_url: '',
      twitter_handle: '',
      breaking_ticker_enabled: false,
      breaking_banner_text: '',
      default_card_template: 'gradient-mint',
      updated_at: new Date().toISOString()
    },
    categories: [
      { id: 'cat-world', name: 'World', slug: 'world', description: 'Global reporting', show_in_nav: true, sort_order: 1 }
    ],
    articles: [],
    reporters: [],
    comments: [],
    subscribers: [],
    polls: [],
    pollOptions: [],
    pollVotes: [],
    media: [],
    saved: [],
    follows: [],
    autopostConfig: {
      id: 'default',
      enabled: false,
      app_id: '',
      app_secret: '',
      page_id: '',
      page_link: '',
      page_access_token: '',
      caption_template: '{headline}',
      default_card_template: 'gradient-mint'
    },
    autopostLogs: []
  };

  async function executor(sql, params = []) {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    const maxParam = Math.max(0, ...[...q.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    if (maxParam !== params.length) {
      throw new Error(`bind message supplies ${params.length} parameters, but prepared statement "" requires ${maxParam}`);
    }

    if (/^ALTER TABLE/i.test(q) || /^CREATE TABLE/i.test(q) || /^INSERT INTO news_site_settings/i.test(q) || /^INSERT INTO news_autopost_config/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^UPDATE news_autopost_config SET caption_template = \$1/i.test(q)) {
      if (tables.autopostConfig.caption_template === '{summary}%#{category}' || tables.autopostConfig.caption_template === '') {
        tables.autopostConfig.caption_template = params[0];
      }
      return { rows: [], rowCount: 1 };
    }
    if (/SELECT COUNT\(\*\)::int AS cnt FROM news_categories/i.test(q)) {
      return { rows: [{ cnt: tables.categories.length }], rowCount: 1 };
    }
    if (/^SELECT \* FROM news_site_settings/i.test(q)) {
      return { rows: [tables.settings], rowCount: 1 };
    }
    if (/^UPDATE news_site_settings SET/i.test(q)) {
      tables.settings = {
        ...tables.settings,
        site_domain: params[0],
        site_name: params[1],
        active_theme: params[2],
        tagline: params[3],
        edition_label: params[4],
        contact_email: params[5],
        copyright_text: params[6],
        facebook_page_url: params[7],
        twitter_handle: params[8],
        breaking_ticker_enabled: params[9],
        breaking_banner_text: params[10],
        default_card_template: params[11],
        updated_at: new Date().toISOString()
      };
      return { rows: [tables.settings], rowCount: 1 };
    }
    if (/FROM news_categories ORDER BY/i.test(q)) {
      return { rows: [...tables.categories], rowCount: tables.categories.length };
    }
    if (/FROM news_articles WHERE status = 'published'/i.test(q)) {
      const rows = tables.articles.filter((a) => a.status === 'published');
      return { rows, rowCount: rows.length };
    }
    if (/SELECT \* FROM news_articles ORDER BY/i.test(q)) {
      return { rows: [...tables.articles], rowCount: tables.articles.length };
    }
    if (/^UPDATE news_articles SET fb_post_id = CASE WHEN \$4/i.test(q)) {
      const idx = tables.articles.findIndex((a) => a.id === params[0]);
      if (idx === -1) return { rows: [], rowCount: 0 };
      const prev = tables.articles[idx];
      const next = {
        ...prev,
        fb_post_id: params[3] ? params[1] : prev.fb_post_id,
        fb_posted_at: params[3] ? new Date().toISOString() : prev.fb_posted_at,
        fb_error: params[2]
      };
      tables.articles[idx] = next;
      return { rows: [next], rowCount: 1 };
    }
    if (/INSERT INTO news_articles/i.test(q)) {
      const row = {
        id: params[0],
        slug: params[1],
        section: params[2],
        kicker: params[3],
        headline: params[4],
        deck: params[5],
        author: params[6],
        author_role: params[7],
        author_user_id: params[8],
        reporter_id: params[9],
        location: params[10],
        published_at: params[11],
        published_at_ts: new Date().toISOString(),
        read_time_minutes: params[12],
        image_url: params[13],
        image_caption: params[14],
        image_credit: params[15],
        body: JSON.parse(params[16]),
        pull_quote: params[17],
        key_takeaways: JSON.parse(params[18]),
        margin_notes: JSON.parse(params[19]),
        tags: JSON.parse(params[20]),
        featured: params[21],
        is_breaking: params[22],
        status: params[23],
        views: params[24],
        card_template: params[25],
        card_highlight_text: params[26],
        card_quote_text: params[27],
        card_speaker_name: params[28],
        folder_bucket: params[29]
      };
      tables.articles.unshift(row);
      return { rows: [row], rowCount: 1 };
    }
    if (/FROM news_reporters/i.test(q)) {
      return { rows: [...tables.reporters], rowCount: tables.reporters.length };
    }
    if (/FROM news_comments/i.test(q)) {
      return { rows: [...tables.comments], rowCount: tables.comments.length };
    }
    if (/FROM news_polls WHERE is_active = TRUE/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM news_saved_articles/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM news_reporter_follows/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM news_subscribers/i.test(q)) {
      return { rows: [...tables.subscribers], rowCount: tables.subscribers.length };
    }
    if (/SELECT \* FROM news_media WHERE folder <> 'files'/i.test(q)) {
      const rows = tables.media.filter((m) => m.folder !== 'files');
      return { rows, rowCount: rows.length };
    }
    if (/SELECT user_id FROM news_media WHERE storage_rel_path = \$1/i.test(q)) {
      const row = tables.media.find((m) => m.storage_rel_path === params[0]);
      return { rows: row ? [{ user_id: row.user_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (/INSERT INTO news_media/i.test(q)) {
      const row = {
        id: params[0],
        name: params[1],
        folder: params[2],
        category: params[3],
        section: params[4],
        article_id: params[5],
        user_id: params[6],
        reporter_id: params[7],
        storage_rel_path: params[8],
        url: params[9],
        mime_type: params[10],
        size_bytes: params[11],
        sha256: params[12],
        source: params[13],
        added_at: params[14]
      };
      tables.media.unshift(row);
      return { rows: [row], rowCount: 1 };
    }
    if (/SELECT folder, COUNT\(\*\)::int AS file_count/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^UPDATE news_autopost_config SET/i.test(q)) {
      tables.autopostConfig = {
        ...tables.autopostConfig,
        enabled: params[0],
        app_id: params[1],
        app_secret: params[2],
        page_id: params[3],
        page_link: params[4],
        page_access_token: params[5],
        caption_template: params[6],
        default_card_template: params[7],
        updated_at: new Date().toISOString()
      };
      return { rows: [tables.autopostConfig], rowCount: 1 };
    }
    if (/SELECT \* FROM news_autopost_config/i.test(q)) {
      return { rows: [tables.autopostConfig], rowCount: 1 };
    }
    if (/^INSERT INTO news_autopost_logs/i.test(q)) {
      const logRow = {
        id: params[0],
        article_id: params[1],
        headline: params[2],
        template: params[3],
        ok: params[4],
        message: params[5],
        fb_post_id: params[6],
        created_at: new Date().toISOString()
      };
      tables.autopostLogs.unshift(logRow);
      return { rows: [logRow], rowCount: 1 };
    }
    if (/FROM news_autopost_logs/i.test(q)) {
      return { rows: [...tables.autopostLogs], rowCount: tables.autopostLogs.length };
    }
    if (/SELECT.*AS total_articles/i.test(q)) {
      return {
        rows: [{
          total_articles: tables.articles.length,
          published_articles: tables.articles.filter((a) => a.status === 'published').length,
          draft_articles: tables.articles.filter((a) => a.status === 'draft').length,
          total_views: 0,
          total_categories: tables.categories.length,
          approved_reporters: 0,
          pending_reporters: 0,
          total_comments: 0,
          total_subscribers: 0
        }],
        rowCount: 1
      };
    }
    return { rows: [], rowCount: 0 };
  }

  return { tables, executor };
}

function startTestServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api/news', newsRoutes);
  const appGql = createApplicationGraphQL([['/api/news', newsRoutes]]);
  app.post('/api/graphql', appGql);

  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('news DB URL maps to dedicated "news" database & defaults to dailybulletin.site', () => {
  process.env.DATABASE_URL = 'postgres://tiwlo:secret@postgres:5432/tiwlo_master';
  delete process.env.NEWS_DATABASE_URL;
  assert.equal(getNewsDatabaseUrl(), 'postgres://tiwlo:secret@postgres:5432/news');

  assert.equal(normalizeNewsDomainInput('https://WWW.DailyBulletin.Site/path'), 'dailybulletin.site');
  assert.equal(isValidNewsDomain('dailybulletin.site'), true);
  assert.equal(isValidNewsDomain('bad domain'), false);
  assert.deepEqual(resolveNewsHost('dailybulletin.site')?.canonicalDomain, DEFAULT_NEWS_DOMAIN);
  assert.deepEqual(resolveNewsHost('www.dailybulletin.site')?.canonicalDomain, DEFAULT_NEWS_DOMAIN);
});

test('SSO return allowlist authorizes dailybulletin.site while rejecting insecure schemes', () => {
  const opts = {
    dashboardHost: 'uids.tiwlo.com',
    mailHost: 'tmail.tiwlo.com',
    platformHost: 'tiwlo.com',
    extraHosts: ['dailybulletin.site', 'www.dailybulletin.site']
  };
  assert.equal(isAllowedWebSsoReturnUrl('https://dailybulletin.site/', opts), true);
  assert.equal(isAllowedWebSsoReturnUrl('https://www.dailybulletin.site/newsroom', opts), true);
  assert.equal(isAllowedWebSsoReturnUrl('http://dailybulletin.site/', opts), false);
  assert.equal(isAllowedWebSsoReturnUrl('https://evil.example/', opts), false);
});

test('Categorized news uploads store into separated folders and block malware & path traversal', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiwlo-news-upload-'));
  const mem = createMemoryNewsExecutor();
  setNewsDbTestExecutor(mem.executor);
  setNewsUploadRootForTest(tmpDir);

  try {
    const postAsset = await storeNewsUpload({
      folder: 'posts',
      section: 'Politics',
      articleId: 'art-42',
      name: 'parliament-photo',
      dataUrl: `data:image/png;base64,${PNG_1X1_BASE64}`
    });
    assert.ok(postAsset.storageRelPath.startsWith('posts/politics/art-42/'));
    assert.ok(fs.existsSync(path.join(tmpDir, postAsset.storageRelPath)));

    const pdfAsset = await storeNewsUpload({
      folder: 'files',
      ownerScope: 'rep-10',
      userId: 'user-1',
      name: 'nid-card',
      dataUrl: `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF').toString('base64')}`
    });
    assert.ok(pdfAsset.storageRelPath.startsWith('files/rep-10/'));

    await assert.rejects(
      () =>
        storeNewsUpload({
          folder: 'photos',
          name: 'bad-shell',
          dataUrl: `data:image/png;base64,${Buffer.from('<?php system($_GET["c"]); ?>').toString('base64')}`
        }),
      /Only verified|malware/i
    );

    assert.equal(resolveNewsUploadDiskPath('posts', '../../etc/passwd'), null);
    assert.equal(NEWS_UPLOAD_FOLDERS.length, 5);
  } finally {
    setNewsUploadRootForTest(null);
    setNewsDbTestExecutor(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('News API enforces Tiwlo RBAC, private applicant files, zero dummy data, and runs through Tiwlo /api/graphql', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiwlo-news-api-'));
  const mem = createMemoryNewsExecutor();
  setNewsDbTestExecutor(mem.executor);
  setNewsUploadRootForTest(tmpDir);

  let currentActor = null;
  setNewsRouteAuthForTest(() => currentActor);

  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Unified Tiwlo GraphQL (/api/graphql) exposes news queries & returns zero dummy data
    const opsRes = await fetch(`${baseUrl}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `{ applicationOperations { field method path } }`
      })
    });
    const opsJson = await opsRes.json();
    const bootstrapOp = opsJson.data.applicationOperations.find((o) => o.path === '/api/news/bootstrap');
    const siteSettingsOp = opsJson.data.applicationOperations.find((o) => o.path === '/api/news/site-settings' && o.method === 'PUT');
    assert.ok(bootstrapOp, 'Expected /api/news/bootstrap in GraphQL applicationOperations');
    assert.ok(siteSettingsOp, 'Expected PUT /api/news/site-settings in GraphQL applicationOperations');

    const gqlRes = await fetch(`${baseUrl}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `query { ${bootstrapOp.field} { status body } }`
      })
    });
    const gqlJson = await gqlRes.json();
    const bootstrapResult = gqlJson.data[bootstrapOp.field];
    assert.equal(bootstrapResult.status, 200);
    const bootstrapPayload = bootstrapResult.body;
    assert.equal(bootstrapPayload.articles.length, 0);
    assert.equal(bootstrapPayload.reporters.length, 0);
    assert.equal(bootstrapPayload.settings.siteDomain, 'dailybulletin.site');
    assert.equal(bootstrapPayload.subscribers, undefined);

    // 2. Regular Tiwlo user cannot change site domain or publish articles
    currentActor = { id: 'u-reader', name: 'Reader', email: 'reader@tiwlo.com', role: 'owner' };
    const deniedRes = await fetch(`${baseUrl}/api/news/site-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteDomain: 'hijack.example' })
    });
    assert.equal(deniedRes.status, 403);

    // 3. Private verification doc stored by another user cannot be fetched by unauthorized reader
    const privDoc = await storeNewsUpload({
      folder: 'files',
      ownerScope: 'rep-applicant',
      userId: 'u-other',
      name: 'passport-copy',
      dataUrl: `data:image/png;base64,${PNG_1X1_BASE64}`
    });
    const unauthFileFetch = await fetch(`${baseUrl}${privDoc.url}`);
    assert.equal(unauthFileFetch.status, 403);

    // 4. Tiwlo Admin logs in with the SAME admin role & updates domain via unified GraphQL mutation
    currentActor = { id: 'u-admin', name: 'Tiwlo Admin', email: 'admin@tiwlo.com', role: 'admin' };
    const allowAdminDoc = await fetch(`${baseUrl}${privDoc.url}`);
    assert.equal(allowAdminDoc.status, 200);

    const updateDomainRes = await fetch(`${baseUrl}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `mutation ($input: ApplicationInput) {
          ${siteSettingsOp.field}(input: $input) { status body }
        }`,
        variables: {
          input: {
            body: {
              siteDomain: 'customnews.org',
              siteName: 'Custom Herald'
            }
          }
        }
      })
    });
    const updJson = await updateDomainRes.json();
    assert.equal(updJson.data[siteSettingsOp.field].status, 200);
    assert.equal(updJson.data[siteSettingsOp.field].body.settings.siteDomain, 'customnews.org');
    assert.equal(resolveNewsHost('customnews.org')?.canonicalDomain, 'customnews.org');
    assert.equal(resolveNewsHost('dailybulletin.site'), null);
  } finally {
    setNewsRouteAuthForTest(null);
    setNewsUploadRootForTest(null);
    setNewsDbTestExecutor(null);
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Facebook Graph API integration sends appsecret_proof, multipart card upload, and structured logs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiwlo-news-fb-'));
  const mem = createMemoryNewsExecutor();
  setNewsDbTestExecutor(mem.executor);
  setNewsUploadRootForTest(tmpDir);
  setNewsRouteAuthForTest(() => ({ id: 'u-admin', name: 'Editor', email: 'admin@tiwlo.com', role: 'admin' }));

  const capturedGraphCalls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.startsWith('https://graph.facebook.com/')) {
      capturedGraphCalls.push({ url: urlStr, init });
      if (urlStr.includes('/photos')) {
        return new Response(JSON.stringify({ id: '998877', post_id: '123456_998877' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (urlStr.includes('/comments')) {
        return new Response(JSON.stringify({ id: '123456_998877_comment_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(
        JSON.stringify({
          id: '123456',
          name: 'Daily Bulletin Official',
          link: 'https://facebook.com/123456',
          access_token: 'EAA-resolved-page-token'
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }
      );
    }
    return originalFetch(url, init);
  };

  const { server, baseUrl } = await startTestServer();
  try {
    const saveCfgRes = await fetch(`${baseUrl}/api/news/facebook/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        appId: 'app-001',
        appSecret: 'super-app-secret',
        pageId: '123456',
        pageAccessToken: 'EAA-system-user-token',
        captionTemplate: '📰 【 {headline} 】\n\nMore info: {url}',
        defaultCardTemplate: 'editorial-gold'
      })
    });
    assert.equal(saveCfgRes.status, 200);
    const saveCfgData = await saveCfgRes.json();
    assert.equal(saveCfgData.config.hasAppSecret, true);
    assert.equal(saveCfgData.config.hasPageAccessToken, true);

    const testRes = await fetch(`${baseUrl}/api/news/facebook/test`, { method: 'POST' });
    const testJson = await testRes.json();
    assert.equal(testJson.ok, true);
    assert.equal(testJson.pageName, 'Daily Bulletin Official');
    assert.ok(capturedGraphCalls[0].url.includes('fields=id%2Cname%2Clink%2Caccess_token'));
    assert.ok(capturedGraphCalls[0].url.includes('appsecret_proof='));

    const pubRes = await fetch(`${baseUrl}/api/news/facebook/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        headline: 'Dhaka Harbor Upgrade Begins',
        deck: 'New berths and digital customs lanes launch.',
        section: 'World',
        articleUrl: 'https://dailybulletin.site/article/dhaka-harbor-upgrade',
        cardTemplate: 'editorial-gold',
        cardImageDataUrl: `data:image/png;base64,${PNG_1X1_BASE64}`
      })
    });
    assert.equal(pubRes.status, 200);
    const pubJson = await pubRes.json();
    assert.equal(pubJson.ok, true);
    assert.equal(pubJson.fbPostId, '123456_998877');
    assert.equal(pubJson.fbCommentId, '123456_998877_comment_1');
    assert.equal(pubJson.entry.status, 'published');
    assert.equal(pubJson.entry.cardTemplate, 'editorial-gold');

    const photoCall = capturedGraphCalls.find((c) => c.url.includes('/123456/photos'));
    assert.ok(photoCall, 'Expected multipart /photos Graph call');
    assert.ok(photoCall.init.body instanceof FormData);
    assert.equal(photoCall.init.body.get('access_token'), 'EAA-resolved-page-token');
    assert.equal(
      String(photoCall.init.body.get('caption')),
      '📰 【 Dhaka Harbor Upgrade Begins 】\n\nMore info: https://dailybulletin.site/article/dhaka-harbor-upgrade'
    );
    assert.ok(photoCall.init.body.get('source'));

    const commentCall = capturedGraphCalls.find((c) => c.url.includes('/123456_998877/comments'));
    assert.ok(commentCall, 'Expected auto-comment Graph call');
    assert.equal(
      commentCall.init.body.get('message'),
      'More info: https://dailybulletin.site/article/dhaka-harbor-upgrade'
    );
    assert.equal(commentCall.init.body.get('access_token'), 'EAA-resolved-page-token');

    const cfgAfter = await (await fetch(`${baseUrl}/api/news/facebook/config`)).json();
    assert.equal(cfgAfter.logs.length, 1);
    assert.equal(cfgAfter.logs[0].status, 'published');
    assert.equal(cfgAfter.logs[0].cardTemplate, 'editorial-gold');

    // Also test pre-uploaded binary card via /uploads-raw/media -> /api/graphql publish (avoids JSON payload bloat)
    const rawRes = await fetch(`${baseUrl}/api/news/uploads-raw/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Upload-Name': 'fb-preupload.png',
        'X-Upload-Section': 'World',
        'X-Upload-Source': 'social_card'
      },
      body: Buffer.from(PNG_1X1_BASE64, 'base64')
    });
    assert.equal(rawRes.status, 201);
    const rawJson = await rawRes.json();
    assert.equal(rawJson.asset.source, 'social_card');
    assert.ok(rawJson.asset.storageRelPath.startsWith('media/'));

    const opsJson = await (await fetch(`${baseUrl}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ applicationOperations { field method path } }' })
    })).json();
    const fbPublishOp = opsJson.data.applicationOperations.find((o) => o.path === '/api/news/facebook/publish');
    assert.ok(fbPublishOp);

    const gqlPubRes = await fetch(`${baseUrl}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `mutation ($input: ApplicationInput) { ${fbPublishOp.field}(input: $input) { status body } }`,
        variables: {
          input: {
            body: {
              headline: 'GraphQL Preuploaded Card Story',
              section: 'World',
              articleUrl: 'https://dailybulletin.site/article/preuploaded-card',
              cardTemplate: 'editorial-gold',
              cardStorageRelPath: rawJson.asset.storageRelPath
            }
          }
        }
      })
    });
    const gqlPubJson = await gqlPubRes.json();
    assert.equal(gqlPubJson.data[fbPublishOp.field].status, 200);
    assert.equal(gqlPubJson.data[fbPublishOp.field].body.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
    setNewsRouteAuthForTest(null);
    setNewsUploadRootForTest(null);
    setNewsDbTestExecutor(null);
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Admin bootstrap and reporters queries strictly match SQL parameters without bind mismatch', async () => {
  const mem = createMemoryNewsExecutor();
  mem.tables.articles.push({
    id: 'art-1',
    slug: 'story-1',
    section: 'World',
    kicker: 'Report',
    headline: 'Published Headline',
    deck: 'Summary',
    author: 'Desk',
    author_role: 'Editor',
    author_user_id: 'u-admin',
    reporter_id: '',
    location: 'Dhaka',
    published_at: '21 Dec 2026',
    published_at_ts: new Date().toISOString(),
    read_time_minutes: 3,
    image_url: '',
    image_caption: '',
    image_credit: '',
    body: ['Paragraph'],
    pull_quote: '',
    key_takeaways: [],
    margin_notes: [],
    tags: [],
    featured: false,
    is_breaking: false,
    status: 'published',
    views: 10,
    card_template: 'gradient-mint',
    card_highlight_text: '',
    card_quote_text: '',
    card_speaker_name: '',
    folder_bucket: 'posts/world/art-1',
    fb_post_id: '',
    fb_posted_at: null,
    fb_error: ''
  });
  setNewsDbTestExecutor(mem.executor);
  setNewsRouteAuthForTest(() => ({ id: 'u-admin', name: 'Admin', email: 'admin@tiwlo.com', role: 'admin' }));
  const { server, baseUrl } = await startTestServer();
  try {
    const bootRes = await fetch(`${baseUrl}/api/news/bootstrap`);
    assert.equal(bootRes.status, 200);
    const bootJson = await bootRes.json();
    assert.equal(bootJson.articles.length, 1);

    const repRes = await fetch(`${baseUrl}/api/news/reporters`);
    assert.equal(repRes.status, 200);
    const repJson = await repRes.json();
    assert.equal(Array.isArray(repJson.reporters), true);
  } finally {
    setNewsRouteAuthForTest(null);
    setNewsDbTestExecutor(null);
    server.close();
  }
});

test('Facebook failure records exact Graph error on article without rolling it back and supports Bengali headline format', async () => {
  const mem = createMemoryNewsExecutor();
  mem.tables.autopostConfig = {
    ...mem.tables.autopostConfig,
    enabled: true,
    app_id: 'app-001',
    app_secret: 'secret',
    page_id: '515153998347749',
    page_access_token: 'EAA-token',
    caption_template: ''
  };
  mem.tables.articles.push({
    id: 'art-bn-1',
    slug: 'story-bn-1',
    section: 'National',
    kicker: 'Update',
    headline: 'ঢাকায় মেট্রোরেল সম্প্রসারণ শুরু',
    deck: 'নতুন স্টেশনের কাজ শুরু হয়েছে।',
    author: 'Staff',
    author_role: 'Reporter',
    author_user_id: 'u-admin',
    reporter_id: '',
    location: 'Dhaka',
    published_at: '21 Dec 2026',
    published_at_ts: new Date().toISOString(),
    read_time_minutes: 2,
    image_url: '',
    image_caption: '',
    image_credit: '',
    body: ['Body'],
    pull_quote: '',
    key_takeaways: [],
    margin_notes: [],
    tags: [],
    featured: false,
    is_breaking: false,
    status: 'published',
    views: 0,
    card_template: 'gradient-mint',
    card_highlight_text: '',
    card_quote_text: '',
    card_speaker_name: '',
    folder_bucket: 'posts/national/art-bn-1',
    fb_post_id: '515153998347749_111',
    fb_posted_at: new Date().toISOString(),
    fb_error: ''
  });
  setNewsDbTestExecutor(mem.executor);
  setNewsRouteAuthForTest(() => ({ id: 'u-admin', name: 'Admin', email: 'admin@tiwlo.com', role: 'admin' }));

  let capturedFeedMessage = '';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.startsWith('https://graph.facebook.com/')) {
      if (urlStr.includes('/feed')) {
        capturedFeedMessage = String(init.body?.get('message') || '');
        return new Response(
          JSON.stringify({ error: { code: 200, message: '(#200) Permissions error' } }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ id: '515153998347749', name: 'Daily Bulletin', access_token: 'EAA-page' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return originalFetch(url, init);
  };

  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/news/facebook/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        articleId: 'art-bn-1',
        headline: 'ঢাকায় মেট্রোরেল সম্প্রসারণ শুরু',
        section: 'National',
        articleUrl: 'https://dailybulletin.site/article/story-bn-1'
      })
    });
    assert.equal(res.status, 502);
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.ok(json.error.includes('(#200) Permissions error'));
    assert.equal(capturedFeedMessage, '📰 【 ঢাকায় মেট্রোরেল সম্প্রসারণ শুরু 】\n\nMore info: https://dailybulletin.site/article/story-bn-1');
    // Article remains published with preserved fbPostId and stored fbError
    assert.equal(mem.tables.articles.length, 1);
    assert.equal(json.article.fbPostId, '515153998347749_111');
    assert.ok(json.article.fbError.includes('(#200) Permissions error'));
  } finally {
    globalThis.fetch = originalFetch;
    setNewsRouteAuthForTest(null);
    setNewsDbTestExecutor(null);
    server.close();
  }
});

test('auto-converts publication contact email and email template branding when site domain switches', async () => {
  const { executor } = createMemoryNewsExecutor();
  setNewsDbTestExecutor(executor);
  try {
    const updated = await updateNewsSiteSettings({
      siteDomain: 'globalchronicle.org',
      siteName: 'Global Chronicle'
    });
    assert.equal(updated.siteDomain, 'globalchronicle.org');
    assert.equal(updated.contactEmail, 'desk@globalchronicle.org');

    const brand = getNewsEmailBrandConfig(updated);
    assert.equal(brand.isNewsBrand, true);
    assert.equal(brand.noreplyEmail, 'noreply@globalchronicle.org');
    assert.equal(brand.contactEmail, 'desk@globalchronicle.org');
    assert.equal(brand.siteUrl, 'https://globalchronicle.org');
    assert.equal(brand.logoUrl, 'https://globalchronicle.org/daily-bulletin-logo.png');

    const html = renderBaseEmail({
      title: 'Verification Code',
      greetingName: 'Reporter',
      bodyHtml: '<p>Your verification code is <strong>123456</strong>.</p>',
      brand
    });
    assert.ok(html.includes('Global Chronicle'));
    assert.ok(html.includes('globalchronicle.org'));
    assert.ok(html.includes('https://globalchronicle.org/daily-bulletin-logo.png'));
  } finally {
    setNewsDbTestExecutor(null);
  }
});
