import React from 'react';
import type { MoleculeCandidate, RadarScores } from '../types/discovery';

interface RadarCompareChartProps {
  molecules: MoleculeCandidate[];
  showUncertaintyBand?: boolean;
}

const AXES: { key: keyof RadarScores; label: string }[] = [
  { key: 'potency', label: '活性 pIC50' },
  { key: 'selectivity', label: '选择性' },
  { key: 'solubility', label: '溶解度' },
  { key: 'metabolicStability', label: '代谢稳定性' },
  { key: 'permeability', label: '渗透性/BBB' },
  { key: 'safety', label: '安全性(低毒)' },
  { key: 'synthesizability', label: '可合成性' },
];

const SERIES_COLORS = [
  { stroke: '#0284C7', fill: 'rgba(2, 132, 199, 0.16)' },
  { stroke: '#059669', fill: 'rgba(5, 150, 105, 0.14)' },
  { stroke: '#D97706', fill: 'rgba(217, 119, 6, 0.14)' },
  { stroke: '#7C3AED', fill: 'rgba(124, 58, 237, 0.14)' },
];

export const RadarCompareChart: React.FC<RadarCompareChartProps> = ({
  molecules,
  showUncertaintyBand = true,
}) => {
  const cx = 190;
  const cy = 166;
  const maxR = 100;
  const rings = [25, 50, 75, 100];

  const getPoint = (axisIndex: number, value: number) => {
    const angle = (axisIndex / AXES.length) * Math.PI * 2 - Math.PI / 2;
    const r = (Math.max(0, Math.min(100, value)) / 100) * maxR;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const buildPolygonPoints = (scores: RadarScores, delta = 0) =>
    AXES.map((axis, idx) => {
      const pt = getPoint(idx, scores[axis.key] + delta);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    }).join(' ');

  return (
    <div className="w-full">
      <svg
        viewBox="0 0 380 332"
        className="w-full max-w-[380px] mx-auto h-auto"
        role="img"
        aria-label="候选分子多维属性对比雷达图"
      >
        {/* Concentric calibration polygons */}
        {rings.map((ring) => {
          const pts = AXES.map((_, idx) => {
            const p = getPoint(idx, ring);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          }).join(' ');
          const scaleAngle = -Math.PI / 2 + 0.34;
          const sr = (ring / 100) * maxR;
          const sx = cx + sr * Math.cos(scaleAngle);
          const sy = cy + sr * Math.sin(scaleAngle);
          return (
            <g key={ring}>
              <polygon points={pts} fill="none" stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={sx}
                y={sy}
                textAnchor="middle"
                fontSize="8.5"
                fill="#94A3B8"
                fontFamily="IBM Plex Mono"
              >
                {ring}
              </text>
            </g>
          );
        })}

        {/* Radial spokes & labels */}
        {AXES.map((axis, idx) => {
          const end = getPoint(idx, 100);
          const labelPos = getPoint(idx, 126);
          const anchor =
            Math.abs(labelPos.x - cx) < 12 ? 'middle' : labelPos.x > cx ? 'start' : 'end';
          const yOffset = idx === 0 ? -4 : 4;
          return (
            <g key={axis.key}>
              <line x1={cx} y1={cy} x2={end.x} y2={end.y} stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={labelPos.x}
                y={labelPos.y + yOffset}
                textAnchor={anchor}
                fontSize="10.5"
                fill="#475569"
                fontWeight="500"
              >
                {axis.label}
              </text>
            </g>
          );
        })}

        {/* Candidate series */}
        {molecules.slice(0, 4).map((mol, idx) => {
          const color = SERIES_COLORS[idx % SERIES_COLORS.length];
          return (
            <g key={mol.id}>
              {showUncertaintyBand && (
                <polygon
                  points={buildPolygonPoints(mol.radar, mol.radarUncertainty)}
                  fill="none"
                  stroke={color.stroke}
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  opacity="0.45"
                />
              )}
              <polygon
                points={buildPolygonPoints(mol.radar, 0)}
                fill={color.fill}
                stroke={color.stroke}
                strokeWidth="2"
              />
              {AXES.map((axis, aIdx) => {
                const pt = getPoint(aIdx, mol.radar[axis.key]);
                return (
                  <circle
                    key={axis.key}
                    cx={pt.x}
                    cy={pt.y}
                    r="3"
                    fill="#FFFFFF"
                    stroke={color.stroke}
                    strokeWidth="1.8"
                  />
                );
              })}
            </g>
          );
        })}
      </svg>

      {/* Legend with explicit IDs and uncertainty ranges */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-2 text-xs">
        {molecules.slice(0, 4).map((mol, idx) => {
          const color = SERIES_COLORS[idx % SERIES_COLORS.length];
          return (
            <div key={mol.id} className="flex items-center gap-1.5 text-slate-700">
              <span
                className="inline-block w-3 h-0.5 rounded-full"
                style={{ backgroundColor: color.stroke }}
              />
              <span className="font-mono font-medium">{mol.id}</span>
              <span className="text-slate-400 font-mono tabular-nums">
                (±{mol.radarUncertainty})
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
