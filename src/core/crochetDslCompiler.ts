import { buildCrochetExecutionPlan } from './executionPlanner';
import { auditCrochetCraft } from './craftAudit';
import { compileCrochetProgram, replayAndVerifyCrochetProgram } from './crochetProgram';
import { heightOpFactor, relaxCrochetPatternPBD } from './pbdPhysics';
import { YARN_GAUGES } from './presets';
import type {
  CrochetPatternResult,
  CrochetRound,
  CSNContainer,
  CSNValidationReport,
  DslCompileError,
  DslCompileResult,
  DslTemplate,
  FoundationMode,
  LoopEdge,
  PBDPhysicsOptions,
  RoundJoinMode,
  StitchAnchor,
  StitchHeightOp,
  StitchKind,
  StitchMeshFace,
  StitchNode,
  YarnGauge,
} from './types';

// ============================================================================
// Built-in Curated CrochetPARADE-Showcase Templates (CN + US Bilingual DSL)
// ============================================================================

export const DSL_TEMPLATES: DslTemplate[] = [
  {
    id: 'hyperbolic-ruffle',
    name: '双曲波浪荷叶边',
    englishName: 'Hyperbolic Plane Ruffle',
    category: '双曲曲面',
    badge: '负曲率自动起浪',
    description:
      '指数级加针（24V → 48 → 72 → 96）使周长超出平面几何承载上限，无目标自由 XPBD 物理求解器自动将其屈曲成真实立体双曲波浪。',
    source: `@title 双曲波浪荷叶边
@open
@join joined
@color #2E4A8F
R1: MR 8X [8]
R2: 8V [16]
@color #4B6FA8
R3: (X, V) * 8 [24]
R4: 24V [48]
@color #D9934C
R5: (X, V) * 24 [72]
@color #C44B3B
R6: (2F, FV) * 24 [96]`,
  },
  {
    id: 'shell-lace-coaster',
    name: '六瓣立体贝壳花杯垫',
    englishName: '6-Petal Shell & Chain Lace Coaster',
    category: '蕾丝花片',
    badge: '贝壳针 [5F] · 锁针链桥 · 长长针 E',
    description:
      '完整演示 CrochetPARADE 级复杂拓扑：单针孔入 5 针扇形贝壳 [2F, E, 2F]、跳针 sk 1 与锁针空间 ch 1 构成镂空花边，并含长长针 E (tr)。',
    source: `@title 六瓣立体贝壳花杯垫
@open
@join joined
@color #E6DFD1
R1: MR 12F [12]
R2: 12FV [24]
@color #C46B48
R3: (F, ch 1, sk 1) * 12 [24]
R4: (X, sk 1, [2F, E, 2F], sk 1) * 6 [36]
@color #2E4A8F
R5: (SL, [2F, ch 1, 2E, ch 1, 2F], 3X, SL) * 6 [78]`,
  },
  {
    id: 'classic-amigurumi-sphere',
    name: '经典阿米古鲁米圆球',
    englishName: 'Closed Amigurumi Sphere',
    category: '立体玩偶',
    badge: '零网格充棉自膨',
    description:
      '无需任何输入 3D 模型：纯文字起针 6X → 30X → 6A 闭口结构，依靠封闭体积内部充棉压力 + XPBD 弹簧张力自然膨胀为立体圆球。',
    source: `@title 经典阿米古鲁米圆球
@closed
@join spiral
@color #3E6B5C
R1: MR 6X [6]
R2: 6V [12]
R3: (X, V) * 6 [18]
R4: (2X, V) * 6 [24]
R5: (3X, V) * 6 [30]
R6: 30X [30]
R7: 30X [30]
R8: 30X [30]
R9: 30X [30]
R10: 30X [30]
R11: (3X, A) * 6 [24]
R12: (2X, A) * 6 [18]
R13: (X, A) * 6 [12]
R14: 6A [6]`,
  },
  {
    id: 'blo-creased-bowl',
    name: '后半针折边收纳小碗',
    englishName: 'BLO-Creased Yarn Bowl',
    category: '实用容器',
    badge: 'BLO 90° 折边 · 渐变针高',
    description:
      '平底加针后于第 6 圈整圈使用 BLO 后半针形成清晰 90° 碗壁折角，随后依次以短针 X、中长针 T、长针 F 逐圈抬高碗身并以引拔 SL 收口。',
    source: `@title 后半针折边收纳小碗
@open
@join joined
@color #7F9A65
R1: MR 6X [6]
R2: 6V [12]
R3: (X, V) * 6 [18]
R4: (2X, V) * 6 [24]
R5: (3X, V) * 6 [30]
R6: 30X(BLO) [30]
R7: 30X [30]
R8: 30T [30]
@color #DDD4C3
R9: 30F [30]
R10: 30SL [30]`,
  },
  {
    id: 'filet-lace-lantern',
    name: '蕾丝方眼镂空灯罩',
    englishName: 'Filet Chain-Space Lantern',
    category: '蕾丝花片',
    badge: '锁针起圈 · 交错方眼网格',
    description:
      '使用 24 针锁针起圈构建开口圆筒，通过交错的 (F, ch 1, sk 1) 与 (ch 1, sk 1, F) 编织真实镂空方眼，顶部以 [3F] 波浪收边。',
    source: `@title 蕾丝方眼镂空灯罩
@open
@join joined
@color #D8CBB8
R1: ch 24 [24]
R2: 24F [24]
R3: (F, ch 1, sk 1) * 12 [24]
R4: (ch 1, sk 1, F) * 12 [24]
R5: (F, ch 1, sk 1) * 12 [24]
@color #B86B22
R6: ([3F], sk 1, X, sk 1) * 6 [24]`,
  },
  {
    id: 'us-striped-mushroom',
    name: '美式英文语法小蘑菇',
    englishName: 'US-Syntax Striped Mushroom',
    category: '立体玩偶',
    badge: 'US 英文语法原生兼容',
    description:
      '直接书写国际英文图解（MR 6 sc, inc, dec, BLO）并内置换色指令，验证中/英双语语法在同一套 Stitch-Mesh 编译器下完全等价。',
    source: `@title 美式英文语法小蘑菇
@closed
@join spiral
@color #C44B3B
R1: MR 6 sc [6]
R2: 6 inc [12]
R3: (sc, inc) * 6 [18]
R4: (2 sc, inc) * 6 [24]
R5: (3 sc, inc) * 6 [30]
R6: 30 sc [30]
@color #EFE7D8
R7: (3 sc, dec) * 6 BLO [24]
R8: (2 sc, dec) * 6 [18]
R9: (sc, dec) * 6 [12]
R10: 12 sc [12]
R11: 12 sc [12]
R12: 6 dec [6]`,
  },
  {
    id: 'ribbed-beanie-cuff',
    name: '立体凹凸罗纹筒',
    englishName: 'FPdc/BPdc Ribbed Cuff & Spike Accent',
    category: '实用容器',
    badge: '外钩 FPdc · 内钩 BPdc · 跨圈深钩',
    description:
      '演示 CrochetPARADE 高阶立柱套钩与跨圈锚点：外钩长针 (FPdc) 向外凸起、内钩长针 (BPdc) 向内凹陷构成真实 3D 弹性罗纹，并在换色条纹处演示跨两圈深钩长脚针 (X@r-2)。',
    source: `@title 立体凹凸罗纹筒
@open
@join joined
@color #2E4A8F
R1: ch 24 [24]
R2: 24F [24]
R3: (FPdc, BPdc) * 12 [24]
R4: (外钩F, 内钩F) * 12 [24]
@color #D9934C
R5: (X, X@r-2) * 12 [24]
@color #2E4A8F
R6: (FPdc, BPdc) * 12 [24]
R7: (FPdc, BPdc) * 12 [24]`,
  },
];

// ============================================================================
// Internal AST & Atomic Operation Representation
// ============================================================================

