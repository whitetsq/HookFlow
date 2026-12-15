import type {
  GrowthDirection,
  NotationStandard,
  ProfileControlPoint,
  RoundJoinMode,
  StitchAnchor,
  StitchHeightOp,
} from './types';

export interface HookFlowProjectSnapshot {
  sourceKind: 'preset' | 'mesh' | 'ai';
  selectedPresetId: string;
  selectedBenchmarkId: string | null;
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
}

export interface HookFlowProjectFile {
  format: 'hookflow-project';
  version: 1;
  savedAt: string;
  state: HookFlowProjectSnapshot;
}

export const AUTOSAVE_STORAGE_KEY = 'hookflow_autosave_project_v1';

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

  return {
    sourceKind: st.sourceKind === 'mesh' || st.sourceKind === 'ai' ? st.sourceKind : 'preset',
    selectedPresetId: typeof st.selectedPresetId === 'string' ? st.selectedPresetId : 'mushroom',
    selectedBenchmarkId: typeof st.selectedBenchmarkId === 'string' ? st.selectedBenchmarkId : null,
    editableProfile: st.editableProfile,
    customTitle: typeof st.customTitle === 'string' ? st.customTitle : '未命名作品',
    customSubtitle: typeof st.customSubtitle === 'string' ? st.customSubtitle : '自定义工程',
    openTop: Boolean(st.openTop),
    meshColor: typeof st.meshColor === 'string' ? st.meshColor : '#3B5582',
    gaugeId: typeof st.gaugeId === 'string' ? st.gaugeId : 'cotton-5ply',
    heightCm: typeof st.heightCm === 'number' && st.heightCm >= 5 && st.heightCm <= 40 ? st.heightCm : 12,
    staggered: st.staggered !== false,
    direction: st.direction === 'top-down' ? 'top-down' : 'bottom-up',
    roundJoinMode: st.roundJoinMode === 'joined' ? 'joined' : 'spiral',
    notation: st.notation === 'us' ? 'us' : 'cn',
    carrierOverrides: st.carrierOverrides && typeof st.carrierOverrides === 'object' ? { ...st.carrierOverrides } : {},
    stitchOverrides: st.stitchOverrides && typeof st.stitchOverrides === 'object' ? { ...st.stitchOverrides } : {},
    anchorOverrides: st.anchorOverrides && typeof st.anchorOverrides === 'object' ? { ...st.anchorOverrides } : {},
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
    // Ignore storage quota or sandbox restrictions
  }
}
