export type StitchKind = 'MR' | 'sc' | 'inc' | 'dec';

export type StitchHeightOp = 'slst' | 'sc' | 'hdc' | 'dc' | 'tr' | 'ch';

export type StitchAnchor = 'both' | 'BLO' | 'FLO' | 'FP' | 'BP';

export type GeodesicFieldSolverMode = 'dijkstra_harmonic' | 'heat_geodesic';

export type GeodesicSeedMode = 'axis_direction' | 'amigo_auto';

export interface SeedCandidateScore {
  id: string;
  label: string;
  strategy:
    | 'bottom_axis'
    | 'top_axis'
    | 'pca_neg'
    | 'pca_pos'
    | 'geodesic_tip_a'
    | 'geodesic_tip_b';
  seedVertexCount: number;
  seedPosition: [number, number, number];
  branchCount: number;
  splitCount: number;
  mergeCount: number;
  maxCurvatureRatio: number;
  curvatureEnergy: number;
  uniformityPenalty: number;
  totalScore: number;
  isSelected: boolean;
}

export interface GeodesicSeedOptimizationReport {
  solver: GeodesicFieldSolverMode;
  seedMode: GeodesicSeedMode;
  selectedCandidateId: string;
  selectedCandidateLabel: string;
  candidates: SeedCandidateScore[];
  heatTimeStep: number;
  pcgHeatIterations: number;
  pcgPoissonIterations: number;
  solveTimeMs: number;
  summary: string;
}

export type FacePolygonKind = 'quad' | 'pentagon' | 'triangle';

export type NotationStandard = 'cn' | 'us';

export type GrowthDirection = 'bottom-up' | 'top-down';

export type CrochetMode = 'amigurumi' | 'openVessel';

export type FoundationMode = 'magic_ring' | 'open_chain';

export type RoundJoinMode = 'spiral' | 'joined';

export type CraftIssueSeverity = 'warning' | 'info';

export type CraftIssueCode =
  | 'ruffle_risk'
  | 'cupping_risk'
  | 'long_float'
  | 'narrow_tube'
  | 'missing_blo_crease'
  | 'stripe_jog'
  | 'branch_stability'
  | 'branch_realizability'
  | 'program_replay_error';

export interface CraftAuditIssue {
  id: string;
  code: CraftIssueCode;
  severity: CraftIssueSeverity;
  title: string;
  detail: string;
  roundNumbers: number[];
  /** Optional quick-fix action kind for 1-click UI resolution */
  quickFixKind?: 'apply_blo_round' | 'switch_joined_rounds';
  quickFixRound?: number;
  quickFixLabel?: string;
}

export interface CraftAuditReport {
  score: number;
  passed: boolean;
  issues: CraftAuditIssue[];
  summary: string;
}

export interface ProfileControlPoint {
  /** Normalized radius (0..1) relative to object height */
  r: number;
  /** Normalized height (0..1) along the growth axis */
  y: number;
  /** Hex yarn color for this height band */
  color: string;
  /** Optional ellipticity ratio (zRadius / xRadius), default 1.0 */
  zRatio?: number;
}

export interface AccentPart {
  id: string;
  label: string;
  kind: 'ear' | 'stem' | 'spot' | 'petal' | 'tentacle' | 'cheek' | 'eye' | 'leaf';
  position: [number, number, number];
  rotation?: [number, number, number];
  scale: [number, number, number];
  color: string;
  roughness?: number;
  /** Crochet note for optional join-as-you-go or minimal attachment */
  crochetNote?: string;
}

export interface PresetModel {
  id: string;
  name: string;
  englishName: string;
  category: '玩偶' | '家居' | '挂件';
  description: string;
  heightCm: number;
  defaultColor: string;
  profile: ProfileControlPoint[];
  accents: AccentPart[];
  openTop?: boolean;
  openBottom?: boolean;
}

export interface YarnGauge {
  id: string;
  label: string;
  hookMm: number;
  /** Single crochet stitch width in cm */
  stitchWidthCm: number;
  /** Single crochet row height in cm */
  rowHeightCm: number;
  /** Approximate yarn length consumed per single crochet stitch in cm */
  yarnPerStitchCm: number;
  /** Grams per meter of yarn */
  gramsPerMeter: number;
  /** Visual tube/bead radius multiplier for 3D preview */
  yarnRadiusScale: number;
}

