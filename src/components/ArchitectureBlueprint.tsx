import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Cpu,
  Database,
  Layers,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Users,
  Workflow,
} from 'lucide-react';
import type { ArchitectureModule, MoleculeCandidate, ViewId } from '../types/discovery';
import {
  knowledgeClient,
  type GatewayMode,
  type McpToolInfo,
  type OpenBotIdentity,
  type OutboxStatusResponse,
  type PipelineSpaceState,
} from '../services/knowledgeClient';
import { OpenBotDigitalWorkerCatalog } from './OpenBotDigitalWorkerCatalog';

interface ArchitectureBlueprintProps {
  modules: ArchitectureModule[];
  activeMolecule: MoleculeCandidate | undefined;
  spaceState: PipelineSpaceState | null;
  identity: OpenBotIdentity;
  gatewayMode: GatewayMode;
  onNavigateView: (view: ViewId) => void;
  onOpenDispatchWithMolecule: (moleculeIds: string[]) => void;
  onOpenAuditDrawer: () => void;
  onOpenAutomationDrawer?: () => void;
  onAuditChanged: () => void;
}

const LAYERS: {
  id: ArchitectureModule['layerId'];
  index: string;
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: 'application',
    index: 'L4',
    title: '应用服务与可视化交互层',
    subtitle: 'Application & Visualization Layer · 承载研发工作台、分子资产与版本血缘 API',
    icon: Layers,
  },
  {
    id: 'orchestration',
    index: 'L3',
    title: '工作流编排与执行调度层',
    subtitle: 'Orchestration & Execution Layer · DAG 流水线编排、GPU/CPU 算力池与 LIMS/CRO 适配器',
    icon: Workflow,
  },
  {
    id: 'engine',
    index: 'L2',
    title: 'AI 算法与计算引擎层',
    subtitle: 'AI & Physics Engine Layer · 分子生成、ADMET+UQ、逆合成路线规划与主动学习调度',
    icon: Cpu,
  },
  {
    id: 'data',
    index: 'L1',
    title: '多模态数据与知识底座层',
    subtitle: 'Data & Knowledge Layer · LIMS/ELN 接入、KnowledgeOS 专利/SOP 检索与向量索引',
    icon: Database,
  },
];

const TRILATERAL_MAPPING = [
  {
    pillar: 'OpenBot 工作台 (openbot-vp)',
    role: '企业统一门户 + 行业模块管控 + 智能体协同中枢',
    boundary: '承接 pharma_rd 订阅、统一 SSO 身份、三层权限交集与双脑副驾编排；不自建私有文档表或重科学渲染。',
    contract: 'X-KB-Actor / X-OpenBot-Role / enabled_industry_modules=[pharma_rd]',
  },
  {
    pillar: 'KnowledgeOS (knowledge-sdk)',
    role: '统一非结构化知识、句级引用核验与合规治理真相源',
    boundary: '承接管线 Space/KB 隔离、专利/SOP/CRO 报告版本、citations:verify、:freeze (409) 与哈希链 audit_events；严禁存 SMILES 化学索引或 3D 坐标。',
    contract: 'POST /v2/retrieval:search · /v2/citations:verify · /v2/assets · :freeze',
  },
  {
    pillar: '灵犀药枢-NexPharma',
    role: '垂直化合物发现引擎 + 科学家专属科研执行工作台',
    boundary: '聚焦 2D/3D 口袋、干湿 CI、ADMET UQ、逆合成与 DMTA 血缘；不另建企业账号或孤立审计库，核心动作封装为 MCP 工具。',
    contract: 'MCP: get_molecule_evidence · query_dmta_deviation · draft_cro_dispatch',
  },
];

