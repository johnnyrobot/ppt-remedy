/**
 * Issue #3: a link request must send addresses without their query string or fragment
 * (vision, ADR 0004) — in linkText and contextText too, not only in destination.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeLink } from '../src/ai/api.ts';
import { linkContext } from '../src/util/context-text.ts';
import { stripAddressQueries } from '@ppt-remedy/contracts';

afterEach(() => vi.unstubAllGlobals());

const RAW = 'https://lms.example.edu/grades?session=SECRET123&utm_source=x#frag-SECRET';

describe('describe-link request privacy', () => {
  it('sends no query string or fragment in linkText or contextText', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    // Exactly what App.tsx attemptFor passes for a bare-address link.
    await describeLink({
      slideTitle: 'Grades',
      contextText: linkContext(`Check your grades at ${RAW} today`, RAW),
      linkText: RAW,
      destination: 'https://lms.example.edu/grades',
      token: 't',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1].body)) as Record<string, string>;
    expect(sent.linkText).toBe('https://lms.example.edu/grades');
    expect(sent.contextText).toBe('Check your grades at [[https://lms.example.edu/grades]] today');
    expect(JSON.stringify(sent)).not.toMatch(/SECRET|utm_source|#frag/);
  });
});

describe('stripAddressQueries', () => {
  it.each([
    ['https://example.com/a?token=SECRET#frag', 'https://example.com/a'],
    ['http://example.com?x=1', 'http://example.com'],
    ['See [[https://example.com/a?token=SECRET#frag]] now.', 'See [[https://example.com/a]] now.'],
    ['www.example.org/path#section-2', 'www.example.org/path'],
    ['example.edu/guides?id=7 and example.edu?q=1', 'example.edu/guides and example.edu'],
    ['Two: https://a.example/x?s=1, https://b.example/y#z', 'Two: https://a.example/x https://b.example/y'],
  ])('strips the query and fragment from %s', (input, expected) => {
    expect(stripAddressQueries(input)).toBe(expected);
  });

  it.each([
    'Click here for the syllabus',
    'Is this right? Ask in C# or F# class #3.',
    'Version 3.5 is out. e.g. this',
    'https://example.com/guides',
    'See [[https://example.com/guides]]?',
  ])('leaves %s unchanged', (input) => {
    expect(stripAddressQueries(input)).toBe(input);
  });
});
