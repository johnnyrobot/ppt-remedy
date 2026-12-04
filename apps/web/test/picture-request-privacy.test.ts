/**
 * Issue #13: a picture (alt-text) request must send addresses in its free-text fields
 * (slide title, nearby text, existing alt text) without userinfo, query or fragment,
 * as the link request already does (#3, #10).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeImage } from '../src/ai/api.ts';

afterEach(() => vi.unstubAllGlobals());

const QUERY = 'https://lms.example/grades?token=SECRET#frag';
const USERINFO = 'https://user:pw@host.example/p?x=1';

async function sentMetadata(fields: { slideTitle: string; contextText: string; existingAlt: string }) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}', { status: 500 }));
  vi.stubGlobal('fetch', fetchMock);
  await describeImage({ image: new Blob([new Uint8Array(8)], { type: 'image/png' }), token: 't', ...fields });
  expect(fetchMock).toHaveBeenCalledOnce();
  const form = fetchMock.mock.calls[0]![1].body as FormData;
  const meta = form.get('metadata') as Blob;
  return JSON.parse(await meta.text()) as Record<string, string>;
}

describe('describe-image request privacy', () => {
  it.each(['slideTitle', 'contextText', 'existingAlt'] as const)('strips query, fragment and userinfo from %s', async (field) => {
    const fields = { slideTitle: 'Grades', contextText: 'Nearby text', existingAlt: '' };
    fields[field] = `See ${QUERY} and ${USERINFO} now`;
    const sent = await sentMetadata(fields);
    expect(sent[field]).toBe('See https://lms.example/grades and https://host.example/p now');
    expect(JSON.stringify(sent)).not.toMatch(/SECRET|#frag|token=|user:pw|pw@|x=1/);
  });
});
