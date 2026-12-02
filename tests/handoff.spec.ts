import { expect, test } from './scheduleFixtures';
import { fixture, state, write, row } from './rangeTestHelpers';

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.goto('/workspace/schedule-test');
  await row(page).waitFor();
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
});

for (const identifier of ['__proto__', 'constructor']) {
  test(
    `잘못된 ID ${identifier} 백업을 거부하고 현재 화면·데이터 유지`,
    { tag: '@scenario-C060' },
    async ({ page, request }) => {
      const before = await state(request),
        errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', dialog => dialog.accept());
      const invalid = fixture();
      invalid.tasks[0].id = identifier;
      const response = page.waitForResponse(r => r.url().includes('/api/state') && r.request().method() === 'PUT');
      await page.locator('input[type=file]').setInputFiles({
        name: 'invalid.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(invalid)),
      });
      expect((await response).status()).toBe(400);
      await expect(page.getByRole('alert')).toContainText('ID');
      await page.keyboard.press('Escape');
      await expect(row(page)).toBeVisible();
      expect(await state(request)).toEqual(before);
      await page.reload();
      await expect(row(page)).toBeVisible();
      expect(errors).toEqual([]);
    },
  );
}

test(
  '백업 파일을 읽는 중 설정을 닫으면 뒤늦은 확인·복원을 실행하지 않음',
  { tag: '@scenario-C061' },
  async ({ page, request }) => {
    const before = await state(request);
    let confirmations = 0;
    page.on('dialog', async dialog => {
      confirmations++;
      await dialog.accept();
    });
    await page.evaluate(() => {
      File.prototype.text = function () {
        return new Promise<string>(resolve => {
          (window as any).finishBackupRead = resolve;
        });
      };
    });
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'slow.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await expect.poll(() => page.evaluate(() => typeof (window as any).finishBackupRead)).toBe('function');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await page.evaluate(data => (window as any).finishBackupRead(JSON.stringify(data)), {
      ...before.data,
      name: '늦게 읽힌 백업',
    });
    await page.waitForTimeout(300);
    expect(confirmations).toBe(0);
    expect(await state(request)).toEqual(before);
    await expect(row(page)).toBeVisible();
  },
);

test('여러 백업을 연속 선택하면 마지막 파일만 복원', { tag: '@scenario-C062' }, async ({ page, request }) => {
  const before = await state(request);
  let confirmations = 0;
  page.on('dialog', async dialog => {
    confirmations++;
    await dialog.accept();
  });
  await page.evaluate(() => {
    (window as any).backupReaders = [];
    File.prototype.text = function () {
      return new Promise<string>(resolve => (window as any).backupReaders.push(resolve));
    };
  });
  const input = page.locator('input[type=file]');
  await input.setInputFiles({ name: 'older.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await input.setInputFiles({ name: 'latest.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect.poll(() => page.evaluate(() => (window as any).backupReaders.length)).toBe(2);
  await page.evaluate(data => (window as any).backupReaders[0](JSON.stringify(data)), {
    ...before.data,
    name: '이전 파일',
  });
  await page.waitForTimeout(300);
  expect(confirmations).toBe(0);
  expect(await state(request)).toEqual(before);
  await page.evaluate(data => (window as any).backupReaders[1](JSON.stringify(data)), {
    ...before.data,
    name: '마지막 파일',
  });
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect(confirmations).toBe(1);
  const after = await state(request);
  expect(after.revision).toBe(before.revision + 1);
  expect(after.data).toEqual({ ...before.data, name: '마지막 파일' });
});
