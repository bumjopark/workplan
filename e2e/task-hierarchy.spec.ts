import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { test, expect, type Page } from '../tests/scheduleFixtures';
import type { TestInfo } from '@playwright/test';
import { hierarchyBoard, hierarchyTask } from '../tests/hierarchyFixture';
import { row, state, write } from '../tests/rangeTestHelpers';
import { hierarchyMessages, placeTask } from '../src/taskHierarchy';
import { ensurePlan } from '../src/scheduling';
import { limits } from '../src/boardContract';

test(
  '키보드로 요약 묶음을 위아래로 옮길 때 자기 자손을 건너뛰고 전부 보존한다',
  { tag: '@scenario-C356' },
  async ({ page, request }) => {
    const base = hierarchyBoard();
    const before = await write(
      request,
      placeTask(base, base.tasks[1], { parentId: 'A', categoryId: 'c' }, 'first').board,
    );
    await open(page);
    const handle = row(page, 'A').locator('.reorder-handle');
    await handle.focus();
    await handle.press('Space');
    await handle.press('ArrowDown');
    await expect(row(page, 'S')).toHaveClass(/reorder-after/);
    await expect(page.locator('.hierarchy-warning')).toHaveCount(0);
    await handle.press('Enter');
    await expect(row(page, 'A')).toHaveAttribute('data-wbs-number', '1.2');
    await expect(row(page, 'B')).toHaveAttribute('data-wbs-number', '1.2.2');
    expect((await state(request)).schedule).toEqual(before.schedule);
    await handle.focus();
    await handle.press('Space');
    await handle.press('ArrowUp');
    await handle.press('Enter');
    await expect(row(page, 'A')).toHaveAttribute('data-wbs-number', '1.1');
    expect((await state(request)).schedule).toEqual(before.schedule);
  },
);

test(
  '여러 첫 하위 추가는 첫 업무만 기존 배정을 받고 한 번 저장·되돌리기',
  { tag: '@scenario-C354' },
  async ({ page, request }) => {
    const before = await write(request, hierarchyBoard());
    await open(page);
    await row(page, 'A').getByRole('button', { name: 'A에 하위 업무 추가', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.getByRole('button', { name: '여러 개 붙여넣기' }).click();
    await form.getByLabel('업무 목록 (한 줄에 하나)').fill('첫 배정\n다음 준비');
    await expect(form.getByRole('note')).toHaveText(hierarchyMessages.create('A'));
    await form.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    await expect(form).toHaveCount(0);
    const saved = await state(request);
    expect(saved.revision).toBe(before.revision + 1);
    const children = saved.data.tasks.filter(t => t.parentId === 'A');
    expect(children.map(t => t.title)).toEqual(['첫 배정', '다음 준비']);
    expect(saved.schedule[children[0].id]).toEqual(before.schedule.A);
    expect(saved.schedule[children[1].id]).toBeUndefined();
    expect(children[1].assigneeIds).toEqual([]);
    expect(saved.schedule.B).toEqual(before.schedule.B);
    await page.locator('.toast').getByRole('button', { name: '되돌리기', exact: true }).click();
    await expect(row(page, 'A')).not.toHaveClass(/task-summary/);
    expect((await state(request)).data).toEqual(before.data);
  },
);

for (const width of [1440, 390])
  test(
    `공유 조회에서 WBS 정의·요약·접힘을 읽고 미배정 요약에는 막대가 없다 ${width}`,
    { tag: '@scenario-C355' },
    async ({ request, browser, baseURL }) => {
      const board = hierarchyBoard();
      board.tasks = [
        hierarchyTask('S', {
          title: '공유 요약',
          progress: 99,
          owner: '프로젝트 책임',
          deliverable: '설계 문서',
          acceptance: '검토 완료',
        }),
        hierarchyTask('U', { parentId: 'S', progress: 20 }),
        hierarchyTask('V', { parentId: 'S', progress: 50 }),
      ];
      const before = await write(request, board);
      const share = await (await request.post('/api/workspaces/schedule-test/share', { data: {} })).json();
      const context = await browser.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        viewport: { width, height: 900 },
      });
      try {
        const page = await context.newPage();
        await page.goto(share.url);
        await expect(page.getByText('읽기 전용', { exact: true })).toBeVisible();
        await expect(row(page, 'S')).toHaveClass(/task-summary/);
        await expect(row(page, 'S').locator('.summary-bar')).toHaveCount(0);
        await expect(row(page, 'S').locator('.task-progress')).toHaveText('35%');
        await row(page, 'S').getByRole('button', { name: '공유 요약 하위 업무 접기' }).click();
        await expect(row(page, 'U')).toHaveCount(0);
        await row(page, 'S').getByRole('button', { name: '공유 요약 하위 업무 펼치기' }).click();
        await expect(row(page, 'U')).toBeVisible();
        await row(page, 'S').locator('.task-details-button').click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('프로젝트 책임');
        await expect(dialog).toContainText('설계 문서');
        await expect(dialog).toContainText('검토 완료');
        await expect(dialog).toContainText('35%');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect((await state(request)).data).toEqual(before.data);
      } finally {
        await context.close();
      }
    },
  );

