import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

type FixtureQuestion = { questionId: string; optionIds: string[] };
type FixtureManifest = {
  version: 2;
  target: { projectRef: string; local: boolean };
  assemblyId: string;
  questions: Record<string, FixtureQuestion>;
};

function targetIsApproved() {
  const baseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:4300';
  const supabaseUrl = process.env.E2E_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const ref = process.env.ASAMBLEA_ISOLATED_PROJECT_REF || '';
  const approval = process.env.E2E_REAL_APPROVAL || '';
  try {
    const web = new URL(baseUrl);
    const database = new URL(supabaseUrl);
    const localWeb = ['localhost', '127.0.0.1', '[::1]'].includes(web.hostname);
    const localDb = ['localhost', '127.0.0.1', '[::1]'].includes(database.hostname);
    if (localWeb || localDb) {
      return localWeb && localDb && web.protocol === 'http:' && database.protocol === 'http:'
        && ref === 'local' && approval === 'LOCAL_ISOLATED_STACK_ONLY';
    }
    return web.protocol === 'https:'
      && web.host.toLowerCase() === (process.env.ASAMBLEA_AUTHORIZED_WEB_HOST || '').toLowerCase()
      && database.protocol === 'https:'
      && database.hostname === `${ref}.supabase.co`
      && process.env.ASAMBLEA_CONFIRM_ISOLATED_DB === 'YES_ISOLATED_ONLY'
      && approval === 'AUTHORIZED_VERCEL_STAGING_ONLY';
  } catch {
    return false;
  }
}

