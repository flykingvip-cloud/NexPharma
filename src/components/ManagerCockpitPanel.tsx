import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  FileCheck2,
  Layers,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { MoleculeCandidate, ProjectInfo } from '../types/discovery';
import type {
  AgentProposalRecord,
  OpenBotCroHandoff,
  PipelineSpaceState,
} from '../services/knowledgeClient';
import {
  buildManagerCockpitSnapshot,
  buildPortfolioHealthOverview,
  type ManagerNextAction,
  type PortfolioHealthLevel,
} from '../utils/managerCockpitLogic';

interface ManagerCockpitPanelProps {
  project: ProjectInfo;
  projects: ProjectInfo[];
  actorName: string;
  molecules: MoleculeCandidate[];
  proposals: AgentProposalRecord[];
  portfolioProposals?: AgentProposalRecord[];
  croHandoffs: OpenBotCroHandoff[];
  spaceState?: PipelineSpaceState | null;
  spaces?: PipelineSpaceState[];
  onSelectProject: (projectId: string) => void;
  onInspectMolecule: (moleculeId: string) => void;
  onOpenCommandCenter: () => void;
  onOpenCandidates: () => void;
  onReviewProposal: (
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

export const ManagerCockpitPanel: React.FC<ManagerCockpitPanelProps> = ({
  project,
  projects,
  actorName,
  molecules,
  proposals,
  portfolioProposals,
  croHandoffs,
  spaceState,
  spaces = [],
  onSelectProject,
  onInspectMolecule,
  onOpenCommandCenter,
  onOpenCandidates,
  onReviewProposal,
}) => {
  const effectivePortfolioProposals =
    portfolioProposals && portfolioProposals.length > 0 ? portfolioProposals : proposals;

  const portfolio = useMemo(
    () =>
      buildPortfolioHealthOverview({
        projects,
        molecules,
        proposals: effectivePortfolioProposals,
        croHandoffs,
        spaces,
      }),
    [projects, molecules, effectivePortfolioProposals, croHandoffs, spaces],
  );

  const snapshot = useMemo(
    () =>
      buildManagerCockpitSnapshot({
        project,
        molecules,
        proposals,
        croHandoffs,
        spaceState,
      }),
    [project, molecules, proposals, croHandoffs, spaceState],
  );

  const [portfolioFilter, setPortfolioFilter] = useState<'all' | PortfolioHealthLevel>('all');
  const [portfolioExpanded, setPortfolioExpanded] = useState<boolean>(true);
  const [reviewTab, setReviewTab] = useState<'pending' | 'deliverables'>(
    snapshot.pendingProposals.length > 0 ? 'pending' : 'deliverables',
  );
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);

  const filteredPortfolioItems = useMemo(() => {
    if (portfolioFilter === 'all') return portfolio.items;
    return portfolio.items.filter((item) => item.health === portfolioFilter);
  }, [portfolio.items, portfolioFilter]);

  const handleActionClick = (target: ManagerNextAction['targetAction']) => {
    if (target.kind === 'evidence' || target.kind === 'pcc_modal') {
      onInspectMolecule(target.moleculeId);
    } else if (target.kind === 'command') {
      onOpenCommandCenter();
    } else {
      onOpenCandidates();
    }
  };

  const handleQuickReview = async (
    proposal: AgentProposalRecord,
    decision: 'approve' | 'reject',
  ) => {
    setBusyProposalId(proposal.proposalId);
    try {
      await onReviewProposal(
        proposal,
        decision,
        decision === 'approve'
          ? `由研发管理人员（${actorName}）在「研发管理驾驶舱」复核批准放行`
          : `由研发管理人员（${actorName}）在「研发管理驾驶舱」驳回，请补充关键证据后重提`,
      );
    } finally {
      setBusyProposalId(null);
    }
  };

  return (
    <section className="mb-6 rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Top Executive Header */}
      <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-white/10 border border-white/15 flex items-center justify-center">
            <ClipboardCheck className="w-5 h-5 text-emerald-300" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold tracking-tight">研发管理驾驶舱</h2>
              <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                仅项目负责人可见 · {actorName}
              </span>
              <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-white/10 text-slate-200">
                阶段 {snapshot.currentStageOrder}/6 · {snapshot.currentStageLabel}
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              {project.code} · {project.name} — 一屏掌握管线进度、关键卡点、下一步管理动作与成果审核
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <div className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/10 text-center">
            <div className="text-[10px] text-slate-300">PCC 候选</div>
            <div className="text-sm font-semibold text-emerald-300">
              {snapshot.stats.pccCandidatesCount}
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/10 text-center">
            <div className="text-[10px] text-slate-300">待我拍板</div>
            <div
              className={`text-sm font-semibold ${
                snapshot.stats.pendingApprovalCount > 0 ? 'text-amber-300' : 'text-white'
              }`}
            >
              {snapshot.stats.pendingApprovalCount}
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/10 text-center">
            <div className="text-[10px] text-slate-300">在途外协</div>
            <div
              className={`text-sm font-semibold ${
                snapshot.stats.openCroCount > 0 ? 'text-sky-300' : 'text-white'
              }`}
            >
              {snapshot.stats.openCroCount}
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/10 text-center">
            <div className="text-[10px] text-slate-300">已审成果</div>
            <div className="text-sm font-semibold text-white">
              {snapshot.stats.approvedDeliverablesCount}
            </div>
          </div>
        </div>
      </div>

      {/* Portfolio View: Multi-Pipeline RAG Health Overview */}
      {portfolio.totalPipelines > 0 && (
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-semibold text-slate-800">
                多管线组合视图 · 跨管线红黄绿健康度总览
              </span>
              <span className="text-[11px] text-slate-500">
                共 {portfolio.totalPipelines} 条在研管线 · 点击任意卡片即可切换聚焦
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setPortfolioFilter('all')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded-full border transition-colors ${
                  portfolioFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                全部 ({portfolio.totalPipelines})
              </button>
              <button
                type="button"
                onClick={() => setPortfolioFilter('red')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border transition-colors ${
                  portfolioFilter === 'red'
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    portfolioFilter === 'red' ? 'bg-white' : 'bg-rose-500'
                  }`}
                />
                红灯 ({portfolio.redCount})
              </button>
              <button
                type="button"
                onClick={() => setPortfolioFilter('amber')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border transition-colors ${
                  portfolioFilter === 'amber'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    portfolioFilter === 'amber' ? 'bg-white' : 'bg-amber-500'
                  }`}
                />
                黄灯 ({portfolio.amberCount})
              </button>
              <button
                type="button"
                onClick={() => setPortfolioFilter('green')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border transition-colors ${
                  portfolioFilter === 'green'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    portfolioFilter === 'green' ? 'bg-white' : 'bg-emerald-500'
                  }`}
                />
                绿灯 ({portfolio.greenCount})
              </button>

              <span className="hidden md:inline-block mx-1 text-slate-300">|</span>
              <span className="hidden md:inline-block text-[11px] text-slate-600">
                全组合待拍板 <strong className="text-slate-900">{portfolio.totalPendingApprovals}</strong> · 在途 CRO{' '}
                <strong className="text-slate-900">{portfolio.totalOpenCro}</strong> · PCC 候选{' '}
                <strong className="text-emerald-700">{portfolio.totalPccCandidates}</strong>
              </span>

              <button
                type="button"
                onClick={() => setPortfolioExpanded((prev) => !prev)}
                className="ml-1 inline-flex items-center gap-0.5 px-2 py-0.5 text-[11px] text-slate-600 hover:text-slate-900 rounded border border-slate-200 bg-white"
              >
                {portfolioExpanded ? (
                  <>
                    收起 <ChevronUp className="w-3 h-3" />
                  </>
                ) : (
                  <>
                    展开 <ChevronDown className="w-3 h-3" />
                  </>
                )}
              </button>
            </div>
          </div>

          {portfolioExpanded && (
            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {filteredPortfolioItems.length === 0 ? (
                <div className="col-span-full text-center py-4 text-xs text-slate-500 bg-white rounded-lg border border-dashed border-slate-200">
                  当前筛选条件下暂无匹配管线
                </div>
              ) : (
                filteredPortfolioItems.map((item) => {
                  const isActive = item.projectId === project.id;
                  const healthPalette =
                    item.health === 'red'
                      ? {
                          badge: 'bg-rose-100 text-rose-800 border-rose-200',
                          dot: 'bg-rose-500',
                          bar: 'bg-rose-500',
                          border: isActive
                            ? 'border-indigo-500 ring-2 ring-indigo-100'
                            : 'border-rose-200 hover:border-rose-300',
                        }
                      : item.health === 'amber'
                        ? {
                            badge: 'bg-amber-100 text-amber-800 border-amber-200',
                            dot: 'bg-amber-500',
                            bar: 'bg-amber-500',
                            border: isActive
                              ? 'border-indigo-500 ring-2 ring-indigo-100'
                              : 'border-amber-200 hover:border-amber-300',
                          }
                        : {
                            badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
                            dot: 'bg-emerald-500',
                            bar: 'bg-emerald-500',
                            border: isActive
                              ? 'border-indigo-500 ring-2 ring-indigo-100'
                              : 'border-slate-200 hover:border-emerald-300',
                          };

                  return (
                    <button
                      key={item.projectId}
                      type="button"
                      onClick={() => onSelectProject(item.projectId)}
                      className={`text-left rounded-lg border bg-white p-3 transition-all shadow-2xs hover:shadow-xs ${healthPalette.border}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[11px] font-semibold text-slate-900">
                              {item.projectCode}
                            </span>
                            {isActive && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-indigo-600 text-white">
                                当前聚焦
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-medium text-slate-800 truncate mt-0.5">
                            {item.projectName}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            靶点：{item.target}
                          </div>
                        </div>

                        <span
                          className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full border ${healthPalette.badge}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${healthPalette.dot}`} />
                          {item.healthLabel}
                        </span>
                      </div>

                      {/* Mini Stage Progress */}
                      <div className="mt-2.5">
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="text-slate-600 font-medium">
                            阶段 {item.currentStageOrder}/6 · {item.currentStageLabel}
                          </span>
                          <span className="font-mono text-slate-500">{item.progressPct}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${healthPalette.bar}`}
                            style={{ width: `${Math.min(100, Math.max(8, item.progressPct))}%` }}
                          />
                        </div>
                      </div>

                      {/* Compact KPI Chips */}
                      <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[11px]">
                        <div className="px-2 py-1 rounded bg-slate-50 border border-slate-100 flex items-center justify-between">
                          <span className="text-slate-500">待拍板</span>
                          <span
                            className={`font-semibold ${
                              item.pendingApprovalCount > 0 ? 'text-rose-700' : 'text-slate-700'
                            }`}
                          >
                            {item.pendingApprovalCount}
                          </span>
                        </div>
                        <div className="px-2 py-1 rounded bg-slate-50 border border-slate-100 flex items-center justify-between">
                          <span className="text-slate-500">在途CRO</span>
                          <span
                            className={`font-semibold ${
                              item.openCroCount > 0 ? 'text-amber-700' : 'text-slate-700'
                            }`}
                          >
                            {item.openCroCount}
                          </span>
                        </div>
                        <div className="px-2 py-1 rounded bg-slate-50 border border-slate-100 flex items-center justify-between">
                          <span className="text-slate-500">PCC</span>
                          <span
                            className={`font-semibold ${
                              item.pccCandidatesCount > 0 ? 'text-emerald-700' : 'text-slate-700'
                            }`}
                          >
                            {item.pccCandidatesCount}
                          </span>
                        </div>
                      </div>

                      {/* Health Reason & Next Step Hint */}
                      <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-600 truncate" title={item.healthReason}>
                          {item.healthReason}
                        </span>
                        <span className="shrink-0 font-medium text-indigo-600">
                          {isActive ? '已聚焦' : '切换 →'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* 6-Stage Milestone Progress Strip */}
      <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-700">
            当前聚焦管线里程碑进度（{project.code}）
          </span>
          <span className="text-xs font-medium text-indigo-700">
            综合推进 {snapshot.progressPct}%
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {snapshot.milestones.map((step) => {
            const isCompleted = step.status === 'completed';
            const isCurrent = step.status === 'current';
            return (
              <div
                key={step.id}
                className={`rounded-lg px-3 py-2 border text-xs transition-colors ${
                  isCurrent
                    ? 'bg-indigo-50 border-indigo-300 ring-1 ring-indigo-200'
                    : isCompleted
                      ? 'bg-emerald-50/60 border-emerald-200'
                      : 'bg-white border-slate-200 opacity-75'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`font-semibold truncate ${
                      isCurrent
                        ? 'text-indigo-900'
                        : isCompleted
                          ? 'text-emerald-900'
                          : 'text-slate-600'
                    }`}
                  >
                    {step.order}. {step.label}
                  </span>
                  {isCompleted && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                  {isCurrent && <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                </div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                  {step.countHint ?? step.shortDesc}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main 2-Column Executive Grid: Next Actions + Blockers */}
      <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 border-b border-slate-200">
        {/* Left: Auto-Derived Next Management Actions */}
        <div className="lg:col-span-7 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              下一步管理动作（按当前数据自动推导）
            </div>
            <span className="text-[11px] text-slate-500">点击右侧按钮直达执行</span>
          </div>

          <div className="space-y-2">
            {snapshot.nextActions.map((action) => (
              <div
                key={action.id}
                className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/50 hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                        action.priority === 'P0'
                          ? 'bg-rose-100 text-rose-700 border border-rose-200'
                          : action.priority === 'P1'
                            ? 'bg-amber-100 text-amber-800 border border-amber-200'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {action.priority}
                    </span>
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {action.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                    {action.rationale}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleActionClick(action.targetAction)}
                  className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                >
                  {action.ctaLabel}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Live Blockers & Risk Radar */}
        <div className="lg:col-span-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              在途卡点与风险雷达
            </div>
            <span className="text-[11px] text-slate-500">
              {snapshot.blockers.length > 0 ? `${snapshot.blockers.length} 项待关注` : '0 卡点'}
            </span>
          </div>

          {snapshot.blockers.length === 0 ? (
            <div className="p-4 rounded-lg border border-emerald-200 bg-emerald-50/60 flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-emerald-900">当前无阻塞卡点</div>
                <div className="text-[11px] text-emerald-700 mt-0.5">
                  管线待审提案、CRO 外协工单与干湿实验偏差均处于健康区间。
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {snapshot.blockers.map((blocker) => (
                <div
                  key={blocker.id}
                  className={`p-3 rounded-lg border flex items-start justify-between gap-2.5 ${
                    blocker.severity === 'high'
                      ? 'border-amber-200 bg-amber-50/50'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">{blocker.title}</div>
                    <div className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      {blocker.detail}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleActionClick(blocker.targetAction)}
                    className="shrink-0 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
                  >
                    {blocker.ctaLabel}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Unified Deliverables & Milestone Review Hub */}
      <div className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-slate-700" />
            <h3 className="text-xs font-semibold text-slate-900">成果与里程碑审核台</h3>
          </div>
          <div className="flex items-center gap-1.5 bg-slate-100 p-0.5 rounded-lg">
            <button
              type="button"
              onClick={() => setReviewTab('pending')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                reviewTab === 'pending'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              待我拍板 ({snapshot.pendingProposals.length})
            </button>
            <button
              type="button"
              onClick={() => setReviewTab('deliverables')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                reviewTab === 'deliverables'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              近期核心成果抽检 ({snapshot.recentDeliverables.length})
            </button>
          </div>
        </div>

        {reviewTab === 'pending' ? (
          snapshot.pendingProposals.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
              当前没有待人工核准的提案。如需对 PCC 等高风险阶段改为真人逐条把关，可前往「数字人指挥台」关闭对应方向的自动核准委托。
            </div>
          ) : (
            <div className="space-y-2">
              {snapshot.pendingProposals.map((prop) => {
                const isBusy = busyProposalId === prop.proposalId;
                return (
                  <div
                    key={prop.proposalId}
                    className="p-3 rounded-lg border border-amber-200 bg-amber-50/40 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-800">
                          {PROPOSAL_TYPE_LABELS[prop.proposalType] ?? prop.proposalType}
                        </span>
                        <span className="text-xs font-mono text-slate-500">{prop.proposalId}</span>
                        <span className="text-xs font-semibold text-slate-900">{prop.title}</span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">
                        {prop.rationale}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {prop.moleculeIds[0] && (
                        <button
                          type="button"
                          onClick={() => onInspectMolecule(prop.moleculeIds[0])}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
                        >
                          查看证据
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickReview(prop, 'reject')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-md disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        驳回
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickReview(prop, 'approve')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        批准放行
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : snapshot.recentDeliverables.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
            本管线暂无已审阅沉淀的阶段成果。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {snapshot.recentDeliverables.map((prop) => (
              <div
                key={prop.proposalId}
                className="p-3 rounded-lg border border-slate-200 bg-slate-50/40 flex items-start justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-emerald-100 text-emerald-800">
                      {PROPOSAL_TYPE_LABELS[prop.proposalType] ?? prop.proposalType}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">{prop.proposalId}</span>
                  </div>
                  <div className="text-xs font-semibold text-slate-900 mt-1 line-clamp-1">
                    {prop.title}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    核准人：{prop.reviewedBy ?? '系统'} · {prop.reviewedAt ?? prop.createdAt}
                  </div>
                </div>
                {prop.moleculeIds[0] ? (
                  <button
                    type="button"
                    onClick={() => onInspectMolecule(prop.moleculeIds[0])}
                    className="shrink-0 px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md cursor-pointer"
                  >
                    审阅 {prop.moleculeIds[0]}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenCommandCenter}
                    className="shrink-0 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                  >
                    查看详情
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
