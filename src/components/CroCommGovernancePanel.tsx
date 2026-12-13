import React, { useCallback, useEffect, useState } from 'react';
import {
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Send,
  Inbox,
  ArrowDownLeft,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import { buildAuthHeaders, type OpenBotIdentity } from '../services/knowledgeClient';

interface CroSenderIdentity {
  botId: string;
  botName: string;
  authorizedSenderEmail: string;
  senderDisplayName: string;
  replyToEmail: string;
  transportMode: 'smtp_live' | 'authorized_audit_outbox';
  enabled: boolean;
  grantorActor: string | null;
  grantorRole: string | null;
  grantedAt: string | null;
}

interface ProjectCroWhitelistEntry {
  entryId: string;
  projectId: string;
  email: string;
  croPartner: string;
  contactName: string;
  role: string;
  addedBy: string;
  addedVia: 'project_init' | 'nexpharma_web_ui' | 'openbot_cro_assistant';
  active: boolean;
  createdAt: string;
}

interface CroMailMetric {
  lotMaskedId: string;
  ic50Nm?: number;
  zPrime?: number;
  hergUm?: number;
  purityPct?: number;
}

interface CroMailMessageItem {
  messageId: string;
  projectId: string;
  taskId: string;
  handoffId?: string;
  direction: 'outbound' | 'inbound';
  from: string;
  to: string[];
  subject: string;
  bodyText: string;
  intent:
    | 'blind_dispatch'
    | 'reminder'
    | 'ack_receipt'
    | 'eta_update'
    | 'wet_lab_results'
    | 'clarification';
  status:
    | 'sent_live'
    | 'sent_audit_outbox'
    | 'received_pending'
    | 'processed'
    | 'quarantined_unwhitelisted';
  transportMode: 'openbot_live_gateway' | 'nexpharma_audit_mailbox' | 'cro_portal_sync';
  smilesRedacted: boolean;
  whitelistVerified: boolean;
  parsedMetrics?: CroMailMetric[];
  linkedProposalId?: string;
  createdAt: string;
  processedAt?: string;
}

interface CroHandoffBrief {
  handoffId: string;
  taskId: string;
  projectId: string;
  croPartner: string;
  taskType: string;
  moleculeIds: string[];
  status: 'queued_for_bot' | 'email_sent' | 'followup_sent' | 'cro_acked' | 'results_received' | 'closed';
  dueDate: string;
  lastUpdatedAt: string;
}

interface CroMailStats {
  totalOutbound: number;
  totalInbound: number;
  pendingInbound: number;
  processedInbound: number;
  quarantinedInbound: number;
}

interface CroCommGovernancePanelProps {
  activeProjectId: string;
  identity: OpenBotIdentity;
  bigScreen?: boolean;
  onMailStateChanged?: () => void;
}

const HANDOFF_STATUS_META: Record<
  CroHandoffBrief['status'],
  { label: string; glyph: string; tone: string }
> = {
  queued_for_bot: { label: '待外发', glyph: '○', tone: 'text-slate-500' },
  email_sent: { label: '已发盲样待回执', glyph: '△', tone: 'text-amber-600' },
  followup_sent: { label: '已催办跟进中', glyph: '△', tone: 'text-amber-600' },
  cro_acked: { label: 'CRO 已接单测定', glyph: '●', tone: 'text-sky-600' },
  results_received: { label: '结果已回传待核准', glyph: '●', tone: 'text-emerald-600' },
  closed: { label: '已闭环入库', glyph: '●', tone: 'text-emerald-700' },
};

const INTENT_LABELS: Record<CroMailMessageItem['intent'], string> = {
  blind_dispatch: '盲样派发',
  reminder: '进度催办',
  ack_receipt: '接单确认',
  eta_update: 'ETA 更新',
  wet_lab_results: '湿实验结果回传',
  clarification: '外协澄清',
};

export const CroCommGovernancePanel: React.FC<CroCommGovernancePanelProps> = ({
  activeProjectId,
  identity,
  bigScreen = false,
  onMailStateChanged,
}) => {
  const [senderIdentity, setSenderIdentity] = useState<CroSenderIdentity | null>(null);
  const [entries, setEntries] = useState<ProjectCroWhitelistEntry[]>([]);
  const [messages, setMessages] = useState<CroMailMessageItem[]>([]);
  const [handoffs, setHandoffs] = useState<CroHandoffBrief[]>([]);
  const [mailStats, setMailStats] = useState<CroMailStats | null>(null);
  const [senderEmailInput, setSenderEmailInput] = useState('');
  const [senderNameInput, setSenderNameInput] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId || 'PRJ-MTRJ-01');
  const [newEmail, setNewEmail] = useState('');
  const [newPartner, setNewPartner] = useState('');
  const [newContact, setNewContact] = useState('');
  const [savingSender, setSavingSender] = useState(false);
  const [savingWhitelist, setSavingWhitelist] = useState(false);
  const [sendingMail, setSendingMail] = useState(false);
  const [pollingInbox, setPollingInbox] = useState(false);
  const [ingestingReply, setIngestingReply] = useState(false);
  const [replyFromEmail, setReplyFromEmail] = useState('');
  const [replyTaskId, setReplyTaskId] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (activeProjectId) {
      setSelectedProjectId(activeProjectId);
    }
  }, [activeProjectId]);

  const loadConfigAndMessages = useCallback(async () => {
    try {
      const headers = await buildAuthHeaders(identity);
      const [cfgRes, msgRes] = await Promise.all([
        fetch('/api/integration/openbot/cro-comm/config', { headers }),
        fetch(
          `/api/integration/openbot/cro-comm/messages?projectId=${encodeURIComponent(selectedProjectId)}`,
          { headers },
        ),
      ]);
      if (cfgRes.ok) {
        const data = (await cfgRes.json()) as {
          senderIdentity?: CroSenderIdentity;
          entries?: ProjectCroWhitelistEntry[];
        };
        if (data.senderIdentity) {
          setSenderIdentity(data.senderIdentity);
          setSenderEmailInput((prev) => prev || data.senderIdentity!.authorizedSenderEmail);
          setSenderNameInput((prev) => prev || data.senderIdentity!.senderDisplayName);
        }
        if (Array.isArray(data.entries)) {
          setEntries(data.entries);
        }
      }
      if (msgRes.ok) {
        const msgData = (await msgRes.json()) as {
          messages?: CroMailMessageItem[];
          handoffs?: CroHandoffBrief[];
          mailStats?: CroMailStats;
        };
        if (Array.isArray(msgData.messages)) setMessages(msgData.messages);
        if (Array.isArray(msgData.handoffs)) {
          setHandoffs(
            msgData.handoffs.map((handoff) => ({
              ...handoff,
              moleculeIds: Array.isArray(handoff.moleculeIds) ? handoff.moleculeIds : [],
              dueDate: handoff.dueDate || '未定',
            })),
          );
        }
        if (msgData.mailStats) setMailStats(msgData.mailStats);
      }
    } catch {
      // Non-blocking
    }
  }, [identity.actor, identity.role, selectedProjectId]);

  useEffect(() => {
    void loadConfigAndMessages();
  }, [loadConfigAndMessages]);

  const projectEntries = entries.filter((e) => e.projectId === selectedProjectId);

  useEffect(() => {
    if (!replyFromEmail && projectEntries.length > 0) {
      setReplyFromEmail(projectEntries[0].email);
    }
  }, [projectEntries, replyFromEmail]);

  const applyReplyPreset = (preset: 'ack' | 'results', targetHandoff?: CroHandoffBrief) => {
    const chosenHandoff =
      targetHandoff ||
      handoffs.find(
        (h) => h.status === 'email_sent' || h.status === 'followup_sent' || h.status === 'cro_acked',
      ) ||
      handoffs[0];
    const tId = chosenHandoff?.taskId || `EXP-2026-${selectedProjectId.slice(-3)}`;
    const mol1 = chosenHandoff?.moleculeIds?.[0] || 'MF-108';
    const mol2 = chosenHandoff?.moleculeIds?.[1] || 'MF-112';
    const fromEmail = projectEntries[0]?.email || replyFromEmail;
    if (fromEmail) setReplyFromEmail(fromEmail);
    setReplyTaskId(tId);
    if (preset === 'ack') {
      setReplySubject(`Re: [${selectedProjectId}] 盲样工单 ${tId} 已签收确认并排期`);
      setReplyBody(
        `您好，我方已签收 ${tId} 脱敏盲样包裹（条码 LOT-MASKED-${mol1}、LOT-MASKED-${mol2}），已安排测定排期，预计 ETA 2026-12-18 完成板内 QC 并回传数据。`,
      );
    } else {
      setReplySubject(`Re: [${selectedProjectId}] 盲样工单 ${tId} 湿实验 IC50/Z' 测定结果回传`);
      setReplyBody(
        `您好，工单 ${tId} 体外湿实验测定已完成（Z' >= 0.78，符合 SOP 放行标准）：\n` +
          `LOT-MASKED-${mol1}: IC50 = 6.8 nM, Z' = 0.84, hERG = 36.5 uM, purity = 98.6%\n` +
          `LOT-MASKED-${mol2}: IC50 = 11.4 nM, Z' = 0.81, hERG = 32.0 uM, purity = 97.9%\n` +
          `请核验入库并推进下一轮 DMTA。`,
      );
    }
  };

  const handleSaveSender = async (nextEnabled: boolean) => {
    setSavingSender(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/sender-identity', {
        method: 'PUT',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify({
          authorizedSenderEmail: senderEmailInput.trim(),
          senderDisplayName: senderNameInput.trim(),
          replyToEmail: senderEmailInput.trim(),
          enabled: nextEnabled,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        senderIdentity?: CroSenderIdentity;
        message?: string;
      };
      if (!res.ok) {
        setError(body.message || `HTTP ${res.status}`);
        return;
      }
      if (body.senderIdentity) {
        setSenderIdentity(body.senderIdentity);
        setFeedback(
          nextEnabled
            ? `已授权「CRO 外协协调数字人」使用 ${body.senderIdentity.authorizedSenderEmail} 作为专用对外联络邮箱。`
            : '已暂停 CRO 外协协调数字人的对外发信授权。',
        );
        onMailStateChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存发件人身份授权失败');
    } finally {
      setSavingSender(false);
    }
  };

  const handleAddWhitelist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setSavingWhitelist(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/whitelist', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify({
          projectId: selectedProjectId,
          email: newEmail.trim(),
          croPartner: newPartner.trim() || '外部 CRO 合作方',
          contactName: newContact.trim() || 'CRO 对接人',
          addedVia: 'nexpharma_web_ui',
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setError(body.message || `HTTP ${res.status}`);
        return;
      }
      setNewEmail('');
      setNewPartner('');
      setNewContact('');
      setFeedback(`已将外协邮箱加入项目 ${selectedProjectId} 白名单。`);
      await loadConfigAndMessages();
      onMailStateChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '添加白名单失败');
    } finally {
      setSavingWhitelist(false);
    }
  };

  const handleRemoveWhitelist = async (projectId: string, email: string) => {
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/whitelist', {
        method: 'DELETE',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify({ projectId, email }),
      });
      if (res.ok) {
        setFeedback(`已从 ${projectId} 白名单移除 ${email}。`);
        await loadConfigAndMessages();
        onMailStateChanged?.();
      }
    } catch {
      // ignore
    }
  };

  const handleSendLiveCroEmail = async () => {
    setSendingMail(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/send-email', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify({ projectId: selectedProjectId }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        from?: string;
        transportMode?: string;
        sent?: Array<{ to: string; messageId: string }>;
        handoff?: { taskId?: string; status?: string } | null;
        reason?: string;
        message?: string;
      };
      if (!res.ok || body.ok === false) {
        setError(body.reason || body.message || `发信失败 HTTP ${res.status}`);
        return;
      }
      const sentList = (body.sent || []).map((s) => s.to).join('、');
      const modeLabel =
        body.transportMode === 'openbot_live_gateway'
          ? 'OpenBot 实时邮件网关'
          : '灵犀药枢授权审计外发通道';
      setFeedback(
        `已通过 ${modeLabel}（${body.from || senderIdentity?.authorizedSenderEmail}）向白名单 ${sentList} 发送脱敏盲样邮件（工单 ${body.handoff?.taskId || '已关联'}，状态 ${body.handoff?.status || 'email_sent'}）。`,
      );
      await loadConfigAndMessages();
      onMailStateChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '实发外协邮件失败');
    } finally {
      setSendingMail(false);
    }
  };

  const handlePollInboxNow = async () => {
    setPollingInbox(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/poll-inbox', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: '{}',
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        liveGatewayReachable?: boolean;
        checkedCount?: number;
        matchedCount?: number;
        processed?: Array<{ from: string; subject: string; proposalId?: string; handoffStatus?: string }>;
        reason?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || body.ok === false) {
        setError(body.error || body.reason || body.message || `收信巡检失败 HTTP ${res.status}`);
        return;
      }
      const processedCount = body.processed?.length ?? 0;
      const gatewayNote = body.liveGatewayReachable ? 'OpenBot 网关 + 本地审计信箱' : '本地授权审计信箱';
      if (processedCount > 0) {
        setFeedback(
          `查收完成（${gatewayNote}，扫描 ${body.checkedCount ?? 0} 封）：命中 ${processedCount} 封白名单回信并自动推进工单状态（${body.processed!.map((p) => p.proposalId || p.handoffStatus || p.subject).join('、')}）。`,
        );
      } else {
        setFeedback(
          `查收完成（${gatewayNote}，已核查 ${body.checkedCount ?? 0} 封台账邮件）：暂无新的未处理白名单回信。若需联调回信闭环，可在下方直接接入 CRO 回信。`,
        );
      }
      await loadConfigAndMessages();
      onMailStateChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '查收外协回信失败');
    } finally {
      setPollingInbox(false);
    }
  };

  const handleIngestInboundReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyFromEmail.trim() || !replySubject.trim() || !replyBody.trim()) return;
    setIngestingReply(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/inbound-reply', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify({
          projectId: selectedProjectId,
          taskId: replyTaskId.trim() || undefined,
          from: replyFromEmail.trim(),
          subject: replySubject.trim(),
          bodyText: replyBody.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        message?: string;
        handoff?: { taskId?: string; status?: string } | null;
        proposal?: { proposalId?: string } | null;
        mailMessage?: { intent?: string; parsedMetrics?: CroMailMetric[] };
      };
      if (!res.ok) {
        setError(body.message || `回信接入被拦截 (HTTP ${res.status})`);
        await loadConfigAndMessages();
        return;
      }
      const metricCount = body.mailMessage?.parsedMetrics?.length ?? 0;
      setFeedback(
        `CRO 回信已通过白名单核验并入账：工单 ${body.handoff?.taskId || replyTaskId || selectedProjectId} 状态推进至 ${body.handoff?.status || 'processed'}${metricCount > 0 ? `（解析 ${metricCount} 条 IC50/Z' 指标）` : ''}${body.proposal?.proposalId ? `，已生成待审提案 ${body.proposal.proposalId}` : ''}。`,
      );
      setReplySubject('');
      setReplyBody('');
      await loadConfigAndMessages();
      onMailStateChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '回信接入失败');
    } finally {
      setIngestingReply(false);
    }
  };

  const projectOptions = Array.from(
    new Set(
      [
        activeProjectId,
        'PRJ-MTRJ-01',
        'PRJ-KRAS-G12D',
        'PRJ-TYK2-AUTO',
        ...entries.map((e) => e.projectId),
        ...handoffs.map((h) => h.projectId),
      ].filter(Boolean),
    ),
  );

  const cardClass = bigScreen
    ? 'bg-slate-900/90 border border-slate-700/80 rounded-xl shadow-lg'
    : 'bg-white border border-slate-200 rounded-xl shadow-2xs';
  const subPanelClass = bigScreen
    ? 'bg-slate-950/70 border-slate-800'
    : 'bg-slate-50/70 border-slate-200';
  const titleClass = bigScreen ? 'text-white' : 'text-slate-900';
  const subClass = bigScreen ? 'text-slate-400' : 'text-slate-500';
  const inputClass = bigScreen
    ? 'bg-slate-950 border-slate-700 text-slate-100 placeholder:text-slate-500'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400';

  const isReadOnlyRole = identity.role === 'QA 合规官' || identity.role === '外部 CRO';

  return (
    <div className={`${cardClass} p-5 space-y-5`}>
      {/* Header & Primary Mail Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-sky-600" />
            <h3 className={`text-sm font-semibold ${titleClass}`}>
              CRO 外协双向邮件通路治理 · 身份授权、白名单与收发闭环台账
            </h3>
          </div>
          {mailStats && (
            <div className={`mt-1 flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums ${subClass}`}>
              <span>已发盲样 {mailStats.totalOutbound}</span>
              <span aria-hidden="true">·</span>
              <span>收到回信 {mailStats.totalInbound}</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-600">已闭环初审 {mailStats.processedInbound}</span>
              <span aria-hidden="true">·</span>
              <span className={mailStats.quarantinedInbound > 0 ? 'text-rose-600' : ''}>
                非白名单拦截 {mailStats.quarantinedInbound}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadConfigAndMessages()}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap ${
              bigScreen
                ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新台账
          </button>
          <button
            type="button"
            disabled={isReadOnlyRole || sendingMail || !senderIdentity?.enabled || projectEntries.length === 0}
            onClick={() => void handleSendLiveCroEmail()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingMail ? '数字人发信中...' : `实发 ${selectedProjectId} 盲样邮件`}
          </button>
          <button
            type="button"
            disabled={isReadOnlyRole || pollingInbox || !senderIdentity?.enabled}
            onClick={() => void handlePollInboxNow()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
          >
            <Inbox className="w-3.5 h-3.5" />
            {pollingInbox ? '查收审查中...' : '立即查收并审查外协回信'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 text-xs">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 text-xs">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Row 1: Sender Authorization & Project Whitelist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={`lg:col-span-5 p-4 rounded-lg border space-y-3 ${subPanelClass}`}>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-semibold flex items-center gap-1.5 ${titleClass}`}>
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              发件人运营身份授权（openbot-cro-coordinator）
            </span>
            <span
              className={`text-xs font-medium ${
                senderIdentity?.enabled ? 'text-emerald-600' : 'text-amber-600'
              }`}
            >
              {senderIdentity?.enabled ? '● 已授权' : '△ 待授权'}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <label className="block">
              <span className={`block mb-1 text-[11px] ${subClass}`}>专用对外联络邮箱</span>
              <input
                type="email"
                value={senderEmailInput}
                onChange={(e) => setSenderEmailInput(e.target.value)}
                placeholder="cro-ops@yourcompany.com"
                className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
              />
            </label>
            <label className="block">
              <span className={`block mb-1 text-[11px] ${subClass}`}>发件人展示名称</span>
              <input
                type="text"
                value={senderNameInput}
                onChange={(e) => setSenderNameInput(e.target.value)}
                placeholder="灵犀药枢 CRO 外协协调中心"
                className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className={`text-[11px] ${subClass}`}>
              {senderIdentity?.grantorActor
                ? `授权人 ${senderIdentity.grantorActor} · ${senderIdentity.transportMode === 'smtp_live' ? 'SMTP 实发' : '审计外发通道'}`
                : '授权后仅允许向白名单发送脱敏盲样'}
            </span>
            <div className="flex items-center gap-1.5">
              {senderIdentity?.enabled ? (
                <button
                  type="button"
                  disabled={isReadOnlyRole || savingSender}
                  onClick={() => void handleSaveSender(false)}
                  className="px-2.5 py-1 rounded-md border border-rose-500/40 text-rose-600 hover:bg-rose-500/10 text-[11px] font-medium disabled:opacity-45"
                >
                  撤销
                </button>
              ) : null}
              <button
                type="button"
                disabled={isReadOnlyRole || savingSender}
                onClick={() => void handleSaveSender(true)}
                className="px-3 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold disabled:opacity-45"
              >
                {savingSender ? '保存中...' : senderIdentity?.enabled ? '更新授权' : '授权启用'}
              </button>
            </div>
          </div>
        </div>

        <div className={`lg:col-span-7 p-4 rounded-lg border space-y-3 ${subPanelClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-xs font-semibold ${titleClass}`}>
              项目外部 CRO 接收邮箱白名单（Fail-Closed）
            </span>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className={`px-2.5 py-1 rounded-md border text-xs font-mono ${inputClass}`}
            >
              {projectOptions.map((pid) => (
                <option key={pid} value={pid}>
                  {pid}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={handleAddWhitelist} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="外协邮箱（如 pm@wuxiapptec.com）"
              className={`sm:col-span-5 px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
            />
            <input
              type="text"
              value={newPartner}
              onChange={(e) => setNewPartner(e.target.value)}
              placeholder="CRO 机构"
              className={`sm:col-span-3 px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
            />
            <input
              type="text"
              value={newContact}
              onChange={(e) => setNewContact(e.target.value)}
              placeholder="对接人"
              className={`sm:col-span-2 px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
            />
            <button
              type="submit"
              disabled={isReadOnlyRole || savingWhitelist}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-45"
            >
              <Plus className="w-3.5 h-3.5" />
              添加
            </button>
          </form>

          {projectEntries.length === 0 ? (
            <div className={`text-xs text-center py-4 border border-dashed rounded-lg ${subClass}`}>
              项目 {selectedProjectId} 暂无外部 CRO 白名单邮箱，请先添加再触发盲样邮件。
            </div>
          ) : (
            <div className="divide-y divide-slate-200/70 max-h-36 overflow-y-auto">
              {projectEntries.map((item) => (
                <div
                  key={item.entryId}
                  className="flex items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className={`font-mono font-semibold truncate ${titleClass}`}>
                      {item.email}
                    </div>
                    <div className={`text-[11px] truncate ${subClass}`}>
                      {item.croPartner} · {item.contactName} ·{' '}
                      {item.addedVia === 'openbot_cro_assistant'
                        ? 'CRO 助理录入'
                        : item.addedVia === 'project_init'
                          ? '立项预置'
                          : '研发平台配置'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isReadOnlyRole}
                    onClick={() => void handleRemoveWhitelist(item.projectId, item.email)}
                    className="p-1 rounded hover:bg-rose-500/10 text-slate-400 hover:text-rose-500 disabled:opacity-35"
                    title="移除该白名单邮箱"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Active Handoff Tracker & Bidirectional Mail Ledger + Inbound Reply Closure */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Active Handoffs + Bidirectional Mail Thread */}
        <div className={`lg:col-span-7 p-4 rounded-lg border space-y-4 ${subPanelClass}`}>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-semibold ${titleClass}`}>
              工单状态链路与双向邮件台账（{selectedProjectId}）
            </span>
            <span className={`font-mono text-[11px] tabular-nums ${subClass}`}>
              工单 {handoffs.length} · 邮件 {messages.length}
            </span>
          </div>

          {/* Handoffs list */}
          {handoffs.length > 0 && (
            <div className="space-y-1.5">
              {handoffs.map((h) => {
                const st = HANDOFF_STATUS_META[h.status] ?? HANDOFF_STATUS_META.email_sent;
                const canAdvance =
                  !isReadOnlyRole &&
                  (h.status === 'email_sent' || h.status === 'followup_sent' || h.status === 'cro_acked');
                return (
                  <div
                    key={h.handoffId}
                    className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border text-xs ${
                      bigScreen ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-mono font-semibold ${titleClass}`}>{h.taskId}</span>
                        <span className={subClass}>·</span>
                        <span className={titleClass}>{h.croPartner}</span>
                        <span className={subClass}>·</span>
                        <span className={`font-medium ${st.tone}`}>
                          {st.glyph} {st.label}
                        </span>
                      </div>
                      <div className={`font-mono text-[11px] ${subClass}`}>
                        盲样 {(h.moleculeIds ?? []).map((id) => `LOT-MASKED-${id}`).join('、') || '未标注'} · 截止 {h.dueDate || '未定'}
                      </div>
                    </div>
                    {canAdvance && (
                      <div className="flex items-center gap-1.5">
                        {h.status !== 'cro_acked' && (
                          <button
                            type="button"
                            onClick={() => applyReplyPreset('ack', h)}
                            className="px-2 py-1 rounded border border-sky-500/40 text-sky-600 hover:bg-sky-500/10 text-[11px] font-medium whitespace-nowrap"
                          >
                            填入接单回信
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => applyReplyPreset('results', h)}
                          className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-600 hover:bg-emerald-500/10 text-[11px] font-medium whitespace-nowrap"
                        >
                          填入结果回传
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Mail Ledger */}
          {messages.length === 0 ? (
            <div className={`text-xs text-center py-6 border border-dashed rounded-lg ${subClass}`}>
              该项目暂无邮件收发记录。点击上方「实发盲样邮件」触发外发后，可在此实时追踪回信并推进闭环。
            </div>
          ) : (
            <div className="divide-y divide-slate-200/70 max-h-64 overflow-y-auto pr-1">
              {messages.map((m) => (
                <div key={m.messageId} className="py-2.5 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {m.direction === 'outbound' ? (
                        <ArrowUpRight className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      ) : (
                        <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                      <span className={`font-semibold truncate ${titleClass}`}>{m.subject}</span>
                    </div>
                    <span className={`font-mono text-[11px] tabular-nums ${subClass}`}>
                      {INTENT_LABELS[m.intent]} · {m.status}
                    </span>
                  </div>
                  <div className={`font-mono text-[11px] ${subClass}`}>
                    {m.direction === 'outbound'
                      ? `发件 ${m.from} → ${(m.to ?? []).join('、')}`
                      : `回信 ${m.from} → ${(m.to ?? []).join('、')}`}
                    {' · '}
                    {m.taskId}
                    {m.linkedProposalId ? ` · 关联提案 ${m.linkedProposalId}` : ''}
                  </div>
                  {m.parsedMetrics && m.parsedMetrics.length > 0 && (
                    <div className="font-mono text-[11px] text-emerald-700 tabular-nums">
                      解析指标：
                      {m.parsedMetrics
                        .map(
                          (pm) =>
                            `${pm.lotMaskedId} IC50=${pm.ic50Nm ?? '-'} nM${pm.zPrime !== undefined ? ` Z'=${pm.zPrime}` : ''}`,
                        )
                        .join(' / ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Inbound CRO Reply Ingestion / Closed-Loop Verification */}
        <form
          onSubmit={handleIngestInboundReply}
          className={`lg:col-span-5 p-4 rounded-lg border space-y-3 ${subPanelClass}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-xs font-semibold ${titleClass}`}>
              CRO 回信接入与收发闭环核验
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isReadOnlyRole}
                onClick={() => applyReplyPreset('ack')}
                className="px-2 py-1 rounded border border-slate-300 text-[11px] font-medium hover:bg-slate-100 text-slate-700 disabled:opacity-45"
              >
                预填接单回执
              </button>
              <button
                type="button"
                disabled={isReadOnlyRole}
                onClick={() => applyReplyPreset('results')}
                className="px-2 py-1 rounded border border-emerald-500/40 text-[11px] font-medium hover:bg-emerald-500/10 text-emerald-700 disabled:opacity-45"
              >
                预填 IC50 结果回传
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <label className="block">
              <span className={`block mb-1 text-[11px] ${subClass}`}>回信发件人（需命中白名单）</span>
              <input
                type="email"
                required
                value={replyFromEmail}
                onChange={(e) => setReplyFromEmail(e.target.value)}
                placeholder="pm@wuxiapptec.com"
                className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono ${inputClass}`}
              />
            </label>
            <label className="block">
              <span className={`block mb-1 text-[11px] ${subClass}`}>关联工单号（可选）</span>
              <input
                type="text"
                value={replyTaskId}
                onChange={(e) => setReplyTaskId(e.target.value)}
                placeholder="EXP-2026-041"
                className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono ${inputClass}`}
              />
            </label>
          </div>

          <label className="block text-xs">
            <span className={`block mb-1 text-[11px] ${subClass}`}>回信主题</span>
            <input
              type="text"
              required
              value={replySubject}
              onChange={(e) => setReplySubject(e.target.value)}
              placeholder="Re: 盲样工单测定结果回传"
              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
            />
          </label>

          <label className="block text-xs">
            <span className={`block mb-1 text-[11px] ${subClass}`}>
              回信正文（支持自动提取 LOT-MASKED-* IC50 / Z&apos; / hERG / ETA）
            </span>
            <textarea
              rows={4}
              required
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
              placeholder="LOT-MASKED-MF-108: IC50 = 6.8 nM, Z' = 0.84, hERG = 36.5 uM"
              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono ${inputClass}`}
            />
          </label>

          <button
            type="submit"
            disabled={isReadOnlyRole || ingestingReply}
            className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-45"
          >
            {ingestingReply ? '核验白名单并解析入库中...' : '接入 CRO 回信并自动推进工单闭环'}
          </button>
        </form>
      </div>
    </div>
  );
};