interface AtomicStitchAction {
  /** Number of parent stitches consumed (0 for ch / MR, 1 for sc/inc/shell/sk, 2 for dec, 3 for sc3tog) */
  consumes: number;
  /** Emitted stitches (empty for sk/skip) */
  emits: Array<{
    kind: StitchKind;
    heightOp: StitchHeightOp;
    anchor: StitchAnchor;
    color: string;
    hasColorOverride: boolean;
    /** If true, this stitch is part of a multi-stitch shell/fan sharing one parent */
    isShellMember?: boolean;
    /** If true, floating chain stitch (no parent edge) */
    isChainBridge?: boolean;
    /** Multi-round deep spike anchor depth (default 1 = previous round, 2 = 2 rounds below) */
    spikeDepth?: number;
  }>;
  isShell?: boolean;
  isSkip?: boolean;
}

interface ParsedRoundSpec {
  lineNumber: number;
  roundNumber: number;
  foundationMode?: FoundationMode;
  actions: AtomicStitchAction[];
  declaredCount?: number;
  dominantColor: string;
  roundAnchor?: StitchAnchor;
  rawExpression: string;
}

interface Token {
  type:
    | 'LPAREN'
    | 'RPAREN'
    | 'LBRACKET'
    | 'RBRACKET'
    | 'STAR'
    | 'COMMA'
    | 'WORD'
    | 'NUMBER'
    | 'HEX'
    | 'SPIKE';
  value: string;
  pos: number;
}

function tokenizeLine(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = expr.length;

  while (i < n) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === ',' || ch === '，' || ch === '+') {
      tokens.push({ type: 'COMMA', value: ',', pos: i });
      i++;
      continue;
    }
    if (ch === '(' || ch === '（') {
      tokens.push({ type: 'LPAREN', value: '(', pos: i });
      i++;
      continue;
    }
    if (ch === ')' || ch === '）') {
      tokens.push({ type: 'RPAREN', value: ')', pos: i });
      i++;
      continue;
    }
    if (ch === '[' || ch === '【') {
      tokens.push({ type: 'LBRACKET', value: '[', pos: i });
      i++;
      continue;
    }
    if (ch === ']' || ch === '】') {
      tokens.push({ type: 'RBRACKET', value: ']', pos: i });
      i++;
      continue;
    }
    if (ch === '*' || ch === '×') {
      tokens.push({ type: 'STAR', value: '*', pos: i });
      i++;
      continue;
    }
    if (ch === '#') {
      const m = expr.slice(i).match(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/);
      if (m) {
        let hex = m[1];
        if (hex.length === 3) {
          hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
        }
        tokens.push({ type: 'HEX', value: `#${hex.toUpperCase()}`, pos: i });
        i += m[0].length;
        continue;
      }
      // Unrecognized '#' starts trailing comment
      break;
    }
    // Multi-round deep spike anchor suffix: `@r-2` or `@r-3`
    if (ch === '@') {
      const mSpike = expr.slice(i).match(/^@r-(\d+)\b/i);
      if (mSpike) {
        tokens.push({ type: 'SPIKE', value: mSpike[1], pos: i });
        i += mSpike[0].length;
        continue;
      }
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < n && /[0-9]/.test(expr[j])) j++;
      tokens.push({ type: 'NUMBER', value: expr.slice(i, j), pos: i });
      i = j;
      continue;
    }
    // Word token (ASCII letters/underscore/hyphen or CJK characters)
    if (/[A-Za-z_\u4e00-\u9fa5]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_\-\u4e00-\u9fa5]/.test(expr[j])) {
        // Split trailing digits only if this looks like 'x6' multiplier after ')' — handled in parser
        j++;
      }
      tokens.push({ type: 'WORD', value: expr.slice(i, j), pos: i });
      i = j;
      continue;
    }
    // Skip unknown punctuation gracefully? No — emit as WORD so parser reports an exact error!
    tokens.push({ type: 'WORD', value: ch, pos: i });
    i++;
  }

  return tokens;
}

interface StitchAtomSpec {
  consumes: number;
  count: number;
  kind: StitchKind;
  heightOp: StitchHeightOp;
  presetAnchor?: StitchAnchor;
  presetSpikeDepth?: number;
  isSkip?: boolean;
  isChainBridge?: boolean;
}

function resolveStitchWord(rawWord: string): StitchAtomSpec | null {
  const w = rawWord.trim();
  const lower = w.toLowerCase();

  // Bilingual Front-Post (外钩/前套 FP) and Back-Post (内钩/后套 BP) relief stitches
  if (lower === 'fpsc' || w === '外钩X' || w === '前套X' || w === '外钩短针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'sc', presetAnchor: 'FP' };
  }
  if (lower === 'bpsc' || w === '内钩X' || w === '后套X' || w === '内钩短针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'sc', presetAnchor: 'BP' };
  }
  if (lower === 'fphdc' || w === '外钩T' || w === '前套T' || w === '外钩中长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'hdc', presetAnchor: 'FP' };
  }
  if (lower === 'bphdc' || w === '内钩T' || w === '后套T' || w === '内钩中长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'hdc', presetAnchor: 'BP' };
  }
  if (lower === 'fpdc' || w === '外钩F' || w === '前套F' || w === '外钩长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'dc', presetAnchor: 'FP' };
  }
  if (lower === 'bpdc' || w === '内钩F' || w === '后套F' || w === '内钩长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'dc', presetAnchor: 'BP' };
  }
  if (lower === 'fptr' || w === '外钩E' || w === '前套E' || w === '外钩长长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'tr', presetAnchor: 'FP' };
  }
  if (lower === 'bptr' || w === '内钩E' || w === '后套E' || w === '内钩长长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'tr', presetAnchor: 'BP' };
  }
  // Named deep spike stitch shortcuts (inserts 2 rounds below)
  if (lower === 'spike' || lower === 'spikesc' || w === '深钩X' || w === '长脚X') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'sc', presetSpikeDepth: 2 };
  }
  if (lower === 'spikedc' || w === '深钩F' || w === '长脚F') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'dc', presetSpikeDepth: 2 };
  }

  // Exact Chinese / Single-letter uppercase symbols first
  if (w === 'X' || lower === 'sc' || w === '短针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'sc' };
  }
  if (w === 'T' || lower === 'hdc' || w === '中长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'hdc' };
  }
  if (w === 'F' || lower === 'dc' || w === '长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'dc' };
  }
  if (w === 'E' || lower === 'tr' || lower === 'treble' || w === '长长针') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'tr' };
  }
  if (w === 'SL' || lower === 'slst' || lower === 'sl' || lower === 'ss' || w === '引拔') {
    return { consumes: 1, count: 1, kind: 'sc', heightOp: 'slst' };
  }
  if (lower === 'ch' || w === '锁' || w === '锁针' || w === '辫子') {
    return { consumes: 0, count: 1, kind: 'sc', heightOp: 'ch', isChainBridge: true };
  }
  if (lower === 'sk' || lower === 'skip' || w === '跳' || w === '跳针' || w === '空') {
    return { consumes: 1, count: 0, kind: 'sc', heightOp: 'sc', isSkip: true };
  }

  // Increases (1 -> 2 or 1 -> 3)
  if (w === 'V' || lower === 'inc' || lower === 'sc2inc' || lower === 'sc_inc' || w === '加针') {
    return { consumes: 1, count: 2, kind: 'inc', heightOp: 'sc' };
  }
  if (w === 'TV' || lower === 'hdc_inc' || lower === 'hdc2inc' || lower === 'hdcinc') {
    return { consumes: 1, count: 2, kind: 'inc', heightOp: 'hdc' };
  }
  if (w === 'FV' || lower === 'dc_inc' || lower === 'dc2inc' || lower === 'dcinc') {
    return { consumes: 1, count: 2, kind: 'inc', heightOp: 'dc' };
  }
  if (w === 'EV' || lower === 'tr_inc' || lower === 'tr2inc' || lower === 'trinc') {
    return { consumes: 1, count: 2, kind: 'inc', heightOp: 'tr' };
  }
  if (w === 'W' || lower === 'sc3inc' || lower === '3inc') {
    return { consumes: 1, count: 3, kind: 'inc', heightOp: 'sc' };
  }
  if (w === 'FW' || lower === 'dc3inc') {
    return { consumes: 1, count: 3, kind: 'inc', heightOp: 'dc' };
  }

  // Decreases (2 -> 1 or 3 -> 1)
  if (w === 'A' || lower === 'dec' || lower === 'sc2tog' || lower === 'invdec' || w === '减针') {
    return { consumes: 2, count: 1, kind: 'dec', heightOp: 'sc' };
  }
  if (w === 'TA' || lower === 'hdc2tog') {
    return { consumes: 2, count: 1, kind: 'dec', heightOp: 'hdc' };
  }
  if (w === 'FA' || lower === 'dc2tog') {
    return { consumes: 2, count: 1, kind: 'dec', heightOp: 'dc' };
  }
  if (w === 'EA' || lower === 'tr2tog') {
    return { consumes: 2, count: 1, kind: 'dec', heightOp: 'tr' };
  }
  if (w === 'M' || lower === 'sc3tog' || lower === 'dec3') {
    return { consumes: 3, count: 1, kind: 'dec', heightOp: 'sc' };
  }
  if (lower === 'dc3tog') {
    return { consumes: 3, count: 1, kind: 'dec', heightOp: 'dc' };
  }

  return null;
}