test(
  '유효한 이동의 Esc 취소·키보드 하위 해제·폼 카테고리 변경은 전부 날짜를 유지한다',
  { tag: '@scenario-C351' },
  async ({ page, request }) => {
    const base = hierarchyBoard();
    const before = await write(request, base);
    await open(page);
    await aim(page, 'B', 'A');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await state(request)).toEqual(before);
    const nested = placeTask(base, base.tasks[1], { parentId: 'S', categoryId: 'c' }, 'unused').board;
    await write(request, nested);
    await page.reload();
    const handle = row(page, 'B').locator('.reorder-handle');
    await handle.focus();
    await handle.press('Space');
    await handle.press('ArrowLeft');
    await handle.press('Enter');
    await expect(row(page, 'B')).toHaveAttribute('data-depth', '1');
    expect((await state(request)).schedule).toEqual(before.schedule);
    await row(page, 'B').locator('.task-details-button').click();
    await page.getByLabel('상위 업무', { exact: true }).selectOption('S');
    await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
    await expect(row(page, 'B')).toHaveAttribute('data-depth', '2');
    await row(page, 'S').locator('.task-details-button').click();
    await page.getByRole('combobox', { name: '카테고리', exact: true }).selectOption('other');
    await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
    await expect(row(page, 'S')).toHaveAttribute('data-category-id', 'other');
    await expect(row(page, 'B')).toHaveAttribute('data-category-id', 'other');
    expect((await state(request)).schedule).toEqual(before.schedule);
  },
);

