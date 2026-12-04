import React, { useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Code2,
  Copy,
  Lock,
  ShieldCheck,
  Table2,
  UserCheck,
} from 'lucide-react';
import {
  buildEnterpriseOpenBotBundle,
  buildOpenBotAgentManifest,
  ENTERPRISE_PUBLIC_WORKERS,
  MCP_PERMISSION_MATRIX,
  PERSONAL_COPILOT_TEMPLATES,
  type DigitalWorkerTemplate,
  type PermissionCell,
} from '../data/openBotCatalog';

interface OpenBotDigitalWorkerCatalogProps {
  spaceId: string;
  onOpenAutomationDrawer?: () => void;
}

const PERMISSION_CELL_META: Record<PermissionCell, { label: string; className: string }> = {
  allow: { label: '允许', className: 'text-emerald-800 font-semibold' },
  proposal_only: { label: '仅提案', className: 'text-sky-800 font-semibold' },
  read_only: { label: '只读', className: 'text-slate-700 font-medium' },
  deny_403: { label: '403 阻断', className: 'text-rose-700 font-medium' },
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export const OpenBotDigitalWorkerCatalog: React.FC<OpenBotDigitalWorkerCatalogProps> = ({
  spaceId,
  onOpenAutomationDrawer,
}) => {
  const [subTab, setSubTab] = useState<'public' | 'personal' | 'matrix'>('public');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'https://nexpharma.internal';
  }, []);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2200);
  };

  const handleCopyAgent = async (template: DigitalWorkerTemplate) => {
    const manifest = buildOpenBotAgentManifest(template, origin, spaceId);
    const ok = await copyTextToClipboard(JSON.stringify(manifest, null, 2));
    if (ok) markCopied(template.id);
  };

  const handleCopyEnterpriseBundle = async () => {
    const bundle = buildEnterpriseOpenBotBundle(origin, spaceId);
    const ok = await copyTextToClipboard(JSON.stringify(bundle, null, 2));
    if (ok) markCopied('enterprise_bundle');
  };

  const renderWorkerList = (items: DigitalWorkerTemplate[]) => (
    <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
      {items.map((worker) => {
        const isExpanded = expandedId === worker.id;
        const isCopied = copiedKey === worker.id;
        return (
          <div key={worker.id} className="p-4 space-y-3 text-xs">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{worker.name}</span>
                  <span className="font-mono text-[11px] text-sky-800">{worker.id}</span>
                  {worker.mvpRequired && (
                    <span className="font-mono text-[10px] text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                      MVP 必配
                    </span>
                  )}
                  {worker.readOnly && (
                    <span className="font-mono text-[10px] text-amber-900 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                      SoD 严格只读
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 font-mono">
                  <span>归属：{worker.ownerOrRole}</span>
                  <span>·</span>
                  <span>隔离：{worker.pipelineScope}</span>
                  <span>·</span>
                  <span>触发：{worker.triggerMode}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : worker.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium whitespace-nowrap"
                >
                  <Code2 className="w-3.5 h-3.5 text-slate-500" />
                  {isExpanded ? '收起 JSON' : '预览配置'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyAgent(worker)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white font-medium whitespace-nowrap"
                >
                  {isCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      已复制配置
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      复制 OpenBot 配置
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
              <div className="p-2.5 rounded bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] font-semibold text-slate-800">数字人自动执行职责</div>
                <p className="text-slate-600 leading-relaxed mt-1">{worker.autoResponsibilities}</p>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] font-semibold text-slate-800">人工复核与合规红线</div>
                <p className="text-slate-600 leading-relaxed mt-1">{worker.humanGateBoundary}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-mono text-slate-600 pt-1 border-t border-slate-100">
              <span>
                绑定 MCP 工具 ({worker.allowedMcpTools.length})：
                <span className="text-slate-900">{worker.allowedMcpTools.join(' · ')}</span>
              </span>
              {worker.subscribedEvents.length > 0 && (
                <span>
                  订阅事件：
                  <span className="text-sky-800">{worker.subscribedEvents.join(' · ')}</span>
                </span>
              )}
              <span className="text-slate-500">通道：{worker.llmChannelPolicy}</span>
            </div>

            {isExpanded && (
              <pre className="p-3.5 rounded-md bg-slate-900 text-sky-100 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-72">
                {JSON.stringify(buildOpenBotAgentManifest(worker, origin, spaceId), null, 2)}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <section
      id="openbot-digital-worker-catalog"
      className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <div className="text-xs text-slate-500 font-mono">
            OpenBot × 灵犀药枢-NexPharma · 企业双层数字人治理清单与一键接入模板
          </div>
          <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
            企业数字人配置模板（5 公共 + 5 岗位副驾）与 MCP 权限矩阵
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenAutomationDrawer && (
            <button
              type="button"
              onClick={onOpenAutomationDrawer}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap"
            >
              <Bot className="w-3.5 h-3.5 text-sky-700" />
              打开数字人待审收件箱
            </button>
          )}
          <button
            type="button"
            onClick={handleCopyEnterpriseBundle}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap"
          >
            {copiedKey === 'enterprise_bundle' ? (
              <>
                <Check className="w-3.5 h-3.5" />
                已复制全量企业配置包
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                一键复制全量 OpenBot 配置包 (JSON)
              </>
            )}
          </button>
        </div>
      </div>

      {/* Relationship Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">企业公共流程数字人</span>
            <span className="font-mono text-sky-800 font-semibold">5 个 (MVP 必配 4 个)</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            由 PMO / 运营 / QA 托管，全管线共享、按 <span className="font-mono">space_id</span> 动态隔离，避免员工休假或离职导致 CRO 催办与监控断链。
          </p>
        </div>

        <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">员工岗位个人副驾模板</span>
            <span className="font-mono text-emerald-800 font-semibold">5 类模板 (OBO 继承)</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            员工在 OpenBot 按岗位一键克隆主副驾，严格继承本人 SSO 与管线 ACL；所有写操作均以提案进入收件箱待人工复核。
          </p>
        </div>

        <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">外部 CRO 合作方边界</span>
            <span className="font-mono text-rose-700 font-semibold">禁止自建内部机器人</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            仅经公共 <span className="font-mono">openbot-cro-coordinator</span> 接收脱敏盲样邮件并在受限视图接单回传，严禁穿透全量 SAR 或知识检索。
          </p>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        <button
          type="button"
          onClick={() => setSubTab('public')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
            subTab === 'public'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Bot className="w-3.5 h-3.5" />
          企业公共流程数字人 ({ENTERPRISE_PUBLIC_WORKERS.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('personal')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
            subTab === 'personal'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          员工岗位副驾模板 ({PERSONAL_COPILOT_TEMPLATES.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('matrix')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
            subTab === 'matrix'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Table2 className="w-3.5 h-3.5" />
          11 项 MCP 工具权限矩阵
        </button>
      </div>

      {/* Tab Content */}
      {subTab === 'public' && renderWorkerList(ENTERPRISE_PUBLIC_WORKERS)}

      {subTab === 'personal' && (
        <div className="space-y-3">
          {renderWorkerList(PERSONAL_COPILOT_TEMPLATES)}
          <div className="p-3.5 rounded-lg bg-rose-50/70 border border-rose-200 text-xs text-rose-950 flex items-start gap-2">
            <Lock className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <div>
              <strong>外部 CRO 协作者隔离策略：</strong>
              OpenBot 平台不对外部 CRO 账号开放自建内部研发机器人权限；任何外部 CRO 令牌尝试调用 MCP 工具、事件总线或 KnowledgeOS 检索接口，灵犀服务端将 100% 返回{' '}
              <span className="font-mono">HTTP 403 CRO_SCOPE_FORBIDDEN</span> 并记录安全审计事件。
            </div>
          </div>
        </div>
      )}

      {subTab === 'matrix' && (
        <div className="space-y-3">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                  <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">MCP 工具名称</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">所属分组</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">CRO 公共机器人</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">DMTA / FTO 公共</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">研发科学家副驾</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">项目负责人副驾</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">QA 只读</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">外部 CRO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {MCP_PERMISSION_MATRIX.map((row) => (
                  <tr key={row.toolName} className="hover:bg-slate-50/60">
                    <td className="py-2.5 px-3.5 font-mono text-[11px] font-semibold text-slate-900 whitespace-nowrap">
                      {row.toolName}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{row.category}</td>
                    {(
                      [
                        row.publicCroBot,
                        row.publicDmtaFtoBot,
                        row.scientistCopilot,
                        row.pmCopilot,
                        row.qaReadOnly,
                        row.externalCro,
                      ] as PermissionCell[]
                    ).map((cell, idx) => {
                      const meta = PERMISSION_CELL_META[cell];
                      return (
                        <td
                          key={idx}
                          className={`py-2.5 px-3 font-mono text-[11px] whitespace-nowrap ${meta.className}`}
                        >
                          {meta.label}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>
                所有「仅提案」工具均写入待审提案收件箱，由人类科学家一键复核确认后执行，并按{' '}
                <span className="font-mono text-slate-700">HUMAN_CONFIRMED_AGENT</span> 记入防篡改哈希审计链。
              </span>
            </div>
            <span className="font-mono">Endpoint: {origin}/api/mcp/rpc</span>
          </div>
        </div>
      )}
    </section>
  );
};
