import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  FlaskConical,
  Play,
  Radio,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { MoleculeCandidate } from '../types/discovery';
import type {
  AgentProposalRecord,
  AgentProposalType,
  Ai4sComputeJob,
  Ai4sModelTaskType,
  AutomationSummary,
  NexPharmaDomainEvent,
  OpenBotIdentity,
  PipelineSpaceState,
} from '../services/knowledgeClient';

interface AgentAutomationDrawerProps {
  isOpen: boolean;
  projectId: string;
  activeMoleculeId: string;
  identity: OpenBotIdentity;
  molecules: MoleculeCandidate[];
  spaceState: PipelineSpaceState | null;
  proposals: AgentProposalRecord[];
  ai4sJobs: Ai4sComputeJob[];
  domainEvents: NexPharmaDomainEvent[];
  summary: AutomationSummary | null;
  highlightedProposalId?: string | null;
  onClose: () => void;
  onInspectMolecule: (moleculeId: string) => void;
  onReviewProposal: (
    proposal: AgentProposalRecord,
    decision: 'approve' | 'reject',
    reviewNote?: string,
  ) => Promise<void>;
  onSubmitAi4sJob: (taskType: Ai4sModelTaskType, moleculeIds: string[]) => Promise<void>;
  onRunAutonomousCycle: () => Promise<void>;
  onOpenCatalog?: () => void;
}

const PROPOSAL_TYPE_LABELS: Record<AgentProposalType, string> = {
  project_initiation: '新管线立项草案',
  cro_dispatch_draft: 'CRO 派单草案',
  sar_modification: 'SAR 结构优化建议',
  fto_risk_review: '专利 FTO 风险复核',
  retrain_trigger: '主动学习重训触发',
  pcc_readiness_draft: 'PCC 申报证据包草案',
};

const AI4S_TASK_LABELS: Record<Ai4sModelTaskType, { label: string; engine: string }> = {
  molecular_docking_3d: { label: '3D 口袋分子对接', engine: 'DiffDock / GNINA-3D' },
  admet_herg_predict: { label: 'ADMET 与 hERG 毒理预测', engine: 'ADMET-GNN-v4' },
  retrosynthesis_plan: { label: '逆合成路线与可合成性评估', engine: 'AiZynth-Retro' },
  active_learning_retrain: { label: '主动学习模型增量重训', engine: 'NexPharma-AL-Engine' },
  molecule_generation: { label: '母核约束定向分子生成', engine: 'MolGen-PocketDiff' },
};

const DELIVERY_STATUS_LABELS: Record<NexPharmaDomainEvent['deliveryStatus'], string> = {
  queued_for_pull: '待 OpenBot MCP 拉取',
  webhook_delivered: 'Webhook 已推送',
  webhook_failed: 'Webhook 失败 (降级拉取)',
  acknowledged: '机器人已确认接收',
};

