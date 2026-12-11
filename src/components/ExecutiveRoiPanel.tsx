import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, FileDown, Printer, RefreshCw } from 'lucide-react';
import type { ExecutiveRoiSnapshot } from '../types/discovery';
import { knowledgeClient, type OpenBotIdentity } from '../services/knowledgeClient';

interface ExecutiveRoiPanelProps {
  identity: OpenBotIdentity;
  activeProjectId: string;
  onSwitchProject?: (projectId: string) => void;
  defaultExpanded?: boolean;
}

export const ExecutiveRoiPanel: React.FC<ExecutiveRoiPanelProps> = ({
  identity,
  activeProjectId,
  onSwitchProject,
  defaultExpanded = true,
}) => {
  const [scope, setScope] = useState<'project' | 'ALL'>('ALL');
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ExecutiveRoiSnapshot | null>(null);

  const targetScope = scope === 'ALL' ? 'ALL' : activeProjectId;

  const fetchMetrics = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await knowledgeClient.getExecutiveRoiMetrics(identity, targetScope);
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载研发效能指标失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (identity.role === '外部 CRO') return;
    void fetchMetrics();
  }, [identity.actor, identity.role, targetScope]);

  const handlePrintBrief = () => {
    window.print();
  };

  if (identity.role === '外部 CRO') return null;

  return (
    <section className="bg-white border border-slate-200 rounded-lg">
      {/* Header Row */}
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>研发提质增效核算</span>
            <span aria-hidden="true">·</span>
            <span>{scope === 'ALL' ? '全管线组合视角' : '当前单管线视角'}</span>
            {snapshot && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {snapshot.pipelineBreakdown.length} 条活跃管线
                </span>
              </>
            )}
          </div>
          <h2 className="text-base font-semibold text-slate-900 mt-0.5">
            研发效能与降本增效 ROI 看板
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setScope('ALL')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                scope === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              多管线组合
            </button>
            <button
              type="button"
              onClick={() => setScope('project')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                scope === 'project'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              当前管线
            </button>
          </div>

          <button
            type="button"
            onClick={() => void fetchMetrics()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>

          <button
            type="button"
            onClick={handlePrintBrief}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            打印周报
          </button>

          <a
            href="/NexPharma-Customer-Whitepaper.pdf"
            download="灵犀药枢-NexPharma-客户价值白皮书.pdf"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-sky-800 hover:text-sky-950 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md whitespace-nowrap shrink-0"
          >
            <FileDown className="w-3.5 h-3.5" />
            产品白皮书 PDF
          </a>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md whitespace-nowrap shrink-0"
          >
            {expanded ? (
              <>
                收起 <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                展开 <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-5 space-y-5">
          {error ? (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
              {error}
            </div>
          ) : !snapshot ? (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              {[1, 2, 3, 4, 5].map((n) => (
                <div key={n} className="h-24 bg-slate-50 border border-slate-200 rounded animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600">
                <strong className="text-slate-800">核算口径说明（模型估算基准）：</strong>
                下述周期压缩与成本节约基于行业参考假设（每轮 DMTA 基准提速与单分子合成前拦截成本）推算，供研发管理效能对比参考，不替代企业财务实账核算。
              </div>

              {/* 5 Calibrated Scientific KPI Cells */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="p-4 bg-slate-50/70 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">DMTA 迭代周期压缩</div>
                  <div className="mt-1.5 flex items-baseline">
                    <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      -{snapshot.kpis.cycleDaysCompressed}
                    </span>
                    <span className="text-xs font-mono text-slate-500 ml-1.5">天</span>
                  </div>
                  <div className="mt-1.5 text-xs font-mono tabular-nums text-emerald-700">
                    周期缩短约 {snapshot.kpis.cycleCompressionPct}%
                  </div>
                </div>

                <div className="p-4 bg-slate-50/70 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">提前淘汰节省合成/测定</div>
                  <div className="mt-1.5 flex items-baseline">
                    <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      ${snapshot.kpis.preSynthesisSavingsUsd.toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-600">
                    提前拦截 {snapshot.kpis.earlyRejectedCount} 个风险分子
                  </div>
                </div>

                <div className="p-4 bg-slate-50/70 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">AI 活性预测误差收敛</div>
                  <div className="mt-1.5 flex items-baseline">
                    <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      {snapshot.kpis.rmseConvergencePct}%
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-mono tabular-nums text-sky-700">
                    RMSE {snapshot.kpis.baselinePotencyRmse.toFixed(2)} →{' '}
                    {snapshot.kpis.latestPotencyRmse.toFixed(2)} log
                  </div>
                </div>

                <div className="p-4 bg-slate-50/70 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">数字人释放科学家工时</div>
                  <div className="mt-1.5 flex items-baseline">
                    <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      {snapshot.kpis.digitalWorkerHoursSaved}
                    </span>
                    <span className="text-xs font-mono text-slate-500 ml-1.5">h</span>
                  </div>
                  <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-600">
                    协同执行 {snapshot.kpis.automatedActionsCount} 项受控动作
                  </div>
                </div>

                <div className="p-4 bg-slate-50/70 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">申报与迎检核查提效</div>
                  <div className="mt-1.5 flex items-baseline">
                    <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      {snapshot.kpis.compliancePrepHoursSaved}
                    </span>
                    <span className="text-xs font-mono text-slate-500 ml-1.5">h</span>
                  </div>
                  <div className="mt-1.5 text-xs font-mono tabular-nums text-emerald-700">
                    已存证 {snapshot.kpis.auditVerifiedEvents} 条防篡改记录
                  </div>
                </div>
              </div>

              {/* Multi-Pipeline Portfolio Comparison Table */}
              {snapshot.pipelineBreakdown.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-4 font-medium">管线编号与名称</th>
                        <th className="py-2.5 px-3 font-medium">当前轮次 / 模型</th>
                        <th className="py-2.5 px-3 font-medium text-right">候选 / 实测</th>
                        <th className="py-2.5 px-3 font-medium text-right">误差降幅</th>
                        <th className="py-2.5 px-3 font-medium text-right">周期压缩</th>
                        <th className="py-2.5 px-3 font-medium text-right">节省外协预估</th>
                        <th className="py-2.5 px-4 font-medium text-right">待拍板提案</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {snapshot.pipelineBreakdown.map((item) => {
                        const isCurrent = item.projectId === activeProjectId;
                        return (
                          <tr
                            key={item.projectId}
                            className={`transition-colors ${
                              isCurrent ? 'bg-sky-50/50' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 px-4">
                              <div className="flex items-center gap-2">
                                {onSwitchProject && !isCurrent ? (
                                  <button
                                    type="button"
                                    onClick={() => onSwitchProject(item.projectId)}
                                    className="font-medium text-sky-700 hover:text-sky-900 hover:underline text-left"
                                  >
                                    {item.pipelineCode} · {item.projectName}
                                  </button>
                                ) : (
                                  <span className="font-medium text-slate-900">
                                    {item.pipelineCode} · {item.projectName}
                                  </span>
                                )}
                                {isCurrent && (
                                  <span className="text-[11px] text-sky-700 font-medium">
                                    当前查看
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                              R{item.currentRound} · {item.modelVersion}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-700">
                              {item.moleculeCount} / {item.wetAssayedCount}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-right text-emerald-700 font-medium">
                              -{item.rmseReductionPct}%
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-800">
                              -{item.cycleDaysSaved} 天
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900 font-medium">
                              ${item.estimatedSavingsUsd.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                              <span
                                className={
                                  item.pendingProposals > 0
                                    ? 'text-amber-700 font-semibold'
                                    : 'text-slate-500'
                                }
                              >
                                {item.pendingProposals} 项
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-xs text-slate-500 leading-relaxed">
                {snapshot.assumptionsNote}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
};
