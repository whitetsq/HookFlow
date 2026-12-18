import type {
  CrochetPatternResult,
  NotationStandard,
  StitchAnchor,
  StitchHeightOp,
  StitchKind,
  StitchNode,
  TapestryPattern,
} from './types';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface ArmSpec {
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  color: string;
  hasOverride: boolean;
}

function renderAnchorArcSvg(cx: number, yBase: number, halfSpan: number, anchor: StitchAnchor): string {
  if (anchor === 'BLO') {
    return `<path d="M ${(cx - halfSpan).toFixed(1)} ${yBase.toFixed(1)} Q ${cx.toFixed(1)} ${(yBase + halfSpan * 0.58).toFixed(1)} ${(cx + halfSpan).toFixed(1)} ${yBase.toFixed(1)}" fill="none" stroke="#2E4A8F" stroke-width="1.25" stroke-linecap="round"/>`;
  }
  if (anchor === 'FLO') {
    return `<path d="M ${(cx - halfSpan).toFixed(1)} ${(yBase + halfSpan * 0.45).toFixed(1)} Q ${cx.toFixed(1)} ${(yBase - halfSpan * 0.12).toFixed(1)} ${(cx + halfSpan).toFixed(1)} ${(yBase + halfSpan * 0.45).toFixed(1)}" fill="none" stroke="#B86B22" stroke-width="1.25" stroke-linecap="round"/>`;
  }
  if (anchor === 'FP') {
    // JIS Front Post (外钩) right-facing hook ⊂ around the stem base
    const r = halfSpan * 0.86;
    return `<path d="M ${(cx + r * 0.55).toFixed(1)} ${(yBase - r * 0.72).toFixed(1)} C ${(cx - r * 0.92).toFixed(1)} ${(yBase - r * 0.65).toFixed(1)} ${(cx - r * 0.92).toFixed(1)} ${(yBase + r * 0.68).toFixed(1)} ${(cx + r * 0.55).toFixed(1)} ${(yBase + r * 0.72).toFixed(1)}" fill="none" stroke="#3E6B5C" stroke-width="1.35" stroke-linecap="round"/>`;
  }
  if (anchor === 'BP') {
    // JIS Back Post (内钩) left-facing hook ⊃ around the stem base
    const r = halfSpan * 0.86;
    return `<path d="M ${(cx - r * 0.55).toFixed(1)} ${(yBase - r * 0.72).toFixed(1)} C ${(cx + r * 0.92).toFixed(1)} ${(yBase - r * 0.65).toFixed(1)} ${(cx + r * 0.92).toFixed(1)} ${(yBase + r * 0.68).toFixed(1)} ${(cx - r * 0.55).toFixed(1)} ${(yBase + r * 0.72).toFixed(1)}" fill="none" stroke="#9A4A3A" stroke-width="1.35" stroke-linecap="round"/>`;
  }
  return '';
}