test(
  '계층 XLSX 실물 다운로드·번호 확인·JSON 백업 복원은 전체 데이터를 보존한다',
  { tag: '@scenario-C352' },
  async ({ page, request, context }, info) => {
    const base = hierarchyBoard();
    const before = await write(
      request,
      placeTask(base, base.tasks[1], { parentId: 'A', categoryId: 'c' }, 'first').board,
    );
    await open(page);
    await page.getByRole('button', { name: '내보내기', exact: true }).click();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: /일정 엑셀 다운로드/ }).click();
    const file = info.outputPath('hierarchy.xlsx');
    await (await pending).saveAs(file);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const sheet = book.getWorksheet('일정표')!;
    const rows = Array.from({ length: sheet.rowCount }, (_, i) => sheet.getRow(i + 1));
    expect(rows.filter(r => ['1', '1.1', '1.1.1', '1.1.2'].includes(String(r.getCell(1).value)))).toHaveLength(4);
    const preview = await context.newPage();
    try {
      await preview.setContent(
        '<html lang="ko"><meta charset="utf-8"><title>XLSX 확인</title><style>body{font:16px sans-serif;padding:28px;color:#243c32}table{border-collapse:collapse}th,td{padding:12px;border:1px solid #ccd6d0}th{background:#eaf1e5}</style><h1>다운로드한 XLSX 셀 미리보기</h1><p>파일의 WBS 번호·업무 코드·들여쓰기를 읽어 표시했습니다.</p><table></table></html>',
      );
      const values = rows
        .filter(r => /^\d+(\.\d+)*$/.test(String(r.getCell(1).value)))
        .map(r =>
          Array.from({ length: 8 }, (_, i) => i).flatMap(i => {
            const cell = r.getCell(i + 1);
            if (cell.isMerged && cell.master.address !== cell.address) return [];
            let span = 1;
            while (i + span < 8 && r.getCell(i + span + 1).master.address === cell.address) span++;
            return [
              {
                value:
                  cell.value instanceof Date
                    ? cell.value.toISOString().slice(0, 10)
                    : typeof cell.value === 'number' && cell.numFmt === '0%'
                      ? `${Math.round(cell.value * 100)}%`
                      : String(cell.value ?? ''),
                indent: cell.alignment?.indent ?? 0,
                span,
              },
            ];
          }),
        );
      await preview.evaluate(values => {
        const table = document.querySelector('table')!;
        const header = table.insertRow();
        for (const title of ['WBS 번호', '코드', '업무', '담당자', '투입일', '시작일', '종료일', '진행률']) {
          const th = document.createElement('th');
          th.textContent = title;
          header.append(th);
        }
        for (const cells of values) {
          const row = table.insertRow();
          for (const cell of cells) {
            const td = row.insertCell();
            td.textContent = cell.value;
            td.colSpan = cell.span;
            td.style.paddingLeft = `${12 + cell.indent * 18}px`;
          }
        }
      }, values);
      await capture(preview, info, 'excel-numbers');
    } finally {
      await preview.close();
    }
    await page.getByRole('button', { name: '내보내기', exact: true }).click();
    const backup = page.waitForEvent('download');
    await page.getByRole('button', { name: /전체 데이터 백업/ }).click();
    const backupFile = info.outputPath('hierarchy-backup.json');
    await (await backup).saveAs(backupFile);
    expect(JSON.parse(await readFile(backupFile, 'utf8'))).toEqual(before.data);
    await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
    await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('input[type=file]').setInputFiles(backupFile);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await state(request)).data).toEqual(before.data);
    expect((await state(request)).schedule).toEqual(before.schedule);
  },
);

async function capture(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
}
async function open(page: Page, readyTimeout = 5000) {
  await page.clock.setFixedTime(new Date('2026-10-08T12:00:00+09:00'));
  await page.goto('/workspace/schedule-test');
  await expect(row(page, 'A')).toBeVisible({ timeout: readyTimeout });
}
async function aim(page: Page, source: string, target: string, horizontal = 45) {
  const handle = row(page, source).locator('.reorder-handle');
  await handle.scrollIntoViewIfNeeded();
  const a = (await handle.boundingBox())!,
    b = (await row(page, target).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + horizontal, b.y + b.height / 2, { steps: 10 });
}