export interface MeshCrossSection {
  yNorm: number;
  /** Physical y height in cm */
  yCm: number;
  /** Perimeter in cm */
  perimeterCm: number;
  /** Mean radius in cm */
  meanRadiusCm: number;
  /** Centroid offset in normalized coordinates */
  cx: number;
  cz: number;
  /** Closed contour points in cm around centroid (for non-circular meshes) */
  contour: Array<[number, number]>;
  color: string;
}

export interface ParsedMeshSummary {
  name: string;
  format: 'obj' | 'stl';
  vertexCount: number;
  triangleCount: number;
  /** Normalized triangle positions (centered X/Z, Y from 0 to 1) for 3D ghost overlay */
  normalizedPositions: Float32Array;
  /** Normalized welded vertices for geodesic Reeb Graph solving */
  normalizedVertices?: Array<{ x: number; y: number; z: number }>;
  /** Raw triangle index list referencing normalizedVertices */
  triangles?: Array<[number, number, number]>;
  aspectRatio: { width: number; depth: number; height: number };
  sections: MeshCrossSection[];
}

export interface ReebBranchSummary {
  id: number;
  label: string;
  roundCount: number;
  stitchCount: number;
  parentBranchIds: number[];
  childBranchIds: number[];
  /** Topology visualization tint for branch inspection modes */
  color: string;
}

export type BranchStabilityAnomalyCode =
  | 'genus_handle_lost'
  | 'terminal_peak_lost'
  | 'narrow_feature_dropped'
  | 'branch_fragmentation'
  | 'sampling_clamped';

export interface BranchStabilityAnomaly {
  code: BranchStabilityAnomalyCode;
  detail: string;
}

export interface BranchStabilityDiagnostics {
  estimatedMeshGenus: number;
  boundaryLoopCount: number;
  geodesicPeakCount: number;
  terminalBranchCount: number;
  rawLevelCount: number;
  sampledLevelCount: number;
  levelSamplingClamped: boolean;
  droppedNarrowLoopCount: number;
  minDroppedPerimeterCm: number | null;
  prunedBubbleLoopCount: number;
  prunedStubLoopCount: number;
  splitCount: number;
  mergeCount: number;
  branchCount: number;
  anomalies: BranchStabilityAnomaly[];
}

export type BranchRealizabilityStatus = 'ok' | 'tight' | 'very_narrow';

export interface BranchRealizabilitySummary {
  branchId: number;
  branchLabel: string;
  physicalLengthCm: number;
  minPerimeterCm: number;
  meanPerimeterCm: number;
  estimatedMinStitches: number;
  estimatedMeanStitches: number;
  estimatedRawRounds: number;
  plannedRounds: number;
  isHandleCycle: boolean;
  isTerminal: boolean;
  status: BranchRealizabilityStatus;
  recommendation?: string;
}

export interface BranchAttachmentInterval {
  /** 1-based inclusive start stitch index on parent round */
  start: number;
  /** 1-based inclusive end stitch index on parent round */
  end: number;
}

export interface BranchAttachment {
  childBranchId: number;
  childBranchLabel: string;
  parentRoundNumber: number;
  parentRoundStitchCount: number;
  /** 1-based parent stitch indices ordered cyclically along the parent round */
  parentStitchIndices: number[];
  /** Contiguous 1-based inclusive intervals in cyclic crochet order */
  intervals: BranchAttachmentInterval[];
  /** True when the cyclic attachment crosses from stitch N back to stitch 1 */
  wrapsAround: boolean;
  stitchCount: number;
}

export type ProjectGeometrySource =
  | { kind: 'preset'; presetId: string }
  | { kind: 'benchmark'; benchmarkId: string }
  | { kind: 'profile'; profile: ProfileControlPoint[] }
  | {
      kind: 'mesh';
      originalName: string;
      format: 'obj' | 'stl';
      /** Flat [x0, y0, z0, ...] normalized welded vertex coordinates */
      vertices: number[];
      /** Flat [i0, j0, k0, ...] triangle vertex indices */
      triangles: number[];
    };

export interface TopologyEvent {
  kind: 'split' | 'merge' | 'crease_blo';
  roundNumber: number;
  branchId: number;
  relatedBranchIds: number[];
  note: string;
  /** Actionable step-by-step stitch-index hand-crochet instruction for split/merge execution */
  actionDetail?: string;
  /** Structured parent-round stitch intervals for each child branch on split events */
  attachments?: BranchAttachment[];
  bridgeStitches?: number;
}

