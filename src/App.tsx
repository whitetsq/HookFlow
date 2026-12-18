import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ExportModal } from './components/ExportModal';
import { ImageToCrochetStudio } from './components/ImageToCrochetStudio';
import { PatternDslStudio } from './components/PatternDslStudio';
import { ResearchAtlasView } from './components/ResearchAtlasView';
import { Studio3DWorkspace } from './components/Studio3DWorkspace';
import { compileCrochetDsl, DSL_TEMPLATES } from './core/crochetDslCompiler';
import {
  applyAnchorOverride,
  applyHeightOpOverride,
  compileCrochetPattern,
  compileParsedMesh,
  getMirroredStitchId,
  migrateOverridesByLocator,
  profileToCrossSections,
} from './core/crochetEngine';
import {
  bindProgressToPattern,
  computeDesignFingerprint,
  createInitialFollowAlongProgress,
  evaluateFollowAlongCompatibility,
  hasActiveFollowAlongWork,
} from './core/followAlongEngine';
import { compileMeshGeodesicReeb } from './core/geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles, parseStlTriangles } from './core/meshParser';
import { relaxCrochetPatternPBD } from './core/pbdPhysics';
import { buildSampleObjMesh, PRESET_MODELS, YARN_GAUGES } from './core/presets';
import {
  buildMeshGeometrySource,
  loadAutosavedProject,
  parseProjectFile,
  reconstructMeshFromGeometrySource,
  saveAutosavedProject,
  serializeProjectFile,
  type HookFlowProjectSnapshot,
} from './core/projectPersistence';
import { BENCHMARK_MESHES } from './core/sampleMeshes';
import { BUILTIN_TAPESTRY_MOTIFS } from './core/tapestryEngine';
import type {
  AIProfileAnalysis,
  CraftAuditIssue,
  FollowAlongProgress,
  GrowthDirection,
  NotationStandard,
  ParsedMeshSummary,
  ProfileControlPoint,
  RoundJoinMode,
  StitchAnchor,
  StitchHeightOp,
  TapestryPattern,
  YarnGauge,
} from './core/types';

type ActiveTab = 'studio3d' | 'dsl' | 'image' | 'research';

function buildBenchmarkMeshSummary(benchmarkId: string): ParsedMeshSummary | null {
  const bm = BENCHMARK_MESHES.find((b) => b.id === benchmarkId);
  if (!bm) return null;
  try {
    const objText = bm.buildObj();
    const { vertices, triangles } = parseObjTriangles(objText);
    return analyzeMeshForCrochet(
      bm.filename,
      'obj',
      vertices,
      triangles,
      bm.heightCm,
      bm.defaultColor,
    );
  } catch {
    return null;
  }
}

function getDefaultSnapshot(): HookFlowProjectSnapshot {
  const first = PRESET_MODELS[0];
  return {
    sourceKind: 'preset',
    selectedPresetId: first.id,
    selectedBenchmarkId: null,
    editableProfile: first.profile.map((p) => ({ ...p })),
    customTitle: first.name,
    customSubtitle: `${first.englishName} · ${first.category}`,
    openTop: Boolean(first.openTop),
    meshColor: '#3B5582',
    gaugeId: YARN_GAUGES[1].id,
    heightCm: first.heightCm,
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'spiral',
    notation: 'cn',
    carrierOverrides: {},
    stitchOverrides: {},
    anchorOverrides: {},
    followAlongProgress: createInitialFollowAlongProgress(),
    useHeatAutoSeed: false,
  };
}

function cloneSnapshot(s: HookFlowProjectSnapshot): HookFlowProjectSnapshot {
  return {
    ...s,
    geometrySource:
      s.geometrySource?.kind === 'mesh'
        ? {
            ...s.geometrySource,
            vertices: [...s.geometrySource.vertices],
            triangles: [...s.geometrySource.triangles],
          }
        : s.geometrySource?.kind === 'profile'
          ? {
              kind: 'profile',
              profile: s.geometrySource.profile.map((p) => ({ ...p })),
            }
          : s.geometrySource
            ? { ...s.geometrySource }
            : undefined,
    editableProfile: s.editableProfile.map((p) => ({ ...p })),
    carrierOverrides: { ...s.carrierOverrides },
    stitchOverrides: { ...s.stitchOverrides },
    anchorOverrides: { ...(s.anchorOverrides ?? {}) },
    followAlongProgress: s.followAlongProgress
      ? {
          ...s.followAlongProgress,
          completedRounds: [...s.followAlongProgress.completedRounds],
          acknowledgedEvents: [...s.followAlongProgress.acknowledgedEvents],
          workCursor: s.followAlongProgress.workCursor
            ? { ...s.followAlongProgress.workCursor }
            : undefined,
          viewCursor: s.followAlongProgress.viewCursor
            ? { ...s.followAlongProgress.viewCursor }
            : s.followAlongProgress.viewCursor,
          acknowledgedEventIds: s.followAlongProgress.acknowledgedEventIds
            ? [...s.followAlongProgress.acknowledgedEventIds]
            : undefined,
          skippedEventIds: s.followAlongProgress.skippedEventIds
            ? [...s.followAlongProgress.skippedEventIds]
            : undefined,
          roundFingerprints: s.followAlongProgress.roundFingerprints
            ? [...s.followAlongProgress.roundFingerprints]
            : undefined,
        }
      : undefined,
  };
}

