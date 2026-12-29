// The prospect's business name, logo and color were scraped from a website we
// don't control, and the text came out of a model that read that website. These
// are the only ways any of it reaches the screen: plain text (React escapes it),
// an https image URL on a public host, and a strict hex color. Pure, so the
// server route and the browser apply the same rules.
import { sanitizeName } from '@/lib/demo/sanitize';

// Direction overrides and invisible marks can make a name read as something else.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const TEXT_MAX = 640;

/** The name to show, or null when the site gave us none. */
export function safeBusinessName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = sanitizeName(raw.replace(INVISIBLE, ''));
  // "this business" is fr-config's stand-in for "no name found".
  return name === '' || name.toLowerCase() === 'this business' ? null : name;
}

/** A public https image URL, or null. Never data:, javascript:, http or an IP. */
export function safeLogoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) return null;
  return u.toString();
}

/** "#rrggbb", or null. Anything else could smuggle CSS into a style value. */
export function safeColor(raw: unknown): string | null {
  return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : null;
}

/** A text message body as plain, bounded text. */
export function safeText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let out = '';
  for (const ch of raw.replace(INVISIBLE, '')) {
    const code = ch.codePointAt(0) ?? 0;
    out += (code < 0x20 && ch !== '\n') || code === 0x7f ? ' ' : ch;
  }
  out = out.trim().slice(0, TEXT_MAX);
  return out === '' ? null : out;
}