export interface StitchNode {
  id: number;
  roundIndex: number;
  indexInRound: number;
  /** Branch identifier in Reeb Graph (0 = primary trunk) */
  branchId?: number;
  kind: StitchKind;
  /** Stitch height variant (slst=引拔, sc=短针X, hdc=中长针T, dc=长针F) */
  heightOp: StitchHeightOp;
  /** Top V-chain insertion slot (both = standard, BLO = sharp crease back-loop-only) */
  anchor?: StitchAnchor;
  /** 3D position in scene coordinates (centered X/Z, grounded Y >= 0) */
  position: [number, number, number];
  /** Outward surface normal */
  normal: [number, number, number];
  /** Tangent along the round */
  tangent: [number, number, number];
  /** Parent stitch id(s) in previous round (Wale incoming edges) */
  parentIds: number[];
  /** Child stitch id(s) in next round (Wale outgoing edges) */
  childIds: number[];
  /** Real yarn color used for rendering, colorSummary, Markdown, SVG, and craft audit */
  color: string;
  /** Optional topology visualization tint for branch/debug views only */
  branchDisplayColor?: string;
  /** True if color came from Block 1 carrier_overrides */
  hasColorOverride?: boolean;
  /** Optional multi-round deep spike anchor depth (default 1 = previous round, 2+ = deeper rounds) */
  spikeDepth?: number;
}

export interface LoopEdge {
  parentId: number;
  childId: number;
  kind: 'sc' | 'inc' | 'dec' | 'join';
}

export interface StitchMeshFace {
  id: number;
  roundIndex: number;
  kind: FacePolygonKind;
  /** Ordered loop IDs forming the stitch-mesh tile (4=Quad, 5=Pentagon, 3=Triangle) */
  loopIds: number[];
}

export interface CSNValidationReport {
  valid: boolean;
  errors: string[];
  maxParentsPerLoop: number;
  maxChildrenPerLoop: number;
  quadCount: number;
  pentagonCount: number;
  triangleCount: number;
  openLoopCount: number;
  eulerNote: string;
}

export interface ProgramStitchSpec {
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  color: string;
  isColorOverride: boolean;
}

export type CrochetProgramInstruction =
  | {
      op: 'magic_ring';
      count: number;
      stitches: ProgramStitchSpec[];
    }
  | {
      op: 'open_chain_ring';
      count: number;
      stitches: ProgramStitchSpec[];
    }
  | {
      op: 'turning_chain';
      chains: 1 | 2 | 3;
      joinSlipStitch: boolean;
    }
  | {
      op: 'split_branch';
      bridgeId: string;
      bridgeRole: 'create' | 'consume_back';
      parentRoundNumber: number;
      parentBranchId: number;
      parentStitchIndices: number[];
      childBranchId: number;
      childBranchLabel: string;
      bridgeChains: number;
    }
  | {
      op: 'merge_branches';
      bridgeId: string;
      parentRoundNumbers: number[];
      parentBranchIds: number[];
      /** Ordered (branchId, 1-based stitchIndex) mapping exact merged stitch sequence around the seam */
      mergedParentOrder?: Array<{ branchId: number; stitchIndex1: number }>;
      targetBranchId: number;
      targetBranchLabel: string;
      bridgeChains: number;
    }
  | {
      op: 'work_stitch';
      stitch: ProgramStitchSpec;
      consumes: 1;
      produces: 1;
    }
  | {
      op: 'work_inc';
      arms: [ProgramStitchSpec, ProgramStitchSpec];
      consumes: 1;
      produces: 2;
    }
  | {
      op: 'work_dec';
      stitch: ProgramStitchSpec;
      consumes: 2;
      produces: 1;
    }
  | {
      op: 'yarn_transition';
      transitionKind: ExecutionTransitionKind;
      fromBranchId: number;
      toBranchId: number;
      requiresYarnCut: boolean;
      holdsLiveLoops: boolean;
      heldLiveLoopsCount: number;
      requiresReattach: boolean;
      reattachParentRound?: number;
      reattachParentStitchIndex?: number;
    };

