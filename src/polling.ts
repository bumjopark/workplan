// Spread visible viewers across time and reduce pressure during an outage.
export function pollDelay(failures: number, random = Math.random): number {
  const base = Math.min(30000, 3000 * 2 ** Math.min(failures, 4));
  return Math.round(base * (0.85 + random() * 0.3));
}