export const AgentAutomationDrawer: React.FC<AgentAutomationDrawerProps> = ({
  isOpen,
  projectId,
  activeMoleculeId,
  identity,
  molecules,
  spaceState,
  proposals,
  ai4sJobs,
  domainEvents,
  summary,
  highlightedProposalId,
  onClose,
  onInspectMolecule,
  onReviewProposal,
  onSubmitAi4sJob,
  onRunAutonomousCycle,
  onOpenCatalog,
}) => {
  const [tab, setTab] = useState<'proposals' | 'ai4s' | 'events'>('proposals');
  const [selectedTaskType, setSelectedTaskType] =
    useState<Ai4sModelTaskType>('molecular_docking_3d');
  const [selectedMolId, setSelectedMolId] = useState<string>(activeMoleculeId);
  const [submittingJob, setSubmittingJob] = useState<boolean>(false);
  const [runningCycle, setRunningCycle] = useState<boolean>(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const projectMols = useMemo(
    () => molecules.filter((m) => m.projectId === projectId),
    [molecules, projectId],
  );
  const projectMolIds = useMemo(() => new Set(projectMols.map((m) => m.id)), [projectMols]);

  useEffect(() => {
    if (isOpen) {
      if (activeMoleculeId && projectMolIds.has(activeMoleculeId)) {
        setSelectedMolId(activeMoleculeId);
      } else if (projectMols[0]) {
        setSelectedMolId(projectMols[0].id);
      }
    }
  }, [isOpen, activeMoleculeId, projectMolIds, projectMols]);

  const sortedProposals = useMemo(() => {
    return [...proposals].sort((a, b) => {
      if (highlightedProposalId) {
        if (a.proposalId === highlightedProposalId && b.proposalId !== highlightedProposalId) return -1;
        if (b.proposalId === highlightedProposalId && a.proposalId !== highlightedProposalId) return 1;
      }
      if (a.status === 'pending_review' && b.status !== 'pending_review') return -1;
      if (a.status !== 'pending_review' && b.status === 'pending_review') return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [proposals, highlightedProposalId]);

  const pendingCount = useMemo(
    () => proposals.filter((p) => p.status === 'pending_review').length,
    [proposals],
  );

  const isQaReadOnly = Boolean(identity.readOnlyQa || identity.role === 'QA 合规官');
  const isFrozen = Boolean(spaceState?.frozen);

  if (!isOpen) return null;

  const handleLaunchCycle = async () => {
    setRunningCycle(true);
    try {
      await onRunAutonomousCycle();
      setTab('proposals');
    } finally {
      setRunningCycle(false);
    }
  };

  const handleLaunchJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMolId) return;
    setSubmittingJob(true);
    try {
      await onSubmitAi4sJob(selectedTaskType, [selectedMolId]);
    } finally {
      setSubmittingJob(false);
    }
  };

  const handleReviewClick = async (
    proposal: AgentProposalRecord,
    decision: 'approve' | 'reject',
  ) => {
    setReviewingId(proposal.proposalId);
    try {
      await onReviewProposal(proposal, decision, reviewNotes[proposal.proposalId]);
    } finally {
      setReviewingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-slate-900/35"
      role="dialog"
      aria-modal="true"
      aria-label="OpenBot 数字人协作与全自动底座中心"
    >
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-sky-700" />
              <h2 className="text-base font-semibold text-slate-900">
                OpenBot 数字人协作与全自动底座中心
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 font-mono">
              空间 {spaceState?.spaceId ?? '—'} · 11 个 MCP 工具已就绪 · 数字人执行 / 人类一键复核闸门
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={runningCycle}
              onClick={handleLaunchCycle}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {runningCycle ? '巡检执行中...' : '运行全自动数字人巡检'}
            </button>
            <button
              type="button"
              aria-label="关闭数字人协作抽屉"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-3 gap-3 text-xs">
          <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
            <div className="text-slate-500 text-[11px]">待审数字人提案</div>
            <div className="mt-0.5 flex items-baseline justify-between font-mono tabular-nums">
              <span className="text-base font-semibold text-slate-900">{pendingCount}</span>
              <span className="text-[10px] text-sky-800">总计 {proposals.length}</span>
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
            <div className="text-slate-500 text-[11px]">AI4S 科学计算网关</div>
            <div className="mt-0.5 flex items-baseline justify-between font-mono tabular-nums">
              <span className="text-base font-semibold text-slate-900">{ai4sJobs.length}</span>
              <span className="text-[10px] text-slate-600">
                {summary?.ai4sGatewayConfigured ? 'Live GPU 网关' : '本地科学计算核'}
              </span>
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
            <div className="text-slate-500 text-[11px]">事件总线自动路由</div>
            <div className="mt-0.5 flex items-baseline justify-between font-mono tabular-nums">
              <span className="text-base font-semibold text-slate-900">{domainEvents.length}</span>
              <span className="text-[10px] text-slate-600">
                {summary?.eventWebhookConfigured ? 'Live Webhook' : 'MCP 拉取队列'}
              </span>
            </div>
          </div>
          {onOpenCatalog && (
            <div className="col-span-3 flex items-center justify-between pt-1 text-[11px] text-slate-600">
              <span>企业推荐配置：5 个公共流程数字人（MVP 必配 4 个）+ 5 类员工岗位副驾模板</span>
              <button
                type="button"
                onClick={onOpenCatalog}
                className="font-medium text-sky-700 hover:text-sky-900 hover:underline underline-offset-2 whitespace-nowrap"
              >
                查看配置模板与权限矩阵 →
              </button>
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setTab('proposals')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'proposals'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              待审提案收件箱 ({pendingCount})
            </button>
            <button
              type="button"
              onClick={() => setTab('ai4s')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'ai4s'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              AI4S 科学模型作业 ({ai4sJobs.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('events')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'events'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              事件总线与路由 ({domainEvents.length})
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {(isQaReadOnly || isFrozen) && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                {isFrozen
                  ? '当前管线空间已进入申报期只读冻结态：审批执行提案或提交 AI4S 作业将被服务端以 HTTP 409 拦截留痕。'
                  : '当前身份为 QA 合规官只读核查模式（SoD）：可审阅全部数字人提案、AI4S 作业与事件流，执行审批操作将触发服务端 HTTP 403 拦截。'}
              </div>
            </div>
          )}

          {/* TAB 1: Agent Proposal Inbox */}
          {tab === 'proposals' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                OpenBot 专业数字人（药化设计、FTO 专利、CRO 协调、PCC 撰写）自动监听事件并调用 AI4S 计算模型，生成带证据引用的可执行提案；您点击<strong>「一键复核通过并执行」</strong>后，将自动触发灵犀药枢真实业务变更并以 <span className="font-mono text-slate-800">HUMAN_CONFIRMED_AGENT</span> 写入防篡改审计链。
              </div>

              {sortedProposals.length === 0 ? (
                <div className="p-8 text-center border border-slate-200 rounded-lg text-xs text-slate-500">
                  当前管线暂无数字人提案，点击右上角「运行全自动数字人巡检」即可触发 AI4S 计算 → 事件路由 → 自动提案闭环。
                </div>
              ) : (
                sortedProposals.map((proposal) => {
                  const isPending = proposal.status === 'pending_review';
                  const isBusy = reviewingId === proposal.proposalId;
                  const isHighlighted = highlightedProposalId === proposal.proposalId;
                  const initPayload =
                    proposal.proposalType === 'project_initiation'
                      ? (proposal.actionPayload as Record<string, unknown>)
                      : null;
                  return (
                    <div
                      key={proposal.proposalId}
                      className={`p-4 rounded-lg border text-xs space-y-3 ${
                        isHighlighted
                          ? 'bg-sky-50/50 border-sky-400 ring-2 ring-sky-500/30'
                          : isPending
                            ? 'bg-white border-slate-200'
                            : 'bg-slate-50/70 border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="font-semibold text-sky-800">
                              {PROPOSAL_TYPE_LABELS[proposal.proposalType]}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-700">{proposal.botName}</span>
                            <span className="text-slate-400">({proposal.botId})</span>
                          </div>
                          <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                            {proposal.title}
                          </h3>
                        </div>
                        <div className="text-right shrink-0 font-mono">
                          <div
                            className={`text-[11px] font-semibold ${
                              proposal.status === 'pending_review'
                                ? 'text-amber-700'
                                : proposal.status === 'approved'
                                  ? 'text-emerald-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {proposal.status === 'pending_review'
                              ? '待人工复核'
                              : proposal.status === 'approved'
                                ? '已批准执行'
                                : '已驳回'}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                            置信度 {Math.round(proposal.confidenceScore * 100)}%
                          </div>
                        </div>
                      </div>

                      <p className="text-slate-700 leading-relaxed">{proposal.rationale}</p>

                      {initPayload && (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 p-3 rounded-md bg-slate-50 border border-slate-200/80 text-[11px]">
                          <div>
                            <span className="text-slate-500">管线 ID / 空间：</span>
                            <span className="font-mono font-semibold text-slate-900">
                              {proposal.projectId} / {proposal.spaceId}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">核心靶点：</span>
                            <span className="font-semibold text-slate-900">
                              {String(initPayload.target || '-')}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">适应症：</span>
                            <span className="text-slate-800">{String(initPayload.indication || '-')}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">TPP 门槛：</span>
                            <span className="font-mono text-slate-800">
                              IC50 ≤ {String(initPayload.tppIc50MaxNm ?? 15)} nM · hERG ≥{' '}
                              {String(initPayload.tppHergMinUm ?? 30)} μM
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Molecules & Citations */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-mono text-slate-500 pt-1 border-t border-slate-100">
                        {proposal.moleculeIds.length > 0 && (
                          <div className="flex items-center gap-1.5">
                            <span>关联分子:</span>
                            {proposal.moleculeIds.map((molId) =>
                              projectMolIds.has(molId) ? (
                                <button
                                  key={molId}
                                  type="button"
                                  onClick={() => {
                                    onInspectMolecule(molId);
                                    onClose();
                                  }}
                                  className="text-sky-700 hover:underline underline-offset-2 font-semibold"
                                >
                                  {molId}
                                </button>
                              ) : (
                                <span key={molId} className="text-slate-700 font-semibold">
                                  {molId}
                                </span>
                              ),
                            )}
                          </div>
                        )}
                        {proposal.citations.length > 0 && (
                          <div className="truncate max-w-full">
                            证据源: {proposal.citations.join(', ')}
                          </div>
                        )}
                      </div>

                      {isPending ? (
                        <div className="pt-2 border-t border-slate-100 space-y-2">
                          <input
                            type="text"
                            value={reviewNotes[proposal.proposalId] ?? ''}
                            onChange={(e) =>
                              setReviewNotes((prev) => ({
                                ...prev,
                                [proposal.proposalId]: e.target.value,
                              }))
                            }
                            placeholder="可选：填写复核批注（写入 SHA-256 审计链）"
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-sky-600"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10px] text-slate-400">
                              {proposal.proposalId} · {proposal.createdAt}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReviewClick(proposal, 'reject')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium disabled:opacity-50"
                              >
                                <XCircle className="w-3.5 h-3.5 text-slate-500" />
                                驳回
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReviewClick(proposal, 'approve')}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white font-medium disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                {isBusy
                                  ? '执行中...'
                                  : proposal.proposalType === 'project_initiation'
                                    ? '批准立项并启动项目'
                                    : '一键复核通过并执行'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                          <span>
                            复核人: {proposal.reviewedBy ?? '—'} · {proposal.reviewedAt ?? '—'}
                          </span>
                          {proposal.reviewNote && (
                            <span className="font-sans text-slate-600">
                              批注: {proposal.reviewNote}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: AI4S Scientific Model Compute Gateway */}
          {tab === 'ai4s' && (
            <div className="space-y-4">
              <form
                onSubmit={handleLaunchJob}
                className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-sky-700" />
                    <span>提交 AI4S 科学模型计算作业（私有化 VPC 算力网关）</span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    完成后自动发布 AI4S_JOB_COMPLETED 事件
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="ai4s-task-type" className="block text-[11px] text-slate-600">
                      科学计算引擎
                    </label>
                    <select
                      id="ai4s-task-type"
                      value={selectedTaskType}
                      onChange={(e) => setSelectedTaskType(e.target.value as Ai4sModelTaskType)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                    >
                      {(Object.keys(AI4S_TASK_LABELS) as Ai4sModelTaskType[]).map((key) => (
                        <option key={key} value={key}>
                          {AI4S_TASK_LABELS[key].label} ({AI4S_TASK_LABELS[key].engine})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="ai4s-molecule" className="block text-[11px] text-slate-600">
                      目标候选分子
                    </label>
                    <select
                      id="ai4s-molecule"
                      value={selectedMolId}
                      onChange={(e) => setSelectedMolId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                    >
                      {projectMols.map((mol) => (
                        <option key={mol.id} value={mol.id}>
                          {mol.id} · {mol.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submittingJob || !selectedMolId}
                  className="w-full py-2 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium"
                >
                  {submittingJob ? '正在调度 AI4S 科学模型计算...' : '提交 AI4S 科学计算作业'}
                </button>
              </form>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                {ai4sJobs.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">暂无 AI4S 计算作业。</p>
                ) : (
                  ai4sJobs.map((job) => (
                    <div key={job.jobId} className="p-4 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 font-mono">
                          <span className="font-semibold text-sky-800">{job.engineName}</span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-700">{job.jobId}</span>
                          <span className="text-slate-400">({job.modelVersion})</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold border ${
                              job.executionMode === 'live_ai4s_gateway'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {job.executionMode === 'live_ai4s_gateway'
                              ? '远端 GPU 实算 (predicted)'
                              : '本地描述符估算核 (simulated · 非实算)'}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-emerald-700 font-semibold tabular-nums">
                          {job.status === 'completed' ? '已完成' : '失败'} · {job.durationMs}ms
                        </span>
                      </div>

                      <p className="text-slate-700 leading-relaxed">{job.outputSummary}</p>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                        {Object.entries(job.metricsSummary).map(([k, v]) => (
                          <div
                            key={k}
                            className="bg-slate-50 border border-slate-200/80 rounded px-2.5 py-1.5 font-mono"
                          >
                            <div className="text-[10px] text-slate-500 truncate">{k}</div>
                            <div className="text-xs font-semibold text-slate-900 tabular-nums">
                              {String(v)}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                        <span>
                          分子: {job.moleculeIds.join(', ')} · 发起方: {job.requestedBy}
                          {job.requestedByBotId ? ` (${job.requestedByBotId})` : ''}
                        </span>
                        <span>
                          {job.snapshotId} · {job.completedAt}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Domain Event Bus */}
          {tab === 'events' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed flex items-start gap-2">
                <Activity className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                <div>
                  研发平台事件总线自动将湿实验异常、CRO 派单、AI4S 计算完成等业务事件脱敏（SMILES 自动隐藏）并按职责路由至对应 OpenBot 数字人；支持服务端 HMAC Webhook 主动推送与 MCP <span className="font-mono text-slate-800">poll_domain_events</span> 断点拉取双模式。
                </div>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                {domainEvents.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">暂无事件总线记录。</p>
                ) : (
                  domainEvents.map((evt) => (
                    <div key={evt.eventId} className="p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-mono min-w-0">
                          <span className="font-semibold text-slate-900">{evt.eventType}</span>
                          <span className="text-slate-300">→</span>
                          <span className="text-sky-800 truncate">
                            {evt.targetBotName} ({evt.targetBotId})
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500 shrink-0">
                          {DELIVERY_STATUS_LABELS[evt.deliveryStatus]}
                        </span>
                      </div>
                      <p className="text-slate-700 leading-relaxed">{evt.summary}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400 pt-0.5">
                        <span>
                          {evt.eventId} · 对象 {evt.targetId} ·{' '}
                          {evt.smilesRedacted ? 'SMILES 已脱敏' : '标准载荷'}
                        </span>
                        <span>
                          trace: {evt.traceId} · {evt.createdAt}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