export interface CrochetRoundProgram {
  roundNumber: number;
  branchId: number;
  branchLabel: string;
  joinMode: RoundJoinMode;
  foundationMode?: FoundationMode;
  expectedParentStitches: number;
  consumedParentStitches: number;
  producedStitches: number;
  instructions: CrochetProgramInstruction[];
}

export interface CrochetProgram {
  schemaVersion: 'HookFlow-Program-v1';
  rounds: CrochetRoundProgram[];
}

export interface ReplayLoop {
  id: number;
  roundNumber: number;
  indexInRound: number;
  branchId: number;
  kind: StitchKind;
  parentIds: number[];
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  yarnColor: string;
  isColorOverride: boolean;
  createdByOpIndex: number;
}

export interface ReplayBridge {
  id: string;
  kind: 'split' | 'merge';
  chainCount: number;
  createdAtRound: number;
  createdByBranchId: number;
  consumedByBranchIds: number[];
  anchorParentRound: number;
}

export interface ReplayLayerResult {
  valid: boolean;
  errors: string[];
}

export interface CrochetReplayReport {
  valid: boolean;
  errors: string[];
  /** Layer A: Independent program self-validity (virtual loops, parent consumption, cyclic split order, bridge lifecycle) */
  selfValidity: ReplayLayerResult;
  /** Layer B: Reconstructed virtual loops & bridges vs original design (stitch-by-stitch identity, color, height, anchor, parentIds, round count) */
  designConsistency: ReplayLayerResult;
  /** Layer C: Independent notation & exported tutorial parser vs replayed program */
  tutorialConsistency: ReplayLayerResult;
  roundsReplayed: number;
  totalStitchesProduced: number;
  totalParentConsumed: number;
  splitChecksPassed: number;
  mergeChecksPassed: number;
  bridgesVerified: number;
  openEndBranches: number;
  openEndStitches: number;
  notationConsistencyPassed: boolean;
}

/**
 * CSN v1/v2 (Crochet Structure Notation):
 * Three-block intermediate representation inspired by KSN v1, extended with Reeb Graph branches & anchors.
 */
export interface CSNContainer {
  block1_metadata: {
    schemaVersion: 'CSN-v1';
    constructionMode: 'spiral_round' | 'geodesic_reeb' | 'dsl_pattern';
    crochetMode?: CrochetMode;
    foundationMode?: FoundationMode;
    roundJoinMode?: RoundJoinMode;
    direction: GrowthDirection;
    openTop: boolean;
    gaugeId: string;
    carrierOverrides: Record<number, string>;
    stitchOverrides: Record<number, StitchHeightOp>;
    anchorOverrides?: Record<number, StitchAnchor>;
    diagnostics: string[];
    branchStability?: BranchStabilityDiagnostics;
    branchRealizability?: BranchRealizabilitySummary[];
    geodesicOptimization?: GeodesicSeedOptimizationReport;
  };
  block2_structures: {
    loops: StitchNode[];
    loopEdges: LoopEdge[];
    yarnPath: number[];
    faces: StitchMeshFace[];
    openLoops: number[];
    branches?: ReebBranchSummary[];
    events?: TopologyEvent[];
  };
  /** Explicit atomic hand-crochet instruction program (M3.1) */
  program?: CrochetProgram;
  /** Independent virtual-crocheter replay verification report (M3.1) */
  replayVerification?: CrochetReplayReport;
  /** M3.4 AutoKnit-inspired continuous execution schedule & yarn lifecycle plan */
  executionPlan?: CrochetExecutionPlan;
  validation: CSNValidationReport;
}

export interface CrochetRound {
  roundNumber: number;
  stitchCount: number;
  prevStitchCount: number;
  yScene: number;
  meanRadiusScene: number;
  perimeterCm: number;
  /** Real yarn color of this round (never topology auxiliary tint) */
  color: string;
  /** Optional topology visualization tint for branch/debug views only */
  branchDisplayColor?: string;
  /** Optional Reeb Graph branch metadata for multi-branch meshes */
  branchId?: number;
  branchLabel?: string;
  /** True when round uses BLO (Back Loop Only) for sharp geometric crease */
  anchor?: StitchAnchor;
  /** Round join mode used when generating this round */
  joinMode?: RoundJoinMode;
  /** Foundation type on Round 1 (magic_ring vs open_chain for open rims) */
  foundationMode?: FoundationMode;
  /** Ordered operations for this round */
  operations: StitchKind[];
  /** Human-readable CN notation (e.g. "(2X, V)*6 [24]") */
  cnText: string;
  /** Human-readable US notation (e.g. "(2 sc, inc) x6 (24)") */
  usText: string;
  /** True if curvature exceeded physical crochet expansion/contraction threshold */
  curvatureWarning: boolean;
  /** Count of increases and decreases */
  incCount: number;
  decCount: number;
  stitches: StitchNode[];
}

