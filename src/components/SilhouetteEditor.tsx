import React, { useRef, useState } from 'react';
import type { ProfileControlPoint } from '../core/types';

interface SilhouetteEditorProps {
  profile: ProfileControlPoint[];
  onChange: (nextProfile: ProfileControlPoint[]) => void;
  openTop?: boolean;
}

/**
 * Interactive 2D meridian profile curve sculptor.
 * Drag control handles left/right to adjust radius at each height band and watch the 3D crochet pattern update live.
 */
export const SilhouetteEditor: React.FC<SilhouetteEditorProps> = ({
  profile,
  onChange,
  openTop = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);

  const width = 260;
  const height = 220;
  const padY = 18;
  const centerX = width / 2;
  const maxHalfW = 92;

  const toX = (r: number, sign: 1 | -1 = 1) => centerX + sign * Math.min(0.68, Math.max(0, r)) * (maxHalfW / 0.65);
  const toY = (yNorm: number) => height - padY - yNorm * (height - padY * 2);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingIdx === null || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const rawR = Math.abs(px - centerX) / (maxHalfW / 0.65);
    const clampedR = Number(Math.max(0.06, Math.min(0.62, rawR)).toFixed(3));

    const next = profile.map((pt, idx) => (idx === draggingIdx ? { ...pt, r: clampedR } : pt));
    onChange(next);
  };

  // Build mirrored closed silhouette path
  const rightPts = profile.map((p) => `${toX(p.r, 1).toFixed(1)},${toY(p.y).toFixed(1)}`);
  const leftPts = [...profile].reverse().map((p) => `${toX(p.r, -1).toFixed(1)},${toY(p.y).toFixed(1)}`);
  const pathD = `M ${rightPts.join(' L ')} L ${leftPts.join(' L ')} Z`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-xs text-[#646460]">
        <span>拖动右侧蓝点实时调整胖瘦轮廓</span>
        <span className="font-mono text-[#71717A]">{openTop ? '开口器皿' : '封闭一体'}</span>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDraggingIdx(null)}
        onPointerLeave={() => setDraggingIdx(null)}
        className="w-full h-[200px] bg-[#FAFAF8] border border-[#E4E4DE] rounded-lg touch-none select-none"
        role="group"
        aria-label="3D 形态截面轮廓微调器"
      >
        {/* Center symmetry axis */}
        <line
          x1={centerX}
          y1={padY - 6}
          x2={centerX}
          y2={height - padY + 6}
          stroke="#D4D4CE"
          strokeDasharray="3 3"
          strokeWidth={1}
        />

        {/* Silhouette fill */}
        <path d={pathD} fill="#2E4A8F" fillOpacity={0.09} stroke="#2E4A8F" strokeWidth={1.6} />

        {/* Horizontal color band guides + draggable right handles */}
        {profile.map((pt, idx) => {
          const isPole = idx === 0 || (idx === profile.length - 1 && !openTop);
          const cx = toX(pt.r, 1);
          const cy = toY(pt.y);
          return (
            <g key={`${idx}-${pt.y}`}>
              <line
                x1={toX(pt.r, -1)}
                y1={cy}
                x2={cx}
                y2={cy}
                stroke={pt.color}
                strokeWidth={2}
                strokeOpacity={0.65}
              />
              {!isPole && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={draggingIdx === idx ? 6.5 : 5}
                  fill={draggingIdx === idx ? '#2E4A8F' : '#FFFFFF'}
                  stroke="#2E4A8F"
                  strokeWidth={2}
                  className="cursor-ew-resize"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDraggingIdx(idx);
                  }}
                />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
