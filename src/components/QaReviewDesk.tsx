import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import type { ElectronicSignatureRecord } from '../types/discovery';
import {
  knowledgeClient,
  type HashChainedAuditEvent,
  type OpenBotIdentity,
  type PipelineSpaceState,
} from '../services/knowledgeClient';

interface QaReviewDeskProps {
  identity: OpenBotIdentity;
  electronicSignatures: ElectronicSignatureRecord[];
  spaces: PipelineSpaceState[];
  auditEvents: HashChainedAuditEvent[];
  chainValid: boolean;
  onCoSignSignature: (
    sigId: string,
    coSignNote: string,
    reauthPasscode?: string,
  ) => Promise<boolean> | boolean;
  onInspectMolecule: (moleculeId: string) => void;
  onOpenAuditDrawer: () => void;
  onBrowseResearchViews: () => void;
  onSpaceChanged: () => void;
  onNotify: (msg: string, tone?: 'default' | 'error') => void;
}

export const QaReviewDesk: React.FC<QaReviewDeskProps> = ({
  identity,
  electronicSignatures,
  spaces,
  auditEvents,
  chainValid,
  onCoSignSignature,
  onInspectMolecule,
  onOpenAuditDrawer,
  onBrowseResearchViews,
  onSpaceChanged,
  onNotify,
}) => {
  const [noteBySig, setNoteBySig] = useState<Record<string, string>>({});
  const [passcodeBySig, setPasscodeBySig] = useState<Record<string, string>>({});
  const [busySigId, setBusySigId] = useState<string | null>(null);
  const [busySpaceId, setBusySpaceId] = useState<string | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);

  const pendingSignatures = electronicSignatures.filter((s) => s.status === 'pending_cosign');
  const approvedSignatures = electronicSignatures.filter((s) => s.status === 'dual_approved');
  const securityAlerts = auditEvents.filter(
    (a) => a.httpStatus === 403 || a.httpStatus === 409,
  );
  const frozenSpaces = spaces.filter((s) => s.frozen);

  const handleCoSign = async (sig: ElectronicSignatureRecord) => {
    const note = (
      noteBySig[sig.id] ||
      `已核验 ${sig.moleculeId} 原始证据、批次纯度与哈希审计链，符合 21 CFR Part 11 二审复核要求`
    ).trim();
    const passcode = (passcodeBySig[sig.id] || '').trim();
    setBusySigId(sig.id);
    try {
      const ok = await onCoSignSignature(sig.id, note, passcode);
      if (ok) {
        setNoteBySig((prev) => ({ ...prev, [sig.id]: '' }));
        setPasscodeBySig((prev) => ({ ...prev, [sig.id]: '' }));
      }
    } finally {
      setBusySigId(null);
    }
  };

  const handleUnfreezeSpace = async (space: PipelineSpaceState) => {
    setBusySpaceId(space.spaceId);
    try {
      await knowledgeClient.unfreezeSpace(
        identity,
        space.spaceId,
        'QA 合规官已完成申报窗口核查并批准解除只读锁库',
      );
      onNotify(`已由 QA 合规官解除管线 ${space.pipelineCode} 的申报期只读锁库`);
      onSpaceChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '解除锁库失败', 'error');
    } finally {
      setBusySpaceId(null);
    }
  };

  const handleExportBundle = async () => {
    setExporting(true);
    try {
      const bundle = await knowledgeClient.exportComplianceBundle(undefined, identity);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `NexPharma-GxP-Audit-Bundle-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify(`已导出 GxP 合规核查包（校验码 ${bundle.bundleSha256.slice(0, 12)}…）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导出合规核查包失败', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>QA 合规核查工作台</span>
              <span aria-hidden="true">·</span>
              <span>21 CFR Part 11 职责分离（只读研发视图）</span>
              <span aria-hidden="true">·</span>
              <span className={chainValid ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                {chainValid ? '● 哈希审计链校验完整' : '▲ 审计链异常'}
              </span>
            </div>
            <h1 className="text-xl font-semibold text-slate-900">
              合规二审联签、锁库治理与迎检核查中心
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
              聚合当前全部待 QA 二审复核的电子签章、管线申报锁库状态与近期权限拦截留痕。当前身份为只读核查模式，所有研发业务写入自动受保护隔离。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBrowseResearchViews}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5 text-sky-700" />
              只读巡检研发工作台
            </button>
            <button
              type="button"
              onClick={onOpenAuditDrawer}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-sky-700" />
              完整审计流水 ({auditEvents.length})
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportBundle()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? '导出中...' : '导出迎检核查包'}
            </button>
          </div>
        </div>

        {/* 4 Summary Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-5 pt-4 border-t border-slate-200">
          <div>
            <div className="text-xs text-slate-500">待我二审四眼联签</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-amber-700 mt-1">
              {pendingSignatures.length}
              <span className="text-xs font-normal text-slate-500 ml-1.5">项</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">已完成双人复核签章</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
              {approvedSignatures.length}
              <span className="text-xs font-normal text-slate-500 ml-1.5">项</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">申报期只读锁库管线</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
              {frozenSpaces.length}
              <span className="text-xs font-normal text-slate-500 ml-1.5">/ {spaces.length} 条</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">安全拦截与越权留痕</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-rose-700 mt-1">
              {securityAlerts.length}
              <span className="text-xs font-normal text-slate-500 ml-1.5">条</span>
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Column QA Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 cols: Four-Eyes Co-Sign Queue */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              21 CFR Part 11 待二审电子联签清单 ({pendingSignatures.length})
            </h2>
            <span className="text-xs text-slate-500">起草人与复核人强制分离</span>
          </div>

          {pendingSignatures.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-1.5">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
              <div className="font-medium text-slate-800">当前无待二审复核签章</div>
              <p>所有已提交的关键 PCC 与合规节点均已完成双人复核。</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {pendingSignatures.map((sig) => (
                <div key={sig.id} className="p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">{sig.moleculeId}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-slate-700 font-medium">{sig.meaning}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-amber-700 font-semibold">△ 待 QA 二审</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onInspectMolecule(sig.moleculeId)}
                      className="text-sky-700 hover:text-sky-900 font-medium whitespace-nowrap"
                    >
                      调阅分子原始证据 →
                    </button>
                  </div>

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1">
                    <div className="text-slate-600">
                      起草人：<strong className="text-slate-900">{sig.signerActor}</strong>（{sig.signerRole}）
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">{sig.timestamp}</span>
                    </div>
                    <p className="text-slate-800 leading-relaxed">{sig.rationale}</p>
                    <div className="font-mono text-[11px] text-slate-500">
                      一审摘要：
                      {sig.signatureHash.startsWith('preview-id:')
                        ? sig.signatureHash
                        : `${sig.digestType === 'hmac_sha256' ? 'hmac-sha256:' : 'sha256:'}${sig.signatureHash.slice(0, 24)}…`}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={noteBySig[sig.id] ?? ''}
                      onChange={(e) =>
                        setNoteBySig((prev) => ({ ...prev, [sig.id]: e.target.value }))
                      }
                      placeholder="输入 QA 二审复核意见（留空将使用标准核验声明）..."
                      className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                    />
                    <input
                      type="password"
                      autoComplete="off"
                      aria-label="21 CFR Part 11 二次认证口令"
                      value={passcodeBySig[sig.id] ?? ''}
                      onChange={(e) =>
                        setPasscodeBySig((prev) => ({ ...prev, [sig.id]: e.target.value }))
                      }
                      placeholder="二次认证口令 (≥6位)"
                      className="w-full sm:w-40 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                    />
                    <button
                      type="button"
                      disabled={busySigId === sig.id}
                      onClick={() => void handleCoSign(sig)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {busySigId === sig.id ? '签章写入中...' : '批准二审联签'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right 5 cols: Space Freeze Governance + Security Alerts */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">管线申报锁库状态</h2>
              <span className="text-xs text-slate-500">仅 QA 具备解冻权</span>
            </div>
            <div className="divide-y divide-slate-200">
              {spaces.map((sp) => (
                <div key={sp.spaceId} className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {sp.pipelineCode} · {sp.name}
                    </div>
                    <div className="text-slate-500 mt-0.5 font-mono">
                      受控资产 {sp.assetCount} 份 ·{' '}
                      <span className={sp.frozen ? 'text-rose-700 font-semibold' : 'text-emerald-700'}>
                        {sp.frozen ? '▲ 申报只读锁库中' : '● 常规研发开放'}
                      </span>
                    </div>
                    {sp.frozen && sp.freezeReason && (
                      <div className="text-[11px] text-rose-800 mt-1 truncate" title={sp.freezeReason}>
                        锁库原因：{sp.freezeReason}
                      </div>
                    )}
                  </div>
                  {sp.frozen ? (
                    <button
                      type="button"
                      disabled={busySpaceId === sp.spaceId}
                      onClick={() => void handleUnfreezeSpace(sp)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md whitespace-nowrap shrink-0"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      {busySpaceId === sp.spaceId ? '解冻中...' : '批准解冻'}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-400 shrink-0">
                      <Lock className="w-3.5 h-3.5" />
                      未锁定
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <ShieldAlert className="w-4 h-4 text-rose-700" />
                <span>近期权限与锁库拦截留痕</span>
              </div>
              <span className="text-xs font-mono text-slate-500">{securityAlerts.length} 条</span>
            </div>
            {securityAlerts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                近期暂无越权或锁库拦截告警记录。
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto">
                {securityAlerts.slice(0, 8).map((ev) => (
                  <div key={ev.eventId} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-rose-800">
                        {ev.httpStatus === 409 ? '申报锁库拦截' : '权限边界拦截'}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500">
                        {ev.timestamp}
                      </span>
                    </div>
                    <p className="text-slate-700 leading-relaxed">{ev.summary}</p>
                    <div className="text-[11px] text-slate-500">
                      触发人：{ev.actor}（{ev.role}） · 凭据 {ev.eventId}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