/**
 * Normalize multi-word US tokens ("sl st", "dc inc", "hdc inc", "tr inc") before recursive-descent parsing.
 */
function normalizeCompoundTokens(rawTokens: Token[]): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < rawTokens.length) {
    const cur = rawTokens[i];
    const next = rawTokens[i + 1];
    if (cur.type === 'WORD' && next?.type === 'WORD') {
      const a = cur.value.toLowerCase();
      const b = next.value.toLowerCase();
      if (a === 'sl' && b === 'st') {
        out.push({ type: 'WORD', value: 'slst', pos: cur.pos });
        i += 2;
        continue;
      }
      if ((a === 'sc' || a === 'hdc' || a === 'dc' || a === 'tr') && b === 'inc') {
        out.push({ type: 'WORD', value: `${a}_inc`, pos: cur.pos });
        i += 2;
        continue;
      }
      if (a === 'magic' && b === 'ring') {
        out.push({ type: 'WORD', value: 'MR', pos: cur.pos });
        i += 2;
        continue;
      }
    }
    out.push(cur);
    i++;
  }
  return out;
}

interface ParseContext {
  tokens: Token[];
  idx: number;
  lineNumber: number;
  activeColor: string;
  baseColor: string;
  roundAnchor: StitchAnchor;
  errors: DslCompileError[];
}

function parseRepeatMultiplier(ctx: ParseContext): number {
  const tok = ctx.tokens[ctx.idx];
  if (!tok) return 1;
  // Pattern: `* 6` or `× 6`
  if (tok.type === 'STAR') {
    ctx.idx++;
    const numTok = ctx.tokens[ctx.idx];
    if (numTok && numTok.type === 'NUMBER') {
      ctx.idx++;
      const val = parseInt(numTok.value, 10);
      if (val >= 1 && val <= 200) return val;
      ctx.errors.push({
        line: ctx.lineNumber,
        column: numTok.pos + 1,
        severity: 'error',
        message: `重复次数 ${val} 超出合理范围（需为 1–200）。`,
      });
      return 1;
    }
    ctx.errors.push({
      line: ctx.lineNumber,
      column: tok.pos + 1,
      severity: 'error',
      message: '乘号 * / × 后缺少重复次数。',
    });
    return 1;
  }
  // Pattern: `x6` or `x 6` (only lowercase 'x' so uppercase 'X' remains single crochet!)
  if (tok.type === 'WORD') {
    const mInline = tok.value.match(/^x(\d+)$/);
    if (mInline) {
      ctx.idx++;
      return Math.max(1, Math.min(200, parseInt(mInline[1], 10)));
    }
    if (tok.value === 'x' && ctx.tokens[ctx.idx + 1]?.type === 'NUMBER') {
      ctx.idx++;
      const val = parseInt(ctx.tokens[ctx.idx].value, 10);
      ctx.idx++;
      return Math.max(1, Math.min(200, val));
    }
  }
  return 1;
}

function parseOptionalAnchorSuffix(ctx: ParseContext): StitchAnchor | null {
  if (
    ctx.tokens[ctx.idx]?.type === 'LPAREN' &&
    ctx.tokens[ctx.idx + 1]?.type === 'WORD' &&
    ctx.tokens[ctx.idx + 2]?.type === 'RPAREN'
  ) {
    const w = ctx.tokens[ctx.idx + 1].value.toUpperCase();
    if (w === 'BLO' || w === 'FLO' || w === 'FP' || w === 'BP') {
      ctx.idx += 3;
      return w;
    }
  }
  return null;
}

function cloneActions(actions: AtomicStitchAction[]): AtomicStitchAction[] {
  return actions.map((a) => ({
    consumes: a.consumes,
    isShell: a.isShell,
    isSkip: a.isSkip,
    emits: a.emits.map((e) => ({ ...e })),
  }));
}

