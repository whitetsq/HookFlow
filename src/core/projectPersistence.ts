import { analyzeMeshForCrochet } from './meshParser';
import { BENCHMARK_MESHES } from './sampleMeshes';
import type {
  FollowAlongProgress,
  GrowthDirection,
  NotationStandard,
  ParsedMeshSummary,
  ProfileControlPoint,
  ProjectGeometrySource,
  RoundJoinMode,
  StitchAnchor,
  StitchHeightOp,
} from './types';

export interface HookFlowProjectSnapshot {
  sourceKind: 'preset' | 'mesh' | 'ai';
  selectedPresetId: string;
  selectedBenchmarkId: string | null;
  /** Complete self-contained geometry source so .hookflow files restore independently without external workspace state */
  geometrySource?: ProjectGeometrySource;
  editableProfile: ProfileControlPoint[];
  customTitle: string;
  customSubtitle: string;
  openTop: boolean;
  meshColor: string;
  gaugeId: string;
  heightCm: number;
  staggered: boolean;
  direction: GrowthDirection;
  roundJoinMode: RoundJoinMode;
  notation: NotationStandard;
  carrierOverrides: Record<number, string>;
  stitchOverrides: Record<number, StitchHeightOp>;
  anchorOverrides: Record<number, StitchAnchor>;
  /** M3.3 Optional round-by-round follow-along craft progress */
  followAlongProgress?: FollowAlongProgress;
  /** M4.1 Optional AmiGo Heat Method + Multi-Candidate Seed Optimization toggle for 3D meshes */
  useHeatAutoSeed?: boolean;
}

export interface HookFlowProjectFile {
  format: 'hookflow-project';
  version: 1;
  savedAt: string;
  state: HookFlowProjectSnapshot;
}

export const AUTOSAVE_STORAGE_KEY = 'hookflow_autosave_project_v1';

const VALID_HEIGHT_OPS = new Set<StitchHeightOp>(['slst', 'sc', 'hdc', 'dc', 'tr']);
const VALID_ANCHORS = new Set<StitchAnchor>(['both', 'BLO', 'FLO', 'FP', 'BP']);

/**
 * Serialize a parsed mesh summary into a self-contained ProjectGeometrySource
 * preserving full IEEE-754 floating-point vertex precision so restored projects
 * reproduce identical stitch heights, operations, and topology.
 */
export function buildMeshGeometrySource(parsed: ParsedMeshSummary): ProjectGeometrySource | null {
  if (
    parsed.normalizedVertices &&
    parsed.normalizedVertices.length >= 3 &&
    parsed.triangles &&
    parsed.triangles.length >= 1
  ) {
    const vertices: number[] = [];
    for (const v of parsed.normalizedVertices) {
      vertices.push(v.x, v.y, v.z);
    }
    const triangles: number[] = [];
    for (const [a, b, c] of parsed.triangles) {
      triangles.push(a, b, c);
    }
    return {
      kind: 'mesh',
      originalName: parsed.name,
      format: parsed.format,
      vertices,
      triangles,
    };
  }

  // Fallback: reconstruct indexed triangles from flat normalizedPositions if needed
  if (parsed.normalizedPositions && parsed.normalizedPositions.length >= 9) {
    const pos = parsed.normalizedPositions;
    const triCount = Math.floor(pos.length / 9);
    const vertices: number[] = [];
    const triangles: number[] = [];
    for (let t = 0; t < triCount; t++) {
      const baseV = t * 3;
      for (let k = 0; k < 3; k++) {
        const idx = t * 9 + k * 3;
        vertices.push(pos[idx], pos[idx + 1], pos[idx + 2]);
      }
      triangles.push(baseV, baseV + 1, baseV + 2);
    }
    return {
      kind: 'mesh',
      originalName: parsed.name,
      format: parsed.format,
      vertices,
      triangles,
    };
  }

  return null;
}

/**
 * Reconstruct a ParsedMeshSummary directly from an embedded mesh ProjectGeometrySource.
 */
export function reconstructMeshFromGeometrySource(
  source: ProjectGeometrySource | undefined,
  heightCm: number,
  meshColor: string,
): ParsedMeshSummary | null {
  if (!source || source.kind !== 'mesh') return null;
  if (
    !Array.isArray(source.vertices) ||
    !Array.isArray(source.triangles) ||
    source.vertices.length < 9 ||
    source.vertices.length % 3 !== 0 ||
    source.triangles.length < 3 ||
    source.triangles.length % 3 !== 0
  ) {
    return null;
  }

  const vertCount = source.vertices.length / 3;
  const verts: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i < source.vertices.length; i += 3) {
    const x = source.vertices[i];
    const y = source.vertices[i + 1];
    const z = source.vertices[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    verts.push({ x, y, z });
  }

  const tris: Array<[number, number, number]> = [];
  for (let i = 0; i < source.triangles.length; i += 3) {
    const a = source.triangles[i];
    const b = source.triangles[i + 1];
    const c = source.triangles[i + 2];
    if (
      !Number.isInteger(a) ||
      !Number.isInteger(b) ||
      !Number.isInteger(c) ||
      a < 0 ||
      b < 0 ||
      c < 0 ||
      a >= vertCount ||
      b >= vertCount ||
      c >= vertCount
    ) {
      return null;
    }
    tris.push([a, b, c]);
  }

  try {
    return analyzeMeshForCrochet(
      source.originalName || 'RestoredMesh.obj',
      source.format === 'stl' ? 'stl' : 'obj',
      verts,
      tris,
      heightCm,
      meshColor,
    );
  } catch {
    return null;
  }
}

