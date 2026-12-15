import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { ExportModal } from './components/ExportModal';
import { ImageToCrochetStudio } from './components/ImageToCrochetStudio';
import { ResearchAtlasView } from './components/ResearchAtlasView';
import { Studio3DWorkspace } from './components/Studio3DWorkspace';
import {
  compileCrochetPattern,
  compileParsedMesh,
  profileToCrossSections,
} from './core/crochetEngine';
import { compileMeshGeodesicReeb } from './core/geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles, parseStlTriangles } from './core/meshParser';
import { relaxCrochetPatternPBD } from './core/pbdPhysics';
import { buildSampleObjMesh, PRESET_MODELS, YARN_GAUGES } from './core/presets';
import { BENCHMARK_MESHES } from './core/sampleMeshes';
import type {
  AIProfileAnalysis,
  GrowthDirection,
  NotationStandard,
  ParsedMeshSummary,
  ProfileControlPoint,
  StitchHeightOp,
  YarnGauge,
} from './core/types';

type ActiveTab = 'studio3d' | 'image' | 'research';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio3d');
  const [exportOpen, setExportOpen] = useState(false);

  // Core 3D crochet pattern state
  const [sourceKind, setSourceKind] = useState<'preset' | 'mesh' | 'ai'>('preset');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(PRESET_MODELS[0].id);
  const [editableProfile, setEditableProfile] = useState<ProfileControlPoint[]>(
    PRESET_MODELS[0].profile,
  );
  const [customTitle, setCustomTitle] = useState<string>(PRESET_MODELS[0].name);
  const [customSubtitle, setCustomSubtitle] = useState<string>(
    `${PRESET_MODELS[0].englishName} · ${PRESET_MODELS[0].category}`,
  );
  const [openTop, setOpenTop] = useState<boolean>(Boolean(PRESET_MODELS[0].openTop));

  const [parsedMesh, setParsedMesh] = useState<ParsedMeshSummary | null>(null);
  const [meshColor, setMeshColor] = useState<string>('#3B5582');
  const [meshError, setMeshError] = useState<string | null>(null);

  const [gauge, setGauge] = useState<YarnGauge>(YARN_GAUGES[1]);
  const [heightCm, setHeightCm] = useState<number>(PRESET_MODELS[0].heightCm);
  const [staggered, setStaggered] = useState<boolean>(true);
  const [direction, setDirection] = useState<GrowthDirection>('bottom-up');
  const [notation, setNotation] = useState<NotationStandard>('cn');
  const [carrierOverrides, setCarrierOverrides] = useState<Record<number, string>>({});
  const [stitchOverrides, setStitchOverrides] = useState<Record<number, StitchHeightOp>>({});
  const [physicsRelaxed, setPhysicsRelaxed] = useState<boolean>(false);
  const [selectedBenchmarkId, setSelectedBenchmarkId] = useState<string | null>(null);

  const resetOverrides = () => {
    setCarrierOverrides({});
    setStitchOverrides({});
  };

  // Compile pattern reactively via pure engine (geodesic Reeb Graph for real 3D meshes!)
  const pattern = useMemo(() => {
    if (sourceKind === 'mesh' && parsedMesh) {
      const reebResult = compileMeshGeodesicReeb(
        parsedMesh,
        gauge,
        heightCm,
        staggered,
        direction,
        meshColor,
        openTop,
        carrierOverrides,
        stitchOverrides,
      );
      if (reebResult) return reebResult;
      return compileParsedMesh(
        parsedMesh,
        gauge,
        heightCm,
        staggered,
        direction,
        meshColor,
        openTop,
        carrierOverrides,
        stitchOverrides,
      );
    }
    const presetMatch = sourceKind === 'preset'
      ? PRESET_MODELS.find((p) => p.id === selectedPresetId)
      : undefined;
    const sections = profileToCrossSections(editableProfile, heightCm, 84);
    return compileCrochetPattern({
      title: presetMatch ? presetMatch.name : customTitle,
      subtitle: presetMatch ? `${presetMatch.englishName} · ${presetMatch.category}` : customSubtitle,
      sections,
      heightCm,
      gauge,
      staggered,
      direction,
      openTop,
      accents: presetMatch ? presetMatch.accents : [],
      carrierOverrides,
      stitchOverrides,
    });
  }, [
    sourceKind,
    parsedMesh,
    selectedPresetId,
    editableProfile,
    customTitle,
    customSubtitle,
    gauge,
    heightCm,
    staggered,
    direction,
    meshColor,
    openTop,
    carrierOverrides,
    stitchOverrides,
  ]);

  const pbdSimulation = useMemo(
    () => (physicsRelaxed ? relaxCrochetPatternPBD(pattern, 85) : null),
    [pattern, physicsRelaxed],
  );

  const [activeRound, setActiveRound] = useState<number>(pattern.rounds.length);
  const clampedActiveRound = Math.max(1, Math.min(activeRound, pattern.rounds.length));

  const handleSelectPreset = (presetId: string) => {
    const preset = PRESET_MODELS.find((p) => p.id === presetId);
    if (!preset) return;
    setSourceKind('preset');
    setSelectedPresetId(preset.id);
    setSelectedBenchmarkId(null);
    setEditableProfile(preset.profile);
    setCustomTitle(preset.name);
    setCustomSubtitle(`${preset.englishName} · ${preset.category}`);
    setHeightCm(preset.heightCm);
    setOpenTop(Boolean(preset.openTop));
    setMeshError(null);
    resetOverrides();
    // Reset scrubber to full view so newly chosen preset is fully visible
    setActiveRound(999);
  };

  const handleUploadMeshFile = async (file: File) => {
    setMeshError(null);
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.obj')) {
        const text = await file.text();
        const { vertices, triangles } = parseObjTriangles(text);
        const summary = analyzeMeshForCrochet(file.name, 'obj', vertices, triangles, heightCm, meshColor);
        setParsedMesh(summary);
        setSourceKind('mesh');
        resetOverrides();
        setActiveRound(999);
      } else if (lower.endsWith('.stl')) {
        const buffer = await file.arrayBuffer();
        const { vertices, triangles } = parseStlTriangles(buffer);
        const summary = analyzeMeshForCrochet(file.name, 'stl', vertices, triangles, heightCm, meshColor);
        setParsedMesh(summary);
        setSourceKind('mesh');
        resetOverrides();
        setActiveRound(999);
      } else {
        setMeshError('暂仅支持 .obj 或 .stl 三角网格文件。');
      }
    } catch (err) {
      setMeshError(err instanceof Error ? err.message : '解析网格文件失败。');
    }
  };

  const handleLoadBenchmarkMesh = (benchmarkId: string) => {
    const bm = BENCHMARK_MESHES.find((b) => b.id === benchmarkId);
    if (!bm) return;
    setMeshError(null);
    try {
      const objText = bm.buildObj();
      const { vertices, triangles } = parseObjTriangles(objText);
      const summary = analyzeMeshForCrochet(
        bm.filename,
        'obj',
        vertices,
        triangles,
        bm.heightCm,
        bm.defaultColor,
      );
      setParsedMesh(summary);
      setMeshColor(bm.defaultColor);
      setHeightCm(bm.heightCm);
      setOpenTop(bm.openTop);
      setSourceKind('mesh');
      setSelectedBenchmarkId(bm.id);
      resetOverrides();
      setActiveRound(999);
    } catch (err) {
      setMeshError(err instanceof Error ? err.message : '加载分叉测试网格失败。');
    }
  };

  const handleLoadSampleObj = () => {
    setMeshError(null);
    const objText = buildSampleObjMesh();
    const { vertices, triangles } = parseObjTriangles(objText);
    const summary = analyzeMeshForCrochet(
      'CeramicAmphora.obj',
      'obj',
      vertices,
      triangles,
      14,
      meshColor,
    );
    setParsedMesh(summary);
    setHeightCm(14);
    setOpenTop(true);
    setSourceKind('mesh');
    setSelectedBenchmarkId(null);
    resetOverrides();
    setActiveRound(999);
  };

  const handleApplyAIProfile = (analysis: AIProfileAnalysis) => {
    setSourceKind('ai');
    setEditableProfile(analysis.profile);
    setCustomTitle(analysis.title);
    setCustomSubtitle(`AI 图片解构 · ${analysis.difficulty}`);
    setHeightCm(analysis.heightCm);
    setOpenTop(analysis.openTop);
    resetOverrides();
    setActiveRound(999);
    setActiveTab('studio3d');
  };

  const handleSetLoopColor = (loopId: number, hex: string | null) => {
    setCarrierOverrides((prev) => {
      const next = { ...prev };
      if (hex === null) delete next[loopId];
      else next[loopId] = hex;
      return next;
    });
  };

  const handleSetLoopHeightOp = (loopId: number, op: StitchHeightOp) => {
    setStitchOverrides((prev) => {
      const next = { ...prev };
      if (op === 'sc') delete next[loopId];
      else next[loopId] = op;
      return next;
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F7F5] text-[#18181B]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF]/95 border-b border-[#E2E2DC]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element brand wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('studio3d');
            }}
            className="font-display text-base font-bold tracking-tight text-[#18181B] whitespace-nowrap shrink-0"
          >
            HookFlow 钩织工坊
          </a>

          {/* Zone 2: Clean single-line text navigation links */}
          <nav aria-label="主导航" className="hidden md:flex items-center gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('studio3d')}
              aria-current={activeTab === 'studio3d' ? 'page' : undefined}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'studio3d'
                  ? 'border-[#2E4A8F] text-[#18181B]'
                  : 'border-transparent text-[#646460] hover:text-[#18181B]'
              }`}
            >
              3D 转图解
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('image')}
              aria-current={activeTab === 'image' ? 'page' : undefined}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'image'
                  ? 'border-[#2E4A8F] text-[#18181B]'
                  : 'border-transparent text-[#646460] hover:text-[#18181B]'
              }`}
            >
              图片转图解
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('research')}
              aria-current={activeTab === 'research' ? 'page' : undefined}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'research'
                  ? 'border-[#2E4A8F] text-[#18181B]'
                  : 'border-transparent text-[#646460] hover:text-[#18181B]'
              }`}
            >
              调研与路线
            </button>
          </nav>

          {/* Zone 3: Single primary CTA */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2E4A8F] text-white text-xs font-medium hover:bg-[#243B73] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出图解</span>
            </button>
          </div>
        </div>

        {/* Compact mobile navigation row (stays well below 15% mobile viewport cap) */}
        <nav
          aria-label="移动端导航"
          className="md:hidden flex items-center justify-around border-t border-[#EFEFEA] bg-white px-2 h-10 text-xs font-medium"
        >
          <button
            type="button"
            onClick={() => setActiveTab('studio3d')}
            className={`px-3 py-1.5 whitespace-nowrap ${
              activeTab === 'studio3d' ? 'text-[#2E4A8F] font-semibold' : 'text-[#646460]'
            }`}
          >
            3D 转图解
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('image')}
            className={`px-3 py-1.5 whitespace-nowrap ${
              activeTab === 'image' ? 'text-[#2E4A8F] font-semibold' : 'text-[#646460]'
            }`}
          >
            图片转图解
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('research')}
            className={`px-3 py-1.5 whitespace-nowrap ${
              activeTab === 'research' ? 'text-[#2E4A8F] font-semibold' : 'text-[#646460]'
            }`}
          >
            调研与路线
          </button>
        </nav>
      </header>

      <main className="flex-1">
        {activeTab === 'studio3d' && (
          <Studio3DWorkspace
            sourceKind={sourceKind}
            selectedPresetId={selectedPresetId}
            onSelectPreset={handleSelectPreset}
            editableProfile={editableProfile}
            onChangeProfile={setEditableProfile}
            openTop={openTop}
            onToggleOpenTop={() => setOpenTop((v) => !v)}
            parsedMesh={parsedMesh}
            selectedBenchmarkId={selectedBenchmarkId}
            onLoadBenchmarkMesh={handleLoadBenchmarkMesh}
            meshColor={meshColor}
            onMeshColorChange={setMeshColor}
            onUploadMeshFile={(file) => {
              setSelectedBenchmarkId(null);
              void handleUploadMeshFile(file);
            }}
            onLoadSampleObj={handleLoadSampleObj}
            meshError={meshError}
            gauge={gauge}
            onSelectGauge={(g) => {
              setGauge(g);
              resetOverrides();
              setActiveRound(999);
            }}
            heightCm={heightCm}
            onHeightChange={(cm) => {
              setHeightCm(cm);
              resetOverrides();
            }}
            staggered={staggered}
            onToggleStaggered={() => {
              setStaggered((v) => !v);
              resetOverrides();
            }}
            direction={direction}
            onDirectionChange={(dir) => {
              setDirection(dir);
              resetOverrides();
            }}
            notation={notation}
            onNotationChange={setNotation}
            pattern={pattern}
            pbdSimulation={pbdSimulation}
            physicsRelaxed={physicsRelaxed}
            onTogglePhysicsRelaxed={() => setPhysicsRelaxed((v) => !v)}
            activeRound={clampedActiveRound}
            onActiveRoundChange={setActiveRound}
            carrierOverrides={carrierOverrides}
            stitchOverrides={stitchOverrides}
            onSetLoopColor={handleSetLoopColor}
            onSetLoopHeightOp={handleSetLoopHeightOp}
            onClearAllOverrides={resetOverrides}
          />
        )}

        {activeTab === 'image' && (
          <ImageToCrochetStudio
            notation={notation}
            onApplyAIProfileTo3D={handleApplyAIProfile}
          />
        )}

        {activeTab === 'research' && (
          <ResearchAtlasView onNavigateTab={(tab) => setActiveTab(tab)} />
        )}
      </main>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        pattern={pattern}
        notation={notation}
      />
    </div>
  );
}