const PERSONA_MATRIX = [
  {
    persona: '研发科学家（药化 / 计化 / 药理 / 毒理）',
    primaryArena: '80% 在 OpenBot · 20% 深度链接进入 NexPharma',
    workflow: '日常通过 OpenBot 追踪进展、查文献/SOP、收异常提醒；需要 2D/3D 口袋复核、批量 SAR 对比或正式门控签核时经深度链接直达 NexPharma。',
    guardrail: '所有未公开 SMILES 自动标记 CONFIDENTIAL_IP + PRIVATE_VPC_ONLY，入库自动占位脱敏。',
  },
  {
    persona: '项目经理 / 管线负责人',
    primaryArena: '80% 在 灵犀药枢-NexPharma',
    workflow: '主控管线漏斗转化、TPP/MPO 阈值、CRO 工单周期、DMTA 主动学习重训与 PCC 里程碑闸门。',
    guardrail: 'PCC 锁定与 :freeze 需 Step-up 二次重鉴权，写入 actor_type=HUMAN 与 signature_meaning。',
  },
  {
    persona: 'QA 合规官 / 药监核查员',
    primaryArena: '100% 在 knowledgeos-ops / 只读审计台',
    workflow: '只读核验 SHA-256 哈希链、审批二审电子复核（四眼复核）、执行 :unfreeze 解冻与 GxP 导证。',
    guardrail: 'SoD 职责分离：研发业务写接口返回 HTTP 403 并落盘 ks_v7_security_event。',
  },
  {
    persona: '外部 CRO 合作方',
    primaryArena: '受限脱敏子视图（CroPortalView）',
    workflow: '仅可见分配给本机构的 CROTask、盲样代号与备样批次；按 SOP 回传测定 CSV。',
    guardrail: 'SMILES 全脱敏为 REDACTED-IP-LOT；严禁穿透 SAR 矩阵、竞品 FTO 或 AI 副驾检索（403 阻断）。',
  },
];

