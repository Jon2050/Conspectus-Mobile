// Covers dictated transfers from every entry point through the editable, prefilled form.
import { expect, test, type Page, type Request } from '@playwright/test';

import {
  appPath,
  getLocalTransferWriteCallCount,
  installReadyAddTransferTestDb,
  type MockDbRuntimeOptions,
} from './support/app-test-harness';
import {
  installReceiptAnalysisRoutes,
  installReadyReceiptConfiguration,
  READY_RECEIPT_DB,
  RECEIPT_IMAGE,
  SPEECH_MODEL_ID,
} from './support/receipt-test-harness';

test.use({ locale: 'de-DE', viewport: { width: 390, height: 844 } });

const CONTEXT_KEY = JSON.stringify(['mock-home-account', 'drive-123', 'file-root-db']);
const SETTINGS_KEY = 'conspectus.openRouterReceiptSettings';
const SPOKEN = 'Kaffee und Kuchen beim Bäcker für 7,68 Euro vom N26 Konto.';
const OWN_ACCOUNTS = [
  { accountId: 11, name: 'N26', amountCents: 1000, accountTypeId: 3 },
  { accountId: 12, name: 'Bargeld', amountCents: 1000, accountTypeId: 3 },
];
const DATABASE: MockDbRuntimeOptions = {
  ...READY_RECEIPT_DB,
  fromAccountOptionRows: [
    { accountId: 1, name: 'Income', amountCents: 0, accountTypeId: 1 },
    ...OWN_ACCOUNTS,
  ],
  toAccountOptionRows: [
    { accountId: 2, name: 'Spendings', amountCents: 0, accountTypeId: 2 },
    ...OWN_ACCOUNTS,
  ],
};
const ANSWER = {
  kind: 'expense',
  date: '2026-12-23',
  amount: '7,68',
  name: 'Kaffee und Kuchen',
  buyplace: 'Bäcker',
  account: 'N26',
  targetAccount: null,
  categoryNames: ['Einkauf', 'Restaurant, Bar, Bäcker'],
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
};

/** Browser speech input: only the microphone is replaced, encoding and requests stay real. */
const installMicrophone = (page: Page, amplitude = 0.3): Promise<void> =>
  page.addInitScript((level) => {
    const createWav = (): Blob => {
      const samples = 16_000;
      const view = new DataView(new ArrayBuffer(44 + samples * 2));
      const text = (offset: number, value: string) =>
        [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
      text(0, 'RIFF');
      view.setUint32(4, 36 + samples * 2, true);
      text(8, 'WAVEfmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, 16_000, true);
      view.setUint32(28, 32_000, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      text(36, 'data');
      view.setUint32(40, samples * 2, true);
      for (let index = 0; index < samples; index += 1) {
        view.setInt16(44 + index * 2, Math.sin(index / 6) * level * 32_000, true);
      }
      return new Blob([view.buffer], { type: 'audio/wav' });
    };
    const state = { openTracks: 0 };
    Object.assign(window, { __microphone: state });
    class FakeRecorder extends EventTarget {
      state = 'inactive';
      mimeType = 'audio/wav';
      start(): void {
        this.state = 'recording';
      }
      stop(): void {
        this.state = 'inactive';
        this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: createWav() }));
        this.dispatchEvent(new Event('stop'));
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: FakeRecorder });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          state.openTracks += 1;
          return { getTracks: () => [{ stop: () => (state.openTracks -= 1) }] };
        },
      },
    });
  }, amplitude);

const openMicrophoneTracks = (page: Page): Promise<number> =>
  page.evaluate(
    () => (window as unknown as { __microphone: { openTracks: number } }).__microphone.openTracks,
  );

const selectSpeechModel = (page: Page): Promise<void> =>
  page.addInitScript(
    ([key, model]) => {
      const payload = JSON.parse(localStorage.getItem(key!)!);
      payload.settingsByAccountId['mock-home-account'].transcriptionModelId = model;
      localStorage.setItem(key!, JSON.stringify(payload));
    },
    [SETTINGS_KEY, SPEECH_MODEL_ID],
  );

