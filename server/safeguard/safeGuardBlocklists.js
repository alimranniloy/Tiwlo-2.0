/**
 * Tiwlo SafeGuard — Blocklist Parser, Disk Cache & @ghostery/adblocker Engine
 *
 * Manages curated built-in blocklists, community DNS filter feeds (HaGeZi, AdGuard,
 * OISD, StevenBlack), @ghostery/adblocker network filter matching, and atomic local
 * caching under server/data/safeguard/lists.
 */

import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import { parse as parseDomain } from 'tldts';
import { DEFAULT_SAFEGUARD_PACKAGES } from './safeGuardSchema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_SAFEGUARD_LIST_DIR =
  process.env.SAFEGUARD_LIST_DIR || path.resolve(__dirname, '../data/safeguard/lists');

const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
const SYNC_TIMEOUT_MS = 20000;
const DEFAULT_MAX_ENTRIES = 120000;

const IGNORED_HOST_TOKENS = new Set([
  'localhost',
  'localhost.localdomain',
  'local',
  'broadcasthost',
  'ip6-localhost',
  'ip6-loopback',
  'ip6-localnet',
  'ip6-mcastprefix',
  'ip6-allnodes',
  'ip6-allrouters',
  'ip6-allhosts',
  '0.0.0.0'
]);