export type PBDPhysicsMode = 'tethered' | 'free';

export interface PBDPhysicsOptions {
  /** 'free' = CrochetPARADE-style target-free relaxation (zero pull to target); 'tethered' = soft fiberfill/target support */
  mode?: PBDPhysicsMode;
  /** Bending resistance (0..1), default 0.32 */
  bendingStiffness?: number;
  /** Enable O(N) spatial-hash stitch-stitch self-collision repulsion, default true */
  enableSelfCollision?: boolean;
  /** Internal outward fiberfill pressure for closed topologies (0..1), default auto */
  inflationPressure?: number;
  /** Optional physical plinth floor y >= 0, default true */
  groundFloor?: boolean;
}

export interface PBDSimulationResult {
  /** Relaxed 3D positions indexed by stitch loop.id */
  relaxedPositions: Map<number, [number, number, number]>;
  /** Per-stitch Euclidean deviation from target 3D geometry in millimeters */
  perStitchErrorMm: Map<number, number>;
  meanErrorMm: number;
  maxErrorMm: number;
  p95ErrorMm: number;
  /** Fraction of stitches whose deviation exceeds 4mm */
  highDriftCount: number;
  iterations: number;
  solveTimeMs: number;
  /** M4.0 XPBD physical diagnostics */
  mode?: PBDPhysicsMode;
  meanStrainPct?: number;
  maxStrainPct?: number;
  outOfPlaneAmplitudeMm?: number;
  collisionResolvedCount?: number;
  boundingBoxCm?: { width: number; depth: number; height: number };
}

export interface DslCompileError {
  line: number;
  column?: number;
  severity: 'error' | 'warning';
  message: string;
}

export interface DslTemplate {
  id: string;
  name: string;
  englishName: string;
  category: '立体玩偶' | '双曲曲面' | '蕾丝花片' | '实用容器';
  badge: string;
  description: string;
  source: string;
}

export interface DslCompileResult {
  ok: boolean;
  errors: DslCompileError[];
  warnings: DslCompileError[];
  pattern: CrochetPatternResult | null;
  physics: PBDSimulationResult | null;
  stats: {
    parsedLines: number;
    roundCount: number;
    stitchCount: number;
    shellCount: number;
    chainBridgeCount: number;
    skipCount: number;
    hasTallStitches: boolean;
  };
}

export interface CrochetPatternResult {
  title: string;
  subtitle: string;
  heightCm: number;
  maxWidthCm: number;
  gauge: YarnGauge;
  staggered: boolean;
  direction: GrowthDirection;
  rounds: CrochetRound[];
  totalStitches: number;
  estimatedYarnMeters: number;
  estimatedYarnGrams: number;
  estimatedMinutes: number;
  warningRounds: number[];
  colorSummary: Array<{ color: string; stitches: number; meters: number }>;
  accents: AccentPart[];
  /** Optional ghost mesh positions from imported OBJ/STL */
  referenceMeshPositions?: Float32Array;
  /** Unified CSN Loop DAG + Stitch Mesh + Reeb Graph container */
  csn: CSNContainer;
  /** Explicit atomic hand-crochet instruction program (M3.1) */
  program?: CrochetProgram;
  /** Independent virtual-crocheter replay verification report (M3.1) */
  replayVerification?: CrochetReplayReport;
  /** M3.4 AutoKnit-inspired continuous execution schedule & yarn lifecycle plan */
  executionPlan?: CrochetExecutionPlan;
  /** L4 craft-level crochetability audit report */
  craftAudit?: CraftAuditReport;
  /** M4.1 AmiGo Heat-Method geodesic field & seed optimization report */
  geodesicOptimization?: GeodesicSeedOptimizationReport;
}

export interface TapestryColor {
  id: string;
  name: string;
  hex: string;
  code: string;
}

export interface TapestryRowRun {
  colorIndex: number;
  count: number;
}

export interface TapestryRowInstruction {
  rowNumber: number;
  side: 'RS' | 'WS';
  directionLabel: string;
  runs: TapestryRowRun[];
  cnText: string;
  usText: string;
}