const installProvider = async (
  page: Page,
  answers: readonly { readonly status?: number; readonly body: unknown }[] = [{ body: ANSWER }],
) => {
  const speechRequests: Request[] = [];
  const textRequests: Request[] = [];
  await page.route('https://openrouter.ai/api/v1/audio/transcriptions', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS_HEADERS });
    }
    speechRequests.push(route.request());
    return route.fulfill({
      contentType: 'application/json',
      headers: CORS_HEADERS,
      body: JSON.stringify({ text: SPOKEN }),
    });
  });
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS_HEADERS });
    }
    textRequests.push(route.request());
    const answer = answers[Math.min(textRequests.length, answers.length) - 1]!;
    return route.fulfill({
      status: answer.status ?? 200,
      contentType: 'application/json',
      headers: CORS_HEADERS,
      body: JSON.stringify(
        answer.status === undefined
          ? {
              choices: [
                { finish_reason: 'stop', message: { content: JSON.stringify(answer.body) } },
              ],
            }
          : answer.body,
      ),
    });
  });
  return { speechRequests, textRequests };
};

const prepare = async (page: Page): Promise<void> => {
  test.skip(
    await page.evaluate(() => typeof OfflineAudioContext === 'undefined'),
    'Playwright WebKit on Windows is built without Web Audio.',
  );
  await installReadyAddTransferTestDb(page, DATABASE);
  await installReadyReceiptConfiguration(page);
  await selectSpeechModel(page);
  await installMicrophone(page);
};

test('records at once from the New menu and saves the filled transfer with one tap', async ({
  page,
}) => {
  await prepare(page);
  const { speechRequests, textRequests } = await installProvider(page);
  await page.goto(appPath('#/transfers'));
  await page.getByTestId('new-entry-menu-button').click();
  await page.getByTestId('new-entry-dictate').click();

  await expect(page.getByTestId('dictation-panel')).toHaveAttribute('data-phase', 'recording');
  expect(await openMicrophoneTracks(page)).toBe(1);
  await page.getByTestId('dictation-microphone').click();

  await expect(page.getByTestId('add-transfer-name')).toHaveValue('Kaffee und Kuchen');
  await expect(page.getByTestId('add-transfer-date')).toHaveValue('2026-12-23');
  await expect(page.getByTestId('add-transfer-buyplace')).toHaveValue('Bäcker');
  await expect(page.getByTestId('add-transfer-amount')).toHaveValue('7,68€');
  await expect(page.getByTestId('add-transfer-from-account')).toHaveValue('11');
  await expect(page.getByTestId('add-transfer-to-account')).toHaveValue('2');
  await expect(page.getByTestId('add-transfer-category-1')).toHaveValue('20');
  await expect(page.getByTestId('add-transfer-category-2')).toHaveValue('24');
  await expect(page.getByTestId('dictated-text')).toContainText(SPOKEN);
  await expect(page.getByTestId('dictation-missing')).toHaveCount(0);
  expect(await openMicrophoneTracks(page)).toBe(0);
  expect(await getLocalTransferWriteCallCount(page)).toBe(0);

  const speech = speechRequests[0]!.postDataJSON();
  expect(speech).toMatchObject({ model: SPEECH_MODEL_ID, input_audio: { format: 'wav' } });
  expect(Buffer.from(speech.input_audio.data, 'base64').subarray(0, 4).toString()).toBe('RIFF');
  const text = textRequests[0]!.postDataJSON();
  expect(text.model).toBe('provider/shared:free');
  expect(JSON.parse(text.messages[1].content)).toMatchObject({
    text: SPOKEN,
    accounts: ['N26', 'Bargeld'],
  });

  await expect(page.getByTestId('add-transfer-submit')).toBeInViewport();
  await page.getByTestId('add-transfer-submit').click();
  await expect(page.locator('.toast-container')).toContainText(
    'Transfer gespeichert und hochgeladen.',
  );
  expect(await getLocalTransferWriteCallCount(page)).toBe(1);
});

test('leaves an unspoken account empty and offers the last used one', async ({ page }) => {
  await prepare(page);
  await installProvider(page, [{ body: { ...ANSWER, account: null } }]);
  await page.addInitScript((contextKey) => {
    localStorage.setItem(
      'conspectus.lastUsedAccounts',
      JSON.stringify({
        version: 1,
        entriesByContext: {
          [contextKey]: {
            manualFromAccountId: 12,
            manualToAccountId: 2,
            receiptSourceAccountId: null,
          },
        },
      }),
    );
  }, CONTEXT_KEY);
  await page.goto(appPath('#/add?mode=dictate'));
  await expect(page.getByTestId('dictation-panel')).toHaveAttribute('data-phase', 'recording');
  await page.getByTestId('dictation-microphone').click();

  await expect(page.getByTestId('dictation-missing')).toHaveText('Bitte noch ergänzen: Von Konto');
  await expect(page.getByTestId('add-transfer-from-account').locator('option:checked')).toHaveText(
    'Quellkonto wählen',
  );
  await page.getByTestId('add-transfer-from-last-used').click();
  await expect(page.getByTestId('add-transfer-from-account')).toHaveValue('12');
  await expect(page.getByTestId('dictation-missing')).toHaveCount(0);
});

