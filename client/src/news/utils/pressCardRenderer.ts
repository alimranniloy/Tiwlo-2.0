import { BRAND_LOGO_PATH, type ReporterProfile } from '../types/news';

const W = 900;
const H = 540;
const CRIMSON = '#790026';
const INK = '#121212';
const MUTED = '#5A5A63';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderPressIdCardDataUrl(reporter: ReporterProfile): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  const [logo, avatar] = await Promise.all([
    loadImage(BRAND_LOGO_PATH),
    reporter.avatarUrl ? loadImage(reporter.avatarUrl) : Promise.resolve(null),
  ]);

  // White card base
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // Outer crimson frame
  ctx.strokeStyle = CRIMSON;
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, W - 6, H - 6);

  // Top header band
  ctx.fillStyle = CRIMSON;
  ctx.fillRect(0, 0, W, 118);

  if (logo) {
    const h = 50;
    const w = (logo.width / logo.height) * h;
    const temp = document.createElement('canvas');
    temp.width = Math.max(1, Math.round(w));
    temp.height = h;
    const tctx = temp.getContext('2d');
    if (tctx) {
      tctx.drawImage(logo, 0, 0, temp.width, h);
      tctx.globalCompositeOperation = 'source-in';
      tctx.fillStyle = '#FFFFFF';
      tctx.fillRect(0, 0, temp.width, h);
      ctx.drawImage(temp, 42, 34, w, h);
    }
  } else {
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 32px Georgia, serif';
    ctx.fillText('DAILY Bulletin', 42, 70);
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = '#F7D5DF';
  ctx.font = '700 18px "Public Sans", sans-serif';
  ctx.fillText('OFFICIAL PRESS CREDENTIAL', W - 42, 56);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 22px "Public Sans", sans-serif';
  ctx.fillText(reporter.pressId, W - 42, 86);
  ctx.textAlign = 'left';

  // Photo box
  const px = 42;
  const py = 156;
  const pw = 210;
  const ph = 250;
  ctx.fillStyle = '#F7F7F7';
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeStyle = '#E6CED6';
  ctx.lineWidth = 2;
  ctx.strokeRect(px, py, pw, ph);

  if (avatar) {
    const ir = avatar.width / avatar.height;
    const br = pw / ph;
    let sx = 0;
    let sy = 0;
    let sw = avatar.width;
    let sh = avatar.height;
    if (ir > br) {
      sw = avatar.height * br;
      sx = (avatar.width - sw) / 2;
    } else {
      sh = avatar.width / br;
      sy = (avatar.height - sh) / 2;
    }
    ctx.drawImage(avatar, sx, sy, sw, sh, px, py, pw, ph);
  } else {
    const initials = reporter.name
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');
    ctx.fillStyle = CRIMSON;
    ctx.font = '700 68px "Playfair Display", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(initials || 'DB', px + pw / 2, py + ph / 2 + 24);
    ctx.textAlign = 'left';
  }

  // Details column
  const dx = 286;
  ctx.fillStyle = CRIMSON;
  ctx.font = '700 15px "Public Sans", sans-serif';
  ctx.fillText(reporter.verified ? 'VERIFIED STAFF JOURNALIST' : 'PRESS APPLICANT', dx, 180);

  ctx.fillStyle = INK;
  ctx.font = '700 38px "Playfair Display", Georgia, serif';
  ctx.fillText(reporter.name.slice(0, 28), dx, 228);

  ctx.fillStyle = MUTED;
  ctx.font = '600 18px "Public Sans", sans-serif';
  ctx.fillText(`${reporter.role} · ${reporter.beat}`, dx, 260);

  ctx.fillStyle = '#E5E5E5';
  ctx.fillRect(dx, 282, W - dx - 42, 2);

  const fields: [string, string][] = [
    ['Press ID Number', reporter.pressId],
    ['Bureau / Location', reporter.location],
    ['Issued Date', reporter.issuedAt || reporter.joinedAt],
    ['Status', reporter.status === 'approved' ? 'Active & Verified' : reporter.status.toUpperCase()],
  ];

  fields.forEach(([label, val], idx) => {
    const rowY = 318 + idx * 32;
    ctx.fillStyle = MUTED;
    ctx.font = '600 14px "Public Sans", sans-serif';
    ctx.fillText(label, dx, rowY);
    ctx.fillStyle = idx === 3 && reporter.status === 'approved' ? '#166534' : INK;
    ctx.font = '700 15px "Public Sans", sans-serif';
    ctx.fillText(val, dx + 170, rowY);
  });

  // Footer band
  ctx.fillStyle = '#FBF4F6';
  ctx.fillRect(3, H - 72, W - 6, 69);
  ctx.fillStyle = '#E6CED6';
  ctx.fillRect(3, H - 72, W - 6, 2);

  ctx.fillStyle = MUTED;
  ctx.font = '500 14px "Public Sans", sans-serif';
  ctx.fillText(
    'Verify this credential online via Daily Bulletin — Verify Reporter Portal',
    42,
    H - 32,
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = CRIMSON;
  ctx.font = '700 15px "Public Sans", sans-serif';
  ctx.fillText(`@${reporter.handle}`, W - 42, H - 32);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png', 0.95);
}
