import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { MoleculeCandidate, PocketInteraction } from '../types/discovery';

interface Pocket3DCanvasProps {
  molecule: MoleculeCandidate;
  selectedInteractionId: string | null;
  onSelectInteraction: (interaction: PocketInteraction) => void;
}

interface Atom3D {
  x: number;
  y: number;
  z: number;
  element: 'C' | 'N' | 'O' | 'F' | 'S';
}

const ELEMENT_COLORS: Record<Atom3D['element'], string> = {
  C: '#334155',
  N: '#2563EB',
  O: '#DC2626',
  F: '#059669',
  S: '#D97706',
};

const INTERACTION_COLORS: Record<PocketInteraction['type'], string> = {
  hbond: '#0284C7',
  electrostatic: '#DC2626',
  hydrophobic: '#D97706',
  pi_stack: '#7C3AED',
};

const INTERACTION_LABELS: Record<PocketInteraction['type'], string> = {
  hbond: '氢键',
  electrostatic: '静电/盐桥',
  hydrophobic: '疏水作用',
  pi_stack: 'π-π 堆积',
};

function buildLigandAtoms(modality: MoleculeCandidate['modality']): {
  atoms: Atom3D[];
  bonds: [number, number][];
} {
  if (modality === 'peptide') {
    const atoms: Atom3D[] = [];
    const bonds: [number, number][] = [];
    const count = 10;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      atoms.push({
        x: Math.cos(a) * 1.35,
        y: Math.sin(a) * 0.95,
        z: Math.sin(a * 2) * 0.42,
        element: i % 3 === 0 ? 'N' : i % 4 === 0 ? 'O' : i === 9 ? 'S' : 'C',
      });
      bonds.push([i, (i + 1) % count]);
    }
    return { atoms, bonds };
  }

  const atoms: Atom3D[] = [
    { x: -1.55, y: 0.35, z: 0.25, element: 'C' },
    { x: -1.15, y: 0.72, z: 0.38, element: 'N' }, // index 1 -> Asp12
    { x: -0.68, y: 0.28, z: 0.15, element: 'C' },
    { x: -0.15, y: 0.55, z: -0.05, element: 'N' },
    { x: 0.32, y: 0.1, z: 0.12, element: 'C' }, // index 4 -> Tyr96
    { x: 0.85, y: 0.42, z: -0.15, element: 'C' },
    { x: 1.38, y: 0.68, z: -0.28, element: 'O' }, // index 6 -> Glu62
    { x: 1.25, y: -0.22, z: -0.45, element: 'F' }, // index 7 -> Met72
    { x: 0.22, y: -0.58, z: 0.35, element: 'N' },
    { x: -0.42, y: -0.45, z: 0.28, element: 'C' },
  ];

  const bonds: [number, number][] = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
    [5, 7],
    [4, 8],
    [8, 9],
    [9, 2],
  ];

  return { atoms, bonds };
}