test('fills from typed text without a speech model and repeats after a failure', async ({
  page,
}) => {
  await installReadyAddTransferTestDb(page, DATABASE);
  await installReadyReceiptConfiguration(page);
  const { textRequests, speechRequests } = await installProvider(page, [
    { status: 503, body: { error: { code: 503 } } },
    { body: ANSWER },
  ]);
  await page.goto(appPath('#/add'));
  await page.getByTestId('add-transfer-name').fill('Eigener Entwurf');
  await page.getByTestId('add-transfer-dictate').click();
  await expect(page.getByTestId('dictation-setup-notice')).toBeVisible();
  await expect(page.getByTestId('dictation-microphone')).toHaveCount(0);

  await page.getByTestId('dictation-manual').click();
  await expect(page.getByTestId('add-transfer-name')).toHaveValue('Eigener Entwurf');

  await page.getByTestId('add-transfer-dictate').click();
  await page.getByTestId('dictation-text').fill('Kaffee und Kuchen 7,68');
  await page.getByTestId('dictation-fill').click();
  await expect(page.getByTestId('dictation-error')).toBeVisible();
  await expect(page.getByTestId('dictation-text')).toHaveValue('Kaffee und Kuchen 7,68');
  await page.getByTestId('dictation-fill').click();

  await expect(page.getByTestId('add-transfer-amount')).toHaveValue('7,68€');
  expect(textRequests).toHaveLength(2);
  expect(speechRequests).toHaveLength(0);
});

test('switches from a dictated transfer to a pasted receipt', async ({ page }) => {
  await installReadyAddTransferTestDb(page, DATABASE);
  await installReadyReceiptConfiguration(page);
  await installProvider(page);
  await page.goto(appPath('#/add?mode=dictate'));
  await page.getByTestId('dictation-text').fill('Kaffee');
  await page.getByTestId('dictation-fill').click();
  await expect(page.getByTestId('dictated-text')).toBeVisible();

  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], 'bon.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }));
  }, RECEIPT_IMAGE.toString('base64'));
  await expect(page.getByTestId('dictated-text')).toHaveCount(0);
  await expect(page.getByTestId('receipt-photo-button')).toHaveCount(0);
});

test('releases the microphone when the sheet closes and allows correcting the text', async ({
  page,
}) => {
  await prepare(page);
  const { speechRequests } = await installProvider(page);
  await page.goto(appPath('#/add?mode=dictate'));
  await expect(page.getByTestId('dictation-panel')).toHaveAttribute('data-phase', 'recording');
  await page.getByTestId('add-transfer-close').click();
  await expect(page).toHaveURL(/#\/transfers$/u);
  await expect.poll(() => openMicrophoneTracks(page)).toBe(0);
  expect(speechRequests).toHaveLength(0);

  await page.goto(appPath('#/add?mode=dictate'));
  await expect(page.getByTestId('dictation-panel')).toHaveAttribute('data-phase', 'recording');
  await page.getByTestId('dictation-microphone').click();
  await page.getByTestId('dictated-text-edit').click();
  await expect(page.getByTestId('dictation-text')).toHaveValue(SPOKEN);
  await expect(page.getByTestId('dictation-panel')).toHaveAttribute('data-phase', 'idle');
});

test('chooses a qualified speech model in Settings', async ({ page }) => {
  await installReadyAddTransferTestDb(page, DATABASE);
  await installReadyReceiptConfiguration(page);

  await installReceiptAnalysisRoutes(page, []);
  await page.goto(appPath('#/settings'));
  await page.getByTestId('openrouter-settings').waitFor({ state: 'attached' });
  await page.evaluate(() =>
    document.querySelectorAll('details').forEach((item) => (item.open = true)),
  );

  const select = page.getByTestId('openrouter-transcription-model');
  await expect(select.locator('option')).toHaveText([
    'Kompatibles Modell wählen',
    'MAI-Transcribe 2.5 ($0.10/h · ~0.6 s)',
    'Voxtral Mini Transcribe 3.1 ($0.21/h · ~0.6 s)',
    'Transcribe 2 Pro (free) (kostenlos · ~1.5 s)',
  ]);
  await select.selectOption(SPEECH_MODEL_ID);
  await page.reload();
  await page.evaluate(() =>
    document.querySelectorAll('details').forEach((item) => (item.open = true)),
  );
  await expect(page.getByTestId('openrouter-transcription-model')).toHaveValue(SPEECH_MODEL_ID);
});
