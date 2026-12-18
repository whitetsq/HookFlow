import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Layers,
  ListOrdered,
  PlayCircle,
  Sparkles,
} from 'lucide-react';
import { CircularSymbolChart } from './CircularSymbolChart';
import { CrochetViewport3D, type ViewportRenderMode } from './CrochetViewport3D';
import { FollowAlongPanel } from './FollowAlongPanel';
import { DSL_TEMPLATES } from '../core/crochetDslCompiler';
import {
  computeFollowAlongMetrics,
  createInitialFollowAlongProgress,
  sanitizeFollowAlongProgress,
} from '../core/followAlongEngine';
import { YARN_GAUGES } from '../core/presets';
import type {
  DslCompileResult,
  FollowAlongGranularity,
  FollowAlongProgress,
  NotationStandard,
  YarnGauge,
} from '../core/types';

interface PatternDslStudioProps {
  source: string;
  onChangeSource: (next: string) => void;
  selectedTemplateId: string | null;
  onSelectTemplate: (templateId: string) => void;
  gauge: YarnGauge;
  onSelectGauge: (gauge: YarnGauge) => void;
  bendingStiffness: number;
  onChangeBendingStiffness: (val: number) => void;
  enableSelfCollision: boolean;
  onToggleSelfCollision: () => void;
  notation: NotationStandard;
  onNotationChange: (std: NotationStandard) => void;
  compileResult: DslCompileResult;
}