function renderIncArmSvg(
  cx: number,
  cy: number,
  s: number,
  side: -1 | 1,
  arm: ArmSpec,
  strokeColor: string,
): string {
  const legTop = cy - s * 0.95;
  const legBot = cy + s * 0.92;
  const spread = s * 0.85 * side;
  const tipX = cx + spread;
  const parts: string[] = [];

  if (arm.heightOp === 'slst') {
    parts.push(
      `<line x1="${cx.toFixed(1)}" y1="${legBot.toFixed(1)}" x2="${(cx + spread * 0.72).toFixed(1)}" y2="${(cy - s * 0.35).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.35" stroke-linecap="round"/>`,
      `<circle cx="${(cx + spread * 0.82).toFixed(1)}" cy="${(cy - s * 0.52).toFixed(1)}" r="${(s * 0.32).toFixed(1)}" fill="${strokeColor}"/>`,
    );
    return parts.join('');
  }

  if (arm.heightOp === 'ch') {
    parts.push(
      `<ellipse cx="${(cx + spread * 0.55).toFixed(1)}" cy="${(cy - s * 0.1).toFixed(1)}" rx="${(s * 0.44).toFixed(1)}" ry="${(s * 0.26).toFixed(1)}" fill="none" stroke="${strokeColor}" stroke-width="1.35"/>`,
    );
    return parts.join('');
  }

  parts.push(
    `<path d="M ${cx.toFixed(1)} ${legBot.toFixed(1)} L ${tipX.toFixed(1)} ${legTop.toFixed(1)}" fill="none" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
  );

  if (arm.heightOp === 'hdc' || arm.heightOp === 'dc' || arm.heightOp === 'tr') {
    const capHalf = s * 0.42;
    parts.push(
      `<line x1="${(tipX - capHalf).toFixed(1)}" y1="${legTop.toFixed(1)}" x2="${(tipX + capHalf).toFixed(1)}" y2="${legTop.toFixed(1)}" stroke="${strokeColor}" stroke-width="1.35" stroke-linecap="round"/>`,
    );
    if (arm.heightOp === 'dc' || arm.heightOp === 'tr') {
      const midX = cx + spread * 0.52;
      const midY = cy - s * 0.05;
      parts.push(
        `<line x1="${(midX - s * 0.32).toFixed(1)}" y1="${(midY + s * 0.16).toFixed(1)}" x2="${(midX + s * 0.32).toFixed(1)}" y2="${(midY - s * 0.18).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.3" stroke-linecap="round"/>`,
      );
    }
    if (arm.heightOp === 'tr') {
      const midX2 = cx + spread * 0.34;
      const midY2 = cy + s * 0.32;
      parts.push(
        `<line x1="${(midX2 - s * 0.32).toFixed(1)}" y1="${(midY2 + s * 0.16).toFixed(1)}" x2="${(midX2 + s * 0.32).toFixed(1)}" y2="${(midY2 - s * 0.18).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.3" stroke-linecap="round"/>`,
      );
    }
  } else {
    const crossY = cy - s * 0.35;
    parts.push(
      `<line x1="${(cx + spread * 0.92).toFixed(1)}" y1="${crossY.toFixed(1)}" x2="${(cx + spread * 0.12).toFixed(1)}" y2="${(crossY + s * 0.25).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.3" stroke-linecap="round"/>`,
    );
  }
  return parts.join('');
}

function renderJisSymbolMarkup(
  cx: number,
  cy: number,
  kind: StitchKind,
  heightOp: StitchHeightOp,
  strokeColor: string,
  size: number,
  anchor?: StitchAnchor,
  arm0?: ArmSpec,
  arm1?: ArmSpec,
): string {
  const s = size * 0.44;
  const parts: string[] = [];

  if (kind === 'inc') {
    const leftArm: ArmSpec = arm0 ?? {
      heightOp,
      anchor: anchor ?? 'both',
      color: strokeColor,
      hasOverride: false,
    };
    const rightArm: ArmSpec = arm1 ?? leftArm;
    const leftStroke = leftArm.hasOverride
      ? leftArm.color
      : leftArm.heightOp === 'dc' || leftArm.heightOp === 'hdc'
        ? '#2E4A8F'
        : strokeColor;
    const rightStroke = rightArm.hasOverride
      ? rightArm.color
      : rightArm.heightOp === 'dc' || rightArm.heightOp === 'hdc'
        ? '#2E4A8F'
        : strokeColor;

    if (leftArm.anchor === rightArm.anchor) {
      const sharedArc = renderAnchorArcSvg(cx, cy + s * 1.15, s * 0.85, leftArm.anchor);
      if (sharedArc) parts.push(sharedArc);
    } else {
      const leftArc = renderAnchorArcSvg(cx - s * 0.48, cy + s * 1.15, s * 0.45, leftArm.anchor);
      const rightArc = renderAnchorArcSvg(cx + s * 0.48, cy + s * 1.15, s * 0.45, rightArm.anchor);
      if (leftArc) parts.push(leftArc);
      if (rightArc) parts.push(rightArc);
    }

    parts.push(
      renderIncArmSvg(cx, cy, s, -1, leftArm, leftStroke),
      renderIncArmSvg(cx, cy, s, 1, rightArm, rightStroke),
    );
    return parts.join('');
  }

  if (anchor && anchor !== 'both') {
    parts.push(renderAnchorArcSvg(cx, cy + s * 1.15, s * 0.85, anchor));
  }

  if (kind === 'dec') {
    const topY = cy - s * 0.92;
    const botY = cy + s * 0.95;
    const spread = s * 0.85;
    const crossY = cy + s * 0.28;
    parts.push(
      `<path d="M ${(cx - spread).toFixed(1)} ${botY.toFixed(1)} L ${cx.toFixed(1)} ${topY.toFixed(1)} L ${(cx + spread).toFixed(1)} ${botY.toFixed(1)}" fill="none" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`,
      `<line x1="${(cx - spread * 0.95).toFixed(1)}" y1="${crossY.toFixed(1)}" x2="${(cx - spread * 0.12).toFixed(1)}" y2="${(crossY - s * 0.22).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.3" stroke-linecap="round"/>`,
      `<line x1="${(cx + spread * 0.95).toFixed(1)}" y1="${crossY.toFixed(1)}" x2="${(cx + spread * 0.12).toFixed(1)}" y2="${(crossY - s * 0.22).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.3" stroke-linecap="round"/>`,
    );
    return parts.join('');
  }

  if (heightOp === 'slst') {
    parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(s * 0.45).toFixed(1)}" fill="${strokeColor}"/>`);
    return parts.join('');
  }

  if (heightOp === 'ch') {
    parts.push(
      `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(s * 0.72).toFixed(1)}" ry="${(s * 0.42).toFixed(1)}" fill="none" stroke="${strokeColor}" stroke-width="1.45"/>`,
    );
    return parts.join('');
  }

  if (heightOp === 'hdc') {
    parts.push(
      `<line x1="${cx.toFixed(1)}" y1="${(cy - s * 0.95).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + s * 0.95).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
      `<line x1="${(cx - s * 0.78).toFixed(1)}" y1="${(cy - s * 0.95).toFixed(1)}" x2="${(cx + s * 0.78).toFixed(1)}" y2="${(cy - s * 0.95).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
    );
    return parts.join('');
  }

  if (heightOp === 'dc') {
    parts.push(
      `<line x1="${cx.toFixed(1)}" y1="${(cy - s * 1.05).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + s * 1.05).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
      `<line x1="${(cx - s * 0.8).toFixed(1)}" y1="${(cy - s * 1.05).toFixed(1)}" x2="${(cx + s * 0.8).toFixed(1)}" y2="${(cy - s * 1.05).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
      `<line x1="${(cx - s * 0.52).toFixed(1)}" y1="${(cy + s * 0.18).toFixed(1)}" x2="${(cx + s * 0.52).toFixed(1)}" y2="${(cy - s * 0.24).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.45" stroke-linecap="round"/>`,
    );
    return parts.join('');
  }

  if (heightOp === 'tr') {
    parts.push(
      `<line x1="${cx.toFixed(1)}" y1="${(cy - s * 1.18).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + s * 1.15).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
      `<line x1="${(cx - s * 0.82).toFixed(1)}" y1="${(cy - s * 1.18).toFixed(1)}" x2="${(cx + s * 0.82).toFixed(1)}" y2="${(cy - s * 1.18).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
      `<line x1="${(cx - s * 0.52).toFixed(1)}" y1="${(cy - s * 0.08).toFixed(1)}" x2="${(cx + s * 0.52).toFixed(1)}" y2="${(cy - s * 0.44).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.4" stroke-linecap="round"/>`,
      `<line x1="${(cx - s * 0.52).toFixed(1)}" y1="${(cy + s * 0.48).toFixed(1)}" x2="${(cx + s * 0.52).toFixed(1)}" y2="${(cy + s * 0.12).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.4" stroke-linecap="round"/>`,
    );
    return parts.join('');
  }

  // Standard JIS single crochet cross ×
  parts.push(
    `<line x1="${(cx - s * 0.72).toFixed(1)}" y1="${(cy - s * 0.72).toFixed(1)}" x2="${(cx + s * 0.72).toFixed(1)}" y2="${(cy + s * 0.72).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
    `<line x1="${(cx + s * 0.72).toFixed(1)}" y1="${(cy - s * 0.72).toFixed(1)}" x2="${(cx - s * 0.72).toFixed(1)}" y2="${(cy + s * 0.72).toFixed(1)}" stroke="${strokeColor}" stroke-width="1.5" stroke-linecap="round"/>`,
  );
  return parts.join('');
}

interface ExportOpSymbol {
  kind: StitchKind;
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  color: string;
  hasOverride: boolean;
  arm0?: ArmSpec;
  arm1?: ArmSpec;
}

function toArmSpec(st: StitchNode | undefined, roundAnchor?: StitchAnchor): ArmSpec {
  const effAnchor: StitchAnchor =
    st?.anchor && st.anchor !== 'both' ? st.anchor : roundAnchor ?? 'both';
  return {
    heightOp: st?.heightOp ?? 'sc',
    anchor: effAnchor,
    color: st?.color ?? '#3E6B5C',
    hasOverride: Boolean(st?.hasColorOverride),
  };
}

function extractRoundOpSymbols(ops: StitchKind[], stitches: StitchNode[], roundAnchor?: StitchAnchor): ExportOpSymbol[] {
  const result: ExportOpSymbol[] = [];
  let cursor = 0;
  for (const op of ops) {
    const st = stitches[cursor];
    if (op === 'inc') {
      const st2 = stitches[cursor + 1];
      const arm0 = toArmSpec(st, roundAnchor);
      const arm1 = toArmSpec(st2 ?? st, roundAnchor);
      result.push({
        kind: 'inc',
        heightOp: arm0.heightOp,
        anchor: arm0.anchor !== 'both' ? arm0.anchor : arm1.anchor,
        color: arm0.hasOverride ? arm0.color : arm1.hasOverride ? arm1.color : arm0.color,
        hasOverride: arm0.hasOverride || arm1.hasOverride,
        arm0,
        arm1,
      });
      cursor += 2;
    } else {
      const effAnchor = st?.anchor && st.anchor !== 'both' ? st.anchor : roundAnchor ?? 'both';
      result.push({
        kind: op,
        heightOp: st?.heightOp ?? 'sc',
        anchor: effAnchor,
        color: st?.color ?? '#18181B',
        hasOverride: Boolean(st?.hasColorOverride),
      });
      cursor += 1;
    }
  }
  return result;
}

/**
 * Deterministically generate a standalone, complete multi-round JIS vector crochet symbol SVG
 * directly from CrochetPatternResult (works regardless of which UI tab is mounted, with zero truncation).
 */
export function generateFullCrochetSvg(pattern: CrochetPatternResult): string {
  const isJoined = pattern.csn.block1_metadata.roundJoinMode === 'joined';
  const maxOps = Math.max(12, ...pattern.rounds.map((r) => r.operations.length));
  const cellW = maxOps > 48 ? 16 : maxOps > 32 ? 19 : 22;
  const rowH = 36;
  const leftColW = isJoined ? 104 : 84;
  const rightColW = isJoined ? 68 : 54;
  const headerH = 88;
  const footerH = 36;
  const width = Math.max(760, leftColW + maxOps * cellW + rightColW + 24);
  const height = headerH + pattern.rounds.length * rowH + footerH;

  const joinLabel = isJoined ? '引拔立起圈钩 (○起立锁针 / ●引拔封圈)' : '连续螺旋圈钩';

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:#FFFFFF;font-family:system-ui,-apple-system,sans-serif">`,
    `<rect width="${width}" height="${height}" fill="#FFFFFF"/>`,
    `<text x="24" y="34" font-size="18" font-weight="700" fill="#18181B">${escapeXml(pattern.title)} — 完整 JIS 钩针符号图解</text>`,
    `<text x="24" y="54" font-size="11.5" fill="#52525B">共 ${pattern.rounds.length} 圈 · ${pattern.totalStitches} 针 · 约 ${pattern.estimatedYarnMeters}m (${pattern.estimatedYarnGrams}g) · ${escapeXml(pattern.gauge.label)} · ${joinLabel} · 自下而上阅读</text>`,
    // Legend bar
    `<g transform="translate(24, 70)">`,
    `${renderJisSymbolMarkup(6, 0, 'sc', 'sc', '#18181B', 11, 'both')}<text x="16" y="4" font-size="10.5" fill="#3F3F46">短针 X</text>`,
    `${renderJisSymbolMarkup(70, 0, 'inc', 'sc', '#2F6F58', 11, 'both')}<text x="82" y="4" font-size="10.5" fill="#3F3F46">加针 V</text>`,
    `${renderJisSymbolMarkup(136, 0, 'dec', 'sc', '#B86B22', 11, 'both')}<text x="148" y="4" font-size="10.5" fill="#3F3F46">减针 A</text>`,
    `${renderJisSymbolMarkup(202, 0, 'sc', 'hdc', '#2E4A8F', 11, 'both')}<text x="212" y="4" font-size="10.5" fill="#3F3F46">中长针 T</text>`,
    `${renderJisSymbolMarkup(276, 0, 'sc', 'dc', '#2E4A8F', 11, 'both')}<text x="286" y="4" font-size="10.5" fill="#3F3F46">长针 F</text>`,
    `${renderJisSymbolMarkup(340, 0, 'sc', 'slst', '#52525B', 11, 'both')}<text x="350" y="4" font-size="10.5" fill="#3F3F46">引拔 SL</text>`,
    `${renderJisSymbolMarkup(412, -2, 'sc', 'sc', '#18181B', 10, 'BLO')}<text x="424" y="4" font-size="10.5" fill="#2E4A8F">BLO 后半针</text>`,
    `${renderJisSymbolMarkup(508, -2, 'sc', 'sc', '#18181B', 10, 'FLO')}<text x="520" y="4" font-size="10.5" fill="#B86B22">FLO 外半针</text>`,
    `<ellipse cx="606" cy="0" rx="4.5" ry="2.7" fill="none" stroke="#2E4A8F" stroke-width="1.3"/><text x="615" y="4" font-size="10.5" fill="#3F3F46">起立锁针 / 封圈引拔</text>`,
    `</g>`,
    `<line x1="20" y1="${headerH - 4}" x2="${width - 20}" y2="${headerH - 4}" stroke="#E4E4DE" stroke-width="1"/>`,
  ];

  // Draw bottom-to-top (Round N at top, Round 1 at bottom — matching real JIS chart orientation)
  const totalRounds = pattern.rounds.length;
  for (let idx = 0; idx < totalRounds; idx++) {
    const rd = pattern.rounds[totalRounds - 1 - idx];
    const rowTop = headerH + idx * rowH;
    const cy = rowTop + rowH * 0.5;
    const bg = idx % 2 === 0 ? '#FAFAF8' : '#FFFFFF';
    lines.push(`<rect x="20" y="${rowTop}" width="${width - 40}" height="${rowH}" fill="${bg}"/>`);
    lines.push(
      `<line x1="${leftColW}" y1="${(cy + 8).toFixed(1)}" x2="${(width - rightColW - 10).toFixed(1)}" y2="${(cy + 8).toFixed(1)}" stroke="#E6E6E0" stroke-width="0.8" stroke-dasharray="2 3"/>`,
    );

    // Color swatch + Round label
    lines.push(
      `<rect x="26" y="${(cy - 5).toFixed(1)}" width="10" height="10" rx="2" fill="${escapeXml(rd.color)}" stroke="#00000026" stroke-width="0.7"/>`,
      `<text x="42" y="${(cy + 4).toFixed(1)}" font-size="11" font-family="monospace" font-weight="600" fill="#18181B">R${rd.roundNumber}</text>`,
    );
    if (rd.branchLabel && pattern.csn.block2_structures.branches && pattern.csn.block2_structures.branches.length > 1) {
      lines.push(
        `<text x="68" y="${(cy + 3.5).toFixed(1)}" font-size="8.5" fill="#646460">${escapeXml(rd.branchLabel.slice(0, 4))}</text>`,
      );
    }

    const rowIsJoined = rd.joinMode === 'joined' && rd.roundNumber > 1;
    if (rowIsJoined) {
      // JIS starting chain oval ○ before stitch 1
      lines.push(
        `<ellipse cx="${(leftColW - 12).toFixed(1)}" cy="${cy.toFixed(1)}" rx="4.5" ry="2.6" fill="none" stroke="#2E4A8F" stroke-width="1.35"/>`,
      );
    }

    const opSymbols = extractRoundOpSymbols(rd.operations, rd.stitches, rd.anchor);
    const symbolSize = Math.min(14, cellW * 0.74);

    for (let k = 0; k < opSymbols.length; k++) {
      const item = opSymbols[k];
      const cx = leftColW + k * cellW + cellW * 0.5;
      const strokeColor = item.hasOverride
        ? item.color
        : item.kind === 'inc'
          ? '#2F6F58'
          : item.kind === 'dec'
            ? '#B86B22'
            : item.heightOp === 'dc' || item.heightOp === 'hdc'
              ? '#2E4A8F'
              : '#18181B';
      if (item.kind === 'inc' && item.arm0 && item.arm1 && (item.arm0.hasOverride || item.arm1.hasOverride)) {
        if (item.arm0.hasOverride && item.arm1.hasOverride && item.arm0.color !== item.arm1.color) {
          lines.push(
            `<circle cx="${(cx - symbolSize * 0.24).toFixed(1)}" cy="${cy.toFixed(1)}" r="${(symbolSize * 0.44).toFixed(1)}" fill="${escapeXml(item.arm0.color)}" fill-opacity="0.20"/>`,
            `<circle cx="${(cx + symbolSize * 0.24).toFixed(1)}" cy="${cy.toFixed(1)}" r="${(symbolSize * 0.44).toFixed(1)}" fill="${escapeXml(item.arm1.color)}" fill-opacity="0.20"/>`,
          );
        } else {
          lines.push(
            `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(symbolSize * 0.62).toFixed(1)}" fill="${escapeXml(item.color)}" fill-opacity="0.18"/>`,
          );
        }
      } else if (item.hasOverride) {
        lines.push(
          `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(symbolSize * 0.62).toFixed(1)}" fill="${escapeXml(item.color)}" fill-opacity="0.18"/>`,
        );
      }
      lines.push(
        renderJisSymbolMarkup(
          cx,
          cy,
          item.kind,
          item.heightOp,
          strokeColor,
          symbolSize,
          item.anchor,
          item.arm0,
          item.arm1,
        ),
      );
    }

    if (rowIsJoined) {
      // JIS closing slip-stitch solid dot ● after final stitch
      const endDotX = leftColW + opSymbols.length * cellW + 8;
      lines.push(
        `<circle cx="${endDotX.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.8" fill="#2E4A8F"/>`,
      );
    }

    lines.push(
      `<text x="${width - 26}" y="${(cy + 4).toFixed(1)}" text-anchor="end" font-size="10.5" font-family="monospace" fill="#52525B">[${rd.stitchCount}]</text>`,
    );
  }

  lines.push(
    `<text x="24" y="${height - 12}" font-size="10" fill="#71717A">由 HookFlow 钩织工坊导出 · 完整 ${totalRounds} 圈 JIS 展开矢量符号图</text>`,
    `</svg>`,
  );

  return lines.join('\n');
}

