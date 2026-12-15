import React, { useState } from 'react';
import { Check, Copy, Download, Save, X } from 'lucide-react';
import { exportPatternMarkdown } from '../core/crochetEngine';
import {
  exportTapestryMarkdown,
  generateFullCrochetSvg,
  generateTapestrySvg,
} from '../core/svgExporter';
import type { CrochetPatternResult, NotationStandard, TapestryPattern } from '../core/types';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  activeWorkspace: 'studio3d' | 'image';
  pattern: CrochetPatternResult;
  tapestryPattern: TapestryPattern;
  notation: NotationStandard;
  onSaveProjectFile?: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  activeWorkspace,
  pattern,
  tapestryPattern,
  notation,
  onSaveProjectFile,
}) => {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const isTapestry = activeWorkspace === 'image';
  const activeTitle = isTapestry ? tapestryPattern.title : pattern.title;
  const markdownText = isTapestry
    ? exportTapestryMarkdown(tapestryPattern, notation)
    : exportPatternMarkdown(pattern, notation);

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

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdownText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored in sandbox
    }
  };

  const handleDownloadSvg = () => {
    if (isTapestry) {
      const svgContent = generateTapestrySvg(tapestryPattern);
      downloadBlob(
        svgContent,
        `${tapestryPattern.title}-提花方格图解.svg`,
        'image/svg+xml;charset=utf-8',
      );
      return;
    }

    // Standalone full-pattern vector SVG exporter: never depends on DOM tab visibility or round truncation
    const svgContent = generateFullCrochetSvg(pattern);
    downloadBlob(
      svgContent,
      `${pattern.title}-完整符号图解.svg`,
      'image/svg+xml;charset=utf-8',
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
              {isTapestry ? '导出提花方格图解' : '导出钩针图解与工程文件'}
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
          <pre
            className="w-full max-h-[300px] overflow-y-auto rounded-lg bg-[#F7F7F5] border border-[#E4E4DE] p-3.5 text-xs font-mono text-[#27272A] whitespace-pre-wrap leading-relaxed"
            data-testid="export-markdown-preview"
          >
            {markdownText}
          </pre>

          <div className={`grid grid-cols-1 ${!isTapestry && onSaveProjectFile ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'} gap-2.5`}>
            <button
              type="button"
              onClick={() =>
                downloadBlob(markdownText, `${activeTitle}-图解.md`, 'text/markdown;charset=utf-8')
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>下载 Markdown</span>
            </button>

            <button
              type="button"
              data-testid="export-download-svg"
              onClick={handleDownloadSvg}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isTapestry ? '下载提花 SVG' : '下载完整 SVG'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D8D8D2] text-xs font-medium text-[#18181B] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isTapestry ? '导出提花 JSON' : '导出 CSN JSON'}</span>
            </button>

            {!isTapestry && onSaveProjectFile && (
              <button
                type="button"
                data-testid="export-save-project"
                onClick={onSaveProjectFile}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#2E4A8F]/35 bg-[#2E4A8F]/6 text-xs font-medium text-[#2E4A8F] hover:bg-[#2E4A8F]/12 transition-colors whitespace-nowrap"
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
