import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  Cpu,
  FlaskConical,
  GitCompareArrows,
  Play,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { MoleculeCandidate } from '../types/discovery';
import {
  knowledgeClient,
  type OpenBotIdentity,
  type PipelineSpaceState,
} from '../services/knowledgeClient';
import type { DispatchDraftPayload } from './DispatchDrawer';

interface ResearchCopilotDrawerProps {
  isOpen: boolean;
  activeMolecule: MoleculeCandidate | undefined;
  projectMolecules: MoleculeCandidate[];
  spaceState: PipelineSpaceState | null;
  identity: OpenBotIdentity;
  onClose: () => void;
  onInspectMolecule?: (moleculeId: string) => void;
  onApplyDispatchDraft: (draft: DispatchDraftPayload) => void;
  onAuditChanged: () => void;
}

interface VerifiedCitationItem {
  docId: string;
  title: string;
  category: string;
  uri: string;
  sha256Prefix: string;
  excerpt: string;
  verified: boolean;
}

interface CopilotRunRecord {
  id: string;
  spaceId: string;
  moleculeIds: string[];
  title: string;
  prompt: string;
  timestamp: string;
  toolTraces: { toolName: string; auditEventId: string }[];
  summaryLines: string[];
  citations: VerifiedCitationItem[];
  dispatchDraft?: DispatchDraftPayload;
}

