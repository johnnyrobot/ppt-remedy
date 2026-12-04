/**
 * Issue #10: stripAddressQueries must follow the sanitizeLinkDestination rule
 * (scheme + host + path only) for every address in free text: no userinfo, and no
 * query/fragment on bare host:port, IP or dotless hosts, or next to a "]]" marker.
 */
import { describe, expect, it } from 'vitest';
import { ADDRESS_MASK, stripAddressQueries } from '../src/links.ts';

const SECRET = /PASSWORD|SECRET|session=|token=|#frag/;

describe('stripAddressQueries (issue #10)', () => {
  it.each([
    // 1. Userinfo is dropped, with or without a query.
    ['https://user:PASSWORD@host.example/path?x=1', 'https://host.example/path'],
    ['See https://user:PASSWORD@host.example/path now', 'See https://host.example/path now'],
    // 2. Bare host:port, IP:port and dotless hosts lose their query, keeping their bare form.
    ['host.example:8443/p?session=SECRET', 'host.example:8443/p'],
    ['127.0.0.1:8080/p?session=SECRET', '127.0.0.1:8080/p'],
    ['localhost/p?session=SECRET', 'localhost/p'],
    ['localhost:3000/p?token=SECRET#frag', 'localhost:3000/p'],
    // 3. "]]" marker: an address right after a marked address with a query, and a "]]" inside a query.
    ['[[https://a.example/x?q=1]]https://b.example/y?session=SECRET', '[[https://a.example/x]]https://b.example/y'],
    ['See [[https://a.example/x?q=]]SECRET]] now', 'See [[https://a.example/x]] now'],
    ['See [[https://a.example/x?q=1]]. Next', 'See [[https://a.example/x]]. Next'],
    ['https://a.example/x?q=]]SECRET', 'https://a.example/x]]'],
    // Fail closed: an address that needs stripping but cannot be parsed is masked.
    ['Go to http://host.example:99999/p?session=SECRET now', `Go to ${ADDRESS_MASK} now`],
  ])('%s → %s', (input, expected) => {
    const out = stripAddressQueries(input);
    expect(out).not.toMatch(SECRET);
    expect(out).toBe(expected);
  });

  it.each([
    'Run it on localhost or 127.0.0.1 today.',
    'Use and/or here.',
    'Open localhost:3000/app and host.example:8443/p',
    'Meet at 10:30, version 3.5: notes',
  ])('leaves %s unchanged', (input) => {
    expect(stripAddressQueries(input)).toBe(input);
  });
});

/**
 * Issue #12: follow-ups to #10. Dotless host:port, userinfo without a scheme or with
 * another scheme, and bare bracketed IPv6 must not reach the model with their secrets.
 */
describe('stripAddressQueries (issue #12)', () => {
  it.each([
    // 1. Dotless host with a port.
    ['intranet:8080/p?session=SECRET', 'intranet:8080/p'],
    // 2. Userinfo without a scheme, and with a scheme other than http(s)/ftp.
    ['user:PASSWORD@host.example/p?x=1', 'host.example/p'],
    ['sftp://user:PASSWORD@host.example/p', 'sftp://host.example/p'],
    // 3. Bare IPv6 with a port.
    ['[2001:db8::1]:8080/p?session=SECRET', '[2001:db8::1]:8080/p'],
    // Review of PR #14: a password before a bare host, with no path or port after it.
    ['Login user:PASSWORD@host.example today', 'Login host.example today'],
    ['user:PASSWORD@intranet/p?x=SECRET', 'intranet/p'],
    ['user:p@ss@host.example/p?x=1', 'host.example/p'],
    ['user:p@PASSWORD@host.example/p?x=1', 'host.example/p'],
    // A "?" ending a question is kept after removing userinfo.
    ['Is it user:PASSWORD@host.example/p?', 'Is it host.example/p?'],
    // CodeRabbit on PR #14: a symbol-only query is still a query, and text after "]]"
    // inside a query is kept only if it is an explicit web address.
    ['https://a.example/x?=%-_~ and host.example/p#%%%', 'https://a.example/x and host.example/p'],
    ['(see https://a.example/x?)', '(see https://a.example/x?)'],
    ['https://a.example/x?q=]]SECRETVALUE:1234', 'https://a.example/x]]'],
    // "mailto:" keeps the mailbox, as before; only the query goes.
    ['Write to mailto:jane@example.edu?subject=SECRET now', 'Write to mailto:jane@example.edu now'],
  ])('%s → %s', (input, expected) => {
    const out = stripAddressQueries(input);
    expect(out).not.toMatch(SECRET);
    expect(out).toBe(expected);
  });

  it.each([
    'Email jane.doe@example.edu for help.',
    'Did you write to jane.doe@example.edu?',
    'Email mailto:jane.doe@example.edu today.',
    'Class starts at 10:30 and ends at 11:45.',
  ])('leaves %s unchanged', (input) => {
    expect(stripAddressQueries(input)).toBe(input);
  });
});