function validateGeometrySource(raw: unknown): ProjectGeometrySource | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.kind === 'preset' && typeof obj.presetId === 'string') {
    return { kind: 'preset', presetId: obj.presetId };
  }
  if (obj.kind === 'benchmark' && typeof obj.benchmarkId === 'string') {
    return { kind: 'benchmark', benchmarkId: obj.benchmarkId };
  }
  if (obj.kind === 'profile' && Array.isArray(obj.profile) && obj.profile.length >= 2) {
    return { kind: 'profile', profile: obj.profile as ProfileControlPoint[] };
  }
  if (obj.kind === 'mesh') {
    const verts = obj.vertices;
    const tris = obj.triangles;
    if (
      typeof obj.originalName === 'string' &&
      (obj.format === 'obj' || obj.format === 'stl') &&
      Array.isArray(verts) &&
      verts.length >= 9 &&
      verts.length % 3 === 0 &&
      Array.isArray(tris) &&
      tris.length >= 3 &&
      tris.length % 3 === 0
    ) {
      const vertCount = verts.length / 3;
      const vertsValid = verts.every((n) => typeof n === 'number' && Number.isFinite(n));
      const trisValid = tris.every(
        (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < vertCount,
      );
      if (vertsValid && trisValid) {
        return {
          kind: 'mesh',
          originalName: obj.originalName,
          format: obj.format,
          vertices: verts as number[],
          triangles: tris as number[],
        };
      }
    }
  }
  return undefined;
}

function sanitizeStitchOverrides(raw: unknown): Record<number, StitchHeightOp> {
  const out: Record<number, StitchHeightOp> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    if (Number.isInteger(id) && typeof v === 'string' && VALID_HEIGHT_OPS.has(v as StitchHeightOp)) {
      out[id] = v as StitchHeightOp;
    }
  }
  return out;
}

function sanitizeAnchorOverrides(raw: unknown): Record<number, StitchAnchor> {
  const out: Record<number, StitchAnchor> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    if (Number.isInteger(id) && typeof v === 'string' && VALID_ANCHORS.has(v as StitchAnchor)) {
      out[id] = v as StitchAnchor;
    }
  }
  return out;
}

function sanitizeCarrierOverrides(raw: unknown): Record<number, string> {
  const out: Record<number, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    if (Number.isInteger(id) && typeof v === 'string' && v.trim().length > 0) {
      out[id] = v;
    }
  }
  return out;
}

function sanitizeRawFollowAlongProgress(raw: unknown): FollowAlongProgress | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rawWork =
    obj.workCursor && typeof obj.workCursor === 'object'
      ? (obj.workCursor as Record<string, unknown>)
      : null;

  const rawRoundVal = rawWork?.roundNumber ?? obj.currentRound;
  const currentRound =
    typeof rawRoundVal === 'number' && Number.isFinite(rawRoundVal) && rawRoundVal >= 1
      ? Math.round(rawRoundVal)
      : 1;
  const rawStVal = rawWork?.completedStitchesInRound ?? obj.completedStitchesInRound;
  const completedStitchesInRound =
    typeof rawStVal === 'number' && Number.isFinite(rawStVal) && rawStVal >= 0
      ? Math.round(rawStVal)
      : 0;

  let viewCursor: { roundNumber: number; stitchIndex?: number } | null = null;
  if (obj.viewCursor && typeof obj.viewCursor === 'object') {
    const vc = obj.viewCursor as Record<string, unknown>;
    if (typeof vc.roundNumber === 'number' && Number.isFinite(vc.roundNumber) && vc.roundNumber >= 1) {
      viewCursor = {
        roundNumber: Math.round(vc.roundNumber),
        ...(typeof vc.stitchIndex === 'number' && Number.isFinite(vc.stitchIndex) && vc.stitchIndex >= 0
          ? { stitchIndex: Math.round(vc.stitchIndex) }
          : {}),
      };
    }
  }

  const sanitizeIntList = (list: unknown): number[] => {
    if (!Array.isArray(list)) return [];
    const set = new Set<number>();
    for (const v of list) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 1) set.add(v);
    }
    return Array.from(set).sort((a, b) => a - b);
  };

  const sanitizeStringList = (list: unknown): string[] => {
    if (!Array.isArray(list)) return [];
    const set = new Set<string>();
    for (const v of list) {
      if (typeof v === 'string' && v.trim().length > 0) set.add(v.trim());
    }
    return Array.from(set).sort();
  };

  const roundFingerprints = Array.isArray(obj.roundFingerprints)
    ? obj.roundFingerprints.filter((v): v is string => typeof v === 'string')
    : undefined;

  const out: FollowAlongProgress = {
    currentRound,
    completedStitchesInRound,
    completedRounds: sanitizeIntList(obj.completedRounds),
    acknowledgedEvents: sanitizeIntList(obj.acknowledgedEvents),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
  if (rawWork) {
    out.workCursor = {
      roundNumber: currentRound,
      completedStitchesInRound,
    };
  }
  if (obj.viewCursor !== undefined) {
    out.viewCursor = viewCursor;
  }
  if (Array.isArray(obj.acknowledgedEventIds)) {
    out.acknowledgedEventIds = sanitizeStringList(obj.acknowledgedEventIds);
  }
  if (Array.isArray(obj.skippedEventIds)) {
    out.skippedEventIds = sanitizeStringList(obj.skippedEventIds);
  }
  if (typeof obj.designFingerprint === 'string' && obj.designFingerprint.length > 0) {
    out.designFingerprint = obj.designFingerprint;
  }
  if (roundFingerprints && roundFingerprints.length > 0) {
    out.roundFingerprints = roundFingerprints;
  }
  return out;
}

