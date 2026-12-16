export type StitchKind = 'MR' | 'sc' | 'inc' | 'dec';

export type StitchHeightOp = 'slst' | 'sc' | 'hdc' | 'dc';

export type StitchAnchor = 'both' | 'BLO' | 'FLO';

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
  | 'stripe_jog';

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
  color: string;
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
  color: string;
  /** True if color came from Block 1 carrier_overrides */
  hasColorOverride?: boolean;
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

/**
 * CSN v1/v2 (Crochet Structure Notation):
 * Three-block intermediate representation inspired by KSN v1, extended with Reeb Graph branches & anchors.
 */
export interface CSNContainer {
  block1_metadata: {
    schemaVersion: 'CSN-v1';
    constructionMode: 'spiral_round' | 'geodesic_reeb';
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
  validation: CSNValidationReport;
}

export interface CrochetRound {
  roundNumber: number;
  stitchCount: number;
  prevStitchCount: number;
  yScene: number;
  meanRadiusScene: number;
  perimeterCm: number;
  color: string;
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
  /** L4 craft-level crochetability audit report */
  craftAudit?: CraftAuditReport;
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
