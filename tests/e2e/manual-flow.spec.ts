import { stat } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('manually describe a picture and download the verified sample deck', async ({ page, context, baseURL }) => {
  const requests: { url: string; method: string }[] = [];
  context.on('request', (request) => {
    requests.push({ url: request.url(), method: request.method() });
  });
  await context.route('**/*', (route) => {
    const request = route.request();
    return new URL(request.url()).origin === baseURL && request.method() !== 'POST'
      ? route.continue()
      : route.abort();
  });

  async function scan(screen: string) {
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect.soft(violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => node.target),
    })), screen).toEqual([]);
  }

  await page.goto('/');
  const sample = page.getByRole('button', { name: 'Try the sample deck' });
  await expect(sample).toBeVisible();
  await scan('Start');
  await sample.click();

  await expect(page.getByRole('heading', { name: 'Review findings' })).toBeVisible();
  await page.getByRole('button', { name: /Slide 2: How plants make food/ }).click();
  await page.getByRole('button', { name: /picture:/i }).first().click();
  const description = page.getByRole('textbox', { name: 'New description' });
  await expect(description).toBeVisible();
  await scan('Review');
  await description.fill('Plants use sunlight, water and carbon dioxide to make glucose and release oxygen.');
  await page.getByRole('button', { name: 'Approve description' }).click();
  await page.getByRole('button', { name: 'Review changes and export' }).click();
  await page.getByRole('button', { name: 'Export and verify (1 change)' }).click();

  await expect(page.getByRole('heading', { name: 'Your files are ready' })).toBeVisible();
  await scan('Completion');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download presentation (.pptx)' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('sample-deck-remediated.pptx');
  expect((await stat(await download.path())).size).toBeGreaterThan(20_000);

  expect(requests.length).toBeGreaterThan(0);
  for (const { url, method } of requests) {
    expect(new URL(url).origin, url).toBe(baseURL);
    expect(method, url).not.toBe('POST');
  }
});