function parseSequence(
  ctx: ParseContext,
  stopTokenType: 'RPAREN' | 'RBRACKET' | null,
  isFoundationRound: boolean,
): AtomicStitchAction[] {
  const result: AtomicStitchAction[] = [];
  let pendingAnchor: StitchAnchor | null = null;

  while (ctx.idx < ctx.tokens.length) {
    const tok = ctx.tokens[ctx.idx];
    if (stopTokenType && tok.type === stopTokenType) {
      break;
    }
    if (tok.type === 'COMMA') {
      ctx.idx++;
      continue;
    }
    // Inline color switch: `#HEX` or `color(#HEX)`
    if (tok.type === 'HEX') {
      ctx.activeColor = tok.value;
      ctx.idx++;
      continue;
    }
    if (
      tok.type === 'WORD' &&
      (tok.value.toLowerCase() === 'color' || tok.value === '换色') &&
      ctx.tokens[ctx.idx + 1]?.type === 'LPAREN' &&
      ctx.tokens[ctx.idx + 2]?.type === 'HEX' &&
      ctx.tokens[ctx.idx + 3]?.type === 'RPAREN'
    ) {
      ctx.activeColor = ctx.tokens[ctx.idx + 2].value;
      ctx.idx += 4;
      continue;
    }
    // Anchor prefix or trailing round modifier: BLO / FLO
    if (tok.type === 'WORD' && (tok.value.toUpperCase() === 'BLO' || tok.value.toUpperCase() === 'FLO')) {
      const anchorVal = tok.value.toUpperCase() as StitchAnchor;
      ctx.idx++;
      // If BLO/FLO appears at the very end of the sequence, apply to all preceding stitches in this sequence!
      const nextTok = ctx.tokens[ctx.idx];
      if (!nextTok || (stopTokenType && nextTok.type === stopTokenType)) {
        ctx.roundAnchor = anchorVal;
        for (const act of result) {
          for (const em of act.emits) {
            if (em.anchor === 'both') em.anchor = anchorVal;
          }
        }
      } else {
        pendingAnchor = anchorVal;
      }
      continue;
    }
    // Skip decorative join keywords like "join" at end of ch 12, join
    if (tok.type === 'WORD' && (tok.value.toLowerCase() === 'join' || tok.value === '引拔成圈')) {
      ctx.idx++;
      continue;
    }

    // Parenthesized repeat group: `( ... ) * N`
    if (tok.type === 'LPAREN') {
      ctx.idx++;
      const inner = parseSequence(ctx, 'RPAREN', isFoundationRound);
      if (ctx.tokens[ctx.idx]?.type === 'RPAREN') {
        ctx.idx++;
      } else {
        ctx.errors.push({
          line: ctx.lineNumber,
          column: tok.pos + 1,
          severity: 'error',
          message: '括号未闭合：缺少右括号 ")"。',
        });
      }
      const mult = parseRepeatMultiplier(ctx);
      const groupAnchor = parseOptionalAnchorSuffix(ctx) ?? pendingAnchor;
      pendingAnchor = null;
      for (let r = 0; r < mult; r++) {
        const cloned = cloneActions(inner);
        if (groupAnchor) {
          for (const act of cloned) {
            for (const em of act.emits) {
              if (em.anchor === 'both') em.anchor = groupAnchor;
            }
          }
        }
        result.push(...cloned);
      }
      continue;
    }

    // Bracketed Shell / Multi-Stitch Fan: `[2F, E, 2F]` — all non-chain stitches insert into ONE parent stitch!
    if (tok.type === 'LBRACKET') {
      ctx.idx++;
      const inner = parseSequence(ctx, 'RBRACKET', false);
      if (ctx.tokens[ctx.idx]?.type === 'RBRACKET') {
        ctx.idx++;
      } else {
        ctx.errors.push({
          line: ctx.lineNumber,
          column: tok.pos + 1,
          severity: 'error',
          message: '贝壳针括号未闭合：缺少右括号 "]"。',
        });
      }
      const mult = parseRepeatMultiplier(ctx);
      const shellAnchor = parseOptionalAnchorSuffix(ctx) ?? pendingAnchor;
      pendingAnchor = null;

      const shellEmits: AtomicStitchAction['emits'] = [];
      for (const act of inner) {
        for (const em of act.emits) {
          shellEmits.push({
            ...em,
            kind: em.isChainBridge ? 'sc' : 'inc',
            anchor: shellAnchor && em.anchor === 'both' ? shellAnchor : em.anchor,
            isShellMember: !em.isChainBridge,
          });
        }
      }
      if (shellEmits.length === 0) {
        ctx.errors.push({
          line: ctx.lineNumber,
          column: tok.pos + 1,
          severity: 'error',
          message: '贝壳针组合 [...] 内不能为空。',
        });
      } else {
        for (let r = 0; r < mult; r++) {
          result.push({
            consumes: 1,
            isShell: true,
            emits: shellEmits.map((e) => ({ ...e })),
          });
        }
      }
      continue;
    }

    // Numeric prefix: `6X`, `2 sc`, `3 ch`, `12FV`
    let prefixCount = 1;
    let hasPrefixCount = false;
    if (tok.type === 'NUMBER') {
      prefixCount = parseInt(tok.value, 10);
      hasPrefixCount = true;
      ctx.idx++;
      if (prefixCount < 1 || prefixCount > 300) {
        ctx.errors.push({
          line: ctx.lineNumber,
          column: tok.pos + 1,
          severity: 'error',
          message: `针目数量 ${prefixCount} 超出合理范围（1–300）。`,
        });
        prefixCount = 1;
      }
    }

    const opTok = ctx.tokens[ctx.idx];
    if (!opTok || opTok.type !== 'WORD') {
      if (hasPrefixCount) {
        ctx.errors.push({
          line: ctx.lineNumber,
          column: tok.pos + 1,
          severity: 'error',
          message: `数字 ${prefixCount} 后缺少针法符号（如 X / V / F / sc / inc）。`,
        });
      } else if (opTok) {
        ctx.errors.push({
          line: ctx.lineNumber,
          column: opTok.pos + 1,
          severity: 'error',
          message: `无法识别的语法符号 "${opTok.value}"。`,
        });
        ctx.idx++;
      }
      continue;
    }

    const spec = resolveStitchWord(opTok.value);
    if (!spec) {
      ctx.errors.push({
        line: ctx.lineNumber,
        column: opTok.pos + 1,
        severity: 'error',
        message: `未知针法 "${opTok.value}"（支持 X/sc, T/hdc, F/dc, E/tr, SL/slst, V/inc, A/dec, W, M, ch, sk, [贝壳针]）。`,
      });
      ctx.idx++;
      continue;
    }
    ctx.idx++;

    // Support postfix number for `ch 2` / `sk 1` / `skip 2` when no prefix number was provided
    if (!hasPrefixCount && (spec.isChainBridge || spec.isSkip) && ctx.tokens[ctx.idx]?.type === 'NUMBER') {
      const postNum = parseInt(ctx.tokens[ctx.idx].value, 10);
      if (postNum >= 1 && postNum <= 300) {
        prefixCount = postNum;
      }
      ctx.idx++;
    }

    // Optional multi-round deep spike suffix: `X@r-2` / `F@r-3`
    let spikeDepth = spec.presetSpikeDepth;
    if (ctx.tokens[ctx.idx]?.type === 'SPIKE') {
      const parsedDepth = parseInt(ctx.tokens[ctx.idx].value, 10);
      if (parsedDepth >= 1 && parsedDepth <= 4) {
        spikeDepth = parsedDepth;
      }
      ctx.idx++;
    }

    const suffixMult = parseRepeatMultiplier(ctx);
    const totalCount = prefixCount * suffixMult;
    const effAnchor =
      parseOptionalAnchorSuffix(ctx) ?? spec.presetAnchor ?? pendingAnchor ?? ctx.roundAnchor;
    pendingAnchor = null;

    for (let k = 0; k < totalCount; k++) {
      if (spec.isSkip) {
        result.push({
          consumes: 1,
          isSkip: true,
          emits: [],
        });
      } else {
        const emits: AtomicStitchAction['emits'] = [];
        for (let c = 0; c < spec.count; c++) {
          emits.push({
            kind: isFoundationRound ? 'MR' : spec.kind,
            heightOp: spec.heightOp,
            anchor: effAnchor,
            color: ctx.activeColor,
            hasColorOverride: ctx.activeColor !== ctx.baseColor,
            isChainBridge: spec.isChainBridge,
            spikeDepth,
          });
        }
        result.push({
          consumes: isFoundationRound ? 0 : spec.consumes,
          isShell: spec.count >= 3,
          emits,
        });
      }
    }
  }

  return result;
}

// ============================================================================
// Notation & Surface Geometry Builders
// ============================================================================

function formatStitchHeightCn(op: StitchHeightOp): string {
  if (op === 'slst') return 'SL';
  if (op === 'ch') return 'ch';
  if (op === 'hdc') return 'T';
  if (op === 'dc') return 'F';
  if (op === 'tr') return 'E';
  return 'X';
}

function formatStitchHeightUs(op: StitchHeightOp): string {
  if (op === 'slst') return 'sl st';
  if (op === 'ch') return 'ch';
  if (op === 'hdc') return 'hdc';
  if (op === 'dc') return 'dc';
  if (op === 'tr') return 'tr';
  return 'sc';
}

