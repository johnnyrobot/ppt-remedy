/**
 * Link text (WCAG 2.4.4 Link Purpose): shared definitions of non-descriptive link text,
 * and the gateway contract for AI-proposed replacements (ADR 0004). Shared so the rule,
 * the UI and the gateway's output validation agree exactly.
 */
import { z } from 'zod';
import { LIMITS } from './limits.ts';
import { codePointLength, hasForbiddenXmlChars } from './text.ts';

export const LINK_PROMPT_VERSION = 'link-text-v1';

export const GENERIC_LINK_TEXT = new Set([
  'click here', 'here', 'click', 'link', 'this link', 'this', 'more', 'read more', 'learn more', 'more info',
  'more information', 'info', 'details', 'go', 'go here', 'website', 'web site', 'page', 'this page', 'url',
  'download', 'continue', 'see more', 'view', 'open',
]);

const RAW_URL = /^(https?:\/\/|www\.|ftp:\/\/|mailto:)\S+$/i;
/** Something that reads as an address rather than words (e.g. "example.edu/guides"). */
const DOMAIN_LIKE = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i;

export function normalizeLinkText(text: string): string {
  return text.trim().toLowerCase().replace(/[.!?:;,…>»→\s]+$/u, '').replace(/\s+/g, ' ');
}

export function isGenericLinkText(text: string): boolean {
  return GENERIC_LINK_TEXT.has(normalizeLinkText(text));
}

export function looksLikeUrl(text: string): boolean {
  const t = text.trim();
  return RAW_URL.test(t) || DOMAIN_LIKE.test(t);
}

/** Host (with port) + path of a parsed URL: never userinfo, query or fragment. */
function hostAndPath(u: URL): string {
  return `${u.host}${u.pathname === '/' ? '' : u.pathname}`;
}

/**
 * Reduce a destination to scheme + host + path before it leaves the browser: query
 * strings and fragments often carry tokens or personal data. Non-web schemes → undefined.
 */
export function sanitizeLinkDestination(target: string): string | undefined {
  try {
    const u = new URL(target);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    const out = `${u.protocol}//${hostAndPath(u)}`;
    return codePointLength(out) <= LIMITS.linkDestinationCodePoints ? out : `${u.protocol}//${u.host}`;
  } catch {
    return undefined;
  }
}

/**
 * An address-like run of text. It is one of:
 * - any "scheme://" ("mailto:" has no "//" and is left to the email rule);
 * - "user:password@host": a ":" before an "@" never appears in a plain email address,
 *   so this is always credentials, whatever follows the host;
 * - a bare host directly followed by a path, query, fragment or port, with an optional
 *   "user@" in front. The host is a dotted name or IPv4 address, "localhost", a
 *   bracketed IPv6 address, or a dotless name that starts with a letter and is followed
 *   by ":<digit>" (e.g. "intranet:8080").
 * A plain email address or a time such as "10:30" is not followed by a path or port, so
 * it does not match. The host and path part stops before "?", "#", whitespace or the
 * "]]" link marker; the optional query/fragment part runs to the next whitespace (see
 * queryTailRemainder for "]]").
 */
