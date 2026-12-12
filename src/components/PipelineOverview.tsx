import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  FlaskConical,
  GitBranch,
  Layers,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  AgentProposalRecord,
  OpenBotCroHandoff,
  OpenBotIdentity,
  PipelineSpaceState,
  WorkbenchStatePayload,
} from '../services/knowledgeClient';
import { ExecutiveRoiPanel } from './ExecutiveRoiPanel';
import { TargetScoutingPanel } from './TargetScoutingPanel';
import { IpCompetitivePanel } from './IpCompetitivePanel';
import { PlatformAssetLibraryPanel } from './PlatformAssetLibraryPanel';
import { CmcCogsRegulatoryPanel } from './CmcCogsRegulatoryPanel';
import type {
  ExperimentTask,
  Modality,
  MoleculeCandidate,
  PipelineStageId,
  ProjectInfo,
  StageConfig,
  StageHealth,
} from '../types/discovery';
import {
  computeStageMetrics,
  MODALITY_LABELS,
  STATUS_LABELS,
} from '../utils/discoveryLogic';
import {
  buildLivePipelineOverviewState,
  type PrimaryNextAction,
} from '../utils/pipelineOverviewLogic';

interface PipelineOverviewProps {
  project: ProjectInfo;
  stages: StageConfig[];
  molecules: MoleculeCandidate[];
  tasks: ExperimentTask[];
  croHandoffs?: OpenBotCroHandoff[];
  proposals?: AgentProposalRecord[];
  spaceState?: PipelineSpaceState | null;
  canApproveProposals?: boolean;
  actorName?: string;
  modalityFilter: Modality | 'all';
  onOpenStageInWorkbench: (stageId: PipelineStageId) => void;
  onInspectMolecule: (moleculeId: string) => void;
  onOpenDispatch: (moleculeIds: string[]) => void;
  onOpenTaskQueue: (taskId?: string) => void;
  onOpenAssayImport?: () => void;
  onOpenDmta: () => void;
  onOpenCommandCenter?: () => void;
  identity?: OpenBotIdentity;
  allProjects?: ProjectInfo[];
  onSwitchProject?: (projectId: string) => void;
  onPipelineInitiated?: (payload: {
    project: ProjectInfo;
    state?: WorkbenchStatePayload;
  }) => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
  onReviewProposal?: (
    proposal: AgentProposalRecord,
    decision: 'approve' | 'reject',
    reviewNote?: string,
  ) => Promise<void>;
}

const PROPOSAL_TYPE_LABELS: Record<string, string> = {
  project_initiation: '管线立项',
  sar_modification: 'SAR 构效优化',
  retrain_trigger: '模型重训',
  cro_dispatch_draft: 'CRO 外协/回传',
  fto_risk_review: 'FTO 专利核查',
  pcc_readiness_draft: 'PCC 申报证据包',
};

const HEALTH_META: Record<StageHealth, { label: string; glyph: string; toneClass: string }> = {
  nominal: { label: '运行正常', glyph: '●', toneClass: 'text-emerald-700' },
  queueing: { label: '计算排队', glyph: '◐', toneClass: 'text-sky-700' },
  pending_review: { label: '待评审', glyph: '△', toneClass: 'text-amber-700' },
  blocked: { label: '湿实验阻塞', glyph: '▲', toneClass: 'text-rose-700' },
};

