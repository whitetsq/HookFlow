import type {
  CraftAuditIssue,
  CraftAuditReport,
  CrochetPatternResult,
  CrochetRound,
} from './types';

/**
 * Pure L4 Craft-Level Crochetability Audit Engine:
 * Goes beyond graph-theory DAG validity to check real hand-crochet manufacturability:
 * 1. Consecutive steep expansion (ruffling/wavy rim risk) or steep contraction (puckering/pinch risk)
 * 2. Long colorwork float spans (>= 5 stitches between isolated override stitches of the same color)
 * 3. Narrow multi-round tubes (<= 7 stitches for >= 4 consecutive rounds, difficult to turn/stuff)
 * 4. Sharp radial transition corners without BLO crease anchor (e.g., flat vessel bottom -> upright wall)
 * 5. Multi-color horizontal stripe jog notice when crocheted in continuous spiral instead of joined rounds
 */
export function auditCrochetCraft(pattern: CrochetPatternResult): CraftAuditReport {
  const issues: CraftAuditIssue[] = [];
  const rounds = pattern.rounds;
  if (rounds.length === 0) {
    return {
      score: 100,
      passed: true,
      issues: [],
      summary: '工艺自检通过',
    };
  }

  // Group rounds by branch so multi-branch meshes evaluate local per-branch progression accurately
  const roundsByBranch = new Map<number, CrochetRound[]>();
  for (const rd of rounds) {
    const bid = rd.branchId ?? 0;
    const arr = roundsByBranch.get(bid) ?? [];
    arr.push(rd);
    roundsByBranch.set(bid, arr);
  }

  // 1. Consecutive steep expansion (ruffle_risk) & steep contraction (cupping_risk)
  const ruffleRounds: number[] = [];
  const cupRounds: number[] = [];
  for (const branchRounds of roundsByBranch.values()) {
    let steepIncStreak: number[] = [];
    let steepDecStreak: number[] = [];

    for (let i = 1; i < branchRounds.length; i++) {
      const rd = branchRounds[i];
      const prev = branchRounds[i - 1];
      if (prev.stitchCount < 12) {
        // Early Magic Ring growth (6->12->18) is standard flat disc math, not ruffling
        steepIncStreak = [];
        steepDecStreak = [];
        continue;
      }
      const ratio = rd.stitchCount / Math.max(1, prev.stitchCount);
      if (ratio > 1.48) {
        steepIncStreak.push(rd.roundNumber);
        if (steepIncStreak.length >= 2) {
          for (const rn of steepIncStreak) {
            if (!ruffleRounds.includes(rn)) ruffleRounds.push(rn);
          }
        }
      } else {
        steepIncStreak = [];
      }

      // Exclude final closing pole (<= 12 stitches) from cupping risk
      if (ratio < 0.66 && rd.stitchCount > 12) {
        steepDecStreak.push(rd.roundNumber);
        if (steepDecStreak.length >= 2) {
          for (const rn of steepDecStreak) {
            if (!cupRounds.includes(rn)) cupRounds.push(rn);
          }
        }
      } else {
        steepDecStreak = [];
      }
    }
  }

  if (ruffleRounds.length > 0) {
    ruffleRounds.sort((a, b) => a - b);
    issues.push({
      id: `ruffle-${ruffleRounds[0]}`,
      code: 'ruffle_risk',
      severity: 'warning',
      title: '连续快速加针可能起波浪',
      detail: `第 ${ruffleRounds.join('、')} 圈连续大幅放针（>1.48×），实钩容易产生波浪褶皱；建议拉缓轮廓斜率或调大成品高度。`,
      roundNumbers: ruffleRounds,
    });
  }

  if (cupRounds.length > 0) {
    cupRounds.sort((a, b) => a - b);
    issues.push({
      id: `cup-${cupRounds[0]}`,
      code: 'cupping_risk',
      severity: 'warning',
      title: '连续急剧收针可能内卷凹陷',
      detail: `第 ${cupRounds.join('、')} 圈连续大幅收针（<0.66×），转折处易出现鼓包或漏棉；建议增加 1 圈过渡或改用隐形减针。`,
      roundNumbers: cupRounds,
    });
  }

  // 2. Long colorwork float spans on single-stitch overrides (compared against actual dominant color of the round)
  const longFloatRounds: number[] = [];
  for (const rd of rounds) {
    const n = rd.stitches.length;
    if (n < 10) continue;
    const colorCounts = new Map<string, number>();
    for (const st of rd.stitches) {
      const hex = st.color.toLowerCase();
      colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + 1);
    }
    let dominantColor = rd.color.toLowerCase();
    let maxCnt = -1;
    for (const [hex, cnt] of colorCounts.entries()) {
      if (cnt > maxCnt) {
        maxCnt = cnt;
        dominantColor = hex;
      }
    }

    const overrideIndicesByColor = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const st = rd.stitches[i];
      const hex = st.color.toLowerCase();
      if (st.hasColorOverride && hex !== dominantColor) {
        const list = overrideIndicesByColor.get(hex) ?? [];
        list.push(i);
        overrideIndicesByColor.set(hex, list);
      }
    }
    let hasLongFloat = false;
    for (const indices of overrideIndicesByColor.values()) {
      if (indices.length < 2) continue;
      for (let k = 0; k < indices.length; k++) {
        const curr = indices[k];
        const next = indices[(k + 1) % indices.length];
        const gap = k + 1 < indices.length ? next - curr - 1 : n - curr + next - 1;
        // A circular gap between 5 and n-5 means carrying yarn across >= 5 stitches on the inside
        if (gap >= 5 && gap <= n - 5) {
          hasLongFloat = true;
          break;
        }
      }
      if (hasLongFloat) break;
    }
    if (hasLongFloat) {
      longFloatRounds.push(rd.roundNumber);
    }
  }

  if (longFloatRounds.length > 0) {
    issues.push({
      id: `float-${longFloatRounds[0]}`,
      code: 'long_float',
      severity: 'warning',
      title: '换色浮线跨距偏长（≥5 针）',
      detail: `第 ${longFloatRounds.join('、')} 圈同色换色点间隔超过 5 针，背面渡线过长易拉紧变形；建议压线带钩（Tapestry）或改用表面刺绣。`,
      roundNumbers: longFloatRounds,
    });
  }

  // 3. Narrow multi-round tube check (<= 7 sts for >= 4 consecutive rounds)
  const narrowRounds: number[] = [];
  for (const branchRounds of roundsByBranch.values()) {
    let run: number[] = [];
    for (const rd of branchRounds) {
      if (rd.stitchCount <= 7) {
        run.push(rd.roundNumber);
      } else {
        if (run.length >= 4) narrowRounds.push(...run);
        run = [];
      }
    }
    if (run.length >= 4) narrowRounds.push(...run);
  }

  if (narrowRounds.length > 0) {
    issues.push({
      id: `narrow-${narrowRounds[0]}`,
      code: 'narrow_tube',
      severity: 'info',
      title: '细管段针数较少，塞棉需注意',
      detail: `第 ${narrowRounds[0]}–${narrowRounds[narrowRounds.length - 1]} 圈连续保持 ≤7 针，实钩细管时建议边钩边少量塞棉或用镊子辅助。`,
      roundNumbers: narrowRounds,
    });
  }

  // 4. Sharp radial transition corner without BLO crease (e.g., flat bottom -> vertical wall, or mushroom gill rim)
  const sceneToCm = pattern.heightCm / 2.2;
  const computeTurnDeg = (a: CrochetRound, b: CrochetRound, c: CrochetRound): number => {
    const dRIn = (b.meanRadiusScene - a.meanRadiusScene) * sceneToCm;
    const dYIn = Math.abs(b.yScene - a.yScene) * sceneToCm;
    const dROut = (c.meanRadiusScene - b.meanRadiusScene) * sceneToCm;
    const dYOut = Math.abs(c.yScene - b.yScene) * sceneToCm;
    const inLen = Math.hypot(dRIn, dYIn);
    const outLen = Math.hypot(dROut, dYOut);
    if (inLen < 0.08 || outLen < 0.08) return 0;
    const dot = (dRIn * dROut + dYIn * dYOut) / (inLen * outLen);
    return (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
  };

  const isRoundBlo = (rd: CrochetRound | undefined): boolean =>
    Boolean(rd && (rd.anchor === 'BLO' || rd.stitches.every((s) => s.anchor === 'BLO')));

  for (const branchRounds of roundsByBranch.values()) {
    let bestCorner: { rd: CrochetRound; angle: number } | null = null;
    for (let i = 2; i < branchRounds.length - 2; i++) {
      const curr = branchRounds[i];
      if (curr.stitchCount < 18) continue;

      if (
        isRoundBlo(curr) ||
        isRoundBlo(branchRounds[i - 1]) ||
        isRoundBlo(branchRounds[i + 1])
      ) {
        continue;
      }

      const turn1 = computeTurnDeg(branchRounds[i - 1], curr, branchRounds[i + 1]);
      const turn2 = computeTurnDeg(branchRounds[i - 2], curr, branchRounds[i + 2]);
      const turnAngleDeg = Math.max(turn1, turn2);

      if (turnAngleDeg >= 52 && (!bestCorner || turnAngleDeg > bestCorner.angle)) {
        bestCorner = { rd: curr, angle: turnAngleDeg };
      }
    }

    if (bestCorner) {
      const curr = bestCorner.rd;
      issues.push({
        id: `blo-${curr.roundNumber}`,
        code: 'missing_blo_crease',
        severity: 'info',
        title: `第 ${curr.roundNumber} 圈存在明显折角，建议 BLO 内半针`,
        detail: `该圈轮廓转折角约 ${Math.round(bestCorner.angle)}°，改用内半针（BLO）可让底面或帽檐折线更挺括，避免软塌圆角。`,
        roundNumbers: [curr.roundNumber],
        quickFixKind: 'apply_blo_round',
        quickFixRound: curr.roundNumber,
        quickFixLabel: `R${curr.roundNumber} 设为 BLO`,
      });
    }
  }

  // 5. Horizontal stripe jog suggestion when using continuous spiral on multi-color models
  // All stitches now store true yarn color (topology branch tints live in branchDisplayColor).
  const joinMode = pattern.csn.block1_metadata.roundJoinMode ?? 'spiral';
  const resolveRoundYarnBand = (rd: CrochetRound): string => {
    if (rd.stitches.length === 0) {
      return rd.color.toLowerCase();
    }
    const counts = new Map<string, number>();
    for (const st of rd.stitches) {
      const token = st.color.toLowerCase();
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
    let bestToken = rd.color.toLowerCase();
    let bestCnt = -1;
    for (const [token, cnt] of counts.entries()) {
      if (cnt > bestCnt) {
        bestCnt = cnt;
        bestToken = token;
      }
    }
    return bestToken;
  };

  let bandChanges = 0;
  const bandChangeRounds: number[] = [];
  for (const branchRounds of roundsByBranch.values()) {
    for (let i = 1; i < branchRounds.length; i++) {
      const prevBand = resolveRoundYarnBand(branchRounds[i - 1]);
      const currBand = resolveRoundYarnBand(branchRounds[i]);
      if (currBand !== prevBand) {
        bandChanges++;
        bandChangeRounds.push(branchRounds[i].roundNumber);
      }
    }
  }
  bandChangeRounds.sort((a, b) => a - b);
  if (joinMode === 'spiral' && bandChanges >= 2) {
    issues.push({
      id: 'stripe-jog-spiral',
      code: 'stripe_jog',
      severity: 'info',
      title: '多色条纹采用连续螺旋会有换色错台',
      detail: `当前有 ${bandChanges} 处整圈换色（如 R${bandChangeRounds.slice(0, 3).join('、R')}），切换为「引拔立起」可获得齐平的水平条纹。`,
      roundNumbers: bandChangeRounds,
      quickFixKind: 'switch_joined_rounds',
      quickFixLabel: '切换引拔立起',
    });
  }

  // 6. Geodesic Reeb branch stability diagnostics (pure geometry/gauge sensitivity, no hardcoded model rules)
  const stability = pattern.csn.block1_metadata.branchStability;
  if (stability && stability.anomalies.length > 0) {
    const hasSevere = stability.anomalies.some(
      (a) =>
        a.code === 'genus_handle_lost' ||
        a.code === 'terminal_peak_lost' ||
        a.code === 'branch_fragmentation',
    );
    const title = stability.anomalies.some((a) => a.code === 'genus_handle_lost')
      ? '当前针距下把手/孔洞分支未展开'
      : stability.anomalies.some((a) => a.code === 'terminal_peak_lost')
        ? '当前针距下部分末端分支（如双耳/尖端）未展开'
        : stability.anomalies.some((a) => a.code === 'branch_fragmentation')
          ? '当前针距下分支拓扑存在较多细分'
          : '部分细小结构受当前针距/层数限制';
    issues.push({
      id: 'branch-stability',
      code: 'branch_stability',
      severity: hasSevere ? 'warning' : 'info',
      title,
      detail: stability.anomalies.map((a) => a.detail).join(' '),
      roundNumbers: [],
    });
  }

  // 7. Stage-2 branch craft realizability check (physical cm perimeter & row budget per geometric branch)
  const realizability = pattern.csn.block1_metadata.branchRealizability;
  if (realizability && realizability.length > 1) {
    const veryNarrow = realizability.filter((b) => b.status === 'very_narrow');
    const tight = realizability.filter((b) => b.status === 'tight');
    if (veryNarrow.length > 0) {
      const affectedRounds = rounds
        .filter((r) => veryNarrow.some((b) => b.branchId === r.branchId))
        .map((r) => r.roundNumber);
      issues.push({
        id: 'branch-realizability-narrow',
        code: 'branch_realizability',
        severity: 'warning',
        title: `${veryNarrow.map((b) => b.branchLabel).join('、')} 在当前针距下偏细/偏短`,
        detail: veryNarrow
          .map((b) => b.recommendation)
          .filter(Boolean)
          .join(' '),
        roundNumbers: affectedRounds,
      });
    } else if (tight.length > 0) {
      const affectedRounds = rounds
        .filter((r) => tight.some((b) => b.branchId === r.branchId))
        .map((r) => r.roundNumber);
      issues.push({
        id: 'branch-realizability-tight',
        code: 'branch_realizability',
        severity: 'info',
        title: `${tight.map((b) => b.branchLabel).join('、')} 针数偏紧凑，实钩需注意张力`,
        detail: tight
          .map((b) => b.recommendation)
          .filter(Boolean)
          .join(' '),
        roundNumbers: affectedRounds,
      });
    }
  }

  // 8. Independent virtual-crocheter replay verification check (M3.1)
  const replay = pattern.replayVerification ?? pattern.csn.replayVerification;
  if (replay && !replay.valid) {
    issues.push({
      id: 'program-replay-error',
      code: 'program_replay_error',
      severity: 'warning',
      title: `独立钩织回放校验发现 ${replay.errors.length} 处异常`,
      detail: replay.errors.slice(0, 3).join('；'),
      roundNumbers: [],
    });
  }

  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;
  const score = Math.max(40, 100 - warningCount * 16 - infoCount * 4);
  const passed = warningCount === 0;
  const replayTag = replay?.valid ? '独立回放通过' : '工艺自检通过';
  const summary =
    issues.length === 0
      ? `${replayTag} · 无明显起皱或结构风险`
      : warningCount > 0
        ? infoCount > 0
          ? `发现 ${warningCount} 项工艺提醒 · ${infoCount} 项优化建议`
          : `发现 ${warningCount} 项工艺提醒`
        : `${replay?.valid ? '独立回放通过' : '结构可钩'} · ${infoCount} 项工艺优化建议`;

  return {
    score,
    passed,
    issues,
    summary,
  };
}