for (const method of ['pointer', 'keyboard', 'form'])
  test(
    `배정된 상위로 이동: ${method} 말풍선·자동 첫 하위·저장 알림·한 번 되돌리기`,
    { tag: '@scenario-C343' },
    async ({ page, request }, info) => {
      const before = await write(request, hierarchyBoard());
      await open(page);
      const text = method === 'form' ? hierarchyMessages.moveOnSave('A', 'B') : hierarchyMessages.move('A', 'B');
      if (method === 'pointer') await aim(page, 'B', 'A');
      else if (method === 'keyboard') {
        const handle = row(page, 'B').locator('.reorder-handle');
        await handle.focus();
        await handle.press('Space');
        await handle.press('ArrowRight');
      } else {
        await row(page, 'B').locator('.task-details-button').click();
        await page.getByLabel('상위 업무', { exact: true }).selectOption('A');
        await capture(page, info, 'parent-selection');
      }
      await expect(page.getByRole('note')).toHaveText(text);
      await expect(page.locator('.reorder-instruction[role="status"]')).toContainText(text);
      await capture(page, info, method === 'form' ? 'form-bubble' : `${method}-bubble`);
      if (method === 'pointer') await page.mouse.up();
      else if (method === 'keyboard') await row(page, 'B').locator('.reorder-handle').press('Enter');
      else await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(row(page, 'A')).toHaveClass(/task-summary/);
      const saved = await state(request),
        child = saved.data.tasks.find(t => t.parentId === 'A' && t.id !== 'B')!;
      expect(saved.revision).toBe(before.revision + 1);
      expect(child).toMatchObject({
        title: 'A',
        progress: 100,
        status: 'done',
        earliestStart: '2026-10-05',
        assigneeIds: ['p'],
      });
      expect(saved.schedule[child.id]).toEqual(before.schedule.A);
      expect(saved.schedule.B).toEqual(before.schedule.B);
      expect(saved.schedule.C).toEqual(before.schedule.C);
      expect(saved.data.tasks.find(t => t.id === 'A')).not.toHaveProperty('progress');
      await expect(page.locator('.toast')).toContainText(hierarchyMessages.saved('A', 'B'));
      await capture(page, info, 'save-notification');
      await page.locator('.toast').getByRole('button', { name: '되돌리기', exact: true }).click();
      await expect(row(page, 'A')).not.toHaveClass(/task-summary/);
      const undone = await state(request);
      expect(undone.data).toEqual(before.data);
      expect(undone.schedule).toEqual(before.schedule);
    },
  );

test(
  '트리 펼침·접힘과 요약 막대·63%·배정 차단·새로고침',
  { tag: '@scenario-C344' },
  async ({ page, request }, info) => {
    const base = hierarchyBoard();
    const board = placeTask(base, base.tasks[1], { parentId: 'A', categoryId: 'c' }, 'first').board;
    board.tasks.find(t => t.id === 'A')!.progress = 4;
    board.tasks.find(t => t.id === 'A')!.earliestStart = '2090-01-01';
    await write(request, board);
    await open(page);
    await expect(row(page, 'A')).toHaveAttribute('data-start', '2026-10-05');
    await expect(row(page, 'A')).toHaveAttribute('data-end', '2026-10-14');
    await expect(row(page, 'A').getByRole('button', { name: 'A 롤업 진행률 63%' })).toBeDisabled();
    await expect(row(page, 'A').locator('.task-assignment-button')).toBeDisabled();
    await expect(row(page, 'A').locator('.summary-bar')).toBeVisible();
    await row(page, 'A')
      .locator('.task-track')
      .click({ position: { x: 100, y: 5 } });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await capture(page, info, 'tree-expanded-summary-progress');
    await row(page, 'A').getByRole('button', { name: 'A 하위 업무 접기', exact: true }).click();
    await expect(row(page, 'B')).toHaveCount(0);
    await expect(row(page, 'first')).toHaveCount(0);
    await capture(page, info, 'tree-collapsed');
    await page.reload();
    await expect(row(page, 'B')).toHaveCount(0);
    await row(page, 'A').getByRole('button', { name: 'A 하위 업무 펼치기', exact: true }).click();
    await expect(row(page, 'B')).toHaveAttribute('data-wbs-number', '1.1.2');
  },
);

