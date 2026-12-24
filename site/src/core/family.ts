import type { PageWords } from '../page/render';

/** One entry of the invented family, the same people and sums as on the screen of the phone. */
export type Entry = { who: string; sum: string; what: string };
const SUMS = ['−86 000', '+9 500 000', '−412 000', '−120 000', '−650 000', '−250 000'];
export const entriesOf = (w: Pick<PageWords, 'entries'>): Entry[] => w.entries.map((e, i) => ({ ...e, sum: SUMS[i] }));

/** What each petal has spent of its limit, clockwise from the top right. The star, the goal, comes last. */
export const plan = [
  { spent: 1850000, of: 2500000 },
  { spent: 412000, of: 800000 },
  { spent: 594000, of: 900000 },
  { spent: 1170000, of: 1300000 },
  { spent: 190000, of: 500000 },
  { spent: 1620000, of: 2000000 },
  { spent: 315000, of: 700000 },
  { spent: 480000, of: 800000 },
  { spent: 4480000, of: 7000000 },
];
export const share = plan.map((p) => p.spent / p.of);