export const EMBEDDED_LISTS = Object.freeze({
  ads_trackers: Object.freeze([
    'doubleclick.net',
    'g.doubleclick.net',
    'stats.g.doubleclick.net',
    'pubads.g.doubleclick.net',
    'securepubads.g.doubleclick.net',
    'googleadservices.com',
    'www.googleadservices.com',
    'googlesyndication.com',
    'pagead2.googlesyndication.com',
    'tpc.googlesyndication.com',
    'adservice.google.com',
    'google-analytics.com',
    'www.google-analytics.com',
    'ssl.google-analytics.com',
    'googletagmanager.com',
    'www.googletagmanager.com',
    'googletagservices.com',
    'www.googletagservices.com',
    'ads.yahoo.com',
    'gemini.yahoo.com',
    'analytics.yahoo.com',
    'bat.bing.com',
    'ads.microsoft.com',
    'telemetry.microsoft.com',
    'vortex.data.microsoft.com',
    'watson.telemetry.microsoft.com',
    'advertising.apple.com',
    'iadsdk.apple.com',
    'metrics.icloud.com',
    'metrics.mzstatic.com',
    'amazon-adsystem.com',
    'aax.amazon-adsystem.com',
    'c.amazon-adsystem.com',
    's.amazon-adsystem.com',
    'taboola.com',
    'cdn.taboola.com',
    'trc.taboola.com',
    'outbrain.com',
    'widgets.outbrain.com',
    'log.outbrain.com',
    'criteo.com',
    'static.criteo.net',
    'bidder.criteo.com',
    'scorecardresearch.com',
    'sb.scorecardresearch.com',
    'quantserve.com',
    'pixel.quantserve.com',
    'adnxs.com',
    'ib.adnxs.com',
    'rubiconproject.com',
    'fastlane.rubiconproject.com',
    'pubmatic.com',
    'ads.pubmatic.com',
    'openx.net',
    'rtb.openx.net',
    'casalemedia.com',
    'as-sec.casalemedia.com',
    'adsrvr.org',
    'match.adsrvr.org',
    'smartadserver.com',
    'adform.net',
    'track.adform.net',
    'media.net',
    'contextual.media.net',
    'demdex.net',
    'dpm.demdex.net',
    'omtrdc.net',
    'sc-static.net',
    'mixpanel.com',
    'api.mixpanel.com',
    'amplitude.com',
    'api2.amplitude.com',
    'hotjar.com',
    'static.hotjar.com',
    'hotjar.io',
    'flurry.com',
    'data.flurry.com'
  ]),
  app_ad_sdks: Object.freeze([
    'admob.com',
    'googleads.g.doubleclick.net',
    'pagead2.googlesyndication.com',
    'app-measurement.com',
    'firebase-settings.crashlytics.com',
    'applovin.com',
    'd.applovin.com',
    'rt.applovin.com',
    'ms.applovin.com',
    'a.applovin.com',
    'unityads.unity3d.com',
    'config.unityads.unity3d.com',
    'adserver.unityads.unity3d.com',
    'auction.unityads.unity3d.com',
    'vungle.com',
    'api.vungle.com',
    'ads.api.vungle.com',
    'events.api.vungle.com',
    'ironsrc.com',
    'is.com',
    'init.supersonicads.com',
    'outcome-ssp.supersonicads.com',
    'inmobi.com',
    'api.w.inmobi.com',
    'i.l.inmobicdn.net',
    'startappservice.com',
    'init.startappservice.com',
    'info.startappservice.com',
    'mintegral.com',
    'rayjump.com',
    'net.rayjump.com',
    'configure.rayjump.com',
    'appsflyer.com',
    't.appsflyer.com',
    'launches.appsflyer.com',
    'inapps.appsflyer.com',
    'adjust.com',
    'app.adjust.com',
    'view.adjust.com',
    'branch.io',
    'api.branch.io',
    'api2.branch.io',
    'taboola.com',
    'outbrain.com',
    'criteo.com',
    'pangle.io',
    'api-access.pangleglobal.com',
    'ads.tiktok.com',
    'analytics.tiktok.com',
    'log-va.tiktokv.com',
    'log.tiktokv.com',
    'ads-sg.tiktok.com',
    'chartboost.com',
    'live.chartboost.com',
    'tapjoy.com',
    'rpc.tapjoy.com',
    'fyber.com',
    'inner-active.mobi',
    'smaato.net',
    'soma.smaato.net',
    'adcolony.com',
    'ads30.adcolony.com',
    'mopub.com',
    'ads.mopub.com'
  ]),
  social_meta_ads: Object.freeze([
    'an.facebook.com',
    'pixel.facebook.com',
    'analytics.facebook.com',
    'ads.facebook.com',
    'graph-video.facebook.com',
    'ads.instagram.com',
    'pixel.instagram.com',
    'ad.doubleclick.net',
    'ads-api.twitter.com',
    'ads.twitter.com',
    'analytics.twitter.com',
    'ads.pinterest.com',
    'ct.pinterest.com',
    'ads.reddit.com',
    'events.redditmedia.com',
    'ads.snapchat.com',
    'tr.snapchat.com',
    'sc-analytics.appspot.com',
    'ads.linkedin.com',
    'px.ads.linkedin.com',
    'ads.tiktok.com',
    'ads-api.tiktok.com',
    'business-api.tiktok.com'
  ]),
  malware_threats: Object.freeze([
    'coinhive.com',
    'coin-hive.com',
    'authedmine.com',
    'crypto-loot.com',
    'cryptoloot.pro',
    'jsecoin.com',
    'minero.cc',
    'webmine.pro',
    'webminepool.com',
    'browsermine.com',
    'ppoi.org',
    'malware.wicar.org',
    'testsafebrowsing.appspot.com',
    'malware-test.tiwlo.invalid',
    'phishing-test.tiwlo.invalid',
    'c2-sinkhole.tiwlo.invalid'
  ]),
  vpn_bypass: Object.freeze([
    'nordvpn.com',
    'api.nordvpn.com',
    'zwyr157wwiu6eior.com',
    'expressvpn.com',
    'api.expressvpn.com',
    'protonvpn.com',
    'protonvpn.net',
    'api.protonvpn.ch',
    'surfshark.com',
    'api.surfshark.com',
    'cyberghostvpn.com',
    'mullvad.net',
    'api.mullvad.net',
    'windscribe.com',
    'api.windscribe.com',
    'privateinternetaccess.com',
    'www.privateinternetaccess.com',
    'tunnelbear.com',
    'api.tunnelbear.com',
    'hotspotshield.com',
    'anchorfree.com',
    'psiphon.ca',
    'psiphon3.com',
    'cloudflareclient.com',
    'engage.cloudflareclient.com',
    'warp.plus',
    'torproject.org',
    'bridges.torproject.org',
    'snowflake.torproject.org',
    'tailscale.com',
    'controlplane.tailscale.com',
    'login.tailscale.com',
    'openvpn.net',
    'wireguard.com',
    'getoutline.org',
    'outline.org',
    'ultrasurf.us',
    'getlantern.org',
    'lantern.io',
    'hide.me',
    'ipvanish.com',
    'vyprvpn.com',
    'purevpn.com',
    'torguard.net',
    'astrill.com'
  ]),
  doh_bypass: Object.freeze([
    'dns.google',
    'dns.google.com',
    '8888.google',
    'cloudflare-dns.com',
    'mozilla.cloudflare-dns.com',
    '1dot1dot1dot1.cloudflare-dns.com',
    'family.cloudflare-dns.com',
    'security.cloudflare-dns.com',
    'one.one.one.one',
    'dns.quad9.net',
    'dns9.quad9.net',
    'dns10.quad9.net',
    'dns11.quad9.net',
    'dns.adguard-dns.com',
    'dns.adguard.com',
    'family.adguard-dns.com',
    'unfiltered.adguard-dns.com',
    'dns.nextdns.io',
    'doh.opendns.com',
    'doh.familyshield.opendns.com',
    'dns.umbrella.com',
    'doh.cleanbrowsing.org',
    'doh.libredns.gr',
    'dns.mullvad.net',
    'doh.mullvad.net',
    'dns.switch.ch',
    'doh.dns.sb',
    'dns.sb',
    'dns.alidns.com',
    'doh.pub',
    'dns.twnic.tw',
    'doh.applied-privacy.net',
    'wikimedia-dns.org',
    'sky.rethinkdns.com',
    'max.rethinkdns.com',
    'dns.controld.com',
    'freedns.controld.com',
    'p0.freedns.controld.com',
    'p2.freedns.controld.com'
  ]),
  canaries: Object.freeze([
    'use-application-dns.net',
    'mask.icloud.com',
    'mask-h2.icloud.com',
    'mask-api.icloud.com',
    '_dns.resolver.arpa'
  ]),
  adult_nsfw: Object.freeze([
    'pornhub.com',
    'xvideos.com',
    'xnxx.com',
    'xhamster.com',
    'redtube.com',
    'youporn.com',
    'tube8.com',
    'spankbang.com',
    'chaturbate.com',
    'onlyfans.com',
    'bongacams.com',
    'livejasmin.com',
    'stripchat.com',
    'cam4.com',
    'myfreecams.com',
    'brazzers.com',
    'bangbros.com',
    'realitykings.com',
    'naughtyamerica.com',
    'hentaihaven.xxx',
    'nhentai.net',
    'rule34.xxx',
    'e621.net'
  ]),
  gambling: Object.freeze([
    'bet365.com',
    '1xbet.com',
    'melbet.com',
    'mostbet.com',
    'betway.com',
    'draftkings.com',
    'fanduel.com',
    'pokerstars.com',
    '888casino.com',
    'betfair.com',
    'bwin.com',
    'williamhill.com',
    'stake.com',
    'roobet.com',
    'unibet.com',
    'paddypower.com',
    'ladbrokes.com',
    'coral.co.uk',
    'betmgm.com',
    'caesars.com'
  ]),
  social_apps: Object.freeze([
    'facebook.com',
    'www.facebook.com',
    'm.facebook.com',
    'fb.com',
    'fbcdn.net',
    'fbsbx.com',
    'messenger.com',
    'instagram.com',
    'www.instagram.com',
    'i.instagram.com',
    'cdninstagram.com',
    'tiktok.com',
    'www.tiktok.com',
    'tiktokv.com',
    'tiktokcdn.com',
    'musical.ly',
    'byteoversea.com',
    'ibytedtos.com',
    'snapchat.com',
    'www.snapchat.com',
    'sc-cdn.net',
    'snap-dev.net',
    'kwai.com',
    'kwai.net',
    'kuaishou.com',
    'kwai-pro.com'
  ]),
  safesearch_rewrites: Object.freeze({
    google: 'forcesafesearch.google.com',
    bing: 'strict.bing.com',
    duckduckgo: 'safe.duckduckgo.com',
    brave: 'safesearch.brave.com',
    youtubeStrict: 'restrict.youtube.com',
    youtubeModerate: 'restrictmoderate.youtube.com',
    staticIps: Object.freeze({
      'forcesafesearch.google.com': Object.freeze({ ipv4: '216.239.38.120', ipv6: '2001:4860:4802:32::78' }),
      'restrict.youtube.com': Object.freeze({ ipv4: '216.239.38.120', ipv6: '2001:4860:4802:32::78' }),
      'restrictmoderate.youtube.com': Object.freeze({ ipv4: '216.239.38.119', ipv6: '2001:4860:4802:32::77' }),
      'strict.bing.com': Object.freeze({ ipv4: '204.79.197.220', ipv6: '' })
    })
  })
});