const SCHEME_SOURCE = String.raw`[a-z][a-z0-9+.-]*:\/\/`;
const HOST_LABEL = '[a-z0-9-]+';
const DOTTED_HOST = String.raw`${HOST_LABEL}(?:\.${HOST_LABEL})+`;
const IPV6_HOST = String.raw`\[[0-9a-f:.]+\]`;
/** Start of userinfo: a word character at a word start, and not "mailto:" (a mailbox). */
const USER_START = String.raw`\b(?=\w)(?!mailto:)`;
const CREDENTIALS_HOST = String.raw`${USER_START}[^\s@/?#\[\]:]+:[^\s/?#\[\]]*@(?:${HOST_LABEL}(?:\.${HOST_LABEL})*|${IPV6_HOST})`;
const USER_PREFIX = String.raw`(?:${USER_START}[^\s@/?#\[\]]+@)?`;
const BARE_HOST = String.raw`(?:localhost\b|${DOTTED_HOST}|${IPV6_HOST})(?=[/?#]|:\d)|[a-z][a-z0-9-]*(?=:\d)`;
const ADDRESS_SOURCE = String.raw`(?:\b${SCHEME_SOURCE}|${CREDENTIALS_HOST}|${USER_PREFIX}(?:\b|(?=\[))(?:${BARE_HOST}))(?:[^\s?#\]]|\](?!\]))*(?:[?#]\S*)?`;
const ADDRESS = new RegExp(ADDRESS_SOURCE, 'giu');
const ADDRESS_AT_START = new RegExp(`^${ADDRESS_SOURCE}`, 'iu');
const SCHEME = new RegExp(`^${SCHEME_SOURCE}`, 'i');
const EMAIL = new RegExp(String.raw`^[^\s@:/]+@${DOTTED_HOST}$`, 'i');
/** Sentence punctuation only ("?", ").", "\"!"): safe to keep after an address or "]]". */
const PROSE_PUNCTUATION = String.raw`[.,;:!?)\]"'’”»…]*`;
/** A tail that is a question mark or "#" ending prose ("example.edu?"), not a query. */
const PROSE_TAIL = new RegExp(String.raw`^[?#]${PROSE_PUNCTUATION}$`, 'u');
const PROSE_REST = new RegExp(`^${PROSE_PUNCTUATION}$`, 'u');
/** After a "]]" inside a query, only an explicit web address can be a further address. */
const WEB_ADDRESS_AT_START = /^(?:https?|ftp):\/\//i;
/** Stands in for an address that cannot be parsed, so it is never sent raw. */
export const ADDRESS_MASK = '(address removed)';

/** Scheme (if the text had one) + host + path, via the URL parser. Undefined if unparseable. */
function rebuildAddress(base: string, hasScheme: boolean): string | undefined {
  try {
    const u = new URL(hasScheme ? base : `https://${base}`);
    if (!u.host) return undefined;
    return `${hasScheme ? `${u.protocol}//` : ''}${hostAndPath(u)}`;
  } catch {
    return undefined;
  }
}

/**
 * What to keep of a query/fragment tail. A "]]" in it may be the link marker closing a
 * "[[…]]" span, so the last "]]" is kept, followed by sentence punctuation or by a
 * further http(s)/ftp address (itself stripped). Any other text after it could be part
 * of the query, even if it looks like a bare host, so it is dropped (fail closed).
 */
function queryTailRemainder(tail: string): string {
  const k = tail.lastIndexOf(']]');
  if (k < 0) return '';
  const rest = tail.slice(k + 2);
  if (PROSE_REST.test(rest)) return `]]${rest}`;
  return WEB_ADDRESS_AT_START.test(rest) && ADDRESS_AT_START.test(rest) ? `]]${stripAddressQueries(rest)}` : ']]';
}

/**
 * Reduce every address inside free text (link text, the sentence around a link, the
 * slide title, picture context) using the same rule as sanitizeLinkDestination: rebuild
 * it with the URL parser as scheme + host + path only, never keeping userinfo, the
 * query or the fragment, whatever the scheme. Bare addresses ("example.edu/p",
 * "127.0.0.1:8080/p", "localhost/p", "intranet:8080/p", "[2001:db8::1]:8080/p",
 * "user:pw@host.example") keep their bare form, without the userinfo. A plain email
 * address (also after "mailto:") keeps its mailbox; only its query is dropped. A tail of
 * sentence punctuation ("?" ending a question) is kept. An address with nothing to remove is
 * left exactly as written; one that needs stripping but cannot be parsed is replaced by
 * ADDRESS_MASK. Text that is not an address is left as is, and a "]]" link marker is
 * kept. Only for what is sent to the AI, never the deck.
 */
