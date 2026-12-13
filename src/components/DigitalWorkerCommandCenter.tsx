import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  FileText,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  buildAuthHeaders,
  refreshOpenBotAuthorization,
  type OpenBotIdentity,
} from '../services/knowledgeClient';
import { CroCommGovernancePanel } from './CroCommGovernancePanel';

export type WorkerExecutionState = 'executing' | 'awaiting_human' | 'standby' | 'error';

export interface WorkerIntermediateArtifact {
  id: string;
  kind: 'ai4s_job' | 'proposal' | 'cro_handoff' | 'knowledge_asset' | 'mcp_audit';
  title: string;
  summary: string;
  projectId: string;
  status: string;
  timestamp: string;
  auditEventId?: string;
  linkUrl?: string;
}

export interface WorkerHumanInteraction {
  id: string;
  direction: 'bot_to_human' | 'human_to_bot' | 'compliance_gate';
  actor: string;
  role: string;
  action: string;
  detail: string;
  projectId: string;
  traceId: string;
  timestamp: string;
}

export interface WorkerLiveStatusCard {
  botId: string;
  name: string;
  shortName: string;
  roleLabel: string;
  stageTag: string;
  readOnly: boolean;
  state: WorkerExecutionState;
  currentTask: {
    title: string;
    projectId: string;
    moleculeIds: string[];
    traceId: string;
    startedAt: string;
    startedAtMs: number;
    elapsedSec: number;
    stageLabel: string;
    proposalId?: string;
    handoffId?: string;
    taskId?: string;
    handoffStatus?: string;
  } | null;
  metrics: {
    totalRuns: number;
    completedTasks: number;
    pendingApprovals: number;
    avgDurationSec: number;
    auditedCalls: number;
  };
  intermediateArtifacts: WorkerIntermediateArtifact[];
  humanInteractions: WorkerHumanInteraction[];
  lastHeartbeatAt: string | null;
}

export interface WorkerTopologyEdge {
  from: string;
  to: string;
  label: string;
  count: number;
  active: boolean;
}

export interface DelegatedReviewPolicyItem {
  policyId: string;
  domainLabel: string;
  delegatedBotId: string;
  delegatedBotName: string;
  proposalTypes: string[];
  projectScope: string;
  minConfidenceScore: number;
  enabled: boolean;
  grantorActor: string | null;
  grantorRole: string | null;
  grantedAt: string | null;
  autoApprovedCount: number;
  lastAutoApprovedAt: string | null;
  description: string;
}

export interface WorkerTelemetrySnapshot {
  generatedAt: string;
  projectScope: string;
  summary: {
    totalWorkers: number;
    executingCount: number;
    awaitingHumanCount: number;
    standbyCount: number;
    errorCount: number;
    activeAi4sJobs: number;
    activeCroHandoffs: number;
    totalHumanInteractions: number;
    auditChainValid: boolean;
  };
  workers: WorkerLiveStatusCard[];
  topologyEdges: WorkerTopologyEdge[];
}

interface OpenBotBridgeStatus {
  ok: boolean;
  gatewayBaseUrl: string;
  liveGatewayOnline: boolean;
  gatewayLatencyMs: number | null;
  bridgeMode: 'live_openbot_connected' | 'embedded_mcp_postmessage_bridge';
  mcpEndpoints: {
    jsonRpc: string;
    restTools: string;
    restInvoke: string;
    toolCount: number;
    tools: string[];
  };
  postMessageProtocol: {
    inbound: string[];
    outbound: string[];
  };
  croMailChannel: {
    senderAuthorized: boolean;
    senderEmail: string;
    activeHandoffsCount: number;
    closedOrAckedHandoffsCount: number;
  };
  delegationEnabledCount: number;
  frontendRobots: Array<{
    botId: string;
    name: string;
    capabilities: string[];
  }>;
}

interface DigitalWorkerCommandCenterProps {
  activeProjectId: string;
  activeProjectName: string;
  identity: OpenBotIdentity;
  onOpenProposal: (proposalId: string) => void;
  onSwitchProject: (projectId: string) => void;
}

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  human_gate: { x: 110, y: 155 },
  'daibai-steward': { x: 280, y: 80 },
  bot_medchem_designer: { x: 470, y: 155 },
  'openbot-cro-coordinator': { x: 675, y: 72 },
  bot_fto_analyst: { x: 675, y: 235 },
  bot_pcc_writer: { x: 870, y: 155 },
  bot_qa_auditor: { x: 1045, y: 155 },
};

