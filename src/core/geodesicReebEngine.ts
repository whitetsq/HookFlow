import { auditCrochetCraft } from './craftAudit';
import { compileCrochetProgram, replayAndVerifyCrochetProgram } from './crochetProgram';
import { buildCrochetExecutionPlan, planBranchExecutionSchedule } from './executionPlanner';
import {
  formatRoundFromStitches,
  scheduleRoundOperations,
  validateCrochetGraph,
} from './crochetEngine';
import {
  computeLoopMeridionalStep,
  resampleLoopUniform,
  solveGeometricReebGraph,
  type GeometricReebBranch,
  type IsoLoop,
  type IsoPoint,
  type ReebSolveOptions,
  type Vec3,
} from './reebTopologySolver';
import type {
  BranchAttachment,
  BranchAttachmentInterval,
  BranchRealizabilityStatus,
  BranchRealizabilitySummary,
  BranchStabilityAnomaly,
  BranchStabilityDiagnostics,
  CrochetPatternResult,
  CrochetRound,
  CSNContainer,
  GrowthDirection,
  LoopEdge,
  ParsedMeshSummary,
  ReebBranchSummary,
  RoundJoinMode,
  StitchAnchor,
  StitchHeightOp,
  StitchKind,
  StitchMeshFace,
  StitchNode,
  TopologyEvent,
  YarnGauge,
} from './types';

/**
 * Convert a set of 1-based stitch indices on a circular parent round of length `totalParentCount`
 * into contiguous inclusive intervals ordered cyclically (handling wrap-around from N -> 1 cleanly).
 */
export function buildCircularParentIntervals(
  oneBasedIndices: number[],
  totalParentCount: number,
): {
  parentStitchIndices: number[];
  intervals: BranchAttachmentInterval[];
  wrapsAround: boolean;
} {
  const uniqueSorted = Array.from(
    new Set(oneBasedIndices.filter((n) => Number.isInteger(n) && n >= 1 && n <= totalParentCount)),
  ).sort((a, b) => a - b);

  if (uniqueSorted.length === 0) {
    return { parentStitchIndices: [], intervals: [], wrapsAround: false };
  }

  const runs: BranchAttachmentInterval[] = [];
  let start = uniqueSorted[0];
  let end = uniqueSorted[0];
  for (let i = 1; i < uniqueSorted.length; i++) {
    if (uniqueSorted[i] === end + 1) {
      end = uniqueSorted[i];
    } else {
      runs.push({ start, end });
      start = uniqueSorted[i];
      end = uniqueSorted[i];
    }
  }
  runs.push({ start, end });

  const wrapsAround =
    runs.length >= 2 && runs[0].start === 1 && runs[runs.length - 1].end === totalParentCount;

  const orderedIntervals = wrapsAround
    ? [runs[runs.length - 1], runs[0], ...runs.slice(1, -1)]
    : runs;

  const parentStitchIndices: number[] = [];
  for (const iv of orderedIntervals) {
    for (let k = iv.start; k <= iv.end; k++) {
      parentStitchIndices.push(k);
    }
  }

  return {
    parentStitchIndices,
    intervals: orderedIntervals,
    wrapsAround,
  };
}

function formatAttachmentIntervalsCn(
  intervals: BranchAttachmentInterval[],
  wrapsAround: boolean,
  stitchCount: number,
): string {
  if (intervals.length === 0) return '第 1 针';
  const segs = intervals.map((iv) =>
    iv.start === iv.end ? `第 ${iv.start} 针` : `第 ${iv.start}–${iv.end} 针`,
  );
  const joined = segs.join('、');
  if (wrapsAround) {
    return `${joined}（跨圈首尾，共 ${stitchCount} 针）`;
  }
  return `${joined}（共 ${stitchCount} 针）`;
}

const BRANCH_PALETTE = [
  '#3B5582', // Primary trunk (or user mesh color)
  '#3E6B5C', // Branch 1 (Sage)
  '#B86B22', // Branch 2 (Ochre)
  '#7D4E7D', // Branch 3 (Plum)
  '#4A7C8C', // Branch 4 (Teal)
  '#9E4B4B', // Branch 5 (Terracotta)
];

const MAX_TOTAL_DISCRETIZED_ROUNDS = 96;

function cloneIsoLoop(src: IsoLoop, newId: number, levelIndex: number): IsoLoop {
  return {
    id: newId,
    levelIndex,
    isoValue: src.isoValue,
    points: src.points.map((p) => ({
      pos: { x: p.pos.x, y: p.pos.y, z: p.pos.z },
      normal: { x: p.normal.x, y: p.normal.y, z: p.normal.z },
    })),
    perimeterNorm: src.perimeterNorm,
    centroid: { x: src.centroid.x, y: src.centroid.y, z: src.centroid.z },
    meanNormal: { x: src.meanNormal.x, y: src.meanNormal.y, z: src.meanNormal.z },
    parentLoopIds: [],
    childLoopIds: [],
    branchId: src.branchId,
    isClosed: src.isClosed,
  };
}