const GOOGLE_SEARCH_HOST_REGEX = /^(?:www\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const BING_SEARCH_HOSTS = new Set(['bing.com', 'www.bing.com', 'cn.bing.com']);
const DUCKDUCKGO_HOSTS = new Set([
  'duckduckgo.com',
  'www.duckduckgo.com',
  'start.duckduckgo.com',
  'html.duckduckgo.com',
  'lite.duckduckgo.com'
]);
const BRAVE_SEARCH_HOSTS = new Set(['search.brave.com']);
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtubei.googleapis.com',
  'youtube.googleapis.com',
  'www.youtube-nocookie.com'
]);

/**
 * Normalize a DNS hostname into lowercase without trailing dot.
 */
export function normalizeHostname(value) {
  return String(value || '').trim().toLowerCase().replace(/\.+$/, '');
}

/**
 * Validate whether a string is a valid non-IP DNS domain candidate.
 */
export function isValidBlocklistHostname(host) {
  const clean = normalizeHostname(host);
  if (!clean || clean.length > 253 || IGNORED_HOST_TOKENS.has(clean)) {
    return false;
  }
  if (!clean.includes('.') || clean.includes('/') || clean.includes(' ') || clean.includes('\t')) {
    return false;
  }
  if (isIP(clean) !== 0) {
    return false;
  }
  const labels = clean.split('.');
  for (const label of labels) {
    if (!label || label.length > 63) return false;
    if (!/^[a-z0-9_-]+$/.test(label)) return false;
  }
  return true;
}

/**
 * Resolve SafeSearch / YouTube Restricted Mode CNAME target for a domain, or null.
 */
export function getSafeSearchRewriteTarget(hostname, {
  safeSearchEnabled = true,
  youtubeRestrictedMode = true,
  protectionMode = 'strict'
} = {}) {
  const host = normalizeHostname(hostname);
  if (!host) return null;

  if (safeSearchEnabled) {
    if (GOOGLE_SEARCH_HOST_REGEX.test(host)) {
      return EMBEDDED_LISTS.safesearch_rewrites.google;
    }
    if (BING_SEARCH_HOSTS.has(host)) {
      return EMBEDDED_LISTS.safesearch_rewrites.bing;
    }
    if (DUCKDUCKGO_HOSTS.has(host)) {
      return EMBEDDED_LISTS.safesearch_rewrites.duckduckgo;
    }
    if (BRAVE_SEARCH_HOSTS.has(host)) {
      return EMBEDDED_LISTS.safesearch_rewrites.brave;
    }
  }

  if (youtubeRestrictedMode && YOUTUBE_HOSTS.has(host)) {
    return protectionMode === 'balanced'
      ? EMBEDDED_LISTS.safesearch_rewrites.youtubeModerate
      : EMBEDDED_LISTS.safesearch_rewrites.youtubeStrict;
  }

  return null;
}

