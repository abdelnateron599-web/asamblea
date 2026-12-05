import { expect, test } from '@playwright/test';

const questionId = '11111111-1111-4111-8111-111111111111';
const optionId = '22222222-2222-4222-8222-222222222222';
const code = 'AB12CD34EF56GH78';

async function openVotingPage(page: import('@playwright/test').Page) {
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await page.route('https://e2e-test.supabase.co/rest/v1/rpc/get_voter_context', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      status: 'ready',
      assembly_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      has_voted: false,
      question: {
        id: questionId,
        enunciado: '¿Aprueba la propuesta de prueba?',
        estado: 'activa',
        opciones: [
          { id: optionId, texto_opcion: 'Sí' },
          { id: '33333333-3333-4333-8333-333333333333', texto_opcion: 'No' },
        ],
      },
    }),
  }));
  await page.goto('/attendee');
  await page.getByLabel('Código de acceso').fill(code);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('¿Aprueba la propuesta de prueba?')).toBeVisible();
  await page.getByRole('button', { name: 'Sí' }).click();
}

test('confirma solo tras respuesta exitosa y oculta la elección después de confirmar', async ({ page }) => {
  await openVotingPage(page);
  await page.route('https://e2e-test.supabase.co/rest/v1/rpc/submit_secret_ballot', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'accepted' }),
  }));

  await page.getByRole('button', { name: 'Confirmar voto' }).click();

  await expect(page.getByRole('heading', { name: '¡Voto confirmado!' })).toBeVisible();
  await expect(page.getByText('Sí', { exact: true })).toHaveCount(0);
});

test('reutiliza el mismo identificador al reintentar tras respuesta perdida', async ({ page }) => {
  await openVotingPage(page);
  const requestIds: string[] = [];
  let submissions = 0;
  await page.route('https://e2e-test.supabase.co/rest/v1/rpc/submit_secret_ballot', async (route) => {
    const body = route.request().postDataJSON() as { p_request_id: string; p_question_id: string; p_option_id: string };
    requestIds.push(body.p_request_id);
    expect(body.p_question_id).toBe(questionId);
    expect(body.p_option_id).toBe(optionId);
    submissions += 1;
    if (submissions === 1) {
      // Simula la respuesta perdida; el siguiente estado se finge como replay confirmado.
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"temporary"}' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"already_confirmed"}' });
  });

  await page.getByRole('button', { name: 'Confirmar voto' }).click();

  await expect(page.getByRole('heading', { name: '¡Voto confirmado!' })).toBeVisible();
  expect(submissions).toBe(2);
  expect(requestIds[0]).toBeTruthy();
  expect(requestIds[1]).toBe(requestIds[0]);
});

test('muestra cierre del servidor sin confirmar el voto', async ({ page }) => {
  await openVotingPage(page);
  await page.route('https://e2e-test.supabase.co/rest/v1/rpc/submit_secret_ballot', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'voting_closed' }),
  }));

  await page.getByRole('button', { name: 'Confirmar voto' }).click();

  await expect(page.getByText('La votación se cerró antes de aceptar el envío.')).toBeVisible();
  await expect(page.getByRole('heading', { name: '¡Voto confirmado!' })).toHaveCount(0);
});