export const Pocket3DCanvas: React.FC<Pocket3DCanvasProps> = ({
  molecule,
  selectedInteractionId,
  onSelectInteraction,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rotX, setRotX] = useState(0.32);
  const [rotY, setRotY] = useState(-0.48);
  const [zoom, setZoom] = useState(1.0);
  const [showSurface, setShowSurface] = useState(true);
  const [showInteractions, setShowInteractions] = useState(true);
  const dragRef = useRef<{ dragging: boolean; lastX: number; lastY: number }>({
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 380;
    const height = canvas.clientHeight || 240;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background clean laboratory viewport
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, width, height);

    // Subtle precision coordinate grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 24; x < width; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 24; y < height; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const cx = width / 2;
    const cy = height * 0.43;
    const scale = Math.min(width, height) * 0.22 * zoom;

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);

    const project = (x: number, y: number, z: number) => {
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;
      const perspective = 4.6 / (4.6 - z2);
      return {
        sx: cx + x1 * scale * perspective,
        sy: cy - y2 * scale * perspective,
        depth: z2,
        perspective,
      };
    };

    // Draw binding pocket translucent surface mesh
    if (showSurface) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 1;
      for (let lat = -2; lat <= 2; lat++) {
        const phi = (lat / 3) * (Math.PI / 2);
        ctx.beginPath();
        for (let lon = 0; lon <= 24; lon++) {
          const theta = (lon / 24) * Math.PI * 2;
          const r = 2.35;
          const px = r * Math.cos(phi) * Math.cos(theta);
          const py = r * 0.72 * Math.sin(phi);
          const pz = r * 0.85 * Math.cos(phi) * Math.sin(theta);
          const p = project(px, py, pz);
          if (lon === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        }
        ctx.stroke();
      }
    }

    const { atoms, bonds } = buildLigandAtoms(molecule.modality);
    const projAtoms = atoms.map((a) => ({ ...a, ...project(a.x, a.y, a.z) }));

    // Draw pocket residue anchors & non-covalent interaction lines
    if (showInteractions) {
      molecule.pocketInteractions.forEach((inter) => {
        const ligAtom = projAtoms[inter.ligandAtomIndex % projAtoms.length];
        const resP = project(inter.residueCoord[0], inter.residueCoord[1], inter.residueCoord[2]);
        const isSelected = selectedInteractionId === inter.id;
        const color = INTERACTION_COLORS[inter.type];

        // Dashed interaction line
        ctx.save();
        ctx.strokeStyle = isSelected ? '#F8FAFC' : color;
        ctx.lineWidth = isSelected ? 2.2 : 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(ligAtom.sx, ligAtom.sy);
        ctx.lineTo(resP.sx, resP.sy);
        ctx.stroke();
        ctx.restore();

        // Residue node
        ctx.beginPath();
        ctx.arc(resP.sx, resP.sy, isSelected ? 6.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? '#F8FAFC' : color;
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Residue label + distance
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        ctx.fillStyle = isSelected ? '#FFFFFF' : '#CBD5E1';
        ctx.fillText(
          `${inter.residue} (${inter.distanceAngstrom.toFixed(1)}Å)`,
          resP.sx + 8,
          resP.sy + 3,
        );
      });
    }

    // Draw covalent ligand bonds
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    bonds.forEach(([i, j]) => {
      const a = projAtoms[i];
      const b = projAtoms[j];
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    });

    // Depth-sorted ligand atoms with specular highlight
    const sortedAtoms = [...projAtoms].sort((a, b) => a.depth - b.depth);
    sortedAtoms.forEach((atom) => {
      const r = (atom.element === 'C' ? 5.6 : 6.6) * atom.perspective;
      const grad = ctx.createRadialGradient(
        atom.sx - r * 0.3,
        atom.sy - r * 0.3,
        1,
        atom.sx,
        atom.sy,
        r,
      );
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.35, ELEMENT_COLORS[atom.element]);
      grad.addColorStop(1, '#0F172A');

      ctx.beginPath();
      ctx.arc(atom.sx, atom.sy, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    });
  }, [molecule, rotX, rotY, zoom, showSurface, showInteractions, selectedInteractionId]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { dragging: true, lastX: e.clientX, lastY: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    setRotY((prev) => prev + dx * 0.01);
    setRotX((prev) => Math.max(-1.2, Math.min(1.2, prev + dy * 0.01)));
  };

  const handlePointerUp = () => {
    dragRef.current.dragging = false;
  };

  return (
    <div className="space-y-3">
      <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-900">
        <canvas
          ref={canvasRef}
          data-testid="pocket-3d-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className="w-full h-64 block cursor-grab active:cursor-grabbing"
        />

        {/* Top-left minimal coordinate HUD */}
        <div className="absolute top-2.5 left-3 pointer-events-none flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-300">
          <span>3D 口袋构象</span>
          <span className="text-slate-500">·</span>
          <span>
            θ {(rotY * 57.3).toFixed(0)}° / φ {(rotX * 57.3).toFixed(0)}°
          </span>
        </div>

        {/* Bottom-right viewport controls */}
        <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowSurface((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              showSurface
                ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            口袋网格
          </button>
          <button
            type="button"
            onClick={() => setShowInteractions((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              showInteractions
                ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            相互作用
          </button>
          <button
            type="button"
            aria-label="放大 3D 视图"
            onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
            className="p-1.5 rounded bg-slate-800/80 border border-slate-700 text-slate-200 hover:bg-slate-700"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="缩小 3D 视图"
            onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
            className="p-1.5 rounded bg-slate-800/80 border border-slate-700 text-slate-200 hover:bg-slate-700"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="重置 3D 视角"
            onClick={() => {
              setRotX(0.32);
              setRotY(-0.48);
              setZoom(1.0);
            }}
            className="p-1.5 rounded bg-slate-800/80 border border-slate-700 text-slate-200 hover:bg-slate-700"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Key pocket interactions clickable list */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>关键结合相互作用（点击定位残基）</span>
          <span className="font-mono tabular-nums">{molecule.pocketInteractions.length} 项接触</span>
        </div>
        {molecule.pocketInteractions.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">当前候选物暂无 3D 口袋结合构象解析记录。</p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
            {molecule.pocketInteractions.map((inter) => {
              const isSelected = selectedInteractionId === inter.id;
              return (
                <button
                  key={inter.id}
                  type="button"
                  onClick={() => onSelectInteraction(inter)}
                  className={`w-full text-left px-3 py-2 transition-colors ${
                    isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-900">
                      <span className="font-mono">{inter.residue}</span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span style={{ color: INTERACTION_COLORS[inter.type] }}>
                        {INTERACTION_LABELS[inter.type]}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {inter.distanceAngstrom.toFixed(1)} Å · {inter.strength}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{inter.description}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
