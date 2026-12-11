import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  FlaskConical,
  Grid2x2,
  LayoutGrid,
  List,
  Lock,
  RotateCcw,
  Scale,
  Search,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import type {
  CandidateStatus,
  Modality,
  MoleculeCandidate,
  PipelineStageId,
  RiskLevel,
  TppProfile,
} from '../types/discovery';
import {
  buildHybridDispatchSelection,
  type CandidateSortKey,
  computeInformationGain,
  evaluateParetoFront,
  evaluateTppCompliance,
  filterMolecules,
  MODALITY_LABELS,
  sortMolecules,
  STAGE_LABELS,
  STATUS_LABELS,
} from '../utils/discoveryLogic';
import { Molecule2DSvg } from './Molecule2DSvg';
import { RadarCompareChart } from './RadarCompareChart';
import { SarRGroupMatrix } from './SarRGroupMatrix';
import type { DispatchDraftPayload } from './DispatchDrawer';

interface CandidateWorkbenchProps {
  projectId: string;
  molecules: MoleculeCandidate[];
  tppProfile: TppProfile;
  stageFilter: PipelineStageId | 'all';
  modalityFilter: Modality | 'all';
  onChangeStageFilter: (stage: PipelineStageId | 'all') => void;
  onChangeModalityFilter: (modality: Modality | 'all') => void;
  onInspectMolecule: (moleculeId: string) => void;
  onOpenDispatch: (moleculeIds: string[], draft?: DispatchDraftPayload) => void;
  onBatchUpdateStatus: (
    moleculeIds: string[],
    status: CandidateStatus,
    reason?: string,
  ) => void;
  initialSortKey?: CandidateSortKey;
  onSaveTppProfile: (next: TppProfile) => Promise<boolean> | void;
  onResetTppProfile: () => Promise<boolean> | void;
}

type WorkbenchMode = 'list' | 'cards' | 'matrix' | 'sar';

const RISK_DISPLAY: Record<RiskLevel, { glyph: string; label: string; cls: string }> = {
  pass: { glyph: '●', label: '达标', cls: 'text-emerald-700' },
  warn: { glyph: '△', label: '关注', cls: 'text-amber-700' },
  fail: { glyph: '×', label: '风险', cls: 'text-rose-700' },
};