export const ArchitectureBlueprint: React.FC<ArchitectureBlueprintProps> = ({
  modules,
  activeMolecule,
  spaceState,
  identity,
  gatewayMode,
  onNavigateView,
  onOpenDispatchWithMolecule,
  onOpenAuditDrawer,
  onOpenAutomationDrawer,
  onAuditChanged,
}) => {
  const [selectedId, setSelectedId] = useState<string>('gov_rbac');
  const [mcpTools, setMcpTools] = useState<McpToolInfo[]>([]);
  const [selectedTool, setSelectedTool] = useState<string>('verify_fto_and_sop');
  const [mcpResult, setMcpResult] = useState<string | null>(null);
  const [mcpRunning, setMcpRunning] = useState<boolean>(false);
  const [outboxStatus, setOutboxStatus] = useState<OutboxStatusResponse | null>(null);
  const [replayingOutbox, setReplayingOutbox] = useState<boolean>(false);
  const [connectors, setConnectors] = useState<
    Array<{
      id: string;
      name: string;
      domain: string;
      mode: 'live_connected' | 'builtin_closed_loop';
      endpointConfigured: boolean;
      credentialConfigured: boolean;
      sanitizedHost: string | null;
      urlValid: boolean;
      envVars: string[];
      notes: string;
    }>
  >([]);

  useEffect(() => {
    knowledgeClient
      .getMcpTools(identity)
      .then((res) => setMcpTools(res.tools))
      .catch(() => setMcpTools([]));
    knowledgeClient
      .getOutboxStatus()
      .then((res) => setOutboxStatus(res))
      .catch(() => setOutboxStatus(null));
    knowledgeClient
      .getProductionConnectors(identity)
      .then((res) => setConnectors(res.connectors))
      .catch(() => setConnectors([]));
  }, [identity]);

  const handleReplayOutbox = async () => {
    setReplayingOutbox(true);
    try {
      const res = await knowledgeClient.replayOutbox();
      setOutboxStatus(res.outbox);
      onAuditChanged();
    } finally {
      setReplayingOutbox(false);
    }
  };

  const selectedModule = modules.find((m) => m.id === selectedId) ?? modules[0];
  const governanceModules = modules.filter((m) => m.layerId === 'governance');

  const isHighlighted = (mod: ArchitectureModule) =>
    mod.id === selectedModule.id || selectedModule.connectedIds.includes(mod.id);

  const handleRunMcpTool = async () => {
    setMcpRunning(true);
    try {
      const res = await knowledgeClient.invokeMcpTool(identity, selectedTool, {
        moleculeId: activeMolecule?.id ?? 'MF-108',
        spaceId: spaceState?.spaceId ?? 'SPC-KRAS-G12D',
        query: activeMolecule?.id ?? 'MF-108',
        moleculeIds: [activeMolecule?.id ?? 'MF-108', 'MF-097'],
      });
      setMcpResult(JSON.stringify(res, null, 2));
      onAuditChanged();
    } catch (err) {
      setMcpResult(String(err));
    } finally {
      setMcpRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Trilateral Triad Architecture Summary (总览-02D) */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <div className="text-xs text-slate-500 font-mono">
              总览-02D · OpenBot × KnowledgeOS × NexPharma 三方铁三角集成架构
            </div>
            <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
              三方融合边界契约与双脑 MCP 工具实测台
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 font-mono">
            <span>网关模式：{gatewayMode === 'live' ? 'Live HMAC 代理' : '内置 v2 高仿真'}</span>
            <span>·</span>
            <span>绑定空间：{spaceState?.spaceId ?? 'SPC-KRAS-G12D'}</span>
            <button
              type="button"
              onClick={onOpenAuditDrawer}
              className="font-sans text-sky-700 font-medium hover:underline"
            >
              管理网关与冻结锁
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {TRILATERAL_MAPPING.map((item) => (
            <div
              key={item.pillar}
              className="p-4 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2 flex flex-col justify-between"
            >
              <div className="space-y-1.5">
                <div className="text-sm font-semibold text-slate-900">{item.pillar}</div>
                <div className="text-xs font-medium text-sky-800">{item.role}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{item.boundary}</p>
              </div>
              <div className="pt-2 border-t border-slate-200 font-mono text-[11px] text-slate-700 break-words">
                {item.contract}
              </div>
            </div>
          ))}
        </div>

        {/* Interactive Dual-Brain MCP Tool Playground */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/40 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-sky-700 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  OpenBot 双脑科研副驾 · MCP 协议工具实测（真实调用 /api/mcp/invoke 并写审计链）
                </div>
                <div className="text-[11px] text-slate-500">
                  当前上下文：身份 {identity.actor} ({identity.role}) · 目标分子{' '}
                  <span className="font-mono">{activeMolecule?.id ?? 'MF-108'}</span> · 隔离空间{' '}
                  <span className="font-mono">{spaceState?.spaceId ?? 'SPC-KRAS-G12D'}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                aria-label="选择 MCP 工具"
                value={selectedTool}
                onChange={(e) => setSelectedTool(e.target.value)}
                className="font-mono text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
              >
                {mcpTools.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} ({t.source})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={mcpRunning}
                onClick={handleRunMcpTool}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {mcpRunning ? '执行中...' : '调用 MCP 工具'}
              </button>
              {selectedTool === 'draft_cro_dispatch' && activeMolecule && (
                <button
                  type="button"
                  onClick={() => onOpenDispatchWithMolecule([activeMolecule.id])}
                  className="px-3 py-1.5 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-md whitespace-nowrap"
                >
                  回填至派发抽屉
                </button>
              )}
            </div>
          </div>

          {mcpTools.find((t) => t.name === selectedTool) && (
            <div className="text-xs text-slate-600">
              工具说明：{mcpTools.find((t) => t.name === selectedTool)?.description}
            </div>
          )}

          {mcpResult && (
            <pre className="p-3.5 rounded-md bg-slate-900 text-sky-100 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-64">
              {mcpResult}
            </pre>
          )}
        </div>
      </section>

      {/* Enterprise 5-Public + 5-Personal OpenBot Digital Worker Catalog & 11-MCP Permission Matrix */}
      <OpenBotDigitalWorkerCatalog
        spaceId={spaceState?.spaceId ?? 'SPC-KRAS-G12D'}
        onOpenAutomationDrawer={onOpenAutomationDrawer}
      />

      {/* Persona x Main Battleground Matrix & Phase 1-2 Cross-Repo Contracts */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-sky-700" />
              <h2 className="text-sm font-semibold text-slate-900">
                人群 × 主战场收口矩阵（含外部 CRO 隔离）
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-500">
              挂载策略：同源导航 + URL 深度链接 + 静默 SSO
            </span>
          </div>
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
            {PERSONA_MATRIX.map((row) => (
              <div key={row.persona} className="p-3.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{row.persona}</span>
                  <span className="font-mono text-[11px] text-sky-800 font-medium">
                    {row.primaryArena}
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed">{row.workflow}</p>
                <div className="text-[11px] text-slate-500 font-mono">
                  安全护栏：{row.guardrail}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <h2 className="text-sm font-semibold text-slate-900">
                跨仓最小契约与 Phase 2 硬验收门禁
              </h2>
            </div>
            <span className="font-mono text-[11px] text-emerald-700 font-semibold">
              已齐套落地
            </span>
          </div>

          <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1.5">
            <div className="font-semibold text-slate-900">全局关联主键（四仓时间线串联）</div>
            <div className="font-mono text-[11px] text-slate-700 break-words leading-relaxed">
              tenant_id · pipeline_code · candidate_id · snap_id · kb_snapshot_version · model_version · trace_id
            </div>
            <div className="font-mono text-[11px] text-slate-600">
              人机双轨审计：actor_type (HUMAN / HUMAN_CONFIRMED_AGENT / SYSTEM) · agent_id · signature_meaning
            </div>
          </div>

          <ul className="space-y-2 text-xs text-slate-700">
            <li className="p-2.5 rounded border border-slate-200 bg-white">
              <div className="font-semibold text-slate-900">① 双端 409 合规冻结门禁</div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                触发 :freeze 后，KnowledgeOS 资产接口与 NexPharma 工作台 PUT 写接口同步返回 HTTP 409 并落盘 ks_v7_security_event。
              </div>
            </li>
            <li className="p-2.5 rounded border border-slate-200 bg-white">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">② Outbox 断网零丢单幂等重放</span>
                <button
                  type="button"
                  disabled={replayingOutbox}
                  onClick={handleReplayOutbox}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded"
                >
                  <RefreshCw className="w-3 h-3" />
                  {replayingOutbox ? '重放中...' : '重放队列'}
                </button>
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5 font-mono">
                待重放：{outboxStatus?.pendingCount ?? 0} · 已送达：{outboxStatus?.deliveredCount ?? 0} · Idempotency-Key 去重
              </div>
            </li>
            <li className="p-2.5 rounded border border-slate-200 bg-white">
              <div className="font-semibold text-slate-900">③ 跨管线 ACL 100% 越权拦截</div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                可切换顶部「周明哲 (TYK2 专项)」尝试访问 PRJ-KRAS-G12D，验证服务端 403 PIPELINE_SCOPE_FORBIDDEN 与 ks_v7_security_event 落盘。
              </div>
            </li>
          </ul>
        </div>
      </section>

      {/* Original NexPharma 5-Layer Module Topology */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <div className="text-xs text-slate-500 font-mono">
              四层纵向技术分层 + 一条横向治理/可观测总线 · 点击节点检视与 KnowledgeOS / OpenBot 的映射契约
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
              NexPharma 模块拓扑与数据契约检视器
            </h2>
          </div>
          <div className="text-xs text-slate-600 font-mono">
            核心快照键：candidate_id + space_id + model_version + eval_timestamp
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 pt-5 items-start">
          <div className="xl:col-span-8 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-9 space-y-3">
                {LAYERS.map((layer) => {
                  const Icon = layer.icon;
                  const layerMods = modules.filter((m) => m.layerId === layer.id);
                  return (
                    <div
                      key={layer.id}
                      className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/50 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Icon className="w-4 h-4 text-sky-700 shrink-0" />
                          <span className="font-mono text-xs font-semibold text-sky-800">
                            {layer.index}
                          </span>
                          <span className="text-xs font-semibold text-slate-900">
                            {layer.title}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 hidden sm:inline truncate">
                          {layer.subtitle.split('·')[1]}
                        </span>
                      </div>

                      <div
                        className={`grid gap-2 ${
                          layerMods.length === 3
                            ? 'grid-cols-1 sm:grid-cols-3'
                            : 'grid-cols-1 sm:grid-cols-2'
                        }`}
                      >
                        {layerMods.map((mod) => {
                          const isSelected = mod.id === selectedModule.id;
                          const connected = selectedModule.connectedIds.includes(mod.id);
                          return (
                            <button
                              key={mod.id}
                              type="button"
                              onClick={() => setSelectedId(mod.id)}
                              className={`text-left p-3 rounded-md border transition-colors duration-75 ${
                                isSelected
                                  ? 'bg-slate-900 border-slate-900 text-white'
                                  : connected
                                    ? 'bg-sky-50 border-sky-500 text-slate-900'
                                    : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 opacity-85'
                              }`}
                            >
                              <div className="text-xs font-semibold leading-snug">{mod.name}</div>
                              <div
                                className={`text-[10px] font-mono mt-1 truncate ${
                                  isSelected ? 'text-slate-300' : 'text-slate-500'
                                }`}
                              >
                                {mod.englishName}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="lg:col-span-3 border border-slate-200 rounded-lg p-3.5 bg-slate-50 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0" />
                    <span>横向治理与双底座总线</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    身份委托 OpenBot，审计与合规冻结委托 KnowledgeOS
                  </p>
                </div>

                <div className="space-y-2.5 flex-1 flex flex-col justify-center">
                  {governanceModules.map((mod) => {
                    const isSelected = mod.id === selectedModule.id;
                    const connected = isHighlighted(mod) && !isSelected;
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => setSelectedId(mod.id)}
                        className={`w-full text-left p-3 rounded-md border transition-all ${
                          isSelected
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : connected
                              ? 'bg-sky-50 border-sky-500 text-slate-900'
                              : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold leading-snug">{mod.name}</div>
                        <div
                          className={`text-[10px] font-mono mt-1 ${
                            isSelected ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {mod.englishName}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <aside className="xl:col-span-4 border border-slate-200 rounded-lg p-5 bg-white space-y-4">
            <div className="pb-3 border-b border-slate-200">
              <div className="text-[11px] font-mono text-sky-700">{selectedModule.englishName}</div>
              <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                {selectedModule.name}
              </h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                {selectedModule.summary}
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">核心数据契约 (Schema)</div>
              <div className="p-3 rounded-md bg-slate-900 text-sky-200 font-mono text-[11px] leading-relaxed break-words">
                {selectedModule.dataContract}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-800">上游输入 (Inputs)</div>
                <ul className="space-y-1 text-slate-600">
                  {selectedModule.inputs.map((inp) => (
                    <li key={inp}>· {inp}</li>
                  ))}
                </ul>
              </div>
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-800">下游输出 (Outputs)</div>
                <ul className="space-y-1 text-slate-600">
                  {selectedModule.outputs.map((out) => (
                    <li key={out}>· {out}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                联动上下游模块（点击快速切换）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedModule.connectedIds.map((cid) => {
                  const target = modules.find((m) => m.id === cid);
                  if (!target) return null;
                  return (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => setSelectedId(cid)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-500 hover:text-sky-800 transition-colors"
                    >
                      {target.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedModule.linkedView && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => onNavigateView(selectedModule.linkedView!)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  跳转至对应前端工作台视图
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </aside>
        </div>
      </section>

      {/* Enterprise Private-Cloud Production Connectors Readiness Table */}
      {connectors.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                企业私有云生产级外部连接器就绪清单
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                所有外部算力、商业数据库与实验室网关密钥均仅托管于服务端环境变量，未配置时自动运行本地闭环内核
              </p>
            </div>
            <span className="font-mono text-xs text-slate-600 tabular-nums">
              已直连生产 {connectors.filter((c) => c.mode === 'live_connected').length} / {connectors.length}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-slate-500">
                  <th className="py-2.5 px-4 font-medium">连接器与业务域</th>
                  <th className="py-2.5 px-4 font-medium">当前运行模式</th>
                  <th className="py-2.5 px-4 font-medium">目标主机 / 凭证状态</th>
                  <th className="py-2.5 px-4 font-medium">服务端环境变量键</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {connectors.map((conn) => (
                  <tr key={conn.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{conn.name}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{conn.domain} · {conn.notes}</div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px]">
                      {conn.mode === 'live_connected' ? (
                        <span className="text-emerald-700 font-semibold">● 已直连生产</span>
                      ) : !conn.urlValid ? (
                        <span className="text-rose-700 font-semibold">× URL 格式无效</span>
                      ) : (
                        <span className="text-slate-600">○ 内置闭环模式</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                      <div>{conn.sanitizedHost ?? '未绑定外部地址'}</div>
                      <div className="text-slate-400">
                        凭证：{conn.credentialConfigured ? '已就绪' : '未配置（可选）'}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                      {(conn.envVars ?? []).join(' · ') || '未登记'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