/**
 * Parse a blocklist file across domains, hosts, wildcard, or adblock formats.
 * Iterates line-by-line without creating massive intermediate arrays.
 */
export function parseBlocklistContent(text, format = 'domains', maxEntries = DEFAULT_MAX_ENTRIES) {
  const raw = typeof text === 'string' ? text : '';
  const mode = String(format || 'domains').toLowerCase();
  const limit = Math.max(1, Number.parseInt(maxEntries, 10) || DEFAULT_MAX_ENTRIES);

  const domains = new Set();
  const exceptions = new Set();
  const adblockLines = [];

  let start = 0;
  const totalLen = raw.length;

  while (start < totalLen) {
    const nl = raw.indexOf('\n', start);
    const end = nl === -1 ? totalLen : nl;
    const rawLine = raw.slice(start, end).replace(/\r$/, '').trim();
    start = end + 1;

    if (!rawLine) continue;
    if (
      rawLine.startsWith('#') ||
      rawLine.startsWith('!') ||
      rawLine.startsWith(';') ||
      rawLine.startsWith('[Adblock') ||
      rawLine.startsWith('//')
    ) {
      continue;
    }

    if (mode === 'adblock') {
      if (
        rawLine.includes('##') ||
        rawLine.includes('#@#') ||
        rawLine.includes('#?#') ||
        rawLine.includes('#$#')
      ) {
        continue;
      }

      const isException = rawLine.startsWith('@@');
      const body = isException ? rawLine.slice(2) : rawLine;
      if (body.startsWith('||')) {
        const caretIdx = body.indexOf('^');
        const slashIdx = body.indexOf('/');
        const dollarIdx = body.indexOf('$');
        const cutCandidates = [caretIdx, slashIdx, dollarIdx].filter((i) => i !== -1);
        const endIdx = cutCandidates.length > 0 ? Math.min(...cutCandidates) : body.length;
        const candidateHost = body.slice(2, endIdx);
        const hasPath = slashIdx !== -1 && (caretIdx === -1 || slashIdx < caretIdx);
        if (!hasPath && isValidBlocklistHostname(candidateHost)) {
          const cleanHost = normalizeHostname(candidateHost);
          if (isException) {
            exceptions.add(cleanHost);
          } else {
            domains.add(cleanHost);
          }
        }
      }

      if (adblockLines.length < limit) {
        adblockLines.push(rawLine);
      }
      if (domains.size >= limit && adblockLines.length >= limit) break;
      continue;
    }

    // Strip inline comments for hosts/domains/wildcard lists.
    const commentIdx = rawLine.search(/\s[#!;]/);
    const line = (commentIdx === -1 ? rawLine : rawLine.slice(0, commentIdx)).trim();
    if (!line) continue;

    if (mode === 'hosts') {
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;
      const ipToken = parts[0];
      if (ipToken !== '0.0.0.0' && ipToken !== '127.0.0.1' && ipToken !== '::' && ipToken !== '::1') {
        continue;
      }
      for (let i = 1; i < parts.length; i += 1) {
        const candidate = normalizeHostname(parts[i]);
        if (isValidBlocklistHostname(candidate)) {
          domains.add(candidate);
          if (domains.size >= limit) break;
        }
      }
      if (domains.size >= limit) break;
      continue;
    }

    // 'domains' or 'wildcard'
    let candidate = line;
    if (candidate.startsWith('*.')) {
      candidate = candidate.slice(2);
    } else if (candidate.startsWith('.')) {
      candidate = candidate.slice(1);
    } else if (candidate.startsWith('||') && candidate.endsWith('^')) {
      candidate = candidate.slice(2, -1);
    }

    candidate = normalizeHostname(candidate);
    if (isValidBlocklistHostname(candidate)) {
      domains.add(candidate);
      if (domains.size >= limit) break;
    }
  }

  return {
    domains,
    exceptions,
    adblockLines,
    count: mode === 'adblock' ? Math.max(adblockLines.length, domains.size) : domains.size,
    format: mode
  };
}

function buildFiltersEngineFromLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  try {
    return FiltersEngine.parse(lines.join('\n'), {
      enableOptimizations: true,
      loadCosmeticFilters: false,
      loadNetworkFilters: true
    });
  } catch {
    return null;
  }
}

function buildHostnameWalk(hostname) {
  const clean = normalizeHostname(hostname);
  if (!clean || !clean.includes('.') || isIP(clean) !== 0) {
    return [];
  }

  const parsed = parseDomain(clean);
  const labels = clean.split('.');
  const candidates = [];

  if (parsed && parsed.domain) {
    for (let i = 0; i < labels.length; i += 1) {
      const slice = labels.slice(i).join('.');
      candidates.push(slice);
      if (slice === parsed.domain) break;
    }
  } else {
    // Handles internal/special-use TLDs (e.g. .invalid, .arpa, .local) safely without matching bare TLD.
    for (let i = 0; i <= Math.max(0, labels.length - 2); i += 1) {
      candidates.push(labels.slice(i).join('.'));
    }
  }

  return candidates;
}

function mapPackageRow(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    category: row.category || 'ads_trackers',
    sourceUrl: row.source_url ?? row.sourceUrl ?? '',
    sourceFormat: row.source_format ?? row.sourceFormat ?? 'domains',
    enabled: row.enabled !== false,
    autoUpdate: row.auto_update !== false && row.autoUpdate !== false,
    ruleCount: Number(row.rule_count ?? row.ruleCount ?? 0) || 0,
    lastSyncedAt: row.last_synced_at ?? row.lastSyncedAt ?? null,
    lastError: row.last_error ?? row.lastError ?? null,
    etag: row.etag ?? null
  };
}