/**
 * M4.0 Crochet-Charts-Grade Full-Pattern Concentric Radial JIS Vector SVG Generator.
 * Renders every round (zero truncation) in authentic polar concentric rings with:
 *  - Adaptive ring radius scaling by stitch height (sc/hdc/dc/tr/ch) & circumference non-overlap
 *  - Parent-child radial anchor guide lines connecting outer stitch feet to parent stitches
 *  - Full JIS symbol vocabulary including tr (长长针 E), ch (锁针 ○), BLO/FLO arcs, joined marks
 *  - Multi-branch side-by-side radial sub-diagrams for Reeb branching meshes
 */
export function generateRadialCrochetSvg(pattern: CrochetPatternResult): string {
  // Group rounds by branchId so multi-branch models render clean side-by-side radial charts
  const branchGroups = new Map<number, { label: string; rounds: typeof pattern.rounds }>();
  for (const rd of pattern.rounds) {
    const bid = rd.branchId ?? 0;
    const existing = branchGroups.get(bid);
    if (existing) {
      existing.rounds.push(rd);
    } else {
      branchGroups.set(bid, {
        label: rd.branchLabel ?? (bid === 0 ? '主体' : `分支 #${bid}`),
        rounds: [rd],
      });
    }
  }
  const panels = Array.from(branchGroups.entries());
  const headerH = 96;
  const footerH = 38;
  const panelGap = 28;
  const padX = 28;

  // Compute radius layout per branch panel so outer symbols never overlap
  interface PanelLayout {
    branchId: number;
    label: string;
    rounds: typeof pattern.rounds;
    ringRadii: number[];
    outerR: number;
    size: number;
  }

  const layouts: PanelLayout[] = [];
  for (const [branchId, group] of panels) {
    const ringRadii: number[] = [];
    let curR = 26;
    for (let i = 0; i < group.rounds.length; i++) {
      const rd = group.rounds[i];
      const hasTall = rd.stitches.some((s) => s.heightOp === 'dc' || s.heightOp === 'tr');
      const minStep = hasTall ? 30 : 24;
      const minCircumR = (Math.max(6, rd.operations.length) * 14.5) / (2 * Math.PI);
      curR = i === 0 ? Math.max(30, minCircumR) : Math.max(curR + minStep, minCircumR);
      ringRadii.push(curR);
    }
    const outerR = (ringRadii[ringRadii.length - 1] ?? 60) + 34;
    const size = Math.max(340, Math.ceil(outerR * 2 + 24));
    layouts.push({
      branchId,
      label: group.label,
      rounds: group.rounds,
      ringRadii,
      outerR,
      size,
    });
  }

  // Arrange panels in up to 2 columns
  const cols = layouts.length > 1 ? 2 : 1;
  const colWidths = Array.from({ length: cols }, () => 0);
  const rowCount = Math.ceil(layouts.length / cols);
  const rowHeights = Array.from({ length: rowCount }, () => 0);
  layouts.forEach((lay, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    colWidths[c] = Math.max(colWidths[c], lay.size);
    rowHeights[r] = Math.max(rowHeights[r], lay.size + (layouts.length > 1 ? 26 : 0));
  });

  const totalW = Math.max(
    820,
    padX * 2 + colWidths.reduce((s, w) => s + w, 0) + panelGap * Math.max(0, cols - 1),
  );
  const totalH =
    headerH +
    rowHeights.reduce((s, h) => s + h, 0) +
    panelGap * Math.max(0, rowCount - 1) +
    footerH;

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" style="background:#FFFFFF;font-family:system-ui,-apple-system,sans-serif">`,
    `<rect width="${totalW}" height="${totalH}" fill="#FFFFFF"/>`,
    `<text x="24" y="34" font-size="18" font-weight="700" fill="#18181B">${escapeXml(pattern.title)} — 同心圆放射 JIS 钩针符号图解</text>`,
    `<text x="24" y="54" font-size="11.5" fill="#52525B">共 ${pattern.rounds.length} 圈 · ${pattern.totalStitches} 针 · 约 ${pattern.estimatedYarnMeters}m (${pattern.estimatedYarnGrams}g) · ${escapeXml(pattern.gauge.label)} · 由内向外逆时针阅读</text>`,
    `<g transform="translate(24, 74)">`,
    `${renderJisSymbolMarkup(6, 0, 'sc', 'sc', '#18181B', 11, 'both')}<text x="16" y="4" font-size="10.5" fill="#3F3F46">X 短针</text>`,
    `${renderJisSymbolMarkup(66, 0, 'inc', 'sc', '#2F6F58', 11, 'both')}<text x="78" y="4" font-size="10.5" fill="#3F3F46">V 加针</text>`,
    `${renderJisSymbolMarkup(128, 0, 'dec', 'sc', '#B86B22', 11, 'both')}<text x="140" y="4" font-size="10.5" fill="#3F3F46">A 减针</text>`,
    `${renderJisSymbolMarkup(190, 0, 'sc', 'hdc', '#2E4A8F', 11, 'both')}<text x="200" y="4" font-size="10.5" fill="#3F3F46">T 中长针</text>`,
    `${renderJisSymbolMarkup(260, 0, 'sc', 'dc', '#2E4A8F', 11, 'both')}<text x="270" y="4" font-size="10.5" fill="#3F3F46">F 长针</text>`,
    `${renderJisSymbolMarkup(322, 0, 'sc', 'tr', '#2E4A8F', 11, 'both')}<text x="332" y="4" font-size="10.5" fill="#3F3F46">E 长长针</text>`,
    `${renderJisSymbolMarkup(392, 0, 'sc', 'ch', '#2E4A8F', 11, 'both')}<text x="404" y="4" font-size="10.5" fill="#3F3F46">ch 锁针</text>`,
    `${renderJisSymbolMarkup(462, 0, 'sc', 'slst', '#52525B', 11, 'both')}<text x="472" y="4" font-size="10.5" fill="#3F3F46">SL 引拔</text>`,
    `${renderJisSymbolMarkup(528, -2, 'sc', 'sc', '#18181B', 10, 'BLO')}<text x="540" y="4" font-size="10.5" fill="#2E4A8F">BLO</text>`,
    `${renderJisSymbolMarkup(580, -2, 'sc', 'sc', '#18181B', 10, 'FLO')}<text x="592" y="4" font-size="10.5" fill="#B86B22">FLO</text>`,
    `</g>`,
    `<line x1="20" y1="${headerH - 6}" x2="${totalW - 20}" y2="${headerH - 6}" stroke="#E4E4DE" stroke-width="1"/>`,
  ];

  // Map stitch ID -> polar (x, y) inside each panel for parent-child connector ticks
  layouts.forEach((lay, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const originX =
      padX +
      colWidths.slice(0, col).reduce((s, w) => s + w, 0) +
      col * panelGap +
      (cols === 1 ? (totalW - padX * 2 - lay.size) * 0.5 : 0);
    const originY =
      headerH + rowHeights.slice(0, row).reduce((s, h) => s + h, 0) + row * panelGap;

    const titleOffsetY = layouts.length > 1 ? 22 : 0;
    const cx = originX + lay.size * 0.5;
    const cy = originY + titleOffsetY + lay.size * 0.5;

    if (layouts.length > 1) {
      lines.push(
        `<text x="${cx.toFixed(1)}" y="${(originY + 15).toFixed(1)}" text-anchor="middle" font-size="12.5" font-weight="600" fill="#18181B">${escapeXml(lay.label)}（${lay.rounds.length} 圈）</text>`,
      );
    }

    // Center Magic Ring / Open Chain badge
    const firstFoundation = lay.rounds[0]?.foundationMode;
    lines.push(
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="16" fill="none" stroke="#2E4A8F" stroke-width="1.3" stroke-dasharray="3 2"/>`,
      `<text x="${cx.toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" text-anchor="middle" font-size="9" font-family="monospace" font-weight="600" fill="#2E4A8F">${firstFoundation === 'open_chain' ? 'CH 链起' : 'MR 环起'}</text>`,
    );

    const stitchCoords = new Map<number, [number, number]>();

    lay.rounds.forEach((rd, rIdx) => {
      const radius = lay.ringRadii[rIdx];
      const opSymbols = extractRoundOpSymbols(rd.operations, rd.stitches, rd.anchor);
      const opCount = Math.max(1, opSymbols.length);
      const stepR = rIdx === 0 ? radius : radius - lay.ringRadii[rIdx - 1];
      const symSize = Math.max(
        9.5,
        Math.min(15.5, stepR * 0.58, ((2 * Math.PI * radius) / opCount) * 0.72),
      );

      // Subtle round guide circle in actual yarn color
      lines.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius.toFixed(1)}" fill="none" stroke="${escapeXml(rd.color)}" stroke-width="0.9" stroke-opacity="0.34"/>`,
      );

      // Record stitch positions & draw subtle parent-child insertion anchors
      let stitchCursor = 0;
      for (let k = 0; k < opCount; k++) {
        const item = opSymbols[k];
        const angle = -Math.PI / 2 - (k / opCount) * Math.PI * 2;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        const angleDeg = (angle * 180) / Math.PI + 90;

        const stCountForOp = item.kind === 'inc' ? 2 : 1;
        const primarySt = rd.stitches[stitchCursor];
        for (let c = 0; c < stCountForOp; c++) {
          const st = rd.stitches[stitchCursor + c];
          if (st) stitchCoords.set(st.id, [x, y]);
        }
        stitchCursor += stCountForOp;

        // Draw faint parent-child connector ticks from stitch foot to parent stitch (reveals shells & decreases!)
        if (primarySt && primarySt.parentIds.length > 0 && item.heightOp !== 'ch') {
          for (const pid of primarySt.parentIds) {
            const pPos = stitchCoords.get(pid);
            if (!pPos) continue;
            const dx = x - pPos[0];
            const dy = y - pPos[1];
            const dist = Math.hypot(dx, dy);
            if (dist > 6 && dist < stepR * 2.8) {
              const x1 = pPos[0] + (dx / dist) * 5;
              const y1 = pPos[1] + (dy / dist) * 5;
              const x2 = x - (dx / dist) * (symSize * 0.55);
              const y2 = y - (dy / dist) * (symSize * 0.55);
              lines.push(
                `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#CBD5E1" stroke-width="0.7" stroke-linecap="round"/>`,
              );
            }
          }
        }

        const strokeColor = item.hasOverride
          ? item.color
          : item.kind === 'inc'
            ? '#2F6F58'
            : item.kind === 'dec'
              ? '#B86B22'
              : item.heightOp === 'dc' || item.heightOp === 'hdc' || item.heightOp === 'tr' || item.heightOp === 'ch'
                ? '#2E4A8F'
                : '#18181B';

        lines.push(
          `<g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)})">`,
          renderJisSymbolMarkup(
            0,
            0,
            item.kind,
            item.heightOp,
            strokeColor,
            symSize,
            item.anchor,
            item.arm0,
            item.arm1,
          ),
          `</g>`,
        );
      }

      // Joined-round closing slip-stitch dot near 12 o'clock
      if (rd.joinMode === 'joined' && rd.roundNumber > 1) {
        lines.push(
          `<circle cx="${(cx + 12).toFixed(1)}" cy="${(cy - radius).toFixed(1)}" r="2.4" fill="#2E4A8F"/>`,
        );
      }

      // Round number badge along 12 o'clock axis with clean white halo
      lines.push(
        `<text x="${cx.toFixed(1)}" y="${(cy - radius + 3).toFixed(1)}" text-anchor="middle" font-size="8.5" font-family="monospace" font-weight="700" fill="#2E4A8F" stroke="#FFFFFF" stroke-width="3.5" paint-order="stroke">R${rd.roundNumber}</text>`,
      );
    });
  });

  lines.push(
    `<text x="24" y="${totalH - 12}" font-size="10" fill="#71717A">由 HookFlow 钩织工坊导出 · 完整 ${pattern.rounds.length} 圈同心圆放射 JIS 矢量符号图</text>`,
    `</svg>`,
  );

  return lines.join('\n');
}

