import { expect, type Locator, type Page } from '@playwright/test';

// Demo dates follow the current week. One displayed column can be a public
// holiday, so a successful move must target an actual working day.
export async function tutorialMoveTarget(page: Page, bar: Locator) {
  const start = await bar.getAttribute('data-date');
  const target = await page.locator('.days button').evaluateAll((days, date) => {
    const first = days.findIndex(day => day.getAttribute('data-date') === date);
    const next = days.findIndex((day, index) => index > first && !day.classList.contains('is-holiday'));
    if (first < 0 || next < 0) return null;
    return {
      date: days[next].getAttribute('data-date')!,
      pixels: (next - first) * days[first].getBoundingClientRect().width,
    };
  }, start);
  expect(target, '안내 막대 다음의 실제 업무일').not.toBeNull();
  return target!;
}

export async function moveTutorialBar(page: Page, bar: Locator, date: string, grabbed?: () => Promise<void>) {
  const start = await bar.getAttribute('data-date');
  const source = page.locator(`.days [data-date="${start}"]`);
  const target = page.locator(`.days [data-date="${date}"]`);
  // Keep the first cell visible beside the frozen task columns, including
  // retries after an earlier gesture changed the horizontal scroll position.
  await page.locator('.timeline').evaluate((element, sourceDate) => {
    const cell = element.querySelector<HTMLElement>(`.days [data-date="${sourceDate}"]`)!;
    const header = element.querySelector<HTMLElement>('.task-header')!;
    element.scrollLeft += cell.getBoundingClientRect().left - header.getBoundingClientRect().right - 8;
  }, start);
  const cell = (await source.boundingBox())!,
    box = (await bar.boundingBox())!;
  const from = { x: cell.x + cell.width / 2, y: box.y + box.height / 2 };
  expect(
    await bar.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), from),
  ).toBe(true);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  if (grabbed) await grabbed();
  const destination = (await target.boundingBox())!;
  await page.mouse.move(destination.x + destination.width / 2, from.y, { steps: 15 });
  // Auto-scroll may have moved the target while dragging. Drop on the current
  // date cell, rather than treating a fixed pixel distance as the saved date.
  const drop = (await target.boundingBox())!;
  await page.mouse.move(drop.x + drop.width / 2, from.y);
  await page.mouse.up();
}

export async function highlighted(page: Page, target: Locator, primary = false) {
  await expect
    .poll(async () => {
      const box = await target.boundingBox();
      if (!box) return false;
      return page.locator(`.tutorial-focus${primary ? '[data-primary=true]' : ''}`).evaluateAll(
        (nodes, b) =>
          nodes.some(n => {
            const x = Number(n.getAttribute('x')),
              y = Number(n.getAttribute('y'));
            const width = Number(n.getAttribute('width')),
              height = Number(n.getAttribute('height'));
            return (
              b.x + b.width / 2 >= x &&
              b.x + b.width / 2 <= x + width &&
              b.y + b.height / 2 >= y &&
              b.y + b.height / 2 <= y + height
            );
          }),
        box,
      );
    })
    .toBe(true);
}

export async function uncovered(page: Page, target: Locator) {
  await expect(page.locator('.tutorial-layer mask, .tutorial-layer > rect')).toHaveCount(0);
  await expect(page.locator('.tutorial-layer')).toHaveCSS('pointer-events', 'none');
  await expect
    .poll(async () => {
      const card = await page.locator('.tutorial-card').boundingBox(),
        box = await target.boundingBox();
      return Boolean(
        card &&
        box &&
        (card.x >= box.x + box.width - 1 ||
          box.x >= card.x + card.width - 1 ||
          card.y >= box.y + box.height - 1 ||
          box.y >= card.y + card.height - 1),
      );
    })
    .toBe(true);
}
