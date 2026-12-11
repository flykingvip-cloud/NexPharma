import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Compass, Layers, Rocket, Sparkles } from 'lucide-react';
import type { Modality, ProjectInfo, TargetScoutCandidate } from '../types/discovery';
import { MODALITY_LABELS } from '../utils/discoveryLogic';
import {
  knowledgeClient,
  type OpenBotIdentity,
  type WorkbenchStatePayload,
} from '../services/knowledgeClient';

interface TargetScoutingPanelProps {
  identity: OpenBotIdentity;
  canInitiate: boolean;
  existingProjects: ProjectInfo[];
  onPipelineInitiated: (payload: {
    project: ProjectInfo;
    state?: WorkbenchStatePayload;
  }) => void;
  onSwitchProject: (projectId: string) => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const NOVELTY_STYLE: Record<TargetScoutCandidate['noveltyTier'], string> = {
  'First-in-Class': 'text-sky-800 font-semibold',
  'Best-in-Class': 'text-emerald-700 font-semibold',
  'Fast-Follow': 'text-slate-700 font-medium',
};

export const TargetScoutingPanel: React.FC<TargetScoutingPanelProps> = ({
  identity,
  canInitiate,
  existingProjects,
  onPipelineInitiated,
  onSwitchProject,
  onNotify,
}) => {
  const [targets, setTargets] = useState<TargetScoutCandidate[]>([]);
  const [modalityFilter, setModalityFilter] = useState<Modality | 'all'>('all');
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [initiatingId, setInitiatingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    knowledgeClient
      .listTargets(identity)
      .then((res) => {
        if (!active) return;
        setTargets(res.targets);
        if (res.targets.length > 0) {
          setSelectedTargetId((prev) =>
            res.targets.some((t) => t.targetId === prev) ? prev : res.targets[0].targetId,
          );
        }
      })
      .catch((err) => {
        if (active) {
          onNotify?.(err instanceof Error ? err.message : '加载 AI 靶点发现清单失败', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [identity.actor]);

  const filteredTargets = targets.filter(
    (t) => modalityFilter === 'all' || t.recommendedModality === modalityFilter,
  );
  const activeTarget =
    filteredTargets.find((t) => t.targetId === selectedTargetId) ?? filteredTargets[0] ?? null;

  const isTargetProjectLive = (t: TargetScoutCandidate): string | null => {
    if (t.initiatedProjectId && existingProjects.some((p) => p.id === t.initiatedProjectId)) {
      return t.initiatedProjectId;
    }
    const derivedId = `PRJ-${t.targetId.replace(/^TGT-/, '').toUpperCase()}`;
    return existingProjects.some((p) => p.id === derivedId) ? derivedId : null;
  };

  const handleInitiate = async (target: TargetScoutCandidate) => {
    setInitiatingId(target.targetId);
    try {
      const res = await knowledgeClient.initiatePipelineFromTarget(identity, target.targetId);
      if (!res.ok || !res.project) {
        onNotify?.(res.message || '发起新管线立项失败', 'error');
        return;
      }
      setTargets((prev) =>
        prev.map((item) =>
          item.targetId === target.targetId
            ? { ...item, initiatedProjectId: res.project!.id }
            : item,
        ),
      );
      onPipelineInitiated({ project: res.project, state: res.state });
      onNotify?.(
        `已从靶点 ${target.geneSymbol} 成功立项管线 ${res.project.code}（${MODALITY_LABELS[target.recommendedModality]}），自动生成 Round 1 候选序列/分子与受控知识空间`,
      );
    } finally {
      setInitiatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Modality Filter */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Compass className="w-3.5 h-3.5 text-sky-700" />
              <span>AI 靶点发现与适应症挖掘引擎</span>
              <span aria-hidden="true">·</span>
              <span>多组学遗传证据 × 成药性 × 临床竞争格局</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900">
              早期靶点优先级矩阵与一键立项发射台
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
              覆盖小分子、ADC 偶联药、全人源单抗/双抗与 mRNA / LNP 核酸递送多模态立项评估。选中高优先级靶点后可一键初始化管线、绑定专属受控知识空间并自动冷启动 Round 1 候选分子/序列设计。
            </p>
          </div>

          <div
            className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 rounded-md shrink-0"
            role="group"
            aria-label="按推荐药物模态筛选靶点"
          >
            {(
              [
                { id: 'all', label: '全部模态' },
                { id: 'adc', label: 'ADC 偶联药' },
                { id: 'antibody', label: '单抗/双抗' },
                { id: 'mrna_lnp', label: 'mRNA / LNP' },
                { id: 'small_molecule', label: '小分子' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setModalityFilter(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  modalityFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {loading && targets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-xs text-slate-500">
          正在加载多组学靶点评估矩阵...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 cols: Ranked Target Matrix */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                候选靶点多维度评分排行 ({filteredTargets.length})
              </h3>
              <span className="text-xs text-slate-500">点击条目查看详细立项可行性</span>
            </div>

            <div className="divide-y divide-slate-200">
              {filteredTargets.map((t) => {
                const isSelected = activeTarget?.targetId === t.targetId;
                const liveProjId = isTargetProjectLive(t);
                const composite = Math.round(
                  t.unmetNeedScore * 0.35 +
                    t.geneticEvidenceScore * 0.35 +
                    t.druggabilityScore * 0.3,
                );
                return (
                  <div
                    key={t.targetId}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedTargetId(t.targetId)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedTargetId(t.targetId);
                      }
                    }}
                    className={`p-4 cursor-pointer transition-colors ${
                      isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-sm font-semibold font-mono text-slate-900">
                            {t.geneSymbol}
                          </span>
                          <span className="text-slate-500">·</span>
                          <span className="text-slate-700 font-medium">
                            {MODALITY_LABELS[t.recommendedModality]}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className={NOVELTY_STYLE[t.noveltyTier]}>{t.noveltyTier}</span>
                          {liveProjId && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              已立项 ({liveProjId})
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600">
                          {t.proteinName} · 主适应症：{t.primaryIndication}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-[11px] text-slate-500">综合立项指数</div>
                        <div className="text-lg font-semibold font-mono tabular-nums text-slate-900">
                          {composite}
                          <span className="text-[11px] font-normal text-slate-400 ml-0.5">/100</span>
                        </div>
                      </div>
                    </div>

                    {/* 3-metric inline telemetry strip */}
                    <div className="grid grid-cols-3 gap-3 mt-3 pt-2.5 border-t border-slate-100 text-[11px]">
                      <div>
                        <span className="text-slate-500">未满足临床需求</span>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                          {t.unmetNeedScore}
                        </div>
                      </div>
                      <div>
                        <span className="text-slate-500">多组学遗传证据</span>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                          {t.geneticEvidenceScore}
                        </div>
                      </div>
                      <div>
                        <span className="text-slate-500">结构可成药性</span>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                          {t.druggabilityScore}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Right 5 cols: Target Dossier & One-Click Pipeline Launch */}
          {activeTarget && (
            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="space-y-1 pb-3 border-b border-slate-200">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-slate-500">{activeTarget.targetId}</span>
                  <span className="text-sky-800 font-semibold">
                    推荐模态：{MODALITY_LABELS[activeTarget.recommendedModality]}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-slate-900">
                  {activeTarget.geneSymbol} · {activeTarget.proteinName}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {activeTarget.mechanismSummary}
                </p>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-slate-500 font-medium">优先拓展适应症</div>
                  <div className="text-slate-900 mt-0.5 leading-relaxed">
                    {activeTarget.indications.join(' · ')}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 font-medium">靶点口袋 / 抗原表位与分子设计策略</div>
                  <div className="text-slate-800 mt-0.5 p-2.5 bg-slate-50 border border-slate-200 rounded leading-relaxed">
                    {activeTarget.pocketOrEpitopeNote}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 font-medium">临床竞争格局与差异化窗口</div>
                  <div className="text-slate-800 mt-0.5 leading-relaxed">
                    {activeTarget.clinicalLandscapeSummary}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 font-medium">伴随诊断与患者分层标志物</div>
                  <div className="text-slate-800 mt-0.5 leading-relaxed">
                    {activeTarget.biomarkerStrategy}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <div className="text-slate-500">建议立项活性门槛</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      IC50 / KD &lt; {activeTarget.recommendedMaxIc50Nm} nM
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">竞争定位</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {activeTarget.noveltyTier}
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Footer */}
              <div className="pt-3 border-t border-slate-200 flex flex-col gap-2">
                {(() => {
                  const liveProjId = isTargetProjectLive(activeTarget);
                  if (liveProjId) {
                    return (
                      <button
                        type="button"
                        onClick={() => onSwitchProject(liveProjId)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        进入已立项管线 ({liveProjId})
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    );
                  }
                  return (
                    <button
                      type="button"
                      disabled={!canInitiate || initiatingId === activeTarget.targetId}
                      onClick={() => void handleInitiate(activeTarget)}
                      title={
                        !canInitiate
                          ? 'QA 只读核查模式不可发起研发立项'
                          : '立即创建正式研发管线、受控知识空间与 Round 1 AI 候选分子/大分子'
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors"
                    >
                      <Rocket className="w-3.5 h-3.5" />
                      {initiatingId === activeTarget.targetId
                        ? '正在初始化管线与 Round 1 候选设计...'
                        : `一键立项发起 ${MODALITY_LABELS[activeTarget.recommendedModality]} 管线`}
                    </button>
                  );
                })()}
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Sparkles className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                  <span>
                    立项后自动创建管线 TPP 门槛、受控知识空间，并冷启动 3 个 Round 1 优选候选条目（含 ADC/抗体可开发性档案）
                  </span>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
