import { test, expect } from './scheduleFixtures';
import { state, write } from './rangeTestHelpers';
import { auditBoard } from './coreAuditFixtures';
import { assertFormOutcome, exerciseForm, formActions } from './coreBrowserAudit';
import { assertOthersUnchanged, assertSchedule } from './scheduleInvariants';
import { writeFileSync } from 'node:fs';

for (const kind of ['fresh', 'partial'])
  for (const action of formActions)
    test(
      `개인 공간 ${kind} 배정·삭제·인계 ${action}: 저장과 되돌리기`,
      { tag: '@scenario-C027' },
      async ({ page, request }, info) => {
        await write(request, auditBoard(kind));
        const before = await state(request);
        await page.clock.setFixedTime(new Date('2026-09-15T12:00:00'));
        await page.goto('/workspace/schedule-test');
        await expect(page.locator('.task-row')).toHaveCount(9);
        await exerciseForm(page, action);
        await expect(page.locator('.sync-status')).toHaveText('저장됨');
        const after = await state(request);
        assertFormOutcome(before.data, after.data, action);
        expect(after.revision).toBe(before.revision + 1);
        assertSchedule(after.data, after.schedule);
        assertOthersUnchanged(before.data, after.data, action === 'handoff' ? ['frontend', 'backend'] : ['frontend']);
        writeFileSync(info.outputPath('states.json'), JSON.stringify({ before, after }, null, 2));
        await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
        await expect(page.locator('.sync-status')).toHaveText('저장됨');
        const undone = await state(request);
        expect(undone.data).toEqual(before.data);
        expect(undone.schedule).toEqual(before.schedule);
        await page.reload();
        await expect(page.locator('.task-row')).toHaveCount(9);
        expect((await state(request)).data).toEqual(before.data);
      },
    );
