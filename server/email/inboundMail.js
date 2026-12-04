import crypto from 'crypto';
import { spawn } from 'node:child_process';
import fs from 'fs';
import sanitizeHtml from 'sanitize-html';
import { simpleParser } from 'mailparser';
import { getPgPool } from '../db/postgres.js';
import { PLATFORM_CONFIG } from '../config/platformConfig.js';
import { recordSecurityEvent } from '../db/securityPersistence.js';
import { defaultTicketingService } from '../support/ticketingService.js';

const MAX_RAW_MESSAGE_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS = 20;
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_MAILBOX_MESSAGES = 2000;
const MAX_MAILBOX_ATTACHMENT_BYTES = 500 * 1024 * 1024;
const SPAM_CHECK_TIMEOUT_MS = 5000;
const LOCAL_PART_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{1,28}[a-z0-9])$/;
const TICKET_ALIAS_PATTERN = /^ticket\+[a-z0-9._-]+-[a-f0-9]{6,64}@[a-z0-9.-]+$/i;

function scanForSpam(rawMessage) {
  if (process.env.NODE_ENV !== 'production') return Promise.resolve({ isSpam: false, score: null });

  const spamcPath = process.env.TIWLO_SPAMC_PATH || '/usr/bin/spamc';
  const spamcArgs = ['-c', '-s', String(MAX_RAW_MESSAGE_BYTES)];
  const spamcHost = String(process.env.TIWLO_SPAMC_HOST || '').trim();
  const spamcPort = Number.parseInt(process.env.TIWLO_SPAMC_PORT || '', 10);
  if (spamcHost) spamcArgs.push('-d', spamcHost);
  if (Number.isInteger(spamcPort) && spamcPort > 0 && spamcPort <= 65535) {
    spamcArgs.push('-p', String(spamcPort));
  }
  return new Promise((resolve, reject) => {
    const scanner = spawn(spamcPath, spamcArgs, {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let output = '';
    let errorOutput = '';
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback(value);
    };
    const timeout = setTimeout(() => {
      scanner.kill('SIGKILL');
      finish(reject, new Error('SpamAssassin scan timed out.'));
    }, SPAM_CHECK_TIMEOUT_MS);

    scanner.stdout.on('data', (chunk) => {
      output = `${output}${chunk.toString()}`.slice(0, 256);
    });
    scanner.stderr.on('data', (chunk) => {
      errorOutput = `${errorOutput}${chunk.toString()}`.slice(0, 1024);
    });
    scanner.on('error', (error) => finish(reject, error));
    scanner.on('close', (code) => {
      const score = Number.parseFloat(output.trim().split('/')[0]);
      if (code === 0 || code === 1) {
        if (!Number.isFinite(score)) {
          return finish(reject, new Error('SpamAssassin returned no usable spam score.'));
        }
        return finish(resolve, { isSpam: code === 1, score });
      } else {
        finish(reject, new Error(`SpamAssassin scan failed (${code}): ${errorOutput.trim() || 'no diagnostic output'}`));
      }
    });
    scanner.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') finish(reject, error);
    });
    scanner.stdin.end(rawMessage);
  });
}

function cleanAddress(value) {
  const address = String(value || '').trim().toLowerCase();
  const [localPart, domain, ...extra] = address.split('@');
  if (extra.length || !localPart || domain !== PLATFORM_CONFIG.primaryDomain ||
      !LOCAL_PART_PATTERN.test(localPart) || localPart.includes('..')) {
    return null;
  }
  return address;
}

function cleanTicketAlias(value) {
  const address = String(value || '').trim().replace(/^<|>$/g, '').toLowerCase();
  if (!address || !TICKET_ALIAS_PATTERN.test(address)) return null;
  const [, domain, ...extra] = address.split('@');
  if (extra.length || !domain) return null;
  const allowedDomains = new Set([
    String(PLATFORM_CONFIG.primaryDomain || '').toLowerCase(),
    ...(Array.isArray(PLATFORM_CONFIG.managedDomains)
      ? PLATFORM_CONFIG.managedDomains.map((d) => String(d).toLowerCase())
      : [])
  ].filter(Boolean));
  if (allowedDomains.size > 0 && !allowedDomains.has(domain)) {
    return null;
  }
  return address;
}