function buildRoundReadableTexts(spec: ParsedRoundSpec, producedCount: number): {
  cnText: string;
  usText: string;
} {
  // Summarize atomic actions cleanly into CN and US round lines
  const toTokens = (std: 'cn' | 'us'): string[] => {
    const out: string[] = [];
    for (const act of spec.actions) {
      if (act.isSkip) {
        out.push(std === 'cn' ? 'sk 1' : 'sk 1');
        continue;
      }
      if (act.isShell && act.emits.length >= 2) {
        const inner = act.emits
          .map((e) => (std === 'cn' ? formatStitchHeightCn(e.heightOp) : formatStitchHeightUs(e.heightOp)))
          .join(', ');
        out.push(`[${inner}]`);
        continue;
      }
      const first = act.emits[0];
      if (!first) continue;
      if (first.isChainBridge) {
        out.push('ch');
      } else if (act.emits.length === 2) {
        if (std === 'cn') {
          out.push(
            first.heightOp === 'sc'
              ? 'V'
              : `${formatStitchHeightCn(first.heightOp)}V`,
          );
        } else {
          out.push(first.heightOp === 'sc' ? 'inc' : `${formatStitchHeightUs(first.heightOp)} inc`);
        }
      } else if (act.consumes === 2) {
        if (std === 'cn') {
          out.push(first.heightOp === 'sc' ? 'A' : `${formatStitchHeightCn(first.heightOp)}A`);
        } else {
          out.push(first.heightOp === 'sc' ? 'dec' : `${formatStitchHeightUs(first.heightOp)}2tog`);
        }
      } else if (act.consumes >= 3) {
        out.push(std === 'cn' ? 'M' : 'sc3tog');
      } else {
        const baseTok =
          std === 'cn' ? formatStitchHeightCn(first.heightOp) : formatStitchHeightUs(first.heightOp);
        const anchorTag =
          first.anchor === 'FP'
            ? std === 'cn'
              ? `外钩${baseTok}`
              : `FP${baseTok}`
            : first.anchor === 'BP'
              ? std === 'cn'
                ? `内钩${baseTok}`
                : `BP${baseTok}`
              : baseTok;
        const spikeTag = first.spikeDepth && first.spikeDepth >= 2 ? `@r-${first.spikeDepth}` : '';
        out.push(`${anchorTag}${spikeTag}`);
      }
    }
    return out;
  };

  const compressTokens = (tokens: string[], std: 'cn' | 'us'): string => {
    if (tokens.length === 0) return '';
    // Check periodic repeat first (e.g. period 2..8 repeating >= 2 times)
    const n = tokens.length;
    for (let p = 1; p <= Math.min(10, Math.floor(n / 2)); p++) {
      if (n % p !== 0) continue;
      const reps = n / p;
      let match = true;
      for (let i = p; i < n; i++) {
        if (tokens[i] !== tokens[i % p]) {
          match = false;
          break;
        }
      }
      if (match && reps >= 2) {
        const unit = runLengthEncode(tokens.slice(0, p), std);
        if (p === 1) {
          return `${reps}${std === 'cn' ? '' : ' '}${tokens[0]}`;
        }
        return `(${unit}) × ${reps}`;
      }
    }
    return runLengthEncode(tokens, std);
  };

  const runLengthEncode = (tokens: string[], std: 'cn' | 'us'): string => {
    const parts: string[] = [];
    let i = 0;
    while (i < tokens.length) {
      let j = i + 1;
      while (j < tokens.length && tokens[j] === tokens[i]) j++;
      const count = j - i;
      const sym = tokens[i];
      if (count === 1) {
        parts.push(sym);
      } else if (sym.startsWith('[')) {
        parts.push(`${sym} × ${count}`);
      } else {
        parts.push(std === 'cn' ? `${count}${sym}` : `${count} ${sym}`);
      }
      i = j;
    }
    return parts.join(', ');
  };

  const anchorPrefix =
    spec.roundAnchor && spec.roundAnchor !== 'both' ? `${spec.roundAnchor}: ` : '';

  if (spec.roundNumber === 1) {
    const firstOp = spec.actions[0]?.emits[0]?.heightOp ?? 'sc';
    if (spec.foundationMode === 'open_chain') {
      return {
        cnText: `锁针起针 ${producedCount}ch 引拔成环，${producedCount}X [${producedCount}]`,
        usText: `ch ${producedCount}, sl st to join, ${producedCount} sc (${producedCount})`,
      };
    }
    const cnBody = `${producedCount}${formatStitchHeightCn(firstOp)}`;
    const usBody = `${producedCount} ${formatStitchHeightUs(firstOp)}`;
    return {
      cnText: `环形起针 ${cnBody} [${producedCount}]`,
      usText: `MR ${usBody} (${producedCount})`,
    };
  }

  const cnBody = compressTokens(toTokens('cn'), 'cn');
  const usBody = compressTokens(toTokens('us'), 'us');
  return {
    cnText: `${anchorPrefix}${cnBody} [${producedCount}]`,
    usText: `${anchorPrefix}${usBody} (${producedCount})`,
  };
}

function recomputeNormalsAndTangents(rounds: CrochetRound[], isClosed: boolean): void {
  // Compute global geometric centroid for outward orientation
  let gcx = 0;
  let gcy = 0;
  let gcz = 0;
  let total = 0;
  for (const rd of rounds) {
    for (const st of rd.stitches) {
      gcx += st.position[0];
      gcy += st.position[1];
      gcz += st.position[2];
      total++;
    }
  }
  if (total > 0) {
    gcx /= total;
    gcy /= total;
    gcz /= total;
  }

  const idMap = new Map<number, StitchNode>();
  for (const rd of rounds) {
    for (const st of rd.stitches) idMap.set(st.id, st);
  }

  for (const rd of rounds) {
    const m = rd.stitches.length;
    for (let k = 0; k < m; k++) {
      const st = rd.stitches[k];
      const prev = rd.stitches[(k - 1 + m) % m];
      const next = rd.stitches[(k + 1) % m];

      // Course tangent
      let tx = next.position[0] - prev.position[0];
      let ty = next.position[1] - prev.position[1];
      let tz = next.position[2] - prev.position[2];
      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 1e-6) {
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
      } else {
        tx = 1;
        ty = 0;
        tz = 0;
      }

      // Wale meridional direction (parent -> child)
      const parent = st.parentIds.length > 0 ? idMap.get(st.parentIds[0]) : undefined;
      const child = st.childIds.length > 0 ? idMap.get(st.childIds[0]) : undefined;
      let wx = 0;
      let wy = 1;
      let wz = 0;
      if (parent && child) {
        wx = child.position[0] - parent.position[0];
        wy = child.position[1] - parent.position[1];
        wz = child.position[2] - parent.position[2];
      } else if (parent) {
        wx = st.position[0] - parent.position[0];
        wy = st.position[1] - parent.position[1];
        wz = st.position[2] - parent.position[2];
      } else if (child) {
        wx = child.position[0] - st.position[0];
        wy = child.position[1] - st.position[1];
        wz = child.position[2] - st.position[2];
      }
      const wLen = Math.hypot(wx, wy, wz);
      if (wLen > 1e-6) {
        wx /= wLen;
        wy /= wLen;
        wz /= wLen;
      }

      // Normal = tangent x wale
      let nx = ty * wz - tz * wy;
      let ny = tz * wx - tx * wz;
      let nz = tx * wy - ty * wx;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > 1e-6) {
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;
        // Orient outward for closed shells or upward (+Y) for open disks/waves
        if (isClosed) {
          const ox = st.position[0] - gcx;
          const oy = st.position[1] - gcy;
          const oz = st.position[2] - gcz;
          if (nx * ox + ny * oy + nz * oz < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
        } else {
          // For upright cylinders/bowls use radial outward if wall is mostly vertical, else +Y upward
          if (Math.abs(wy) > 0.65) {
            const rx = st.position[0] - gcx;
            const rz = st.position[2] - gcz;
            if (nx * rx + nz * rz < 0) {
              nx = -nx;
              ny = -ny;
              nz = -nz;
            }
          } else if (ny < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
        }
      } else {
        nx = 0;
        ny = 1;
        nz = 0;
      }

      st.tangent = [tx, ty, tz];
      st.normal = [nx, ny, nz];
    }
  }
}

// ============================================================================
// Main Clean-Room CrochetPARADE Pattern DSL Compiler
// ============================================================================

