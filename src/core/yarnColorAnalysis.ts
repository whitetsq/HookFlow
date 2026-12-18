import type { CrochetPatternResult, CrochetRound } from './types';

export function normalizeYarnHex(hex: string): string {
  return hex.trim().toLowerCase();
}

/**
 * Resolve the dominant final yarn color of a round strictly from its compiled StitchNodes
 * (which already incorporate all user color overrides), never from stale profile band colors.
 */
export function getRoundDominantYarnColor(rd: CrochetRound): string {
  if (!rd.stitches || rd.stitches.length === 0) {
    return normalizeYarnHex(rd.color);
  }
  const counts = new Map<string, number>();
  for (const st of rd.stitches) {
    const hex = normalizeYarnHex(st.color);
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  let bestHex = normalizeYarnHex(rd.color);
  let bestCnt = -1;
  for (const [hex, cnt] of counts.entries()) {
    if (cnt > bestCnt) {
      bestCnt = cnt;
      bestHex = hex;
    }
  }
  return bestHex;
}

/**
 * Final yarn color of the first stitch in the round.
 */
export function getRoundEntryYarnColor(rd: CrochetRound): string {
  if (rd.stitches && rd.stitches.length > 0) {
    return normalizeYarnHex(rd.stitches[0].color);
  }
  return normalizeYarnHex(rd.color);
}

/**
 * Final yarn color of the last stitch in the round.
 */
export function getRoundExitYarnColor(rd: CrochetRound): string {
  if (rd.stitches && rd.stitches.length > 0) {
    return normalizeYarnHex(rd.stitches[rd.stitches.length - 1].color);
  }
  return normalizeYarnHex(rd.color);
}

/**
 * Ordered list of distinct final yarn colors actually used inside a round.
 */
export function getRoundUniqueYarnColors(rd: CrochetRound): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (rd.stitches && rd.stitches.length > 0) {
    for (const st of rd.stitches) {
      const hex = normalizeYarnHex(st.color);
      if (!seen.has(hex)) {
        seen.add(hex);
        out.push(hex);
      }
    }
  } else {
    const hex = normalizeYarnHex(rd.color);
    out.push(hex);
  }
  return out;
}

export interface IntraRoundColorChange {
  /** 1-based stitch number where the new yarn color starts */
  stitchNumber: number;
  from: string;
  to: string;
}

export interface RoundColorTransitionInfo {
  /** Dominant final yarn color of this round */
  dominantColor: string;
  /** Distinct final yarn colors present in this round */
  uniqueColors: string[];
  /** Color transition between the previous round's last stitch and this round's first stitch */
  roundStartChange: { from: string; to: string } | null;
  /** All mid-round stitch-to-stitch yarn color transitions */
  intraRoundChanges: IntraRoundColorChange[];
  /** Upcoming color transition at the very start of the next round (for advance yarn prep) */
  nextRoundPrepChange: { from: string; to: string; nextRoundNumber: number } | null;
}

/**
 * Unified final yarn-color transition analyzer shared by Follow-Along, Craft Audit,
 * Round List UI, and Markdown Exporter.
 */
export function analyzeRoundColorTransitions(
  pattern: CrochetPatternResult,
  roundNumber: number,
): RoundColorTransitionInfo {
  const idx = roundNumber - 1;
  const rd = pattern.rounds[idx];
  if (!rd) {
    return {
      dominantColor: '#000000',
      uniqueColors: [],
      roundStartChange: null,
      intraRoundChanges: [],
      nextRoundPrepChange: null,
    };
  }

  const dominantColor = getRoundDominantYarnColor(rd);
  const uniqueColors = getRoundUniqueYarnColors(rd);
  const entryColor = getRoundEntryYarnColor(rd);
  const exitColor = getRoundExitYarnColor(rd);

  let roundStartChange: { from: string; to: string } | null = null;
  if (idx > 0) {
    const prevRd = pattern.rounds[idx - 1];
    const prevExit = getRoundExitYarnColor(prevRd);
    if (prevExit !== entryColor) {
      roundStartChange = { from: prevExit, to: entryColor };
    }
  }

  const intraRoundChanges: IntraRoundColorChange[] = [];
  for (let i = 1; i < rd.stitches.length; i++) {
    const prevHex = normalizeYarnHex(rd.stitches[i - 1].color);
    const currHex = normalizeYarnHex(rd.stitches[i].color);
    if (prevHex !== currHex) {
      intraRoundChanges.push({
        stitchNumber: i + 1,
        from: prevHex,
        to: currHex,
      });
    }
  }

  let nextRoundPrepChange: { from: string; to: string; nextRoundNumber: number } | null = null;
  if (idx + 1 < pattern.rounds.length) {
    const nextRd = pattern.rounds[idx + 1];
    const nextEntry = getRoundEntryYarnColor(nextRd);
    if (nextEntry !== exitColor) {
      nextRoundPrepChange = {
        from: exitColor,
        to: nextEntry,
        nextRoundNumber: nextRd.roundNumber,
      };
    }
  }

  return {
    dominantColor,
    uniqueColors,
    roundStartChange,
    intraRoundChanges,
    nextRoundPrepChange,
  };
}
