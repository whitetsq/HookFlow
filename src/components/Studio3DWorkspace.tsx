import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  FileUp,
  FolderOpen,
  GitBranch,
  Layers,
  ListOrdered,
  PlayCircle,
  Redo2,
  Save,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import { CircularSymbolChart } from './CircularSymbolChart';
import { CrochetViewport3D, type ViewportRenderMode } from './CrochetViewport3D';
import { FocusFollowAlongView } from './FocusFollowAlongView';
import { FollowAlongPanel } from './FollowAlongPanel';
import { SilhouetteEditor } from './SilhouetteEditor';
import { TopologyGraphView } from './TopologyGraphView';
import {
  computeFollowAlongMetrics,
  sanitizeFollowAlongProgress,
  setViewCursor,
} from '../core/followAlongEngine';
import { PRESET_MODELS, YARN_GAUGES } from '../core/presets';
import { BENCHMARK_MESHES } from '../core/sampleMeshes';
import {
  analyzeRoundColorTransitions,
  getRoundDominantYarnColor,
} from '../core/yarnColorAnalysis';
import type {
  CraftAuditIssue,
  CrochetPatternResult,
  FollowAlongGranularity,
  FollowAlongProgress,
  GrowthDirection,
  NotationStandard,
  ParsedMeshSummary,
  PBDSimulationResult,
  ProfileControlPoint,
  RoundJoinMode,
  StitchAnchor,
  StitchHeightOp,
  YarnGauge,
} from '../core/types';

interface Studio3DWorkspaceProps {
  sourceKind: 'preset' | 'mesh' | 'ai';
  selectedPresetId: string;
  onSelectPreset: (presetId: string) => void;
  editableProfile: ProfileControlPoint[];
  onChangeProfile: (next: ProfileControlPoint[]) => void;
  openTop: boolean;
  onToggleOpenTop: () => void;
  parsedMesh: ParsedMeshSummary | null;
  selectedBenchmarkId: string | null;
  onLoadBenchmarkMesh: (benchmarkId: string) => void;
  meshColor: string;
  onMeshColorChange: (hex: string) => void;
  onUploadMeshFile: (file: File) => void;
  onLoadSampleObj: () => void;
  meshError: string | null;
  useHeatAutoSeed: boolean;
  onUseHeatAutoSeedChange: (enabled: boolean) => void;
  gauge: YarnGauge;
  onSelectGauge: (gauge: YarnGauge) => void;
  heightCm: number;
  onHeightChange: (cm: number) => void;
  staggered: boolean;
  onToggleStaggered: () => void;
  direction: GrowthDirection;
  onDirectionChange: (dir: GrowthDirection) => void;
  roundJoinMode: RoundJoinMode;
  onRoundJoinModeChange: (mode: RoundJoinMode) => void;
  notation: NotationStandard;
  onNotationChange: (std: NotationStandard) => void;
  pattern: CrochetPatternResult;
  pbdSimulation: PBDSimulationResult | null;
  physicsRelaxed: boolean;
  onTogglePhysicsRelaxed: () => void;
  activeRound: number;
  onActiveRoundChange: (round: number) => void;
  carrierOverrides: Record<number, string>;
  stitchOverrides: Record<number, StitchHeightOp>;
  anchorOverrides: Record<number, StitchAnchor>;
  onSetLoopColor: (loopId: number, hex: string | null, mirror?: boolean) => void;
  onSetLoopHeightOp: (loopId: number, op: StitchHeightOp | null, mirror?: boolean) => void;
  onSetLoopAnchor: (loopId: number, anchor: StitchAnchor | null, mirror?: boolean) => void;
  onBatchRoundColor: (roundNumber: number, hex: string | null) => void;
  onBatchRoundHeightOp: (roundNumber: number, op: StitchHeightOp | null) => void;
  onBatchRoundAnchor: (roundNumber: number, anchor: StitchAnchor | null) => void;
  onApplyCraftQuickFix: (issue: CraftAuditIssue) => void;
  onClearAllOverrides: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSaveProjectFile: () => void;
  onOpenProjectFile: (file: File) => void;
  workspaceNotice: {
    kind: 'info' | 'warning' | 'error';
    text: string;
    canUndoAction?: boolean;
  } | null;
  onDismissNotice: () => void;
  followAlongProgress: FollowAlongProgress;
  onFollowAlongProgressChange: (next: FollowAlongProgress) => void;
  onResetFollowProgress: () => void;
  onRestorePreConflictDesign: () => void;
  onExportPreConflictProject: () => void;
  canRestorePreConflictDesign: boolean;
}

const MESH_YARN_COLORS = [
  { label: '靛青', hex: '#3B5582' },
  { label: '砖红', hex: '#C44B3B' },
  { label: '青梨', hex: '#7F9A65' },
  { label: '暖橘', hex: '#D9934C' },
  { label: '燕麦', hex: '#DDD4C3' },
  { label: '炭墨', hex: '#3E4149' },
];