/**
 * M4.0 CMU Stitch-Mesh Wavefront OBJ Exporter.
 * Exports the 3D stitch-node vertices (using relaxed XPBD coordinates if provided),
 * explicit Quad/Pentagon/Triangle Stitch-Mesh polygon faces, and the continuous yarn polyline.
 */
export function exportStitchMeshObj(
  pattern: CrochetPatternResult,
  relaxedPositions?: Map<number, [number, number, number]>,
): string {
  const loops = pattern.csn.block2_structures.loops;
  const faces = pattern.csn.block2_structures.faces;
  const yarnPath = pattern.csn.block2_structures.yarnPath;

  const lines: string[] = [
    `# HookFlow Stitch-Mesh Wavefront OBJ`,
    `# Title: ${pattern.title}`,
    `# Rounds: ${pattern.rounds.length} | Stitches: ${loops.length} | Faces: ${faces.length}`,
    `o HookFlow_StitchMesh`,
  ];

  const idToObjIdx = new Map<number, number>();
  for (let i = 0; i < loops.length; i++) {
    const lp = loops[i];
    const p = relaxedPositions?.get(lp.id) ?? lp.position;
    idToObjIdx.set(lp.id, i + 1);
    lines.push(`v ${p[0].toFixed(5)} ${p[1].toFixed(5)} ${p[2].toFixed(5)}`);
  }

  lines.push(`g stitch_mesh_faces`);
  for (const face of faces) {
    const idxs: number[] = [];
    for (const lid of face.loopIds) {
      const idx = idToObjIdx.get(lid);
      if (idx !== undefined) idxs.push(idx);
    }
    if (idxs.length >= 3) {
      lines.push(`f ${idxs.join(' ')}`);
    }
  }

  if (yarnPath.length >= 2) {
    lines.push(`g yarn_path`);
    const pathIdxs = yarnPath
      .map((lid) => idToObjIdx.get(lid))
      .filter((v): v is number => v !== undefined);
    // Chunk polylines for broad 3D software compatibility
    for (let i = 0; i < pathIdxs.length - 1; i += 64) {
      const slice = pathIdxs.slice(i, Math.min(pathIdxs.length, i + 65));
      if (slice.length >= 2) lines.push(`l ${slice.join(' ')}`);
    }
  }

  return lines.join('\n') + '\n';
}