export const ResearchCopilotDrawer: React.FC<ResearchCopilotDrawerProps> = ({
  isOpen,
  activeMolecule,
  projectMolecules,
  spaceState,
  identity,
  onClose,
  onInspectMolecule,
  onApplyDispatchDraft,
  onAuditChanged,
}) => {
  const defaultPeer = useMemo(() => {
    const anomalyPeer = projectMolecules.find(
      (m) => m.id !== activeMolecule?.id && (m.anomalyFlags.length > 0 || m.status === 'rejected'),
    );
    return anomalyPeer ?? projectMolecules.find((m) => m.id !== activeMolecule?.id) ?? activeMolecule;
  }, [projectMolecules, activeMolecule]);

  const [peerId, setPeerId] = useState<string>(defaultPeer?.id ?? '');
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const [running, setRunning] = useState<boolean>(false);
  const [runs, setRuns] = useState<CopilotRunRecord[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setPeerId((prev) => {
      if (prev && prev !== activeMolecule?.id && projectMolecules.some((m) => m.id === prev)) {
        return prev;
      }
      return defaultPeer?.id ?? '';
    });
  }, [activeMolecule?.id, projectMolecules, defaultPeer?.id]);

  if (!isOpen) return null;

  const focusMol = activeMolecule ?? projectMolecules[0];
  const compareMol =
    projectMolecules.find((m) => m.id === peerId) ??
    defaultPeer ??
    focusMol;
  const spaceId = spaceState?.spaceId ?? `SPC-${(focusMol?.projectId || 'PRJ-KRAS-G12D').replace(/^PRJ-/, '')}`;

  const nowTime = () => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  const runDualBrainWorkflow = async (
    workflow: 'full_cro_plan' | 'dmta_deviation' | 'fto_sop_verify' | 'custom',
    promptOverride?: string,
  ) => {
    if (!focusMol) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const traces: { toolName: string; auditEventId: string }[] = [];
      const summaryLines: string[] = [];
      let citations: VerifiedCitationItem[] = [];
      let dispatchDraft: DispatchDraftPayload | undefined;
      let title = '';
      let promptText = promptOverride || '';

      if (workflow === 'full_cro_plan' || workflow === 'custom') {
        title =
          workflow === 'custom'
            ? '双脑联合研判与行动建议'
            : `端到端闭环：对比 ${focusMol.id} / ${compareMol.id} + FTO/SOP 核验 + CRO 方案起草`;
        promptText =
          promptOverride ||
          `对比 ${focusMol.id} 与 ${compareMol.id}，结合 KnowledgeOS 专利 FTO 与内部毒理 SOP，生成下一轮 CRO 湿实验验证方案并预填派发单。`;

        const [cmpRes, ftoRes, draftRes] = await Promise.all([
          knowledgeClient.invokeMcpTool(identity, 'compare_candidates', {
            moleculeIds: focusMol.id === compareMol.id ? [focusMol.id] : [focusMol.id, compareMol.id],
            spaceId,
          }),
          knowledgeClient.invokeMcpTool(identity, 'verify_fto_and_sop', {
            moleculeId: focusMol.id,
            spaceId,
            query: workflow === 'custom' && customPrompt.trim() ? customPrompt.trim() : `${focusMol.id} hERG FTO`,
          }),
          knowledgeClient.invokeMcpTool(identity, 'draft_cro_dispatch', {
            moleculeId: focusMol.id,
            spaceId,
          }),
        ]);

        traces.push(
          { toolName: 'compare_candidates', auditEventId: cmpRes.auditEventId },
          { toolName: 'verify_fto_and_sop', auditEventId: ftoRes.auditEventId },
          { toolName: 'draft_cro_dispatch', auditEventId: draftRes.auditEventId },
        );

        const compared = (cmpRes.result.compared as Array<{
          id: string;
          compositeScore: number;
          ic50: number;
          saScore: number;
          anomalies: string[];
        }>) || [];
        compared.forEach((item) => {
          summaryLines.push(
            `${item.id}：综合分 ${item.compositeScore.toFixed(1)}，IC50 ${item.ic50} nM，SA ${item.saScore}${
              item.anomalies.length > 0 ? `（预警：${item.anomalies[0]}）` : '（指标达标）'
            }`,
          );
        });

        citations = (ftoRes.result.verifiedCitations as VerifiedCitationItem[]) || [];

        const d = draftRes.result as unknown as DispatchDraftPayload;
        if (d && d.taskType) {
          dispatchDraft = d;
          summaryLines.push(
            `建议派发：${d.taskType} → ${d.croPartner}（${d.sampleAmountMg} mg，优先级：${d.priority}）。${d.rationale || ''}`,
          );
        }
      } else if (workflow === 'dmta_deviation') {
        title = `干湿实验偏差与主动学习重训诊断 · ${focusMol.id}`;
        promptText = `核查 ${focusMol.id} 全部指标的干湿实验偏差倍数，识别待补测与需回流重训项。`;

        const devRes = await knowledgeClient.invokeMcpTool(identity, 'query_dmta_deviation', {
          moleculeId: focusMol.id,
          spaceId,
        });
        traces.push({ toolName: 'query_dmta_deviation', auditEventId: devRes.auditEventId });

        const highCnt = Number(devRes.result.highDeviationCount || 0);
        const pendingCnt = Number(devRes.result.pendingWetCount || 0);
        summaryLines.push(
          `${focusMol.id} 共检出 ${highCnt} 项高偏差预警指标、${pendingCnt} 项待湿实验回流指标。`,
        );
        const list = (devRes.result.deviations as Array<{
          metric: string;
          predicted: string;
          wetMeasured: string;
          summaryLabel: string;
        }>) || [];
        list.forEach((row) => {
          summaryLines.push(
            `${row.metric}：预测 ${row.predicted} vs 实测 ${row.wetMeasured}（${row.summaryLabel}）`,
          );
        });
      } else if (workflow === 'fto_sop_verify') {
        title = `专利 FTO 与内部 SOP 句级引用核验 · ${spaceId}`;
        promptText = `在隔离空间 ${spaceId} 中检索与 ${focusMol.id} 相关的专利权利要求与门控 SOP 并执行哈希校验。`;

        const ftoRes = await knowledgeClient.invokeMcpTool(identity, 'verify_fto_and_sop', {
          moleculeId: focusMol.id,
          spaceId,
          query: focusMol.id,
        });
        traces.push({ toolName: 'verify_fto_and_sop', auditEventId: ftoRes.auditEventId });
        citations = (ftoRes.result.verifiedCitations as VerifiedCitationItem[]) || [];
        summaryLines.push(
          citations.length > 0
            ? `已完成 ${citations.length} 份受控知识资产的句级哈希核验（均属于 ${spaceId} 权限边界内）。`
            : `当前隔离空间 ${spaceId} 内暂无直接命中条目。`,
        );
      }

      const involvedIds = Array.from(
        new Set(
          workflow === 'full_cro_plan' || workflow === 'custom'
            ? [focusMol.id, compareMol.id]
            : [focusMol.id],
        ),
      );

      const record: CopilotRunRecord = {
        id: `RUN-${Date.now()}`,
        spaceId,
        moleculeIds: involvedIds,
        title,
        prompt: promptText,
        timestamp: nowTime(),
        toolTraces: traces,
        summaryLines,
        citations,
        dispatchDraft,
      };
      setRuns((prev) => [record, ...prev]);
      if (workflow === 'custom') setCustomPrompt('');
      onAuditChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '双脑工具编排执行失败');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35"
      role="dialog"
      aria-modal="true"
      aria-label="OpenBot 双脑科研副驾"
    >
      <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-sky-700" />
              <h2 className="text-base font-semibold text-slate-900">OpenBot 双脑科研副驾</h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 font-mono">
              {identity.actor} ({identity.role}) · 分子 {focusMol?.id ?? '—'} · 空间 {spaceId}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭双脑科研副驾"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preset Dual-Brain Orchestration Bar */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              跨系统 MCP 协同编排（KnowledgeOS 知识工具 + NexPharma 科学工具）
            </span>
            <div className="flex items-center gap-1.5">
              <label htmlFor="copilot-peer-select" className="text-slate-500">
                对比参照
              </label>
              <select
                id="copilot-peer-select"
                value={compareMol?.id ?? ''}
                onChange={(e) => setPeerId(e.target.value)}
                className="font-mono text-xs bg-white border border-slate-200 rounded px-2 py-1"
              >
                {projectMolecules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={running}
              onClick={() => runDualBrainWorkflow('full_cro_plan')}
              className="p-2.5 text-left rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs space-y-1 transition-colors"
            >
              <div className="font-semibold flex items-center gap-1.5">
                <FlaskConical className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span>对比 + FTO + 预填单</span>
              </div>
              <div className="text-[11px] text-slate-300">
                闭环五：三工具联动起草 CRO 方案
              </div>
            </button>

            <button
              type="button"
              disabled={running}
              onClick={() => runDualBrainWorkflow('dmta_deviation')}
              className="p-2.5 text-left rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-900 text-xs space-y-1 transition-colors"
            >
              <div className="font-semibold flex items-center gap-1.5">
                <GitCompareArrows className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                <span>干湿偏差诊断</span>
              </div>
              <div className="text-[11px] text-slate-500">
                定位高偏差指标与待回流项
              </div>
            </button>

            <button
              type="button"
              disabled={running}
              onClick={() => runDualBrainWorkflow('fto_sop_verify')}
              className="p-2.5 text-left rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-900 text-xs space-y-1 transition-colors"
            >
              <div className="font-semibold flex items-center gap-1.5">
                <BookOpenCheck className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                <span>专利/SOP 句级核验</span>
              </div>
              <div className="text-[11px] text-slate-500">
                返回 kb:// 锚点与哈希校验
              </div>
            </button>
          </div>

          {/* Custom prompt input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customPrompt.trim() || running) return;
              runDualBrainWorkflow('custom', customPrompt.trim());
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder={`向双脑副驾提问，例如：核查 ${focusMol?.id ?? 'MF-108'} 的 hERG 风险并生成验证方案...`}
              className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
            />
            <button
              type="submit"
              disabled={running || !customPrompt.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              执行
            </button>
          </form>

          {errorMsg && <p className="text-xs text-rose-700">{errorMsg}</p>}
        </div>

        {/* Execution Output Stream */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {runs.length > 0 && (
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>已执行 {runs.length} 次双脑工具编排（全量写入审计链）</span>
              <button
                type="button"
                onClick={() => setRuns([])}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-700"
              >
                <Trash2 className="w-3 h-3" />
                清空界面记录
              </button>
            </div>
          )}
          {runs.length === 0 ? (
            <div className="p-6 rounded-lg border border-slate-200 bg-slate-50/50 text-xs text-slate-600 space-y-2">
              <div className="font-semibold text-slate-900">
                双脑科研副驾已就绪（权限边界：{identity.actor} / {spaceId}）
              </div>
              <p className="leading-relaxed">
                点击上方「对比 + FTO + 预填单」，副驾将在同一套 OpenBot 身份上下文下依次调用 NexPharma 候选对比工具、KnowledgeOS 句级引用核验工具与 CRO 工单起草工具，所有调用均实时写入 SHA-256 哈希审计链。
              </p>
            </div>
          ) : (
            runs.map((run) => (
              <article
                key={run.id}
                className="border border-slate-200 rounded-lg bg-white overflow-hidden"
              >
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900">{run.title}</div>
                  <div className="flex items-center gap-2 shrink-0">
                    {onInspectMolecule &&
                      run.moleculeIds.map((molId) => (
                        <button
                          key={molId}
                          type="button"
                          onClick={() => {
                            onInspectMolecule(molId);
                            onClose();
                          }}
                          className="font-mono text-[11px] text-sky-700 hover:text-sky-900 hover:underline underline-offset-2"
                        >
                          {molId}
                        </button>
                      ))}
                    <span className="font-mono text-[11px] text-slate-500">{run.timestamp}</span>
                  </div>
                </div>

                <div className="p-4 space-y-3.5 text-xs">
                  <div className="text-slate-600">{run.prompt}</div>

                  {/* Tool Audit Traces */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>已审计 MCP 调用：</span>
                    {run.toolTraces.map((tr) => (
                      <span key={tr.auditEventId} className="text-sky-800">
                        {tr.toolName} ({tr.auditEventId})
                      </span>
                    ))}
                  </div>

                  {/* Key Findings */}
                  <div className="space-y-1.5 border-t border-slate-100 pt-3">
                    <div className="font-semibold text-slate-900">科学研判结论</div>
                    <ul className="space-y-1 text-slate-700 leading-relaxed">
                      {run.summaryLines.map((line, i) => (
                        <li key={i}>· {line}</li>
                      ))}
                    </ul>
                  </div>

                  {/* Verified KnowledgeOS Citations */}
                  {run.citations.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-3">
                      <div className="font-semibold text-slate-900">
                        KnowledgeOS 句级核验证据 ({run.citations.length})
                      </div>
                      <div className="space-y-2">
                        {run.citations.map((cit) => (
                          <div
                            key={cit.docId}
                            className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">{cit.title}</span>
                              <span className="text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                                ● 哈希校验通过
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 leading-relaxed">
                              {cit.excerpt}
                            </p>
                            <div className="font-mono text-[10px] text-slate-500 break-all">
                              {cit.uri} · sha256:{cit.sha256Prefix}…
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* One-click Prefill CRO Dispatch CTA */}
                  {run.dispatchDraft && (
                    <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
                      <div className="text-[11px] text-slate-600">
                        工单参数已生成（{run.dispatchDraft.taskType} · {run.dispatchDraft.sampleAmountMg} mg），待人工确认后正式派发。
                      </div>
                      <button
                        type="button"
                        onClick={() => onApplyDispatchDraft(run.dispatchDraft!)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0"
                      >
                        一键回填派发单
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
