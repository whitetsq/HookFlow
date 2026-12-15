import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Copy, Image as ImageIcon, Loader2, Sparkles, Upload } from 'lucide-react';
import { BUILTIN_TAPESTRY_MOTIFS, quantizePixelsToTapestry } from '../core/tapestryEngine';
import type { AIProfileAnalysis, NotationStandard, TapestryPattern } from '../core/types';

interface ImageToCrochetStudioProps {
  notation: NotationStandard;
  tapestryPattern: TapestryPattern;
  onTapestryPatternChange: (next: TapestryPattern) => void;
  onApplyAIProfileTo3D: (analysis: AIProfileAnalysis) => void;
}

export const ImageToCrochetStudio: React.FC<ImageToCrochetStudioProps> = ({
  notation,
  tapestryPattern,
  onTapestryPatternChange,
  onApplyAIProfileTo3D,
}) => {
  const [subMode, setSubMode] = useState<'tapestry' | 'vision3d'>('tapestry');

  // Tapestry state
  const [selectedMotifId, setSelectedMotifId] = useState<string>(BUILTIN_TAPESTRY_MOTIFS[0].id);
  const [uploadedImgUrl, setUploadedImgUrl] = useState<string | null>(null);
  const [uploadedImgName, setUploadedImgName] = useState<string>('');
  const [gridWidth, setGridWidth] = useState<number>(24);
  const [colorCount, setColorCount] = useState<number>(4);
  const [activeRowNumber, setActiveRowNumber] = useState<number>(1);
  const [copiedTapestry, setCopiedTapestry] = useState(false);

  // Vision 3D state
  const [visionImageDataUrl, setVisionImageDataUrl] = useState<string | null>(null);
  const [visionPrompt, setVisionPrompt] = useState<string>('');
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [visionResult, setVisionResult] = useState<AIProfileAnalysis | null>(null);

  const tapestryInputRef = useRef<HTMLInputElement | null>(null);
  const visionInputRef = useRef<HTMLInputElement | null>(null);

  // Re-quantize uploaded image whenever gridWidth or colorCount changes
  useEffect(() => {
    if (!uploadedImgUrl) return;
    const img = new window.Image();
    img.onload = () => {
      const aspect = img.height / Math.max(img.width, 1);
      const targetW = gridWidth;
      // Single crochet stitches are slightly wider than tall (~1.05x); preserve visual proportion
      const targetH = Math.max(10, Math.min(40, Math.round(targetW * aspect)));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#F7F7F5';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const { data } = ctx.getImageData(0, 0, targetW, targetH);
      const compiled = quantizePixelsToTapestry(
        data,
        targetW,
        targetH,
        colorCount,
        uploadedImgName || '自定义提花图解',
      );
      onTapestryPatternChange(compiled);
      setActiveRowNumber(1);
    };
    img.src = uploadedImgUrl;
  }, [uploadedImgUrl, uploadedImgName, gridWidth, colorCount, onTapestryPatternChange]);

  const handleSelectBuiltinMotif = (motifId: string) => {
    const found = BUILTIN_TAPESTRY_MOTIFS.find((m) => m.id === motifId);
    if (!found) return;
    setUploadedImgUrl(null);
    setSelectedMotifId(motifId);
    onTapestryPatternChange(found.pattern);
    setActiveRowNumber(1);
  };

  const handleTapestryFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSelectedMotifId('');
        setUploadedImgName(file.name.replace(/\.[^.]+$/, ''));
        setUploadedImgUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCopyTapestry = async () => {
    const lines = [
      `# ${tapestryPattern.title} — 像素提花钩针图解 (${tapestryPattern.width}针 × ${tapestryPattern.height}行)`,
      `线色表: ${tapestryPattern.palette.map((c) => `${c.code}=${c.name}(${c.hex})`).join(' · ')}`,
      '',
      ...tapestryPattern.rows.map(
        (r) =>
          `Row ${r.rowNumber} (${r.directionLabel}): ${notation === 'cn' ? r.cnText : r.usText}`,
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedTapestry(true);
      window.setTimeout(() => setCopiedTapestry(false), 1800);
    } catch {
      // Ignore clipboard permission denial in restricted sandboxes
    }
  };

  const handleVisionFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setVisionImageDataUrl(reader.result);
        setVisionError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeVision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visionImageDataUrl && !visionPrompt.trim()) {
      setVisionError('请上传一张参考图片，或输入你想钩织的物品形态描述。');
      return;
    }

    setVisionLoading(true);
    setVisionError(null);

    try {
      const resp = await fetch('/api/image-to-crochet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl: visionImageDataUrl,
          prompt: visionPrompt.trim(),
        }),
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload?.error || `解析失败 (${resp.status})`);
      }
      setVisionResult(payload as AIProfileAnalysis);
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : '解析请求失败，请检查网络或稍后重试。');
    } finally {
      setVisionLoading(false);
    }
  };

  const activeRowObj = tapestryPattern.rows[activeRowNumber - 1];
  const activeGridRowIdx = tapestryPattern.height - activeRowNumber;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6">
      {/* Header row + sub-mode switcher */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E2E2DC] pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#18181B]">
            图片转钩针图解
          </h1>
          <p className="text-sm text-[#52525B] mt-1 max-w-2xl">
            两种实用路径：直接将任意图片量化为片状提花/杯垫网格（纯前端即时生成），或使用视觉大模型将照片/草图解构为 3D 一体成型参数轮廓并送入几何求解器。
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-[#ECECE7] rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubMode('tapestry')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              subMode === 'tapestry'
                ? 'bg-white text-[#18181B] shadow-xs'
                : 'text-[#52525B] hover:text-[#18181B]'
            }`}
          >
            像素提花网格（即时）
          </button>
          <button
            type="button"
            onClick={() => setSubMode('vision3d')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              subMode === 'vision3d'
                ? 'bg-white text-[#18181B] shadow-xs'
                : 'text-[#52525B] hover:text-[#18181B]'
            }`}
          >
            照片转 3D 玩偶解构（AI）
          </button>
        </div>
      </div>

      {subMode === 'tapestry' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Controls & Upload */}
          <section className="lg:col-span-3 bg-white border border-[#E2E2DC] rounded-xl p-5 flex flex-col gap-5">
            <div>
              <h2 className="text-sm font-semibold text-[#18181B]">1. 选择图样或上传图片</h2>
              <div className="mt-3 flex flex-col gap-1.5">
                {BUILTIN_TAPESTRY_MOTIFS.map((motif) => {
                  const active = selectedMotifId === motif.id && !uploadedImgUrl;
                  return (
                    <button
                      key={motif.id}
                      type="button"
                      onClick={() => handleSelectBuiltinMotif(motif.id)}
                      className={`text-left px-3 py-2.5 rounded-lg border transition-colors ${
                        active
                          ? 'border-[#2E4A8F] bg-[#2E4A8F]/6 text-[#18181B]'
                          : 'border-[#E8E8E2] hover:border-[#C8C8C0] text-[#3F3F46]'
                      }`}
                    >
                      <div className="text-xs font-medium">{motif.name}</div>
                      <div className="text-[11px] text-[#71717A] mt-0.5">{motif.subtitle}</div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3">
                <input
                  ref={tapestryInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => handleTapestryFileUpload(e.target.files?.[0])}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => tapestryInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-dashed border-[#B8B8B0] text-xs font-medium text-[#2E4A8F] hover:bg-[#F5F6FA] transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>上传本地照片转提花网格</span>
                </button>
              </div>
            </div>

            {uploadedImgUrl && (
              <div className="flex flex-col gap-4 pt-4 border-t border-[#ECECE6]">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="tapestry-width" className="font-medium text-[#3F3F46]">
                      每行针数（宽）
                    </label>
                    <span className="font-mono tabular-nums text-[#2E4A8F]">{gridWidth} 针</span>
                  </div>
                  <input
                    id="tapestry-width"
                    type="range"
                    min={14}
                    max={36}
                    value={gridWidth}
                    onChange={(e) => setGridWidth(Number(e.target.value))}
                    className="accent-[#2E4A8F] cursor-pointer"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="tapestry-colors" className="font-medium text-[#3F3F46]">
                      毛线颜色数量
                    </label>
                    <span className="font-mono tabular-nums text-[#2E4A8F]">{colorCount} 色</span>
                  </div>
                  <input
                    id="tapestry-colors"
                    type="range"
                    min={2}
                    max={6}
                    value={colorCount}
                    onChange={(e) => setColorCount(Number(e.target.value))}
                    className="accent-[#2E4A8F] cursor-pointer"
                  />
                </div>
              </div>
            )}

            {/* Yarn Palette Legend */}
            <div className="pt-4 border-t border-[#ECECE6]">
              <h3 className="text-xs font-semibold text-[#18181B] mb-2.5">色号对照</h3>
              <div className="flex flex-col gap-2">
                {tapestryPattern.palette.map((c) => (
                  <div key={c.id} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-4 h-4 rounded-sm border border-black/15 shrink-0"
                        style={{ backgroundColor: c.hex }}
                      />
                      <span className="font-mono font-semibold text-[#18181B]">{c.code}</span>
                      <span className="text-[#52525B]">{c.name}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#71717A]">{c.hex}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Center: Interactive Tapestry Pixel Grid */}
          <section className="lg:col-span-5 bg-white border border-[#E2E2DC] rounded-xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#18181B]">{tapestryPattern.title}</h2>
                <p className="text-xs text-[#71717A] mt-0.5 tabular-nums">
                  {tapestryPattern.width} 针 × {tapestryPattern.height} 行 · 共 {tapestryPattern.totalStitches} 短针
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyTapestry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E2DC] text-xs font-medium text-[#3F3F46] hover:bg-[#F5F5F0] transition-colors whitespace-nowrap"
              >
                {copiedTapestry ? <Check className="w-3.5 h-3.5 text-[#3E6B5C]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedTapestry ? '已复制图解' : '复制逐行文字'}</span>
              </button>
            </div>

            <div className="w-full overflow-x-auto bg-[#FAFAF8] border border-[#E6E6E0] rounded-lg p-3">
              <div
                className="mx-auto grid gap-[1px] bg-[#D8D8D0]"
                style={{
                  gridTemplateColumns: `repeat(${tapestryPattern.width}, minmax(0, 1fr))`,
                  maxWidth: '420px',
                }}
                role="grid"
                aria-label="提花钩针方格图解"
              >
                {tapestryPattern.grid.map((row, rIdx) =>
                  row.map((colorIdx, cIdx) => {
                    const rowNum = tapestryPattern.height - rIdx;
                    const isActiveRow = rIdx === activeGridRowIdx;
                    const isDone = rowNum < activeRowNumber;
                    const swatch = tapestryPattern.palette[colorIdx]?.hex ?? '#F2EEE6';
                    return (
                      <button
                        key={`${rIdx}-${cIdx}`}
                        type="button"
                        onClick={() => setActiveRowNumber(rowNum)}
                        title={`第 ${rowNum} 行 · 第 ${cIdx + 1} 针 (${tapestryPattern.palette[colorIdx]?.code})`}
                        aria-label={`选择第 ${rowNum} 行`}
                        className="aspect-square w-full transition-opacity relative"
                        style={{
                          backgroundColor: swatch,
                          opacity: isActiveRow ? 1 : isDone ? 0.52 : 0.86,
                          outline: isActiveRow ? '1.5px solid #2E4A8F' : 'none',
                          zIndex: isActiveRow ? 2 : 1,
                        }}
                      />
                    );
                  }),
                )}
              </div>
            </div>

            {activeRowObj && (
              <div className="bg-[#F5F6FA] border border-[#DCE2F2] rounded-lg px-3.5 py-2.5 flex flex-col gap-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-[#2E4A8F] tabular-nums">
                    当前跟踪：Row {activeRowObj.rowNumber} / {tapestryPattern.height}
                  </span>
                  <span className="text-[#52525B]">{activeRowObj.directionLabel}</span>
                </div>
                <div className="text-xs font-mono text-[#18181B]">
                  {notation === 'cn' ? activeRowObj.cnText : activeRowObj.usText}
                </div>
              </div>
            )}
          </section>

          {/* Right: Row-by-Row Colorwork Instructions */}
          <section className="lg:col-span-4 bg-white border border-[#E2E2DC] rounded-xl p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#18181B]">逐行片钩换色图解（自下而上）</h2>
              <span className="text-xs text-[#71717A] tabular-nums">共 {tapestryPattern.rows.length} 行</span>
            </div>
            <p className="text-xs text-[#646460]">
              起针：{tapestryPattern.width + 1} 锁针（倒二回钩 {tapestryPattern.width} 短针）。奇数行从右往左读，偶数行翻面从左往右读。
            </p>
            <div className="max-h-[450px] overflow-y-auto divide-y divide-[#EFEFEA] pr-1">
              {tapestryPattern.rows.map((row) => {
                const isSelected = row.rowNumber === activeRowNumber;
                return (
                  <button
                    key={row.rowNumber}
                    type="button"
                    onClick={() => setActiveRowNumber(row.rowNumber)}
                    className={`w-full text-left py-2.5 px-2.5 rounded-md transition-colors flex flex-col gap-1 ${
                      isSelected ? 'bg-[#2E4A8F]/8' : 'hover:bg-[#F7F7F5]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-[#18181B] tabular-nums">
                        R{row.rowNumber}
                      </span>
                      <span className="text-[11px] text-[#71717A]">{row.directionLabel}</span>
                    </div>
                    <div className="text-xs font-mono text-[#3F3F46] leading-relaxed">
                      {notation === 'cn' ? row.cnText : row.usText}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        /* Vision 3D Profile Decomposer Mode */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleAnalyzeVision}
            className="lg:col-span-5 bg-white border border-[#E2E2DC] rounded-xl p-5 flex flex-col gap-4"
          >
            <div>
              <h2 className="text-sm font-semibold text-[#18181B]">上传参考照片或描述目标造型</h2>
              <p className="text-xs text-[#646460] mt-1">
                不同于纯大模型直接手写易错针数，这里只让视觉模型输出 3D 参数化截面轮廓与色段，再交给本工坊的几何引擎根据针距自动计算逐圈图解。
              </p>
            </div>

            <div>
              <input
                ref={visionInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handleVisionFileUpload(e.target.files?.[0])}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => visionInputRef.current?.click()}
                className="w-full min-h-[160px] rounded-xl border border-dashed border-[#C4C4BC] bg-[#FAFAF8] hover:bg-[#F4F5F9] transition-colors flex flex-col items-center justify-center p-4 gap-2 text-center"
              >
                {visionImageDataUrl ? (
                  <img
                    src={visionImageDataUrl}
                    alt="已上传的钩针参考图"
                    referrerPolicy="no-referrer"
                    className="max-h-[170px] rounded-lg object-contain"
                  />
                ) : (
                  <>
                    <ImageIcon className="w-6 h-6 text-[#71717A]" />
                    <span className="text-xs font-medium text-[#18181B]">
                      点击上传物品照片 / 手绘草图（可选）
                    </span>
                    <span className="text-[11px] text-[#71717A]">
                      支持玩偶、水果、杯套、花瓶、摆件等回转或类球体造型
                    </span>
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="vision-prompt" className="text-xs font-medium text-[#3F3F46]">
                补充形态与配色描述（也可不传图直接输入）
              </label>
              <textarea
                id="vision-prompt"
                rows={3}
                value={visionPrompt}
                onChange={(e) => setVisionPrompt(e.target.value)}
                placeholder="例如：一只 12cm 高的胖嘟嘟抹茶色小企鹅，白色圆肚皮，头顶圆润，整体一体成型..."
                className="w-full rounded-lg border border-[#D8D8D2] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:border-[#2E4A8F]"
              />
            </div>

            {visionError && (
              <div role="alert" className="rounded-lg bg-[#FDF2F2] border border-[#F2C6C6] px-3 py-2 text-xs text-[#9B2C2C]">
                {visionError}
              </div>
            )}

            <button
              type="submit"
              disabled={visionLoading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2E4A8F] text-white text-sm font-medium hover:bg-[#243B73] disabled:opacity-60 transition-colors"
            >
              {visionLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>正在提取 3D 截面与配色...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>解析形态并生成参数化轮廓</span>
                </>
              )}
            </button>
          </form>

          {/* Right: Structured AI Result Preview */}
          <section className="lg:col-span-7 bg-white border border-[#E2E2DC] rounded-xl p-6 flex flex-col gap-5 min-h-[380px]">
            {visionResult ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECECE6] pb-4">
                  <div>
                    <div className="text-xs text-[#646460]">
                      <span>{visionResult.difficulty}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">建议高度 {visionResult.heightCm} cm</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>{visionResult.openTop ? '开口器皿' : '封闭一体成型'}</span>
                    </div>
                    <h3 className="text-lg font-semibold text-[#18181B] mt-1">{visionResult.title}</h3>
                    <p className="text-sm text-[#52525B] mt-1">{visionResult.summary}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onApplyAIProfileTo3D(visionResult)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2E4A8F] text-white text-xs font-medium hover:bg-[#243B73] transition-colors whitespace-nowrap"
                  >
                    <span>导入 3D 工坊生成逐圈图解</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <h4 className="text-xs font-semibold text-[#18181B] mb-2">提取的 3D 截面控制点</h4>
                    <div className="divide-y divide-[#F0F0EA] border border-[#E8E8E2] rounded-lg px-3">
                      {visionResult.profile.map((pt, idx) => (
                        <div key={idx} className="py-1.5 flex items-center justify-between text-xs font-mono tabular-nums">
                          <span className="text-[#71717A]">Y = {(pt.y * 100).toFixed(0)}%</span>
                          <span className="text-[#18181B]">R = {(pt.r * 100).toFixed(0)}%</span>
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className="w-3 h-3 rounded-xs border border-black/15"
                              style={{ backgroundColor: pt.color }}
                            />
                            <span className="text-[#52525B]">{pt.color}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold text-[#18181B] mb-2">钩织结构与收尾建议</h4>
                    <ul className="space-y-2 text-xs text-[#3F3F46] leading-relaxed">
                      {visionResult.constructionTips.map((tip, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="font-mono text-[#2E4A8F] shrink-0">0{i + 1}.</span>
                          <span>{tip}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4">
                <h3 className="text-sm font-semibold text-[#18181B]">AI 形态解构结果将显示在此处</h3>
                <p className="text-xs text-[#646460] mt-1.5 max-w-md leading-relaxed">
                  上传一张照片或输入简短文字（例如「草莓牛奶盒造型笔筒」或「圆滚滚绿色小青蛙」），系统会提取规范的 3D 回转轮廓点与换色区间，随后由本地引擎编译出自动校验针数一致性的 3D 纱线图解。
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