async function readResponseTextWithLimit(response, maxBytes = MAX_PACKAGE_BYTES) {
  const contentLength = Number.parseInt(response.headers?.get?.('content-length') || '0', 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Blocklist exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit`);
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`Blocklist exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit`);
          }
          chunks.push(decoder.decode(value, { stream: true }));
        }
      }
      chunks.push(decoder.decode());
      return chunks.join('');
    } finally {
      reader.releaseLock?.();
    }
  }

  const text = await response.text();
  const byteLen = Buffer.byteLength(text, 'utf8');
  if (byteLen > maxBytes) {
    throw new Error(`Blocklist exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit`);
  }
  return text;
}

/**
 * Manages embedded baselines, disk-cached community feeds, and @ghostery/adblocker FiltersEngines.
 */
export class SafeGuardBlocklistManager {
  constructor({ listDir } = {}) {
    this.listDir = listDir || DEFAULT_SAFEGUARD_LIST_DIR;
    this.packages = new Map();
    this.coreEngine = null;
    this.ghosteryReady = false;
    this.lastLoadedAt = null;
    this.embeddedSets = {
      ads_trackers: new Set(EMBEDDED_LISTS.ads_trackers.map(normalizeHostname)),
      app_ad_sdks: new Set(EMBEDDED_LISTS.app_ad_sdks.map(normalizeHostname)),
      social_meta_ads: new Set(EMBEDDED_LISTS.social_meta_ads.map(normalizeHostname)),
      malware_threats: new Set(EMBEDDED_LISTS.malware_threats.map(normalizeHostname)),
      vpn_bypass: new Set(EMBEDDED_LISTS.vpn_bypass.map(normalizeHostname)),
      doh_bypass: new Set(EMBEDDED_LISTS.doh_bypass.map(normalizeHostname)),
      canaries: new Set(EMBEDDED_LISTS.canaries.map(normalizeHostname)),
      adult_nsfw: new Set(EMBEDDED_LISTS.adult_nsfw.map(normalizeHostname)),
      gambling: new Set(EMBEDDED_LISTS.gambling.map(normalizeHostname)),
      social: new Set(EMBEDDED_LISTS.social_apps.map(normalizeHostname))
    };

    this.#ensureEmbeddedReady();
  }

  #ensureEmbeddedReady() {
    if (!this.coreEngine) {
      const adblockCoreLines = EMBEDDED_LISTS.ads_trackers.map((d) => `||${d}^`);
      this.coreEngine = buildFiltersEngineFromLines(adblockCoreLines);
      this.ghosteryReady = Boolean(this.coreEngine);
    }

    if (this.packages.size === 0) {
      for (const pkg of DEFAULT_SAFEGUARD_PACKAGES) {
        this.#seedPackageEntry(mapPackageRow(pkg));
      }
      this.lastLoadedAt = new Date().toISOString();
    }
  }

  #seedPackageEntry(meta) {
    const existing = this.packages.get(meta.id);
    const entry = {
      ...meta,
      domains: existing?.domains || new Set(),
      exceptions: existing?.exceptions || new Set(),
      engine: existing?.engine || null
    };

    if (meta.id === 'adshield_core') {
      const combined = new Set([
        ...this.embeddedSets.ads_trackers,
        ...this.embeddedSets.app_ad_sdks,
        ...this.embeddedSets.social_meta_ads
      ]);
      entry.domains = combined;
      entry.engine = this.coreEngine;
      entry.ruleCount = combined.size;
    } else if (meta.id === 'social_media_apps') {
      entry.domains = new Set(this.embeddedSets.social);
      entry.ruleCount = entry.domains.size;
    }

    this.packages.set(meta.id, entry);
    return entry;
  }

  getListFilePath(packageId) {
    const safeId = String(packageId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.listDir, `${safeId}.txt`);
  }

  async #loadCachedFileIntoEntry(entry) {
    if (!entry || entry.sourceFormat === 'builtin') return false;
    const filePath = this.getListFilePath(entry.id);
    if (!fs.existsSync(filePath)) return false;

    const text = await fsPromises.readFile(filePath, 'utf8');
    const parsed = parseBlocklistContent(text, entry.sourceFormat);
    entry.domains = parsed.domains;
    entry.exceptions = parsed.exceptions;
    entry.engine = entry.sourceFormat === 'adblock' ? buildFiltersEngineFromLines(parsed.adblockLines) : null;
    entry.ruleCount = parsed.count;
    return true;
  }

  /**
   * Immediately initialize embedded baselines and load any cached files from disk (zero network wait).
   * If autoSync=true, stale or uncached enabled remote lists sync asynchronously in the background.
   */
  async initialize({ queryFn = null, listDir = null, autoSync = false, fetchFn = null, autoSyncHours = 12 } = {}) {
    if (listDir) {
      this.listDir = listDir;
    }

    this.#ensureEmbeddedReady();

    try {
      await fsPromises.mkdir(this.listDir, { recursive: true });
    } catch {
      // Directory may be read-only in restricted test environments; continue with embedded lists.
    }

    let packageRows = DEFAULT_SAFEGUARD_PACKAGES.map(mapPackageRow);
    if (typeof queryFn === 'function') {
      try {
        const res = await queryFn('SELECT * FROM safeguard_packages ORDER BY id');
        if (Array.isArray(res?.rows) && res.rows.length > 0) {
          packageRows = res.rows.map(mapPackageRow);
        }
      } catch {
        // Fall back cleanly to default package catalog if table isn't populated yet.
      }
    }

    const activeIds = new Set();
    for (const meta of packageRows) {
      activeIds.add(meta.id);
      const entry = this.#seedPackageEntry(meta);
      await this.#loadCachedFileIntoEntry(entry);
    }

    // Remove packages deleted from DB
    for (const key of this.packages.keys()) {
      if (!activeIds.has(key)) {
        this.packages.delete(key);
      }
    }

    this.lastLoadedAt = new Date().toISOString();

    if (autoSync) {
      const staleThresholdMs = Math.max(1, Number(autoSyncHours) || 12) * 3600 * 1000;
      const nowMs = Date.now();
      const stalePackages = [...this.packages.values()].filter((entry) => {
        if (!entry.enabled || !entry.autoUpdate || entry.sourceFormat === 'builtin' || !entry.sourceUrl) {
          return false;
        }
        const fileExists = fs.existsSync(this.getListFilePath(entry.id));
        if (!fileExists || !entry.lastSyncedAt) return true;
        const syncedAtMs = new Date(entry.lastSyncedAt).getTime();
        return !Number.isFinite(syncedAtMs) || nowMs - syncedAtMs >= staleThresholdMs;
      });

      if (stalePackages.length > 0) {
        setImmediate(() => {
          Promise.allSettled(
            stalePackages.map((pkg) => this.syncPackage(pkg, { queryFn, fetchFn }))
          ).catch(() => {});
        });
      }
    }

    return this.getEngineStats();
  }

  /**
   * Reload package metadata and any newly synced disk lists from PostgreSQL + disk.
   */
  async reloadPackagesFromDb(queryFn) {
    if (typeof queryFn !== 'function') return false;
    const res = await queryFn('SELECT * FROM safeguard_packages ORDER BY id');
    if (!Array.isArray(res?.rows) || res.rows.length === 0) return false;

    let changed = false;
    for (const row of res.rows) {
      const meta = mapPackageRow(row);
      const prev = this.packages.get(meta.id);
      const prevSync = prev?.lastSyncedAt ? String(prev.lastSyncedAt) : '';
      const nextSync = meta.lastSyncedAt ? String(meta.lastSyncedAt) : '';
      const shouldReloadDisk = !prev || prevSync !== nextSync || prev.enabled !== meta.enabled;

      const entry = this.#seedPackageEntry(meta);
      if (shouldReloadDisk && meta.enabled && meta.sourceFormat !== 'builtin') {
        await this.#loadCachedFileIntoEntry(entry);
        changed = true;
      } else if (!prev || prev.enabled !== meta.enabled) {
        changed = true;
      }
    }

    if (changed) {
      this.lastLoadedAt = new Date().toISOString();
    }
    return changed;
  }

  /**
   * Download, validate (<=20MB, 20s timeout), atomically cache to disk, rebuild Set/FiltersEngine,
   * and persist sync telemetry into safeguard_packages.
   */
  async syncPackage(pkgOrId, { queryFn = null, fetchFn = null } = {}) {
    const pkgMeta = typeof pkgOrId === 'string'
      ? (this.packages.get(pkgOrId) || DEFAULT_SAFEGUARD_PACKAGES.find((p) => p.id === pkgOrId))
      : mapPackageRow(pkgOrId);

    if (!pkgMeta || !pkgMeta.id) {
      return { ok: false, packageId: null, error: 'Unknown package' };
    }

    const entry = this.#seedPackageEntry(pkgMeta);

    if (entry.sourceFormat === 'builtin' || !entry.sourceUrl) {
      const nowIso = new Date().toISOString();
      entry.lastSyncedAt = nowIso;
      entry.lastError = null;
      if (typeof queryFn === 'function') {
        await queryFn(
          `UPDATE safeguard_packages
           SET rule_count = $2, last_synced_at = $3, last_error = NULL, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [entry.id, entry.ruleCount, nowIso]
        ).catch(() => {});
      }
      return { ok: true, packageId: entry.id, ruleCount: entry.ruleCount, cached: false };
    }

    const fetcher = fetchFn || globalThis.fetch;
    if (typeof fetcher !== 'function') {
      return { ok: false, packageId: entry.id, error: 'Fetch API unavailable' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Sync timeout (20s)')), SYNC_TIMEOUT_MS);

    try {
      const headers = { 'User-Agent': 'Tiwlo-SafeGuard/1.0' };
      const filePath = this.getListFilePath(entry.id);
      if (entry.etag && fs.existsSync(filePath)) {
        headers['If-None-Match'] = entry.etag;
      }

      const response = await fetcher(entry.sourceUrl, {
        method: 'GET',
        headers,
        signal: controller.signal
      });

      if (response.status === 304 && fs.existsSync(filePath)) {
        await this.#loadCachedFileIntoEntry(entry);
        const nowIso = new Date().toISOString();
        entry.lastSyncedAt = nowIso;
        entry.lastError = null;
        if (typeof queryFn === 'function') {
          await queryFn(
            `UPDATE safeguard_packages
             SET rule_count = $2, last_synced_at = $3, last_error = NULL, updated_at = CURRENT_TIMESTAMP
             WHERE id = $1`,
            [entry.id, entry.ruleCount, nowIso]
          ).catch(() => {});
        }
        return { ok: true, packageId: entry.id, ruleCount: entry.ruleCount, notModified: true };
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
      }

      const content = await readResponseTextWithLimit(response, MAX_PACKAGE_BYTES);
      const parsed = parseBlocklistContent(content, entry.sourceFormat);
      const nextEngine = entry.sourceFormat === 'adblock'
        ? buildFiltersEngineFromLines(parsed.adblockLines)
        : null;

      await fsPromises.mkdir(this.listDir, { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      await fsPromises.writeFile(tmpPath, content, 'utf8');
      await fsPromises.rename(tmpPath, filePath);

      const newEtag = response.headers?.get?.('etag') || null;
      const nowIso = new Date().toISOString();

      entry.domains = parsed.domains;
      entry.exceptions = parsed.exceptions;
      entry.engine = nextEngine;
      entry.ruleCount = parsed.count;
      entry.etag = newEtag;
      entry.lastSyncedAt = nowIso;
      entry.lastError = null;
      this.lastLoadedAt = nowIso;

      if (typeof queryFn === 'function') {
        await queryFn(
          `UPDATE safeguard_packages
           SET rule_count = $2, last_synced_at = $3, last_error = NULL, etag = $4, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [entry.id, entry.ruleCount, nowIso, newEtag]
        ).catch(() => {});
      }

      return { ok: true, packageId: entry.id, ruleCount: entry.ruleCount };
    } catch (error) {
      const message = String(error?.message || error || 'Sync failed').slice(0, 500);
      entry.lastError = message;
      if (typeof queryFn === 'function') {
        await queryFn(
          `UPDATE safeguard_packages
           SET last_error = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [entry.id, message]
        ).catch(() => {});
      }
      return { ok: false, packageId: entry.id, error: message };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Sync all currently enabled packages sequentially to keep peak memory bounded.
   */
  async syncAllEnabled({ queryFn = null, fetchFn = null } = {}) {
    if (typeof queryFn === 'function') {
      await this.reloadPackagesFromDb(queryFn).catch(() => {});
    }

    const enabled = [...this.packages.values()].filter((pkg) => pkg.enabled);
    const results = [];
    let synced = 0;
    let failed = 0;
    let totalRules = 0;

    for (const pkg of enabled) {
      const result = await this.syncPackage(pkg, { queryFn, fetchFn });
      results.push(result);
      if (result.ok) {
        synced += 1;
        totalRules += result.ruleCount || 0;
      } else {
        failed += 1;
      }
    }

    return { ok: failed === 0, synced, failed, totalRules, results };
  }

  #isCategoryEnabled(category, activeFlags = {}) {
    if (activeFlags.onlyCategories) {
      const allowed = activeFlags.onlyCategories instanceof Set
        ? activeFlags.onlyCategories
        : new Set(activeFlags.onlyCategories);
      if (!allowed.has(category)) return false;
    }

    switch (category) {
      case 'canaries':
        return activeFlags.blockCanaryDomains !== false;
      case 'doh_bypass':
        return activeFlags.antiDohBypassEnabled !== false;
      case 'vpn_bypass':
        return activeFlags.antiVpnEnabled !== false;
      case 'malware_threats':
        return activeFlags.blockMalwarePhishing !== false;
      case 'adult_nsfw':
        return activeFlags.blockAdultNsfw !== false;
      case 'app_ad_sdks':
        return activeFlags.blockAppAdSdks !== false;
      case 'social_meta_ads':
        return activeFlags.blockSocialMetaAds !== false;
      case 'ads_trackers':
        return activeFlags.blockAdsTrackers !== false;
      case 'gambling':
        return activeFlags.blockGambling === true;
      case 'social': {
        if (typeof activeFlags.blockSocialApps === 'boolean') {
          return activeFlags.blockSocialApps;
        }
        const socialPkg = this.packages.get('social_media_apps');
        return Boolean(socialPkg?.enabled);
      }
      default:
        return true;
    }
  }

  /**
   * Walk domain labels via tldts and evaluate against enabled Sets & @ghostery/adblocker engines.
   */
  matchDomain(hostname, activeFlags = {}) {
    this.#ensureEmbeddedReady();

    const cleanHost = normalizeHostname(hostname);
    const candidates = buildHostnameWalk(cleanHost);
    if (candidates.length === 0) {
      return {
        matched: false,
        category: null,
        packageId: null,
        packageName: null,
        matchedRule: null
      };
    }

    // 1. Check curated embedded category sets in security-priority order
    const embeddedChecks = [
      ['canaries', 'adshield_core', 'AdShield Core (Canary Shield)'],
      ['doh_bypass', 'hagezi_anti_bypass', 'Anti-DoH Bypass Shield'],
      ['vpn_bypass', 'hagezi_anti_bypass', 'Anti-VPN/Proxy Shield'],
      ['malware_threats', 'hagezi_threat_intel', 'Threat Intelligence Baseline'],
      ['adult_nsfw', 'hagezi_nsfw', 'Adult & NSFW Baseline'],
      ['gambling', 'hagezi_gambling', 'Gambling Baseline'],
      ['social_meta_ads', 'adshield_core', 'Social/Meta Ads Shield'],
      ['app_ad_sdks', 'adshield_core', 'App Ad SDK Shield'],
      ['ads_trackers', 'adshield_core', 'AdShield Core'],
      ['social', 'social_media_apps', 'Social & Short-Video Apps Shield']
    ];

    const adshieldEnabled = this.packages.get('adshield_core')?.enabled !== false;

    for (const [category, defaultPkgId, defaultPkgName] of embeddedChecks) {
      if (!this.#isCategoryEnabled(category, activeFlags)) continue;
      if (
        (category === 'ads_trackers' || category === 'app_ad_sdks' || category === 'social_meta_ads') &&
        !adshieldEnabled
      ) {
        continue;
      }

      const set = this.embeddedSets[category];
      if (!set) continue;
      for (const candidate of candidates) {
        if (set.has(candidate)) {
          return {
            matched: true,
            category,
            packageId: defaultPkgId,
            packageName: defaultPkgName,
            matchedRule: candidate
          };
        }
      }
    }

    // 2. Check @ghostery/adblocker core engine
    if (adshieldEnabled && this.coreEngine && this.#isCategoryEnabled('ads_trackers', activeFlags)) {
      const request = Request.fromRawDetails({
        type: 'script',
        url: `https://${cleanHost}/`
      });
      const res = this.coreEngine.match(request);
      if (res?.match) {
        return {
          matched: true,
          category: 'ads_trackers',
          packageId: 'adshield_core',
          packageName: 'AdShield Core (@ghostery/adblocker)',
          matchedRule: res.filter?.toString?.() || cleanHost
        };
      }
    }

    // 3. Check downloaded/disk-cached external packages & adblock engines
    let ghosteryRequest = null;
    for (const pkg of this.packages.values()) {
      if (!pkg.enabled || pkg.sourceFormat === 'builtin') continue;
      if (!this.#isCategoryEnabled(pkg.category, activeFlags)) continue;

      if (pkg.exceptions && pkg.exceptions.size > 0) {
        const isExcepted = candidates.some((c) => pkg.exceptions.has(c));
        if (isExcepted) continue;
      }

      if (pkg.engine) {
        if (!ghosteryRequest) {
          ghosteryRequest = Request.fromRawDetails({
            type: 'script',
            url: `https://${cleanHost}/`
          });
        }
        const res = pkg.engine.match(ghosteryRequest);
        if (res?.exception && !res?.match) {
          continue;
        }
        if (res?.match) {
          return {
            matched: true,
            category: pkg.category,
            packageId: pkg.id,
            packageName: pkg.name,
            matchedRule: res.filter?.toString?.() || cleanHost
          };
        }
      }

      if (pkg.domains && pkg.domains.size > 0) {
        for (const candidate of candidates) {
          if (pkg.domains.has(candidate)) {
            return {
              matched: true,
              category: pkg.category,
              packageId: pkg.id,
              packageName: pkg.name,
              matchedRule: candidate
            };
          }
        }
      }
    }

    return {
      matched: false,
      category: null,
      packageId: null,
      packageName: null,
      matchedRule: null
    };
  }

  /**
   * Return current engine telemetry and memory metrics.
   */
  getEngineStats() {
    this.#ensureEmbeddedReady();
    let loadedPackages = 0;
    let activeRuleCount = 0;

    for (const pkg of this.packages.values()) {
      if (pkg.enabled) {
        loadedPackages += 1;
        activeRuleCount += pkg.ruleCount || pkg.domains?.size || 0;
      }
    }

    const mem = process.memoryUsage();
    return {
      loadedPackages,
      totalPackages: this.packages.size,
      activeRuleCount,
      ghosteryReady: this.ghosteryReady,
      listDir: this.listDir,
      memoryMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      lastLoadedAt: this.lastLoadedAt
    };
  }
}

export const safeGuardBlocklists = new SafeGuardBlocklistManager();
