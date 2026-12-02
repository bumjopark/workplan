export type GuideRect = { left: number; top: number; width: number; height: number };
export function overlaps(a: GuideRect, b: GuideRect, gap = 8): boolean {
  return (
    a.left < b.left + b.width + gap &&
    a.left + a.width + gap > b.left &&
    a.top < b.top + b.height + gap &&
    a.top + a.height + gap > b.top
  );
}
export function placeGuide(
  anchor: GuideRect,
  card: { width: number; height: number },
  viewport: GuideRect,
  obstacles: GuideRect[],
): GuideRect | null {
  const { width, height } = card,
    gap = 16;
  if (width > viewport.width || height > viewport.height) return null;
  const xs = [
    anchor.left + anchor.width + gap,
    anchor.left - width - gap,
    anchor.left,
    anchor.left + anchor.width - width,
  ];
  const ys = [
    anchor.top,
    anchor.top + anchor.height + gap,
    anchor.top - height - gap,
    anchor.top + anchor.height - height,
    // A top toolbar can block the space immediately below its button.
    ...obstacles
      .filter(r => r.top + r.height >= anchor.top && r.top + r.height <= anchor.top + anchor.height + 140)
      .map(r => r.top + r.height + gap),
  ];
  const lefts = [...new Set(xs.map(x => Math.max(viewport.left, Math.min(x, viewport.left + viewport.width - width))))];
  const tops = [...new Set(ys.map(y => Math.max(viewport.top, Math.min(y, viewport.top + viewport.height - height))))];
  const distance = (p: GuideRect) =>
    Math.hypot(
      Math.max(anchor.left - p.left - width, p.left - anchor.left - anchor.width, 0),
      Math.max(anchor.top - p.top - height, p.top - anchor.top - anchor.height, 0),
    );
  const candidates = lefts
    .flatMap(left => tops.map(top => ({ left, top, width, height })))
    .filter(p => distance(p) <= 160 && ![anchor, ...obstacles].some(r => overlaps(p, r)))
    .sort((a, b) => distance(a) - distance(b));
  // If there is no nearby free space, reserve a dock instead of drawing a long
  // diagonal leader through the chart or covering the controls being taught.
  return candidates[0] ?? null;
}
