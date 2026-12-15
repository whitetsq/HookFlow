import type { PresetModel, YarnGauge } from './types';

export const YARN_GAUGES: YarnGauge[] = [
  {
    id: 'lace-cotton',
    label: '2.5mm 4股细棉线',
    hookMm: 2.5,
    stitchWidthCm: 0.42,
    rowHeightCm: 0.4,
    yarnPerStitchCm: 2.6,
    gramsPerMeter: 0.38,
    yarnRadiusScale: 0.88,
  },
  {
    id: 'milk-cotton',
    label: '3.5mm 5股牛奶棉',
    hookMm: 3.5,
    stitchWidthCm: 0.56,
    rowHeightCm: 0.52,
    yarnPerStitchCm: 3.6,
    gramsPerMeter: 0.62,
    yarnRadiusScale: 1.0,
  },
  {
    id: 'chunky-chenille',
    label: '5.0mm 粗毛线 / 冰条线',
    hookMm: 5.0,
    stitchWidthCm: 0.82,
    rowHeightCm: 0.76,
    yarnPerStitchCm: 5.2,
    gramsPerMeter: 1.15,
    yarnRadiusScale: 1.24,
  },
];

export const PRESET_MODELS: PresetModel[] = [
  {
    id: 'mushroom',
    name: '红伞斑点小蘑菇',
    englishName: 'Spotted Mushroom',
    category: '玩偶',
    description: '经典正负高斯曲率测试造型：从底部米白菌柄一体收放过渡到圆润伞盖，无需缝合。',
    heightCm: 12,
    defaultColor: '#E9DFCE',
    profile: [
      { y: 0.0, r: 0.0, color: '#E9DFCE' },
      { y: 0.03, r: 0.2, color: '#E9DFCE' },
      { y: 0.14, r: 0.25, color: '#E9DFCE' },
      { y: 0.34, r: 0.2, color: '#E9DFCE' },
      { y: 0.52, r: 0.18, color: '#E9DFCE' },
      { y: 0.57, r: 0.34, color: '#DFD2BD' },
      { y: 0.62, r: 0.48, color: '#C44B3B' },
      { y: 0.72, r: 0.49, color: '#C44B3B' },
      { y: 0.84, r: 0.4, color: '#C44B3B' },
      { y: 0.94, r: 0.24, color: '#C44B3B' },
      { y: 1.0, r: 0.0, color: '#C44B3B' },
    ],
    accents: [
      {
        id: 'spot-1',
        label: '伞盖斑点',
        kind: 'spot',
        position: [0.32, 0.81, 0.28],
        scale: [0.075, 0.075, 0.035],
        color: '#F5EFE6',
        crochetNote: '可选 6X 环形起针小圆片点缀，或直接用白线表面刺绣',
      },
      {
        id: 'spot-2',
        label: '伞盖斑点',
        kind: 'spot',
        position: [-0.36, 0.76, 0.24],
        scale: [0.068, 0.068, 0.032],
        color: '#F5EFE6',
      },
      {
        id: 'spot-3',
        label: '伞盖斑点',
        kind: 'spot',
        position: [0.08, 0.89, -0.31],
        scale: [0.07, 0.07, 0.032],
        color: '#F5EFE6',
      },
      {
        id: 'spot-4',
        label: '伞盖斑点',
        kind: 'spot',
        position: [-0.2, 0.85, -0.32],
        scale: [0.06, 0.06, 0.03],
        color: '#F5EFE6',
      },
      {
        id: 'spot-5',
        label: '伞盖斑点',
        kind: 'spot',
        position: [0.43, 0.72, -0.14],
        scale: [0.062, 0.062, 0.03],
        color: '#F5EFE6',
      },
      {
        id: 'eye-l',
        label: '豆豆眼左',
        kind: 'eye',
        position: [-0.08, 0.34, 0.21],
        scale: [0.032, 0.032, 0.025],
        color: '#1F1F24',
        roughness: 0.18,
      },
      {
        id: 'eye-r',
        label: '豆豆眼右',
        kind: 'eye',
        position: [0.08, 0.34, 0.21],
        scale: [0.032, 0.032, 0.025],
        color: '#1F1F24',
        roughness: 0.18,
      },
    ],
  },
  {
    id: 'chubby_cat',
    name: '胖橘糯米团小猫',
    englishName: 'Chubby Tabby Cat',
    category: '玩偶',
    description: '一体成型的圆滚滚玩偶身体与头部，只需在顶部收口后加钩两只小猫耳即可完工。',
    heightCm: 11.5,
    defaultColor: '#D9934C',
    profile: [
      { y: 0.0, r: 0.0, color: '#D9934C', zRatio: 0.94 },
      { y: 0.05, r: 0.28, color: '#D9934C', zRatio: 0.94 },
      { y: 0.18, r: 0.43, color: '#D9934C', zRatio: 0.94 },
      { y: 0.35, r: 0.45, color: '#F1E7D8', zRatio: 0.94 },
      { y: 0.52, r: 0.4, color: '#F1E7D8', zRatio: 0.95 },
      { y: 0.64, r: 0.38, color: '#D9934C', zRatio: 0.95 },
      { y: 0.78, r: 0.36, color: '#D9934C', zRatio: 0.94 },
      { y: 0.91, r: 0.24, color: '#D9934C', zRatio: 0.94 },
      { y: 1.0, r: 0.0, color: '#D9934C', zRatio: 0.94 },
    ],
    accents: [
      {
        id: 'ear-l',
        label: '左耳（边钩边连）',
        kind: 'ear',
        position: [-0.21, 0.92, 0.02],
        rotation: [0, 0, 0.28],
        scale: [0.11, 0.14, 0.08],
        color: '#C77D39',
        crochetNote: '猫耳 ×2：R1 环起 4X，R2 (X, V)*2 [6]，R3 (2X, V)*2 [8]，直接缝合于头顶',
      },
      {
        id: 'ear-r',
        label: '右耳（边钩边连）',
        kind: 'ear',
        position: [0.21, 0.92, 0.02],
        rotation: [0, 0, -0.28],
        scale: [0.11, 0.14, 0.08],
        color: '#C77D39',
      },
      {
        id: 'eye-l',
        label: '安全豆豆眼左',
        kind: 'eye',
        position: [-0.13, 0.74, 0.34],
        scale: [0.036, 0.036, 0.026],
        color: '#1C1C21',
        roughness: 0.15,
      },
      {
        id: 'eye-r',
        label: '安全豆豆眼右',
        kind: 'eye',
        position: [0.13, 0.74, 0.34],
        scale: [0.036, 0.036, 0.026],
        color: '#1C1C21',
        roughness: 0.15,
      },
      {
        id: 'cheek-l',
        label: '腮红左',
        kind: 'cheek',
        position: [-0.21, 0.68, 0.31],
        scale: [0.055, 0.035, 0.02],
        color: '#E08A7B',
      },
      {
        id: 'cheek-r',
        label: '腮红右',
        kind: 'cheek',
        position: [0.21, 0.68, 0.31],
        scale: [0.055, 0.035, 0.02],
        color: '#E08A7B',
      },
    ],
  },
  {
    id: 'pear',
    name: '青润胖梨挂件',
    englishName: 'Plump Pear Charm',
    category: '挂件',
    description: '新手最易上手的纯一体成型水滴造型，适合练习连续螺旋加减针与错位圆滑收口。',
    heightCm: 10.5,
    defaultColor: '#8CA46B',
    profile: [
      { y: 0.0, r: 0.0, color: '#8CA46B' },
      { y: 0.05, r: 0.25, color: '#8CA46B' },
      { y: 0.18, r: 0.42, color: '#8CA46B' },
      { y: 0.34, r: 0.44, color: '#99B077' },
      { y: 0.52, r: 0.36, color: '#99B077' },
      { y: 0.68, r: 0.27, color: '#A4BA82' },
      { y: 0.84, r: 0.22, color: '#A4BA82' },
      { y: 0.94, r: 0.13, color: '#A4BA82' },
      { y: 1.0, r: 0.0, color: '#A4BA82' },
    ],
    accents: [
      {
        id: 'stem',
        label: '梨蒂',
        kind: 'stem',
        position: [0.0, 1.04, 0.0],
        rotation: [0, 0, -0.18],
        scale: [0.032, 0.12, 0.032],
        color: '#6B4C35',
        crochetNote: '梨蒂：顶口换深棕色线锁针 6ch，倒二回钩 5 引拔针',
      },
      {
        id: 'leaf',
        label: '小叶子',
        kind: 'leaf',
        position: [0.11, 1.01, 0.03],
        rotation: [0.15, 0.2, -0.6],
        scale: [0.11, 0.05, 0.025],
        color: '#4F7749',
        crochetNote: '叶片：起 6ch，回钩 X, T, F, T, X 形成饱满叶形',
      },
    ],
  },
  {
    id: 'tulip_vase',
    name: '条纹手作花瓶',
    englishName: 'Striped Craft Vase',
    category: '家居',
    description: '开口器皿模式（不封顶）：演示如何从底部实心圆片一路起墙收颈，最后微撇瓶口。',
    heightCm: 14,
    defaultColor: '#3B5582',
    openTop: true,
    profile: [
      { y: 0.0, r: 0.0, color: '#3B5582' },
      { y: 0.03, r: 0.26, color: '#3B5582' },
      { y: 0.15, r: 0.36, color: '#3B5582' },
      { y: 0.3, r: 0.41, color: '#3B5582' },
      { y: 0.44, r: 0.4, color: '#ECE8DF' },
      { y: 0.56, r: 0.35, color: '#ECE8DF' },
      { y: 0.72, r: 0.23, color: '#3B5582' },
      { y: 0.86, r: 0.2, color: '#3B5582' },
      { y: 0.94, r: 0.24, color: '#C68B45' },
      { y: 1.0, r: 0.27, color: '#C68B45' },
    ],
    accents: [],
  },
  {
    id: 'gourd',
    name: '福禄双肚小葫芦',
    englishName: 'Double-Bulb Gourd',
    category: '挂件',
    description: '双球束腰形态，重点验证弧长等距切片在剧烈收腰（负曲率）与再次扩张时的针数平滑性。',
    heightCm: 13,
    defaultColor: '#D6A856',
    profile: [
      { y: 0.0, r: 0.0, color: '#D6A856' },
      { y: 0.05, r: 0.26, color: '#D6A856' },
      { y: 0.18, r: 0.41, color: '#D6A856' },
      { y: 0.32, r: 0.4, color: '#D6A856' },
      { y: 0.45, r: 0.25, color: '#C89844' },
      { y: 0.54, r: 0.17, color: '#B43E32' },
      { y: 0.61, r: 0.22, color: '#D6A856' },
      { y: 0.74, r: 0.31, color: '#D6A856' },
      { y: 0.88, r: 0.24, color: '#D6A856' },
      { y: 0.96, r: 0.1, color: '#D6A856' },
      { y: 1.0, r: 0.0, color: '#D6A856' },
    ],
    accents: [
      {
        id: 'stem',
        label: '葫芦柄',
        kind: 'stem',
        position: [0, 1.04, 0],
        rotation: [0, 0, 0.15],
        scale: [0.028, 0.09, 0.028],
        color: '#6A4D36',
        crochetNote: '腰部红绳：钩 28ch 锁针系成蝴蝶结固定于束腰处',
      },
    ],
  },
];

/**
 * Built-in clean procedural OBJ mesh (a faceted ceramic amphora/pot) so users can test
 * the real OBJ mesh slicer with one click without needing a local file.
 */
export function buildSampleObjMesh(): string {
  const rings = 14;
  const segs = 20;
  const lines: string[] = ['# HookFlow Sample Amphora Vessel (.obj)'];
  const radii = [
    0.02, 0.32, 0.56, 0.72, 0.78, 0.74, 0.62, 0.46, 0.35, 0.32, 0.36, 0.44, 0.48, 0.46,
  ];
  for (let i = 0; i < rings; i++) {
    const y = (i / (rings - 1)) * 2.0;
    const r = radii[i];
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      // Subtle oval cross-section (1.0 x 0.85) to verify non-circular perimeter slicing
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 0.85;
      lines.push(`v ${x.toFixed(4)} ${y.toFixed(4)} ${z.toFixed(4)}`);
    }
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const nextJ = (j + 1) % segs;
      const a = i * segs + j + 1;
      const b = i * segs + nextJ + 1;
      const c = (i + 1) * segs + nextJ + 1;
      const d = (i + 1) * segs + j + 1;
      lines.push(`f ${a} ${b} ${c} ${d}`);
    }
  }
  return lines.join('\n');
}