function interpolateIsoLoops(
  a: IsoLoop,
  b: IsoLoop,
  frac: number,
  newId: number,
  levelIndex: number,
): IsoLoop {
  const sampleCount = 48;
  const ptsA = resampleLoopUniform(a.points, sampleCount);
  const ptsB = resampleLoopUniform(b.points, sampleCount, ptsA[0]?.pos);

  const points: IsoPoint[] = [];
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let nxSum = 0;
  let nySum = 0;
  let nzSum = 0;

  for (let i = 0; i < sampleCount; i++) {
    const pa = ptsA[i];
    const pb = ptsB[i];
    const x = pa.pos.x + (pb.pos.x - pa.pos.x) * frac;
    const y = pa.pos.y + (pb.pos.y - pa.pos.y) * frac;
    const z = pa.pos.z + (pb.pos.z - pa.pos.z) * frac;
    const nx = pa.normal.x + (pb.normal.x - pa.normal.x) * frac;
    const ny = pa.normal.y + (pb.normal.y - pa.normal.y) * frac;
    const nz = pa.normal.z + (pb.normal.z - pa.normal.z) * frac;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    points.push({
      pos: { x, y, z },
      normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
    });
    cx += x;
    cy += y;
    cz += z;
    nxSum += nx / nLen;
    nySum += ny / nLen;
    nzSum += nz / nLen;
  }

  let perim = 0;
  for (let i = 0; i < sampleCount; i++) {
    const p0 = points[i].pos;
    const p1 = points[(i + 1) % sampleCount].pos;
    perim += Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
  }
  const mnLen = Math.hypot(nxSum, nySum, nzSum) || 1;

  return {
    id: newId,
    levelIndex,
    isoValue: a.isoValue + (b.isoValue - a.isoValue) * frac,
    points,
    perimeterNorm: perim,
    centroid: { x: cx / sampleCount, y: cy / sampleCount, z: cz / sampleCount },
    meanNormal: { x: nxSum / mnLen, y: nySum / mnLen, z: nzSum / mnLen },
    parentLoopIds: [],
    childLoopIds: [],
    branchId: a.branchId,
    isClosed: a.isClosed && b.isClosed,
  };
}

/**
 * Discretize a single Stage-1 GeometricReebBranch into `plannedRounds` uniformly spaced crochet loops
 * along its meridional surface-arc parameter, smoothly interpolating between bracketing high-res loops.
 */
function discretizeBranchLoops(
  branch: GeometricReebBranch,
  plannedRounds: number,
  nextLoopIdRef: { id: number },
): IsoLoop[] {
  const src = branch.loops;
  const m = src.length;
  if (m === 0 || plannedRounds <= 0) return [];

  if (plannedRounds === 1) {
    return [cloneIsoLoop(src[Math.floor(m / 2)], nextLoopIdRef.id++, 0)];
  }
  if (m === 1) {
    return Array.from({ length: plannedRounds }, (_, j) =>
      cloneIsoLoop(src[0], nextLoopIdRef.id++, j),
    );
  }

  const cumS = new Float64Array(m);
  for (let i = 1; i < m; i++) {
    cumS[i] = cumS[i - 1] + computeLoopMeridionalStep(src[i - 1], src[i]);
  }
  const totalS = cumS[m - 1];

  const out: IsoLoop[] = [];
  for (let j = 0; j < plannedRounds; j++) {
    const u = j / (plannedRounds - 1);
    const id = nextLoopIdRef.id++;
    if (totalS < 1e-6) {
      const idx = Math.min(m - 1, Math.round(u * (m - 1)));
      out.push(cloneIsoLoop(src[idx], id, j));
      continue;
    }

    const targetS = u * totalS;
    let lo = 0;
    let hi = m - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cumS[mid] <= targetS) lo = mid;
      else hi = mid;
    }
    const segLen = cumS[hi] - cumS[lo];
    const frac = segLen > 1e-7 ? Math.max(0, Math.min(1, (targetS - cumS[lo]) / segLen)) : 0;

    if (frac <= 0.02) {
      out.push(cloneIsoLoop(src[lo], id, j));
    } else if (frac >= 0.98) {
      out.push(cloneIsoLoop(src[hi], id, j));
    } else {
      out.push(interpolateIsoLoops(src[lo], src[hi], frac, id, j));
    }
  }

  for (let j = 1; j < out.length; j++) {
    out[j - 1].childLoopIds.push(out[j].id);
    out[j].parentLoopIds.push(out[j - 1].id);
  }

  return out;
}

/**
 * Compile an arbitrary 3D triangle mesh into a multi-branch CSN v1/v2 Crochet Pattern via two decoupled stages:
 * - Stage 1 (`solveGeometricReebGraph`): Gauge-independent high-resolution Reeb Graph topology extraction.
 * - Stage 2 (Craft Realizability & Per-Branch Discretization): Evaluates physical stitch/row realizability
 *   against `(heightCm, gauge)` and discretizes every geometric branch cleanly without dropping handles or ears.
 */