export interface TapestryPattern {
  title: string;
  width: number;
  height: number;
  palette: TapestryColor[];
  /** grid[row][col] = palette index, where row 0 is TOP visually and row height-1 is BOTTOM (Row 1 in crochet) */
  grid: number[][];
  rows: TapestryRowInstruction[];
  totalStitches: number;
}

export interface AIProfileAnalysis {
  title: string;
  summary: string;
  difficulty: '新手友好' | '进阶一体' | '分件组合';
  heightCm: number;
  openTop: boolean;
  constructionTips: string[];
  profile: ProfileControlPoint[];
  accents: AccentPart[];
}

// ============================================================================
// M3.3 / M3.3.1: Round-by-Round Follow-Along Companion Types
// ============================================================================

export type FollowAlongGranularity = 'stitch' | 'group' | 'round';

export interface FollowAlongWorkCursor {
  /** 1-based round number where actual crocheting progress sits */
  roundNumber: number;
  /** Number of stitches already completed in roundNumber (0 .. round.stitchCount) */
  completedStitchesInRound: number;
}

export interface FollowAlongViewCursor {
  /** 1-based round number currently being previewed/inspected */
  roundNumber: number;
  /** Optional 0-based stitch index being inspected inside roundNumber */
  stitchIndex?: number;
}

export interface FollowAlongProgress {
  /** Backward-compatible mirror of workCursor.roundNumber (1-based) */
  currentRound: number;
  /** Backward-compatible mirror of workCursor.completedStitchesInRound */
  completedStitchesInRound: number;
  /** M3.3.1 Authoritative work progress cursor (never overwritten by browsing) */
  workCursor?: FollowAlongWorkCursor;
  /** M3.3.1 Non-destructive inspection cursor when viewing another round/stitch */
  viewCursor?: FollowAlongViewCursor | null;
  /** Unique sorted 1-based round numbers marked complete */
  completedRounds: number[];
  /** Legacy numeric acknowledged round numbers (kept for .hookflow backward compatibility) */
  acknowledgedEvents: number[];
  /** M3.3.1 Stable string IDs of acknowledged structural checkpoints */
  acknowledgedEventIds?: string[];
  /** M3.3.1 Stable string IDs of explicitly skipped structural checkpoints (audited) */
  skippedEventIds?: string[];
  /** M3.3.1 Program-derived fingerprint binding this progress to a specific compiled design */
  designFingerprint?: string;
  /** M3.3.1 Per-round program signatures for granular compatibility detection */
  roundFingerprints?: string[];
  /** Optional ISO timestamp of the most recent craft update */
  updatedAt?: string;
}

export interface FollowAlongStitchGuide {
  /** 0-based index within the current round */
  indexInRound: number;
  /** 1-based stitch number within the current round */
  stitchNumber: number;
  /** Global StitchNode ID */
  stitchId: number;
  /** Underlying stitch topology kind */
  kind: StitchKind;
  /** Stitch height operation */
  heightOp: StitchHeightOp;
  /** Loop insertion anchor */
  anchor: StitchAnchor;
  /** Actual yarn color hex */
  yarnColor: string;
  /** Whether this stitch has an explicit per-stitch color override */
  isColorOverride: boolean;
  /** Short symbolic token in selected notation (e.g. "X", "V①", "X(BLO)", "dc") */
  shortToken: string;
  /** Clear human-readable instruction for this single stitch */
  actionLabel: string;
  /** Detailed cue (e.g. parent anchor hint, inc arm role, color change cue, upcoming color prep) */
  detailCue: string;
  /** Exact parent stitch IDs in the previous round */
  parentIds: number[];
  /** 1-based indices within parent round(s) for human reading */
  parentPositionsLabel: string | null;
  /** Optional advance cue when the very next stitch switches to a different yarn color */
  upcomingColorChangeHex?: string | null;
}

export interface FollowAlongStitchGroup {
  /** 0-based group index inside the round */
  groupIndex: number;
  /** Total number of groups in this round */
  totalGroups: number;
  /** 0-based first stitch index (inclusive) */
  startStitchIndex: number;
  /** 0-based last stitch index (inclusive) */
  endStitchIndex: number;
  /** Number of stitches in this group */
  stitchCount: number;
  /** Human-readable group notation (e.g. "4X, V" or "2 sc, inc") */
  label: string;
  /** True when derived from an exact periodic repeat unit (e.g. (4X, V) × 6) */
  isPeriodicRepeat: boolean;
}