export function stripAddressQueries(text: string): string {
  return text.replace(ADDRESS, (match) => {
    const cut = match.search(/[?#]/);
    const base = cut >= 0 ? match.slice(0, cut) : match;
    const tail = cut >= 0 ? match.slice(cut) : '';
    const hasScheme = SCHEME.test(base);
    const authority = base.replace(SCHEME, '').split('/')[0] ?? '';
    const keptTail = PROSE_TAIL.test(tail) ? tail : queryTailRemainder(tail);
    // A plain email address: no scheme, path, port or password.
    if (!hasScheme && base === authority && EMAIL.test(base)) return base + keptTail;
    if (!authority.includes('@') && keptTail === tail) return match;
    return (rebuildAddress(base, hasScheme) ?? ADDRESS_MASK) + keptTail;
  });
}

/**
 * For "Label - https://…" / "Label: https://…" lines: the label that should itself
 * become the link. Returns undefined unless the preceding text is exactly a label
 * followed by a separator, and the label is valid link text.
 */
export function labelBeforeLink(preceding: string): string | undefined {
  const m = /^\s*(.+?)\s*[-–—:|]\s*$/u.exec(preceding);
  const label = m?.[1]?.trim();
  if (!label || codePointLength(label) > LIMITS.linkTextCodePoints) return undefined;
  if (looksLikeUrl(label) || /https?:\/\//i.test(label) || isGenericLinkText(label)) return undefined;
  return label;
}

const boundedText = (max: number) =>
  z
    .string()
    .refine((v) => codePointLength(v) <= max, { message: `must be at most ${max} characters` })
    .refine((v) => !hasForbiddenXmlChars(v), { message: 'contains forbidden control characters' });

/** `POST /api/v1/describe-link` JSON body. Unknown keys are rejected. */
export const LinkTextRequestSchema = z
  .object({
    schemaVersion: z.literal('1.0'),
    requestId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    locale: z.string().max(35),
    slideTitle: boundedText(LIMITS.slideTitleCodePoints),
    /** The sentence/paragraph containing the link, with the link marked as [[link text]]. */
    contextText: boundedText(LIMITS.contextCodePoints),
    linkText: boundedText(LIMITS.linkTextCodePoints * 4),
    destination: boundedText(LIMITS.linkDestinationCodePoints),
    promptVersion: z.string().max(64),
  })
  .strict();
export type LinkTextRequest = z.infer<typeof LinkTextRequestSchema>;

export const LinkWarningCode = z.enum(['CONTEXT_INSUFFICIENT', 'DESTINATION_UNCLEAR']);

/** Validated replacement text: plain words, not an address, not generic, one line. */
export const LinkSuggestionSchema = z
  .object({
    linkText: z
      .string()
      .refine((v) => v.trim().length > 0 && v === v.trim(), { message: 'must be non-empty and trimmed' })
      .refine((v) => codePointLength(v) <= LIMITS.linkTextCodePoints, { message: 'too long' })
      .refine((v) => !/[\r\n\t]/.test(v) && !hasForbiddenXmlChars(v), { message: 'must be a single plain line' })
      .refine((v) => !looksLikeUrl(v) && !/https?:\/\//i.test(v), { message: 'must not be an address' })
      .refine((v) => !isGenericLinkText(v), { message: 'must be descriptive' }),
    warnings: z.array(LinkWarningCode).max(4),
  })
  .strict();
export type LinkSuggestion = z.infer<typeof LinkSuggestionSchema>;

export const LinkTextSuccessSchema = z
  .object({
    schemaVersion: z.literal('1.0'),
    requestId: z.string().max(64),
    status: z.enum(['suggested', 'needs_manual_review']),
    suggestion: LinkSuggestionSchema,
    model: z.string().max(128),
    promptVersion: z.string().max(64),
  })
  .strict();
export type LinkTextSuccess = z.infer<typeof LinkTextSuccessSchema>;
