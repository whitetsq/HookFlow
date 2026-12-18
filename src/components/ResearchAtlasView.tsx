import React, { useState } from 'react';
import { ArrowUpRight, ExternalLink } from 'lucide-react';
import {
  KNIT_VS_CROCHET_COMPARISON,
  KSN_VS_CSN_BRIDGE,
  PIPELINE_STAGES,
  RESEARCH_PAPERS,
  type ResearchPaper,
} from '../core/researchData';

interface ResearchAtlasViewProps {
  onNavigateTab: (tab: 'studio3d' | 'image') => void;
}

const TRACKS: Array<'全部' | ResearchPaper['direction']> = [
  '全部',
  '3D 网格转钩针',
  '手工捕捉与流式编辑',
  '拓扑建模与仿真',
  '横机棒针参考',
  '多模态评测',
];

export const ResearchAtlasView: React.FC<ResearchAtlasViewProps> = ({ onNavigateTab }) => {
  const [selectedTrack, setSelectedTrack] = useState<'全部' | ResearchPaper['direction']>('全部');

  const visiblePapers =
    selectedTrack === '全部'
      ? RESEARCH_PAPERS
      : RESEARCH_PAPERS.filter((p) => p.direction === selectedTrack);

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 flex flex-col gap-10">
      {/* Section 1: Editorial Intro */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-[#E2E2DC] pb-6">
        <div className="max-w-3xl">
          <p className="text-xs font-medium text-[#2E4A8F]">计算编织（Computational Craft）调研报告</p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#18181B] mt-1.5">
            为什么钩针是比横机棒针更轻快、更好玩的计算图解赛道？
          </h1>
          <p className="text-sm text-[#52525B] mt-2.5 leading-relaxed">
            以 KAIST <strong>StitchFlow (UIST 2025)</strong> 与 CMU <strong>AutoKnit (SIGGRAPH 2018)</strong> 为坐标原点，进一步拓展到 <strong>AmiGo (SCF 2022)</strong>、<strong>Crochet Stitch Meshes (SCF 2020)</strong>、<strong>CrochetPARADE</strong> 与 <strong>CrochetBench</strong>，梳理出一条真正面向手工玩家、无需复杂横机排针约束的「图片 / 3D 网格 → 一体成型钩针图解」技术路线。
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('studio3d')}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#2E4A8F] text-white text-xs font-medium hover:bg-[#243B73] transition-colors self-start md:self-auto whitespace-nowrap shrink-0"
        >
          <span>直接体验 3D 求解器</span>
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </section>

      {/* Section 2: Knit vs Crochet Comparison Table */}
      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold text-[#18181B]">01. 棒针（横机）与手工钩针的工程复杂度对比</h2>
          <p className="text-sm text-[#646460] mt-1">
            AutoKnit 的算法大部分篇幅都在解决电脑横机前后针床的移圈调度；而手工钩针只有一根活线圈，天然一体成型，算法重心转向「测地弧长切片」与「错位加减针可读性」。
          </p>
        </div>

        <div className="bg-white border border-[#E2E2DC] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead>
              <tr className="border-b border-[#E6E6E0] bg-[#FAFAF8] text-xs font-semibold text-[#52525B]">
                <th className="py-3 px-4 w-36">维度</th>
                <th className="py-3 px-4">传统棒针 / AutoKnit 横机</th>
                <th className="py-3 px-4">手工钩针（一体成型）</th>
                <th className="py-3 px-4 text-[#2E4A8F]">对我们的算法红利</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEFEA] text-xs leading-relaxed">
              {KNIT_VS_CROCHET_COMPARISON.map((row) => (
                <tr key={row.dimension} className="hover:bg-[#FAFAF8]/70">
                  <td className="py-3.5 px-4 font-semibold text-[#18181B]">{row.dimension}</td>
                  <td className="py-3.5 px-4 text-[#52525B]">{row.knitting}</td>
                  <td className="py-3.5 px-4 text-[#18181B]">{row.crochet}</td>
                  <td className="py-3.5 px-4 text-[#2E4A8F] font-medium">{row.engineeringWin}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2.5: Open-Source Mesh Front-End + KSN v1 -> CSN v1 IR Bridge */}
      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold text-[#18181B]">
            02. 架构分层：开源 3D 网格离散化 + KSN v1 → CSN v1 中间表示对照
          </h2>
          <p className="text-sm text-[#646460] mt-1">
            3D 网格到等值线切片与 Stitch-Mesh 离散化重点参考开源学术方案（AutoKnit / AmiGo / CrochetPARADE）；中间态的「三段式容器 + Loop DAG 唯一真值 + 1:1 写回校验」则借鉴横机 KSN v1 架构精髓，精简为面向手工钩针的 <strong>CSN v1</strong>。
          </p>
        </div>

        <div className="bg-white border border-[#E2E2DC] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-[#E6E6E0] bg-[#FAFAF8] text-xs font-semibold text-[#52525B]">
                <th className="py-3 px-4 w-44">架构层级</th>
                <th className="py-3 px-4">横机参考（KSN v1 思路）</th>
                <th className="py-3 px-4">钩针落地（HookFlow CSN v1）</th>
                <th className="py-3 px-4 text-[#2E4A8F]">设计取舍与开源融合</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEFEA] text-xs leading-relaxed">
              {KSN_VS_CSN_BRIDGE.map((row) => (
                <tr key={row.layer} className="hover:bg-[#FAFAF8]/70">
                  <td className="py-3.5 px-4 font-semibold text-[#18181B]">{row.layer}</td>
                  <td className="py-3.5 px-4 text-[#52525B]">{row.ksnReference}</td>
                  <td className="py-3.5 px-4 text-[#18181B]">{row.csnImplementation}</td>
                  <td className="py-3.5 px-4 text-[#2E4A8F] font-medium">{row.meshSourceNote}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Curated Paper Atlas with Track Filter */}
      <section className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#18181B]">03. 核心论文与开源项目图谱（7 项标杆工作）</h2>
            <p className="text-sm text-[#646460] mt-0.5">
              按技术方向筛选，查看每项研究如何映射到本工坊的实际模块。
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#ECECE7] rounded-lg overflow-x-auto max-w-full">
            {TRACKS.map((track) => (
              <button
                key={track}
                type="button"
                onClick={() => setSelectedTrack(track)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  selectedTrack === track
                    ? 'bg-white text-[#18181B] shadow-xs'
                    : 'text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                {track}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visiblePapers.map((paper) => (
            <article
              key={paper.id}
              className="bg-white border border-[#E2E2DC] rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 text-xs text-[#71717A]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-[#2E4A8F] font-medium tabular-nums">
                      {paper.venue} {paper.year}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{paper.institution}</span>
                    <span aria-hidden="true">·</span>
                    <span>{paper.direction}</span>
                  </div>
                  {paper.url && (
                    <a
                      href={paper.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#2E4A8F] hover:underline whitespace-nowrap shrink-0"
                    >
                      <span>主页</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                <h3 className="text-base font-semibold text-[#18181B] leading-snug">
                  {paper.name}
                </h3>
                <p className="text-xs text-[#71717A]">{paper.authors}</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 text-xs border-t border-[#F0F0EA]">
                  <div>
                    <span className="text-[#71717A]">输入：</span>
                    <span className="text-[#27272A]">{paper.inputType}</span>
                  </div>
                  <div>
                    <span className="text-[#71717A]">输出：</span>
                    <span className="text-[#27272A]">{paper.outputType}</span>
                  </div>
                </div>

                <p className="text-xs text-[#3F3F46] leading-relaxed pt-1">{paper.coreIdea}</p>
              </div>

              <div className="bg-[#F6F7FA] rounded-lg px-3.5 py-2.5 text-xs text-[#27272A] leading-relaxed flex flex-col gap-1.5">
                <div>
                  <span className="font-semibold text-[#2E4A8F]">对本项目的启发：</span>
                  {paper.takeawayForUs}
                </div>
                {paper.implementationStatus && (
                  <div className="pt-1.5 border-t border-[#E5E8F0] text-[#52525B]">
                    <span className="font-semibold text-[#3F3F46]">当前实现边界：</span>
                    {paper.implementationStatus}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Section 4: 4-Stage Engineering Pipeline */}
      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold text-[#18181B]">04. 本工坊落地的 4 步工程流水线</h2>
          <p className="text-sm text-[#646460] mt-0.5">
            融合 AmiGo 的几何确定性、StitchFlow 的伴钩心流体验、以及视觉大模型的低门槛图片输入。
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {PIPELINE_STAGES.map((stage) => (
            <div
              key={stage.step}
              className="bg-white border border-[#E2E2DC] rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex flex-col gap-2">
                <span className="text-xs font-mono font-semibold text-[#2E4A8F] tabular-nums">
                  {stage.step}.
                </span>
                <h3 className="text-sm font-semibold text-[#18181B]">{stage.title}</h3>
                <p className="text-xs text-[#71717A]">输入：{stage.input}</p>
                <p className="text-xs text-[#3F3F46] leading-relaxed">{stage.method}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab(stage.actionTab)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#2E4A8F] hover:underline self-start"
              >
                <span>{stage.actionLabel}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