function resolveMeshForSnapshot(snap: HookFlowProjectSnapshot): ParsedMeshSummary | null {
  if (snap.sourceKind !== 'mesh') return null;
  if (snap.geometrySource?.kind === 'mesh') {
    const restored = reconstructMeshFromGeometrySource(
      snap.geometrySource,
      snap.heightCm,
      snap.meshColor,
    );
    if (restored) return restored;
  }
  const bmId =
    snap.selectedBenchmarkId ??
    (snap.geometrySource?.kind === 'benchmark' ? snap.geometrySource.benchmarkId : null);
  if (bmId) {
    return buildBenchmarkMeshSummary(bmId);
  }
  return null;
}

export default function App() {
  const initialBootstrap = useMemo(() => {
    const saved = typeof window !== 'undefined' ? loadAutosavedProject() : null;
    if (!saved) {
      return { snap: getDefaultSnapshot(), mesh: null as ParsedMeshSummary | null };
    }
    if (saved.sourceKind === 'mesh') {
      const rehydrated = resolveMeshForSnapshot(saved);
      if (rehydrated) {
        return { snap: saved, mesh: rehydrated };
      }
      // Autosave entry missing mesh geometry (e.g., older storage format): fall back cleanly to default preset
      return {
        snap: getDefaultSnapshot(),
        mesh: null as ParsedMeshSummary | null,
      };
    }
    return { snap: saved, mesh: null as ParsedMeshSummary | null };
  }, []);

  const [activeTab, setActiveTab] = useState<ActiveTab>('studio3d');
  const [exportOpen, setExportOpen] = useState(false);

  // Active Tapestry Pattern (synced with ImageToCrochetStudio so top-right Export works contextually)
  const [tapestryPattern, setTapestryPattern] = useState<TapestryPattern>(
    BUILTIN_TAPESTRY_MOTIFS[0].pattern,
  );

  // M4.0 CrochetPARADE-grade Pattern DSL Studio state
  const [dslTemplateId, setDslTemplateId] = useState<string | null>(DSL_TEMPLATES[0].id);
  const [dslSource, setDslSource] = useState<string>(DSL_TEMPLATES[0].source);
  const [dslBending, setDslBending] = useState<number>(0.34);
  const [dslSelfCollision, setDslSelfCollision] = useState<boolean>(true);

  // Core 3D crochet pattern state
  const [sourceKind, setSourceKind] = useState<'preset' | 'mesh' | 'ai'>(
    initialBootstrap.snap.sourceKind,
  );
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    initialBootstrap.snap.selectedPresetId,
  );
  const [editableProfile, setEditableProfile] = useState<ProfileControlPoint[]>(
    initialBootstrap.snap.editableProfile,
  );
  const [customTitle, setCustomTitle] = useState<string>(initialBootstrap.snap.customTitle);
  const [customSubtitle, setCustomSubtitle] = useState<string>(
    initialBootstrap.snap.customSubtitle,
  );
  const [openTop, setOpenTop] = useState<boolean>(initialBootstrap.snap.openTop);

  const [parsedMesh, setParsedMesh] = useState<ParsedMeshSummary | null>(initialBootstrap.mesh);
  const [meshColor, setMeshColor] = useState<string>(initialBootstrap.snap.meshColor);
  const [meshError, setMeshError] = useState<string | null>(null);

  const [gauge, setGauge] = useState<YarnGauge>(
    () => YARN_GAUGES.find((g) => g.id === initialBootstrap.snap.gaugeId) ?? YARN_GAUGES[1],
  );
  const [heightCm, setHeightCm] = useState<number>(initialBootstrap.snap.heightCm);
  const [staggered, setStaggered] = useState<boolean>(initialBootstrap.snap.staggered);
  const [direction, setDirection] = useState<GrowthDirection>(initialBootstrap.snap.direction);
  const [roundJoinMode, setRoundJoinMode] = useState<RoundJoinMode>(
    initialBootstrap.snap.roundJoinMode ?? 'spiral',
  );
  const [notation, setNotation] = useState<NotationStandard>(initialBootstrap.snap.notation);
  const [carrierOverrides, setCarrierOverrides] = useState<Record<number, string>>(
    initialBootstrap.snap.carrierOverrides,
  );
  const [stitchOverrides, setStitchOverrides] = useState<Record<number, StitchHeightOp>>(
    initialBootstrap.snap.stitchOverrides,
  );
  const [anchorOverrides, setAnchorOverrides] = useState<Record<number, StitchAnchor>>(
    initialBootstrap.snap.anchorOverrides ?? {},
  );
  const [followAlongProgress, setFollowAlongProgress] = useState<FollowAlongProgress>(
    () => initialBootstrap.snap.followAlongProgress ?? createInitialFollowAlongProgress(),
  );
  const [physicsRelaxed, setPhysicsRelaxed] = useState<boolean>(false);
  const [selectedBenchmarkId, setSelectedBenchmarkId] = useState<string | null>(
    initialBootstrap.snap.selectedBenchmarkId,
  );
  const [useHeatAutoSeed, setUseHeatAutoSeed] = useState<boolean>(
    Boolean(initialBootstrap.snap.useHeatAutoSeed),
  );

  // Undo / Redo history & user notices
  const [undoStack, setUndoStack] = useState<HookFlowProjectSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HookFlowProjectSnapshot[]>([]);
  const [preConflictSnapshot, setPreConflictSnapshot] = useState<HookFlowProjectSnapshot | null>(
    null,
  );
  const lastCompatibleSnapshotRef = useRef<HookFlowProjectSnapshot | null>(null);
  const [workspaceNotice, setWorkspaceNotice] = useState<{
    kind: 'info' | 'warning' | 'error';
    text: string;
    canUndoAction?: boolean;
  } | null>(null);

  const currentGeometrySource = useMemo(() => {
    if (sourceKind === 'mesh') {
      if (selectedBenchmarkId) {
        return { kind: 'benchmark' as const, benchmarkId: selectedBenchmarkId };
      }
      if (parsedMesh) {
        return buildMeshGeometrySource(parsedMesh) ?? undefined;
      }
      return undefined;
    }
    if (sourceKind === 'preset') {
      return { kind: 'preset' as const, presetId: selectedPresetId };
    }
    return { kind: 'profile' as const, profile: editableProfile };
  }, [sourceKind, selectedBenchmarkId, parsedMesh, selectedPresetId, editableProfile]);

  const currentSnapshot = useMemo<HookFlowProjectSnapshot>(
    () => ({
      sourceKind,
      selectedPresetId,
      selectedBenchmarkId,
      geometrySource: currentGeometrySource,
      editableProfile,
      customTitle,
      customSubtitle,
      openTop,
      meshColor,
      gaugeId: gauge.id,
      heightCm,
      staggered,
      direction,
      roundJoinMode,
      notation,
      carrierOverrides,
      stitchOverrides,
      anchorOverrides,
      followAlongProgress,
      useHeatAutoSeed,
    }),
    [
      sourceKind,
      selectedPresetId,
      selectedBenchmarkId,
      currentGeometrySource,
      editableProfile,
      customTitle,
      customSubtitle,
      openTop,
      meshColor,
      gauge.id,
      heightCm,
      staggered,
      direction,
      roundJoinMode,
      notation,
      carrierOverrides,
      stitchOverrides,
      anchorOverrides,
      followAlongProgress,
      useHeatAutoSeed,
    ],
  );

  const snapshotRef = useRef<HookFlowProjectSnapshot>(currentSnapshot);
  snapshotRef.current = currentSnapshot;

  // Debounced localStorage autosave
  useEffect(() => {
    const timer = window.setTimeout(() => {
      saveAutosavedProject(currentSnapshot);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [currentSnapshot]);

  const pushUndoSnapshot = useCallback((snap?: HookFlowProjectSnapshot) => {
    const entry = cloneSnapshot(snap ?? snapshotRef.current);
    setUndoStack((prev) => [...prev.slice(-39), entry]);
    setRedoStack([]);
  }, []);

  const applySnapshot = useCallback((snap: HookFlowProjectSnapshot) => {
    const clean = cloneSnapshot(snap);
    let nextMesh: ParsedMeshSummary | null = null;
    if (clean.sourceKind === 'mesh') {
      nextMesh = resolveMeshForSnapshot(clean);
      if (!nextMesh) {
        throw new Error('该三维网格工程缺少可恢复的几何数据，已中止恢复以保护当前工作区。');
      }
    }
    setParsedMesh(nextMesh);
    setSourceKind(clean.sourceKind);
    setSelectedPresetId(clean.selectedPresetId);
    setSelectedBenchmarkId(clean.selectedBenchmarkId);
    setEditableProfile(clean.editableProfile);
    setCustomTitle(clean.customTitle);
    setCustomSubtitle(clean.customSubtitle);
    setOpenTop(clean.openTop);
    setMeshColor(clean.meshColor);
    const nextGauge = YARN_GAUGES.find((g) => g.id === clean.gaugeId) ?? YARN_GAUGES[1];
    setGauge(nextGauge);
    setHeightCm(clean.heightCm);
    setStaggered(clean.staggered);
    setDirection(clean.direction);
    setRoundJoinMode(clean.roundJoinMode ?? 'spiral');
    setNotation(clean.notation);
    setCarrierOverrides(clean.carrierOverrides);
    setStitchOverrides(clean.stitchOverrides);
    setAnchorOverrides(clean.anchorOverrides ?? {});
    setFollowAlongProgress(clean.followAlongProgress ?? createInitialFollowAlongProgress());
    setUseHeatAutoSeed(Boolean(clean.useHeatAutoSeed));
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setRedoStack((r) => [...r.slice(-39), cloneSnapshot(snapshotRef.current)]);
      applySnapshot(previous);
      setWorkspaceNotice(null);
      return prev.slice(0, -1);
    });
  }, [applySnapshot]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u.slice(-39), cloneSnapshot(snapshotRef.current)]);
      applySnapshot(next);
      setWorkspaceNotice(null);
      return prev.slice(0, -1);
    });
  }, [applySnapshot]);

  // Global keyboard shortcuts: Ctrl/Cmd+Z (Undo) & Ctrl/Cmd+Y / Ctrl+Shift+Z (Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          (target.tagName === 'INPUT' &&
            !['range', 'checkbox', 'radio', 'button'].includes((target as HTMLInputElement).type)))
      ) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const countActiveOverrides = () =>
    Object.keys(snapshotRef.current.carrierOverrides).length +
    Object.keys(snapshotRef.current.stitchOverrides).length +
    Object.keys(snapshotRef.current.anchorOverrides ?? {}).length;

  const resetOverridesWithNotice = (reasonLabel?: string) => {
    const existing = countActiveOverrides();
    setCarrierOverrides({});
    setStitchOverrides({});
    setAnchorOverrides({});
    if (existing > 0 && reasonLabel) {
      setWorkspaceNotice({
        kind: 'warning',
        text: `${reasonLabel}已自动清空 ${existing} 处单针/入针修改，可点击撤销或按 Ctrl+Z 恢复。`,
        canUndoAction: true,
      });
    } else {
      setWorkspaceNotice(null);
    }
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
        roundJoinMode,
        anchorOverrides,
        {
          fieldSolver: useHeatAutoSeed ? 'heat_geodesic' : 'dijkstra_harmonic',
          seedMode: useHeatAutoSeed ? 'amigo_auto' : 'axis_direction',
        },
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
        roundJoinMode,
        anchorOverrides,
      );
    }
    const presetMatch =
      sourceKind === 'preset' ? PRESET_MODELS.find((p) => p.id === selectedPresetId) : undefined;
    const sections = profileToCrossSections(editableProfile, heightCm, 84);
    return compileCrochetPattern({
      title: presetMatch ? presetMatch.name : customTitle,
      subtitle: presetMatch ? `${presetMatch.englishName} · ${presetMatch.category}` : customSubtitle,
      sections,
      heightCm,
      gauge,
      staggered,
      direction,
      roundJoinMode,
      openTop,
      accents: presetMatch ? presetMatch.accents : [],
      carrierOverrides,
      stitchOverrides,
      anchorOverrides,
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
    roundJoinMode,
    meshColor,
    openTop,
    carrierOverrides,
    stitchOverrides,
    anchorOverrides,
    useHeatAutoSeed,
  ]);

  const pbdSimulation = useMemo(
    () => (physicsRelaxed ? relaxCrochetPatternPBD(pattern, 95, { mode: 'tethered' }) : null),
    [pattern, physicsRelaxed],
  );

  const dslCompileResult = useMemo(
    () =>
      compileCrochetDsl(dslSource, gauge, {
        mode: 'free',
        bendingStiffness: dslBending,
        enableSelfCollision: dslSelfCollision,
      }),
    [dslSource, gauge, dslBending, dslSelfCollision],
  );

  // P0-02: Bind follow-along progress to design fingerprint & preserve last compatible snapshot for recovery
  const followAlongCompatibility = useMemo(
    () => evaluateFollowAlongCompatibility(followAlongProgress, pattern),
    [followAlongProgress, pattern],
  );
  const currentDesignFp = useMemo(
    () => computeDesignFingerprint(pattern).designFingerprint,
    [pattern],
  );

  useEffect(() => {
    if (followAlongCompatibility.status === 'conflict') {
      if (!preConflictSnapshot && lastCompatibleSnapshotRef.current) {
        setPreConflictSnapshot(cloneSnapshot(lastCompatibleSnapshotRef.current));
      }
      return;
    }

    lastCompatibleSnapshotRef.current = cloneSnapshot(currentSnapshot);
    if (preConflictSnapshot) {
      setPreConflictSnapshot(null);
    }

    // Auto-stamp fingerprint when no work has started yet, or when adopting legacy progress without fingerprint
    const needsStamp =
      (!hasActiveFollowAlongWork(followAlongProgress) &&
        followAlongProgress.designFingerprint !== currentDesignFp) ||
      (hasActiveFollowAlongWork(followAlongProgress) && !followAlongProgress.designFingerprint);

    if (needsStamp) {
      setFollowAlongProgress((prev) => bindProgressToPattern(prev, pattern));
    }
  }, [
    followAlongCompatibility.status,
    currentDesignFp,
    currentSnapshot,
    followAlongProgress,
    pattern,
    preConflictSnapshot,
  ]);

  const [activeRound, setActiveRound] = useState<number>(pattern.rounds.length);
  const clampedActiveRound = Math.max(1, Math.min(activeRound, pattern.rounds.length));

  const handleSelectPreset = (presetId: string) => {
    const preset = PRESET_MODELS.find((p) => p.id === presetId);
    if (!preset) return;
    pushUndoSnapshot();
    setSourceKind('preset');
    setSelectedPresetId(preset.id);
    setSelectedBenchmarkId(null);
    setEditableProfile(preset.profile.map((p) => ({ ...p })));
    setCustomTitle(preset.name);
    setCustomSubtitle(`${preset.englishName} · ${preset.category}`);
    setHeightCm(preset.heightCm);
    setOpenTop(Boolean(preset.openTop));
    setMeshError(null);
    resetOverridesWithNotice('切换模型');
    setFollowAlongProgress(createInitialFollowAlongProgress());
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
        pushUndoSnapshot();
        setParsedMesh(summary);
        setCustomTitle(file.name.replace(/\.obj$/i, ''));
        setCustomSubtitle('导入 OBJ 网格');
        setSourceKind('mesh');
        setSelectedBenchmarkId(null);
        resetOverridesWithNotice('导入网格');
        setFollowAlongProgress(createInitialFollowAlongProgress());
        setActiveRound(999);
      } else if (lower.endsWith('.stl')) {
        const buffer = await file.arrayBuffer();
        const { vertices, triangles } = parseStlTriangles(buffer);
        const summary = analyzeMeshForCrochet(file.name, 'stl', vertices, triangles, heightCm, meshColor);
        pushUndoSnapshot();
        setParsedMesh(summary);
        setCustomTitle(file.name.replace(/\.stl$/i, ''));
        setCustomSubtitle('导入 STL 网格');
        setSourceKind('mesh');
        setSelectedBenchmarkId(null);
        resetOverridesWithNotice('导入网格');
        setFollowAlongProgress(createInitialFollowAlongProgress());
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
    const summary = buildBenchmarkMeshSummary(benchmarkId);
    if (!summary) {
      setMeshError('加载 3D 示例模型失败。');
      return;
    }
    pushUndoSnapshot();
    setParsedMesh(summary);
    setCustomTitle(bm.name);
    setCustomSubtitle(bm.badge);
    setMeshColor(bm.defaultColor);
    setHeightCm(bm.heightCm);
    setOpenTop(bm.openTop);
    setSourceKind('mesh');
    setSelectedBenchmarkId(bm.id);
    setUseHeatAutoSeed(Boolean(bm.defaultUseHeatAutoSeed));
    resetOverridesWithNotice('切换 3D 模型');
    setFollowAlongProgress(createInitialFollowAlongProgress());
    setActiveRound(999);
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
    pushUndoSnapshot();
    setParsedMesh(summary);
    setCustomTitle('CeramicAmphora');
    setCustomSubtitle('示例 OBJ 陶罐');
    setHeightCm(14);
    setOpenTop(true);
    setSourceKind('mesh');
    setSelectedBenchmarkId(null);
    resetOverridesWithNotice('加载示例网格');
    setFollowAlongProgress(createInitialFollowAlongProgress());
    setActiveRound(999);
  };

  const handleApplyAIProfile = (analysis: AIProfileAnalysis) => {
    pushUndoSnapshot();
    setSourceKind('ai');
    setEditableProfile(analysis.profile);
    setCustomTitle(analysis.title);
    setCustomSubtitle(`AI 图片解构 · ${analysis.difficulty}`);
    setHeightCm(analysis.heightCm);
    setOpenTop(analysis.openTop);
    resetOverridesWithNotice();
    setFollowAlongProgress(createInitialFollowAlongProgress());
    setActiveRound(999);
    setActiveTab('studio3d');
  };

  const resolveLoopTargets = (loopId: number, mirror?: boolean): number[] => {
    if (!mirror) return [loopId];
    for (const rd of pattern.rounds) {
      if (rd.stitches.some((s) => s.id === loopId)) {
        const mirrored = getMirroredStitchId(rd, loopId);
        return mirrored !== null && mirrored !== loopId ? [loopId, mirrored] : [loopId];
      }
    }
    return [loopId];
  };

  const handleSetLoopColor = (loopId: number, hex: string | null, mirror?: boolean) => {
    pushUndoSnapshot();
    setWorkspaceNotice(null);
    const targets = resolveLoopTargets(loopId, mirror);
    setCarrierOverrides((prev) => {
      const next = { ...prev };
      for (const id of targets) {
        if (hex === null) delete next[id];
        else next[id] = hex;
      }
      return next;
    });
  };

  const handleSetLoopHeightOp = (loopId: number, op: StitchHeightOp | null, mirror?: boolean) => {
    pushUndoSnapshot();
    setWorkspaceNotice(null);
    const targets = resolveLoopTargets(loopId, mirror);
    setStitchOverrides((prev) => applyHeightOpOverride(prev, targets, op));
  };

  const handleSetLoopAnchor = (loopId: number, anchor: StitchAnchor | null, mirror?: boolean) => {
    pushUndoSnapshot();
    setWorkspaceNotice(null);
    const targets = resolveLoopTargets(loopId, mirror);
    setAnchorOverrides((prev) => applyAnchorOverride(prev, targets, anchor));
  };

  const handleBatchRoundColor = (roundNumber: number, hex: string | null) => {
    const rd = pattern.rounds.find((r) => r.roundNumber === roundNumber);
    if (!rd) return;
    pushUndoSnapshot();
    setWorkspaceNotice(null);
    setCarrierOverrides((prev) => {
      const next = { ...prev };
      for (const st of rd.stitches) {
        if (hex === null) delete next[st.id];
        else next[st.id] = hex;
      }
      return next;
    });
  };

  const handleBatchRoundHeightOp = (roundNumber: number, op: StitchHeightOp | null) => {
    const rd = pattern.rounds.find((r) => r.roundNumber === roundNumber);
    if (!rd) return;
    pushUndoSnapshot();
    setWorkspaceNotice(null);
    const targets = rd.stitches.map((st) => st.id);
    setStitchOverrides((prev) => applyHeightOpOverride(prev, targets, op));
  };

  const handleBatchRoundAnchor = (roundNumber: number, anchor: StitchAnchor | null) => {
    const rd = pattern.rounds.find((r) => r.roundNumber === roundNumber);
    if (!rd) return;
    pushUndoSnapshot();
    setWorkspaceNotice(null);
    const targets = rd.stitches.map((st) => st.id);
    setAnchorOverrides((prev) => applyAnchorOverride(prev, targets, anchor));
  };

  const handleApplyCraftQuickFix = (issue: CraftAuditIssue) => {
    if (issue.quickFixKind === 'apply_blo_round' && issue.quickFixRound) {
      handleBatchRoundAnchor(issue.quickFixRound, 'BLO');
      setActiveRound(issue.quickFixRound);
      setWorkspaceNotice({
        kind: 'info',
        text: `已将第 R${issue.quickFixRound} 圈整圈设为 BLO 后半针折边，可按 Ctrl+Z 撤销。`,
        canUndoAction: true,
      });
    } else if (issue.quickFixKind === 'switch_joined_rounds') {
      pushUndoSnapshot();
      setRoundJoinMode('joined');
      setWorkspaceNotice({
        kind: 'info',
        text: '已切换为「引拔立起」圈接方式，条纹换色台阶已对齐，可按 Ctrl+Z 撤销。',
        canUndoAction: true,
      });
    }
  };

  const handleSaveProjectFile = () => {
    const content = serializeProjectFile(snapshotRef.current);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pattern.title}.hookflow`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setWorkspaceNotice({
      kind: 'info',
      text: `已保存工程文件「${pattern.title}.hookflow」。`,
    });
  };

  const handleResetFollowAlongProgress = useCallback(() => {
    setPreConflictSnapshot(null);
    setFollowAlongProgress(createInitialFollowAlongProgress(pattern));
  }, [pattern]);

  const handleRestorePreConflictDesign = useCallback(() => {
    const target = preConflictSnapshot ?? lastCompatibleSnapshotRef.current;
    if (!target) return;
    try {
      applySnapshot(target);
      setPreConflictSnapshot(null);
      setWorkspaceNotice({
        kind: 'info',
        text: '已恢复修改前的设计并保留原有跟钩进度。',
      });
    } catch (err) {
      setWorkspaceNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '恢复旧设计失败。',
      });
    }
  }, [preConflictSnapshot, applySnapshot]);

  const handleExportPreConflictProject = useCallback(() => {
    const target = preConflictSnapshot ?? lastCompatibleSnapshotRef.current ?? snapshotRef.current;
    const content = serializeProjectFile(target);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${target.customTitle || pattern.title}-旧进度备份.hookflow`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setWorkspaceNotice({
      kind: 'info',
      text: `已导出旧设计与跟钩进度副本「${target.customTitle || pattern.title}-旧进度备份.hookflow」。`,
    });
  }, [preConflictSnapshot, pattern.title]);

  const handleOpenProjectFile = async (file: File) => {
    try {
      const raw = await file.text();
      const loaded = parseProjectFile(raw);
      const prevSnap = cloneSnapshot(snapshotRef.current);
      applySnapshot(loaded);
      setUndoStack((prev) => [...prev.slice(-39), prevSnap]);
      setRedoStack([]);
      setActiveRound(999);
      setWorkspaceNotice({
        kind: 'info',
        text: `已恢复工程「${loaded.customTitle}」。`,
      });
    } catch (err) {
      setWorkspaceNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '无法读取该工程文件。',
      });
    }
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
              onClick={() => setActiveTab('dsl')}
              aria-current={activeTab === 'dsl' ? 'page' : undefined}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'dsl'
                  ? 'border-[#2E4A8F] text-[#18181B]'
                  : 'border-transparent text-[#646460] hover:text-[#18181B]'
              }`}
            >
              图解写 3D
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

        {/* Compact mobile navigation row */}
        <nav
          aria-label="移动端导航"
          className="md:hidden flex items-center justify-around border-t border-[#EFEFEA] bg-white px-2 h-10 text-xs font-medium"
        >
          <button
            type="button"
            onClick={() => setActiveTab('studio3d')}
            className={`px-2.5 py-1.5 whitespace-nowrap ${
              activeTab === 'studio3d' ? 'text-[#2E4A8F] font-semibold' : 'text-[#646460]'
            }`}
          >
            3D 转图解
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dsl')}
            className={`px-2.5 py-1.5 whitespace-nowrap ${
              activeTab === 'dsl' ? 'text-[#2E4A8F] font-semibold' : 'text-[#646460]'
            }`}
          >
            图解写 3D
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('image')}
            className={`px-2.5 py-1.5 whitespace-nowrap ${
              activeTab === 'image' ? 'text-[#2E4A8F] font-semibold' : 'text-[#646460]'
            }`}
          >
            图片转图解
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('research')}
            className={`px-2.5 py-1.5 whitespace-nowrap ${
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
            onChangeProfile={(nextProfile) => {
              pushUndoSnapshot();
              if (countActiveOverrides() > 0 && sourceKind !== 'mesh') {
                const presetMatch =
                  sourceKind === 'preset'
                    ? PRESET_MODELS.find((p) => p.id === selectedPresetId)
                    : undefined;
                const nextSections = profileToCrossSections(nextProfile, heightCm, 84);
                const nextPreview = compileCrochetPattern({
                  title: presetMatch ? presetMatch.name : customTitle,
                  subtitle: presetMatch
                    ? `${presetMatch.englishName} · ${presetMatch.category}`
                    : customSubtitle,
                  sections: nextSections,
                  heightCm,
                  gauge,
                  staggered,
                  direction,
                  roundJoinMode,
                  openTop,
                  accents: presetMatch ? presetMatch.accents : [],
                });
                const migrated = migrateOverridesByLocator(
                  pattern,
                  nextPreview,
                  carrierOverrides,
                  stitchOverrides,
                  anchorOverrides,
                );
                setCarrierOverrides(migrated.carrierOverrides);
                setStitchOverrides(migrated.stitchOverrides);
                setAnchorOverrides(migrated.anchorOverrides);
                setWorkspaceNotice({
                  kind: migrated.droppedCount > 0 ? 'warning' : 'info',
                  text:
                    migrated.droppedCount > 0
                      ? `轮廓变更后已按空间位置迁移 ${migrated.migratedCount} 处单针修改，${migrated.droppedCount} 处超出新轮廓已清理（可按 Ctrl+Z 撤销）。`
                      : `轮廓变更后已按空间位置自动迁移 ${migrated.migratedCount} 处单针修改（可按 Ctrl+Z 撤销）。`,
                  canUndoAction: true,
                });
              }
              setEditableProfile(nextProfile);
            }}
            openTop={openTop}
            onToggleOpenTop={() => {
              pushUndoSnapshot();
              setOpenTop((v) => !v);
              resetOverridesWithNotice('切换顶部开口模式');
            }}
            parsedMesh={parsedMesh}
            selectedBenchmarkId={selectedBenchmarkId}
            onLoadBenchmarkMesh={handleLoadBenchmarkMesh}
            meshColor={meshColor}
            onMeshColorChange={(hex) => {
              pushUndoSnapshot();
              setMeshColor(hex);
            }}
            onUploadMeshFile={(file) => {
              void handleUploadMeshFile(file);
            }}
            onLoadSampleObj={handleLoadSampleObj}
            meshError={meshError}
            useHeatAutoSeed={useHeatAutoSeed}
            onUseHeatAutoSeedChange={(enabled) => {
              pushUndoSnapshot();
              setUseHeatAutoSeed(enabled);
              resetOverridesWithNotice('切换测地场求解方式');
              setActiveRound(999);
            }}
            gauge={gauge}
            onSelectGauge={(g) => {
              pushUndoSnapshot();
              setGauge(g);
              resetOverridesWithNotice('调整钩针线材密度');
              setActiveRound(999);
            }}
            heightCm={heightCm}
            onHeightChange={(cm) => {
              pushUndoSnapshot();
              setHeightCm(cm);
              resetOverridesWithNotice('调整成品高度');
            }}
            staggered={staggered}
            onToggleStaggered={() => {
              pushUndoSnapshot();
              setStaggered((v) => !v);
              resetOverridesWithNotice('切换错位加减针');
            }}
            direction={direction}
            onDirectionChange={(dir) => {
              pushUndoSnapshot();
              setDirection(dir);
              resetOverridesWithNotice('切换钩织方向');
            }}
            roundJoinMode={roundJoinMode}
            onRoundJoinModeChange={(mode) => {
              pushUndoSnapshot();
              setRoundJoinMode(mode);
              setWorkspaceNotice(null);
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
            anchorOverrides={anchorOverrides}
            onSetLoopColor={handleSetLoopColor}
            onSetLoopHeightOp={handleSetLoopHeightOp}
            onSetLoopAnchor={handleSetLoopAnchor}
            onBatchRoundColor={handleBatchRoundColor}
            onBatchRoundHeightOp={handleBatchRoundHeightOp}
            onBatchRoundAnchor={handleBatchRoundAnchor}
            onApplyCraftQuickFix={handleApplyCraftQuickFix}
            onClearAllOverrides={() => {
              pushUndoSnapshot();
              resetOverridesWithNotice('清空针目修改');
            }}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onSaveProjectFile={handleSaveProjectFile}
            onOpenProjectFile={(file) => {
              void handleOpenProjectFile(file);
            }}
            workspaceNotice={workspaceNotice}
            onDismissNotice={() => setWorkspaceNotice(null)}
            followAlongProgress={followAlongProgress}
            onFollowAlongProgressChange={setFollowAlongProgress}
            onResetFollowProgress={handleResetFollowAlongProgress}
            onRestorePreConflictDesign={handleRestorePreConflictDesign}
            onExportPreConflictProject={handleExportPreConflictProject}
            canRestorePreConflictDesign={Boolean(preConflictSnapshot)}
          />
        )}

        {activeTab === 'dsl' && (
          <PatternDslStudio
            source={dslSource}
            onChangeSource={(next) => {
              setDslSource(next);
              setDslTemplateId(null);
            }}
            selectedTemplateId={dslTemplateId}
            onSelectTemplate={(tplId) => {
              const found = DSL_TEMPLATES.find((t) => t.id === tplId);
              if (found) {
                setDslTemplateId(found.id);
                setDslSource(found.source);
              }
            }}
            gauge={gauge}
            onSelectGauge={setGauge}
            bendingStiffness={dslBending}
            onChangeBendingStiffness={setDslBending}
            enableSelfCollision={dslSelfCollision}
            onToggleSelfCollision={() => setDslSelfCollision((v) => !v)}
            notation={notation}
            onNotationChange={setNotation}
            compileResult={dslCompileResult}
          />
        )}

        {activeTab === 'image' && (
          <ImageToCrochetStudio
            notation={notation}
            tapestryPattern={tapestryPattern}
            onTapestryPatternChange={setTapestryPattern}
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
        activeWorkspace={activeTab === 'image' ? 'image' : activeTab === 'dsl' ? 'dsl' : 'studio3d'}
        pattern={activeTab === 'dsl' && dslCompileResult.pattern ? dslCompileResult.pattern : pattern}
        pbdSimulation={
          activeTab === 'dsl' && dslCompileResult.physics
            ? dslCompileResult.physics
            : pbdSimulation
        }
        tapestryPattern={tapestryPattern}
        notation={notation}
        onSaveProjectFile={handleSaveProjectFile}
      />
    </div>
  );
}
