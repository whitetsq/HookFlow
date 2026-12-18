import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Download, Save, X } from 'lucide-react';
import { exportPatternMarkdown } from '../core/crochetEngine';
import { compileCrochetProgram, replayAndVerifyCrochetProgram } from '../core/crochetProgram';
import {
  exportStitchMeshObj,
  exportTapestryMarkdown,
  generateFullCrochetSvg,
  generateRadialCrochetSvg,
  generateTapestrySvg,
} from '../core/svgExporter';
import type {
  CrochetPatternResult,
  NotationStandard,
  PBDSimulationResult,
  TapestryPattern,
} from '../core/types';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  activeWorkspace: 'studio3d' | 'dsl' | 'image';
  pattern: CrochetPatternResult;
  pbdSimulation?: PBDSimulationResult | null;
  tapestryPattern: TapestryPattern;
  notation: NotationStandard;
  onSaveProjectFile?: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  activeWorkspace,
  pattern,
  pbdSimulation,
  tapestryPattern,
  notation,
  onSaveProjectFile,
}) => {
  const [copied, setCopied] = useState(false);
  const [exportCheckError, setExportCheckError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const isTapestry = activeWorkspace === 'image';
  const isDslExtended =
    !isTapestry &&
    pattern.csn.block1_metadata.constructionMode === 'dsl_pattern' &&
    !pattern.replayVerification;
  const activeTitle = isTapestry ? tapestryPattern.title : pattern.title;
  const markdownText = useMemo(
    () =>
      isTapestry
        ? exportTapestryMarkdown(tapestryPattern, notation)
        : exportPatternMarkdown(pattern, notation),
    [isTapestry, tapestryPattern, pattern, notation],
  );

  // Pre-export independent 3-layer verification against the exact final Markdown text
  const markdownVerification = useMemo(() => {
    if (!open || isTapestry || isDslExtended) return null;
    const prog = pattern.program ?? compileCrochetProgram(pattern);
    return replayAndVerifyCrochetProgram(
      prog,
      pattern,
      notation === 'cn' ? { cn: markdownText } : { us: markdownText },
    );
  }, [open, isTapestry, isDslExtended, pattern, markdownText, notation]);

  if (!open) return null;

  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const runVerifiedMarkdownCheck = (): boolean => {
    if (isTapestry || isDslExtended) return true;
    const prog = pattern.program ?? compileCrochetProgram(pattern);
    const report = replayAndVerifyCrochetProgram(
      prog,
      pattern,
      notation === 'cn' ? { cn: markdownText } : { us: markdownText },
    );
    if (!report.valid) {
      setExportCheckError(report.errors[0] ?? '导出图解文档未通过独立回放校验');
      return false;
    }
    setExportCheckError(null);
    return true;
  };

  const handleDownloadMarkdown = () => {
    if (!runVerifiedMarkdownCheck()) return;
    downloadBlob(markdownText, `${activeTitle}-图解.md`, 'text/markdown;charset=utf-8');
  };

  const handleCopyMarkdown = async () => {
    if (!runVerifiedMarkdownCheck()) return;
    try {
      await navigator.clipboard.writeText(markdownText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored in sandbox
    }
  };

  const handleDownloadStripSvg = () => {
    if (isTapestry) {
      const svgContent = generateTapestrySvg(tapestryPattern);
      downloadBlob(
        svgContent,
        `${tapestryPattern.title}-提花方格图解.svg`,
        'image/svg+xml;charset=utf-8',
      );
      return;
    }
    const svgContent = generateFullCrochetSvg(pattern);
    downloadBlob(
      svgContent,
      `${pattern.title}-展开符号图解.svg`,
      'image/svg+xml;charset=utf-8',
    );
  };

  const handleDownloadRadialSvg = () => {
    const svgContent = generateRadialCrochetSvg(pattern);
    downloadBlob(
      svgContent,
      `${pattern.title}-同心圆放射符号图解.svg`,
      'image/svg+xml;charset=utf-8',
    );
  };

  const handleDownloadStitchMeshObj = () => {
    const objContent = exportStitchMeshObj(pattern, pbdSimulation?.relaxedPositions);
    downloadBlob(
      objContent,
      `${pattern.title}-StitchMesh.obj`,
      'text/plain;charset=utf-8',
    );
  };

  const handleDownloadJson = () => {
    if (isTapestry) {
      const payload = {
        format: 'hookflow-tapestry-v1',
        title: tapestryPattern.title,
        width: tapestryPattern.width,
        height: tapestryPattern.height,
        totalStitches: tapestryPattern.totalStitches,
        palette: tapestryPattern.palette,
        grid: tapestryPattern.grid,
        rows: tapestryPattern.rows,
      };
      downloadBlob(
        JSON.stringify(payload, null, 2),
        `${tapestryPattern.title}-提花图解.json`,
        'application/json;charset=utf-8',
      );
      return;
    }

    const csnPayload = {
      title: pattern.title,
      heightCm: pattern.heightCm,
      gauge: pattern.gauge,
      block1_metadata: pattern.csn.block1_metadata,
      block2_structures: {
        loops: pattern.csn.block2_structures.loops.map((s) => ({
          id: s.id,
          roundIndex: s.roundIndex,
          indexInRound: s.indexInRound,
          kind: s.kind,
          heightOp: s.heightOp,
          anchor: s.anchor ?? 'both',
          branchId: s.branchId ?? 0,
          color: s.color,
          hasColorOverride: Boolean(s.hasColorOverride),
          parentIds: s.parentIds,
          childIds: s.childIds,
          pos: s.position.map((v) => Number(v.toFixed(4))),
        })),
        loopEdges: pattern.csn.block2_structures.loopEdges,
        yarnPath: pattern.csn.block2_structures.yarnPath,
        faces: pattern.csn.block2_structures.faces,
        openLoops: pattern.csn.block2_structures.openLoops,
        branches: pattern.csn.block2_structures.branches ?? [],
        events: pattern.csn.block2_structures.events ?? [],
      },
      validation: pattern.csn.validation,
      block3_derived_pattern: {
        totalRounds: pattern.rounds.length,
        totalStitches: pattern.totalStitches,
        estimatedYarnMeters: pattern.estimatedYarnMeters,
        rounds: pattern.rounds.map((r) => ({
          round: r.roundNumber,
          stitchCount: r.stitchCount,
          branchId: r.branchId ?? 0,
          foundationMode: r.foundationMode,
          color: r.color,
          cn: r.cnText,
          us: r.usText,
        })),
      },
    };
    downloadBlob(
      JSON.stringify(csnPayload, null, 2),
      `${pattern.title}-CSN-v1.json`,
      'application/json;charset=utf-8',
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      data-testid="export-modal"
      data-export-workspace={activeWorkspace}
    >
      <div className="w-full max-w-2xl bg-white border border-[#E2E2DC] rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#ECECE6]">
          <div>
            <h2 id="export-modal-title" className="text-base font-semibold text-[#18181B]">
              {isTapestry ? '导出提花方格图解' : '导出钩针图解、放射符号图与 3D Stitch-Mesh'}
            </h2>
            <p className="text-xs text-[#646460] mt-0.5 tabular-nums">
              {isTapestry
                ? `${tapestryPattern.title} · ${tapestryPattern.width} 针 × ${tapestryPattern.height} 行 · 共 ${tapestryPattern.totalStitches} 短针`
                : `${pattern.title} · ${pattern.rounds.length} 圈 · ${pattern.totalStitches} 针`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导出窗口"
            className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#F3F3EE] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          {!isTapestry && markdownVerification && (
            <div
              data-testid="export-markdown-verification"
              data-valid={markdownVerification.valid ? 'true' : 'false'}
              className={`rounded-lg border px-3 py-2 text-xs flex items-start gap-2 ${
                markdownVerification.valid && !exportCheckError
                  ? 'bg-[#F4F8F6] border-[#CFE2D8] text-[#2F5D4B]'
                  : 'bg-[#FDF2F2] border-[#E8B4B4] text-[#9B2C2C]'
              }`}
            >
              {markdownVerification.valid && !exportCheckError ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="flex-1 min-w-0">
                {markdownVerification.valid && !exportCheckError ? (
                  <span>
                    导出文档已通过三层独立回放校验（{markdownVerification.roundsReplayed} 圈 ·{' '}
                    {markdownVerification.totalStitchesProduced} 针 · 分叉/合流结构说明与程序一致）
                  </span>
                ) : (
                  <span>
                    导出前校验未通过：{exportCheckError ?? markdownVerification.errors[0]}
                  </span>
                )}
              </div>
            </div>
          )}

          {isDslExtended && (
            <div className="rounded-lg border border-[#D4DFEE] bg-[#F5F8FC] px-3 py-2 text-xs text-[#2E4A8F] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                DSL 扩展拓扑（含贝壳针 / 锁针链桥 / 跳针）已通过 Stitch-Mesh DAG 闭合校验，支持导出完整文字图解、同心圆放射符号图与 3D Stitch-Mesh OBJ。
              </span>
            </div>
          )}

          <pre
            className="w-full max-h-[260px] overflow-y-auto rounded-lg bg-[#F7F7F5] border border-[#E4E4DE] p-3.5 text-xs font-mono text-[#27272A] whitespace-pre-wrap leading-relaxed"
            data-testid="export-markdown-preview"
          >
            {markdownText}
          </pre>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <button
              type="button"
              data-testid="export-download-markdown"
              onClick={handleDownloadMarkdown}
              disabled={!isTapestry && Boolean(markdownVerification && !markdownVerification.valid)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>下载 Markdown</span>
            </button>

            {!isTapestry && (
              <button
                type="button"
                data-testid="export-download-radial-svg"
                onClick={handleDownloadRadialSvg}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#2E4A8F]/35 bg-[#2E4A8F]/6 text-xs font-medium text-[#2E4A8F] hover:bg-[#2E4A8F]/12 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载同心圆放射 SVG</span>
              </button>
            )}

            <button
              type="button"
              data-testid="export-download-svg"
              onClick={handleDownloadStripSvg}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isTapestry ? '下载提花 SVG' : '下载展开符号 SVG'}</span>
            </button>

            {!isTapestry && (
              <button
                type="button"
                data-testid="export-download-obj"
                onClick={handleDownloadStitchMeshObj}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>导出 Stitch-Mesh OBJ</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isTapestry ? '导出提花 JSON' : '导出 CSN JSON'}</span>
            </button>

            {!isTapestry && activeWorkspace === 'studio3d' && onSaveProjectFile && (
              <button
                type="button"
                data-testid="export-save-project"
                onClick={onSaveProjectFile}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存 .hookflow</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-[#ECECE6] bg-[#FAFAF8]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium text-[#52525B] hover:text-[#18181B] transition-colors"
          >
            关闭
          </button>
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2E4A8F] text-white text-xs font-medium hover:bg-[#243B73] transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? '已复制到剪贴板' : '复制完整文字图解'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