function extractInboundReplyText(parsedText = '', parsedHtml = '') {
  const normalizedText = String(parsedText || '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (normalizedText) {
    // Strip standard quoted reply tail ("On ... wrote:" / "-----Original Message-----" / leading ">")
    const lines = normalizedText.split('\n');
    const kept = [];
    for (const line of lines) {
      if (
        /^On .+ wrote:\s*$/i.test(line.trim()) ||
        /^-{2,}\s*Original Message\s*-{2,}\s*$/i.test(line.trim()) ||
        /^From:\s.+@/i.test(line.trim())
      ) {
        break;
      }
      if (!line.trim().startsWith('>')) {
        kept.push(line);
      }
    }
    const cleaned = kept.join('\n').trim();
    return (cleaned || normalizedText).slice(0, 100000);
  }
  const cleanHtmlText = sanitizeHtml(String(parsedHtml || ''), { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim();
  return cleanHtmlText.slice(0, 100000);
}

function toRecipients(addresses = []) {
  return addresses
    .filter((entry) => entry.address)
    .map((entry) => ({ name: entry.name || entry.address, email: entry.address.toLowerCase() }));
}

function safeFilename(value) {
  return String(value || 'attachment')
    .split(/[\\/]/)
    .pop()
    .replace(/[\r\n"]/g, '_')
    .slice(0, 255) || 'attachment';
}

function linkifyPlainText(value) {
  const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  let output = '';
  let offset = 0;
  const urlPattern = /https?:\/\/[^\s<]+/gi;
  for (const match of String(value || '').matchAll(urlPattern)) {
    const url = match[0];
    const trailing = url.match(/[.,!?;:)]+$/)?.[0] || '';
    const href = url.slice(0, url.length - trailing.length);
    let safeHref = null;
    try {
      const parsedUrl = new URL(href);
      if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') safeHref = parsedUrl.toString();
    } catch {}
    output += escapeHtml(String(value).slice(offset, match.index));
    output += safeHref
      ? `<a href="${escapeHtml(safeHref)}" rel="noreferrer">${escapeHtml(href)}</a>${escapeHtml(trailing)}`
      : escapeHtml(url);
    offset = match.index + url.length;
  }
  return output + escapeHtml(String(value || '').slice(offset));
}

export function sanitizeIncomingHtml(value, fallbackText = '', cidImageUrls = new Map()) {
  if (!value) {
    return `<p>${linkifyPlainText(fallbackText).replace(/\r?\n/g, '<br>')}</p>`;
  }
  const htmlWithInlineImages = String(value).replace(
    /(\bsrc\s*=\s*)(["'])cid:([^"']+)\2/gi,
    (match, prefix, quote, contentId) => {
      let decodedContentId = contentId;
      try {
        decodedContentId = decodeURIComponent(contentId);
      } catch {}
      const localImageUrl = cidImageUrls.get(decodedContentId.replace(/^<|>$/g, '').toLowerCase());
      return localImageUrl ? `${prefix}${quote}${localImageUrl}${quote}` : match;
    }
  );
  return sanitizeHtml(htmlWithInlineImages, {
    allowedTags: [
      'a', 'b', 'blockquote', 'br', 'caption', 'code', 'div', 'em', 'h1', 'h2', 'h3',
      'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 'span', 'strong', 'table', 'tbody', 'td',
      'th', 'thead', 'tr', 'u', 'ul'
    ],
    allowedAttributes: {
      a: ['href', 'title'],
      img: ['src', 'alt', 'width', 'height', 'data-remote-src'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    disallowedTagsMode: 'discard',
    transformTags: {
      img: (_tagName, attributes) => {
        const source = attributes.src || '';
        if (/^\/api\/email\/attachments\/[a-f0-9-]{36}\/inline$/i.test(source)) {
          return { tagName: 'img', attribs: { src: source, alt: attributes.alt || '' } };
        }
        if (/^https?:\/\//i.test(source)) {
          return { tagName: 'img', attribs: { 'data-remote-src': source, alt: attributes.alt || '' } };
        }
        return { tagName: 'img', attribs: { alt: attributes.alt || '' } };
      }
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src && !frame.attribs['data-remote-src']
  });
}

export async function storeInboundMail(rawMessage, envelopeRecipient, options = {}) {
  if (!Buffer.isBuffer(rawMessage) || rawMessage.length === 0 || rawMessage.length > MAX_RAW_MESSAGE_BYTES) {
    throw new TypeError('Incoming message size is invalid.');
  }
  const mailboxRecipient = cleanAddress(envelopeRecipient);
  const directTicketAlias = cleanTicketAlias(envelopeRecipient);
  if (!mailboxRecipient && !directTicketAlias) {
    throw new TypeError('Incoming recipient is invalid.');
  }

  const spamResult = await scanForSpam(rawMessage);
  const parsed = await simpleParser(rawMessage, {
    maxHtmlLengthToParse: MAX_RAW_MESSAGE_BYTES,
    skipTextToHtml: true
  });
  const sender = parsed.from?.value?.[0];
  const senderEmail = String(sender?.address || '').trim().toLowerCase();
  if (!senderEmail || senderEmail.length > 254) {
    throw new TypeError('Incoming message has no valid sender address.');
  }

  const attachments = parsed.attachments || [];
  if (attachments.length > MAX_ATTACHMENTS) {
    throw new TypeError(`Incoming messages may contain at most ${MAX_ATTACHMENTS} attachments.`);
  }
  const totalAttachmentBytes = attachments.reduce((total, attachment) =>
    total + (Buffer.isBuffer(attachment.content) ? attachment.content.length : Buffer.byteLength(attachment.content || '')),
  0);
  if (totalAttachmentBytes > MAX_ATTACHMENT_BYTES) {
    throw new TypeError('Incoming message attachments exceed the 20 MB total limit.');
  }

  // Dedicated ephemeral ticket reply routing (active only until ticket is permanently closed)
  const resolvedTicketAlias = directTicketAlias ||
    (parsed.to?.value || []).map((entry) => cleanTicketAlias(entry?.address)).find(Boolean) ||
    null;
  if (resolvedTicketAlias) {
    const ingestFn = options.ingestTicketEmail || defaultTicketingService.ingestInboundTicketEmail;
    const replyText = extractInboundReplyText(parsed.text, parsed.html);
    const mappedAttachments = attachments.slice(0, 10).map((att, idx) => {
      const contentBuf = Buffer.isBuffer(att.content)
        ? att.content
        : att.content instanceof Uint8Array
          ? Buffer.from(att.content)
          : Buffer.from(att.content || '');
      const fallbackName = att.cid ? `inline_${idx + 1}` : `attachment_${idx + 1}`;
      return {
        filename: safeFilename(att.filename || fallbackName),
        contentType: String(att.contentType || 'application/octet-stream').slice(0, 120),
        mimeType: String(att.contentType || 'application/octet-stream').slice(0, 120),
        buffer: contentBuf,
        content: contentBuf
      };
    });
    const ingested = await ingestFn({
      to: resolvedTicketAlias,
      fromEmail: senderEmail,
      fromName: sender?.name || null,
      subject: String(parsed.subject || '').replace(/[\r\n]/g, ' ').slice(0, 998),
      text: replyText,
      html: String(parsed.html || ''),
      attachments: mappedAttachments,
      emailMessageId: String(parsed.messageId || '').trim() || null
    });
    return {
      duplicate: Boolean(ingested?.duplicate),
      routedTo: 'support_ticket',
      ticketId: ingested?.ticket?.id || null,
      ticketNumber: ingested?.ticket?.serialNumber || null,
      attachmentCount: Array.isArray(ingested?.attachments) ? ingested.attachments.length : 0
    };
  }

  const recipient = mailboxRecipient;
  const headerRecipients = toRecipients(parsed.to?.value || []);
  if (!headerRecipients.some((entry) => entry.email === recipient)) {
    headerRecipients.push({ name: recipient, email: recipient });
  }
  const ccRecipients = toRecipients(parsed.cc?.value || []);
  const bodyText = String(parsed.text || '').slice(0, 100000);
  const messageId = crypto.randomUUID();
  const cidImageUrls = new Map();
  for (const attachment of attachments) {
    if (!attachment.cid || !/^image\/(png|jpe?g|gif|webp|avif)$/i.test(attachment.contentType || '')) continue;
    attachment.storageId = crypto.randomUUID();
    const contentId = String(attachment.cid).trim().replace(/^<|>$/g, '').toLowerCase();
    cidImageUrls.set(contentId, `/api/email/attachments/${attachment.storageId}/inline`);
  }
  const bodyHtml = sanitizeIncomingHtml(String(parsed.html || '').trim(), bodyText, cidImageUrls);
  const deliveryKey = crypto.createHash('sha256')
    .update(recipient)
    .update('\0')
    .update(rawMessage)
    .digest('hex');

  const pool = getPgPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: mailboxRows } = await client.query(
      `SELECT user_id FROM system_user_mailboxes WHERE LOWER(address) = $1 FOR SHARE`,
      [recipient]
    );
    if (!mailboxRows.length) {
      const missingMailboxError = new Error('Incoming recipient mailbox no longer exists.');
      missingMailboxError.statusCode = 422;
      throw missingMailboxError;
    }
    const userId = mailboxRows[0].user_id;
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`tiwlo-mailbox:${userId}`]);
    const { rows: duplicateRows } = await client.query(
      `SELECT 1 FROM system_user_mail_messages
       WHERE user_id = $1 AND delivery_key = $2 LIMIT 1`,
      [userId, deliveryKey]
    );
    if (duplicateRows.length) {
      await client.query('COMMIT');
      return { duplicate: true };
    }
    const { rows: usageRows } = await client.query(
      `SELECT COUNT(DISTINCT m.id)::integer AS message_count,
              COALESCE(SUM(a.size_bytes), 0)::bigint AS attachment_bytes
       FROM system_user_mail_messages m
       LEFT JOIN system_user_mail_attachments a ON a.message_id = m.id
       WHERE m.user_id = $1`,
      [userId]
    );
    const usage = usageRows[0];
    if (Number(usage.message_count) >= MAX_MAILBOX_MESSAGES ||
        Number(usage.attachment_bytes) + totalAttachmentBytes > MAX_MAILBOX_ATTACHMENT_BYTES) {
      const error = new Error('The mailbox has reached its incoming storage limit.');
      error.code = 'MAILBOX_QUOTA_EXCEEDED';
      throw error;
    }
    const { rows: inserted } = await client.query(
      `INSERT INTO system_user_mail_messages
         (id, user_id, folder, sender_name, sender_email, to_recipients, cc_recipients,
          subject, body_html, body_text, preview, category, is_unread, delivery_status,
          message_id, delivery_key)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11,
          $12, TRUE, 'received', $13, $14)
       ON CONFLICT (user_id, delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        messageId,
        userId,
        spamResult.isSpam ? 'junk' : 'inbox',
        String(sender.name || senderEmail).slice(0, 255),
        senderEmail,
        JSON.stringify(headerRecipients),
        JSON.stringify(ccRecipients),
        String(parsed.subject || '(no subject)').replace(/[\r\n]/g, ' ').slice(0, 998),
        bodyHtml,
        bodyText,
        bodyText.trim().slice(0, 200) || '(no message text)',
        spamResult.isSpam ? 'Junk' : 'Personal',
        String(parsed.messageId || '').slice(0, 255) || null,
        deliveryKey
      ]
    );

    if (inserted.length) {
      for (const attachment of attachments) {
        const content = Buffer.isBuffer(attachment.content)
          ? attachment.content
          : Buffer.from(attachment.content || '');
        await client.query(
          `INSERT INTO system_user_mail_attachments
             (id, message_id, filename, content_type, size_bytes, content, content_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            attachment.storageId || crypto.randomUUID(),
            messageId,
            safeFilename(attachment.filename),
            String(attachment.contentType || 'application/octet-stream').slice(0, 255),
            content.length,
            content,
            attachment.cid ? String(attachment.cid).trim().replace(/^<|>$/g, '').slice(0, 255) : null
          ]
        );
      }
    }
    await client.query('COMMIT');
    if (inserted.length && spamResult.isSpam) {
      recordSecurityEvent({
        eventType: 'mail.inbound_spam_quarantined',
        severity: 'warning',
        userId,
        subject: senderEmail,
        details: { spamScore: spamResult.score ?? 'unavailable' }
      }).catch((error) => {
        console.error('[Tiwi Mail] Could not record quarantined spam event:', error.message);
      });
    }
    return { duplicate: inserted.length === 0 };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function readInboundDeliveryToken() {
  const tokenPath = process.env.TIWLO_INBOUND_TOKEN_FILE || '/etc/postfix/tiwlo-inbound-token';
  try {
    return String(process.env.TIWLO_INBOUND_TOKEN || fs.readFileSync(tokenPath, 'utf8')).trim();
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}