test(
  '새 첫 하위 폼의 미리 알림과 시작일·상태·WBS 정의 보존',
  { tag: '@scenario-C345' },
  async ({ page, request }, info) => {
    const before = await write(request, hierarchyBoard());
    await open(page);
    await row(page, 'A').getByRole('button', { name: 'A에 하위 업무 추가', exact: true }).click();
    await expect(page.getByRole('note')).toHaveText(hierarchyMessages.create('A'));
    await page.getByLabel('업무명').fill('첫 하위');
    await page.getByLabel('책임', { exact: true }).fill('김담당');
    await page.getByLabel('산출물', { exact: true }).fill('검수용 파일');
    await page.getByLabel('완료 기준', { exact: true }).fill('검수 승인');
    await capture(page, info, 'new-child-form-bubble');
    await page.getByRole('dialog').getByRole('button', { name: '업무 추가', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request),
      child = saved.data.tasks.find(t => t.title === '첫 하위')!;
    expect(saved.schedule[child.id]).toEqual(before.schedule.A);
    expect(child).toMatchObject({
      owner: '김담당',
      deliverable: '검수용 파일',
      acceptance: '검수 승인',
      earliestStart: '2026-10-05',
      status: 'done',
      progress: 100,
    });
    expect(saved.schedule.B).toEqual(before.schedule.B);
  },
);

for (const reason of ['cycle', 'depth', 'count'] as const)
  test(
    `무효 드롭과 Esc는 저장하지 않고 ${reason} 경고 문구를 보여 준다`,
    { tag: '@scenario-C346' },
    async ({ page, request }, info) => {
      // The maximum board exercises drop, Escape, form and keyboard paths in one case.
      // Keep assertion deadlines, but allow the complete 1,000-row sequence to finish.
      if (reason === 'count') test.setTimeout(60_000);
      let board = hierarchyBoard();
      let source = 'B',
        target = 'A';
      if (reason === 'cycle') {
        board = placeTask(board, board.tasks[1], { parentId: 'S', categoryId: 'c' }, 'unused').board;
        source = 'S';
        target = 'B';
      } else if (reason === 'depth') {
        board = placeTask(
          board,
          board.tasks.find(t => t.id === 'S')!,
          { parentId: 'T', categoryId: 'c' },
          'unused',
        ).board;
        board = placeTask(board, board.tasks[1], { parentId: 'S', categoryId: 'c' }, 'unused').board;
        source = 'A';
        target = 'B';
      } else while (board.tasks.length < limits.tasks) board.tasks.push(hierarchyTask(`empty-${board.tasks.length}`));
      const before = await write(request, board);
      // The maximum-size fixture renders 1,000 rows; wait for the real row, not a fixed sleep.
      await open(page, reason === 'count' ? 15000 : 5000);
      await aim(page, source, target);
      await expect(page.getByRole('note')).toHaveText(hierarchyMessages[reason]);
      await expect(page.getByRole('note')).toHaveClass(/hierarchy-warning/);
      await expect(page.locator('.reorder-instruction')).toContainText(hierarchyMessages[reason]);
      await capture(page, info, `warning-bubble-${reason}`);
      await page.mouse.up();
      expect(await state(request)).toEqual(before);
      await aim(page, source, target);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(page.getByRole('note')).toHaveCount(0);
      expect(await state(request)).toEqual(before);
      await row(page, source).locator('.task-details-button').click();
      const form = page.getByRole('dialog');
      await form.getByLabel('상위 업무', { exact: true }).selectOption(target);
      await expect(form.getByRole('note')).toHaveText(hierarchyMessages[reason]);
      await expect(form.getByRole('status')).toHaveText(hierarchyMessages[reason]);
      await expect(form.getByRole('button', { name: '변경 사항 저장', exact: true })).toBeDisabled();
      await form.getByRole('button', { name: '취소', exact: true }).click();
      expect(await state(request)).toEqual(before);
      if (reason === 'count') {
        const handle = row(page, source).locator('.reorder-handle');
        await handle.focus();
        await handle.press('Space');
        await handle.press('ArrowUp');
        await handle.press('ArrowRight');
        await expect(page.getByRole('note')).toHaveText(hierarchyMessages.count);
        await expect(page.locator('.reorder-instruction')).toContainText(hierarchyMessages.count);
        await handle.press('Enter');
        expect(await state(request)).toEqual(before);
      }
    },
  );

test(
  '요약 업무 삭제 확인·취소·전체 삭제·한 번 되돌리기',
  { tag: '@scenario-C347' },
  async ({ page, request }, info) => {
    const base = hierarchyBoard();
    const before = await write(
      request,
      placeTask(base, base.tasks[1], { parentId: 'A', categoryId: 'c' }, 'first').board,
    );
    await open(page);
    await row(page, 'A').locator('.task-details-button').click();
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '요약 업무 삭제' })).toBeVisible();
    await capture(page, info, 'summary-delete-confirmation');
    await page.getByRole('button', { name: '취소', exact: true }).click();
    expect((await state(request)).data).toEqual(before.data);
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    await page.getByRole('button', { name: '하위 2개 포함 삭제', exact: true }).click();
    await expect(row(page, 'A')).toHaveCount(0);
    const removed = await state(request);
    expect(removed.data.tasks.map(t => t.id)).toEqual(['C', 'S', 'T']);
    expect(Object.keys(removed.schedule)).toEqual(['C']);
    await page.locator('.toast').getByRole('button', { name: '되돌리기', exact: true }).click();
    await expect(row(page, 'A')).toBeVisible();
    expect((await state(request)).data).toEqual(before.data);
  },
);

