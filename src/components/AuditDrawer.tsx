import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Database,
  Download,
  History,
  Lock,
  MessageSquarePlus,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import type { MoleculeCandidate, ReviewAnnotation } from '../types/discovery';
import type {
  GatewayMode,
  HashChainedAuditEvent,
  IntegrationProbeResult,
  KnowledgeAssetHit,
  OpenBotIdentity,
  PipelineSpaceState,
} from '../services/knowledgeClient';

interface AuditDrawerProps {
  isOpen: boolean;
  projectId: string;
  activeMoleculeId: string;
  identity: OpenBotIdentity;
  molecules: MoleculeCandidate[];
  annotations: ReviewAnnotation[];
  auditEvents: HashChainedAuditEvent[];
  chainValid: boolean;
  assets: KnowledgeAssetHit[];
  spaceState: PipelineSpaceState | null;
  gatewayMode: GatewayMode;
  liveConfigured: boolean;
  onClose: () => void;
  onInspectMolecule?: (moleculeId: string) => void;
  onAddAnnotation: (ann: Omit<ReviewAnnotation, 'id' | 'timestamp'>) => Promise<void> | void;
  onToggleMode: (mode: GatewayMode) => Promise<void>;
  onFreezeSpace: (reason: string) => Promise<void>;
  onUnfreezeSpace: (reason: string) => Promise<void>;
  onExportComplianceBundle: () => Promise<void>;
  onResetBaseline: (reauthPasscode?: string) => Promise<void>;
  onProbeIntegration?: () => Promise<IntegrationProbeResult>;
}