export const PatternDslStudio: React.FC<PatternDslStudioProps> = ({
  source,
  onChangeSource,
  selectedTemplateId,
  onSelectTemplate,
  gauge,
  onSelectGauge,
  bendingStiffness,
  onChangeBendingStiffness,
  enableSelfCollision,
  onToggleSelfCollision,
  notation,
  onNotationChange,
  compileResult,
}) => {
  const [rightTab, setRightTab] = useState<'chart' | 'rounds' | 'follow'>('chart');
  const [viewportMode, setViewportMode] = useState<ViewportRenderMode>('yarn');
  const [highlightStitchTypes, setHighlightStitchTypes] = useState(false);
  const [selectedLoopId, setSelectedLoopId] = useState<number | null>(null);
  const [activeRound, setActiveRound] = useState<number>(999);
  const [syntaxHelpOpen, setSyntaxHelpOpen] = useState<boolean>(false);
  const [followGranularity, setFollowGranularity] = useState<FollowAlongGranularity>('stitch');
  const [followProgress, setFollowProgress] = useState<FollowAlongProgress>(() =>
    createInitialFollowAlongProgress(),
  );

  const pattern = compileResult.pattern;
  const physics = compileResult.physics;

  const clampedActiveRound = pattern
    ? Math.max(1, Math.min(activeRound, pattern.rounds.length))
    : 1;

  const cleanFollowProgress = useMemo(
    () => (pattern ? sanitizeFollowAlongProgress(followProgress, pattern) : followProgress),
    [followProgress, pattern],
  );

  const followAlongFocus = useMemo(() => {
    if (!pattern || rightTab !== 'follow') return null;
    return computeFollowAlongMetrics(cleanFollowProgress, pattern, notation).viewportFocus;
  }, [pattern, rightTab, cleanFollowProgress, notation]);

  const handleSelectLoop = (loopId: number) => {
    setSelectedLoopId(loopId);
    if (!pattern) return;
    const lp = pattern.csn.block2_structures.loops.find((s) => s.id === loopId);
    if (lp) setActiveRound(lp.roundIndex + 1);
  };

  return (
    <div
      className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4"
      data-testid="pattern-dsl-studio"
    >
      <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)_380px] gap-4 items-start">
        {/* ================================================================
            LEFT COLUMN: Templates + Live Pattern DSL Editor + XPBD Controls
           ================================================================ */}
        <section className="bg-white border border-[#E2E2DC] rounded-xl p-4 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="text-sm font-semibold text-[#18181B] flex items-center gap-1.5">
                <Code2 className="w-4 h-4 text-[#2E4A8F]" />
                <span>图解直编 3D (Crochet DSL)</span>
              </h1>
              <p className="text-[11px] text-[#646460] mt-0.5">
                无需 3D 模型 · 文本图解直编 Stitch-Mesh + 自由 XPBD 物理成型
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSyntaxHelpOpen((v) => !v)}
              aria-expanded={syntaxHelpOpen}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E2DC] text-[11px] font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
            >
              <BookOpen className="w-3 h-3" />
              <span>语法</span>
              {syntaxHelpOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          </div>

          {syntaxHelpOpen && (
            <div className="rounded-lg bg-[#F7F7F5] border border-[#E4E4DE] p-2.5 text-[11px] text-[#3F3F46] space-y-1.5 leading-relaxed">
              <div className="font-semibold text-[#18181B]">中/美双语 DSL 速查</div>
              <div className="font-mono text-[10.5px] space-y-0.5">
                <div>起针：MR 6X / MR 12F / ch 24</div>
                <div>基础：X(sc) T(hdc) F(dc) E(tr长长针) SL</div>
                <div>加减：V(inc) FV EV W(1→3) A(dec) M(3→1)</div>
                <div>镂空：ch 1(锁针) · sk 1(跳针) · [2F, E, 2F](贝壳)</div>
                <div>立体：FPdc/外钩F · BPdc/内钩F · X@r-2(跨圈深钩)</div>
                <div>重复：(2X, V) * 6 · 锚点：30X(BLO) · 色：@color #HEX</div>
                <div>模式：@open (平面/容器/双曲波) · @closed (闭口充棉)</div>
              </div>
            </div>
          )}

          {/* Curated Templates */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[#52525B]">精选物理与拓扑范例</span>
            <div className="grid grid-cols-2 gap-1.5" data-testid="dsl-template-list">
              {DSL_TEMPLATES.map((tpl) => {
                const active = selectedTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    data-testid={`dsl-tpl-${tpl.id}`}
                    onClick={() => {
                      onSelectTemplate(tpl.id);
                      setActiveRound(999);
                      setSelectedLoopId(null);
                      setFollowProgress(createInitialFollowAlongProgress());
                    }}
                    className={`text-left px-2.5 py-2 rounded-lg border transition-colors ${
                      active
                        ? 'border-[#2E4A8F] bg-[#2E4A8F]/6 text-[#18181B]'
                        : 'border-[#E6E6E0] bg-[#FAFAF8] text-[#3F3F46] hover:border-[#C8C8C0]'
                    }`}
                  >
                    <div className="text-xs font-medium truncate">{tpl.name}</div>
                    <div className="text-[10px] text-[#646460] truncate mt-0.5">{tpl.badge}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live DSL Source Editor */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="crochet-dsl-editor"
                className="text-[11px] font-medium text-[#52525B]"
              >
                图解源码编辑器
              </label>
              <span
                className={`text-[11px] font-mono tabular-nums ${
                  compileResult.ok ? 'text-[#2F5D4B]' : 'text-[#9B2C2C]'
                }`}
                data-testid="dsl-compile-status"
              >
                {compileResult.ok
                  ? `已编译 · ${compileResult.stats.roundCount} 圈 / ${compileResult.stats.stitchCount} 针`
                  : `${compileResult.errors.length} 处语法/拓扑错误`}
              </span>
            </div>

            <textarea
              id="crochet-dsl-editor"
              data-testid="dsl-editor-textarea"
              value={source}
              onChange={(e) => onChangeSource(e.target.value)}
              spellCheck={false}
              rows={11}
              className="w-full rounded-lg border border-[#DCDCD6] bg-[#FAFAF8] px-3 py-2.5 font-mono text-xs text-[#18181B] leading-relaxed focus:outline-none focus:border-[#2E4A8F] focus:bg-white resize-y"
              placeholder="输入中/美文钩针图解，例如：&#10;R1: MR 6X [6]&#10;R2: 6V [12]"
            />

            {/* Compile Errors & Warnings */}
            {compileResult.errors.length > 0 && (
              <div
                className="rounded-lg border border-[#E8B4B4] bg-[#FDF2F2] p-2.5 space-y-1 text-xs text-[#9B2C2C]"
                data-testid="dsl-errors-box"
                role="alert"
              >
                {compileResult.errors.map((err, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 leading-snug">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      <strong className="font-mono">L{err.line}</strong>：{err.message}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {compileResult.warnings.length > 0 && (
              <div className="rounded-lg border border-[#E7D4A8] bg-[#FDF9EE] p-2 space-y-1 text-[11px] text-[#8A5A12]">
                {compileResult.warnings.map((w, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 leading-snug">
                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>
                      <strong className="font-mono">L{w.line}</strong>：{w.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Gauge & XPBD Solver Controls */}
          <div className="pt-2 border-t border-[#ECECE6] flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="dsl-gauge-select" className="text-[11px] font-medium text-[#52525B]">
                线材与钩针规格
              </label>
              <select
                id="dsl-gauge-select"
                value={gauge.id}
                onChange={(e) => {
                  const found = YARN_GAUGES.find((g) => g.id === e.target.value);
                  if (found) onSelectGauge(found);
                }}
                className="text-xs border border-[#DCDCD6] rounded-md px-2 py-1 bg-white text-[#18181B]"
              >
                {YARN_GAUGES.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="dsl-bending-slider" className="text-[#52525B] font-medium">
                  纱线抗弯刚度 (Bending)
                </label>
                <span className="font-mono text-[#18181B] tabular-nums">
                  {Math.round(bendingStiffness * 100)}%
                </span>
              </div>
              <input
                id="dsl-bending-slider"
                type="range"
                min={0}
                max={0.8}
                step={0.05}
                value={bendingStiffness}
                onChange={(e) => onChangeBendingStiffness(parseFloat(e.target.value))}
                className="w-full accent-[#2E4A8F] h-1.5"
              />
            </div>

            <label className="flex items-center justify-between text-xs text-[#3F3F46] cursor-pointer select-none">
              <span>空间哈希防穿模 (Self-Collision)</span>
              <input
                type="checkbox"
                checked={enableSelfCollision}
                onChange={onToggleSelfCollision}
                className="accent-[#2E4A8F] w-3.5 h-3.5"
              />
            </label>
          </div>
        </section>

        {/* ================================================================
            CENTER COLUMN: Live Target-Free XPBD 3D Viewport + Metrics Strip
           ================================================================ */}
        <section className="flex flex-col gap-3 min-w-0">
          {pattern && physics ? (
            <>
              <CrochetViewport3D
                pattern={pattern}
                pbdSimulation={physics}
                physicsRelaxed={true}
                onTogglePhysicsRelaxed={() => {
                  // Free-standing DSL patterns always display converged XPBD physical geometry
                }}
                activeRound={clampedActiveRound}
                onActiveRoundChange={setActiveRound}
                highlightStitchTypes={highlightStitchTypes}
                onToggleHighlightStitchTypes={() => setHighlightStitchTypes((v) => !v)}
                viewMode={viewportMode}
                onViewModeChange={setViewportMode}
                selectedLoopId={selectedLoopId}
                onSelectLoopId={handleSelectLoop}
                followAlongFocus={followAlongFocus}
              />

              {/* Quantitative XPBD Physical & Stitch-Mesh Telemetry Bar */}
              <div
                className="bg-white border border-[#E2E2DC] rounded-xl px-4 py-3 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs"
                data-testid="dsl-xpbd-metrics"
              >
                <div>
                  <div className="text-[11px] text-[#646460]">物理边界尺寸</div>
                  <div className="font-mono font-semibold text-[#18181B] tabular-nums mt-0.5">
                    {physics.boundingBoxCm
                      ? `${physics.boundingBoxCm.width}×${physics.boundingBoxCm.height} cm`
                      : `${pattern.maxWidthCm}×${pattern.heightCm} cm`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#646460]">平均纱线应变</div>
                  <div className="font-mono font-semibold text-[#18181B] tabular-nums mt-0.5">
                    {physics.meanStrainPct ?? 0}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#646460]">外缘三维起伏</div>
                  <div
                    className="font-mono font-semibold text-[#2E4A8F] tabular-nums mt-0.5"
                    data-testid="dsl-out-of-plane-mm"
                  >
                    {physics.outOfPlaneAmplitudeMm ?? 0} mm
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#646460]">防穿模碰撞解算</div>
                  <div className="font-mono font-semibold text-[#2F5D4B] tabular-nums mt-0.5">
                    {physics.collisionResolvedCount ?? 0} 次
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#646460]">Stitch-Mesh 面片</div>
                  <div className="font-mono font-semibold text-[#18181B] tabular-nums mt-0.5">
                    {pattern.csn.block2_structures.faces.length} 片 · {physics.solveTimeMs}ms
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-white border border-[#E2E2DC] rounded-xl h-[540px] flex flex-col items-center justify-center p-8 text-center">
              <AlertTriangle className="w-8 h-8 text-[#9B2C2C] mb-3" />
              <h2 className="text-sm font-semibold text-[#18181B]">等待修复图解拓扑错误</h2>
              <p className="text-xs text-[#646460] mt-1 max-w-sm">
                请根据左侧高亮的行号提示修正针目语法或上下圈针数匹配关系，编译器将立即实时生成 3D 物理成型结果。
              </p>
            </div>
          )}
        </section>

        {/* ================================================================
            RIGHT COLUMN: Radial JIS Chart / Round Breakdown / Follow-Along
           ================================================================ */}
        <section className="bg-white border border-[#E2E2DC] rounded-xl p-4 flex flex-col gap-3 lg:h-[calc(100vh-148px)] lg:min-h-[560px] lg:max-h-[790px]">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setRightTab('chart')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'chart'
                    ? 'bg-white text-[#18181B] shadow-2xs'
                    : 'text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>符号图</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('rounds')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'rounds'
                    ? 'bg-white text-[#18181B] shadow-2xs'
                    : 'text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                <span>逐圈图解</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('follow')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'follow'
                    ? 'bg-white text-[#18181B] shadow-2xs'
                    : 'text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                <PlayCircle className="w-3.5 h-3.5" />
                <span>跟钩</span>
              </button>
            </div>

            <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md text-[11px]">
              <button
                type="button"
                onClick={() => onNotationChange('cn')}
                className={`px-2 py-1 rounded font-medium ${
                  notation === 'cn' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                中式
              </button>
              <button
                type="button"
                onClick={() => onNotationChange('us')}
                className={`px-2 py-1 rounded font-medium ${
                  notation === 'us' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
                }`}
              >
                US
              </button>
            </div>
          </div>

          {!pattern ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#71717A]">
              编译通过后将在此显示同心圆符号图、逐圈解析与跟钩伴侣。
            </div>
          ) : rightTab === 'chart' ? (
            <CircularSymbolChart
              pattern={pattern}
              activeRound={clampedActiveRound}
              selectedLoopId={selectedLoopId}
              onSelectRound={setActiveRound}
              onSelectLoopId={(loopId, rdNum) => {
                setSelectedLoopId(loopId);
                setActiveRound(rdNum);
              }}
              defaultLayout="radial"
            />
          ) : rightTab === 'rounds' ? (
            <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto pr-1">
              {/* Topology & Material Summary */}
              <div className="rounded-lg bg-[#F7F7F5] border border-[#E6E6E0] p-3 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#18181B] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#2F5D4B]" />
                    <span>Stitch-Mesh 拓扑已闭合</span>
                  </span>
                  <span className="font-mono text-[#52525B] tabular-nums">
                    约 {pattern.estimatedYarnMeters}m ({pattern.estimatedYarnGrams}g)
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#52525B] tabular-nums">
                  <span>贝壳扇形：{compileResult.stats.shellCount} 处</span>
                  <span>锁针链桥：{compileResult.stats.chainBridgeCount} 针</span>
                  <span>跳针：{compileResult.stats.skipCount} 针</span>
                  <span>预计用时：{pattern.estimatedMinutes} 分钟</span>
                </div>
                <div className="flex flex-wrap gap-2 pt-1 border-t border-[#E6E6E0]">
                  {pattern.colorSummary.map((c) => (
                    <span
                      key={c.color}
                      className="inline-flex items-center gap-1.5 text-[11px] text-[#3F3F46] font-mono"
                    >
                      <span
                        className="w-3 h-3 rounded-xs border border-black/15"
                        style={{ backgroundColor: c.color }}
                      />
                      <span>{c.stitches}针</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* Round-by-Round Table */}
              <div className="space-y-1.5">
                {pattern.rounds.map((rd) => {
                  const active = rd.roundNumber === clampedActiveRound;
                  return (
                    <button
                      key={rd.roundNumber}
                      type="button"
                      onClick={() => setActiveRound(rd.roundNumber)}
                      className={`w-full text-left px-3 py-2 rounded-lg border transition-colors ${
                        active
                          ? 'border-[#2E4A8F] bg-[#2E4A8F]/6'
                          : 'border-[#ECECE6] bg-white hover:bg-[#FAFAF8]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#18181B]">
                          <span
                            className="w-2.5 h-2.5 rounded-xs border border-black/15"
                            style={{ backgroundColor: rd.color }}
                          />
                          <span>R{rd.roundNumber}</span>
                        </span>
                        <span className="font-mono text-[11px] text-[#646460] tabular-nums">
                          {rd.stitchCount} 针
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11.5px] text-[#27272A] break-words">
                        {notation === 'cn' ? rd.cnText : rd.usText}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-auto pt-2 border-t border-[#ECECE6] text-[11px] text-[#646460] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 shrink-0 text-[#2E4A8F]" />
                <span>点击右上角「导出图解」可下载完整同心圆放射 SVG、Markdown 与 Stitch-Mesh OBJ。</span>
              </div>
            </div>
          ) : (
            <FollowAlongPanel
              pattern={pattern}
              notation={notation}
              onNotationChange={onNotationChange}
              progress={cleanFollowProgress}
              granularity={followGranularity}
              onGranularityChange={setFollowGranularity}
              onProgressChange={setFollowProgress}
              onSyncActiveRound={setActiveRound}
              onResetProgress={() => setFollowProgress(createInitialFollowAlongProgress(pattern))}
            />
          )}
        </section>
      </div>
    </div>
  );
};
