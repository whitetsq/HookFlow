import type { TapestryColor, TapestryPattern, TapestryRowInstruction, TapestryRowRun } from './types';

const COLOR_CODES = ['A', 'B', 'C', 'D', 'E', 'F'];

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function colorDistSq(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  // Perceptually weighted RGB distance
  return dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
}

/**
 * Name a yarn color heuristically in Chinese based on HSL.
 */
function describeYarnColor(r: number, g: number, b: number, fallbackIdx: number): string {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  if (l > 0.88) return '奶白色';
  if (l < 0.2) return '炭黑色';
  if (s < 0.14) return l > 0.55 ? '燕麦灰' : '深灰';

  let h = 0;
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  if (h < 18 || h >= 342) return l > 0.65 ? '珊瑚粉' : '砖红';
  if (h < 45) return l > 0.6 ? '暖橘黄' : '焦糖棕';
  if (h < 70) return '鹅黄色';
  if (h < 160) return l > 0.55 ? '嫩芽绿' : '松针绿';
  if (h < 250) return l > 0.55 ? '雾霾蓝' : '靛青蓝';
  if (h < 310) return '丁香紫';
  return `色号 ${COLOR_CODES[fallbackIdx] ?? fallbackIdx + 1}`;
}

/**
 * Compile a 2D palette-index grid (top-to-bottom) into bottom-up alternating RS/WS tapestry crochet instructions.
 */
export function compileTapestryRows(
  grid: number[][],
  palette: TapestryColor[],
): TapestryRowInstruction[] {
  const height = grid.length;
  const rows: TapestryRowInstruction[] = [];

  for (let rowNum = 1; rowNum <= height; rowNum++) {
    const gridRow = grid[height - rowNum];
    const side: 'RS' | 'WS' = rowNum % 2 === 1 ? 'RS' : 'WS';
    // Real flat tapestry crochet reads odd rows (RS) right-to-left, even rows (WS) left-to-right
    const ordered = side === 'RS' ? [...gridRow].reverse() : [...gridRow];

    const runs: TapestryRowRun[] = [];
    let i = 0;
    while (i < ordered.length) {
      let j = i + 1;
      while (j < ordered.length && ordered[j] === ordered[i]) j++;
      runs.push({ colorIndex: ordered[i], count: j - i });
      i = j;
    }

    const cnText = runs
      .map((run) => `${palette[run.colorIndex]?.code ?? 'A'}${run.count}X`)
      .join(' · ');
    const usText = runs
      .map((run) => `(${palette[run.colorIndex]?.code ?? 'A'}) ${run.count} sc`)
      .join(', ');

    rows.push({
      rowNumber: rowNum,
      side,
      directionLabel: side === 'RS' ? '正面 ← 从右往左' : '反面 → 从左往右',
      runs,
      cnText,
      usText,
    });
  }

  return rows;
}

/**
 * Deterministic K-means color quantization from raw RGBA pixel buffer into a Tapestry Crochet pattern.
 */
export function quantizePixelsToTapestry(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  colorCount: number,
  title: string,
): TapestryPattern {
  const k = Math.max(2, Math.min(6, colorCount));
  const pixels: Array<[number, number, number]> = [];
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    const alpha = rgba[off + 3] / 255;
    // Composite transparent pixels over soft white linen background
    const r = rgba[off] * alpha + 247 * (1 - alpha);
    const g = rgba[off + 1] * alpha + 247 * (1 - alpha);
    const b = rgba[off + 2] * alpha + 245 * (1 - alpha);
    pixels.push([r, g, b]);
  }

  // Deterministic farthest-point seeding (reproducible across runs)
  const centroids: Array<[number, number, number]> = [];
  centroids.push([...pixels[0]]);
  while (centroids.length < k) {
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < pixels.length; i++) {
      let minD = Infinity;
      for (const c of centroids) {
        const d = colorDistSq(pixels[i], c);
        if (d < minD) minD = d;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestIdx = i;
      }
    }
    centroids.push([...pixels[bestIdx]]);
  }

  const assignments = new Int32Array(pixels.length);
  for (let iter = 0; iter < 10; iter++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let i = 0; i < pixels.length; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = colorDistSq(pixels[i], centroids[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assignments[i] = best;
      sums[best][0] += pixels[i][0];
      sums[best][1] += pixels[i][1];
      sums[best][2] += pixels[i][2];
      sums[best][3] += 1;
    }
    for (let c = 0; c < k; c++) {
      if (sums[c][3] > 0) {
        centroids[c] = [
          sums[c][0] / sums[c][3],
          sums[c][1] / sums[c][3],
          sums[c][2] / sums[c][3],
        ];
      }
    }
  }

  // Sort palette by pixel frequency (background color becomes A)
  const counts = new Array(k).fill(0);
  for (let i = 0; i < assignments.length; i++) counts[assignments[i]]++;
  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => counts[b] - counts[a]);
  const remap = new Map<number, number>();
  order.forEach((oldIdx, newIdx) => remap.set(oldIdx, newIdx));

  const palette: TapestryColor[] = order.map((oldIdx, newIdx) => {
    const [r, g, b] = centroids[oldIdx];
    return {
      id: `c-${newIdx}`,
      code: COLOR_CODES[newIdx] ?? String(newIdx + 1),
      name: describeYarnColor(r, g, b, newIdx),
      hex: rgbToHex(r, g, b),
    };
  });

  const grid: number[][] = [];
  for (let y = 0; y < height; y++) {
    const row: number[] = [];
    for (let x = 0; x < width; x++) {
      row.push(remap.get(assignments[y * width + x]) ?? 0);
    }
    grid.push(row);
  }

  const rows = compileTapestryRows(grid, palette);
  return {
    title,
    width,
    height,
    palette,
    grid,
    rows,
    totalStitches: width * height,
  };
}