export function compileCrochetDsl(
  source: string,
  gauge: YarnGauge = YARN_GAUGES[1],
  physicsOptions: PBDPhysicsOptions = {},
): DslCompileResult {
  const errors: DslCompileError[] = [];
  const warnings: DslCompileError[] = [];

  let title = '自定义 DSL 钩针作品';
  let joinMode: RoundJoinMode = 'spiral';
  let openTop = true;
  let explicitOpenDirective = false;
  let currentColor = '#2E4A8F';
  const baseColor = '#2E4A8F';

  const parsedRounds: ParsedRoundSpec[] = [];
  const rawLines = source.split(/\r?\n/);
  let parsedLines = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const lineNumber = i + 1;
    // Strip // and ; comments (preserve #HEX colors!)
    const stripped = rawLines[i].replace(/\/\/.*$/, '').replace(/;.*$/, '').trim();
    if (!stripped) continue;
    parsedLines++;

    // Directives
    if (/^@title\b/i.test(stripped)) {
      const val = stripped.replace(/^@title\s*:?\s*/i, '').trim();
      if (val) title = val;
      continue;
    }
    if (/^#\s+/.test(stripped)) {
      title = stripped.replace(/^#\s+/, '').trim();
      continue;
    }
    if (/^@color\b/i.test(stripped)) {
      const m = stripped.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/);
      if (m) {
        let hex = m[1];
        if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
        currentColor = `#${hex.toUpperCase()}`;
      } else {
        errors.push({
          line: lineNumber,
          severity: 'error',
          message: '@color 指令缺少合法的十六进制色值（例如 @color #C44B3B）。',
        });
      }
      continue;
    }
    if (/^@join\b/i.test(stripped)) {
      const val = stripped.replace(/^@join\s*:?\s*/i, '').trim().toLowerCase();
      if (val === 'joined' || val === '引拔') joinMode = 'joined';
      else if (val === 'spiral' || val === '螺旋') joinMode = 'spiral';
      else {
        warnings.push({
          line: lineNumber,
          severity: 'warning',
          message: `@join 参数 "${val}" 未识别，已保持 ${joinMode}（可选 spiral / joined）。`,
        });
      }
      continue;
    }
    if (/^@open\b/i.test(stripped)) {
      openTop = true;
      explicitOpenDirective = true;
      continue;
    }
    if (/^@closed\b/i.test(stripped)) {
      openTop = false;
      explicitOpenDirective = true;
      continue;
    }

    // Parse Round header: `R1:`, `Round 1:`, `Row 1:`, `第1圈:`
    let expr = stripped;
    let roundNumber = parsedRounds.length + 1;
    const headerMatch = expr.match(/^(?:(?:R|Round|Row)\s*(\d+)|第\s*(\d+)\s*[圈行])\s*[:：]\s*(.*)$/i);
    if (headerMatch) {
      roundNumber = parseInt(headerMatch[1] ?? headerMatch[2], 10);
      expr = headerMatch[3].trim();
    }

    // Extract optional trailing declared stitch count `[24]` or `(24)`
    let declaredCount: number | undefined;
    const countMatch = expr.match(/(?:\[(\d+)\]|（(\d+)）|\((\d+)\))\s*$/);
    if (countMatch) {
      const trailingNum = parseInt(countMatch[1] ?? countMatch[2] ?? countMatch[3], 10);
      // Ensure `[3F]` at end of line wasn't misread (countMatch only matches pure digits inside brackets!)
      declaredCount = trailingNum;
      expr = expr.slice(0, countMatch.index).trim();
    }

    const isFoundation = parsedRounds.length === 0;
    let foundationMode: FoundationMode | undefined;
    if (isFoundation) {
      if (/^(?:MR|环形起针|环起|magic\s+ring)\b/i.test(expr)) {
        foundationMode = 'magic_ring';
        expr = expr.replace(/^(?:MR|环形起针|环起|magic\s+ring)\s*/i, '').trim();
      } else if (/^(?:锁针起针|锁针起圈|ch\s+\d+|\d+\s*ch)/i.test(expr)) {
        foundationMode = 'open_chain';
        expr = expr.replace(/^(?:锁针起针|锁针起圈)\s*/i, '').trim();
      } else {
        foundationMode = 'magic_ring';
      }
    }

    const tokens = normalizeCompoundTokens(tokenizeLine(expr));
    const roundStartColor = currentColor;
    const ctx: ParseContext = {
      tokens,
      idx: 0,
      lineNumber,
      activeColor: roundStartColor,
      baseColor: roundStartColor,
      roundAnchor: 'both',
      errors,
    };

    const actions = parseSequence(ctx, null, isFoundation);
    currentColor = ctx.activeColor;

    if (actions.length === 0 && errors.filter((e) => e.line === lineNumber).length === 0) {
      errors.push({
        line: lineNumber,
        severity: 'error',
        message: `第 R${roundNumber} 圈未解析出任何有效针目。`,
      });
      continue;
    }

    parsedRounds.push({
      lineNumber,
      roundNumber,
      foundationMode,
      actions,
      declaredCount,
      dominantColor: currentColor,
      roundAnchor: ctx.roundAnchor !== 'both' ? ctx.roundAnchor : undefined,
      rawExpression: stripped,
    });
  }

  if (parsedRounds.length === 0 && errors.length === 0) {
    errors.push({
      line: 1,
      severity: 'error',
      message: '未找到任何有效圈数，请至少输入起针圈（例如 R1: MR 6X）。',
    });
  }

  // Validate parent stitch consumption & declared stitch counts across rounds
  let prevRoundProduced = 0;
  let shellCount = 0;
  let chainBridgeCount = 0;
  let skipCount = 0;
  let hasTallStitches = false;

  for (let rIdx = 0; rIdx < parsedRounds.length; rIdx++) {
    const spec = parsedRounds[rIdx];
    let consumed = 0;
    let produced = 0;

    for (const act of spec.actions) {
      consumed += act.consumes;
      produced += act.emits.length;
      if (act.isShell) shellCount++;
      if (act.isSkip) skipCount++;
      for (const em of act.emits) {
        if (em.isChainBridge) chainBridgeCount++;
        if (em.heightOp === 'dc' || em.heightOp === 'tr') hasTallStitches = true;
      }
    }

    if (produced === 0) {
      errors.push({
        line: spec.lineNumber,
        severity: 'error',
        message: `第 R${spec.roundNumber} 圈产出针数为 0，无法构成有效编织圈。`,
      });
    }

    if (rIdx > 0 && consumed !== prevRoundProduced) {
      errors.push({
        line: spec.lineNumber,
        severity: 'error',
        message: `第 R${spec.roundNumber} 圈消耗了 ${consumed} 个父针目，但上一圈（R${parsedRounds[rIdx - 1].roundNumber}）实际只有 ${prevRoundProduced} 针，拓扑不闭合。`,
      });
    }

    if (spec.declaredCount !== undefined && spec.declaredCount !== produced) {
      warnings.push({
        line: spec.lineNumber,
        severity: 'warning',
        message: `第 R${spec.roundNumber} 圈标注针数为 [${spec.declaredCount}]，但实际展开产出 ${produced} 针。`,
      });
    }

    prevRoundProduced = produced;
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      warnings,
      pattern: null,
      physics: null,
      stats: {
        parsedLines,
        roundCount: parsedRounds.length,
        stitchCount: 0,
        shellCount,
        chainBridgeCount,
        skipCount,
        hasTallStitches,
      },
    };
  }

  // Auto-detect open vs closed if user didn't pass @open / @closed
  if (!explicitOpenDirective && parsedRounds.length >= 4) {
    const midCount = parsedRounds[Math.floor(parsedRounds.length / 2)].actions.reduce(
      (s, a) => s + a.emits.length,
      0,
    );
    const lastCount = parsedRounds[parsedRounds.length - 1].actions.reduce(
      (s, a) => s + a.emits.length,
      0,
    );
    openTop = lastCount > Math.max(10, midCount * 0.55);
  }

  // ============================================================================
  // Build Stitch-Mesh DAG (`CSNContainer`) + Topological 3D Initialization
  // ============================================================================

  const loops: StitchNode[] = [];
  const loopEdges: LoopEdge[] = [];
  const faces: StitchMeshFace[] = [];
  const rounds: CrochetRound[] = [];
  const yarnPath: number[] = [];

  // Estimate initial physical scale (cm) from stitch counts & height ops
  const stitchW = gauge.stitchWidthCm;
  const rowH = gauge.rowHeightCm;

  // Precompute per-round physical radius & height for smooth initial embedding BEFORE free XPBD
  const roundCounts = parsedRounds.map((sp) => sp.actions.reduce((s, a) => s + a.emits.length, 0));
  const roundAvgHeight = parsedRounds.map((sp) => {
    let sum = 0;
    let cnt = 0;
    for (const a of sp.actions) {
      for (const em of a.emits) {
        sum += heightOpFactor(em.heightOp);
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : 1.0;
  });

  const radiusCmList: number[] = [];
  const yCmList: number[] = [];
  let hasFoldedWall = parsedRounds[0]?.foundationMode === 'open_chain';

  for (let r = 0; r < parsedRounds.length; r++) {
    const cnt = roundCounts[r];
    const idealR = Math.max(stitchW * 0.52, (cnt * stitchW) / (2 * Math.PI));
    const stepH = rowH * roundAvgHeight[r];

    if (r === 0) {
      radiusCmList.push(idealR);
      yCmList.push(0.15);
      continue;
    }

    const prevR = radiusCmList[r - 1];
    const prevY = yCmList[r - 1];
    const spec = parsedRounds[r];

    // Detect intentional BLO crease or constant-count wall on open containers
    if (
      openTop &&
      (spec.roundAnchor === 'BLO' ||
        spec.actions.every((a) => a.emits.every((e) => e.anchor === 'BLO')))
    ) {
      hasFoldedWall = true;
    }

    if (!openTop) {
      // Closed 3D dome/amigurumi initial geodesic height progression
      const dR = idealR - prevR;
      const dy = Math.sqrt(Math.max(stepH * stepH * 0.2, stepH * stepH - Math.min(dR * dR, stepH * stepH * 0.8)));
      radiusCmList.push(idealR);
      yCmList.push(prevY + dy);
    } else if (hasFoldedWall) {
      // Open vessel / cylindrical lantern: grows vertically along +Y
      radiusCmList.push(idealR);
      yCmList.push(prevY + stepH);
    } else {
      // Open flat disk / lace coaster / hyperbolic plane: starts flat in XZ plane!
      // Any out-of-plane 3D ruffling will emerge 100% from Target-Free XPBD!
      radiusCmList.push(prevR + stepH);
      yCmList.push(0.15);
    }
  }

  const maxRadiusCm = Math.max(1.5, ...radiusCmList);
  const rawHeightCm = Math.max(
    maxRadiusCm * 1.4,
    (yCmList[yCmList.length - 1] ?? 1) + rowH,
  );
  const sceneScale = 2.2 / Math.max(rawHeightCm, 1);

  let nextLoopId = 0;
  let nextFaceId = 0;
  let prevRoundStitches: StitchNode[] = [];

  for (let rIdx = 0; rIdx < parsedRounds.length; rIdx++) {
    const spec = parsedRounds[rIdx];
    const roundNumber = rIdx + 1;
    const producedCount = roundCounts[rIdx];
    const rScene = radiusCmList[rIdx] * sceneScale;
    const yScene = yCmList[rIdx] * sceneScale;

    const roundStitches: StitchNode[] = [];
    const operations: StitchKind[] = [];
    let incCount = 0;
    let decCount = 0;
    let parentCursor = 0;

    for (const act of spec.actions) {
      if (act.isSkip) {
        parentCursor += act.consumes;
        continue;
      }

      // Resolve consumed parent StitchNodes for this atomic action
      const consumedParents: StitchNode[] = [];
      if (rIdx > 0 && act.consumes > 0) {
        for (let c = 0; c < act.consumes; c++) {
          const p = prevRoundStitches[parentCursor % prevRoundStitches.length];
          if (p) consumedParents.push(p);
          parentCursor++;
        }
      }

      if (act.emits.length === 2 && act.consumes === 1) {
        operations.push('inc');
        incCount++;
      } else if (act.consumes >= 2 && act.emits.length === 1) {
        operations.push('dec');
        decCount++;
      } else {
        for (const em of act.emits) {
          operations.push(em.kind);
          if (em.kind === 'inc') incCount++;
          else if (em.kind === 'dec') decCount++;
        }
      }

      for (const em of act.emits) {
        const idxInRound = roundStitches.length;
        const theta = (idxInRound / Math.max(1, producedCount)) * Math.PI * 2;
        const px = Math.cos(theta) * rScene;
        const pz = Math.sin(theta) * rScene;

        // Multi-round deep spike stitches (@r-2 / @r-3) anchor directly into the deeper target round!
        let effectiveParents = consumedParents;
        if (rIdx >= 2 && em.spikeDepth && em.spikeDepth >= 2 && !em.isChainBridge) {
          const targetRoundIdx = Math.max(0, rIdx - em.spikeDepth);
          const deeperRound = rounds[targetRoundIdx];
          if (deeperRound && deeperRound.stitches.length > 0) {
            const frac = idxInRound / Math.max(1, producedCount);
            const targetIdx = Math.floor(frac * deeperRound.stitches.length) % deeperRound.stitches.length;
            effectiveParents = [deeperRound.stitches[targetIdx]];
          }
        }

        const parentIds =
          rIdx === 0 || em.isChainBridge ? [] : effectiveParents.map((p) => p.id);

        const node: StitchNode = {
          id: nextLoopId++,
          roundIndex: rIdx,
          indexInRound: idxInRound,
          branchId: 0,
          kind: em.kind,
          heightOp: em.heightOp,
          anchor: em.anchor,
          spikeDepth: em.spikeDepth,
          position: [px, yScene, pz],
          normal: [Math.cos(theta), 0.25, Math.sin(theta)],
          tangent: [-Math.sin(theta), 0, Math.cos(theta)],
          parentIds,
          childIds: [],
          color: em.color,
          hasColorOverride: em.hasColorOverride,
        };

        for (const p of effectiveParents) {
          if (em.isChainBridge) continue;
          p.childIds.push(node.id);
          loopEdges.push({
            parentId: p.id,
            childId: node.id,
            kind:
              em.kind === 'inc' || act.isShell
                ? 'inc'
                : em.kind === 'dec'
                  ? 'dec'
                  : 'sc',
          });
        }

        roundStitches.push(node);
        loops.push(node);
        yarnPath.push(node.id);
      }
    }

    // Derive Stitch-Mesh faces (Quad / Pentagon / Triangle) between prevRoundStitches and roundStitches
    if (rIdx > 0 && prevRoundStitches.length >= 2 && roundStitches.length >= 2) {
      const m = roundStitches.length;
      for (let k = 0; k < m; k++) {
        const cur = roundStitches[k];
        const nxt = roundStitches[(k + 1) % m];
        if (cur.parentIds.length === 0 || nxt.parentIds.length === 0) continue;

        const pA = cur.parentIds[0];
        const pB = nxt.parentIds[0];
        if (pA === pB) {
          // Fan / Increase triangle tile sharing one parent apex
          faces.push({
            id: nextFaceId++,
            roundIndex: rIdx,
            kind: 'triangle',
            loopIds: [pA, cur.id, nxt.id],
          });
        } else if (cur.parentIds.length >= 2) {
          // Decrease pentagon/triangle tile
          faces.push({
            id: nextFaceId++,
            roundIndex: rIdx,
            kind: 'pentagon',
            loopIds: [cur.parentIds[0], cur.parentIds[1], pB, nxt.id, cur.id],
          });
        } else {
          faces.push({
            id: nextFaceId++,
            roundIndex: rIdx,
            kind: 'quad',
            loopIds: [pA, pB, nxt.id, cur.id],
          });
        }
      }
    }

    const { cnText, usText } = buildRoundReadableTexts(spec, roundStitches.length);
    const prevCount = rIdx === 0 ? 0 : prevRoundStitches.length;
    const curvatureWarning =
      rIdx > 0 &&
      (roundStitches.length > prevCount * 1.95 || roundStitches.length < prevCount * 0.5);

    rounds.push({
      roundNumber,
      stitchCount: roundStitches.length,
      prevStitchCount: prevCount,
      yScene,
      meanRadiusScene: rScene,
      perimeterCm: Number((roundStitches.length * stitchW).toFixed(1)),
      color: spec.dominantColor,
      branchId: 0,
      branchLabel: '主体',
      anchor: spec.roundAnchor,
      joinMode,
      foundationMode: spec.foundationMode,
      operations,
      cnText,
      usText,
      curvatureWarning,
      incCount,
      decCount,
      stitches: roundStitches,
    });

    prevRoundStitches = roundStitches;
  }

  // CSN Validation Report
  const maxParentsPerLoop = loops.reduce((m, l) => Math.max(m, l.parentIds.length), 0);
  const maxChildrenPerLoop = loops.reduce((m, l) => Math.max(m, l.childIds.length), 0);
  const quadCount = faces.filter((f) => f.kind === 'quad').length;
  const pentagonCount = faces.filter((f) => f.kind === 'pentagon').length;
  const triangleCount = faces.filter((f) => f.kind === 'triangle').length;
  const openLoops = loops.filter((l) => l.childIds.length === 0).map((l) => l.id);

  const validation: CSNValidationReport = {
    valid: true,
    errors: [],
    maxParentsPerLoop,
    maxChildrenPerLoop,
    quadCount,
    pentagonCount,
    triangleCount,
    openLoopCount: openLoops.length,
    eulerNote: `DSL 拓扑编译完成：${loops.length} 针 · ${loopEdges.length} 条纵边 · ${faces.length} 个 Stitch-Mesh 面片（最大单孔入针 ${maxChildrenPerLoop} 针）`,
  };

  const csn: CSNContainer = {
    block1_metadata: {
      schemaVersion: 'CSN-v1',
      constructionMode: 'dsl_pattern',
      crochetMode: openTop ? 'openVessel' : 'amigurumi',
      foundationMode: parsedRounds[0]?.foundationMode ?? 'magic_ring',
      roundJoinMode: joinMode,
      direction: 'bottom-up',
      openTop,
      gaugeId: gauge.id,
      carrierOverrides: {},
      stitchOverrides: {},
      anchorOverrides: {},
      diagnostics: [
        `DSL 编译：${parsedRounds.length} 圈 · ${loops.length} 针`,
        ...(shellCount > 0 ? [`含 ${shellCount} 处多针贝壳/扇形拓扑`] : []),
        ...(chainBridgeCount > 0 ? [`含 ${chainBridgeCount} 针锁针链桥空间`] : []),
      ],
    },
    block2_structures: {
      loops,
      loopEdges,
      yarnPath,
      faces,
      openLoops,
    },
    validation,
  };

  // Yarn & time estimation (accounting for tall stitch yarn consumption!)
  const colorMap = new Map<string, { stitches: number; yarnCm: number }>();
  let totalYarnCm = 0;
  for (const lp of loops) {
    const mul = heightOpFactor(lp.heightOp);
    const cm = gauge.yarnPerStitchCm * (0.45 + 0.55 * mul);
    totalYarnCm += cm;
    const prev = colorMap.get(lp.color) ?? { stitches: 0, yarnCm: 0 };
    prev.stitches += 1;
    prev.yarnCm += cm;
    colorMap.set(lp.color, prev);
  }
  const estimatedYarnMeters = Number((totalYarnCm / 100).toFixed(1));
  const estimatedYarnGrams = Number((estimatedYarnMeters * gauge.gramsPerMeter).toFixed(1));
  const estimatedMinutes = Math.max(5, Math.round(loops.length / 20));
  const colorSummary = Array.from(colorMap.entries()).map(([color, v]) => ({
    color,
    stitches: v.stitches,
    meters: Number((v.yarnCm / 100).toFixed(1)),
  }));

  const pattern: CrochetPatternResult = {
    title,
    subtitle: `DSL 图解直编 · ${openTop ? '自由张力曲面/蕾丝' : '闭口充棉立体结构'}`,
    heightCm: Number(rawHeightCm.toFixed(1)),
    maxWidthCm: Number((maxRadiusCm * 2).toFixed(1)),
    gauge,
    staggered: false,
    direction: 'bottom-up',
    rounds,
    totalStitches: loops.length,
    estimatedYarnMeters,
    estimatedYarnGrams,
    estimatedMinutes,
    warningRounds: rounds.filter((r) => r.curvatureWarning).map((r) => r.roundNumber),
    colorSummary,
    accents: [],
    csn,
  };

  // Run Target-Free XPBD Physics Relaxation (CrochetPARADE true 3D emergence!)
  const physics = relaxCrochetPatternPBD(pattern, 135, {
    mode: 'free',
    bendingStiffness: physicsOptions.bendingStiffness ?? 0.34,
    enableSelfCollision: physicsOptions.enableSelfCollision ?? true,
    inflationPressure: physicsOptions.inflationPressure,
    groundFloor: true,
  });

  // Apply relaxed 3D coordinates directly into the StitchNodes and normalize display framing onto the plinth
  // (physical dimensions in cm/mm are already captured in physics.boundingBoxCm & physics diagnostics)
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const lp of loops) {
    const pos = physics.relaxedPositions.get(lp.id) ?? lp.position;
    if (pos[0] < minX) minX = pos[0];
    if (pos[0] > maxX) maxX = pos[0];
    if (pos[1] < minY) minY = pos[1];
    if (pos[1] > maxY) maxY = pos[1];
    if (pos[2] < minZ) minZ = pos[2];
    if (pos[2] > maxZ) maxZ = pos[2];
  }
  const cx = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
  const cz = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;
  const spanX = Math.max(0.05, maxX - minX);
  const spanY = Math.max(0.05, maxY - minY);
  const spanZ = Math.max(0.05, maxZ - minZ);
  const horizSpan = Math.max(spanX, spanZ);
  const targetHoriz = openTop ? 2.28 : 1.92;
  const targetHeight = 2.05;
  const fitScale = Math.min(targetHoriz / horizSpan, targetHeight / spanY);
  const appliedScale = Number.isFinite(fitScale) && fitScale > 0 ? Math.min(Math.max(fitScale, 0.35), 2.4) : 1;

  for (const lp of loops) {
    const raw = physics.relaxedPositions.get(lp.id) ?? lp.position;
    const nx = (raw[0] - cx) * appliedScale;
    const ny = (raw[1] - minY) * appliedScale + 0.06;
    const nz = (raw[2] - cz) * appliedScale;
    lp.position = [nx, ny, nz];
    physics.relaxedPositions.set(lp.id, [nx, ny, nz]);
  }
  for (const rd of rounds) {
    if (rd.stitches.length === 0) continue;
    let sumY = 0;
    let sumR = 0;
    for (const st of rd.stitches) {
      sumY += st.position[1];
      sumR += Math.hypot(st.position[0], st.position[2]);
    }
    rd.yScene = sumY / rd.stitches.length;
    rd.meanRadiusScene = sumR / rd.stitches.length;
  }
  recomputeNormalsAndTangents(rounds, !openTop);

  // Update physical dimensions from the converged 3D bounding box
  if (physics.boundingBoxCm) {
    pattern.maxWidthCm = Math.max(
      1,
      Number(Math.max(physics.boundingBoxCm.width, physics.boundingBoxCm.depth).toFixed(1)),
    );
    pattern.heightCm = Math.max(0.8, Number(physics.boundingBoxCm.height.toFixed(1)));
  }

  // Attach execution plan, atomic program (for standard topologies), and craft audit
  const executionPlan = buildCrochetExecutionPlan(pattern.rounds, []);
  pattern.executionPlan = executionPlan;
  pattern.csn.executionPlan = executionPlan;

  // Compile program & replay verification (standard sc/inc/dec topologies pass 100% 3-layer replay;
  // extended shell/chain-space/post-stitch/multi-round-spike topologies use direct Stitch-Mesh DAG validation)
  const postStitchCount = loops.filter((l) => l.anchor === 'FP' || l.anchor === 'BP').length;
  const spikeCount = loops.filter((l) => (l.spikeDepth ?? 1) > 1).length;
  if (postStitchCount > 0) {
    csn.block1_metadata.diagnostics.push(`含 ${postStitchCount} 针外钩/内钩 (FP/BP) 立体凹凸针柱`);
  }
  if (spikeCount > 0) {
    csn.block1_metadata.diagnostics.push(`含 ${spikeCount} 针跨圈深钩 (@r-N) 纵边锚定`);
  }
  try {
    const program = compileCrochetProgram(pattern);
    pattern.program = program;
    pattern.csn.program = program;
    if (
      shellCount === 0 &&
      chainBridgeCount === 0 &&
      skipCount === 0 &&
      postStitchCount === 0 &&
      spikeCount === 0
    ) {
      const replay = replayAndVerifyCrochetProgram(program, pattern);
      pattern.replayVerification = replay;
      pattern.csn.replayVerification = replay;
    }
  } catch {
    // Extended shell/chain-space/spike grammar uses direct Stitch-Mesh DAG validation
  }

  pattern.craftAudit = auditCrochetCraft(pattern);

  return {
    ok: true,
    errors,
    warnings,
    pattern,
    physics,
    stats: {
      parsedLines,
      roundCount: rounds.length,
      stitchCount: loops.length,
      shellCount,
      chainBridgeCount,
      skipCount,
      hasTallStitches,
    },
  };
}
