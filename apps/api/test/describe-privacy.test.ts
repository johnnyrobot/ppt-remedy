/**
 * Issue #13: defence in depth. Even if a client sends raw addresses in the picture
 * request's free-text fields, the gateway strips userinfo, query and fragment before
 * anything reaches the adapter (as the link route does).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeRequest, makeAdapter, makeEnv, makeWorker, metadata, stubSiteverify } from './helpers.ts';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const QUERY = 'https://lms.example/grades?token=SECRET#frag';
const USERINFO = 'https://user:pw@host.example/p?x=1';

describe('describe-image gateway privacy', () => {
  it.each(['slideTitle', 'contextText', 'existingAlt'] as const)('strips query, fragment and userinfo from %s before the adapter', async (field) => {
    const { env } = makeEnv();
    stubSiteverify();
    const { adapter, describe: adapterCall } = makeAdapter();
    const worker = makeWorker({ createAdapter: () => adapter });
    const res = await worker.fetch(await describeRequest({ meta: metadata({ [field]: `See ${QUERY} and ${USERINFO} now` }) }), env);
    expect(res.status).toBe(200);
    expect(adapterCall).toHaveBeenCalledOnce();
    const input = adapterCall.mock.calls[0]![0];
    expect(input.prompt.user).toContain('See https://lms.example/grades and https://host.example/p now');
    expect(JSON.stringify(input.prompt)).not.toMatch(/SECRET|#frag|token=|user:pw|pw@|x=1/);
  });
});
