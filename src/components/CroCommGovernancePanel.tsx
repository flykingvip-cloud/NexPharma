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
} from 'lucide-react';
import type { OpenBotIdentity } from '../services/knowledgeClient';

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

interface CroCommGovernancePanelProps {
  activeProjectId: string;
  identity: OpenBotIdentity;
  bigScreen?: boolean;
}

export const CroCommGovernancePanel: React.FC<CroCommGovernancePanelProps> = ({
  activeProjectId,
  identity,
  bigScreen = false,
}) => {
  const [senderIdentity, setSenderIdentity] = useState<CroSenderIdentity | null>(null);
  const [entries, setEntries] = useState<ProjectCroWhitelistEntry[]>([]);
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
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (activeProjectId) {
      setSelectedProjectId(activeProjectId);
    }
  }, [activeProjectId]);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/config', {
        headers: {
          'X-KB-Actor': encodeURIComponent(identity.actor),
          'X-OpenBot-Role': encodeURIComponent(identity.role),
        },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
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
    } catch {
      // Non-blocking
    }
  }, [identity.actor, identity.role]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSaveSender = async (nextEnabled: boolean) => {
    setSavingSender(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/integration/openbot/cro-comm/sender-identity', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-KB-Actor': encodeURIComponent(identity.actor),
          'X-OpenBot-Role': encodeURIComponent(identity.role),
        },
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
        headers: {
          'Content-Type': 'application/json',
          'X-KB-Actor': encodeURIComponent(identity.actor),
          'X-OpenBot-Role': encodeURIComponent(identity.role),
        },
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
      await loadConfig();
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
        headers: {
          'Content-Type': 'application/json',
          'X-KB-Actor': encodeURIComponent(identity.actor),
          'X-OpenBot-Role': encodeURIComponent(identity.role),
        },
        body: JSON.stringify({ projectId, email }),
      });
      if (res.ok) {
        setFeedback(`已从 ${projectId} 白名单移除 ${email}。`);
        await loadConfig();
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
        headers: {
          'Content-Type': 'application/json',
          'X-KB-Actor': encodeURIComponent(identity.actor),
          'X-OpenBot-Role': encodeURIComponent(identity.role),
        },
        body: JSON.stringify({ projectId: selectedProjectId }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        from?: string;
        sent?: Array<{ to: string; messageId: string }>;
        reason?: string;
        message?: string;
      };
      if (!res.ok || body.ok === false) {
        setError(body.reason || body.message || `发信失败 HTTP ${res.status}`);
        return;
      }
      const sentList = (body.sent || []).map((s) => s.to).join('、');
      setFeedback(
        `已由 CRO 外协协调数字人通过授权邮箱 ${body.from || senderIdentity?.authorizedSenderEmail} 实发脱敏盲样邮件至：${sentList}（并已推送气泡至 OpenBot「CRO 运营助理」与「创新药项目管理」）。`,
      );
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
        headers: {
          'Content-Type': 'application/json',
          'X-KB-Actor': encodeURIComponent(identity.actor),
          'X-OpenBot-Role': encodeURIComponent(identity.role),
        },
        body: '{}',
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        checkedCount?: number;
        matchedCount?: number;
        processed?: Array<{ from: string; subject: string; proposalId?: string }>;
        reason?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || body.ok === false) {
        setError(body.error || body.reason || body.message || `收信巡检失败 HTTP ${res.status}`);
        return;
      }
      const processedCount = body.processed?.length ?? 0;
      if (processedCount > 0) {
        setFeedback(
          `查收完成（扫描 ${body.checkedCount ?? 0} 封）：命中 ${processedCount} 封白名单外协回信，数字人已初审并生成待审提案（${body.processed!.map((p) => p.proposalId || p.subject).join('、')}），已推送气泡至 OpenBot 前端等待复核！`,
        );
      } else {
        setFeedback(
          `查收完成（扫描收件箱最近 ${body.checkedCount ?? 0} 封邮件）：暂无新的白名单外协回信（系统同时每 60 秒自动后台查收）。`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '查收外协回信失败');
    } finally {
      setPollingInbox(false);
    }
  };

  const projectOptions = Array.from(
    new Set([activeProjectId, 'PRJ-MTRJ-01', 'PRJ-KRAS-G12D', 'PRJ-TYK2-AUTO', ...entries.map((e) => e.projectId)].filter(Boolean)),
  );
  const projectEntries = entries.filter((e) => e.projectId === selectedProjectId);

  const cardClass = bigScreen
    ? 'bg-slate-900/90 border border-slate-700/80 rounded-xl shadow-lg'
    : 'bg-white border border-slate-200 rounded-xl shadow-sm';
  const titleClass = bigScreen ? 'text-white' : 'text-slate-900';
  const subClass = bigScreen ? 'text-slate-400' : 'text-slate-500';
  const inputClass = bigScreen
    ? 'bg-slate-950 border-slate-700 text-slate-100 placeholder:text-slate-500'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400';

  return (
    <div className={`${cardClass} p-4 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mail className="w-4 h-4 text-sky-500" />
          <h3 className={`text-sm font-bold ${titleClass}`}>
            CRO 外协数字人运营身份授权 &amp; 项目外部邮箱白名单
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={sendingMail || !senderIdentity?.enabled || projectEntries.length === 0}
            onClick={() => void handleSendLiveCroEmail()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-45"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingMail ? '数字人发信中...' : `实发 ${selectedProjectId} 盲样邮件`}
          </button>
          <button
            type="button"
            disabled={pollingInbox || !senderIdentity?.enabled}
            onClick={() => void handlePollInboxNow()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-45"
          >
            <Inbox className="w-3.5 h-3.5" />
            {pollingInbox ? '查收审查中...' : '立即查收并审查外协回信'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 text-xs">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 text-xs">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Operational Sender Identity Authorization */}
        <div
          className={`lg:col-span-5 p-3.5 rounded-lg border space-y-3 ${
            bigScreen ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50/70 border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-bold flex items-center gap-1.5 ${titleClass}`}>
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              发件人运营身份授权（openbot-cro-coordinator）
            </span>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                senderIdentity?.enabled
                  ? 'bg-emerald-500/15 text-emerald-600'
                  : 'bg-amber-500/15 text-amber-600'
              }`}
            >
              {senderIdentity?.enabled ? '已授权对外联络' : '待授权'}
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
            <span className={`text-[10px] ${subClass}`}>
              {senderIdentity?.grantorActor
                ? `授权人：${senderIdentity.grantorActor} · 模式：${senderIdentity.transportMode === 'smtp_live' ? 'SMTP 实发' : '授权审计外发队列'}`
                : '授权后仅允许向项目白名单发送脱敏盲样邮件'}
            </span>
            <div className="flex items-center gap-1.5">
              {senderIdentity?.enabled ? (
                <button
                  type="button"
                  disabled={savingSender}
                  onClick={() => void handleSaveSender(false)}
                  className="px-2.5 py-1 rounded-md border border-rose-500/40 text-rose-600 hover:bg-rose-500/10 text-[11px] font-medium"
                >
                  撤销授权
                </button>
              ) : null}
              <button
                type="button"
                disabled={savingSender}
                onClick={() => void handleSaveSender(true)}
                className="px-3 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold disabled:opacity-50"
              >
                {savingSender ? '保存中...' : senderIdentity?.enabled ? '更新授权邮箱' : '授权并启用'}
              </button>
            </div>
          </div>
        </div>

        {/* Right: Per-Project External CRO Email Whitelist */}
        <div
          className={`lg:col-span-7 p-3.5 rounded-lg border space-y-3 ${
            bigScreen ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50/70 border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-xs font-bold ${titleClass}`}>
              项目外部 CRO 接收邮箱白名单（Fail-Closed）
            </span>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className={`px-2 py-1 rounded-md border text-xs font-mono ${inputClass}`}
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
              placeholder="外协接收邮箱（如 pm@wuxiapptec.com）"
              className={`sm:col-span-5 px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
            />
            <input
              type="text"
              value={newPartner}
              onChange={(e) => setNewPartner(e.target.value)}
              placeholder="CRO 机构（如药明康德）"
              className={`sm:col-span-3 px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
            />
            <input
              type="text"
              value={newContact}
              onChange={(e) => setNewContact(e.target.value)}
              placeholder="对接人姓名"
              className={`sm:col-span-2 px-2.5 py-1.5 rounded-lg border text-xs ${inputClass}`}
            />
            <button
              type="submit"
              disabled={savingWhitelist}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              添加
            </button>
          </form>

          {projectEntries.length === 0 ? (
            <div className={`text-xs text-center py-4 border border-dashed rounded-lg ${subClass}`}>
              项目 {selectedProjectId} 暂无外部 CRO 白名单邮箱，请在此添加或通知 OpenBot「CRO 运营助理」录入。
            </div>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              {projectEntries.map((item) => (
                <div
                  key={item.entryId}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-xs ${
                    bigScreen ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="min-w-0">
                    <div className={`font-mono font-semibold truncate ${titleClass}`}>
                      {item.email}
                    </div>
                    <div className={`text-[10px] truncate ${subClass}`}>
                      {item.croPartner} · {item.contactName} · 来源：
                      {item.addedVia === 'openbot_cro_assistant'
                        ? 'CRO 运营助理录入'
                        : item.addedVia === 'project_init'
                          ? '立项预置'
                          : '研发平台配置'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveWhitelist(item.projectId, item.email)}
                    className="p-1 rounded hover:bg-rose-500/10 text-slate-400 hover:text-rose-500"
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
    </div>
  );
};
