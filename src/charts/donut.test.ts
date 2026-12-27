import { describe, expect, it } from 'vitest';
import { arcs, LEAST_TURN, percentText, ringPath } from '@/charts/donut';

const sizes = (values: number[]) => arcs(values).map(({ start, end }) => end - start);

describe('the arcs of the ring', () => {
  it('go around once, one after the other', () => {
    const found = arcs([50, 30, 20]);
    expect(found[0]).toEqual({ start: 0, end: 0.5 });
    expect(found[1]!.start).toBe(found[0]!.end);
    expect(found[1]!.end).toBeCloseTo(0.8);
    expect(found[2]!.start).toBe(found[1]!.end);
    expect(found[2]!.end).toBe(1);
  });

  it('give a single part the whole turn', () => {
    expect(arcs([7])).toEqual([{ start: 0, end: 1 }]);
  });

  it('draw nothing without parts', () => {
    expect(arcs([])).toEqual([]);
  });

  it('keep a tiny part visible, taking the room from the others', () => {
    const found = sizes([100000, 1, 50000, 1]);
    expect(found[1]).toBeCloseTo(LEAST_TURN);
    expect(found[3]).toBeCloseTo(LEAST_TURN);
    expect(found[0]! / found[2]!).toBeCloseTo(2);
    expect(found.reduce((a, b) => a + b)).toBeCloseTo(1);
  });

  it('widen too a part that the others leave short', () => {
    // Just above the least, until the tiny ones take their room.
    const found = sizes([1000, LEAST_TURN * 1.01 * 1000, 0.01, 0.01, 0.01, 0.01]);
    for (const size of found) expect(size).toBeGreaterThanOrEqual(LEAST_TURN - 1e-9);
    expect(found.reduce((a, b) => a + b)).toBeCloseTo(1);
  });
});

describe('the path of a part', () => {
  it('starts at the top and turns clockwise', () => {
    expect(ringPath({ start: 0, end: 0.25 })).toBe(
      'M100 4A96 96 0 0 1 196 100L172 100A72 72 0 0 0 100 28Z',
    );
  });

  it('takes the long way round past half a turn', () => {
    expect(ringPath({ start: 0, end: 0.75 })).toContain('A96 96 0 1 1 4 100');
  });

  it('closes a whole ring as two circles', () => {
    const path = ringPath({ start: 0, end: 1 });
    expect(path.match(/M/g)).toHaveLength(2);
    expect(path.match(/A/g)).toHaveLength(4);
    expect(path).not.toContain('L');
  });
});

describe('the percentage of a part', () => {
  it.each([
    [1, 3, '33 %'],
    [2, 3, '67 %'],
    [1, 100, '1 %'],
    [0.29, 29, '1 %'],
    [1, 101, 'menos de 1 %'],
    [1, 1, '100 %'],
  ])('%d of %d is %s', (part, whole, text) => {
    expect(percentText(part, whole).replaceAll('\u00a0', ' ')).toBe(text);
  });
});