export const Studio3DWorkspace: React.FC<Studio3DWorkspaceProps> = ({
  sourceKind,
  selectedPresetId,
  onSelectPreset,
  editableProfile,
  onChangeProfile,
  openTop,
  onToggleOpenTop,
  parsedMesh,
  selectedBenchmarkId,
  onLoadBenchmarkMesh,
  meshColor,
  onMeshColorChange,
  onUploadMeshFile,
  onLoadSampleObj,
  meshError,
  useHeatAutoSeed,
  onUseHeatAutoSeedChange,
  gauge,
  onSelectGauge,
  heightCm,
  onHeightChange,
  staggered,
  onToggleStaggered,
  direction,
  onDirectionChange,
  roundJoinMode,
  onRoundJoinModeChange,
  notation,
  onNotationChange,
  pattern,
  pbdSimulation,
  physicsRelaxed,
  onTogglePhysicsRelaxed,
  activeRound,
  onActiveRoundChange,
  carrierOverrides,
  stitchOverrides,
  anchorOverrides,
  onSetLoopColor,
  onSetLoopHeightOp,
  onSetLoopAnchor,
  onBatchRoundColor,
  onBatchRoundHeightOp,
  onBatchRoundAnchor,
  onApplyCraftQuickFix,
  onClearAllOverrides,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSaveProjectFile,
  onOpenProjectFile,
  workspaceNotice,
  onDismissNotice,
  followAlongProgress,
  onFollowAlongProgressChange,
  onResetFollowProgress,
  onRestorePreConflictDesign,
  onExportPreConflictProject,
  canRestorePreConflictDesign,
}) => {
  const [rightTab, setRightTab] = useState<'text' | 'chart' | 'dag' | 'follow'>('text');
  const [viewportMode, setViewportMode] = useState<ViewportRenderMode>('yarn');
  const [selectedLoopId, setSelectedLoopId] = useState<number | null>(null);
  const [highlightStitchTypes, setHighlightStitchTypes] = useState(false);
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [branchStepsExpanded, setBranchStepsExpanded] = useState(false);
  const [followGranularity, setFollowGranularity] = useState<FollowAlongGranularity>('stitch');
  const [focusFollowOpen, setFocusFollowOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);

  const cleanFollowProgress = useMemo(
    () => sanitizeFollowAlongProgress(followAlongProgress, pattern),
    [followAlongProgress, pattern],
  );

  const followAlongFocus = useMemo(() => {
    if (rightTab !== 'follow') return null;
    return computeFollowAlongMetrics(cleanFollowProgress, pattern, notation).viewportFocus;
  }, [rightTab, cleanFollowProgress, pattern, notation]);

  const roundColorInfoMap = useMemo(() => {
    const map = new Map<number, ReturnType<typeof analyzeRoundColorTransitions>>();
    for (const rd of pattern.rounds) {
      map.set(rd.roundNumber, analyzeRoundColorTransitions(pattern, rd.roundNumber));
    }
    return map;
  }, [pattern]);

  const handleSelectLoopFrom3D = (loopId: number) => {
    setSelectedLoopId(loopId);
    const targetLoop = pattern.csn.block2_structures.loops.find((l) => l.id === loopId);
    if (targetLoop) {
      const roundNum = targetLoop.roundIndex + 1;
      onActiveRoundChange(roundNum);
      if (rightTab === 'follow') {
        onFollowAlongProgressChange(
          setViewCursor(cleanFollowProgress, pattern, roundNum, targetLoop.indexInRound),
        );
      }
    }
    if (viewportMode === 'topology3d') {
      setRightTab('dag');
    }
  };

  const handleSwitchRightTab = (tab: 'text' | 'chart' | 'dag' | 'follow') => {
    setRightTab(tab);
    if (tab === 'dag') {
      setViewportMode('topology3d');
    } else if (viewportMode === 'topology3d') {
      setViewportMode('yarn');
    }
    if (tab === 'follow') {
      onActiveRoundChange(cleanFollowProgress.viewCursor?.roundNumber ?? cleanFollowProgress.currentRound);
    }
  };

  const handleTopFollowButton = () => {
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
    if (isMobileViewport) {
      handleSwitchRightTab('follow');
      setFocusFollowOpen(true);
      return;
    }
    handleSwitchRightTab(rightTab === 'follow' ? 'text' : 'follow');
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-col gap-5">
      {/* Compact Workspace Summary Strip (Zero-Pill Clean Metadata + Project Actions) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pb-4 border-b border-[#E2E2DC]">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-[#18181B]">
            {pattern.title}
          </h1>
          <span className="text-xs text-[#646460]">{pattern.subtitle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#52525B]">
          <div className="flex items-center gap-x-2.5 font-mono tabular-nums">
            <span>
              <strong className="text-[#18181B]">{pattern.rounds.length}</strong> 圈
            </span>
            <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
            <span>
              <strong className="text-[#18181B]">{pattern.totalStitches}</strong> 针
            </span>
            <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
            <span>
              约 <strong className="text-[#18181B]">{pattern.estimatedYarnMeters}m</strong> ({pattern.estimatedYarnGrams}g)
            </span>
            <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
            <span>
              预计 <strong className="text-[#18181B]">{pattern.estimatedMinutes}</strong> 分钟
            </span>
          </div>

          <span aria-hidden="true" className="hidden sm:inline text-[#D4D4CC]">|</span>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title="撤销 (Ctrl+Z)"
              aria-label="撤销"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#3F3F46] hover:bg-[#ECECE6] disabled:opacity-35 disabled:hover:bg-transparent transition-colors whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">撤销</span>
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              title="重做 (Ctrl+Y)"
              aria-label="重做"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#3F3F46] hover:bg-[#ECECE6] disabled:opacity-35 disabled:hover:bg-transparent transition-colors whitespace-nowrap"
            >
              <Redo2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">重做</span>
            </button>

            <input
              ref={projectInputRef}
              type="file"
              accept=".hookflow,.json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onOpenProjectFile(f);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => projectInputRef.current?.click()}
              title="打开 .hookflow 工程文件"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#3F3F46] hover:bg-[#ECECE6] transition-colors whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>打开</span>
            </button>
            <button
              type="button"
              onClick={onSaveProjectFile}
              title="保存 .hookflow 工程文件"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#3F3F46] hover:bg-[#ECECE6] transition-colors whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              <span>保存工程</span>
            </button>
            <button
              type="button"
              data-testid="enter-follow-along-btn"
              onClick={handleTopFollowButton}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                rightTab === 'follow'
                  ? 'bg-[#2E4A8F] text-white'
                  : 'bg-[#EEF1F8] text-[#2E4A8F] hover:bg-[#E1E7F4]'
              }`}
            >
              <PlayCircle className="w-3.5 h-3.5" />
              <span>{rightTab === 'follow' ? `跟钩中 R${cleanFollowProgress.currentRound}` : '开始跟钩'}</span>
            </button>
          </div>
        </div>
      </div>

      {workspaceNotice && (
        <div
          role={workspaceNotice.kind === 'error' ? 'alert' : 'status'}
          data-testid="workspace-notice"
          className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs ${
            workspaceNotice.kind === 'error'
              ? 'bg-[#FDF2F2] border-[#F2C6C6] text-[#9B2C2C]'
              : workspaceNotice.kind === 'warning'
                ? 'bg-[#FDF8EE] border-[#EBD5A7] text-[#7D4E15]'
                : 'bg-[#F5F7FA] border-[#D8E0EE] text-[#2E4A8F]'
          }`}
        >
          <span>{workspaceNotice.text}</span>
          <div className="flex items-center gap-2 shrink-0">
            {workspaceNotice.canUndoAction && canUndo && (
              <button
                type="button"
                onClick={onUndo}
                className="px-2 py-0.5 rounded bg-white border border-current/25 font-medium hover:opacity-85 transition-opacity whitespace-nowrap"
              >
                撤销恢复
              </button>
            )}
            <button
              type="button"
              onClick={onDismissNotice}
              aria-label="关闭提示"
              className="p-0.5 rounded hover:bg-black/5 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main 3-Column Studio Grid: Controls (276px) | Dominant 3D Viewport (>52%) | Pattern & Chart (348px) */}
      <div className="grid grid-cols-1 lg:grid-cols-[276px_minmax(0,1fr)_348px] gap-5 items-start">
        {/* Column 1: Input Source & Crochet Parameters */}
        <aside className="bg-white border border-[#E2E2DC] rounded-xl p-4 flex flex-col gap-4 lg:max-h-[calc(100vh-148px)] lg:overflow-y-auto">
          {/* Model Presets */}
          <div>
            <h2 className="text-xs font-semibold text-[#18181B] mb-2.5">选择内置玩偶 / 器皿造型</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
              {PRESET_MODELS.map((preset) => {
                const isSelected = sourceKind === 'preset' && selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSelectPreset(preset.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg border transition-colors ${
                      isSelected
                        ? 'border-[#2E4A8F] bg-[#2E4A8F]/6 text-[#18181B]'
                        : 'border-[#EAEAE4] hover:border-[#C8C8C0] text-[#3F3F46]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{preset.name}</span>
                      <span className="text-[11px] text-[#71717A] shrink-0">{preset.category}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3D Mesh (.obj / .stl) Upload & Multi-Branch Models */}
          <div className="pt-4 border-t border-[#ECECE6] flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#18181B]">导入 3D 模型</h2>
              <span className="text-[11px] font-mono text-[#71717A]">.OBJ / .STL</span>
            </div>

            <div className="flex flex-col gap-1.5">
              {BENCHMARK_MESHES.map((bm) => {
                const isSelected = sourceKind === 'mesh' && selectedBenchmarkId === bm.id;
                return (
                  <button
                    key={bm.id}
                    type="button"
                    onClick={() => onLoadBenchmarkMesh(bm.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg border transition-colors ${
                      isSelected
                        ? 'border-[#2E4A8F] bg-[#2E4A8F]/6 text-[#18181B]'
                        : 'border-[#EAEAE4] hover:border-[#C8C8C0] text-[#3F3F46]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{bm.name}</span>
                      <span className="text-[11px] font-mono text-[#2E4A8F] shrink-0">{bm.badge}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".obj,.stl"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadMeshFile(f);
                e.target.value = '';
              }}
              className="hidden"
            />

            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-dashed border-[#B8B8B0] text-xs font-medium text-[#2E4A8F] hover:bg-[#F5F6FA] transition-colors whitespace-nowrap"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>上传 OBJ / STL</span>
              </button>
              <button
                type="button"
                onClick={onLoadSampleObj}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg bg-[#F3F3EE] hover:bg-[#E7E7E0] text-xs font-medium text-[#3F3F46] transition-colors whitespace-nowrap"
              >
                <Box className="w-3.5 h-3.5" />
                <span>陶瓶 OBJ</span>
              </button>
            </div>

            {meshError && (
              <p role="alert" className="text-xs text-[#9B2C2C] bg-[#FDF2F2] rounded-md px-2.5 py-1.5">
                {meshError}
              </p>
            )}

            {sourceKind === 'mesh' && parsedMesh && (
              <div className="flex flex-col gap-2 bg-[#F6F7FA] rounded-lg p-2.5 text-xs">
                <div className="font-medium text-[#18181B] truncate">{parsedMesh.name}</div>
                <div className="text-[11px] font-mono text-[#52525B] tabular-nums">
                  {parsedMesh.vertexCount.toLocaleString()} 顶点 · {parsedMesh.triangleCount.toLocaleString()} 面片
                </div>
                <div className="flex items-center gap-1.5 pt-1">
                  {MESH_YARN_COLORS.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => onMeshColorChange(swatch.hex)}
                      aria-label={`选择毛线颜色 ${swatch.label}`}
                      className={`w-5 h-5 rounded-full border transition-transform ${
                        meshColor === swatch.hex
                          ? 'scale-110 ring-2 ring-[#2E4A8F] ring-offset-1 border-white'
                          : 'border-black/15'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  ))}
                </div>

                {/* M4.1 AmiGo Cotangent Heat Method + Multi-Candidate Seed Optimizer */}
                <div className="pt-2 mt-1 border-t border-[#E2E4EC] flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[#3F3F46] whitespace-nowrap">
                      测地场与起针点
                    </span>
                    <div
                      className="inline-flex p-0.5 bg-[#E8EAF0] rounded-md"
                      role="group"
                      aria-label="测地求解模式"
                    >
                      <button
                        type="button"
                        data-testid="geodesic-mode-axis"
                        onClick={() => onUseHeatAutoSeedChange(false)}
                        className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                          !useHeatAutoSeed
                            ? 'bg-white text-[#18181B] shadow-2xs'
                            : 'text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        高度轴
                      </button>
                      <button
                        type="button"
                        data-testid="geodesic-mode-heat-auto"
                        onClick={() => onUseHeatAutoSeedChange(true)}
                        className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                          useHeatAutoSeed
                            ? 'bg-white text-[#2E4A8F] shadow-2xs'
                            : 'text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        热传导寻优
                      </button>
                    </div>
                  </div>
                  {pattern.geodesicOptimization && (() => {
                    const opt = pattern.geodesicOptimization;
                    const sel =
                      opt.candidates.find((c) => c.id === opt.selectedCandidateId) ??
                      opt.candidates[0];
                    return (
                      <div
                        className="text-[10.5px] text-[#3F4D6B] leading-snug font-mono tabular-nums"
                        data-testid="geodesic-opt-summary"
                      >
                        优选：{opt.selectedCandidateLabel} · 能量 {sel ? sel.totalScore.toFixed(1) : '—'}（
                        {sel ? sel.splitCount + sel.mergeCount : 0} 处分叉 · {opt.solveTimeMs}ms）
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>

          {/* Interactive 2D Profile Sculptor (for presets & AI profiles) */}
          {sourceKind !== 'mesh' && (
            <div className="pt-4 border-t border-[#ECECE6]">
              <SilhouetteEditor
                profile={editableProfile}
                onChange={onChangeProfile}
                openTop={openTop}
              />
            </div>
          )}

          {/* Yarn Gauge & Crochet Solver Controls */}
          <div className="pt-4 border-t border-[#ECECE6] flex flex-col gap-3.5">
            <h2 className="text-xs font-semibold text-[#18181B]">线材密度与成型参数</h2>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="gauge-select" className="text-xs text-[#52525B]">
                钩针号与毛线粗细（Gauge）
              </label>
              <select
                id="gauge-select"
                value={gauge.id}
                onChange={(e) => {
                  const next = YARN_GAUGES.find((g) => g.id === e.target.value);
                  if (next) onSelectGauge(next);
                }}
                className="w-full rounded-lg border border-[#D8D8D2] bg-white px-2.5 py-2 text-xs text-[#18181B] focus:outline-none focus:border-[#2E4A8F]"
              >
                {YARN_GAUGES.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label} (针宽 {g.stitchWidthCm}cm)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="height-slider" className="text-[#52525B]">
                  目标成品高度
                </label>
                <span className="font-mono tabular-nums font-medium text-[#2E4A8F]">
                  {heightCm} cm
                </span>
              </div>
              <input
                id="height-slider"
                type="range"
                min={7}
                max={22}
                step={0.5}
                value={heightCm}
                onChange={(e) => onHeightChange(Number(e.target.value))}
                className="accent-[#2E4A8F] cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#52525B]">钩织方向</span>
              <div className="inline-flex p-0.5 bg-[#EFEFEA] rounded-md">
                <button
                  type="button"
                  onClick={() => onDirectionChange('bottom-up')}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    direction === 'bottom-up' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                  }`}
                >
                  自下而上
                </button>
                <button
                  type="button"
                  onClick={() => onDirectionChange('top-down')}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    direction === 'top-down' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                  }`}
                >
                  自上而下
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#52525B]">圈接方式</span>
              <div className="inline-flex p-0.5 bg-[#EFEFEA] rounded-md">
                <button
                  type="button"
                  data-testid="join-mode-spiral"
                  onClick={() => onRoundJoinModeChange('spiral')}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    roundJoinMode === 'spiral' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                  }`}
                >
                  连续螺旋
                </button>
                <button
                  type="button"
                  data-testid="join-mode-joined"
                  onClick={() => onRoundJoinModeChange('joined')}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    roundJoinMode === 'joined' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                  }`}
                >
                  引拔立起
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <label className="flex items-center justify-between text-xs text-[#3F3F46] cursor-pointer">
                <span>错位加减针（消除六边棱角）</span>
                <input
                  type="checkbox"
                  checked={staggered}
                  onChange={onToggleStaggered}
                  className="accent-[#2E4A8F] w-4 h-4 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between text-xs text-[#3F3F46] cursor-pointer">
                <span>顶部留口（花瓶 / 收纳杯模式）</span>
                <input
                  type="checkbox"
                  checked={openTop}
                  onChange={onToggleOpenTop}
                  className="accent-[#2E4A8F] w-4 h-4 rounded cursor-pointer"
                />
              </label>
            </div>
          </div>
        </aside>

        {/* Column 2: Dominant 3D Yarn & Interactive 3D Topology Viewport Anchor */}
        <section className="lg:sticky lg:top-16 flex flex-col min-w-0">
          {focusFollowOpen ? (
            <div className="w-full h-[560px] lg:h-[calc(100vh-148px)] lg:min-h-[560px] lg:max-h-[720px] rounded-2xl bg-[#F4F4F0] border border-[#E2E2DC] flex items-center justify-center text-xs text-[#71717A]">
              正在专注跟钩模式中查看 3D 预览
            </div>
          ) : (
            <CrochetViewport3D
              pattern={pattern}
              pbdSimulation={pbdSimulation}
              physicsRelaxed={physicsRelaxed}
              onTogglePhysicsRelaxed={onTogglePhysicsRelaxed}
              activeRound={activeRound}
              onActiveRoundChange={onActiveRoundChange}
              highlightStitchTypes={highlightStitchTypes}
              onToggleHighlightStitchTypes={() => setHighlightStitchTypes((v) => !v)}
              viewMode={viewportMode}
              onViewModeChange={(mode) => {
                setViewportMode(mode);
                if (mode === 'topology3d') setRightTab('dag');
              }}
              selectedLoopId={selectedLoopId}
              onSelectLoopId={handleSelectLoopFrom3D}
              followAlongFocus={followAlongFocus}
            />
          )}
        </section>

        {/* Column 3: Synchronized Pattern Instructions, Circular Chart, Topology & Follow-Along */}
        <section className="bg-white border border-[#E2E2DC] rounded-xl p-4 flex flex-col gap-3.5 lg:h-[calc(100vh-148px)] lg:min-h-[560px] lg:max-h-[720px] min-w-0">
          {/* Output View Tabs + CN/US Notation Switch */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#ECECE6]">
            <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-lg">
              <button
                type="button"
                onClick={() => handleSwitchRightTab('text')}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'text' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                <span>图解</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchRightTab('chart')}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'chart' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>符号</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchRightTab('dag')}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'dag' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>拓扑</span>
              </button>
              <button
                type="button"
                data-testid="tab-follow-along"
                onClick={() => handleSwitchRightTab('follow')}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'follow' ? 'bg-white text-[#2E4A8F] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>跟钩</span>
              </button>
            </div>

            {rightTab === 'text' && (
              <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md">
                <button
                  type="button"
                  onClick={() => onNotationChange('cn')}
                  className={`px-2 py-1 rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                    notation === 'cn' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                  }`}
                >
                  中文
                </button>
                <button
                  type="button"
                  onClick={() => onNotationChange('us')}
                  className={`px-2 py-1 rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                    notation === 'us' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                  }`}
                >
                  US
                </button>
              </div>
            )}
          </div>

          {/* L4 Collapsible Craft Audit Bar (hidden in focused Follow-Along mode to maximize counter workspace) */}
          {rightTab !== 'follow' && (() => {
            const audit = pattern.craftAudit;
            const issues = audit?.issues ?? [];
            const hasWarnings = issues.some((i) => i.severity === 'warning');
            return (
              <div
                data-testid="craft-audit-bar"
                className={`rounded-lg border px-3 py-2 text-xs flex flex-col gap-1.5 ${
                  issues.length === 0
                    ? 'bg-[#F4F8F6] border-[#CFE2D8] text-[#2F5D4B]'
                    : hasWarnings
                      ? 'bg-[#FDF8EE] border-[#EBD5A7] text-[#7D4E15]'
                      : 'bg-[#F5F7FA] border-[#D8E0EE] text-[#2E4A8F]'
                }`}
              >
                <button
                  type="button"
                  data-testid="craft-audit-toggle"
                  onClick={() => issues.length > 0 && setAuditExpanded((v) => !v)}
                  className={`w-full flex items-center justify-between gap-2 text-left ${
                    issues.length > 0 ? 'cursor-pointer' : 'cursor-default'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {issues.length === 0 ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#3E6B5C]" />
                    ) : (
                      <AlertTriangle
                        className={`w-3.5 h-3.5 shrink-0 ${
                          hasWarnings ? 'text-[#B86B22]' : 'text-[#2E4A8F]'
                        }`}
                      />
                    )}
                    <span>{audit?.summary ?? '工艺自检通过'}</span>
                  </span>
                  {issues.length > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-[11px] opacity-80 shrink-0">
                      <span>{auditExpanded ? '收起' : '查看'}</span>
                      {auditExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </span>
                  )}
                </button>

                {auditExpanded && issues.length > 0 && (
                  <div className="pt-1.5 border-t border-current/15 flex flex-col gap-2 max-h-40 overflow-y-auto pr-0.5">
                    {issues.map((issue) => (
                      <div key={issue.id} className="flex flex-col gap-1 text-[11px] leading-snug">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#18181B]">{issue.title}</span>
                          {issue.roundNumbers.length > 0 && (
                            <button
                              type="button"
                              onClick={() => onActiveRoundChange(issue.roundNumbers[0])}
                              className="font-mono text-[#2E4A8F] hover:underline shrink-0"
                            >
                              定位 R{issue.roundNumbers[0]}
                            </button>
                          )}
                        </div>
                        <p className="text-[#52525B]">{issue.detail}</p>
                        {issue.quickFixKind && issue.quickFixLabel && (
                          <div>
                            <button
                              type="button"
                              data-testid={`craft-fix-${issue.code}`}
                              onClick={() => onApplyCraftQuickFix(issue)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#2E4A8F]/35 text-[#2E4A8F] font-medium hover:bg-[#2E4A8F]/8 transition-colors"
                            >
                              <Wrench className="w-3 h-3" />
                              <span>{issue.quickFixLabel}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {rightTab !== 'follow' &&
            pattern.csn.block2_structures.branches &&
            pattern.csn.block2_structures.branches.length > 1 && (() => {
              const splitMergeEvents = (pattern.csn.block2_structures.events ?? []).filter(
                (ev) => ev.kind === 'split' || ev.kind === 'merge',
              );
              const execPlan = pattern.executionPlan ?? pattern.csn.executionPlan;
              const cutTransitions = (execPlan?.transitions ?? []).filter((t) => t.requiresYarnCut);
              return (
                <div
                  className="rounded-lg bg-[#F5F7FA] border border-[#D8E0EE] px-3 py-2 text-xs text-[#27272A] flex flex-col gap-1.5"
                  data-testid="reeb-branch-summary"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                      <span className="font-semibold text-[#2E4A8F]">
                        分叉结构 ({pattern.csn.block2_structures.branches.length})
                      </span>
                      {pattern.csn.block2_structures.branches.map((br) => {
                        const real = pattern.csn.block1_metadata.branchRealizability?.find(
                          (item) => item.branchId === br.id,
                        );
                        const titleText = real
                          ? `${br.label}：平均周长 ${real.meanPerimeterCm}cm（约 ${real.estimatedMeanStitches} 针），长约 ${real.physicalLengthCm}cm`
                          : `${br.label} ${br.roundCount} 圈`;
                        return (
                          <span
                            key={br.id}
                            title={titleText}
                            className="inline-flex items-center gap-1 text-[#3F3F46]"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: br.color }}
                            />
                            <span>
                              {br.label} {br.roundCount}圈
                              {real?.status === 'very_narrow' ? (
                                <span className="ml-0.5 text-[#B86B22] font-sans font-medium">
                                  ·偏细
                                </span>
                              ) : real?.status === 'tight' ? (
                                <span className="ml-0.5 text-[#71717A] font-sans">·偏紧</span>
                              ) : null}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                    {(splitMergeEvents.some((ev) => ev.actionDetail) || cutTransitions.length > 0) && (
                      <button
                        type="button"
                        data-testid="branch-steps-toggle"
                        onClick={() => setBranchStepsExpanded((v) => !v)}
                        className="text-[11px] text-[#2E4A8F] hover:underline shrink-0 whitespace-nowrap"
                      >
                        {branchStepsExpanded ? '收起步骤' : '衔接步骤'}
                      </button>
                    )}
                  </div>

                  {execPlan && execPlan.segments.length > 1 && (
                    <div
                      data-testid="execution-plan-summary"
                      data-segments={execPlan.segments.length}
                      data-interleaved={execPlan.metrics.interleavedBranchCount}
                      data-cuts={execPlan.metrics.yarnCutCount}
                      className="pt-1 border-t border-[#E2E8F2] flex flex-col gap-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px]">
                        <span className="font-medium text-[#2E4A8F]">连续执行顺序（零交替）</span>
                        <span className="font-mono text-[#52525B] tabular-nums">
                          {execPlan.segments.length} 段 · 断线 {execPlan.metrics.yarnCutCount} 次
                          {execPlan.metrics.reattachCount > 0
                            ? ` · 接线 ${execPlan.metrics.reattachCount} 次`
                            : ''}
                          {execPlan.metrics.maxHeldLiveLoops > 0
                            ? ` · 暂存 ${execPlan.metrics.maxHeldLiveLoops} 针`
                            : ''}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 font-mono text-[11px] text-[#27272A] tabular-nums">
                        {execPlan.segments.map((seg, idx) => {
                          const nextTrans = execPlan.transitions.find(
                            (t) => t.fromSegmentIndex === seg.segmentIndex,
                          );
                          return (
                            <React.Fragment key={`${seg.branchId}-${seg.segmentIndex}`}>
                              <button
                                type="button"
                                onClick={() => onActiveRoundChange(seg.startRound)}
                                title={seg.summary}
                                className="px-1.5 py-0.5 rounded bg-white border border-[#D8E0EE] hover:border-[#2E4A8F] text-[#18181B] transition-colors whitespace-nowrap"
                              >
                                {seg.branchLabel} R{seg.startRound}–{seg.endRound}
                              </button>
                              {idx < execPlan.segments.length - 1 && (
                                <span
                                  className={
                                    nextTrans?.requiresYarnCut
                                      ? 'text-[#B86B22] font-sans text-[10px] font-medium px-0.5 whitespace-nowrap'
                                      : 'text-[#71717A] px-0.5'
                                  }
                                  title={nextTrans?.instructionCn}
                                >
                                  {nextTrans?.requiresYarnCut
                                    ? nextTrans.holdsLiveLoops
                                      ? '→ 暂存断线 →'
                                      : '→ 断线 →'
                                    : '→'}
                                </span>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {splitMergeEvents.length > 0 && !branchStepsExpanded && (
                    <div className="text-[11px] text-[#52525B] leading-snug">
                      {splitMergeEvents[0].actionDetail ?? splitMergeEvents[0].note}
                    </div>
                  )}

                  {branchStepsExpanded && (splitMergeEvents.length > 0 || cutTransitions.length > 0) && (
                    <div className="pt-1 border-t border-[#D8E0EE] flex flex-col gap-1.5 text-[11px] text-[#3F3F46] leading-snug max-h-36 overflow-y-auto pr-1">
                      {cutTransitions.map((tr) => (
                        <div key={tr.id}>
                          <span className="font-mono font-semibold text-[#B86B22] mr-1">
                            R{tr.beforeRound} 前
                          </span>
                          <span>{tr.instructionCn}</span>
                        </div>
                      ))}
                      {splitMergeEvents.map((ev, i) => (
                        <div key={`${ev.kind}-${ev.roundNumber}-${i}`}>
                          <span className="font-mono font-semibold text-[#2E4A8F] mr-1">
                            R{ev.roundNumber}
                          </span>
                          <span>{ev.actionDetail ?? ev.note}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

          {rightTab === 'text' ? (
            <div className="flex flex-col gap-3 flex-1 min-h-0">
              <div className="flex items-center justify-between text-xs text-[#71717A]">
                <span>点击任意一圈可在 3D 视图中逐圈定位</span>
                <span className="font-mono">
                  {notation === 'cn' ? 'X短针 · V加针 · A减针' : 'sc · inc · dec'}
                </span>
              </div>

              <div
                className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#F0F0EA] pr-1"
                data-testid="round-pattern-list"
              >
                {pattern.rounds.map((rd) => {
                  const isCurrent = rd.roundNumber === activeRound;
                  const cInfo = roundColorInfoMap.get(rd.roundNumber);
                  const swatchColor = cInfo?.dominantColor ?? getRoundDominantYarnColor(rd);
                  const colorChanged = Boolean(
                    cInfo?.roundStartChange || (cInfo?.intraRoundChanges.length ?? 0) > 0,
                  );

                  return (
                    <button
                      key={rd.roundNumber}
                      type="button"
                      onClick={() => onActiveRoundChange(rd.roundNumber)}
                      className={`w-full text-left py-2.5 px-2.5 rounded-md transition-colors flex flex-col gap-1 ${
                        isCurrent ? 'bg-[#2E4A8F]/8' : 'hover:bg-[#F7F7F5]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-3 h-3 rounded-xs border border-black/15 shrink-0"
                            style={{ backgroundColor: swatchColor }}
                          />
                          <span className="text-xs font-mono font-semibold text-[#18181B] tabular-nums">
                            R{rd.roundNumber}
                          </span>
                          {rd.anchor && rd.anchor !== 'both' && (
                            <span
                              className={`text-[11px] font-mono font-semibold ${
                                rd.anchor === 'BLO' ? 'text-[#2E4A8F]' : 'text-[#B86B22]'
                              }`}
                            >
                              {rd.anchor}
                            </span>
                          )}
                          {colorChanged && (
                            <span className="text-[11px] font-medium text-[#2E4A8F]">换色</span>
                          )}
                          {rd.curvatureWarning && (
                            <span className="text-[11px] font-medium text-[#B86B22]">曲率平滑</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#71717A]">
                          {rd.incCount > 0 && (
                            <span className="text-[#3E6B5C]">+{rd.incCount}V</span>
                          )}
                          {rd.decCount > 0 && (
                            <span className="text-[#B86B22]">-{rd.decCount}A</span>
                          )}
                          <span>{rd.stitchCount} 针</span>
                        </div>
                      </div>
                      <div className="text-xs font-mono text-[#27272A] leading-relaxed pl-5">
                        {notation === 'cn' ? rd.cnText : rd.usText}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Yarn Color Usage & Accent Notes */}
              <div className="pt-3 border-t border-[#ECECE6] flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#52525B]">
                  <span className="font-medium text-[#18181B]">分色线量：</span>
                  {pattern.colorSummary.map((cs) => (
                    <span key={cs.color} className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <span
                        className="w-2.5 h-2.5 rounded-xs border border-black/15"
                        style={{ backgroundColor: cs.color }}
                      />
                      <span>{cs.meters}m</span>
                    </span>
                  ))}
                </div>

                {pattern.accents.some((a) => a.crochetNote) && (
                  <div className="text-xs text-[#52525B] bg-[#FAFAF8] border border-[#EAEAE4] rounded-lg px-3 py-2 space-y-1">
                    {pattern.accents
                      .filter((a) => a.crochetNote)
                      .map((a) => (
                        <p key={a.id} className="leading-relaxed">
                          {a.crochetNote}
                        </p>
                      ))}
                  </div>
                )}
              </div>
            </div>
          ) : rightTab === 'chart' ? (
            <CircularSymbolChart
              pattern={pattern}
              activeRound={activeRound}
              selectedLoopId={selectedLoopId}
              onSelectRound={onActiveRoundChange}
              onSelectLoopId={(loopId, roundNumber) => {
                setSelectedLoopId(loopId);
                onActiveRoundChange(roundNumber);
              }}
            />
          ) : rightTab === 'follow' ? (
            <FollowAlongPanel
              pattern={pattern}
              notation={notation}
              onNotationChange={onNotationChange}
              progress={cleanFollowProgress}
              onProgressChange={onFollowAlongProgressChange}
              onSyncActiveRound={onActiveRoundChange}
              granularity={followGranularity}
              onGranularityChange={setFollowGranularity}
              onOpenFocusMode={() => setFocusFollowOpen(true)}
              onResetProgress={onResetFollowProgress}
              onRestorePreviousDesign={onRestorePreConflictDesign}
              onExportOldProject={onExportPreConflictProject}
              canRestorePreviousDesign={canRestorePreConflictDesign}
              suppressKeyboardShortcuts={focusFollowOpen}
            />
          ) : (
            <TopologyGraphView
              pattern={pattern}
              activeRound={activeRound}
              onSelectRound={onActiveRoundChange}
              selectedLoopId={selectedLoopId}
              onSelectLoopId={(loopId) => setSelectedLoopId(loopId)}
              carrierOverrides={carrierOverrides}
              stitchOverrides={stitchOverrides}
              anchorOverrides={anchorOverrides}
              onSetLoopColor={onSetLoopColor}
              onSetLoopHeightOp={onSetLoopHeightOp}
              onSetLoopAnchor={onSetLoopAnchor}
              onBatchRoundColor={onBatchRoundColor}
              onBatchRoundHeightOp={onBatchRoundHeightOp}
              onBatchRoundAnchor={onBatchRoundAnchor}
              onClearAllOverrides={onClearAllOverrides}
            />
          )}
        </section>
      </div>

      {focusFollowOpen && (
        <FocusFollowAlongView
          pattern={pattern}
          pbdSimulation={pbdSimulation}
          physicsRelaxed={physicsRelaxed}
          onTogglePhysicsRelaxed={onTogglePhysicsRelaxed}
          notation={notation}
          onNotationChange={onNotationChange}
          progress={cleanFollowProgress}
          onProgressChange={onFollowAlongProgressChange}
          granularity={followGranularity}
          onGranularityChange={setFollowGranularity}
          onSyncActiveRound={onActiveRoundChange}
          onClose={() => setFocusFollowOpen(false)}
          onResetProgress={onResetFollowProgress}
          onRestorePreviousDesign={onRestorePreConflictDesign}
          onExportOldProject={onExportPreConflictProject}
          canRestorePreviousDesign={canRestorePreConflictDesign}
        />
      )}
    </div>
  );
};