export const AuditDrawer: React.FC<AuditDrawerProps> = ({
  isOpen,
  projectId,
  activeMoleculeId,
  identity,
  molecules,
  annotations,
  auditEvents,
  chainValid,
  assets,
  spaceState,
  gatewayMode,
  liveConfigured,
  onClose,
  onInspectMolecule,
  onAddAnnotation,
  onToggleMode,
  onFreezeSpace,
  onUnfreezeSpace,
  onExportComplianceBundle,
  onResetBaseline,
  onProbeIntegration,
}) => {
  const [tab, setTab] = useState<'annotations' | 'audit' | 'governance'>('audit');
  const [auditFilter, setAuditFilter] = useState<
    'all' | 'blocked' | 'decision' | 'citation' | 'mcp'
  >('all');
  const [auditQuery, setAuditQuery] = useState<string>('');
  const [targetId, setTargetId] = useState<string>(activeMoleculeId);
  const [author, setAuthor] = useState<string>(identity.actor);
  const [role, setRole] = useState<ReviewAnnotation['role']>(
    identity.role === 'QA 合规官' || identity.role === '外部 CRO' ? '药物化学' : identity.role,
  );
  const [tag, setTag] = useState<ReviewAnnotation['tag']>('结论');
  const [content, setContent] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [freezeInput, setFreezeInput] = useState<string>(
    'PCC 候选化合物锁定并进入 IND 申报窗口，依据 GxP 冻结管线核心证据库',
  );
  const [freezeErr, setFreezeErr] = useState<string>('');
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const [resetPasscode, setResetPasscode] = useState<string>('');
  const [exporting, setExporting] = useState<boolean>(false);
  const [probing, setProbing] = useState<boolean>(false);
  const [probeResult, setProbeResult] = useState<IntegrationProbeResult | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (activeMoleculeId) setTargetId(activeMoleculeId);
      setAuthor(identity.actor);
      if (identity.role !== 'QA 合规官' && identity.role !== '外部 CRO') {
        setRole(identity.role);
      }
    }
  }, [isOpen, activeMoleculeId, projectId, identity.actor, identity.role]);

  const projectMols = useMemo(
    () => molecules.filter((m) => m.projectId === projectId),
    [molecules, projectId],
  );
  const projectMolIds = useMemo(
    () => new Set(projectMols.map((m) => m.id)),
    [projectMols],
  );
  const projectAnnotations = annotations.filter((a) => a.projectId === projectId);
  const isFrozen = Boolean(spaceState?.frozen);
  const isQaRole = Boolean(identity.readOnlyQa || identity.role === 'QA 合规官');

  const filteredAuditEvents = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return auditEvents.filter((evt) => {
      if (auditFilter === 'blocked' && evt.httpStatus !== 403 && evt.httpStatus !== 409) {
        return false;
      }
      if (
        auditFilter === 'decision' &&
        evt.eventType !== 'DECISION_RECORDED' &&
        evt.eventType !== 'SITE_LOCK_UPDATED' &&
        evt.eventType !== 'COMPLIANCE_COSIGN_APPROVED'
      ) {
        return false;
      }
      if (auditFilter === 'citation' && evt.eventType !== 'CITATION_VERIFIED') {
        return false;
      }
      if (
        auditFilter === 'mcp' &&
        evt.eventType !== 'MCP_TOOL_INVOKED' &&
        evt.eventType !== 'COPILOT_GEMINI_INFERENCE'
      ) {
        return false;
      }
      if (q) {
        const hay = `${evt.eventType} ${evt.targetId} ${evt.actor} ${evt.role} ${evt.summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditEvents, auditFilter, auditQuery]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) {
      setError('请输入具体的评审结论、风险提示或修饰建议。');
      return;
    }
    setError('');
    await onAddAnnotation({
      projectId,
      targetType: targetId === 'wet_lab' ? 'stage' : 'molecule',
      targetId: targetId || activeMoleculeId,
      author: author.trim() || '研发评审员',
      role,
      tag,
      content: content.trim(),
    });
    setContent('');
  };

  const handleFreezeAction = async () => {
    if (!freezeInput.trim()) {
      setFreezeErr('请填写合规冻结或 QA 解冻理由（必填）。');
      return;
    }
    setFreezeErr('');
    if (isFrozen) {
      await onUnfreezeSpace(freezeInput.trim());
    } else {
      await onFreezeSpace(freezeInput.trim());
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35"
      role="dialog"
      aria-modal="true"
      aria-label="KnowledgeOS 评审、受控资产与哈希链审计抽屉"
    >
      <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              KnowledgeOS 合规治理与防篡改审计台
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono">
              空间 {spaceState?.spaceId ?? '—'} · 哈希链校验：
              <span className={chainValid ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                {chainValid ? '完整无篡改' : '校验异常'}
              </span>
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭治理与审计抽屉"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'audit'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              哈希链审计 ({auditEvents.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('governance')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'governance'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              受控资产与冻结 ({assets.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('annotations')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'annotations'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              跨学科批注 ({projectAnnotations.length})
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {/* TAB 1: Tamper-Evident Hash-Chained Audit Ledger */}
          {tab === 'audit' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>KnowledgeOS Schema v7 · SHA-256 哈希链审计真相源</span>
                    </div>
                    <div className="text-slate-600">
                      供 QA 合规官 / 药监只读核查导证（支持 403 SoD 越权与 409 冻结拦截溯源）
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={async () => {
                      setExporting(true);
                      try {
                        await onExportComplianceBundle();
                      } finally {
                        setExporting(false);
                      }
                    }}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {exporting ? '生成中...' : '导出 GxP 核查包'}
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 font-mono tabular-nums text-[11px]">
                  <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <div className="text-slate-500 font-sans">409 冻结拦截</div>
                    <div className="font-semibold text-rose-700 text-sm">
                      {auditEvents.filter((e) => e.httpStatus === 409).length}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <div className="text-slate-500 font-sans">403 SoD 拦截</div>
                    <div className="font-semibold text-amber-700 text-sm">
                      {auditEvents.filter((e) => e.httpStatus === 403).length}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <div className="text-slate-500 font-sans">句级核验次数</div>
                    <div className="font-semibold text-sky-800 text-sm">
                      {auditEvents.filter((e) => e.eventType === 'CITATION_VERIFIED').length}
                    </div>
                  </div>
                </div>
              </div>

              {/* Audit filter & search bar */}
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={auditQuery}
                    onChange={(e) => setAuditQuery(e.target.value)}
                    placeholder="按分子 ID、评审人或事件摘要检索审计链..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {(
                    [
                      ['all', `全部 (${auditEvents.length})`],
                      [
                        'blocked',
                        `拦截 403/409 (${auditEvents.filter((e) => e.httpStatus === 403 || e.httpStatus === 409).length})`,
                      ],
                      ['decision', '门控/位点决策'],
                      ['citation', '句级核验'],
                      ['mcp', 'MCP 编排'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setAuditFilter(key)}
                      className={`px-2 py-1 rounded border transition-colors whitespace-nowrap ${
                        auditFilter === key
                          ? 'bg-slate-900 text-white border-slate-900 font-medium'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                {filteredAuditEvents.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">
                    无符合筛选条件的审计事件。
                  </p>
                ) : (
                  filteredAuditEvents.map((evt) => {
                    const isBlocked = evt.httpStatus === 409 || evt.httpStatus === 403;
                    const isMolTarget = projectMolIds.has(evt.targetId);
                    return (
                      <div key={evt.eventId} className="p-4 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`font-mono font-semibold ${
                                isBlocked ? 'text-rose-700' : 'text-sky-800'
                              }`}
                            >
                              HTTP {evt.httpStatus}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="font-semibold text-slate-900 truncate">
                              {evt.eventType}
                            </span>
                            <span className="text-slate-400">·</span>
                            {isMolTarget && onInspectMolecule ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onInspectMolecule(evt.targetId);
                                  onClose();
                                }}
                                className="font-mono text-sky-700 hover:text-sky-900 hover:underline underline-offset-2 shrink-0"
                              >
                                {evt.targetId}
                              </button>
                            ) : (
                              <span className="font-mono text-slate-700 shrink-0">
                                {evt.targetId}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {evt.timestamp}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{evt.summary}</p>
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono">
                          <span>
                            {evt.actor} ({evt.role}) · {evt.v21Trace.actor_type ?? 'HUMAN'} ·{' '}
                            {evt.v21Trace.policy_decision}
                            {evt.v21Trace.security_event_schema ? ' · ks_v7_security_event' : ''}
                          </span>
                          <span title={evt.entryHash}>
                            hash: {evt.entryHash.slice(0, 12)}…
                          </span>
                        </div>
                        {(evt.v21Trace.signature_meaning || evt.v21Trace.trace_id) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                            <span>
                              {evt.v21Trace.signature_meaning
                                ? `签核语义：${evt.v21Trace.signature_meaning}`
                                : `agent_id：${evt.v21Trace.agent_id ?? evt.v21Trace.agent}`}
                            </span>
                            {evt.v21Trace.trace_id && <span>trace: {evt.v21Trace.trace_id}</span>}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Governed Assets, Compliance Freeze (:freeze) & Dual-Mode Gateway */}
          {tab === 'governance' && (
            <div className="space-y-5">
              {/* Dual-Mode Gateway Selector */}
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                    <Server className="w-3.5 h-3.5 text-sky-700" />
                    <span>KnowledgeOS /v2/* 网关运行模式</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    {liveConfigured ? '已检测服务端 LIVE URL' : '未配置 LIVE URL'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleMode('simulation')}
                    className={`py-2 px-3 rounded-md border font-medium text-left transition-colors ${
                      gatewayMode === 'simulation'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div>内置高仿真协议核</div>
                    <div className="text-[10px] opacity-80 mt-0.5">完整 /v2/* + 409 冻结 + 哈希链</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleMode('live')}
                    className={`py-2 px-3 rounded-md border font-medium text-left transition-colors ${
                      gatewayMode === 'live'
                        ? 'bg-sky-700 text-white border-sky-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div>Live 服务端 HMAC 代理</div>
                    <div className="text-[10px] opacity-80 mt-0.5">直连 KNOWLEDGE_SDK_BASE_URL</div>
                  </button>
                </div>

                {onProbeIntegration && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-600">
                        三端联调连通性与 HMAC / MCP 鉴权自检
                      </span>
                      <button
                        type="button"
                        disabled={probing}
                        onClick={async () => {
                          setProbing(true);
                          try {
                            const res = await onProbeIntegration();
                            setProbeResult(res);
                          } finally {
                            setProbing(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-medium whitespace-nowrap"
                      >
                        <Activity className="w-3 h-3 text-sky-700" />
                        {probing ? '探测中...' : '执行联调探针'}
                      </button>
                    </div>
                    {probeResult && (
                      <div
                        className={`p-2.5 rounded border text-[11px] space-y-1 ${
                          probeResult.ok
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <div className="font-medium">{probeResult.message}</div>
                        <div className="font-mono text-[10px] text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>HMAC: {probeResult.hmacConfigured ? '已启用' : '未配置'}</span>
                          <span>MCP Auth: {probeResult.mcpAuthConfigured ? '已启用' : '开放测试'}</span>
                          <span>CORS 白名单: {probeResult.corsAllowedOriginsCount} 项</span>
                          {probeResult.httpStatus !== null && (
                            <span>HTTP {probeResult.httpStatus} · {probeResult.latencyMs}ms</span>
                          )}
                          <span>检测于 {probeResult.checkedAt}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Compliance Freeze Control (:freeze) */}
              <div
                className={`p-4 rounded-lg border space-y-3 text-xs ${
                  isFrozen
                    ? 'bg-rose-50/70 border-rose-200'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    {isFrozen ? (
                      <Lock className="w-3.5 h-3.5 text-rose-700" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5 text-emerald-700" />
                    )}
                    <span>
                      PCC 锁定 / 申报期合规冻结（POST /v2/spaces/&#123;id&#125;:freeze）
                    </span>
                  </div>
                  <span
                    className={`font-semibold ${isFrozen ? 'text-rose-700' : 'text-emerald-700'}`}
                  >
                    {isFrozen ? '● 已冻结 (409)' : '● 正常可写'}
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  触发冻结后，任何针对本管线的资产写入、分子锁定/淘汰沉淀或批注归档都将由后端协议级阻断（返回 HTTP 409 SPACE_COMPLIANCE_FROZEN）并记录安全审计事件。
                </p>
                <div className="space-y-1">
                  <label htmlFor="freeze-reason-input" className="block text-[11px] text-slate-600">
                    {isFrozen ? 'QA 合规解冻审批理由' : '冻结原因（必填，写入哈希审计链）'}
                  </label>
                  <input
                    id="freeze-reason-input"
                    type="text"
                    value={freezeInput}
                    onChange={(e) => setFreezeInput(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                  />
                  {freezeErr && <p className="text-rose-700 text-[11px]">{freezeErr}</p>}
                </div>
                {isFrozen && !isQaRole && (
                  <div className="px-2.5 py-2 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    SoD 审批提示：当前身份为「{identity.actor} ({identity.role})」，解除冻结需由顶部切换至「QA 合规官」审批执行；直接提交将触发服务端 HTTP 403 拦截留痕。
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleFreezeAction}
                  className={`w-full py-2 rounded-md text-xs font-medium text-white ${
                    isFrozen
                      ? 'bg-slate-900 hover:bg-slate-800'
                      : 'bg-rose-700 hover:bg-rose-800'
                  }`}
                >
                  {isFrozen ? 'QA 审批解除冻结态' : '立即触发申报期只读冻结 (:freeze)'}
                </button>
              </div>

              {/* Governed Assets List */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-900">
                  管线隔离空间受控知识资产 ({assets.length})
                </div>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                  {assets.map((asset) => (
                    <div key={asset.docId} className="p-3.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-sky-800 font-semibold">
                          {asset.category} · {asset.docId}@{asset.version}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {asset.createdAt}
                        </span>
                      </div>
                      <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-2">
                        <span>{asset.title}</span>
                        {asset.ipClassification === 'CONFIDENTIAL_IP' && (
                          <span className="font-mono text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                            CONFIDENTIAL_IP · PRIVATE_VPC_ONLY
                          </span>
                        )}
                        {asset.smilesRedacted && (
                          <span className="font-mono text-[10px] text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                            SMILES 已脱敏
                          </span>
                        )}
                      </div>
                      <p className="text-slate-600 leading-relaxed">{asset.excerpt}</p>
                      <div className="font-mono text-[10px] text-slate-400 break-all pt-0.5">
                        {asset.uri} · sha256:{asset.sha256.slice(0, 14)}…
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Baseline Persistence Reset */}
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">服务端持久化基线管理</span>
                  <span className="text-[11px] text-slate-500">刷新自动保留当前研发进度</span>
                </div>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-medium"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    重置至初始演示基线
                  </button>
                ) : (
                  <div className="space-y-2">
                    <input
                      type="password"
                      autoComplete="off"
                      value={resetPasscode}
                      onChange={(e) => setResetPasscode(e.target.value)}
                      placeholder="请输入 21 CFR Part 11 二次认证口令 (≥6位) 以确认重置..."
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-600"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await onResetBaseline(resetPasscode.trim());
                          setResetPasscode('');
                          setConfirmReset(false);
                        }}
                        className="px-3 py-1.5 rounded-md bg-rose-700 hover:bg-rose-800 text-white font-medium"
                      >
                        确认清空并恢复基线
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetPasscode('');
                          setConfirmReset(false);
                        }}
                        className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Interdisciplinary Review Annotations */}
          {tab === 'annotations' && (
            <div className="space-y-5">
              {isQaRole && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                  <strong>QA 合规官只读核查模式（SoD）：</strong>
                  您当前可审阅全量跨学科批注；如尝试提交研发批注，服务端将执行职责分离拦截（HTTP 403）并记入哈希审计链。
                </div>
              )}
              <form
                onSubmit={handleSubmit}
                className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3"
                noValidate
              >
                <div className="text-xs font-semibold text-slate-900">
                  新增跨学科评审意见（同步沉淀至 KnowledgeOS）
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="ann-target" className="block text-[11px] text-slate-600">
                      关联分子 / 阶段
                    </label>
                    <select
                      id="ann-target"
                      value={targetId}
                      onChange={(e) => setTargetId(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded"
                    >
                      {projectMols.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} ({m.name.slice(0, 10)})
                        </option>
                      ))}
                      <option value="wet_lab">阶段：湿实验验证</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="ann-role" className="block text-[11px] text-slate-600">
                      学科角色
                    </label>
                    <select
                      id="ann-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value as ReviewAnnotation['role'])}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded"
                    >
                      <option value="药物化学">药物化学</option>
                      <option value="计算化学">计算化学</option>
                      <option value="药理">药理</option>
                      <option value="毒理">毒理</option>
                      <option value="项目负责人">项目负责人</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="ann-author" className="block text-[11px] text-slate-600">
                      评审人姓名
                    </label>
                    <input
                      id="ann-author"
                      type="text"
                      value={author}
                      onChange={(e) => setAuthor(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ann-tag" className="block text-[11px] text-slate-600">
                      批注类型
                    </label>
                    <select
                      id="ann-tag"
                      value={tag}
                      onChange={(e) => setTag(e.target.value as ReviewAnnotation['tag'])}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded"
                    >
                      <option value="结论">结论</option>
                      <option value="风险提示">风险提示</option>
                      <option value="修饰建议">修饰建议</option>
                      <option value="评审通过">评审通过</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="ann-content" className="block text-[11px] text-slate-600">
                    评审内容
                  </label>
                  <textarea
                    id="ann-content"
                    rows={3}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="填写结构优化建议、毒理风险复核或 PCC 推进结论..."
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded"
                  />
                  {error && <p className="text-xs text-rose-700">{error}</p>}
                </div>

                <button
                  type="submit"
                  className="w-full py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  发布评审意见并归档至 KnowledgeOS
                </button>
              </form>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                {projectAnnotations.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">暂无批注记录。</p>
                ) : (
                  projectAnnotations.map((ann) => (
                    <div key={ann.id} className="p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {projectMolIds.has(ann.targetId) && onInspectMolecule ? (
                            <button
                              type="button"
                              onClick={() => {
                                onInspectMolecule(ann.targetId);
                                onClose();
                              }}
                              className="font-mono font-semibold text-sky-800 hover:underline underline-offset-2"
                            >
                              {ann.targetId}
                            </button>
                          ) : (
                            <span className="font-mono font-semibold text-sky-800">
                              {ann.targetId}
                            </span>
                          )}
                          <span className="text-slate-400">·</span>
                          <span className="font-medium text-slate-900">{ann.author}</span>
                          <span className="text-slate-400">({ann.role})</span>
                        </div>
                        <span
                          className={`font-medium ${
                            ann.tag === '风险提示'
                              ? 'text-rose-700'
                              : ann.tag === '评审通过'
                                ? 'text-emerald-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {ann.tag}
                        </span>
                      </div>
                      <p className="text-slate-700 leading-relaxed">{ann.content}</p>
                      <div className="text-[11px] font-mono text-slate-400">{ann.timestamp}</div>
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