test(
  '공유 편집자도 계층을 저장하고 두 창의 상위 충돌은 복구 화면에서 차단한다',
  { tag: '@scenario-C348' },
  async ({ page, request, browser, baseURL }, info) => {
    const before = await write(request, ensurePlan(hierarchyBoard()));
    const share = await (await request.post('/api/workspaces/schedule-test/share', { data: {} })).json();
    expect(
      (await request.put('/api/workspaces/schedule-test/editor-password', { data: { password: 'Hierarchy26!' } })).ok(),
    ).toBe(true);
    const context = await browser.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: { Origin: baseURL! },
    });
    try {
      const editor = await context.newPage();
      await editor.goto(share.url);
      await editor.getByLabel('워크스페이스 편집 비밀번호', { exact: true }).fill('Hierarchy26!');
      await editor.getByRole('button', { name: '편집 시작', exact: true }).click();
      await expect(editor.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
      await row(editor, 'B').locator('.task-details-button').click();
      await editor.getByLabel('상위 업무', { exact: true }).selectOption('A');
      await expect(editor.getByRole('note')).toHaveText(hierarchyMessages.moveOnSave('A', 'B'));
      await editor.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      await expect(editor.getByRole('dialog')).toHaveCount(0);
      const transferred = await state(request);
      const first = transferred.data.tasks.find(t => t.parentId === 'A' && t.id !== 'B')!;
      expect(transferred.revision).toBe(before.revision + 1);
      expect(transferred.schedule[first.id]).toEqual(before.schedule.A);
      expect(transferred.schedule.B).toEqual(before.schedule.B);
      expect(transferred.schedule.C).toEqual(before.schedule.C);
      await editor.locator('.toast').getByRole('button', { name: '되돌리기', exact: true }).click();
      await expect(row(editor, 'A')).not.toHaveClass(/task-summary/);
      expect((await state(request)).data).toEqual(before.data);
      await row(editor, 'B').locator('.task-details-button').click();
      await editor.getByLabel('상위 업무', { exact: true }).selectOption('S');
      await editor.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      await expect(editor.getByRole('dialog')).toHaveCount(0);
      expect((await state(request)).data.tasks.find(t => t.id === 'B')!.parentId).toBe('S');
      expect((await state(request)).schedule).toEqual(before.schedule);
      await open(page);
      await row(page, 'B').locator('.task-details-button').click();
      await page.getByLabel('상위 업무', { exact: true }).selectOption('T');
      await row(editor, 'B').locator('.task-details-button').click();
      await editor.getByLabel('상위 업무', { exact: true }).selectOption('');
      await editor.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      await expect(editor.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      const recovery = page.getByRole('dialog', { name: '보관된 초안' });
      await expect(recovery).toBeVisible();
      await recovery.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
      await expect(recovery.locator('.form-error')).toContainText('상위 업무');
      await expect(recovery.getByRole('button', { name: '초안 적용', exact: true })).toHaveCount(0);
      await capture(page, info, 'parent-conflict');
      expect((await state(request)).data.tasks.find(t => t.id === 'B')!.parentId ?? null).toBeNull();
    } finally {
      await context.close();
    }
  },
);