export interface FollowAlongStructuralAlert {
  /** Stable semantic checkpoint ID */
  id: string;
  kind:
    | 'split'
    | 'split_reattach'
    | 'merge'
    | 'execution_transition'
    | 'color_change'
    | 'intra_color_change'
    | 'anchor_round'
    | 'foundation'
    | 'joined_turning';
  severity: 'important' | 'info';
  title: string;
  detail: string;
  requiresAck: boolean;
  /** 1-based round number this alert applies to */
  roundNumber: number;
  /** Optional target branch ID when tied to a split/reattach/merge */
  branchId?: number;
}

export interface FollowAlongViewportFocus {
  /** Global StitchNode ID currently being worked or inspected (highlighted with halo) */
  activeStitchId: number | null;
  /** Parent StitchNode IDs that the hook inserts into for the active stitch */
  parentStitchIds: number[];
  /** Number of completed stitches within activeRound (0..round.stitchCount) */
  completedCountInActiveRound: number;
}

export interface FollowAlongCompatibilityReport {
  status: 'compatible' | 'future_only_changed' | 'conflict';
  reason: string;
  changedCompletedRounds: number[];
  workRoundChanged: boolean;
  hasWorkProgress: boolean;
}

// ============================================================================
// M3.4: AutoKnit-Inspired Continuous Execution Planning & Yarn Tracing Types
// ============================================================================

export type ExecutionEntryAction =
  | 'start_magic_ring'
  | 'start_open_chain'
  | 'continue_split_branch'
  | 'reattach_split_branch'
  | 'merge_join_continue'
  | 'start_independent_branch';

export type ExecutionExitAction =
  | 'continue_to_child'
  | 'continue_to_merge'
  | 'fasten_off_terminal'
  | 'fasten_off_hold_loops'
  | 'finish_work';

export type ExecutionTransitionKind =
  | 'continue_split'
  | 'fasten_off_and_reattach'
  | 'hold_loops_and_reattach'
  | 'hold_loops_and_start_independent'
  | 'merge_join_continue';

export interface ExecutionSegment {
  segmentIndex: number;
  branchId: number;
  branchLabel: string;
  startRound: number;
  endRound: number;
  roundCount: number;
  stitchCount: number;
  /** 1-based sequential yarn strand index used across this unbroken segment */
  yarnStrandId: number;
  entryAction: ExecutionEntryAction;
  exitAction: ExecutionExitAction;
  prerequisiteBranchIds: number[];
  reattachParentRound?: number;
  reattachParentBranchId?: number;
  reattachParentStitchIndex?: number;
  heldLiveLoopsCount?: number;
  summary: string;
}

export interface ExecutionTransition {
  id: string;
  kind: ExecutionTransitionKind;
  fromSegmentIndex: number;
  toSegmentIndex: number;
  fromBranchId: number;
  toBranchId: number;
  fromBranchLabel: string;
  toBranchLabel: string;
  /** 1-based round number immediately before this transition */
  afterRound: number;
  /** 1-based round number immediately after this transition */
  beforeRound: number;
  requiresYarnCut: boolean;
  holdsLiveLoops: boolean;
  heldLiveLoopsCount: number;
  requiresReattach: boolean;
  reattachParentRound?: number;
  reattachParentStitchIndex?: number;
  instructionCn: string;
  instructionUs: string;
}

export interface ExecutionPlanMetrics {
  segmentCount: number;
  branchSwitchCount: number;
  yarnCutCount: number;
  reattachCount: number;
  independentStartCount: number;
  totalYarnStrands: number;
  maxWorkingStrands: number;
  maxConcurrentOpenBranches: number;
  maxHeldLiveLoops: number;
  meanContinuousSegmentRounds: number;
  interleavedBranchCount: number;
  baselineIsoValueSwitches: number;
  baselineInterleavedBranches: number;
  valid: boolean;
  errors: string[];
}

export interface CrochetExecutionPlan {
  schemaVersion: 'HookFlow-ExecPlan-v1';
  orderedBranchIds: number[];
  segments: ExecutionSegment[];
  transitions: ExecutionTransition[];
  metrics: ExecutionPlanMetrics;
}



