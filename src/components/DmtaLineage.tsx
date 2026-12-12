import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, Cpu, RefreshCw } from 'lucide-react';
import type {
  ActiveLearningPolicy,
  AssayImportBatch,
  DmtaRoundStat,
  MoleculeCandidate,
  ProjectInfo,
} from '../types/discovery';
import {
  ACTIVE_LEARNING_POLICY_LABELS,
  computeActiveLearningReadiness,
  MODALITY_LABELS,
  STATUS_LABELS,
} from '../utils/discoveryLogic';

import type {
  OpenBotIdentity,
  WorkbenchStatePayload,
} from '../services/knowledgeClient';
import { DatasetBiasCenter } from './DatasetBiasCenter';
import { AutoLabOrchestratorPanel } from './AutoLabOrchestratorPanel';
import { ModelRegistryPanel } from './ModelRegistryPanel';

interface DmtaLineageProps {
  project: ProjectInfo;
  molecules: MoleculeCandidate[];
  rounds: DmtaRoundStat[];
  assayBatches?: AssayImportBatch[];
  identity?: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  initialFocusedMoleculeId: string | null;
  onInspectMolecule: (moleculeId: string) => void;
  onTriggerRetrain?: (policy: ActiveLearningPolicy) => Promise<boolean> | boolean;
  onJumpToActiveExploration?: () => void;
  onAutoLabIngested?: (payload: { state?: WorkbenchStatePayload }) => void;
  onAuditChanged?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const OUTCOME_STYLE: Record<
  MoleculeCandidate['lineageOutcome'],
  { label: string; stroke: string; fill: string; textCls: string }
> = {
  above_expected: {
    label: '优于预期',
    stroke: '#059669',
    fill: '#ECFDF5',
    textCls: 'text-emerald-700',
  },
  as_expected: {
    label: '符合预期',
    stroke: '#0284C7',
    fill: '#F0F9FF',
    textCls: 'text-sky-700',
  },
  high_deviation: {
    label: '偏差较大',
    stroke: '#D97706',
    fill: '#FFFBEB',
    textCls: 'text-amber-700',
  },
  rejected: {
    label: '已淘汰',
    stroke: '#DC2626',
    fill: '#FEF2F2',
    textCls: 'text-rose-700',
  },
};

export const DmtaLineage: React.FC<DmtaLineageProps> = ({
  project,
  molecules,
  rounds,
  assayBatches = [],
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  initialFocusedMoleculeId,
  onInspectMolecule,
  onTriggerRetrain,
  onJumpToActiveExploration,
  onAutoLabIngested,
  onAuditChanged,
  onNotify,
}) => {
  const [dmtaSubView, setDmtaSubView] = useState<'lineage' | 'autolab' | 'models'>('lineage');
  const projectMols = useMemo(
    () => molecules.filter((m) => m.projectId === project.id),
    [molecules, project.id],
  );

  const projectRounds = useMemo(() => {
    const matched = rounds.filter((r) => r.projectId === project.id);
    return matched.length > 0 ? matched : rounds;
  }, [rounds, project.id]);

  const projectBatches = useMemo(
    () => assayBatches.filter((b) => b.projectId === project.id),
    [assayBatches, project.id],
  );

  const alReadiness = useMemo(
    () => computeActiveLearningReadiness(projectMols, projectRounds, projectBatches),
    [projectMols, projectRounds, projectBatches],
  );

  const [alPolicy, setAlPolicy] = useState<ActiveLearningPolicy>('weighted_outliers');
  const [retraining, setRetraining] = useState<boolean>(false);

  const [focusedId, setFocusedId] = useState<string>(
    initialFocusedMoleculeId && projectMols.some((m) => m.id === initialFocusedMoleculeId)
      ? initialFocusedMoleculeId
      : (projectMols[0]?.id ?? ''),
  );

  useEffect(() => {
    if (initialFocusedMoleculeId && projectMols.some((m) => m.id === initialFocusedMoleculeId)) {
      setFocusedId(initialFocusedMoleculeId);
    } else if (!projectMols.some((m) => m.id === focusedId)) {
      setFocusedId(projectMols[0]?.id ?? '');
    }
  }, [project.id, initialFocusedMoleculeId, projectMols]);

  const focusedMolecule =
    projectMols.find((m) => m.id === focusedId) ?? projectMols[0] ?? null;

  const activeRound = projectRounds[projectRounds.length - 1];

  // Full multi-generation ancestor + descendant path tracing for focused molecule
  const lineageTrace = useMemo(() => {
    const relatedNodes = new Set<string>();
    const relatedEdges = new Set<string>();
    if (!focusedMolecule) {
      return { relatedNodes, relatedEdges, parentMol: null as MoleculeCandidate | null, children: [] as MoleculeCandidate[] };
    }
    const byId = new Map(projectMols.map((m) => [m.id, m]));
    relatedNodes.add(focusedMolecule.id);

    // Walk up ancestors
    let cursor: MoleculeCandidate | undefined = focusedMolecule;
    while (cursor?.parentId) {
      const parent = byId.get(cursor.parentId);
      if (!parent || relatedNodes.has(parent.id)) break;
      relatedNodes.add(parent.id);
      relatedEdges.add(`${parent.id}->${cursor.id}`);
      cursor = parent;
    }

    // Walk down descendants (BFS)
    const queue = [focusedMolecule.id];
    while (queue.length > 0) {
      const currId = queue.shift()!;
      for (const m of projectMols) {
        if (m.parentId === currId && !relatedNodes.has(m.id)) {
          relatedNodes.add(m.id);
          relatedEdges.add(`${currId}->${m.id}`);
          queue.push(m.id);
        }
      }
    }

    const parentMol = focusedMolecule.parentId ? (byId.get(focusedMolecule.parentId) ?? null) : null;
    const children = projectMols.filter((m) => m.parentId === focusedMolecule.id);
    return { relatedNodes, relatedEdges, parentMol, children };
  }, [focusedMolecule, projectMols]);

  // Deterministic hierarchical layout by DMTA round
  const layoutNodes = useMemo(() => {
    const byRound = new Map<number, MoleculeCandidate[]>();
    projectMols.forEach((m) => {
      const list = byRound.get(m.dmtaRound) ?? [];
      list.push(m);
      byRound.set(m.dmtaRound, list);
    });

    const roundKeys = Array.from(byRound.keys()).sort((a, b) => a - b);
    const coords = new Map<string, { x: number; y: number; mol: MoleculeCandidate }>();

    const colSpacing = 205;
    const startX = 95;
    const maxInCol = Math.max(1, ...Array.from(byRound.values()).map((g) => g.length));
    const topPad = 42;
    const bottomPad = 24;
    const slotHeight = 76;
    const svgHeight = Math.max(380, topPad + bottomPad + maxInCol * slotHeight);
    const usableHeight = svgHeight - topPad - bottomPad;

    roundKeys.forEach((rKey, colIdx) => {
      const group = byRound.get(rKey) ?? [];
      const rowGap = usableHeight / (group.length + 1);
      group.forEach((mol, rowIdx) => {
        coords.set(mol.id, {
          x: startX + colIdx * colSpacing,
          y: topPad + rowGap * (rowIdx + 1),
          mol,
        });
      });
    });

    return {
      coords,
      roundKeys,
      svgWidth: Math.max(760, startX * 2 + (roundKeys.length - 1) * colSpacing),
      svgHeight,
    };
  }, [projectMols]);

  return (
    <div className="space-y-6">
      {/* Segmented Switcher: DMTA Lineage & Data Governance vs Self-Driving Lab (SDL) */}
      {identity && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
            role="tablist"
            aria-label="DMTA 与自主实验室视图切换"
          >
            <button
              type="button"
              role="tab"
              aria-selected={dmtaSubView === 'lineage'}
              onClick={() => setDmtaSubView('lineage')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                dmtaSubView === 'lineage'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              DMTA 演化谱系与科学数据治理
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dmtaSubView === 'autolab'}
              onClick={() => setDmtaSubView('autolab')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                dmtaSubView === 'autolab'
                  ? 'bg-white text-sky-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              自主实验室自动化高通量闭环 (SDL)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dmtaSubView === 'models'}
              onClick={() => setDmtaSubView('models')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                dmtaSubView === 'models'
                  ? 'bg-white text-sky-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              AI4S 模型注册与灰度晋升
            </button>
          </div>
          <span className="text-xs text-slate-500 font-mono">
            {project.code} ·{' '}
            {dmtaSubView === 'autolab'
              ? '自动化合成/筛选工作站直连 Tier-1 金标准'
              : dmtaSubView === 'models'
                ? 'Scaffold/Temporal 盲评 · Champion-Challenger 门控晋升'
                : '干湿闭环 · 三源数据偏差治理'}
          </span>
        </div>
      )}

      {dmtaSubView === 'autolab' && identity ? (
        <AutoLabOrchestratorPanel
          project={project}
          molecules={molecules}
          identity={identity}
          isQaReadOnly={isQaReadOnly}
          isFrozen={isFrozen}
          onInspectMolecule={onInspectMolecule}
          onAutoLabIngested={(payload) => {
            onAutoLabIngested?.(payload);
            onAuditChanged?.();
          }}
          onNotify={onNotify}
        />
      ) : dmtaSubView === 'models' && identity ? (
        <ModelRegistryPanel
          project={project}
          identity={identity}
          isQaReadOnly={isQaReadOnly}
          isFrozen={isFrozen}
          onModelPromoted={() => onAuditChanged?.()}
          onNotify={onNotify}
        />
      ) : (
      <>
      {/* Top DMTA Closed-Loop Progress Strip */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div className="text-xs text-slate-500 font-mono">
              {project.code} · 当前轮次 {activeRound.label} · 轮次版本 {activeRound.modelVersion}（不是注册表 Champion）
            </div>
            <h1 className="text-lg font-semibold text-slate-900 mt-0.5">
              DMTA 闭环进度与分子 SAR 演化溯源
            </h1>
          </div>
          <div className="flex items-center gap-6 text-xs font-mono tabular-nums">
            <div>
              <span className="text-slate-500 font-sans block">本轮记录 · 入库条数</span>
              <span className="text-base font-semibold text-slate-900">
                {activeRound.newSamplesIngested} 条
              </span>
            </div>
            <div className="h-7 w-px bg-slate-200" />
            <div>
              <span className="text-slate-500 font-sans block">本轮记录 · RMSE</span>
              <span className="text-base font-semibold text-emerald-700">
                {activeRound.potencyRmse.toFixed(2)} log
              </span>
            </div>
            <div className="h-7 w-px bg-slate-200" />
            <div>
              <span className="text-slate-500 font-sans block">本轮记录 · 命中率</span>
              <span className="text-base font-semibold text-sky-700">
                {activeRound.hitRatePct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>

        {/* 4 DMTA phases */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4">
          {(
            [
              {
                key: 'design',
                title: '1. 设计 Design',
                stat: `生成筛选 ${activeRound.designedCount.toLocaleString()} 个`,
                state: activeRound.phaseProgress.design,
              },
              {
                key: 'synthesis',
                title: '2. 合成 Synthesis',
                stat: `交付样品 ${activeRound.synthesizedCount} 个`,
                state: activeRound.phaseProgress.synthesis,
              },
              {
                key: 'assay',
                title: '3. 测试 Test / Assay',
                stat: `回流 ${activeRound.assayedCount} / ${activeRound.synthesizedCount} 个`,
                state: activeRound.phaseProgress.assay,
              },
              {
                key: 'analysis',
                title: '4. 分析与模型迭代 Analyze',
                stat:
                  activeRound.phaseProgress.analysis === 'done'
                    ? '本轮分析已归档'
                    : activeRound.phaseProgress.analysis === 'active'
                      ? '分析进行中，未达发布门槛前不能发新模型'
                      : '尚未进入分析',
                state: activeRound.phaseProgress.analysis,
              },
            ] as const
          ).map((phase) => (
            <div
              key={phase.key}
              className={`px-4 py-3 rounded-md border text-xs ${
                phase.state === 'active'
                  ? 'bg-sky-50/70 border-sky-500'
                  : 'bg-slate-50/60 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between font-semibold text-slate-900">
                <span>{phase.title}</span>
                {phase.state === 'done' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : phase.state === 'active' ? (
                  <RefreshCw className="w-3.5 h-3.5 text-sky-700" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                )}
              </div>
              <div className="text-slate-600 font-mono tabular-nums mt-1">{phase.stat}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Main Split: SAR Lineage Tree (8 cols) + Active Learning & Model Convergence Panel (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                分子演化树（SAR Lineage Graph）
              </h2>
              <p className="text-xs text-slate-500">
                点击任意节点回溯该代结构修饰、预测模型快照与干湿实测跃迁
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {Object.entries(OUTCOME_STYLE).map(([k, cfg]) => (
                <span key={k} className={`font-medium ${cfg.textCls}`}>
                  ● {cfg.label}
                </span>
              ))}
            </div>
          </div>

          {/* Interactive SVG Lineage Tree */}
          <div className="overflow-x-auto border border-slate-200 rounded-lg bg-slate-50/40">
            <svg
              viewBox={`0 0 ${layoutNodes.svgWidth} ${layoutNodes.svgHeight}`}
              className="w-full min-w-[680px] h-auto"
              role="img"
              aria-label="分子演化树交互图谱"
            >
              {/* Round column headers */}
              {layoutNodes.roundKeys.map((rKey, idx) => {
                const x = 95 + idx * 205;
                return (
                  <g key={rKey}>
                    <line
                      x1={x}
                      y1={30}
                      x2={x}
                      y2={layoutNodes.svgHeight - 12}
                      stroke="#E2E8F0"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={x}
                      y={20}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="600"
                      fill="#64748B"
                      fontFamily="IBM Plex Mono"
                    >
                      DMTA R{rKey}
                    </text>
                  </g>
                );
              })}

              {/* Directed parent -> child curved edges */}
              {projectMols.map((mol) => {
                if (!mol.parentId) return null;
                const parentPos = layoutNodes.coords.get(mol.parentId);
                const childPos = layoutNodes.coords.get(mol.id);
                if (!parentPos || !childPos) return null;
                const x1 = parentPos.x + 68;
                const y1 = parentPos.y;
                const x2 = childPos.x - 68;
                const y2 = childPos.y;
                const midX = (x1 + x2) / 2;
                const isRelated = lineageTrace.relatedEdges.has(`${mol.parentId}->${mol.id}`);

                return (
                  <path
                    key={`${mol.parentId}-${mol.id}`}
                    d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={isRelated ? '#0284C7' : '#CBD5E1'}
                    strokeWidth={isRelated ? 2.4 : 1.3}
                    opacity={isRelated ? 1 : 0.7}
                  />
                );
              })}

              {/* Clickable Molecule Nodes */}
              {Array.from(layoutNodes.coords.values()).map(({ x, y, mol }) => {
                const style = OUTCOME_STYLE[mol.lineageOutcome];
                const isSelected = focusedMolecule?.id === mol.id;
                const isInPath = lineageTrace.relatedNodes.has(mol.id);
                return (
                  <g
                    key={mol.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`查看演化节点 ${mol.id} ${mol.name}`}
                    onClick={() => setFocusedId(mol.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setFocusedId(mol.id);
                      }
                    }}
                    className="cursor-pointer focus:outline-none"
                    opacity={isInPath ? 1 : 0.62}
                  >
                    <rect
                      x={x - 68}
                      y={y - 28}
                      width="136"
                      height="56"
                      rx="7"
                      fill={isSelected ? '#FFFFFF' : style.fill}
                      stroke={isSelected ? '#0F172A' : style.stroke}
                      strokeWidth={isSelected ? 2.4 : isInPath ? 1.8 : 1.3}
                    />
                    <text
                      x={x - 58}
                      y={y - 10}
                      fontSize="11.5"
                      fontWeight="700"
                      fill="#0F172A"
                      fontFamily="IBM Plex Mono"
                    >
                      {mol.id}
                    </text>
                    <text
                      x={x + 58}
                      y={y - 10}
                      textAnchor="end"
                      fontSize="9.5"
                      fill="#64748B"
                      fontFamily="IBM Plex Mono"
                    >
                      {mol.modelVersion}
                    </text>
                    <text
                      x={x - 58}
                      y={y + 6}
                      fontSize="10"
                      fill="#334155"
                      fontFamily="IBM Plex Mono"
                    >
                      IC50 {mol.ic50WetNm ?? mol.ic50PredNm} nM
                    </text>
                    <text
                      x={x - 58}
                      y={y + 20}
                      fontSize="9.5"
                      fill={style.stroke}
                      fontWeight="600"
                    >
                      {style.label} · {STATUS_LABELS[mol.status]}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Selected Node Historical Snapshot Panel */}
          {focusedMolecule && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-900">
                      {focusedMolecule.id}
                    </span>
                    <span>·</span>
                    <span>{MODALITY_LABELS[focusedMolecule.modality]}</span>
                    <span>·</span>
                    <span className="font-mono">{focusedMolecule.dataSnapshotId}</span>
                    <span>·</span>
                    <span className="font-mono">模型 {focusedMolecule.modelVersion}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                    {focusedMolecule.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectMolecule(focusedMolecule.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap self-start sm:self-center"
                >
                  打开分子证据舱
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">相对父代修饰策略</div>
                  <div className="font-medium text-slate-900 mt-0.5">
                    {focusedMolecule.parentId ? `父代 ${focusedMolecule.parentId} → ` : '根节点 · '}
                    {focusedMolecule.lineageEditLabel}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">关键 SAR 属性跃迁</div>
                  <div className="font-medium text-slate-900 mt-0.5">
                    {focusedMolecule.sarDeltaSummary}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">当时预测 vs 湿实验回流</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    预 {focusedMolecule.ic50PredNm} nM →{' '}
                    {focusedMolecule.ic50WetNm !== null
                      ? `实 ${focusedMolecule.ic50WetNm} nM`
                      : '待回流'}
                  </div>
                </div>
              </div>

              {(lineageTrace.parentMol || lineageTrace.children.length > 0) && (
                <div className="pt-2.5 border-t border-slate-200/80 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500">快速沿谱系跳转：</span>
                  {lineageTrace.parentMol && (
                    <button
                      type="button"
                      onClick={() => setFocusedId(lineageTrace.parentMol!.id)}
                      className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:border-sky-400 text-slate-700 hover:text-sky-800 font-mono"
                    >
                      ↑ 父代 {lineageTrace.parentMol.id}
                    </button>
                  )}
                  {lineageTrace.children.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => setFocusedId(child.id)}
                      className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:border-sky-400 text-slate-700 hover:text-sky-800 font-mono"
                    >
                      ↓ 子代 {child.id}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right 4 cols: Active Learning Retraining Studio + Calibration Scatter + Convergence */}
        <aside className="xl:col-span-4 space-y-5">
          {/* Active Learning Retraining Control Studio */}
          {onTriggerRetrain && (
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Cpu className="w-4 h-4 text-sky-700" />
                    主动学习重训与权重迭代台
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    吸收最新 CRO 湿实验与高偏差负样本，发布下一代校准权重
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-sky-800 whitespace-nowrap">
                  {alReadiness.currentModelVersion} → {alReadiness.nextModelVersion}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-200 rounded-md p-2.5 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[10px] font-sans text-slate-500">实测真值</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {alReadiness.wetMeasuredCount} 条
                  </div>
                </div>
                <div className="border-x border-slate-200">
                  <div className="text-[10px] font-sans text-slate-500">≥5x 离群</div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      alReadiness.outlierCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {alReadiness.outlierCount} 条
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-slate-500">本轮成对样本 R²</div>
                  <div className="font-semibold text-sky-800 mt-0.5">
                    {alReadiness.rSquared.toFixed(2)}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <label htmlFor="al-retrain-policy" className="block font-medium text-slate-700">
                  重训样本策略
                </label>
                <select
                  id="al-retrain-policy"
                  value={alPolicy}
                  onChange={(e) => setAlPolicy(e.target.value as ActiveLearningPolicy)}
                  className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-sky-600"
                >
                  {(Object.keys(ACTIVE_LEARNING_POLICY_LABELS) as ActiveLearningPolicy[]).map(
                    (key) => (
                      <option key={key} value={key}>
                        {ACTIVE_LEARNING_POLICY_LABELS[key]}
                      </option>
                    ),
                  )}
                </select>
              </div>

              {(isQaReadOnly || isFrozen) && (
                <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                  {isFrozen
                    ? '当前管线处于合规冻结态，触发模型重训将被服务端 409 拦截留痕。'
                    : '当前为 QA 合规官只读态，触发模型重训将被服务端 403 SoD 拦截留痕。'}
                </div>
              )}

              <button
                type="button"
                disabled={
                  retraining ||
                  alReadiness.wetMeasuredCount < 8 ||
                  alReadiness.rSquared < 0.6
                }
                onClick={async () => {
                  setRetraining(true);
                  try {
                    await onTriggerRetrain(alPolicy);
                  } finally {
                    setRetraining(false);
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-md transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
                {retraining
                  ? '正在提交重训作业...'
                  : alReadiness.wetMeasuredCount < 8 || alReadiness.rSquared < 0.6
                    ? `补测，不能发布（成对 ${alReadiness.wetMeasuredCount} 条，R² ${alReadiness.rSquared.toFixed(2)}）`
                    : '提交活性模型重训作业'}
              </button>
            </section>
          )}

          {/* Log-Log Predicted vs Wet IC50 Calibration Scatter SVG */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  干湿 IC50 对数校准散点图
                </h3>
                <p className="text-xs text-slate-500">
                  灰色带为 ±3x 校准走廊，点击任意实测点定位演化树节点
                </p>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                RMSE {alReadiness.liveLogRmse}
              </span>
            </div>

            {alReadiness.scatterPoints.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-slate-200 rounded-md bg-slate-50/50">
                暂无同时具备预测与湿实验实测 IC50 的样本点。
              </div>
            ) : (
              <svg
                viewBox="0 0 320 205"
                className="w-full h-auto"
                role="img"
                aria-label="干湿预测与实测 IC50 对数散点校准图"
              >
                {(() => {
                  // log10 IC50 range: -0.5 (~0.3 nM) to 2.5 (~316 nM)
                  const minL = -0.5;
                  const maxL = 2.5;
                  const left = 42;
                  const right = 300;
                  const top = 16;
                  const bottom = 172;
                  const mapX = (v: number) =>
                    left + ((Math.max(minL, Math.min(maxL, v)) - minL) / (maxL - minL)) * (right - left);
                  const mapY = (v: number) =>
                    bottom - ((Math.max(minL, Math.min(maxL, v)) - minL) / (maxL - minL)) * (bottom - top);
                  const fold3 = Math.log10(3);
                  const ticks = [
                    { val: 0, label: '1' },
                    { val: 1, label: '10' },
                    { val: 2, label: '100' },
                  ];
                  return (
                    <>
                      {/* ±3x tolerance corridor polygon */}
                      <polygon
                        points={`${mapX(minL)},${mapY(minL + fold3)} ${mapX(maxL - fold3)},${mapY(maxL)} ${mapX(maxL)},${mapY(maxL)} ${mapX(maxL)},${mapY(maxL - fold3)} ${mapX(minL + fold3)},${mapY(minL)} ${mapX(minL)},${mapY(minL)}`}
                        fill="#F1F5F9"
                      />
                      {/* Grid & Axes */}
                      {ticks.map((t) => (
                        <g key={t.val}>
                          <line x1={left} y1={mapY(t.val)} x2={right} y2={mapY(t.val)} stroke="#E2E8F0" strokeDasharray="3 3" />
                          <line x1={mapX(t.val)} y1={top} x2={mapX(t.val)} y2={bottom} stroke="#E2E8F0" strokeDasharray="3 3" />
                          <text x={left - 6} y={mapY(t.val) + 3} textAnchor="end" fontSize="9" fill="#64748B" fontFamily="IBM Plex Mono">
                            {t.label}
                          </text>
                          <text x={mapX(t.val)} y={bottom + 13} textAnchor="middle" fontSize="9" fill="#64748B" fontFamily="IBM Plex Mono">
                            {t.label}
                          </text>
                        </g>
                      ))}
                      {/* Axes border */}
                      <line x1={left} y1={top} x2={left} y2={bottom} stroke="#CBD5E1" />
                      <line x1={left} y1={bottom} x2={right} y2={bottom} stroke="#CBD5E1" />
                      {/* Identity line y = x */}
                      <line
                        x1={mapX(minL)}
                        y1={mapY(minL)}
                        x2={mapX(maxL)}
                        y2={mapY(maxL)}
                        stroke="#0284C7"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                      {/* Axis captions */}
                      <text x={(left + right) / 2} y={199} textAnchor="middle" fontSize="9.5" fill="#475569">
                        AI 预测 IC50 (nM, log)
                      </text>
                      <text
                        x={12}
                        y={(top + bottom) / 2}
                        textAnchor="middle"
                        fontSize="9.5"
                        fill="#475569"
                        transform={`rotate(-90 12 ${(top + bottom) / 2})`}
                      >
                        湿测 IC50 (nM)
                      </text>
                      {/* Scatter points */}
                      {alReadiness.scatterPoints.map((pt) => {
                        const cx = mapX(pt.logPred);
                        const cy = mapY(pt.logWet);
                        const active = focusedMolecule?.id === pt.moleculeId;
                        const fill = pt.isOutlier ? '#DC2626' : '#059669';
                        return (
                          <g
                            key={pt.moleculeId}
                            role="button"
                            tabIndex={0}
                            aria-label={`${pt.moleculeId} 预测 ${pt.predIc50Nm} nM 实测 ${pt.wetIc50Nm} nM`}
                            onClick={() => setFocusedId(pt.moleculeId)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setFocusedId(pt.moleculeId);
                              }
                            }}
                            className="cursor-pointer focus:outline-none"
                          >
                            <circle
                              cx={cx}
                              cy={cy}
                              r={active ? 5.5 : 4}
                              fill={fill}
                              stroke={active ? '#0F172A' : '#FFFFFF'}
                              strokeWidth={active ? 2 : 1.2}
                            />
                            <text
                              x={cx + 6}
                              y={cy - 4}
                              fontSize="8.5"
                              fontWeight={active ? '700' : '500'}
                              fill={pt.isOutlier ? '#B91C1C' : '#334155'}
                              fontFamily="IBM Plex Mono"
                            >
                              {pt.moleculeId}
                            </text>
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </svg>
            )}
          </section>

          {/* Dual-metric RMSE / MAE Convergence SVG */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">预测误差收敛趋势 (Active Learning)</h3>
              <p className="text-xs text-slate-500">
                随 DMTA 湿实验样本回流，pIC50 RMSE 与 ADMET MAE 持续收敛
              </p>
            </div>

            <svg
              viewBox="0 0 320 175"
              className="w-full h-auto"
              role="img"
              aria-label="模型预测误差收敛曲线"
            >
              {/* Grid */}
              {[30, 65, 100, 135].map((y, idx) => (
                <g key={y}>
                  <line x1="36" y1={y} x2="302" y2={y} stroke="#F1F5F9" strokeWidth="1" />
                  <text
                    x="30"
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9"
                    fill="#94A3B8"
                    fontFamily="IBM Plex Mono"
                  >
                    {(1.2 - idx * 0.35).toFixed(2)}
                  </text>
                </g>
              ))}

              {/* Potency RMSE polyline */}
              <polyline
                fill="none"
                stroke="#0284C7"
                strokeWidth="2.2"
                points={projectRounds
                  .map((r, i) => {
                    const step = projectRounds.length > 1 ? 228 / (projectRounds.length - 1) : 0;
                    const x = projectRounds.length > 1 ? 55 + i * step : 169;
                    const y = 140 - (r.potencyRmse / 1.3) * 115;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ')}
              />

              {/* ADMET MAE dashed polyline */}
              <polyline
                fill="none"
                stroke="#059669"
                strokeWidth="2"
                strokeDasharray="4 3"
                points={projectRounds
                  .map((r, i) => {
                    const step = projectRounds.length > 1 ? 228 / (projectRounds.length - 1) : 0;
                    const x = projectRounds.length > 1 ? 55 + i * step : 169;
                    const y = 140 - (r.admetMae / 1.3) * 115;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ')}
              />

              {/* Points & round labels */}
              {projectRounds.map((r, i) => {
                const step = projectRounds.length > 1 ? 228 / (projectRounds.length - 1) : 0;
                const x = projectRounds.length > 1 ? 55 + i * step : 169;
                const yRmse = 140 - (r.potencyRmse / 1.3) * 115;
                const yMae = 140 - (r.admetMae / 1.3) * 115;
                return (
                  <g key={`${r.projectId}-${r.round}`}>
                    <circle cx={x} cy={yRmse} r="3.5" fill="#FFFFFF" stroke="#0284C7" strokeWidth="2" />
                    <text
                      x={x}
                      y={yRmse - 7}
                      textAnchor="middle"
                      fontSize="9"
                      fill="#0369A1"
                      fontFamily="IBM Plex Mono"
                    >
                      {r.potencyRmse.toFixed(2)}
                    </text>
                    <circle cx={x} cy={yMae} r="3" fill="#FFFFFF" stroke="#059669" strokeWidth="1.8" />
                    <text
                      x={x}
                      y={162}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#475569"
                      fontFamily="IBM Plex Mono"
                    >
                      R{r.round} ({r.modelVersion})
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="flex items-center justify-center gap-5 text-[11px] text-slate-600 pt-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-sky-600 inline-block" />
                活性预测 RMSE (log)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-emerald-600 inline-block" />
                ADMET MAE
              </span>
            </div>
          </section>

          {/* Model Version Iteration Log */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-200">
              模型迭代与回流触发记录 ({project.code})
            </h3>
            <div className="divide-y divide-slate-100">
              {[...projectRounds].reverse().map((r) => (
                <div key={`${r.projectId}-${r.round}`} className="py-2.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="font-semibold text-slate-900">
                      {r.modelVersion} · R{r.round}
                    </span>
                    <span className="text-emerald-700">
                      +{r.newSamplesIngested} 样本 · 命中 {r.hitRatePct}%
                    </span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">{r.triggerReason}</p>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>

      {/* Phase 1: Data-Centric Scientific Dataset Registry & Data Bias Profiler */}
      {identity && (
        <DatasetBiasCenter
          project={project}
          identity={identity}
          isQaReadOnly={isQaReadOnly}
          isFrozen={isFrozen}
          onJumpToActiveExploration={onJumpToActiveExploration}
          onDatasetFrozen={() => onAuditChanged?.()}
          onNotify={onNotify}
        />
      )}
      </>
      )}
    </div>
  );
};
