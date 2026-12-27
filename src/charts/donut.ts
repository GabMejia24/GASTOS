// Geometry of the ring. Turns go clockwise from the top; ratios are only to draw with.

export type Arc = { start: number; end: number };

/** About 7px of the inner edge: what is left of it beside the 2px gap still shows. */
export const LEAST_TURN = 0.016;

const CENTRE = 100;
const OUTER = 96;
const INNER = 72;

/**
 * The arcs of positive values, one after the other. A part too small to see is widened,
 * and the others give up the room in proportion.
 */
export function arcs(values: number[]): Arc[] {
  const widened = new Set<number>();
  let sizes: number[];
  for (;;) {
    const rest = values.reduce((sum, value, i) => (widened.has(i) ? sum : sum + value), 0);
    sizes = values.map((value, i) => (widened.has(i) ? LEAST_TURN : (value / rest) * (1 - widened.size * LEAST_TURN)));
    const short = sizes.findIndex((size, i) => !widened.has(i) && size < LEAST_TURN);
    if (short < 0) break;
    widened.add(short);
  }
  let end = 0;
  return sizes.map((size, i) => {
    const start = end;
    // The last one closes the turn, whatever the rounding left.
    end = i === sizes.length - 1 ? 1 : start + size;
    return { start, end };
  });
}

const round = (value: number) => Math.round(value * 1000) / 1000;

function point(turn: number, radius: number) {
  const angle = turn * 2 * Math.PI;
  return `${round(CENTRE + radius * Math.sin(angle))} ${round(CENTRE - radius * Math.cos(angle))}`;
}

/** A part of the ring, in a box of 200 by 200. */
export function ringPath({ start, end }: Arc): string {
  if (end - start >= 1) {
    // An arc cannot end where it starts: each circle goes as two halves. Filled "evenodd".
    const circle = (r: number) =>
      `M${point(0, r)}A${r} ${r} 0 1 1 ${point(0.5, r)}A${r} ${r} 0 1 1 ${point(0, r)}Z`;
    return circle(OUTER) + circle(INNER);
  }
  const long = end - start > 0.5 ? 1 : 0;
  return (
    `M${point(start, OUTER)}A${OUTER} ${OUTER} 0 ${long} 1 ${point(end, OUTER)}` +
    `L${point(end, INNER)}A${INNER} ${INNER} 0 ${long} 0 ${point(start, INNER)}Z`
  );
}

/** A whole percentage, only to show: they need not add up to 100. */
export function percentText(part: number, whole: number): string {
  const percent = (part / whole) * 100;
  // The margin is for floating point: 0.29 of 29 is 1 %.
  return percent < 1 - 1e-9 ? 'menos de 1\u00a0%' : `${Math.round(percent)}\u00a0%`;
}
