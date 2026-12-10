import { expect, test } from '@playwright/test';

const assemblyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const questionId = '11111111-1111-4111-8111-111111111111';
const optionId = '22222222-2222-4222-8222-222222222222';
const secondOptionId = '33333333-3333-4333-8333-333333333333';

function readyContext(hasVoted = false) {
  return {
    status: 'ready',
    assembly_id: assemblyId,
    has_voted: hasVoted,
    question: {
      id: questionId,
      enunciado: '¿Aprueba la propuesta de prueba?',
      estado: 'activa',
      opciones: [
        { id: optionId, texto_opcion: 'Sí' },
        { id: secondOptionId, texto_opcion: 'No' },
      ],
    },
  };
}

async function openVotingPage(page: import('@playwright/test').Page, onContext?: () => boolean) {
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await page.route('**/api/voter-context?assembly=*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'Set-Cookie': 'zathcor-voter=mock-signature; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax' },
    body: JSON.stringify(readyContext(onContext?.() ?? false)),
  }));
  await page.goto(`/attendee?assembly=${assemblyId}`);
  await expect(page.getByRole('heading', { name: '¿Aprueba la propuesta de prueba?' })).toBeVisible();
  await expect(page.locator('input')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sí' }).click();
}

test('entra desde el enlace, no pide código y confirma una sola pulsación repetida', async ({ page }) => {
  await openVotingPage(page);
  let submissions = 0;
  await page.route('**/api/submit-vote', async (route) => {
    submissions += 1;
    await new Promise((resolve) => setTimeout(resolve, 100));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"accepted"}' });
  });

  await page.getByRole('button', { name: 'Votar' }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });

  await expect(page.getByRole('heading', { name: 'Tu voto se ha registrado correctamente.' })).toBeVisible();
  expect(submissions).toBe(1);
  await expect(page.getByText('Sí', { exact: true })).toHaveCount(0);
});

test('reutiliza la misma clave idempotente tras perder la confirmación y reabrir el navegador', async ({ page }) => {
  let voteWasStored = false;
  await openVotingPage(page, () => voteWasStored);
  const requestIds: string[] = [];
  let submissions = 0;
  await page.route('**/api/submit-vote', async (route) => {
    const body = route.request().postDataJSON() as { p_request_id: string; p_question_id: string; p_option_id: string };
    requestIds.push(body.p_request_id);
    expect(body.p_question_id).toBe(questionId);
    expect(body.p_option_id).toBe(optionId);
    submissions += 1;
    if (submissions === 1) {
      voteWasStored = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"temporary"}' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"already_confirmed"}' });
  });

  await page.getByRole('button', { name: 'Votar' }).click();
  await expect(page.getByText('No pudimos confirmar tu voto. Intenta nuevamente.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Tu voto se ha registrado correctamente.' })).toBeVisible();
  expect(submissions).toBe(2);
  expect(requestIds[0]).toBeTruthy();
  expect(requestIds[1]).toBe(requestIds[0]);
});

test('una respuesta de duplicado existente no se presenta como confirmación de este envío', async ({ page }) => {
  await openVotingPage(page);
  await page.route('**/api/submit-vote', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '{"status":"already_voted"}',
  }));

  await page.getByRole('button', { name: 'Votar' }).click();

  await expect(page.getByText('Ya participaste en esta votación.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tu voto se ha registrado correctamente.' })).toHaveCount(0);
});

test('muestra el cierre del servidor sin confirmar el voto', async ({ page }) => {
  await openVotingPage(page);
  await page.route('**/api/submit-vote', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '{"status":"voting_closed"}',
  }));

  await page.getByRole('button', { name: 'Votar' }).click();

  await expect(page.getByText('Esta votación ha finalizado.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tu voto se ha registrado correctamente.' })).toHaveCount(0);
});
