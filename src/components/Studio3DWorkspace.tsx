import React, { useRef, useState } from 'react';
import { AlertTriangle, Box, FileUp, GitBranch, Layers, ListOrdered } from 'lucide-react';
import { CircularSymbolChart } from './CircularSymbolChart';
import { CrochetViewport3D, type ViewportRenderMode } from './CrochetViewport3D';
import { SilhouetteEditor } from './SilhouetteEditor';
import { TopologyGraphView } from './TopologyGraphView';
import { PRESET_MODELS, YARN_GAUGES } from '../core/presets';
import { BENCHMARK_MESHES } from '../core/sampleMeshes';
import type {
  CrochetPatternResult,
  GrowthDirection,
  NotationStandard,
  ParsedMeshSummary,
  PBDSimulationResult,
  ProfileControlPoint,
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
  gauge: YarnGauge;
  onSelectGauge: (gauge: YarnGauge) => void;
  heightCm: number;
  onHeightChange: (cm: number) => void;
  staggered: boolean;
  onToggleStaggered: () => void;
  direction: GrowthDirection;
  onDirectionChange: (dir: GrowthDirection) => void;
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
  onSetLoopColor: (loopId: number, hex: string | null) => void;
  onSetLoopHeightOp: (loopId: number, op: StitchHeightOp) => void;
  onClearAllOverrides: () => void;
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
  gauge,
  onSelectGauge,
  heightCm,
  onHeightChange,
  staggered,
  onToggleStaggered,
  direction,
  onDirectionChange,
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
  onSetLoopColor,
  onSetLoopHeightOp,
  onClearAllOverrides,
}) => {
  const [rightTab, setRightTab] = useState<'text' | 'chart' | 'dag'>('text');
  const [viewportMode, setViewportMode] = useState<ViewportRenderMode>('yarn');
  const [selectedLoopId, setSelectedLoopId] = useState<number | null>(null);
  const [highlightStitchTypes, setHighlightStitchTypes] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSelectLoopFrom3D = (loopId: number) => {
    setSelectedLoopId(loopId);
    const targetLoop = pattern.csn.block2_structures.loops.find((l) => l.id === loopId);
    if (targetLoop) {
      onActiveRoundChange(targetLoop.roundIndex + 1);
    }
    if (viewportMode === 'topology3d') {
      setRightTab('dag');
    }
  };

  const handleSwitchRightTab = (tab: 'text' | 'chart' | 'dag') => {
    setRightTab(tab);
    if (tab === 'dag') {
      setViewportMode('topology3d');
    } else if (viewportMode === 'topology3d') {
      setViewportMode('yarn');
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-col gap-5">
      {/* Compact Workspace Summary Strip (Zero-Pill Clean Metadata) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pb-4 border-b border-[#E2E2DC]">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-[#18181B]">
            {pattern.title}
          </h1>
          <span className="text-xs text-[#646460]">{pattern.subtitle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#52525B] font-mono tabular-nums">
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
      </div>

      {/* Main 3-Column Studio Grid: Controls (3) | 3D Viewport Anchor (5) | Pattern & Chart (4) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Column 1: Input Source & Crochet Physics Parameters */}
        <aside className="lg:col-span-3 bg-white border border-[#E2E2DC] rounded-xl p-4 flex flex-col gap-4 lg:max-h-[calc(100vh-148px)] lg:overflow-y-auto">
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

          {/* 3D Mesh (.obj / .stl) Upload & Multi-Branch Geodesic Benchmark Meshes */}
          <div className="pt-4 border-t border-[#ECECE6] flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#18181B]">3D 网格测地分叉求解</h2>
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
        <section className="lg:col-span-5 lg:sticky lg:top-16 flex flex-col">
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
          />
        </section>

        {/* Column 3: Synchronized Pattern Instructions & Circular Symbol Chart */}
        <section className="lg:col-span-4 bg-white border border-[#E2E2DC] rounded-xl p-4 flex flex-col gap-3.5 lg:h-[calc(100vh-148px)] lg:min-h-[560px] lg:max-h-[720px]">
          {/* Output View Tabs + CN/US Notation Switch */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#ECECE6]">
            <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-lg">
              <button
                type="button"
                onClick={() => handleSwitchRightTab('text')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'text' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                <span>文字图解</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchRightTab('chart')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'chart' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>符号图</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchRightTab('dag')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'dag' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>拓扑图 DAG</span>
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
                  中文 X/V/A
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

          {pattern.csn.block2_structures.branches &&
            pattern.csn.block2_structures.branches.length > 1 && (
              <div
                className="rounded-lg bg-[#F5F7FA] border border-[#D8E0EE] px-3 py-2 text-xs text-[#27272A] flex flex-col gap-1"
                data-testid="reeb-branch-summary"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                  <span className="font-semibold text-[#2E4A8F]">
                    Reeb 分支 ({pattern.csn.block2_structures.branches.length})
                  </span>
                  {pattern.csn.block2_structures.branches.map((br) => (
                    <span key={br.id} className="inline-flex items-center gap-1 text-[#3F3F46]">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: br.color }}
                      />
                      <span>
                        {br.label} {br.roundCount}圈
                      </span>
                    </span>
                  ))}
                </div>
                {pattern.csn.block2_structures.events &&
                  pattern.csn.block2_structures.events.length > 0 && (
                    <div className="text-[11px] text-[#52525B] leading-snug">
                      {[...pattern.csn.block2_structures.events]
                        .sort((a, b) => (a.kind === 'crease_blo' ? 1 : 0) - (b.kind === 'crease_blo' ? 1 : 0))
                        .slice(0, 2)
                        .map((ev) => ev.note)
                        .join(' · ')}
                    </div>
                  )}
              </div>
            )}

          {pattern.warningRounds.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-[#FDF8EE] border border-[#EBD5A7] px-3 py-2 text-xs text-[#7D4E15]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B86B22]" />
              <span>
                第 {pattern.warningRounds.join('、')} 圈曲率较陡，求解器已按物理钩织倍率上限（0.5×~2×）自动平滑针数以防起皱。
              </span>
            </div>
          )}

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
                {pattern.rounds.map((rd, idx) => {
                  const isCurrent = rd.roundNumber === activeRound;
                  const prevColor = idx > 0 ? pattern.rounds[idx - 1].color : rd.color;
                  const colorChanged = idx > 0 && rd.color !== prevColor;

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
                            style={{ backgroundColor: rd.color }}
                          />
                          <span className="text-xs font-mono font-semibold text-[#18181B] tabular-nums">
                            R{rd.roundNumber}
                          </span>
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
              onSelectRound={onActiveRoundChange}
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
              onSetLoopColor={onSetLoopColor}
              onSetLoopHeightOp={onSetLoopHeightOp}
              onClearAllOverrides={onClearAllOverrides}
            />
          )}
        </section>
      </div>
    </div>
  );
};