export function compileMeshGeodesicReeb(
  parsed: ParsedMeshSummary,
  gauge: YarnGauge,
  heightCm: number,
  staggered: boolean,
  direction: GrowthDirection,
  baseYarnColor: string,
  openTop: boolean,
  carrierOverrides: Record<number, string> = {},
  stitchOverrides: Record<number, StitchHeightOp> = {},
  roundJoinMode: RoundJoinMode = 'spiral',
  anchorOverrides: Record<number, StitchAnchor> = {},
  geodesicOptions: ReebSolveOptions = {},
): CrochetPatternResult | null {
  if (!parsed.normalizedVertices || !parsed.triangles || parsed.triangles.length < 12) {
    return null;
  }

  // Stage 1: Gauge-independent high-resolution geometric Reeb topology
  const geoGraph = solveGeometricReebGraph(
    parsed.normalizedVertices,
    parsed.triangles,
    direction,
    openTop,
    geodesicOptions,
  );
  if (!geoGraph || geoGraph.branches.length === 0) {
    return null;
  }

  const { welded, maxGeodesicNorm, geodesicPeakCount } = geoGraph;
  const branchCount = geoGraph.branches.length;

  // Assign readable branch labels & topology visualization palette (never mixed into real yarn color)
  const branchLabelMap = new Map<number, string>();
  const branchColorMap = new Map<number, string>();
  for (const gb of geoGraph.branches) {
    const b = gb.id;
    const parents = gb.parentBranchIds.length;
    const children = gb.childBranchIds.length;
    if (b === 0) {
      branchLabelMap.set(b, branchCount === 1 ? '主体' : parents === 0 && children === 0 ? '主体' : '主干 B0');
      branchColorMap.set(b, baseYarnColor);
    } else if (parents > 1) {
      branchLabelMap.set(b, `合流躯干 B${b}`);
      branchColorMap.set(b, baseYarnColor);
    } else if (parents === 1) {
      branchLabelMap.set(b, `分支 B${b}`);
      branchColorMap.set(b, BRANCH_PALETTE[b % BRANCH_PALETTE.length]);
    } else {
      branchLabelMap.set(b, `起针枝 B${b}`);
      branchColorMap.set(b, BRANCH_PALETTE[b % BRANCH_PALETTE.length]);
    }
  }

  // Stage 2A: Compute physical per-branch round budgets & craft realizability metrics
  const rawBranchRounds = new Map<number, number>();
  let totalRawRounds = 0;
  for (const gb of geoGraph.branches) {
    const physicalLenCm = gb.surfaceLengthNorm * heightCm;
    const rawR = Math.max(0.5, physicalLenCm / gauge.rowHeightCm);
    rawBranchRounds.set(gb.id, rawR);
    totalRawRounds += rawR;
  }

  const budgetScale =
    totalRawRounds > MAX_TOTAL_DISCRETIZED_ROUNDS ? MAX_TOTAL_DISCRETIZED_ROUNDS / totalRawRounds : 1;
  const levelSamplingClamped = totalRawRounds > MAX_TOTAL_DISCRETIZED_ROUNDS;

  const plannedRoundsByBranch = new Map<number, number>();
  const branchRealizability: BranchRealizabilitySummary[] = [];

  for (const gb of geoGraph.branches) {
    const physicalLengthCm = Number((gb.surfaceLengthNorm * heightCm).toFixed(2));
    const minPerimeterCm = Number((gb.minPerimeterNorm * heightCm).toFixed(2));
    const meanPerimeterCm = Number((gb.meanPerimeterNorm * heightCm).toFixed(2));
    const estimatedMinStitches = Number((minPerimeterCm / gauge.stitchWidthCm).toFixed(1));
    const estimatedMeanStitches = Number((meanPerimeterCm / gauge.stitchWidthCm).toFixed(1));
    const estimatedRawRounds = Number((rawBranchRounds.get(gb.id) ?? 1).toFixed(1));

    const minRoundsFloor = branchCount === 1 ? 8 : 2;
    const plannedRounds = Math.max(
      minRoundsFloor,
      Math.round((rawBranchRounds.get(gb.id) ?? minRoundsFloor) * budgetScale),
    );
    plannedRoundsByBranch.set(gb.id, plannedRounds);

    const lbl = branchLabelMap.get(gb.id) ?? `B${gb.id}`;
    let status: BranchRealizabilityStatus = 'ok';
    let recommendation: string | undefined;

    if (branchCount > 1 && (estimatedMeanStitches < 5.2 || estimatedRawRounds < 1.5)) {
      status = 'very_narrow';
      recommendation = `${lbl}（平均周长 ${meanPerimeterCm}cm，约 ${estimatedMeanStitches} 针 × 理论 ${estimatedRawRounds} 圈）在当前 ${gauge.hookMm}mm 针距下偏细/偏短：系统已完整保留该分支拓扑（按最低 ${plannedRounds} 圈展开），建议调大成品高度、改用更细线材，或单独钩织后缝合。`;
    } else if (branchCount > 1 && (estimatedMeanStitches < 6.8 || estimatedRawRounds < 2.4)) {
      status = 'tight';
      recommendation = `${lbl}（平均周长 ${meanPerimeterCm}cm，约 ${estimatedMeanStitches} 针 × ${plannedRounds} 圈）在当前针距下略紧凑，实钩时建议控制拉线张力或适当增大成品尺寸。`;
    }

    branchRealizability.push({
      branchId: gb.id,
      branchLabel: lbl,
      physicalLengthCm,
      minPerimeterCm,
      meanPerimeterCm,
      estimatedMinStitches,
      estimatedMeanStitches,
      estimatedRawRounds,
      plannedRounds,
      isHandleCycle: gb.isHandleCycle,
      isTerminal: gb.isTerminal,
      status,
      recommendation,
    });
  }

  // Stage 2B: Discretize each geometric branch independently & wire exact split/merge junctions
  const nextLoopIdRef = { id: 0 };
  const discretizedByBranch = new Map<number, IsoLoop[]>();
  const loopById = new Map<number, IsoLoop>();

  for (const gb of geoGraph.branches) {
    const planned = plannedRoundsByBranch.get(gb.id) ?? 2;
    const loops = discretizeBranchLoops(gb, planned, nextLoopIdRef);
    discretizedByBranch.set(gb.id, loops);
    for (const lp of loops) {
      loopById.set(lp.id, lp);
    }
  }

  for (const gb of geoGraph.branches) {
    const childLoops = discretizedByBranch.get(gb.id);
    if (!childLoops || childLoops.length === 0) continue;
    const cFirst = childLoops[0];
    for (const pBid of gb.parentBranchIds) {
      const parentLoops = discretizedByBranch.get(pBid);
      if (!parentLoops || parentLoops.length === 0) continue;
      const pLast = parentLoops[parentLoops.length - 1];
      if (!pLast.childLoopIds.includes(cFirst.id)) pLast.childLoopIds.push(cFirst.id);
      if (!cFirst.parentLoopIds.includes(pLast.id)) cFirst.parentLoopIds.push(pLast.id);
    }
  }

  // M3.4 Continuous Execution Planner: decouple topological branch extraction from hand-crochet order.
  // Eliminates mid-branch alternation (B1->B2->B1->B2), minimizes yarn cuts & held live loops,
  // while strictly preserving every parent-before-child DAG dependency.
  const plannableBranches = geoGraph.branches.map((gb) => ({
    id: gb.id,
    label: branchLabelMap.get(gb.id) ?? `B${gb.id}`,
    parentBranchIds: [...gb.parentBranchIds],
    childBranchIds: [...gb.childBranchIds],
    loops: discretizedByBranch.get(gb.id) ?? [],
  }));
  const schedule = planBranchExecutionSchedule(plannableBranches, heightCm, gauge.stitchWidthCm);
  const orderedLoops: IsoLoop[] = schedule.orderedLoopIds
    .map((id) => loopById.get(id))
    .filter((lp): lp is IsoLoop => Boolean(lp));
  const branchExecOrder = new Map<number, number>();
  schedule.orderedBranchIds.forEach((bid, idx) => branchExecOrder.set(bid, idx));

  if (orderedLoops.length < 4) {
    return null;
  }

  // 3. Compile ordered discretized IsoLoops into CrochetRounds & StitchNodes
  const sceneScale = 2.2 / Math.max(heightCm, 1);
  const rounds: CrochetRound[] = [];
  const loopToRound = new Map<number, CrochetRound>();
  const events: TopologyEvent[] = [];
  const recordedSplits = new Set<number>();

  let stitchGlobalId = 0;
  let maxWidthCm = 0;

  for (let rIdx = 0; rIdx < orderedLoops.length; rIdx++) {
    const isoLoop = orderedLoops[rIdx];
    const perimCm = isoLoop.perimeterNorm * heightCm;
    const meanRadiusCm = perimCm / (Math.PI * 2);
    if (meanRadiusCm * 2 > maxWidthCm) maxWidthCm = meanRadiusCm * 2;

    const parentLoops = isoLoop.parentLoopIds
      .map((pid) => loopById.get(pid)!)
      .filter((p) => p && loopToRound.has(p.id));

    const branchColor = branchColorMap.get(isoLoop.branchId) ?? baseYarnColor;
    const branchLabel = branchLabelMap.get(isoLoop.branchId) ?? `B${isoLoop.branchId}`;

    let parentStitchesPool: StitchNode[] = [];
    let isSplitChild = false;
    let isMergeChild = false;

    if (parentLoops.length === 1) {
      const pLoop = parentLoops[0];
      const pRound = loopToRound.get(pLoop.id)!;
      if (pLoop.childLoopIds.length > 1) {
        isSplitChild = true;
        const siblings = pLoop.childLoopIds
          .map((cid) => loopById.get(cid)!)
          .filter(Boolean)
          .sort(
            (a, b) =>
              (branchExecOrder.get(a.branchId) ?? 999) - (branchExecOrder.get(b.branchId) ?? 999) ||
              a.branchId - b.branchId,
          );
        const partitionBySibling = new Map<number, StitchNode[]>();
        for (const sib of siblings) partitionBySibling.set(sib.id, []);

        for (const pst of pRound.stitches) {
          const pVec: Vec3 = {
            x: pst.position[0] / (heightCm * sceneScale),
            y: pst.position[1] / (heightCm * sceneScale),
            z: pst.position[2] / (heightCm * sceneScale),
          };
          let bestSibId = siblings[0]?.id ?? isoLoop.id;
          let bestD = Infinity;
          for (const sib of siblings) {
            const step = Math.max(1, Math.floor(sib.points.length / 12));
            for (let k = 0; k < sib.points.length; k += step) {
              const sp = sib.points[k].pos;
              const d = Math.hypot(pVec.x - sp.x, pVec.y - sp.y, pVec.z - sp.z);
              if (d < bestD) {
                bestD = d;
                bestSibId = sib.id;
              }
            }
          }
          partitionBySibling.get(bestSibId)?.push(pst);
        }

        // Guarantee every split sibling receives at least 2 parent stitches even on extreme coarse gauges
        for (const sib of siblings) {
          const pool = partitionBySibling.get(sib.id)!;
          if (pool.length === 0 && pRound.stitches.length >= siblings.length) {
            // Find closest stitch from largest sibling pool and transfer it
            let largestSib = siblings[0];
            for (const cand of siblings) {
              if ((partitionBySibling.get(cand.id)?.length ?? 0) > (partitionBySibling.get(largestSib.id)?.length ?? 0)) {
                largestSib = cand;
              }
            }
            const donor = partitionBySibling.get(largestSib.id)!;
            if (donor.length >= 2) {
              let bestIdx = 0;
              let bestD = Infinity;
              for (let i = 0; i < donor.length; i++) {
                const pst = donor[i];
                const d = Math.hypot(
                  pst.position[0] / (heightCm * sceneScale) - sib.centroid.x,
                  pst.position[1] / (heightCm * sceneScale) - sib.centroid.y,
                  pst.position[2] / (heightCm * sceneScale) - sib.centroid.z,
                );
                if (d < bestD) {
                  bestD = d;
                  bestIdx = i;
                }
              }
              pool.push(donor.splice(bestIdx, 1)[0]);
            }
          }
        }

        const rawPool = partitionBySibling.get(isoLoop.id) ?? [];
        const stitchByOneBased = new Map<number, StitchNode>();
        for (const st of pRound.stitches) stitchByOneBased.set(st.indexInRound + 1, st);
        const ownCircular = buildCircularParentIntervals(
          rawPool.map((st) => st.indexInRound + 1),
          pRound.stitchCount,
        );
        parentStitchesPool = ownCircular.parentStitchIndices
          .map((idx1) => stitchByOneBased.get(idx1))
          .filter((st): st is StitchNode => Boolean(st));

        if (!recordedSplits.has(pLoop.id)) {
          recordedSplits.add(pLoop.id);
          const childBranches = siblings.map((s) => s.branchId);
          const attachments: BranchAttachment[] = siblings.map((sib) => {
            const pool = partitionBySibling.get(sib.id) ?? [];
            const circ = buildCircularParentIntervals(
              pool.map((st) => st.indexInRound + 1),
              pRound.stitchCount,
            );
            const lbl = branchLabelMap.get(sib.branchId) ?? `B${sib.branchId}`;
            return {
              childBranchId: sib.branchId,
              childBranchLabel: lbl,
              parentRoundNumber: pRound.roundNumber,
              parentRoundStitchCount: pRound.stitchCount,
              parentStitchIndices: circ.parentStitchIndices,
              intervals: circ.intervals,
              wrapsAround: circ.wrapsAround,
              stitchCount: circ.parentStitchIndices.length,
            };
          });

          const rangeParts = attachments.map((att, idx) => {
            const rangeStr = formatAttachmentIntervalsCn(
              att.intervals,
              att.wrapsAround,
              att.stitchCount,
            );
            const startIdx = att.intervals[0]?.start ?? 1;
            return idx === 0
              ? `主线继续钩 ${att.childBranchLabel}（承接 R${pRound.roundNumber} ${rangeStr} + 2ch 链桥成环）`
              : `${att.childBranchLabel} 留线后于 R${pRound.roundNumber} 第 ${startIdx} 针处重新接线（承接 R${pRound.roundNumber} ${rangeStr}，并挑 2ch 链桥背侧成环）`;
          });

          events.push({
            kind: 'split',
            roundNumber: rIdx + 1,
            branchId: pLoop.branchId,
            relatedBranchIds: childBranches,
            bridgeStitches: 2,
            attachments,
            note: `分叉 Split：${branchLabelMap.get(pLoop.branchId)} 分裂为 ${childBranches.map((cb) => branchLabelMap.get(cb)).join(' + ')}（链桥 2 ch 隔断）`,
            actionDetail: `在 R${pRound.roundNumber}（${pRound.stitchCount} 针）完成后：${rangeParts.join('；')}。`,
          });
        }
      } else {
        parentStitchesPool = pRound.stitches;
      }
    } else if (parentLoops.length > 1) {
      isMergeChild = true;
      const mergeParts: string[] = [];
      const orderedParentLoops = [...parentLoops].sort(
        (a, b) =>
          (branchExecOrder.get(a.branchId) ?? 999) - (branchExecOrder.get(b.branchId) ?? 999) ||
          a.branchId - b.branchId,
      );
      for (const pl of orderedParentLoops) {
        const pr = loopToRound.get(pl.id)!;
        parentStitchesPool.push(...pr.stitches);
        mergeParts.push(
          `${branchLabelMap.get(pl.branchId) ?? `B${pl.branchId}`}（R${pr.roundNumber}，${pr.stitchCount} 针）`,
        );
      }
      const cxScene = isoLoop.centroid.x * heightCm * sceneScale;
      const czScene = isoLoop.centroid.z * heightCm * sceneScale;
      parentStitchesPool.sort(
        (a, b) =>
          Math.atan2(a.position[2] - czScene, a.position[0] - cxScene) -
          Math.atan2(b.position[2] - czScene, b.position[0] - cxScene),
      );

      events.push({
        kind: 'merge',
        roundNumber: rIdx + 1,
        branchId: isoLoop.branchId,
        relatedBranchIds: parentLoops.map((p) => p.branchId),
        bridgeStitches: 2,
        note: `合流 Merge：${parentLoops.map((p) => branchLabelMap.get(p.branchId)).join(' + ')} 边钩边连合并为 ${branchLabel}`,
        actionDetail: `将 ${mergeParts.join(' 与 ')} 贴合对齐，用 2 针引拔/链桥桥接首尾，沿外圈连续挑钩合并为 ${branchLabel}（R${rIdx + 1}）。`,
      });
    }

    let targetCount = Math.max(6, Math.round(perimCm / gauge.stitchWidthCm));
    const isSeedRound = parentStitchesPool.length === 0;
    const isOpenRimSeed = isSeedRound && openTop && direction === 'top-down';
    if (isSeedRound && !isOpenRimSeed) {
      targetCount = Math.max(6, Math.min(12, Math.round(perimCm / gauge.stitchWidthCm)));
    }
    const prevCount = isSeedRound ? 0 : parentStitchesPool.length;

    let anchor: StitchAnchor = 'both';
    if (parentLoops.length === 1 && !isSplitChild) {
      const pLoop = parentLoops[0];
      let pNy = 0;
      for (const pt of pLoop.points) pNy += pt.normal.y;
      pNy /= Math.max(1, pLoop.points.length);

      let cNy = 0;
      for (const pt of isoLoop.points) cNy += pt.normal.y;
      cNy /= Math.max(1, isoLoop.points.length);

      const pTilt = Math.asin(Math.max(-1, Math.min(1, pNy)));
      const cTilt = Math.asin(Math.max(-1, Math.min(1, cNy)));
      const angleDeg = (Math.abs(cTilt - pTilt) * 180) / Math.PI;
      if (angleDeg > 55) {
        anchor = 'BLO';
        events.push({
          kind: 'crease_blo',
          roundNumber: rIdx + 1,
          branchId: isoLoop.branchId,
          relatedBranchIds: [isoLoop.branchId],
          note: `法向折角 ${Math.round(angleDeg)}° → 自动切换 BLO（仅挑后半针）立起硬折角`,
        });
      }
    }

    const { operations, actualCount, curvatureWarning, incCount, decCount } = scheduleRoundOperations(
      prevCount,
      targetCount,
      isSeedRound ? 0 : rIdx,
      staggered,
      isOpenRimSeed,
    );

    const alignRef =
      parentStitchesPool.length > 0
        ? {
            x: parentStitchesPool[0].position[0] / (heightCm * sceneScale),
            y: parentStitchesPool[0].position[1] / (heightCm * sceneScale),
            z: parentStitchesPool[0].position[2] / (heightCm * sceneScale),
          }
        : undefined;

    const sampledPts = resampleLoopUniform(isoLoop.points, actualCount, alignRef);

    const expandedKinds: StitchKind[] = [];
    const expandedParents: number[][] = [];
    if (isSeedRound) {
      for (let i = 0; i < actualCount; i++) {
        expandedKinds.push('MR');
        expandedParents.push([]);
      }
    } else {
      let pCur = 0;
      const pLen = parentStitchesPool.length;
      for (const op of operations) {
        const p0 = parentStitchesPool[pCur % pLen];
        if (op === 'inc') {
          expandedKinds.push('inc', 'inc');
          expandedParents.push([p0.id], [p0.id]);
          pCur += 1;
        } else if (op === 'dec') {
          const p1 = parentStitchesPool[(pCur + 1) % pLen];
          expandedKinds.push('dec');
          expandedParents.push(p0.id === p1.id ? [p0.id] : [p0.id, p1.id]);
          pCur += 2;
        } else {
          expandedKinds.push('sc');
          expandedParents.push([p0.id]);
          pCur += 1;
        }
      }
    }

    const parentPosById = new Map<number, [number, number, number]>();
    for (const ps of parentStitchesPool) parentPosById.set(ps.id, ps.position);

    const ratios: number[] = [];
    const rawCoords: Array<[number, number, number]> = sampledPts.map((sp) => [
      sp.pos.x * heightCm * sceneScale,
      Math.max(0.025, sp.pos.y * heightCm * sceneScale),
      sp.pos.z * heightCm * sceneScale,
    ]);

    let minRatio = Infinity;
    let maxRatio = -Infinity;
    for (let i = 0; i < actualCount; i++) {
      const pids = expandedParents[i];
      if (pids.length > 0 && parentPosById.has(pids[0])) {
        const pp = parentPosById.get(pids[0])!;
        const cp = rawCoords[i];
        const distCm = Math.hypot(cp[0] - pp[0], cp[1] - pp[1], cp[2] - pp[2]) / sceneScale;
        const rVal = distCm / gauge.rowHeightCm;
        ratios.push(rVal);
        if (rVal < minRatio) minRatio = rVal;
        if (rVal > maxRatio) maxRatio = rVal;
      } else {
        ratios.push(1.0);
      }
    }
    const useAdaptiveHeight = !isSeedRound && !isSplitChild && !isMergeChild && maxRatio - minRatio > 0.42;

    const stitches: StitchNode[] = [];
    for (let i = 0; i < actualCount; i++) {
      const cur = rawCoords[i];
      const next = rawCoords[(i + 1) % actualCount];
      const txRaw = next[0] - cur[0];
      const tyRaw = next[1] - cur[1];
      const tzRaw = next[2] - cur[2];
      const tLen = Math.hypot(txRaw, tyRaw, tzRaw) || 1;

      const sp = sampledPts[i];
      const loopId = stitchGlobalId++;

      let autoHeightOp: StitchHeightOp = 'sc';
      if (useAdaptiveHeight) {
        const rv = ratios[i];
        if (rv < 0.62) autoHeightOp = 'slst';
        else if (rv > 1.52) autoHeightOp = 'dc';
        else if (rv > 1.24) autoHeightOp = 'hdc';
      }

      const finalHeightOp: StitchHeightOp = stitchOverrides[loopId] ?? autoHeightOp;
      const overrideColor = carrierOverrides[loopId];
      const finalAnchor: StitchAnchor = anchorOverrides[loopId] ?? anchor;

      stitches.push({
        id: loopId,
        roundIndex: rIdx,
        indexInRound: i,
        branchId: isoLoop.branchId,
        kind: expandedKinds[i] ?? 'sc',
        heightOp: finalHeightOp,
        anchor: finalAnchor,
        position: cur,
        normal: [sp.normal.x, sp.normal.y, sp.normal.z],
        tangent: [txRaw / tLen, tyRaw / tLen, tzRaw / tLen],
        parentIds: expandedParents[i] ?? [],
        childIds: [],
        color: overrideColor ?? baseYarnColor,
        branchDisplayColor: branchColor,
        hasColorOverride: Boolean(overrideColor),
      });
    }

    const roundAnchor: StitchAnchor =
      stitches.length > 0 && stitches.every((s) => s.anchor === 'BLO')
        ? 'BLO'
        : stitches.length > 0 && stitches.every((s) => s.anchor === 'FLO')
          ? 'FLO'
          : 'both';

    const baseNotation = formatRoundFromStitches(
      operations,
      stitches,
      isSeedRound ? 0 : rIdx,
      {
        foundationMode: isOpenRimSeed ? 'open_chain' : 'magic_ring',
        roundJoinMode,
        roundAnchor,
      },
    );
    const prefixCn = [
      branchCount > 1 ? `[${branchLabel}]` : '',
      isSplitChild ? '分叉起针:' : '',
      isMergeChild ? '边钩边连:' : '',
      useAdaptiveHeight ? '变高适配:' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const prefixUs = [
      branchCount > 1 ? `[${branchLabel}]` : '',
      isSplitChild ? 'Split:' : '',
      isMergeChild ? 'Join:' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const roundColorCounts = new Map<string, number>();
    for (const st of stitches) {
      roundColorCounts.set(st.color, (roundColorCounts.get(st.color) ?? 0) + 1);
    }
    let roundYarnColor = baseYarnColor;
    let bestRoundColorCnt = -1;
    for (const [hex, cnt] of roundColorCounts.entries()) {
      if (cnt > bestRoundColorCnt) {
        bestRoundColorCnt = cnt;
        roundYarnColor = hex;
      }
    }

    const roundObj: CrochetRound = {
      roundNumber: rIdx + 1,
      stitchCount: actualCount,
      prevStitchCount: prevCount,
      yScene: isoLoop.centroid.y * heightCm * sceneScale,
      meanRadiusScene: meanRadiusCm * sceneScale,
      perimeterCm: Number(perimCm.toFixed(1)),
      color: roundYarnColor,
      branchDisplayColor: branchColor,
      branchId: isoLoop.branchId,
      branchLabel,
      anchor: roundAnchor,
      joinMode: roundJoinMode,
      foundationMode: isSeedRound ? (isOpenRimSeed ? 'open_chain' : 'magic_ring') : undefined,
      operations,
      cnText: prefixCn ? `${prefixCn} ${baseNotation.cnText}` : baseNotation.cnText,
      usText: prefixUs ? `${prefixUs} ${baseNotation.usText}` : baseNotation.usText,
      curvatureWarning,
      incCount,
      decCount,
      stitches,
    };

    rounds.push(roundObj);
    loopToRound.set(isoLoop.id, roundObj);
  }

  // 4. Build explicit CSN Block 2 structures (loops, Wale loopEdges, Course yarnPath, Stitch-Mesh faces, openLoops)
  const allLoops: StitchNode[] = [];
  const stitchById = new Map<number, StitchNode>();
  const yarnPath: number[] = [];
  for (const rd of rounds) {
    for (const st of rd.stitches) {
      allLoops.push(st);
      stitchById.set(st.id, st);
      yarnPath.push(st.id);
    }
  }

  const loopEdges: LoopEdge[] = [];
  for (const lp of allLoops) {
    for (const pid of lp.parentIds) {
      const parent = stitchById.get(pid);
      if (!parent) continue;
      parent.childIds.push(lp.id);
      const isCrossBranch = parent.branchId !== lp.branchId;
      const edgeKind = isCrossBranch
        ? 'join'
        : lp.kind === 'inc'
          ? 'inc'
          : lp.kind === 'dec'
            ? 'dec'
            : 'sc';
      loopEdges.push({ parentId: pid, childId: lp.id, kind: edgeKind });
    }
  }

  // Derive Stitch-Mesh faces on 1->1 continuing rounds
  const faces: StitchMeshFace[] = [];
  let faceId = 0;
  for (const isoLoop of orderedLoops) {
    if (isoLoop.parentLoopIds.length !== 1) continue;
    const pLoop = loopById.get(isoLoop.parentLoopIds[0]);
    if (!pLoop || pLoop.childLoopIds.length !== 1) continue;
    const rd = loopToRound.get(isoLoop.id);
    const prevRd = loopToRound.get(pLoop.id);
    if (!rd || !prevRd) continue;

    let stCursor = 0;
    let pCursor = 0;
    for (const op of rd.operations) {
      if (op === 'inc') {
        const c0 = rd.stitches[stCursor];
        const c1 = rd.stitches[stCursor + 1];
        const cNext = rd.stitches[(stCursor + 2) % rd.stitches.length];
        const p0 = prevRd.stitches[pCursor % prevRd.stitches.length];
        const p1 = prevRd.stitches[(pCursor + 1) % prevRd.stitches.length];
        if (c0 && c1 && cNext && p0 && p1) {
          faces.push({
            id: faceId++,
            roundIndex: rd.roundNumber - 1,
            kind: 'pentagon',
            loopIds: [p0.id, p1.id, cNext.id, c1.id, c0.id],
          });
        }
        stCursor += 2;
        pCursor += 1;
      } else if (op === 'dec') {
        const c0 = rd.stitches[stCursor];
        const p0 = prevRd.stitches[pCursor % prevRd.stitches.length];
        const p1 = prevRd.stitches[(pCursor + 1) % prevRd.stitches.length];
        if (c0 && p0 && p1) {
          faces.push({
            id: faceId++,
            roundIndex: rd.roundNumber - 1,
            kind: 'triangle',
            loopIds: [p0.id, p1.id, c0.id],
          });
        }
        stCursor += 1;
        pCursor += 2;
      } else {
        const c0 = rd.stitches[stCursor];
        const cNext = rd.stitches[(stCursor + 1) % rd.stitches.length];
        const p0 = prevRd.stitches[pCursor % prevRd.stitches.length];
        const pNext = prevRd.stitches[(pCursor + 1) % prevRd.stitches.length];
        if (c0 && cNext && p0 && pNext) {
          faces.push({
            id: faceId++,
            roundIndex: rd.roundNumber - 1,
            kind: 'quad',
            loopIds: [p0.id, pNext.id, cNext.id, c0.id],
          });
        }
        stCursor += 1;
        pCursor += 1;
      }
    }
  }

  const openLoops = allLoops.filter((lp) => lp.childIds.length === 0).map((lp) => lp.id);
  const validation = validateCrochetGraph(allLoops, loopEdges, faces, openLoops);

  const branches: ReebBranchSummary[] = [];
  for (const gb of geoGraph.branches) {
    const bRounds = rounds.filter((r) => r.branchId === gb.id);
    if (bRounds.length === 0) continue;
    branches.push({
      id: gb.id,
      label: branchLabelMap.get(gb.id) ?? `B${gb.id}`,
      roundCount: bRounds.length,
      stitchCount: bRounds.reduce((s, r) => s + r.stitchCount, 0),
      parentBranchIds: [...gb.parentBranchIds],
      childBranchIds: [...gb.childBranchIds],
      color: branchColorMap.get(gb.id) ?? baseYarnColor,
    });
  }

  const heightYarnMultiplier = (op: StitchHeightOp) =>
    op === 'slst' ? 0.52 : op === 'dc' ? 1.55 : op === 'hdc' ? 1.28 : 1.0;

  const totalStitches = allLoops.length;
  const totalYarnCm = allLoops.reduce(
    (sum, lp) => sum + gauge.yarnPerStitchCm * heightYarnMultiplier(lp.heightOp),
    0,
  );
  const estimatedYarnMeters = Number((totalYarnCm / 100).toFixed(1));
  const estimatedYarnGrams = Number((estimatedYarnMeters * gauge.gramsPerMeter).toFixed(1));
  const estimatedMinutes = Math.max(10, Math.round(totalStitches / 14));
  const warningRounds = rounds.filter((r) => r.curvatureWarning).map((r) => r.roundNumber);

  const colorMap = new Map<string, { stitches: number; cm: number }>();
  for (const lp of allLoops) {
    const prev = colorMap.get(lp.color) ?? { stitches: 0, cm: 0 };
    prev.stitches += 1;
    prev.cm += gauge.yarnPerStitchCm * heightYarnMultiplier(lp.heightOp);
    colorMap.set(lp.color, prev);
  }
  const colorSummary = Array.from(colorMap.entries()).map(([color, data]) => ({
    color,
    stitches: data.stitches,
    meters: Number((data.cm / 100).toFixed(1)),
  }));

  const splitCount = events.filter((e) => e.kind === 'split').length;
  const mergeCount = events.filter((e) => e.kind === 'merge').length;
  const bloCount = events.filter((e) => e.kind === 'crease_blo').length;
  const terminalBranchCount = branches.filter((b) => b.childBranchIds.length === 0).length;

  // Topology stability safety-net diagnostics (retained to catch genuine anomalies on arbitrary external meshes)
  const stabilityAnomalies: BranchStabilityAnomaly[] = [];
  if (welded.estimatedMeshGenus >= 1 && mergeCount === 0) {
    stabilityAnomalies.push({
      code: 'genus_handle_lost',
      detail: `网格包含孔洞/把手回路（估算亏格 g=${welded.estimatedMeshGenus}），但在当前方向下未检测到合流回路（分叉 ${splitCount} / 合流 ${mergeCount}）。`,
    });
  }
  if (geodesicPeakCount >= 2 && terminalBranchCount < geodesicPeakCount) {
    stabilityAnomalies.push({
      code: 'terminal_peak_lost',
      detail: `测地场检测到 ${geodesicPeakCount} 处独立封闭末端极值，但当前仅展开 ${terminalBranchCount} 条终端分支。`,
    });
  }
  if (
    splitCount >= 2 ||
    mergeCount >= 2 ||
    (welded.estimatedMeshGenus >= 1 &&
      (splitCount > welded.estimatedMeshGenus || mergeCount > welded.estimatedMeshGenus))
  ) {
    stabilityAnomalies.push({
      code: 'branch_fragmentation',
      detail: `识别出 ${splitCount} 处分叉与 ${mergeCount} 处合流（共 ${branches.length} 条分支），曲面鞍点附近可能存在局部细分。`,
    });
  }
  if (levelSamplingClamped) {
    stabilityAnomalies.push({
      code: 'sampling_clamped',
      detail: `目标高度与细线行高对应总计约 ${Math.round(totalRawRounds)} 圈，已按 ${MAX_TOTAL_DISCRETIZED_ROUNDS} 圈上限等比缩放。`,
    });
  }

  const maxGeodesicCm = Math.max(maxGeodesicNorm * heightCm, heightCm * 0.9);
  const rawLevelCount = Math.round(maxGeodesicCm / gauge.rowHeightCm);

  const branchStability: BranchStabilityDiagnostics = {
    estimatedMeshGenus: welded.estimatedMeshGenus,
    boundaryLoopCount: welded.boundaryLoopCount,
    geodesicPeakCount,
    terminalBranchCount,
    rawLevelCount,
    sampledLevelCount: rounds.length,
    levelSamplingClamped,
    droppedNarrowLoopCount: 0,
    minDroppedPerimeterCm: null,
    prunedBubbleLoopCount: geoGraph.prunedBubbleLoopCount,
    prunedStubLoopCount: geoGraph.prunedStubLoopCount,
    splitCount,
    mergeCount,
    branchCount: branches.length,
    anomalies: stabilityAnomalies,
  };

  const narrowTips = branchRealizability
    .filter((r) => r.status !== 'ok' && r.recommendation)
    .map((r) => `工艺可行性：${r.recommendation}`);

  const executionPlan = buildCrochetExecutionPlan(rounds, events, {
    baselineIsoValueSwitches: schedule.baselineIsoValueSwitches,
    baselineInterleavedBranches: schedule.baselineInterleavedBranches,
  });

  const execPlanDiagnostic =
    executionPlan.segments.length > 1
      ? [
          `执行规划：${executionPlan.segments.length} 个连续执行段 · ${executionPlan.metrics.yarnCutCount} 次断线 · ${executionPlan.metrics.reattachCount} 次接线${executionPlan.metrics.maxHeldLiveLoops > 0 ? ` · 最多暂存 ${executionPlan.metrics.maxHeldLiveLoops} 枚活线圈` : ''}${executionPlan.metrics.baselineInterleavedBranches > 0 ? `（已消除 ${executionPlan.metrics.baselineInterleavedBranches} 处分支交替）` : ''}`,
        ]
      : [];

  const geodesicDiag = geoGraph.geodesicOptimization
    ? [geoGraph.geodesicOptimization.summary]
    : [];

  const diagnostics: string[] = [
    ...geodesicDiag,
    `几何拓扑（${geoGraph.highResLevelCount} 层无关针距求解）+ 分支工艺规划：${branches.length} 条分支（${splitCount} 处分叉 · ${mergeCount} 处合流 · ${bloCount} 处 BLO 折角）`,
    ...execPlanDiagnostic,
    ...stabilityAnomalies.map((a) => `分支稳定性提示：${a.detail}`),
    ...narrowTips,
  ];

  const csn: CSNContainer = {
    block1_metadata: {
      schemaVersion: 'CSN-v1',
      constructionMode: 'geodesic_reeb',
      crochetMode: openTop ? 'openVessel' : 'amigurumi',
      foundationMode: rounds[0]?.foundationMode ?? 'magic_ring',
      roundJoinMode,
      direction,
      openTop,
      gaugeId: gauge.id,
      carrierOverrides: { ...carrierOverrides },
      stitchOverrides: { ...stitchOverrides },
      anchorOverrides: { ...anchorOverrides },
      diagnostics,
      branchStability,
      branchRealizability,
      geodesicOptimization: geoGraph.geodesicOptimization,
    },
    block2_structures: {
      loops: allLoops,
      loopEdges,
      yarnPath,
      faces,
      openLoops,
      branches,
      events,
    },
    validation,
    executionPlan,
  };

  const result: CrochetPatternResult = {
    title: parsed.name.replace(/\.(obj|stl)$/i, ''),
    subtitle: `${geoGraph.geodesicOptimization ? 'AmiGo 热传导测地' : '测地 Reeb 网格'} · ${branches.length} 分支 · ${parsed.triangleCount.toLocaleString()} 面`,
    heightCm,
    maxWidthCm: Number(maxWidthCm.toFixed(1)),
    gauge,
    staggered,
    direction,
    rounds,
    totalStitches,
    estimatedYarnMeters,
    estimatedYarnGrams,
    estimatedMinutes,
    warningRounds,
    colorSummary,
    accents: [],
    referenceMeshPositions: parsed.normalizedPositions,
    csn,
    executionPlan,
    geodesicOptimization: geoGraph.geodesicOptimization,
  };

  const program = compileCrochetProgram(result);
  const replayVerification = replayAndVerifyCrochetProgram(program, result);
  result.program = program;
  result.replayVerification = replayVerification;
  result.csn.program = program;
  result.csn.replayVerification = replayVerification;
  result.craftAudit = auditCrochetCraft(result);
  return result;
}