function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  if (safe < 60) return `00:${String(safe).padStart(2, '0')}`;
  if (safe < 3600) {
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function getStateMeta(state: WorkerExecutionState, dark: boolean) {
  switch (state) {
    case 'executing':
      return {
        label: '执行中',
        dot: '#10b981',
        stroke: '#10b981',
        badge: dark
          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
          : 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'awaiting_human':
      return {
        label: '待人工核准',
        dot: '#f59e0b',
        stroke: '#f59e0b',
        badge: dark
          ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
          : 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'error':
      return {
        label: '异常告警',
        dot: '#ef4444',
        stroke: '#ef4444',
        badge: dark
          ? 'bg-rose-500/20 text-rose-300 border-rose-400/40'
          : 'bg-rose-50 text-rose-800 border-rose-200',
      };
    case 'standby':
    default:
      return {
        label: '待命就绪',
        dot: '#64748b',
        stroke: dark ? '#475569' : '#94a3b8',
        badge: dark
          ? 'bg-slate-700/60 text-slate-300 border-slate-600'
          : 'bg-slate-100 text-slate-600 border-slate-200',
      };
  }
}

const ARTIFACT_KIND_LABELS: Record<WorkerIntermediateArtifact['kind'], string> = {
  ai4s_job: 'AI4S 计算',
  proposal: '业务提案',
  cro_handoff: 'CRO 盲样',
  knowledge_asset: '知识资产',
  mcp_audit: 'MCP 留痕',
};

export const DigitalWorkerCommandCenter: React.FC<DigitalWorkerCommandCenterProps> = ({
  activeProjectId,
  activeProjectName,
  identity,
  onOpenProposal,
  onSwitchProject,
}) => {
  const [scopeMode, setScopeMode] = useState<'ALL' | 'CURRENT'>('ALL');
  const [bigScreen, setBigScreen] = useState<boolean>(false);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<WorkerTelemetrySnapshot | null>(null);
  const [delegationPolicies, setDelegationPolicies] = useState<DelegatedReviewPolicyItem[]>([]);
  const [togglingPolicyId, setTogglingPolicyId] = useState<string | null>(null);
  const [syncingPending, setSyncingPending] = useState<boolean>(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [selectedBotId, setSelectedBotId] = useState<string>('bot_medchem_designer');
  const [retryingBotId, setRetryingBotId] = useState<string | null>(null);
  const [resettingBotId, setResettingBotId] = useState<string | null>(null);
  const [pollingCroHandoffId, setPollingCroHandoffId] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<OpenBotBridgeStatus | null>(null);
  const [runningBridgeAction, setRunningBridgeAction] = useState<string | null>(null);
  const [bridgeActionFeedback, setBridgeActionFeedback] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const detailSectionRef = useRef<HTMLDivElement | null>(null);
  const croMailSectionRef = useRef<HTMLDivElement | null>(null);

  const handleRetryErrorWorker = async (worker: WorkerLiveStatusCard) => {
    const targetProject = worker.currentTask?.projectId || activeProjectId;
    setRetryingBotId(worker.botId);
    setSyncMessage(null);
    try {
      const headers = await buildAuthHeaders(identity);
      // First clear stale error telemetry so the UI reflects active recovery, then trigger autonomous cycle
      await fetch('/api/integration/openbot/worker-telemetry', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          botId: worker.botId,
          botName: worker.name,
          status: 'completed',
          projectId: targetProject,
          taskTitle: worker.currentTask?.title || '异常恢复重试',
          summary: `由 ${identity.actor} 在数字人指挥台发起异常重试推进`,
        }),
      });
      const res = await fetch('/api/integration/openbot/autonomous-cycle', {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: targetProject }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      setSyncMessage(
        res.ok
          ? `已重置 ${worker.name} 并重新触发 ${targetProject} 自主推进闭环`
          : body.message || `重试 ${worker.name} 失败 (HTTP ${res.status})`,
      );
      await fetchTelemetry();
    } catch {
      setSyncMessage(`重试 ${worker.name} 失败：网络不可达`);
    } finally {
      setRetryingBotId(null);
    }
  };

  const handleResetErrorWorker = async (worker: WorkerLiveStatusCard) => {
    setResettingBotId(worker.botId);
    setSyncMessage(null);
    try {
      const headers = await buildAuthHeaders(identity);
      const res = await fetch('/api/integration/openbot/worker-telemetry', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          botId: worker.botId,
          botName: worker.name,
          status: 'completed',
          projectId: worker.currentTask?.projectId || activeProjectId,
          taskTitle: worker.currentTask?.title || '异常告警已确认',
          summary: `由 ${identity.actor} 确认异常并恢复为待命就绪`,
        }),
      });
      setSyncMessage(
        res.ok ? `已将 ${worker.name} 恢复为待命就绪状态` : `恢复待命失败 (HTTP ${res.status})`,
      );
      await fetchTelemetry();
    } catch {
      setSyncMessage(`恢复待命失败：网络不可达`);
    } finally {
      setResettingBotId(null);
    }
  };

  const handleSelectWorker = (botId: string, scrollToDetail = false) => {
    setSelectedBotId(botId);
    if (scrollToDetail) {
      window.setTimeout(() => {
        detailSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
    }
  };

  const fetchTelemetry = useCallback(async () => {
    const load = async (allowRefresh: boolean): Promise<void> => {
      const scopeParam = scopeMode === 'ALL' ? 'ALL' : activeProjectId;
      const headers = await buildAuthHeaders(identity);
      const [res, polRes, bridgeRes] = await Promise.all([
        fetch(
          `/api/integration/openbot/worker-telemetry?projectId=${encodeURIComponent(scopeParam)}`,
          { headers },
        ),
        fetch('/api/integration/openbot/delegation-policies', { headers }),
        fetch('/api/integration/openbot/bridge-status', { headers }),
      ]);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        if (allowRefresh && res.status === 401 && identity.actor.includes('@')) {
          await refreshOpenBotAuthorization(identity);
          return load(false);
        }
        setError(body.message || '数字人状态暂时没有加载出来，请刷新页面。');
        return;
      }
      const data = (await res.json()) as WorkerTelemetrySnapshot;
      setSnapshot(data);
      if (polRes.ok) {
        const polData = (await polRes.json()) as { policies?: DelegatedReviewPolicyItem[] };
        if (Array.isArray(polData.policies)) {
          setDelegationPolicies(polData.policies);
        }
      }
      if (bridgeRes.ok) {
        const bridgeData = (await bridgeRes.json()) as OpenBotBridgeStatus;
        if (bridgeData.ok) {
          setBridgeStatus(bridgeData);
        }
      }
      setError(null);
    };
    try {
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '数字人状态暂时没有加载出来。');
    } finally {
      setLoading(false);
    }
  }, [scopeMode, activeProjectId, identity]);

  const handleQuickPollCroMail = async (handoffId: string) => {
    setPollingCroHandoffId(handoffId);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/poll-inbox', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: '{}',
      });
      const body = (await res.json().catch(() => ({}))) as {
        checkedCount?: number;
        matchedCount?: number;
        message?: string;
      };
      if (!res.ok) {
        setError(body.message || `查收 CRO 回信失败 (HTTP ${res.status})`);
      } else {
        setSyncMessage(
          `CRO 邮件巡检完成（核查 ${body.checkedCount ?? 0} 封，新推进 ${body.matchedCount ?? 0} 条）。若需直接接入 CRO 回信，请在下方双向邮件台账操作。`,
        );
        await fetchTelemetry();
      }
    } catch {
      setError('查收 CRO 回信失败：网络不可达');
    } finally {
      setPollingCroHandoffId(null);
    }
  };

  const handleRunFrontendBotAction = async (
    botId: string,
    action: string,
    label: string,
    payload: Record<string, unknown> = {},
  ) => {
    const key = `${botId}:${action}`;
    setRunningBridgeAction(key);
    setBridgeActionFeedback(null);
    setError(null);
    try {
      const res = await fetch('/api/integration/openbot/frontend-bot/participate', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify({
          botId,
          action,
          projectId: activeProjectId,
          payload,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        traceId?: string;
        message?: string;
        result?: Record<string, unknown>;
      };
      if (!res.ok || body.ok === false) {
        setError(body.message || `前端机器人执行「${label}」被拦截 (HTTP ${res.status})`);
        return;
      }
      const proposalObj = body.result?.proposal as { proposalId?: string } | undefined;
      const handoffObj = body.result?.handoff as { taskId?: string; status?: string } | undefined;
      const extras = [
        proposalObj?.proposalId ? `提案 ${proposalObj.proposalId}` : '',
        handoffObj?.taskId ? `工单 ${handoffObj.taskId} (${handoffObj.status})` : '',
        body.traceId ? `trace ${body.traceId}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      setBridgeActionFeedback(`前端机器人已协同完成「${label}」（管线 ${activeProjectId}${extras ? ` · ${extras}` : ''}）。`);
      await fetchTelemetry();
    } catch (err) {
      setError(err instanceof Error ? err.message : `触发前端机器人「${label}」失败`);
    } finally {
      setRunningBridgeAction(null);
    }
  };

  const handleSyncPendingToOpenBot = async (proposalId?: string) => {
    setSyncingPending(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/integration/openbot/proposals/sync-pending', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify(proposalId ? { proposalId } : {}),
      });
      const body = (await res.json().catch(() => ({}))) as {
        syncedCount?: number;
        message?: string;
      };
      if (!res.ok) {
        setError(body.message || `HTTP ${res.status}`);
        return;
      }
      setSyncMessage(
        `已向 OpenBot 前端数字人同步 ${body.syncedCount ?? 0} 条待审提案（已开启自动核准的方向将自动放行）`,
      );
      window.setTimeout(() => {
        void fetchTelemetry();
      }, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : '同步待审提案失败');
    } finally {
      setSyncingPending(false);
    }
  };

  const handleToggleDelegation = async (policy: DelegatedReviewPolicyItem) => {
    setTogglingPolicyId(policy.policyId);
    try {
      const res = await fetch(
        `/api/integration/openbot/delegation-policies/${encodeURIComponent(policy.policyId)}`,
        {
          method: 'PUT',
          headers: await buildAuthHeaders(identity),
          body: JSON.stringify({ enabled: !policy.enabled }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        policy?: DelegatedReviewPolicyItem;
        message?: string;
      };
      if (!res.ok) {
        setError(body.message || `HTTP ${res.status}`);
        return;
      }
      if (body.policy) {
        setDelegationPolicies((prev) =>
          prev.map((p) => (p.policyId === body.policy!.policyId ? body.policy! : p)),
        );
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新授权策略失败');
    } finally {
      setTogglingPolicyId(null);
    }
  };

  useEffect(() => {
    void fetchTelemetry();
  }, [fetchTelemetry]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void fetchTelemetry();
    }, 5000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchTelemetry]);

  // 1-second live wall clock & task elapsed timer
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const sortedWorkers = useMemo(() => {
    if (!snapshot) return [];
    const order: Record<WorkerExecutionState, number> = {
      executing: 0,
      awaiting_human: 1,
      error: 2,
      standby: 3,
    };
    return [...snapshot.workers].sort((a, b) => order[a.state] - order[b.state]);
  }, [snapshot]);

  const selectedWorker = useMemo(() => {
    if (!snapshot) return null;
    return (
      snapshot.workers.find((w) => w.botId === selectedBotId) ??
      sortedWorkers[0] ??
      snapshot.workers[0] ??
      null
    );
  }, [snapshot, selectedBotId, sortedWorkers]);

  const wallClock = useMemo(() => {
    return new Date(nowMs).toLocaleTimeString('zh-CN', { hour12: false });
  }, [nowMs]);

  const containerClass = bigScreen
    ? 'fixed inset-0 z-[55] overflow-y-auto bg-slate-950 text-slate-100 p-6 space-y-5'
    : 'space-y-5';

  const cardClass = bigScreen
    ? 'rounded-xl border border-slate-800 bg-slate-900/80 shadow-lg'
    : 'rounded-xl border border-slate-200 bg-white shadow-2xs';

  const subTextClass = bigScreen ? 'text-slate-400' : 'text-slate-500';
  const titleTextClass = bigScreen ? 'text-white' : 'text-slate-900';

  return (
    <div className={containerClass}>
      {/* Top Command Header */}
      <div className={`${cardClass} px-5 py-4 flex flex-wrap items-center justify-between gap-4`}>
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-sky-600 text-white">
              <Radio className="w-4 h-4" />
            </span>
            <div>
              <h1 className={`text-base font-semibold tracking-tight ${titleTextClass}`}>
                灵犀药枢 · 数字人动态运行指挥台
              </h1>
              <p className={`text-xs ${subTextClass}`}>
                实时观测全部研发数字人的任务状态、执行耗时、中间成果与真人门控交互记录（支持指挥大屏演示）
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div
            className={`inline-flex items-center rounded-lg p-0.5 border ${
              bigScreen ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={() => setScopeMode('ALL')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                scopeMode === 'ALL'
                  ? bigScreen
                    ? 'bg-sky-600 text-white'
                    : 'bg-white text-slate-900 shadow-2xs'
                  : subTextClass
              }`}
            >
              全管线指挥全景
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('CURRENT')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                scopeMode === 'CURRENT'
                  ? bigScreen
                    ? 'bg-sky-600 text-white'
                    : 'bg-white text-slate-900 shadow-2xs'
                  : subTextClass
              }`}
            >
              当前管线 ({activeProjectId})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium ${
              bigScreen
                ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {autoRefresh ? <Pause className="w-3.5 h-3.5 text-emerald-500" /> : <Play className="w-3.5 h-3.5" />}
            {autoRefresh ? '实时轮询 5s' : '已暂停轮询'}
          </button>

          <button
            type="button"
            onClick={() => void fetchTelemetry()}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium ${
              bigScreen
                ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>

          <button
            type="button"
            disabled={syncingPending}
            onClick={() => void handleSyncPendingToOpenBot()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {syncingPending ? '同步中...' : '同步待审给前端数字人'}
          </button>

          <button
            type="button"
            onClick={() => setBigScreen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium"
          >
            {bigScreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {bigScreen ? '退出指挥大屏' : '进入指挥大屏模式'}
          </button>

          <span
            className={`font-mono text-xs px-2.5 py-1.5 rounded-lg border tabular-nums ${
              bigScreen
                ? 'border-slate-700 bg-slate-900 text-sky-300'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            {wallClock}
          </span>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          遥测加载提示：{error}
        </div>
      )}
      {syncMessage && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
          {syncMessage}
        </div>
      )}

      {/* KPI Summary Strip */}
      {snapshot && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          {[
            {
              label: '正在执行中',
              value: snapshot.summary.executingCount,
              accent: 'text-emerald-500',
              sub: '实时活跃数字人',
            },
            {
              label: '等待人工核准',
              value: snapshot.summary.awaitingHumanCount,
              accent: 'text-amber-500',
              sub: '处于人工门控节点',
            },
            {
              label: '待命就绪',
              value: snapshot.summary.standbyCount,
              accent: bigScreen ? 'text-slate-300' : 'text-slate-700',
              sub: '事件总线热待命',
            },
            {
              label: 'AI4S 科学作业',
              value: snapshot.summary.activeAi4sJobs,
              accent: 'text-sky-500',
              sub: '已完成/追踪计算',
            },
            {
              label: '人机交互记录',
              value: snapshot.summary.totalHumanInteractions,
              accent: 'text-violet-500',
              sub: '提案/签核/外协闭环',
            },
            {
              label: 'GxP 审计链',
              value: snapshot.summary.auditChainValid ? 'VALID' : 'CHECK',
              accent: snapshot.summary.auditChainValid ? 'text-emerald-500' : 'text-rose-500',
              sub: scopeMode === 'ALL' ? '全管线防篡改校验' : activeProjectName.slice(0, 12),
            },
          ].map((kpi) => (
            <div key={kpi.label} className={`${cardClass} px-4 py-3`}>
              <div className={`text-[11px] font-medium ${subTextClass}`}>{kpi.label}</div>
              <div className={`text-2xl font-bold font-mono tabular-nums mt-1 ${kpi.accent}`}>
                {kpi.value}
              </div>
              <div className={`text-[10px] mt-0.5 ${subTextClass}`}>{kpi.sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Interactive Live SVG Execution Topology */}
      {snapshot && (
        <div className={`${cardClass} p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className={`text-sm font-semibold flex items-center gap-2 ${titleTextClass}`}>
                <Activity className="w-4 h-4 text-sky-500" />
                数字人动态运行拓扑图（Live Multi-Agent Orchestration Graph）
              </h2>
              <p className={`text-xs ${subTextClass}`}>
                点击任意数字人节点即可在下方查看该数字人的实时任务耗时、中间成果与真人交互明细
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                执行中
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                待人工核准
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                待命就绪
              </span>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <svg
              viewBox="0 0 1160 310"
              className="w-full min-w-[820px] h-[270px]"
              role="img"
              aria-label="数字人动态运行拓扑图"
            >
              <defs>
                <marker
                  id="arrow-active"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#0ea5e9" />
                </marker>
                <marker
                  id="arrow-idle"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={bigScreen ? '#475569' : '#94a3b8'} />
                </marker>
              </defs>

              {/* Background grid dots for command feel */}
              <rect
                x="0"
                y="0"
                width="1160"
                height="310"
                rx="12"
                fill={bigScreen ? '#020617' : '#f8fafc'}
                stroke={bigScreen ? '#1e293b' : '#e2e8f0'}
              />

              {/* Topology Edges */}
              {snapshot.topologyEdges.map((edge) => {
                const p1 = NODE_POSITIONS[edge.from];
                const p2 = NODE_POSITIONS[edge.to];
                if (!p1 || !p2) return null;
                const mx = (p1.x + p2.x) / 2;
                const my = (p1.y + p2.y) / 2 - 12;
                return (
                  <g key={`${edge.from}->${edge.to}`}>
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={edge.active ? '#0ea5e9' : bigScreen ? '#334155' : '#cbd5e1'}
                      strokeWidth={edge.active ? 2.5 : 1.5}
                      strokeDasharray={edge.active ? '8 5' : 'none'}
                      markerEnd={edge.active ? 'url(#arrow-active)' : 'url(#arrow-idle)'}
                    >
                      {edge.active && (
                        <animate
                          attributeName="stroke-dashoffset"
                          from="26"
                          to="0"
                          dur="1.4s"
                          repeatCount="indefinite"
                        />
                      )}
                    </line>
                    <rect
                      x={mx - 48}
                      y={my - 10}
                      width="96"
                      height="19"
                      rx="9"
                      fill={bigScreen ? '#0f172a' : '#ffffff'}
                      stroke={edge.active ? '#0ea5e9' : bigScreen ? '#334155' : '#e2e8f0'}
                    />
                    <text
                      x={mx}
                      y={my + 3}
                      textAnchor="middle"
                      fontSize="10"
                      fill={edge.active ? '#38bdf8' : bigScreen ? '#94a3b8' : '#475569'}
                      fontWeight="600"
                    >
                      {edge.label} ({edge.count})
                    </text>
                  </g>
                );
              })}

              {/* Human Gate Node */}
              <g>
                <rect
                  x={NODE_POSITIONS.human_gate.x - 68}
                  y={NODE_POSITIONS.human_gate.y - 34}
                  width="136"
                  height="68"
                  rx="12"
                  fill={bigScreen ? '#1e293b' : '#ffffff'}
                  stroke="#0284c7"
                  strokeWidth="2"
                />
                <text
                  x={NODE_POSITIONS.human_gate.x}
                  y={NODE_POSITIONS.human_gate.y - 6}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="700"
                  fill={bigScreen ? '#f8fafc' : '#0f172a'}
                >
                  科学家 / PM 门控
                </text>
                <text
                  x={NODE_POSITIONS.human_gate.x}
                  y={NODE_POSITIONS.human_gate.y + 14}
                  textAnchor="middle"
                  fontSize="10"
                  fill={bigScreen ? '#7dd3fc' : '#0369a1'}
                >
                  Human-in-the-Loop
                </text>
              </g>

              {/* Digital Worker Nodes */}
              {snapshot.workers
                .filter((w) => NODE_POSITIONS[w.botId])
                .map((worker) => {
                  const pos = NODE_POSITIONS[worker.botId];
                  const meta = getStateMeta(worker.state, bigScreen);
                  const isSelected = selectedWorker?.botId === worker.botId;
                  const elapsed =
                    worker.currentTask && worker.state !== 'standby'
                      ? formatDuration(
                          Math.max(
                            worker.currentTask.elapsedSec,
                            Math.floor((nowMs - worker.currentTask.startedAtMs) / 1000),
                          ),
                        )
                      : '待命';
                  return (
                    <g
                      key={worker.botId}
                      onClick={() => setSelectedBotId(worker.botId)}
                      className="cursor-pointer"
                    >
                      {(worker.state === 'executing' || worker.state === 'awaiting_human') && (
                        <circle
                          cx={pos.x}
                          cy={pos.y}
                          r="46"
                          fill="none"
                          stroke={meta.dot}
                          strokeWidth="2"
                          opacity="0.45"
                        >
                          <animate
                            attributeName="r"
                            values="42;58;42"
                            dur="2.2s"
                            repeatCount="indefinite"
                          />
                          <animate
                            attributeName="opacity"
                            values="0.55;0.08;0.55"
                            dur="2.2s"
                            repeatCount="indefinite"
                          />
                        </circle>
                      )}
                      <rect
                        x={pos.x - 74}
                        y={pos.y - 36}
                        width="148"
                        height="72"
                        rx="12"
                        fill={
                          isSelected
                            ? bigScreen
                              ? '#1e3a5f'
                              : '#eff6ff'
                            : bigScreen
                              ? '#0f172a'
                              : '#ffffff'
                        }
                        stroke={isSelected ? '#0ea5e9' : meta.stroke}
                        strokeWidth={isSelected ? 2.5 : 1.75}
                      />
                      <circle cx={pos.x - 56} cy={pos.y - 16} r="5" fill={meta.dot} />
                      <text
                        x={pos.x - 45}
                        y={pos.y - 12}
                        fontSize="12"
                        fontWeight="700"
                        fill={bigScreen ? '#f8fafc' : '#0f172a'}
                      >
                        {worker.shortName}
                      </text>
                      <text
                        x={pos.x}
                        y={pos.y + 6}
                        textAnchor="middle"
                        fontSize="10"
                        fill={bigScreen ? '#94a3b8' : '#475569'}
                      >
                        {meta.label} · {elapsed}
                      </text>
                      <text
                        x={pos.x}
                        y={pos.y + 23}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontFamily="monospace"
                        fill={bigScreen ? '#64748b' : '#64748b'}
                      >
                        {worker.currentTask?.projectId || worker.stageTag}
                      </text>
                    </g>
                  );
                })}
            </svg>
          </div>
        </div>
      )}

      {/* Human-Authorized Delegated Auto-Review Control Panel */}
      {delegationPolicies.length > 0 && (
        <div className={`${cardClass} p-5 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className={`text-sm font-semibold flex items-center gap-2 ${titleTextClass}`}>
                <UserCheck className="w-4 h-4 text-emerald-500" />
                真人授权委托 · 前端方向数字人自动核准策略（全流程不中断）
              </h2>
              <p className={`text-xs ${subTextClass}`}>
                开启对应方向授权后，研发平台数字人提交的待审提案将推送至前端负责该方向的数字人自动核准并流转下一阶段，全程写入 SHA-256 委托签章审计链，随时可一键撤销。
              </p>
            </div>
            <span className={`font-mono text-[11px] ${subTextClass}`}>
              已开启 {delegationPolicies.filter((p) => p.enabled).length} / {delegationPolicies.length} 个方向
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
            {delegationPolicies.map((pol) => {
              const busy = togglingPolicyId === pol.policyId;
              return (
                <div
                  key={pol.policyId}
                  className={`p-3 rounded-lg border text-xs flex flex-col justify-between gap-2.5 ${
                    pol.enabled
                      ? bigScreen
                        ? 'bg-emerald-950/30 border-emerald-500/40'
                        : 'bg-emerald-50/50 border-emerald-200'
                      : bigScreen
                        ? 'bg-slate-950/60 border-slate-800'
                        : 'bg-slate-50/60 border-slate-200'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className={`font-semibold ${titleTextClass}`}>{pol.domainLabel}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          pol.enabled
                            ? 'bg-emerald-500/20 text-emerald-600'
                            : 'bg-slate-200/70 text-slate-600'
                        }`}
                      >
                        {pol.enabled ? '已授权自动' : '人工逐条'}
                      </span>
                    </div>
                    <div className={`font-mono text-[10px] ${subTextClass}`}>
                      受托数字人：{pol.delegatedBotName}
                    </div>
                    <div className={`font-mono text-[10px] ${subTextClass}`}>
                      门槛：置信度 ≥ {Math.round(pol.minConfidenceScore * 100)}% · 已自动放行 {pol.autoApprovedCount} 次
                    </div>
                    {pol.enabled && pol.grantorActor && (
                      <div className="text-[10px] text-emerald-600 font-medium">
                        授权人：{pol.grantorActor}（{pol.grantorRole}）
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busy || identity.role === 'QA 合规官' || identity.role === '外部 CRO'}
                    onClick={() => void handleToggleDelegation(pol)}
                    className={`w-full py-1.5 px-2.5 rounded-md font-medium text-[11px] transition-colors disabled:opacity-50 ${
                      pol.enabled
                        ? 'bg-slate-800 hover:bg-slate-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    {busy ? '更新中...' : pol.enabled ? '撤销自动核准授权' : '真人授权自动核准'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Worker Status Cards Grid */}
      {snapshot && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {sortedWorkers.map((worker) => {
            const meta = getStateMeta(worker.state, bigScreen);
            const isSelected = selectedWorker?.botId === worker.botId;
            const liveElapsedSec =
              worker.currentTask && worker.state !== 'standby'
                ? Math.max(
                    worker.currentTask.elapsedSec,
                    Math.floor((nowMs - worker.currentTask.startedAtMs) / 1000),
                  )
                : 0;
            return (
              <div
                key={worker.botId}
                onClick={() => handleSelectWorker(worker.botId, true)}
                className={`${cardClass} p-4 cursor-pointer transition-all ${
                  isSelected
                    ? bigScreen
                      ? 'ring-2 ring-sky-400 border-sky-500'
                      : 'ring-2 ring-sky-500/40 border-sky-400'
                    : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Bot className="w-4 h-4 text-sky-500 shrink-0" />
                      <h3 className={`text-sm font-semibold truncate ${titleTextClass}`}>
                        {worker.name}
                      </h3>
                    </div>
                    <div className={`text-[11px] mt-0.5 font-mono ${subTextClass}`}>
                      {worker.botId} · {worker.roleLabel}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border ${meta.badge}`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        worker.state === 'executing' ? 'animate-pulse' : ''
                      }`}
                      style={{ backgroundColor: meta.dot }}
                    />
                    {meta.label}
                  </span>
                </div>

                {/* Current Task or Standby Box */}
                <div
                  className={`mt-3 p-2.5 rounded-lg border text-xs ${
                    worker.state === 'error'
                      ? bigScreen
                        ? 'bg-rose-950/40 border-rose-500/40'
                        : 'bg-rose-50/70 border-rose-200'
                      : bigScreen
                        ? 'bg-slate-950/70 border-slate-800'
                        : 'bg-slate-50 border-slate-200/80'
                  }`}
                >
                  {worker.currentTask ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-medium text-[11px] ${
                            worker.state === 'error' ? 'text-rose-600' : 'text-sky-500'
                          }`}
                        >
                          {worker.currentTask.stageLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-emerald-500">
                          <Clock className="w-3 h-3" />
                          {formatDuration(liveElapsedSec)}
                        </span>
                      </div>
                      <div className={`font-medium line-clamp-2 ${titleTextClass}`}>
                        {worker.currentTask.title}
                      </div>
                      {worker.state === 'error' && worker.intermediateArtifacts[0]?.summary && (
                        <div className="text-[11px] text-rose-700 line-clamp-2 leading-snug">
                          原因：{worker.intermediateArtifacts[0].summary}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className={`font-mono text-[10px] ${subTextClass}`}>
                          {worker.currentTask.projectId}
                          {worker.currentTask.moleculeIds.length > 0
                            ? ` · ${worker.currentTask.moleculeIds.slice(0, 3).join(', ')}`
                            : ''}
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {worker.currentTask.proposalId && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenProposal(worker.currentTask!.proposalId!);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[10px]"
                            >
                              去核准 ({worker.currentTask.proposalId})
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                          {worker.currentTask.handoffId &&
                            (worker.currentTask.handoffStatus === 'email_sent' ||
                              worker.currentTask.handoffStatus === 'followup_sent' ||
                              worker.currentTask.handoffStatus === 'queued_for_bot') &&
                            identity.role !== 'QA 合规官' &&
                            identity.role !== '外部 CRO' && (
                              <>
                                <button
                                  type="button"
                                  disabled={pollingCroHandoffId === worker.currentTask.handoffId}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleQuickPollCroMail(worker.currentTask!.handoffId!);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-700 text-white font-semibold text-[10px] disabled:opacity-50"
                                >
                                  {pollingCroHandoffId === worker.currentTask.handoffId
                                    ? '查收中...'
                                    : '查收 CRO 回信'}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    croMailSectionRef.current?.scrollIntoView({
                                      behavior: 'smooth',
                                      block: 'start',
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-medium text-[10px]"
                                >
                                  回信闭环台账
                                </button>
                              </>
                            )}
                          {worker.state === 'error' &&
                            identity.role !== 'QA 合规官' &&
                            identity.role !== '外部 CRO' && (
                              <>
                                <button
                                  type="button"
                                  disabled={retryingBotId === worker.botId}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleRetryErrorWorker(worker);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold text-[10px] disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`w-2.5 h-2.5 ${retryingBotId === worker.botId ? 'animate-spin' : ''}`}
                                  />
                                  {retryingBotId === worker.botId ? '重试中...' : '一键重试推进'}
                                </button>
                                <button
                                  type="button"
                                  disabled={resettingBotId === worker.botId}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleResetErrorWorker(worker);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-medium text-[10px] disabled:opacity-50"
                                >
                                  {resettingBotId === worker.botId ? '恢复中...' : '恢复待命'}
                                </button>
                              </>
                            )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className={`flex items-center justify-between ${subTextClass}`}>
                      <span>当前无在途任务，监听事件总线随时待命</span>
                      <span className="font-mono text-[10px]">
                        {worker.lastHeartbeatAt ? `最近活跃 ${worker.lastHeartbeatAt.slice(11)}` : '热待命'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Compact Metrics Row */}
                <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                  {[
                    { k: '累计触发', v: worker.metrics.totalRuns },
                    { k: '已完成', v: worker.metrics.completedTasks },
                    { k: '待核准', v: worker.metrics.pendingApprovals },
                    { k: '审计留痕', v: worker.metrics.auditedCalls },
                  ].map((m) => (
                    <div
                      key={m.k}
                      className={`py-1.5 rounded border ${
                        bigScreen ? 'border-slate-800 bg-slate-950/50' : 'border-slate-100 bg-slate-50/60'
                      }`}
                    >
                      <div className={`text-xs font-bold font-mono tabular-nums ${titleTextClass}`}>
                        {m.v}
                      </div>
                      <div className={`text-[10px] ${subTextClass}`}>{m.k}</div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Worker Deep-Dive Dual Panel */}
      {selectedWorker && (
        <div ref={detailSectionRef} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Left: Intermediate Artifacts & Audited MCP Calls */}
          <div className={`${cardClass} p-5 space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className={`text-sm font-semibold flex items-center gap-2 ${titleTextClass}`}>
                <Cpu className="w-4 h-4 text-sky-500" />
                {selectedWorker.name} · 中间成果与执行产物
              </h3>
              <span className={`font-mono text-[11px] ${subTextClass}`}>
                共 {selectedWorker.intermediateArtifacts.length} 项
              </span>
            </div>

            {selectedWorker.intermediateArtifacts.length === 0 ? (
              <div className={`p-6 text-center text-xs rounded-lg border border-dashed ${subTextClass}`}>
                该数字人当前暂无中间产物，触发相关管线事件后将自动沉淀 AI4S 作业、提案与知识库文档。
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                {selectedWorker.intermediateArtifacts.map((art) => (
                  <div
                    key={`${art.kind}-${art.id}`}
                    className={`p-3 rounded-lg border text-xs space-y-1 ${
                      bigScreen
                        ? 'bg-slate-950/70 border-slate-800'
                        : 'bg-slate-50/70 border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold text-sky-500">
                        <FileText className="w-3 h-3" />
                        {ARTIFACT_KIND_LABELS[art.kind]} · {art.projectId}
                      </span>
                      <span className={`font-mono text-[10px] ${subTextClass}`}>
                        {art.status} · {art.timestamp}
                      </span>
                    </div>
                    <div className={`font-semibold ${titleTextClass}`}>{art.title}</div>
                    <p className={`leading-relaxed ${subTextClass}`}>{art.summary}</p>
                    <div className="flex items-center justify-between pt-1">
                      <span className={`font-mono text-[10px] ${subTextClass}`}>
                        {art.auditEventId ? `auditEventId: ${art.auditEventId}` : `ID: ${art.id}`}
                      </span>
                      {art.linkUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            if (art.linkUrl?.startsWith('/?openProposal=')) {
                              const pid = decodeURIComponent(art.linkUrl.replace('/?openProposal=', ''));
                              onOpenProposal(pid);
                            } else if (art.linkUrl) {
                              window.open(art.linkUrl, '_blank', 'noopener,noreferrer');
                            }
                          }}
                          className="inline-flex items-center gap-1 text-sky-500 hover:underline font-medium text-[11px]"
                        >
                          查看成果
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Human <-> Digital Worker Interaction Timeline */}
          <div className={`${cardClass} p-5 space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className={`text-sm font-semibold flex items-center gap-2 ${titleTextClass}`}>
                <Users className="w-4 h-4 text-violet-500" />
                {selectedWorker.name} · 数字人与真人交互记录
              </h3>
              <span className={`font-mono text-[11px] ${subTextClass}`}>
                共 {selectedWorker.humanInteractions.length} 条
              </span>
            </div>

            {selectedWorker.humanInteractions.length === 0 ? (
              <div className={`p-6 text-center text-xs rounded-lg border border-dashed ${subTextClass}`}>
                暂无该数字人与真人的审批/交接记录。
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                {selectedWorker.humanInteractions.map((inter) => {
                  const isHumanToBot = inter.direction === 'human_to_bot';
                  const isGate = inter.direction === 'compliance_gate';
                  return (
                    <div
                      key={inter.id}
                      className={`p-3 rounded-lg border text-xs space-y-1 ${
                        bigScreen
                          ? 'bg-slate-950/70 border-slate-800'
                          : 'bg-slate-50/70 border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            isGate
                              ? 'bg-rose-500/15 text-rose-500'
                              : isHumanToBot
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : 'bg-sky-500/15 text-sky-500'
                          }`}
                        >
                          {isGate ? (
                            <ShieldCheck className="w-3 h-3" />
                          ) : isHumanToBot ? (
                            <UserCheck className="w-3 h-3" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          {isGate
                            ? '合规门控拦截'
                            : isHumanToBot
                              ? '真人 → 数字人'
                              : '数字人 → 真人'}
                        </span>
                        <span className={`font-mono text-[10px] ${subTextClass}`}>
                          {inter.timestamp}
                        </span>
                      </div>
                      <div className={`font-semibold ${titleTextClass}`}>
                        {inter.actor}（{inter.role}）· {inter.action}
                      </div>
                      <p className={`leading-relaxed ${subTextClass}`}>{inter.detail}</p>
                      <div className="flex items-center justify-between pt-0.5 font-mono text-[10px]">
                        <button
                          type="button"
                          onClick={() => onSwitchProject(inter.projectId)}
                          className="text-sky-500 hover:underline"
                        >
                          管线: {inter.projectId}
                        </button>
                        {inter.traceId && (
                          <span className={subTextClass}>trace: {inter.traceId}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* OpenBot Seamless Bridge & Frontend Robot Participation Console */}
      {bridgeStatus && (
        <div className={`${cardClass} p-5 space-y-4`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className={`text-sm font-semibold flex items-center gap-2 ${titleTextClass}`}>
                <Bot className="w-4 h-4 text-sky-600" />
                OpenBot 无缝联调桥与前端机器人协同任务台
              </h2>
              <div className={`mt-1 flex flex-wrap items-center gap-2 text-xs font-mono ${subTextClass}`}>
                <span className={bridgeStatus.liveGatewayOnline ? 'text-emerald-600' : 'text-sky-600'}>
                  {bridgeStatus.liveGatewayOnline
                    ? `● OpenBot 实时网关在线 (${bridgeStatus.gatewayLatencyMs ?? 0}ms)`
                    : '● 灵犀内置 MCP + PostMessage 无缝协同桥就绪'}
                </span>
                <span aria-hidden="true">·</span>
                <span>MCP JSON-RPC ({bridgeStatus.mcpEndpoints.jsonRpc}) {bridgeStatus.mcpEndpoints.toolCount} 工具</span>
                <span aria-hidden="true">·</span>
                <span>
                  PostMessage 双向协议 ({(bridgeStatus.postMessageProtocol?.inbound ?? []).join(' / ') || '未登记'})
                </span>
              </div>
            </div>
            <div className={`text-xs font-mono tabular-nums ${subTextClass}`}>
              待闭环外协 {bridgeStatus.croMailChannel.activeHandoffsCount} · 已接单/闭环{' '}
              {bridgeStatus.croMailChannel.closedOrAckedHandoffsCount}
            </div>
          </div>

          {bridgeActionFeedback && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 text-xs">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{bridgeActionFeedback}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {[
              {
                botId: 'daibai-steward',
                action: 'inspect_project_progress',
                label: '大白管家 · 管线全景进度巡检',
                desc: '读取当前管线分子阶段、BYOM、平台资产、注册看板与邮件闭环指标',
                readOnly: true,
              },
              {
                botId: 'bot_medchem_designer',
                action: 'run_ai4s_and_propose',
                label: 'DMTA 数字人 · 触发 AI4S 并提报提案',
                desc: '通过前端机器人下发 3D 对接/ADMET 算力作业并自动挂起审核提案',
                readOnly: false,
              },
              {
                botId: 'openbot-cro-coordinator',
                action: 'cro_dispatch_and_email',
                label: 'CRO 外协数字人 · 脱敏发单并发信',
                desc: '校验白名单与 0 字节 SMILES 脱敏后外发盲样邮件并写入双向台账',
                readOnly: false,
              },
              {
                botId: 'openbot-cro-coordinator',
                action: 'cro_receive_and_review',
                label: 'CRO 外协数字人 · 查收结果并初审',
                desc: '扫描外部回信/审计信箱，自动解析 IC50/Z\' 并推进工单至待核准',
                readOnly: false,
              },
              {
                botId: 'bot_fto_analyst',
                action: 'verify_fto_and_sop',
                label: 'FTO 核查数字人 · 专利与 SOP 校验',
                desc: '检索 KnowledgeOS 空间核心专利 FTO 与测定 SOP 放行基线',
                readOnly: true,
              },
              {
                botId: 'bot_pcc_writer',
                action: 'draft_pcc_readiness',
                label: 'PCC 编撰数字人 · 起草申报就绪包',
                desc: '汇总湿实验指标与 CMC/注册进度，生成 PCC 候选物就绪提案',
                readOnly: false,
              },
            ].map((item) => {
              const actionKey = `${item.botId}:${item.action}`;
              const busy = runningBridgeAction === actionKey;
              const disabled =
                busy ||
                identity.role === '外部 CRO' ||
                (identity.role === 'QA 合规官' && !item.readOnly);
              return (
                <div
                  key={actionKey}
                  className={`p-3 rounded-lg border flex flex-col justify-between gap-2.5 text-xs ${
                    bigScreen ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50/70 border-slate-200'
                  }`}
                >
                  <div className="space-y-1">
                    <div className={`font-semibold ${titleTextClass}`}>{item.label}</div>
                    <div className={`text-[11px] leading-relaxed ${subTextClass}`}>{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      void handleRunFrontendBotAction(item.botId, item.action, item.label)
                    }
                    className="w-full py-1.5 px-3 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold disabled:opacity-45 whitespace-nowrap"
                  >
                    {busy ? '前端机器人协同执行中...' : `联动执行 (${activeProjectId})`}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div ref={croMailSectionRef}>
        <CroCommGovernancePanel
          activeProjectId={activeProjectId}
          identity={identity}
          bigScreen={bigScreen}
          onMailStateChanged={() => {
            void fetchTelemetry();
          }}
        />
      </div>

      {loading && !snapshot && (
        <div className={`${cardClass} p-8 text-center text-xs ${subTextClass}`}>
          正在加载数字人实时运行遥测数据...
        </div>
      )}
    </div>
  );
};