export const CandidateWorkbench: React.FC<CandidateWorkbenchProps> = ({
  projectId,
  molecules,
  tppProfile,
  stageFilter,
  modalityFilter,
  onChangeStageFilter,
  onChangeModalityFilter,
  onInspectMolecule,
  onOpenDispatch,
  onBatchUpdateStatus,
  initialSortKey,
  onSaveTppProfile,
  onResetTppProfile,
}) => {
  const [viewMode, setViewMode] = useState<WorkbenchMode>('list');
  const [sortKey, setSortKey] = useState<CandidateSortKey>(initialSortKey ?? 'score_desc');
  const [hypothesisFilter, setHypothesisFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<CandidateStatus | 'all'>('all');
  const [minScore, setMinScore] = useState<number>(0);
  const [maxUncertainty, setMaxUncertainty] = useState<number>(15);
  const [minFeasibility, setMinFeasibility] = useState<number>(0);
  const [onlyAnomalies, setOnlyAnomalies] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[]>(['MF-108', 'MF-104', 'MF-112']);
  const [showUncertaintyOnRadar, setShowUncertaintyOnRadar] = useState<boolean>(true);
  const [rejectReasonInput, setRejectReasonInput] = useState<string>('');
  const [showBatchRejectBox, setShowBatchRejectBox] = useState<boolean>(false);
  const [showTppPanel, setShowTppPanel] = useState<boolean>(false);
  const [tppDraft, setTppDraft] = useState<TppProfile>(tppProfile);

  useEffect(() => {
    setTppDraft(tppProfile);
  }, [tppProfile]);

  useEffect(() => {
    if (initialSortKey) {
      setSortKey(initialSortKey);
    }
  }, [initialSortKey]);

  const projectMolecules = useMemo(
    () => molecules.filter((m) => m.projectId === projectId),
    [molecules, projectId],
  );

  // Keep default selection aligned when switching pipelines
  useEffect(() => {
    setSelectedIds((prev) => {
      const stillValid = prev.filter((id) => projectMolecules.some((m) => m.id === id));
      if (stillValid.length > 0) return stillValid;
      return projectMolecules.slice(0, 3).map((m) => m.id);
    });
    setHypothesisFilter('all');
    setShowBatchRejectBox(false);
  }, [projectId]);

  const hypotheses = useMemo(
    () => Array.from(new Set(projectMolecules.map((m) => m.hypothesisBranch))),
    [projectMolecules],
  );

  const filteredMolecules = useMemo(() => {
    const filtered = filterMolecules(molecules, {
      projectId,
      stage: stageFilter,
      modality: modalityFilter,
      hypothesis: hypothesisFilter,
      status: statusFilter,
      minScore,
      maxUncertainty,
      minFeasibility,
      onlyAnomalies,
      searchQuery,
    });
    return sortMolecules(filtered, sortKey);
  }, [
    molecules,
    projectId,
    stageFilter,
    modalityFilter,
    hypothesisFilter,
    statusFilter,
    minScore,
    maxUncertainty,
    minFeasibility,
    onlyAnomalies,
    searchQuery,
    sortKey,
  ]);

  const paretoIds = useMemo(
    () => evaluateParetoFront(filteredMolecules),
    [filteredMolecules],
  );

  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => projectMolecules.some((m) => m.id === id)),
    [selectedIds, projectMolecules],
  );

  const comparedMolecules = useMemo(() => {
    const picked = projectMolecules.filter((m) => validSelectedIds.includes(m.id));
    if (picked.length > 0) return picked.slice(0, 4);
    return filteredMolecules.slice(0, 3);
  }, [projectMolecules, validSelectedIds, filteredMolecules]);

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const allVisibleSelected =
    filteredMolecules.length > 0 &&
    filteredMolecules.every((m) => validSelectedIds.includes(m.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(filteredMolecules.map((m) => m.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set([...validSelectedIds, ...filteredMolecules.map((m) => m.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const handleSelectParetoFront = () => {
    if (paretoIds.length > 0) {
      setSelectedIds(paretoIds);
    }
  };

  const resetAllFilters = () => {
    onChangeStageFilter('all');
    onChangeModalityFilter('all');
    setHypothesisFilter('all');
    setStatusFilter('all');
    setMinScore(0);
    setMaxUncertainty(15);
    setMinFeasibility(0);
    setOnlyAnomalies(false);
    setSearchQuery('');
  };

  const handleConfirmBatchReject = () => {
    const reason = rejectReasonInput.trim() || '多维筛选评估未达标';
    onBatchUpdateStatus(validSelectedIds, 'rejected', reason);
    setRejectReasonInput('');
    setShowBatchRejectBox(false);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 3 cols: Filter Rail */}
      <aside
        aria-label="候选分子筛选条件"
        className="lg:col-span-3 bg-white border border-slate-200 rounded-lg p-5 space-y-5"
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">多维条件过滤</h2>
          <button
            type="button"
            onClick={resetAllFilters}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            重置
          </button>
        </div>

        {/* Search */}
        <div className="space-y-1.5">
          <label htmlFor="candidate-search" className="block text-xs font-medium text-slate-700">
            检索分子 ID / 骨架 / 序列
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="candidate-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="如 MF-108、吡啶、大环..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
            />
          </div>
        </div>

        {/* Stage */}
        <div className="space-y-1.5">
          <label htmlFor="filter-stage" className="block text-xs font-medium text-slate-700">
            管线阶段
          </label>
          <select
            id="filter-stage"
            value={stageFilter}
            onChange={(e) => onChangeStageFilter(e.target.value as PipelineStageId | 'all')}
            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
          >
            <option value="all">全部 6 个阶段</option>
            {Object.entries(STAGE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {/* Hypothesis Branch */}
        <div className="space-y-1.5">
          <label htmlFor="filter-hypothesis" className="block text-xs font-medium text-slate-700">
            靶点 / 假设分支
          </label>
          <select
            id="filter-hypothesis"
            value={hypothesisFilter}
            onChange={(e) => setHypothesisFilter(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
          >
            <option value="all">全部假设分支</option>
            {hypotheses.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
        </div>

        {/* Status */}
        <div className="space-y-1.5">
          <label htmlFor="filter-status" className="block text-xs font-medium text-slate-700">
            评审与实验状态
          </label>
          <select
            id="filter-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as CandidateStatus | 'all')}
            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
          >
            <option value="all">全部状态</option>
            {Object.entries(STATUS_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {/* Quantitative Threshold Sliders */}
        <div className="space-y-4 pt-2 border-t border-slate-200">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-score" className="font-medium text-slate-700">
                最低综合评分
              </label>
              <span className="font-mono tabular-nums text-slate-600">≥ {minScore}</span>
            </div>
            <input
              id="slider-score"
              type="range"
              min={0}
              max={95}
              step={5}
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="w-full accent-sky-700"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-uq" className="font-medium text-slate-700">
                预测不确定性上限 (±)
              </label>
              <span className="font-mono tabular-nums text-slate-600">≤ ±{maxUncertainty}</span>
            </div>
            <input
              id="slider-uq"
              type="range"
              min={2}
              max={15}
              step={1}
              value={maxUncertainty}
              onChange={(e) => setMaxUncertainty(Number(e.target.value))}
              className="w-full accent-sky-700"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-feasibility" className="font-medium text-slate-700">
                合成可行性下限
              </label>
              <span className="font-mono tabular-nums text-slate-600">≥ {minFeasibility}%</span>
            </div>
            <input
              id="slider-feasibility"
              type="range"
              min={0}
              max={90}
              step={10}
              value={minFeasibility}
              onChange={(e) => setMinFeasibility(Number(e.target.value))}
              className="w-full accent-sky-700"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={onlyAnomalies}
              onChange={(e) => setOnlyAnomalies(e.target.checked)}
              className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
            />
            <span>仅显示存在异常/高偏差/冲突分子</span>
          </label>
        </div>
      </aside>

      {/* Right 9 cols: Toolbar + Main Workspace */}
      <section className="lg:col-span-9 space-y-4">
        {/* Top Toolbar */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Segmented view switch */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'list'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                列表视图
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'cards'}
                onClick={() => setViewMode('cards')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'cards'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                结构卡片
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'matrix'}
                onClick={() => setViewMode('matrix')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'matrix'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Scale className="w-3.5 h-3.5" />
                多维对比矩阵 ({comparedMolecules.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'sar'}
                onClick={() => setViewMode('sar')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'sar'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid2x2 className="w-3.5 h-3.5" />
                SAR R-Group 矩阵
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowTppPanel((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  showTppPanel
                    ? 'bg-sky-50 text-sky-900 border-sky-400'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-sky-700" />
                管线 TPP / MPO 规则
              </button>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                命中 {filteredMolecules.length} / {projectMolecules.length} 个候选物
              </span>
              <select
                aria-label="候选分子排序规则"
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as CandidateSortKey)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
              >
                <option value="score_desc">按综合评分降序</option>
                <option value="info_gain_desc">按信息增益排序（消除模型盲区）</option>
                <option value="ic50_asc">按活性 IC50 升序</option>
                <option value="uncertainty_asc">按不确定性从低到高</option>
                <option value="feasibility_desc">按合成可行性降序</option>
                <option value="updated_desc">按最近更新时间</option>
              </select>
            </div>
          </div>

          {/* Collapsible Pipeline TPP Threshold & MPO Weight Configuration Panel */}
          {showTppPanel && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
                <div>
                  <div className="font-semibold text-slate-900">
                    管线级 TPP（目标产品概况）阈值与 MPO 多参数优化权重
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                    最近更新：{tppProfile.updatedBy} ({tppProfile.updatedAt}) · 实时联动列表、R-Group 矩阵与 PCC 评审报告
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onResetTppProfile()}
                    className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-medium"
                  >
                    恢复管线默认
                  </button>
                  <button
                    type="button"
                    onClick={() => onSaveTppProfile(tppDraft)}
                    className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white font-medium"
                  >
                    保存 TPP 并入库审计
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <label className="space-y-1">
                  <span className="block text-[11px] text-slate-600">IC50 目标上限 (nM)</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0.1"
                    value={tppDraft.thresholds.maxIc50Nm}
                    onChange={(e) =>
                      setTppDraft((prev) => ({
                        ...prev,
                        thresholds: {
                          ...prev.thresholds,
                          maxIc50Nm: Math.max(0.1, Number(e.target.value) || 0.5),
                        },
                      }))
                    }
                    className="w-full px-2 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] text-slate-600">安全性下限 (0-100)</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={tppDraft.thresholds.minSafetyScore}
                    onChange={(e) =>
                      setTppDraft((prev) => ({
                        ...prev,
                        thresholds: {
                          ...prev.thresholds,
                          minSafetyScore: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                        },
                      }))
                    }
                    className="w-full px-2 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] text-slate-600">溶解度下限 (0-100)</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={tppDraft.thresholds.minSolubilityScore}
                    onChange={(e) =>
                      setTppDraft((prev) => ({
                        ...prev,
                        thresholds: {
                          ...prev.thresholds,
                          minSolubilityScore: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                        },
                      }))
                    }
                    className="w-full px-2 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] text-slate-600">合成可行性下限 (%)</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={tppDraft.thresholds.minFeasibilityPct}
                    onChange={(e) =>
                      setTppDraft((prev) => ({
                        ...prev,
                        thresholds: {
                          ...prev.thresholds,
                          minFeasibilityPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                        },
                      }))
                    }
                    className="w-full px-2 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] text-slate-600">不确定性上限 (±)</span>
                  <input
                    type="number"
                    min="1"
                    max="15"
                    value={tppDraft.thresholds.maxUncertainty}
                    onChange={(e) =>
                      setTppDraft((prev) => ({
                        ...prev,
                        thresholds: {
                          ...prev.thresholds,
                          maxUncertainty: Math.max(1, Math.min(15, Number(e.target.value) || 1)),
                        },
                      }))
                    }
                    className="w-full px-2 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2 border-t border-slate-200/80">
                {(
                  [
                    ['potency', '活性权重'],
                    ['selectivity', '选择性权重'],
                    ['adme', 'ADME 权重'],
                    ['safety', '安全性权重'],
                    ['synthesizability', '可合成性权重'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600">{label}</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {tppDraft.weights[key]}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={5}
                      value={tppDraft.weights[key]}
                      onChange={(e) =>
                        setTppDraft((prev) => ({
                          ...prev,
                          weights: { ...prev.weights, [key]: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-sky-700"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Batch Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <span>
                已勾选{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {validSelectedIds.length}
                </strong>{' '}
                个分子
              </span>
              {validSelectedIds.length > 0 && (
                <span className="text-slate-400 font-mono">
                  ({validSelectedIds.slice(0, 4).join(', ')}
                  {validSelectedIds.length > 4 ? '…' : ''})
                </span>
              )}
              <span className="text-slate-300">|</span>
              <button
                type="button"
                disabled={paretoIds.length === 0}
                onClick={handleSelectParetoFront}
                className="text-sky-700 hover:text-sky-900 font-medium disabled:opacity-40 whitespace-nowrap"
              >
                勾选帕累托前沿 ({paretoIds.length})
              </button>
              {validSelectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-slate-500 hover:text-slate-900 whitespace-nowrap"
                >
                  清空勾选
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={validSelectedIds.length === 0}
                onClick={() => setViewMode('matrix')}
                className="inline-flex items-center gap-1 px-3 py-1.5 font-medium rounded border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                <Scale className="w-3.5 h-3.5" />
                并排对比
              </button>
              <button
                type="button"
                disabled={validSelectedIds.length === 0}
                onClick={() => onOpenDispatch(validSelectedIds)}
                className="inline-flex items-center gap-1 px-3 py-1.5 font-medium rounded border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 disabled:opacity-40 whitespace-nowrap"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                批量派发实验
              </button>
              <button
                type="button"
                onClick={() => {
                  const hybrid = buildHybridDispatchSelection(projectMolecules, 4);
                  if (hybrid.moleculeIds.length === 0) return;
                  setSelectedIds(hybrid.moleculeIds);
                  onOpenDispatch(hybrid.moleculeIds, {
                    moleculeIds: hybrid.moleculeIds,
                    taskType: '体外生化/细胞测定',
                    croPartner: '药明康德 · 体外药理部',
                    sampleAmountMg: 5,
                    concentrationGradient: '10 浓度 3 倍稀释 (0.1 nM ~ 3 μM)',
                    controlGroup: '母核阳性对照 + DMSO 空白对照',
                    priority: '高',
                    rationale: hybrid.summaryNote,
                    sourceLabel: '80/20 寻优+探索自动配比',
                  });
                }}
                title="自动组合 80% 高分寻优 + 20% 高信息增益探索分子，兼顾 PCC 推进与模型盲区收敛"
                className="inline-flex items-center gap-1 px-3 py-1.5 font-medium rounded border border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100 whitespace-nowrap"
              >
                80/20 寻优+探索派单
              </button>
              <button
                type="button"
                disabled={validSelectedIds.length === 0}
                onClick={() =>
                  onBatchUpdateStatus(validSelectedIds, 'locked', '候选池批量锁定母核')
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 font-medium rounded border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                锁定母核
              </button>
              <button
                type="button"
                disabled={validSelectedIds.length === 0}
                onClick={() => setShowBatchRejectBox((v) => !v)}
                className="inline-flex items-center gap-1 px-3 py-1.5 font-medium rounded border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-40 whitespace-nowrap"
              >
                <XCircle className="w-3.5 h-3.5" />
                淘汰
              </button>
            </div>
          </div>

          {showBatchRejectBox && validSelectedIds.length > 0 && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-100">
              <input
                type="text"
                value={rejectReasonInput}
                onChange={(e) => setRejectReasonInput(e.target.value)}
                placeholder="填写批量淘汰原因（如 hERG 毒性 / 难合成 / 专利冲突），将沉淀至审计日志与模型训练集..."
                className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
              />
              <button
                type="button"
                onClick={handleConfirmBatchReject}
                className="px-3 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md whitespace-nowrap"
              >
                确认淘汰 ({validSelectedIds.length})
              </button>
            </div>
          )}
        </div>

        {/* Empty state */}
        {filteredMolecules.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-amber-600 mx-auto" />
            <h3 className="text-base font-semibold text-slate-900">
              无符合当前阈值组合的候选分子
            </h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              当前过滤条件（最低评分 ≥ {minScore}、不确定性 ≤ ±{maxUncertainty}、合成可行性 ≥{' '}
              {minFeasibility}%）排除了全部候选物，请放宽阈值或重置过滤条件。
            </p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
            >
              重置全部筛选条件
            </button>
          </div>
        ) : viewMode === 'list' ? (
          /* LIST VIEW */
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-3 pl-4 pr-2 w-10">
                      <input
                        type="checkbox"
                        aria-label="全选当前列表候选分子"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                      />
                    </th>
                    <th className="py-3 px-3">分子编号与结构摘要</th>
                    <th className="py-3 px-3 text-right">综合评分 (95% CI)</th>
                    <th className="py-3 px-3 text-right">IC50 (预测 / 实测)</th>
                    <th className="py-3 px-3">性质红绿灯 (活/代/毒/合/专)</th>
                    <th className="py-3 px-3">阶段与湿实验状态</th>
                    <th className="py-3 pl-3 pr-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredMolecules.map((mol) => {
                    const isChecked = validSelectedIds.includes(mol.id);
                    const isPareto = paretoIds.includes(mol.id);
                    const tppEval = evaluateTppCompliance(mol, tppDraft);
                    const infoGain = computeInformationGain(mol, projectMolecules);
                    return (
                      <tr
                        key={mol.id}
                        className={`transition-colors ${
                          isChecked ? 'bg-sky-50/40' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-3 pl-4 pr-2 align-top">
                          <input
                            type="checkbox"
                            aria-label={`选择对比 ${mol.id}`}
                            checked={isChecked}
                            onChange={() => toggleSelection(mol.id)}
                            className="mt-1 rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                          />
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onInspectMolecule(mol.id)}
                              className="font-mono font-semibold text-slate-900 hover:text-sky-700"
                            >
                              {mol.id}
                            </button>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600">{MODALITY_LABELS[mol.modality]}</span>
                            {isPareto && (
                              <>
                                <span className="text-slate-400">·</span>
                                <span className="text-sky-700 font-medium">帕累托前沿</span>
                              </>
                            )}
                            {infoGain.isRecommendedExploration && (
                              <>
                                <span className="text-slate-400">·</span>
                                <span className="text-amber-700 font-medium">
                                  高信息增益 ({infoGain.score})
                                </span>
                              </>
                            )}
                          </div>
                          <div className="text-slate-700 font-medium mt-0.5">{mol.name}</div>
                          <div className="text-slate-500 mt-0.5">{mol.scaffoldSummary}</div>
                          {mol.biologicsProfile && (
                            <div className="text-[11px] font-mono tabular-nums text-sky-900 bg-sky-50/70 border border-sky-200/80 rounded px-2 py-0.5 mt-1 inline-block">
                              {mol.biologicsProfile.dar !== undefined
                                ? `DAR ${mol.biologicsProfile.dar} · ${mol.biologicsProfile.payloadClass ?? 'Payload'} · 内化 ${mol.biologicsProfile.internalizationPct ?? '--'}% · 聚体 ${mol.biologicsProfile.secAggregationPct}%`
                                : `聚体 ${mol.biologicsProfile.secAggregationPct}% · 血浆稳定 ${mol.biologicsProfile.plasmaStabilityDays ?? '--'}d · 免疫原性 ${mol.biologicsProfile.immunogenicityRisk === 'pass' ? '低' : mol.biologicsProfile.immunogenicityRisk === 'warn' ? '中' : '高'}`}
                            </div>
                          )}
                          {mol.nucleicAcidLnpProfile && (
                            <div className="text-[11px] font-mono tabular-nums text-sky-900 bg-sky-50/70 border border-sky-200/80 rounded px-2 py-0.5 mt-1 inline-block">
                              {`${mol.nucleicAcidLnpProfile.constructType} · 粒径 ${mol.nucleicAcidLnpProfile.particleSizeNm}nm · PDI ${mol.nucleicAcidLnpProfile.pdi.toFixed(2)} · 包封 ${mol.nucleicAcidLnpProfile.encapsulationPct}%`}
                            </div>
                          )}
                          {(sortKey === 'info_gain_desc' || infoGain.isRecommendedExploration) && (
                            <div className="text-[11px] text-amber-800 mt-1">
                              探索价值：{infoGain.rationale}
                            </div>
                          )}
                          {mol.anomalyFlags.length > 0 && (
                            <div className="text-rose-700 font-medium mt-1">
                              ▲ {mol.anomalyFlags.join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right align-top font-mono tabular-nums">
                          <div className="text-sm font-semibold text-slate-900">
                            {mol.compositeScore.toFixed(1)}
                          </div>
                          <div className="text-slate-500 mt-0.5">
                            ± {mol.scoreUncertainty} · MPO {tppEval.mpoScore}
                          </div>
                          <div
                            className={`text-[11px] font-medium mt-0.5 ${
                              tppEval.allPassed ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            TPP {tppEval.passedCount}/{tppEval.totalCount}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right align-top font-mono tabular-nums">
                          <div className="text-slate-600">预 {mol.ic50PredNm} nM</div>
                          <div
                            className={`mt-0.5 font-semibold ${
                              mol.ic50WetNm === null
                                ? 'text-slate-400 font-normal'
                                : mol.anomalyFlags.some((f) => f.includes('偏差'))
                                  ? 'text-rose-700'
                                  : 'text-emerald-700'
                            }`}
                          >
                            {mol.ic50WetNm !== null ? `实 ${mol.ic50WetNm} nM` : '待实测'}
                          </div>
                          <div className="text-slate-400 mt-0.5">SA {mol.saScore}</div>
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="grid grid-cols-5 gap-1.5 font-mono text-[11px]">
                            {(
                              [
                                ['活', mol.admetLights.potency],
                                ['代', mol.admetLights.adme],
                                ['毒', mol.admetLights.toxicity],
                                ['合', mol.admetLights.synthesis],
                                ['专', mol.admetLights.patent],
                              ] as const
                            ).map(([short, lvl]) => (
                              <div key={short} className="text-center">
                                <div className="text-slate-400">{short}</div>
                                <div className={`font-semibold ${RISK_DISPLAY[lvl].cls}`}>
                                  {RISK_DISPLAY[lvl].glyph}
                                </div>
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="text-slate-900 font-medium">
                            {STAGE_LABELS[mol.stage]}
                            <span className="text-slate-400 mx-1.5">/</span>
                            <span
                              className={
                                mol.status === 'locked'
                                  ? 'text-emerald-700'
                                  : mol.status === 'rejected'
                                    ? 'text-rose-700'
                                    : 'text-slate-700'
                              }
                            >
                              {STATUS_LABELS[mol.status]}
                            </span>
                          </div>
                          <div className="text-slate-500 mt-0.5">{mol.wetLabStatusLabel}</div>
                          <div className="text-slate-400 font-mono text-[11px] mt-0.5">
                            {mol.modelVersion} · R{mol.dmtaRound}
                          </div>
                        </td>
                        <td className="py-3 pl-3 pr-4 text-right align-top whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onInspectMolecule(mol.id)}
                            className="px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded transition-colors"
                          >
                            打开证据舱
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : viewMode === 'cards' ? (
          /* CARD VIEW */
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredMolecules.map((mol) => {
              const isChecked = validSelectedIds.includes(mol.id);
              return (
                <article
                  key={mol.id}
                  className={`bg-white border rounded-lg p-4 flex flex-col justify-between transition-colors ${
                    isChecked ? 'border-sky-600' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono font-semibold text-slate-900">{mol.id}</span>
                          <span>·</span>
                          <span>{MODALITY_LABELS[mol.modality]}</span>
                          <span>·</span>
                          <span>{STATUS_LABELS[mol.status]}</span>
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900 mt-1">{mol.name}</h3>
                      </div>
                      <input
                        type="checkbox"
                        aria-label={`勾选对比 ${mol.id}`}
                        checked={isChecked}
                        onChange={() => toggleSelection(mol.id)}
                        className="mt-1 rounded border-slate-300 text-sky-700"
                      />
                    </div>

                    <div className="my-3 border border-slate-100 rounded-md overflow-hidden bg-white">
                      <Molecule2DSvg variant={mol.structureVariant} compact />
                    </div>

                    <div className="grid grid-cols-3 gap-2 py-2 border-y border-slate-100 text-xs font-mono tabular-nums">
                      <div>
                        <div className="text-[11px] font-sans text-slate-500">综合分</div>
                        <div className="font-semibold text-slate-900">
                          {mol.compositeScore} ±{mol.scoreUncertainty}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-sans text-slate-500">IC50</div>
                        <div className="font-semibold text-slate-900">
                          {mol.ic50WetNm ?? mol.ic50PredNm} nM
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-sans text-slate-500">可合成性</div>
                        <div className="font-semibold text-slate-900">{mol.feasibilityPct}%</div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-500 mt-2.5 leading-relaxed">
                      {mol.wetLabStatusLabel}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs">
                    <span className="text-slate-500">{STAGE_LABELS[mol.stage]}</span>
                    <button
                      type="button"
                      onClick={() => onInspectMolecule(mol.id)}
                      className="font-medium text-sky-700 hover:text-sky-900 whitespace-nowrap"
                    >
                      进入证据舱 →
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : viewMode === 'sar' ? (
          /* SAR R-GROUP 2D MATRIX + MATCHED MOLECULAR PAIRS */
          <SarRGroupMatrix
            molecules={filteredMolecules}
            tppProfile={tppDraft}
            onInspectMolecule={onInspectMolecule}
            onComparePair={(ids) => {
              setSelectedIds(ids);
              setViewMode('matrix');
            }}
            onDispatchMissingCell={(draft) => onOpenDispatch(draft.moleculeIds, draft)}
          />
        ) : (
          /* MULTI-DIMENSIONAL COMPARISON MATRIX + RADAR */
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  多维属性并排对比矩阵与帕累托权衡分析
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  同时展示均值预测、不确定性区间 (±UQ) 与湿实验真值，避免依赖单点打分误判
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showUncertaintyOnRadar}
                    onChange={(e) => setShowUncertaintyOnRadar(e.target.checked)}
                    className="rounded border-slate-300 text-sky-700"
                  />
                  在雷达图显示预测不确定性外包络
                </label>
                <button
                  type="button"
                  disabled={comparedMolecules.length === 0}
                  onClick={() => onOpenDispatch(comparedMolecules.map((m) => m.id))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-md whitespace-nowrap"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  派发当前对比分子 ({comparedMolecules.length})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Radar chart */}
              <div className="xl:col-span-5 border border-slate-200 rounded-lg p-4 bg-slate-50/40">
                <div className="text-xs font-semibold text-slate-800 mb-2">
                  七维成药性轮廓叠加（最多 4 个候选物）
                </div>
                <RadarCompareChart
                  molecules={comparedMolecules}
                  showUncertaintyBand={showUncertaintyOnRadar}
                />
              </div>

              {/* Side-by-side comparison matrix table */}
              <div className="xl:col-span-7 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2.5 pr-3 font-medium">评估维度</th>
                      {comparedMolecules.map((mol) => (
                        <th key={mol.id} className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                          <button
                            type="button"
                            onClick={() => onInspectMolecule(mol.id)}
                            className="hover:text-sky-700 underline-offset-2 hover:underline"
                          >
                            {mol.id}
                          </button>
                          <div className="font-sans font-normal text-[11px] text-slate-500">
                            {STATUS_LABELS[mol.status]}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">模态与模型版本</td>
                      {comparedMolecules.map((m) => (
                        <td key={m.id} className="py-2.5 px-3 font-sans text-slate-800">
                          {MODALITY_LABELS[m.modality]} · {m.modelVersion}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">综合评分 (±UQ)</td>
                      {comparedMolecules.map((m) => (
                        <td key={m.id} className="py-2.5 px-3 font-semibold text-slate-900">
                          {m.compositeScore.toFixed(1)}{' '}
                          <span className="text-slate-400 font-normal">±{m.scoreUncertainty}</span>
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">活性 IC50 (预 / 实)</td>
                      {comparedMolecules.map((m) => (
                        <td key={m.id} className="py-2.5 px-3">
                          <div>{m.ic50PredNm} nM</div>
                          <div
                            className={
                              m.ic50WetNm !== null ? 'text-emerald-700 font-semibold' : 'text-slate-400'
                            }
                          >
                            {m.ic50WetNm !== null ? `${m.ic50WetNm} nM` : '待回流'}
                          </div>
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">选择性 / 溶解度</td>
                      {comparedMolecules.map((m) => (
                        <td key={m.id} className="py-2.5 px-3 text-slate-800">
                          {m.radar.selectivity} / {m.radar.solubility}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">代谢稳定 / 渗透性</td>
                      {comparedMolecules.map((m) => (
                        <td key={m.id} className="py-2.5 px-3 text-slate-800">
                          {m.radar.metabolicStability} / {m.radar.permeability}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">安全性(低毒)</td>
                      {comparedMolecules.map((m) => (
                        <td
                          key={m.id}
                          className={`py-2.5 px-3 font-semibold ${
                            m.radar.safety >= 80
                              ? 'text-emerald-700'
                              : m.radar.safety >= 60
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {m.radar.safety} / 100
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">合成难度 / 可行性</td>
                      {comparedMolecules.map((m) => (
                        <td key={m.id} className="py-2.5 px-3 text-slate-800">
                          SA {m.saScore} · {m.feasibilityPct}%
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">专利 FTO 风险</td>
                      {comparedMolecules.map((m) => {
                        const r = RISK_DISPLAY[m.admetLights.patent];
                        return (
                          <td key={m.id} className={`py-2.5 px-3 font-sans font-medium ${r.cls}`}>
                            {r.glyph} {r.label}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">帕累托权衡评估</td>
                      {comparedMolecules.map((m) => (
                        <td key={m.id} className="py-2.5 px-3 font-sans">
                          {paretoIds.includes(m.id) ? (
                            <span className="text-sky-700 font-medium">★ 前沿非支配解</span>
                          ) : (
                            <span className="text-slate-500">存在更优替代</span>
                          )}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-sans text-slate-600">管线 TPP / MPO 达标</td>
                      {comparedMolecules.map((m) => {
                        const evalRes = evaluateTppCompliance(m, tppDraft);
                        return (
                          <td key={m.id} className="py-2.5 px-3">
                            <div
                              className={`font-semibold ${
                                evalRes.allPassed ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {evalRes.passedCount}/{evalRes.totalCount} ({evalRes.passRatePct}%)
                            </div>
                            <div className="text-slate-500 text-[11px]">
                              MPO {evalRes.mpoScore}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