export const PipelineOverview: React.FC<PipelineOverviewProps> = ({
  project,
  stages,
  molecules,
  tasks,
  croHandoffs = [],
  proposals = [],
  spaceState = null,
  canApproveProposals = true,
  actorName = '项目负责人',
  modalityFilter,
  onOpenStageInWorkbench,
  onInspectMolecule,
  onOpenDispatch,
  onOpenTaskQueue,
  onOpenAssayImport,
  onOpenDmta,
  onOpenCommandCenter,
  identity,
  allProjects = [],
  onSwitchProject,
  onPipelineInitiated,
  onNotify,
  onReviewProposal,
}) => {
  const [overviewTab, setOverviewTab] = useState<
    'pipeline' | 'target_scouting' | 'ip_competitive' | 'platform_assets' | 'cmc_regulatory'
  >('pipeline');
  const projectMolecules = useMemo(
    () =>
      molecules.filter(
        (m) =>
          m.projectId === project.id &&
          (modalityFilter === 'all' || m.modality === modalityFilter),
      ),
    [molecules, project.id, modalityFilter],
  );

  const liveState = useMemo(
    () =>
      buildLivePipelineOverviewState({
        project,
        stages,
        projectMolecules,
        proposals,
        croHandoffs,
        spaceState,
      }),
    [project, stages, projectMolecules, proposals, croHandoffs, spaceState],
  );

  const [selectedStageId, setSelectedStageId] = useState<PipelineStageId>(
    liveState.recommendedStageId,
  );
  const [sidebarReviewTab, setSidebarReviewTab] = useState<'pending' | 'deliverables'>(
    liveState.pendingProposals.length > 0 ? 'pending' : 'deliverables',
  );
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedStageId(liveState.recommendedStageId);
  }, [project.id, liveState.recommendedStageId]);

  useEffect(() => {
    setSidebarReviewTab(liveState.pendingProposals.length > 0 ? 'pending' : 'deliverables');
  }, [project.id, liveState.pendingProposals.length]);

  const stageSummaries = useMemo(
    () => computeStageMetrics(liveState.liveStages, molecules, project.id, modalityFilter),
    [liveState.liveStages, molecules, project.id, modalityFilter],
  );

  const selectedSummary =
    stageSummaries.find((s) => s.stage.id === selectedStageId) ?? stageSummaries[0];

  const handlePrimaryAction = (target: PrimaryNextAction['target']) => {
    if (target.kind === 'evidence') {
      onInspectMolecule(target.moleculeId);
    } else if (target.kind === 'task') {
      onOpenTaskQueue(target.taskId);
    } else if (target.kind === 'command') {
      onOpenCommandCenter?.();
    } else {
      setSelectedStageId(target.stageId);
    }
  };

  const handleQuickReview = async (
    proposal: AgentProposalRecord,
    decision: 'approve' | 'reject',
  ) => {
    if (!onReviewProposal) return;
    setBusyProposalId(proposal.proposalId);
    try {
      await onReviewProposal(
        proposal,
        decision,
        decision === 'approve'
          ? `由 ${actorName} 在「管线全景」审核批准放行`
          : `由 ${actorName} 在「管线全景」驳回，请补充关键证据后重提`,
      );
    } finally {
      setBusyProposalId(null);
    }
  };

  const stageMolecules = useMemo(
    () => projectMolecules.filter((m) => m.stage === selectedStageId),
    [projectMolecules, selectedStageId],
  );

  const anomalyMolecules = useMemo(
    () => projectMolecules.filter((m) => m.anomalyFlags.length > 0),
    [projectMolecules],
  );

  const projectTasks = useMemo(
    () => tasks.filter((t) => t.projectId === project.id),
    [tasks, project.id],
  );

  const lockedCount = projectMolecules.filter((m) => m.status === 'locked').length;
  const returnedCount = projectMolecules.filter((m) => m.ic50WetNm !== null).length;

  return (
    <div className="space-y-6">
      {/* Phase 2 Mode Switcher: Active Pipeline Operations vs AI Target Discovery */}
      {identity && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg"
            role="tablist"
            aria-label="管线全景工作模式"
          >
            <button
              type="button"
              role="tab"
              aria-selected={overviewTab === 'pipeline'}
              onClick={() => setOverviewTab('pipeline')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                overviewTab === 'pipeline'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              当前管线运营与 ROI 看板
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={overviewTab === 'target_scouting'}
              onClick={() => setOverviewTab('target_scouting')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                overviewTab === 'target_scouting'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              AI 靶点发现与多模态立项
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={overviewTab === 'ip_competitive'}
              onClick={() => setOverviewTab('ip_competitive')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                overviewTab === 'ip_competitive'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              全球竞争格局与专利 FTO 防御
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={overviewTab === 'platform_assets'}
              onClick={() => setOverviewTab('platform_assets')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                overviewTab === 'platform_assets'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              企业级平台资产库
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={overviewTab === 'cmc_regulatory'}
              onClick={() => setOverviewTab('cmc_regulatory')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                overviewTab === 'cmc_regulatory'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              CMC 成本与多轨注册看板
            </button>
          </div>
          <span className="text-xs text-slate-500">
            覆盖全模态立项、专利 FTO、跨管线资产复用、CMC COGS 与 IIT/818/IND 多轨注册
          </span>
        </div>
      )}

      {overviewTab === 'target_scouting' && identity ? (
        <TargetScoutingPanel
          identity={identity}
          canInitiate={canApproveProposals}
          existingProjects={allProjects.length > 0 ? allProjects : [project]}
          onPipelineInitiated={(payload) => {
            onPipelineInitiated?.(payload);
            setOverviewTab('pipeline');
          }}
          onSwitchProject={(pid) => {
            onSwitchProject?.(pid);
            setOverviewTab('pipeline');
          }}
          onNotify={onNotify}
        />
      ) : overviewTab === 'ip_competitive' && identity ? (
        <IpCompetitivePanel
          project={project}
          molecules={projectMolecules}
          identity={identity}
          isQaReadOnly={!canApproveProposals}
          isFrozen={Boolean(spaceState?.frozen)}
          onInspectMolecule={onInspectMolecule}
          onNotify={onNotify}
        />
      ) : overviewTab === 'platform_assets' && identity ? (
        <PlatformAssetLibraryPanel
          project={project}
          identity={identity}
          isQaReadOnly={!canApproveProposals}
          isFrozen={Boolean(spaceState?.frozen)}
          onNotify={onNotify}
        />
      ) : overviewTab === 'cmc_regulatory' && identity ? (
        <CmcCogsRegulatoryPanel
          project={project}
          identity={identity}
          isQaReadOnly={!canApproveProposals}
          isFrozen={Boolean(spaceState?.frozen)}
          onNotify={onNotify}
        />
      ) : (
        <div className="space-y-8">
      {/* Executive summary strip — unboxed clean typography with hairline divider */}
      <section aria-label="项目管线核心概况" className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono text-slate-700 font-medium">{project.code}</span>
              <span aria-hidden="true">·</span>
              <span>{project.pocketId}</span>
              <span aria-hidden="true">·</span>
              <span>适应症：{project.indication}</span>
              <span aria-hidden="true">·</span>
              <span>负责人：{project.leadScientist}</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              {project.name}
            </h1>
            <p className="text-sm text-slate-600">{project.mechanism}</p>
          </div>

          <div className="flex items-center gap-6 shrink-0">
            <div>
              <div className="text-xs text-slate-500">当前 DMTA 轮次</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                R{project.currentRound}
                <span className="text-xs font-normal text-slate-500 ml-1.5">
                  模型 {project.modelVersion}
                </span>
              </div>
            </div>
            <div className="h-8 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <div className="text-xs text-slate-500">活跃候选池</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {projectMolecules.length}
                <span className="text-xs font-normal text-slate-500 ml-1">个</span>
              </div>
            </div>
            <div className="h-8 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <div className="text-xs text-slate-500">已锁定 PCC / 湿实验回流</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {lockedCount}
                <span className="text-slate-400 mx-1">/</span>
                {returnedCount}
              </div>
            </div>
          </div>
        </div>

        {/* Compact 1-Line Recommended Next Action Strip */}
        <div
          className={`mt-4 px-4 py-2.5 rounded-md border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
            liveState.primaryAction.tone === 'urgent'
              ? 'bg-rose-50/80 border-rose-200 text-rose-950'
              : liveState.primaryAction.tone === 'attention'
                ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                : liveState.primaryAction.tone === 'ready'
                  ? 'bg-indigo-50/80 border-indigo-200 text-indigo-950'
                  : 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles
              className={`w-4 h-4 shrink-0 ${
                liveState.primaryAction.tone === 'urgent'
                  ? 'text-rose-600'
                  : liveState.primaryAction.tone === 'attention'
                    ? 'text-amber-600'
                    : liveState.primaryAction.tone === 'ready'
                      ? 'text-indigo-600'
                      : 'text-emerald-600'
              }`}
            />
            <span
              className={`px-2 py-0.5 text-[11px] font-semibold rounded-full shrink-0 ${
                liveState.primaryAction.tone === 'urgent'
                  ? 'bg-rose-600 text-white'
                  : liveState.primaryAction.tone === 'attention'
                    ? 'bg-amber-600 text-white'
                    : liveState.primaryAction.tone === 'ready'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-emerald-600 text-white'
              }`}
            >
              {liveState.primaryAction.badge}
            </span>
            <div className="min-w-0">
              <span className="font-semibold">建议下一步：</span>
              <span className="font-medium">{liveState.primaryAction.title}</span>
              <span className="hidden xl:inline text-slate-600 ml-2">
                — {liveState.primaryAction.detail}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handlePrimaryAction(liveState.primaryAction.target)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-medium whitespace-nowrap shrink-0 transition-colors self-start sm:self-auto"
          >
            {liveState.primaryAction.ctaLabel}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 6-Stage Horizontal Pipeline Funnel Swimlane */}
        <div className="pt-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              6 阶段研发管线漏斗（点击阶段节点联动下方队列与风险摘要）
            </h2>
            <button
              type="button"
              onClick={onOpenDmta}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:text-sky-900 transition-colors whitespace-nowrap"
            >
              <GitBranch className="w-3.5 h-3.5" />
              查看 DMTA 闭环演化
            </button>
          </div>

          <div
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3"
            role="list"
            aria-label="管线阶段泳道"
          >
            {stageSummaries.map((item) => {
              const isSelected = item.stage.id === selectedStageId;
              const health = HEALTH_META[item.stage.health];
              return (
                <button
                  key={item.stage.id}
                  type="button"
                  onClick={() => setSelectedStageId(item.stage.id)}
                  aria-pressed={isSelected}
                  className={`text-left p-4 rounded-lg border transition-colors flex flex-col justify-between min-h-[176px] ${
                    isSelected
                      ? 'bg-sky-50/70 border-sky-600 ring-1 ring-sky-600/20'
                      : 'bg-slate-50/60 border-slate-200 hover:bg-white hover:border-slate-300'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-400">0{item.stage.order}</span>
                      <span className={`font-medium whitespace-nowrap ${health.toneClass}`}>
                        {health.glyph} {health.label}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-2 leading-snug">
                      {item.stage.label}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-200/80 space-y-1.5">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs text-slate-500">输入 → 通过</span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-slate-900">
                        {item.inputCount.toLocaleString()} → {item.passCount.toLocaleString()}
                      </span>
                    </div>
                    {/* Conversion bar */}
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          item.stage.health === 'blocked'
                            ? 'bg-rose-600'
                            : item.stage.health === 'pending_review'
                              ? 'bg-amber-600'
                              : 'bg-sky-600'
                        }`}
                        style={{ width: `${Math.max(8, Math.min(100, item.conversionRatePct))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                      <span>淘汰 {item.eliminationRatePct}%</span>
                      <span>均值 {item.stage.avgCycleDays}d</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] pt-0.5">
                      <span className="text-slate-600">
                        重点跟踪 <strong className="font-mono">{item.activeCandidateCount}</strong>
                      </span>
                      {item.anomalyCount > 0 ? (
                        <span className="text-rose-700 font-medium">
                          异常 {item.anomalyCount}
                        </span>
                      ) : (
                        <span className="text-slate-400">无异常</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bottom 2-column coordinated drill-down: Selected Stage Queue + Global Risk & Active CRO Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 8 cols: Selected stage details & candidate list */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>阶段 0{selectedSummary.stage.order}</span>
                <span aria-hidden="true">·</span>
                <span className={HEALTH_META[selectedSummary.stage.health].toneClass}>
                  {HEALTH_META[selectedSummary.stage.health].glyph}{' '}
                  {HEALTH_META[selectedSummary.stage.health].label}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  转化率 {selectedSummary.conversionRatePct}%
                </span>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 mt-1">
                {selectedSummary.stage.label} — 待处理候选队列
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">{selectedSummary.stage.description}</p>
            </div>

            <button
              type="button"
              onClick={() => onOpenStageInWorkbench(selectedSummary.stage.id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              查看该阶段候选分子
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {selectedSummary.stage.blockerNote && (
            <div className="mt-4 px-4 py-3 rounded-md bg-amber-50/70 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">阶段阻塞 / 评审提醒：</span>
                <span>{selectedSummary.stage.blockerNote}</span>
              </div>
            </div>
          )}

          {/* Stage candidate table */}
          <div className="mt-4 overflow-x-auto">
            {stageMolecules.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <Layers className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  当前筛选模态下，该阶段暂无重点追踪分子
                </p>
                <p className="text-xs text-slate-500">
                  可切换上方分子模态过滤器，或前往候选分子池查看完整漏斗批次。
                </p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 pr-3">分子编号 / 名称</th>
                    <th className="py-2.5 px-3">模态与假设分支</th>
                    <th className="py-2.5 px-3 text-right">综合评分 (UQ)</th>
                    <th className="py-2.5 px-3 text-right">IC50 (干 / 湿)</th>
                    <th className="py-2.5 px-3">状态与实验进展</th>
                    <th className="py-2.5 pl-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {stageMolecules.map((mol) => (
                    <tr key={mol.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 pr-3">
                        <div className="font-mono font-semibold text-slate-900">{mol.id}</div>
                        <div className="text-slate-600 mt-0.5 max-w-[200px] truncate">{mol.name}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="text-slate-800">{MODALITY_LABELS[mol.modality]}</div>
                        <div className="text-slate-500 mt-0.5">{mol.hypothesisBranch}</div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <span className="font-semibold text-slate-900">
                          {mol.compositeScore.toFixed(1)}
                        </span>
                        <span className="text-slate-400 ml-1">±{mol.scoreUncertainty}</span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <div className="text-slate-600">预 {mol.ic50PredNm} nM</div>
                        <div
                          className={
                            mol.ic50WetNm !== null
                              ? mol.anomalyFlags.length > 0
                                ? 'text-rose-700 font-semibold'
                                : 'text-emerald-700 font-semibold'
                              : 'text-slate-400'
                          }
                        >
                          {mol.ic50WetNm !== null ? `实 ${mol.ic50WetNm} nM` : '待回流'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-800">
                          {STATUS_LABELS[mol.status]}
                        </div>
                        <div className="text-slate-500 mt-0.5">{mol.wetLabStatusLabel}</div>
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onInspectMolecule(mol.id)}
                          className="text-sky-700 hover:text-sky-900 font-medium mr-3"
                        >
                          证据舱
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenDispatch([mol.id])}
                          className="text-slate-700 hover:text-slate-950 font-medium"
                        >
                          派发
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Right 4 cols: Pending Approvals & Recent Deliverables + High-Risk Anomalies + Active CRO Tasks */}
        <aside className="lg:col-span-4 space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 gap-2">
              <div className="flex items-center gap-1.5">
                <ClipboardCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900">待我拍板与阶段成果</h3>
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded text-[11px]">
                <button
                  type="button"
                  onClick={() => setSidebarReviewTab('pending')}
                  className={`px-2 py-0.5 rounded font-medium transition-colors ${
                    sidebarReviewTab === 'pending'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  待拍板 ({liveState.pendingProposals.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarReviewTab('deliverables')}
                  className={`px-2 py-0.5 rounded font-medium transition-colors ${
                    sidebarReviewTab === 'deliverables'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  近期成果 ({liveState.recentDeliverables.length})
                </button>
              </div>
            </div>

            {sidebarReviewTab === 'pending' ? (
              liveState.pendingProposals.length === 0 ? (
                <div className="py-5 text-xs text-slate-500 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  当前暂无待人工拍板提案，可切换「近期成果」抽检已交付记录。
                </div>
              ) : (
                <div className="divide-y divide-slate-100 mt-2">
                  {liveState.pendingProposals.slice(0, 3).map((prop) => {
                    const isBusy = busyProposalId === prop.proposalId;
                    return (
                      <div key={prop.proposalId} className="py-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {prop.proposalId}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-medium">
                            {PROPOSAL_TYPE_LABELS[prop.proposalType] ?? prop.proposalType}
                          </span>
                        </div>
                        <div className="font-medium text-slate-800 leading-snug">{prop.title}</div>
                        <div className="text-[11px] text-slate-500 line-clamp-2">
                          {prop.botName} · 置信度 {Math.round(prop.confidenceScore * 100)}%
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          {prop.moleculeIds[0] ? (
                            <button
                              type="button"
                              onClick={() => onInspectMolecule(prop.moleculeIds[0])}
                              className="text-[11px] font-medium text-sky-700 hover:text-sky-900"
                            >
                              看 {prop.moleculeIds[0]} 证据 →
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenCommandCenter?.()}
                              className="text-[11px] font-medium text-sky-700 hover:text-sky-900"
                            >
                              查看详情 →
                            </button>
                          )}
                          {canApproveProposals && onReviewProposal && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickReview(prop, 'reject')}
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 disabled:opacity-50"
                              >
                                <XCircle className="w-3 h-3" />
                                驳回
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickReview(prop, 'approve')}
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-[11px] font-medium text-white disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {isBusy ? '提交中' : '批准'}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : liveState.recentDeliverables.length === 0 ? (
              <div className="py-5 text-xs text-slate-500">
                当前管线暂无已审结阶段成果记录。
              </div>
            ) : (
              <div className="divide-y divide-slate-100 mt-2">
                {liveState.recentDeliverables.slice(0, 3).map((prop) => (
                  <div key={prop.proposalId} className="py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-slate-900">
                        {prop.proposalId}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-medium">
                        {PROPOSAL_TYPE_LABELS[prop.proposalType] ?? prop.proposalType}
                      </span>
                    </div>
                    <div className="font-medium text-slate-800 leading-snug">{prop.title}</div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-0.5">
                      <span className="truncate">核准：{prop.reviewedBy || prop.botName}</span>
                      <button
                        type="button"
                        onClick={() =>
                          prop.moleculeIds[0]
                            ? onInspectMolecule(prop.moleculeIds[0])
                            : onOpenCommandCenter?.()
                        }
                        className="shrink-0 font-medium text-sky-700 hover:text-sky-900"
                      >
                        抽检 →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">高风险与异常处置清单</h3>
              <span className="font-mono text-xs tabular-nums text-rose-700 font-medium">
                {anomalyMolecules.length} 项待处置
              </span>
            </div>

            {anomalyMolecules.length === 0 ? (
              <div className="py-6 text-xs text-slate-500 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                当前管线暂无干湿超阈值偏差或专利冲突。
              </div>
            ) : (
              <div className="divide-y divide-slate-100 mt-2">
                {anomalyMolecules.map((mol) => (
                  <div key={mol.id} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-slate-900">{mol.id}</span>
                      <button
                        type="button"
                        onClick={() => onInspectMolecule(mol.id)}
                        className="text-sky-700 hover:text-sky-900 font-medium whitespace-nowrap"
                      >
                        进入处置 →
                      </button>
                    </div>
                    <div className="text-xs text-rose-700 font-medium">
                      {mol.anomalyFlags.join(' · ')}
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">{mol.sarDeltaSummary}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 gap-2">
              <h3 className="text-sm font-semibold text-slate-900">进行中的湿实验 / CRO 工单</h3>
              <div className="flex items-center gap-2.5">
                {onOpenAssayImport && (
                  <button
                    type="button"
                    onClick={onOpenAssayImport}
                    className="inline-flex items-center gap-1 text-xs text-slate-700 hover:text-sky-800 font-medium whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-sky-700" />
                    CSV/QC 导入
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenTaskQueue()}
                  className="font-mono text-xs tabular-nums text-sky-700 hover:text-sky-900 font-medium whitespace-nowrap"
                >
                  {projectTasks.length} 单 →
                </button>
              </div>
            </div>

            {projectTasks.length === 0 ? (
              <p className="py-5 text-xs text-slate-500">暂无在途实验任务单。</p>
            ) : (
              <div className="divide-y divide-slate-100 mt-2">
                {projectTasks.map((task) => {
                  const handoff = croHandoffs.find((h) => h.taskId === task.id);
                  return (
                  <div key={task.id} className="py-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenTaskQueue(task.id)}
                        className="font-mono font-semibold text-slate-900 hover:text-sky-700 underline-offset-2 hover:underline"
                      >
                        {task.id}
                      </button>
                      <span
                        className={`font-medium ${
                          task.status === '已回流' ? 'text-emerald-700' : 'text-sky-700'
                        }`}
                      >
                        {task.status}
                      </span>
                    </div>
                    <div className="text-slate-700 font-medium flex flex-wrap items-center gap-1.5">
                      <FlaskConical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{task.taskType}</span>
                      <span className="text-slate-400">·</span>
                      <div className="inline-flex flex-wrap items-center gap-1">
                        {task.moleculeIds.map((molId) => (
                          <button
                            key={molId}
                            type="button"
                            onClick={() => onInspectMolecule(molId)}
                            className="font-mono text-sky-700 hover:text-sky-900 hover:underline underline-offset-2"
                          >
                            {molId}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="text-slate-500 flex items-center justify-between gap-2 pt-0.5">
                      <span className="truncate max-w-[165px]">{task.croPartner}</span>
                      <span className="font-mono tabular-nums inline-flex items-center gap-1 shrink-0">
                        <Clock className="w-3 h-3" />
                        {task.dueDate}
                      </span>
                    </div>
                    {handoff && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-sky-800 bg-sky-50/70 border border-sky-200/70 rounded px-2 py-1">
                        <span className="inline-flex items-center gap-1 truncate">
                          <Bot className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            OpenBot 跟进：
                            {handoff.status === 'cro_acked'
                              ? 'CRO 已确认接单'
                              : handoff.status === 'followup_sent'
                                ? `已催办 ${handoff.followUpCount} 次`
                                : handoff.status === 'delivery_failed'
                                  ? '推送待重试'
                                  : '已发脱敏邮件'}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 shrink-0">
                          {handoff.handoffId}
                        </span>
                      </div>
                    )}
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => onOpenTaskQueue(task.id)}
                        className="text-[11px] font-medium text-sky-700 hover:text-sky-900"
                      >
                        {task.status === '已回流' ? '查看回流记录 →' : '查看机器人邮件与跟进 →'}
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Phase 1: Executive R&D Efficiency & Portfolio ROI Panel */}
      {identity && (
        <ExecutiveRoiPanel
          identity={identity}
          activeProjectId={project.id}
          onSwitchProject={onSwitchProject}
          defaultExpanded={identity.role === '项目负责人'}
        />
      )}
        </div>
      )}
    </div>
  );
};
