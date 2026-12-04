/**
 * Issue #10: stripAddressQueries must follow the sanitizeLinkDestination rule
 * (scheme + host + path only) for every address in free text: no userinfo, and no
 * query/fragment on bare host:port, IP or dotless hosts, or next to a "]]" marker.
 */
import { describe, expect, it } from 'vitest';
import { stripAddressQueries } from '../src/links.ts';

const SECRET = /PASSWORD|SECRET|session=|token=|#frag/;

describe('stripAddressQueries (issue #10)', () => {
  it.each([
    // 1. Userinfo is dropped.
    ['https://user:PASSWORD@host.example/path?x=1', 'https://host.example/path'],
    ['See https://user:PASSWORD@host.example/path now', 'See https://host.example/path now'],
    // 2. Bare host:port, IP:port and dotless hosts lose their query.
    ['host.example:8443/p?session=SECRET', 'https://host.example:8443/p'],
    ['127.0.0.1:8080/p?session=SECRET', 'https://127.0.0.1:8080/p'],
    ['localhost/p?session=SECRET', 'https://localhost/p'],
    ['localhost:3000/p?token=SECRET#frag', 'https://localhost:3000/p'],
    // 3. "]]" marker: an address right after a marker, and a "]]" inside a query.
    ['[[https://a.example/x?q=1]]https://b.example/y?session=SECRET', '[[https://a.example/x]]https://b.example/y'],
    ['See [[https://a.example/x?q=]]SECRET]] now', 'See [[https://a.example/x]] now'],
  ])('%s → %s', (input, expected) => {
    const out = stripAddressQueries(input);
    expect(out).not.toMatch(SECRET);
    expect(out).toBe(expected);
  });
});