/**
 * Generate clean Markdown instructions for a 2D Tapestry Crochet pattern.
 */
export function exportTapestryMarkdown(tapestry: TapestryPattern, std: NotationStandard): string {
  const lines: string[] = [
    `# ${tapestry.title} — 像素提花钩针图解`,
    ``,
    `- **尺寸**: ${tapestry.width} 针 × ${tapestry.height} 行（共 ${tapestry.totalStitches} 短针）`,
    `- **起针**: ${tapestry.width + 1} 锁针（倒二回钩 ${tapestry.width} 短针）`,
    `- **线色对照**: ${tapestry.palette.map((c) => `${c.code}=${c.name}(${c.hex})`).join(' · ')}`,
    ``,
    `## 逐行换色图解（自下而上，奇数行右→左，偶数行左→右）`,
    ``,
  ];

  for (const r of tapestry.rows) {
    lines.push(`- **Row ${r.rowNumber}** (${r.directionLabel}): ${std === 'cn' ? r.cnText : r.usText}`);
  }
  return lines.join('\n');
}

/**
 * Deterministically generate a standalone printable SVG grid chart for a 2D Tapestry Crochet pattern.
 */
export function generateTapestrySvg(tapestry: TapestryPattern): string {
  const cell = 18;
  const padL = 44;
  const padR = 44;
  const headerH = 74;
  const footerH = 44;
  const gridW = tapestry.width * cell;
  const gridH = tapestry.height * cell;
  const width = Math.max(520, padL + gridW + padR);
  const height = headerH + gridH + footerH;

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:#FFFFFF;font-family:system-ui,-apple-system,sans-serif">`,
    `<rect width="${width}" height="${height}" fill="#FFFFFF"/>`,
    `<text x="24" y="30" font-size="16" font-weight="700" fill="#18181B">${escapeXml(tapestry.title)} — 平面提花方格图解</text>`,
    `<text x="24" y="48" font-size="11" fill="#52525B">${tapestry.width} 针 × ${tapestry.height} 行 · 共 ${tapestry.totalStitches} 短针 · 奇数行右→左，偶数行左→右</text>`,
  ];

  // Palette swatches in header
  let lx = 24;
  for (const c of tapestry.palette) {
    lines.push(
      `<rect x="${lx}" y="56" width="10" height="10" rx="2" fill="${escapeXml(c.hex)}" stroke="#00000033" stroke-width="0.6"/>`,
      `<text x="${lx + 14}" y="65" font-size="10" fill="#3F3F46">${escapeXml(c.code)} ${escapeXml(c.name)}</text>`,
    );
    lx += 82;
  }

  for (let r = 0; r < tapestry.height; r++) {
    const rowNum = tapestry.height - r;
    const y = headerH + r * cell;
    for (let c = 0; c < tapestry.width; c++) {
      const colIdx = tapestry.grid[r][c];
      const hex = tapestry.palette[colIdx]?.hex ?? '#F2EEE6';
      const x = padL + c * cell;
      lines.push(
        `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" fill="${escapeXml(hex)}" stroke="#D4D4CE" stroke-width="0.6"/>`,
      );
    }
    const isOdd = rowNum % 2 === 1;
    if (isOdd) {
      lines.push(
        `<text x="${padL + gridW + 8}" y="${y + cell * 0.72}" font-size="9.5" font-family="monospace" fill="#2E4A8F">← R${rowNum}</text>`,
      );
    } else {
      lines.push(
        `<text x="${padL - 8}" y="${y + cell * 0.72}" text-anchor="end" font-size="9.5" font-family="monospace" fill="#52525B">R${rowNum} →</text>`,
      );
    }
  }

  lines.push(
    `<rect x="${padL}" y="${headerH}" width="${gridW}" height="${gridH}" fill="none" stroke="#18181B" stroke-width="1.2"/>`,
    `<text x="24" y="${height - 14}" font-size="10" fill="#71717A">由 HookFlow 钩织工坊导出 · 完整提花方格图</text>`,
    `</svg>`,
  );

  return lines.join('\n');
}
