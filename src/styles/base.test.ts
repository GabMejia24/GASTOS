import { beforeAll, describe, expect, it, vi } from 'vitest';

let base = '';
let tokens = '';
let home = '';

// Vitest empties CSS imports, so read the files. Typed by hand to keep Node types out of the app.
beforeAll(async () => {
  const fs = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs');
  base = fs.readFileSync('src/styles/base.css', 'utf8').replaceAll('\r', '');
  tokens = fs.readFileSync('src/styles/tokens.css', 'utf8');
  home = fs.readFileSync('src/styles/home.css', 'utf8').replaceAll('\r', '');
});

type Rgba = [number, number, number, number];

function token(name: string): Rgba {
  const hex = tokens.match(new RegExp(`${name}:\\s*#([0-9a-f]{6}(?:[0-9a-f]{2})?);`, 'i'))![1]!;
  const [r, g, b, a = 255] = hex.match(/../g)!.map((pair) => parseInt(pair, 16));
  return [r!, g!, b!, a / 255];
}

/** What a translucent colour looks like on top of an opaque one. */
function over([r, g, b, a]: Rgba, under: Rgba): Rgba {
  const mix = (top: number, bottom: number) => top * a + bottom * (1 - a);
  return [mix(r, under[0]), mix(g, under[1]), mix(b, under[2]), 1];
}

/** Layers are listed from the bottom up. */
const surface = (names: string[]) =>
  names.slice(1).reduce((under, name) => over(token(name), under), token(names[0]!));

function luminance([r, g, b]: Rgba) {
  const [x, y, z] = [r, g, b].map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;
}

function contrast(a: Rgba, b: Rgba) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

const rule = (selector: string, css = base) =>
  css.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.[\]()*+?^$|]/g, '\\$&')} \\{([^}]*)\\}`))![1]!;

describe('text contrast', () => {
  it.each([
    ['--ink', ['--paper']],
    ['--ink', ['--sheet']],
    ['--ink', ['--sheet', '--tint']],
    ['--ink', ['--side']],
    ['--muted', ['--paper']],
    ['--muted', ['--sheet']],
    ['--muted', ['--side']],
    ['--link', ['--paper']],
    ['--link', ['--sheet']],
    ['--sheet', ['--seal']],
    // Tab bar: translucent, so take the darkest thing that can scroll under it.
    ['--muted', ['--ink', '--glass']],
    ['--link', ['--ink', '--glass', '--tint']],
    ['--muted', ['--paper', '--glass']],
    ['--link', ['--side', '--tint']],
  ])('%s on %j is at least 4.5:1', (text, layers) => {
    expect(contrast(token(text), surface(layers))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('base styles', () => {
  it.each(['--sheet', '--paper'])('shows focus in grouped fields with at least 3:1 against %s', (name) => {
    expect(rule('.fields label:focus-within')).toMatch(/outline: 2px solid var\(--seal\)/);
    expect(contrast(token('--seal'), token(name))).toBeGreaterThanOrEqual(3);
    expect(rule('.fields input')).toContain('border: 0');
  });

  it.each(['--sheet', '--paper'])('borders the grouped fields with at least 3:1 against %s', (name) => {
    expect(rule('.fields')).toContain('border: 1px solid var(--field-border)');
    expect(rule('.fields label + label')).toContain('border-top: 1px solid var(--field-border)');
    expect(contrast(token('--field-border'), token(name))).toBeGreaterThanOrEqual(3);
    // The focus ring is thicker and red, so it never reads as the resting border.
    expect(token('--field-border')).not.toEqual(token('--seal'));
  });

  it('makes room for the keyboard on short screens', () => {
    const at = base.indexOf('@media (max-height: 31em)');
    expect(at).toBeGreaterThan(-1);
    const compact = base.slice(at, base.indexOf('\n}\n', at));
    expect(compact).toMatch(/--lead: 12px/);
    expect(compact).toMatch(/\.backdrop,\s*\.logo \{\s*display: none/);
  });

  it('draws no ring around a heading focused by the app', () => {
    expect(rule('h1:focus-visible')).toContain('outline: none');
  });

  it('takes colours only from the tokens', () => {
    expect(base).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it('keeps Inicio to the tokens, without red, and with targets of at least 44px', () => {
    expect(home).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|--seal|--link/i);
    expect(rule('.months button', home)).toMatch(/width: 44px;\s*height: 44px/);
    expect(rule('.budget', home)).toContain('min-height: 72px');
  });

  it('uses the system type with Inter as its stand-in', () => {
    expect(tokens).toMatch(/--font-text:\s*-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter Variable'/);
    expect(base).toContain('inter-latin-wght-normal.woff2');
  });

  it('keeps content clear of the floating tab bar and the notch', () => {
    expect(rule('.screen')).toMatch(/padding:[^;]*safe-area-inset-bottom/);
    expect(rule('.nav')).toMatch(/bottom:[^;]*safe-area-inset-bottom/);
  });

  it.each(['@supports not', '@media (prefers-reduced-transparency: reduce)'])(
    'makes the tab bar solid under %s',
    (query) => {
      const block = base.slice(base.indexOf(query));
      expect(base).toContain(query);
      expect(block.slice(0, block.indexOf('\n}'))).toMatch(/\.nav \{\s*background: var\(--sheet\)/);
    },
  );

  it('stops all movement when reduced motion is requested', () => {
    const reduced = base.slice(base.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/animation: none !important/);
    expect(reduced).toMatch(/transition: none !important/);
  });

  it('keeps the update notice in the page flow, so it covers nothing', () => {
    expect(rule('.update')).not.toMatch(/position/);
  });
});

describe('chart styles', () => {
  it.each(['--chart-1', '--chart-previous', '--ink'])('marks bars with at least 3:1 against the card: %s', (name) => {
    expect(contrast(token(name), token('--sheet'))).toBeGreaterThanOrEqual(3);
  });

  it('keeps the charts to the tokens, with rows of at least 44px', async () => {
    const fs = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs');
    const charts = fs.readFileSync('src/styles/charts.css', 'utf8').replaceAll('\r', '');
    expect(charts).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|--seal|--link/i);
    expect(rule('.chart-row', charts)).toContain('min-height: 44px');
  });
});