export function serializeProjectFile(state: HookFlowProjectSnapshot): string {
  const payload: HookFlowProjectFile = {
    format: 'hookflow-project',
    version: 1,
    savedAt: new Date().toISOString(),
    state,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProjectFile(rawJson: string): HookFlowProjectSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('工程文件 JSON 格式无效，无法读取。');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as Partial<HookFlowProjectFile>).format !== 'hookflow-project' ||
    !(parsed as Partial<HookFlowProjectFile>).state
  ) {
    throw new Error('不是有效的 .hookflow 工程文件。');
  }

  const st = (parsed as HookFlowProjectFile).state;
  if (!Array.isArray(st.editableProfile) || st.editableProfile.length < 2) {
    throw new Error('工程文件缺少有效的轮廓数据。');
  }

  const sourceKind: 'preset' | 'mesh' | 'ai' =
    st.sourceKind === 'mesh' || st.sourceKind === 'ai' ? st.sourceKind : 'preset';
  const rawBenchmarkId = typeof st.selectedBenchmarkId === 'string' ? st.selectedBenchmarkId : null;
  const geometrySource = validateGeometrySource(st.geometrySource);

  const effectiveBenchmarkId =
    rawBenchmarkId ?? (geometrySource?.kind === 'benchmark' ? geometrySource.benchmarkId : null);
  const hasValidBenchmark =
    effectiveBenchmarkId !== null && BENCHMARK_MESHES.some((b) => b.id === effectiveBenchmarkId);
  const hasEmbeddedMesh = geometrySource?.kind === 'mesh';

  if (sourceKind === 'mesh' && !hasValidBenchmark && !hasEmbeddedMesh) {
    throw new Error(
      '该三维网格工程文件缺少内置模型标识或嵌入的三维网格几何数据，无法独立恢复。请重新导入原始 .obj/.stl 模型后再次保存。',
    );
  }

  return {
    sourceKind,
    selectedPresetId: typeof st.selectedPresetId === 'string' ? st.selectedPresetId : 'mushroom',
    selectedBenchmarkId: hasValidBenchmark ? effectiveBenchmarkId : null,
    geometrySource,
    editableProfile: st.editableProfile,
    customTitle: typeof st.customTitle === 'string' ? st.customTitle : '未命名作品',
    customSubtitle: typeof st.customSubtitle === 'string' ? st.customSubtitle : '自定义工程',
    openTop: Boolean(st.openTop),
    meshColor: typeof st.meshColor === 'string' ? st.meshColor : '#3B5582',
    gaugeId: typeof st.gaugeId === 'string' ? st.gaugeId : 'milk-cotton',
    heightCm: typeof st.heightCm === 'number' && st.heightCm >= 5 && st.heightCm <= 40 ? st.heightCm : 12,
    staggered: st.staggered !== false,
    direction: st.direction === 'top-down' ? 'top-down' : 'bottom-up',
    roundJoinMode: st.roundJoinMode === 'joined' ? 'joined' : 'spiral',
    notation: st.notation === 'us' ? 'us' : 'cn',
    carrierOverrides: sanitizeCarrierOverrides(st.carrierOverrides),
    stitchOverrides: sanitizeStitchOverrides(st.stitchOverrides),
    anchorOverrides: sanitizeAnchorOverrides(st.anchorOverrides),
    followAlongProgress: sanitizeRawFollowAlongProgress(st.followAlongProgress),
    useHeatAutoSeed: Boolean(st.useHeatAutoSeed),
  };
}

export function loadAutosavedProject(): HookFlowProjectSnapshot | null {
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    return parseProjectFile(raw);
  } catch {
    return null;
  }
}

export function saveAutosavedProject(state: HookFlowProjectSnapshot): void {
  try {
    window.localStorage.setItem(AUTOSAVE_STORAGE_KEY, serializeProjectFile(state));
  } catch {
    // Ignore storage quota or sandbox restrictions (e.g. very large custom STL)
  }
}