export interface BuiltInMotif {
  id: string;
  name: string;
  subtitle: string;
  pattern: TapestryPattern;
}

function buildPatternFromAscii(
  title: string,
  palette: TapestryColor[],
  lines: string[],
  charMap: Record<string, number>,
): TapestryPattern {
  const grid = lines.map((line) =>
    Array.from(line).map((ch) => charMap[ch] ?? 0),
  );
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  return {
    title,
    width,
    height,
    palette,
    grid,
    rows: compileTapestryRows(grid, palette),
    totalStitches: width * height,
  };
}

export const BUILTIN_TAPESTRY_MOTIFS: BuiltInMotif[] = [
  {
    id: 'cat-coaster',
    name: '波点小猫杯垫',
    subtitle: '20×20 提花短针 · 3 色线',
    pattern: buildPatternFromAscii(
      '波点小猫杯垫',
      [
        { id: 'bg', code: 'A', name: '燕麦白', hex: '#F2EEE6' },
        { id: 'cat', code: 'B', name: '炭黑', hex: '#282930' },
        { id: 'pink', code: 'C', name: '樱花粉', hex: '#DF8B90' },
      ],
      [
        '....................',
        '....................',
        '...BB..........BB...',
        '...BBB........BBB...',
        '...BCBB......BBCB...',
        '...BCBBBBBBBBBBCB...',
        '...BBBBBBBBBBBBBB...',
        '..BBBBBBBBBBBBBBBB..',
        '..BBB..BBBBBB..BBB..',
        '..BBB..BBBBBB..BBB..',
        '..BBBBBBBBBBBBBBBB..',
        '..BBCCBBCCBBCCBBBB..',
        '..BBBBBBBBBBBBBBBB..',
        '...BBBBBBBBBBBBBB...',
        '....BBBBBBBBBBBB....',
        '.....BBBBBBBBBB.....',
        '.......BBBBBB.......',
        '....................',
        '....................',
        '....................',
      ],
      { '.': 0, B: 1, C: 2 },
    ),
  },
  {
    id: 'cherry-pouch',
    name: '复古双樱桃挂毯',
    subtitle: '20×20 提花短针 · 4 色线',
    pattern: buildPatternFromAscii(
      '复古双樱桃挂毯',
      [
        { id: 'bg', code: 'A', name: '奶霜白', hex: '#F6F3EC' },
        { id: 'stem', code: 'B', name: '橄榄绿', hex: '#4D7348' },
        { id: 'red', code: 'C', name: '车厘子红', hex: '#BD3D3A' },
        { id: 'shine', code: 'D', name: '高光粉', hex: '#F0B6B4' },
      ],
      [
        '....................',
        '....................',
        '..........BBB.......',
        '.........BBBBB......',
        '........BB..BBB.....',
        '.......BB....BB.....',
        '......BB......B.....',
        '......B.......B.....',
        '.....BB.......BB....',
        '....CCC.......CCC...',
        '...CDCCC.....CDCCC..',
        '...CCCCC.....CCCCC..',
        '...CCCCC.....CCCCC..',
        '...CCCCC.....CCCCC..',
        '....CCC.......CCC...',
        '....................',
        '....................',
        '....................',
        '....................',
        '....................',
      ],
      { '.': 0, B: 1, C: 2, D: 3 },
    ),
  },
  {
    id: 'nordic-tulip',
    name: '北欧郁金香方片',
    subtitle: '20×20 提花短针 · 4 色线',
    pattern: buildPatternFromAscii(
      '北欧郁金香方片',
      [
        { id: 'bg', code: 'A', name: '亚麻白', hex: '#F3F2EE' },
        { id: 'petal', code: 'B', name: '靛青蓝', hex: '#2E4A8F' },
        { id: 'stem', code: 'C', name: '松叶绿', hex: '#3E6B5C' },
        { id: 'accent', code: 'D', name: '暖琥珀', hex: '#C7823B' },
      ],
      [
        '....................',
        '....................',
        '......B...B...B.....',
        '......BB.BBB.BB.....',
        '......BBBBBBBBB.....',
        '......BBBDBDBBB.....',
        '......BBBBBBBBB.....',
        '.......BBBBBBB......',
        '........BBBBB.......',
        '.........CCC........',
        '..........C.........',
        '......CC..C..CC.....',
        '......CCC.C.CCC.....',
        '.......CCCCCCC......',
        '........CCCCC.......',
        '..........C.........',
        '........CCCCC.......',
        '....................',
        '....................',
        '....................',
      ],
      { '.': 0, B: 1, C: 2, D: 3 },
    ),
  },
];