test('voto real móvil, cookie persistente, limitación documentada y actualización administrativa', async ({ browser, page }, testInfo) => {
  expect(targetIsApproved(), 'El flujo real exige app local + Supabase local aislado o staging HTTPS exacto y una base desechable confirmada.').toBe(true);
  const baseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:4300';
  const fixturePath = process.env.LOAD_TEST_FIXTURES_FILE || '.load-test-artifacts/fixtures.json';
  const manifest = JSON.parse(await readFile(fixturePath, 'utf8')) as FixtureManifest;
  const ref = process.env.ASAMBLEA_ISOLATED_PROJECT_REF || '';
  expect(manifest.version).toBe(2);
  expect(manifest.target.projectRef).toBe(ref);
  expect(manifest.target.local).toBe(ref === 'local');
  const fixture = manifest.questions.playwright;
  expect(fixture?.questionId).toBeTruthy();
  const questionText = 'Synthetic performance question playwright';
  const requestPaths: string[] = [];
  page.on('request', (request) => requestPaths.push(new URL(request.url()).pathname));

  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const adminPage = await adminContext.newPage();
  let secondBrowserContext: Awaited<ReturnType<typeof browser.newContext>> | null = null;
  try {
    await adminPage.goto('/admin/login');
    await adminPage.locator('#email-address').fill(process.env.LOAD_TEST_ADMIN_EMAIL || '');
    await adminPage.locator('#password').fill(process.env.LOAD_TEST_ADMIN_PASSWORD || '');
    await adminPage.getByRole('button', { name: /Entrar al Panel/ }).click();
    await expect(adminPage).toHaveURL(/\/admin\/dashboard/);
    await adminPage.goto(`/display?assembly=${manifest.assemblyId}`);
    await expect(adminPage.getByRole('heading', { name: questionText })).toBeVisible();
    const displayCounter = adminPage.locator('main .font-display-lg').first();
    await expect(displayCounter).toHaveText('0', { timeout: 10_000 });

    await page.goto(`/attendee?assembly=${manifest.assemblyId}`);
    await expect(page.getByRole('heading', { name: questionText })).toBeVisible();
    await expect(page.locator('input')).toHaveCount(0);
    const viewportContent = await page.locator('meta[name="viewport"]').getAttribute('content');
    expect(viewportContent || '').not.toMatch(/maximum-scale\s*=\s*1|user-scalable\s*=\s*no/i);
    const optionButton = page.locator('main button[aria-pressed]').first();
    const optionFontPx = await optionButton.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    const optionHeightPx = await optionButton.evaluate((element) => element.getBoundingClientRect().height);
    expect(optionFontPx).toBeGreaterThanOrEqual(16);
    expect(optionHeightPx).toBeGreaterThanOrEqual(44);
    await optionButton.click();

    const voteStartedAt = Date.now();
    await page.getByRole('button', { name: 'Votar' }).click();
    await expect(page.getByRole('heading', { name: 'Tu voto se ha registrado correctamente.' })).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await displayCounter.textContent())?.trim(), {
      timeout: 5_000,
      intervals: [100, 250, 500],
    }).toBe('1');
    const adminPropagationMs = Date.now() - voteStartedAt;
    expect(adminPropagationMs).toBeLessThan(2_000);

    const cookieName = (await page.context().cookies(baseUrl)).find((cookie) => cookie.name.endsWith('zathcor-voter'));
    expect(cookieName).toBeTruthy();
    expect(cookieName?.httpOnly).toBe(true);
    expect(cookieName?.sameSite).toBe('Lax');
    expect(cookieName?.secure).toBe(new URL(baseUrl).protocol === 'https:');
    expect(await page.evaluate(() => document.cookie)).not.toContain('zathcor-voter');

    await page.reload();
    await expect(page.getByText('Ya participaste en esta votación.')).toBeVisible({ timeout: 10_000 });
    const preservedIdentity = (await page.context().cookies(baseUrl)).find((cookie) => cookie.name.endsWith('zathcor-voter'));
    expect(preservedIdentity?.value).toBe(cookieName?.value);

    // Cookie deletion creates a new anonymous identity. This is an intentional limitation, not person-level verification.
    await page.context().clearCookies();
    await page.reload();
    await expect(page.getByRole('heading', { name: questionText })).toBeVisible();
    await page.locator('main button[aria-pressed]').first().click();
    await page.getByRole('button', { name: 'Votar' }).click();
    await expect(page.getByRole('heading', { name: 'Tu voto se ha registrado correctamente.' })).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await displayCounter.textContent())?.trim(), { timeout: 5_000 }).toBe('2');

    // A separate browser profile has a separate cookie jar and therefore receives a fresh identity.
    secondBrowserContext = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
    const secondVoterPage = await secondBrowserContext.newPage();
    await secondVoterPage.goto(`/attendee?assembly=${manifest.assemblyId}`);
    await expect(secondVoterPage.getByRole('heading', { name: questionText })).toBeVisible();
    await secondVoterPage.locator('main button[aria-pressed]').first().click();
    await secondVoterPage.getByRole('button', { name: 'Votar' }).click();
    await expect(secondVoterPage.getByRole('heading', { name: 'Tu voto se ha registrado correctamente.' })).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await displayCounter.textContent())?.trim(), { timeout: 5_000 }).toBe('3');

    expect(requestPaths).toContain('/api/voter-context');
    expect(requestPaths).toContain('/api/submit-vote');
    const metrics = {
      recordedAt: new Date().toISOString(),
      project: testInfo.project.name,
      browser: 'Chromium mobile emulation (Pixel 7)',
      viewport: testInfo.project.use.viewport,
      optionFontPx,
      optionHeightPx,
      adminPropagationMs,
      cookieHttpOnly: cookieName?.httpOnly,
      cookieSecure: cookieName?.secure,
      cookieSameSite: cookieName?.sameSite,
      cookieHiddenFromJavaScript: true,
      reloadPreservedIdentity: true,
      clearedCookieCreatedNewIdentity: true,
      separateBrowserCreatedNewIdentity: true,
      requestPaths: [...new Set(requestPaths.filter((path) => path.startsWith('/api/')))],
      questionId: fixture.questionId,
    };
    const outputPath = process.env.E2E_METRICS_FILE || `.load-test-artifacts/e2e-${testInfo.project.name}.json`;
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(metrics, null, 2)}\n`);
  } finally {
    await secondBrowserContext?.close();
    await adminContext.close();
  }
});
