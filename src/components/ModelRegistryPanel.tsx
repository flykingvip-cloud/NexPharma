import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  ModelRegistryRecord,
  ModelTaskDomain,
  ProjectInfo,
} from '../types/discovery';
import {
  knowledgeClient,
  type OpenBotIdentity,
} from '../services/knowledgeClient';
import { ByomRegistryTab } from './ByomRegistryTab';

interface ModelRegistryPanelProps {
  project: ProjectInfo;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onModelPromoted?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const TASK_DOMAINS: { id: ModelTaskDomain; label: string; desc: string }[] = [
  {
    id: 'potency_selectivity',
    label: '活性与靶点选择性预测 (IC50 / pIC50)',
    desc: '基于 Scaffold-Split 与时间切片评估模型泛化力，避免结构泄露高估。',
  },
  {
    id: 'admet_uq_calibration',
    label: 'ADMET 全谱与不确定度校准 (UQ / hERG)',
    desc: '重点校准置信区间覆盖率（ECE ≤ 0.08），确保主动学习探索排序可信。',
  },
  {
    id: 'biologics_developability',
    label: '大分子 / ADC 可开发性与偶联均一性评估',
    desc: '针对单抗/双抗与 ADC 预测聚体趋势、血浆稳定及表位内化效率。',
  },
  {
    id: 'mrna_lnp_expression',
    label: 'mRNA 翻译表达量与 LNP 器官靶向递送预测',
    desc: '联合 UTR/MFE 序列折叠与可电离脂质理化参数预测脾脏/组织富集比。',
  },
];

const STAGE_LABEL: Record<ModelRegistryRecord['stage'], { text: string; cls: string }> = {
  champion_prod: { text: '● 生产 Champion', cls: 'text-emerald-700 font-semibold' },
  challenger_shadow: { text: '▲ 影子 Challenger', cls: 'text-sky-800 font-semibold' },
  archived: { text: '○ 已归档版本', cls: 'text-slate-500 font-medium' },
};

const DRIFT_LABEL: Record<ModelRegistryRecord['driftStatus'], { text: string; cls: string }> = {
  nominal: { text: '分布稳定', cls: 'text-emerald-700' },
  drifting: { text: '▲ 轻度骨架漂移', cls: 'text-amber-700 font-medium' },
  retrain_required: { text: '× 需立即重训', cls: 'text-rose-700 font-semibold' },
};

export const ModelRegistryPanel: React.FC<ModelRegistryPanelProps> = ({
  project,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onModelPromoted,
  onNotify,
}) => {
  const [registryTab, setRegistryTab] = useState<'registry' | 'byom'>('registry');
  const [models, setModels] = useState<ModelRegistryRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [evaluating, setEvaluating] = useState<boolean>(false);
  const [promotingId, setPromotingId] = useState<string | null>(null);

  const defaultTask: ModelTaskDomain =
    project.modalities[0] === 'mrna_lnp'
      ? 'mrna_lnp_expression'
      : project.modalities[0] === 'adc' || project.modalities[0] === 'antibody'
        ? 'biologics_developability'
        : 'potency_selectivity';

  const [taskDomain, setTaskDomain] = useState<ModelTaskDomain>(defaultTask);
  const [modelName, setModelName] = useState<string>('');

  useEffect(() => {
    setTaskDomain(defaultTask);
  }, [project.id, defaultTask]);

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.listModels(identity, project.id);
      setModels(res.models);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载 AI4S 模型注册台账失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, project.id, onNotify]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const activeChampion = useMemo(
    () =>
      models.find((m) => m.stage === 'champion_prod' && m.taskDomain === taskDomain) ??
      models.find((m) => m.stage === 'champion_prod') ??
      null,
    [models, taskDomain],
  );

  const latestChallenger = useMemo(
    () =>
      models.find((m) => m.stage === 'challenger_shadow' && m.taskDomain === taskDomain) ??
      models.find((m) => m.stage === 'challenger_shadow') ??
      null,
    [models, taskDomain],
  );

  const handleEvaluate = async (e: React.FormEvent) => {
    e.preventDefault();
    setEvaluating(true);
    try {
      const res = await knowledgeClient.evaluateModel(identity, {
        projectId: project.id,
        taskDomain,
        name: modelName.trim() || undefined,
      });
      if (!res.ok || !res.model) {
        onNotify?.(res.message || '触发候选模型离线盲测失败', 'error');
        return;
      }
      setModels((prev) => [res.model!, ...prev]);
      setModelName('');
      onModelPromoted?.();
      onNotify?.(
        `已完成 Challenger 模型 ${res.model.modelId} (${res.model.version}) 盲测评测：Scaffold R²=${res.model.evalMetrics.scaffoldSplitR2}，Temporal RMSE=${res.model.evalMetrics.temporalSplitRmse}`,
      );
    } finally {
      setEvaluating(false);
    }
  };

  const handlePromote = async (model: ModelRegistryRecord) => {
    setPromotingId(model.modelId);
    try {
      const res = await knowledgeClient.promoteModel(identity, model.modelId, project.id);
      if (!res.ok || !res.model) {
        onNotify?.(res.message || '模型晋升被准入门控拦截', 'error');
        return;
      }
      if (res.models) {
        setModels(res.models);
      } else {
        await loadModels();
      }
      onModelPromoted?.();
      onNotify?.(
        `已将 ${res.model.modelId} (${res.model.version}) 正式晋升为生产 Champion，原生产模型已归档并写入 KnowledgeOS 审计链`,
      );
    } finally {
      setPromotingId(null);
    }
  };

  const mutationDisabled = isQaReadOnly || isFrozen;

  return (
    <div className="space-y-6">
      {/* Model Registry vs Phase 2 BYOM Private Model Onboarding Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg"
          role="tablist"
          aria-label="AI4S 模型治理视图"
        >
          <button
            type="button"
            role="tab"
            aria-selected={registryTab === 'registry'}
            onClick={() => setRegistryTab('registry')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              registryTab === 'registry'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            模型盲测与灰度晋升 (Champion / Challenger)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={registryTab === 'byom'}
            onClick={() => setRegistryTab('byom')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              registryTab === 'byom'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            BYOM 私有模型纳管
          </button>
        </div>
        <span className="text-xs text-slate-500">
          支持自研私有推理端点安全接入、契约探测与统一盲测准入
        </span>
      </div>

      {registryTab === 'byom' ? (
        <ByomRegistryTab
          project={project}
          identity={identity}
          isQaReadOnly={isQaReadOnly}
          isFrozen={isFrozen}
          onUpdated={() => {
            void loadModels();
            onModelPromoted?.();
          }}
          onNotify={onNotify}
        />
      ) : (
        <>
      {/* Champion vs Challenger Clinical Comparison Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
            <div>
              <div className="text-[11px] font-mono text-emerald-700 font-semibold">
                ● PRODUCTION CHAMPION · 现网服务版本
              </div>
              <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                {activeChampion ? `${activeChampion.modelId} · ${activeChampion.name}` : '暂无生产 Champion'}
              </h3>
            </div>
            {activeChampion && (
              <span className="font-mono text-xs text-slate-600">{activeChampion.version}</span>
            )}
          </div>
          {activeChampion ? (
            <>
              <div className="grid grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Scaffold R²</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {activeChampion.evalMetrics.scaffoldSplitR2.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Temporal RMSE</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {activeChampion.evalMetrics.temporalSplitRmse.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">ECE 校准误差</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {activeChampion.evalMetrics.eceCalibrationError.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Top10% 富集</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-sky-800 mt-0.5">
                    {activeChampion.evalMetrics.top10EnrichmentFold.toFixed(1)}x
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 font-mono flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <span>
                  数据集 {activeChampion.trainingDatasetId} ({activeChampion.sampleCount} 样本)
                </span>
                <span className={DRIFT_LABEL[activeChampion.driftStatus].cls}>
                  {DRIFT_LABEL[activeChampion.driftStatus].text}
                </span>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              当前管线尚未上线生产 Champion，请在下方绑定最新三源数据集注册并评测首个模型版本。
            </p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
            <div>
              <div className="text-[11px] font-mono text-sky-800 font-semibold">
                ▲ SHADOW CHALLENGER · 影子盲测对比版
              </div>
              <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                {latestChallenger
                  ? `${latestChallenger.modelId} · ${latestChallenger.name}`
                  : '暂无待晋升 Challenger'}
              </h3>
            </div>
            {latestChallenger && (
              <span className="font-mono text-xs text-slate-600">{latestChallenger.version}</span>
            )}
          </div>
          {latestChallenger ? (
            <>
              <div className="grid grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Scaffold R²</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-emerald-700 mt-0.5">
                    {latestChallenger.evalMetrics.scaffoldSplitR2.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Temporal RMSE</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-emerald-700 mt-0.5">
                    {latestChallenger.evalMetrics.temporalSplitRmse.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">ECE 校准误差</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {latestChallenger.evalMetrics.eceCalibrationError.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Top10% 富集</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-sky-800 mt-0.5">
                    {latestChallenger.evalMetrics.top10EnrichmentFold.toFixed(1)}x
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
                <span
                  className={
                    latestChallenger.gatePassed
                      ? 'text-emerald-700 font-medium'
                      : 'text-rose-700 font-medium'
                  }
                >
                  {latestChallenger.gatePassed ? '● 准入门控通过' : '× 门控拦截'} ·{' '}
                  {latestChallenger.gateSummary}
                </span>
                <button
                  type="button"
                  disabled={
                    mutationDisabled ||
                    !latestChallenger.gatePassed ||
                    promotingId === latestChallenger.modelId
                  }
                  onClick={() => void handlePromote(latestChallenger)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40 whitespace-nowrap"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  {promotingId === latestChallenger.modelId
                    ? '晋升切换中...'
                    : '晋升为生产 Champion'}
                </button>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              可在左侧基于最新 Tier-1/2/3 三源数据集发起一轮离线盲测，自动与现网 Champion 进行对比门控。
            </p>
          )}
        </div>
      </section>

      {/* Main 12-Col Split: Left Trigger New Eval / Right Registry Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleEvaluate}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-sky-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                绑定最新数据集发起模型盲测
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-500">{project.code}</span>
          </div>

          {mutationDisabled && (
            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                {isFrozen
                  ? '管线空间处于申报期只读锁库状态（HTTP 409），已禁止注册或切换生产模型。'
                  : 'QA 合规官处于只读职责分离模式，仅可查阅模型血缘指纹与盲测门控记录。'}
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="model-task-domain"
              className="block text-xs font-medium text-slate-700"
            >
              AI4S 模型任务域
            </label>
            <select
              id="model-task-domain"
              value={taskDomain}
              onChange={(e) => setTaskDomain(e.target.value as ModelTaskDomain)}
              disabled={mutationDisabled}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600 disabled:bg-slate-50"
            >
              {TASK_DOMAINS.map((td) => (
                <option key={td.id} value={td.id}>
                  {td.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              {TASK_DOMAINS.find((td) => td.id === taskDomain)?.desc}
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="model-name" className="block text-xs font-medium text-slate-700">
              候选模型版本备注名称（可选）
            </label>
            <input
              id="model-name"
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              disabled={mutationDisabled}
              placeholder="如：融合自主实验室 Tier-1 + FEP+ 补盲版"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600 disabled:bg-slate-50"
            />
          </div>

          <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
            <div className="font-semibold text-slate-800">生产准入硬门槛（自动校验）：</div>
            <div>1. Scaffold-Split R² ≥ 0.72（防母核泄露过拟合）</div>
            <div>2. UQ 置信度校准误差 ECE ≤ 0.08</div>
            <div>3. 时间切片 Temporal RMSE 不劣于现网 Champion</div>
          </div>

          <button
            type="submit"
            disabled={mutationDisabled || evaluating}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            {evaluating ? '正在执行 Scaffold / Temporal 离线盲测...' : '注册 Challenger 并执行盲测'}
          </button>
        </form>

        {/* Right 8 cols: Full Model Registry Table */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                AI4S 模型版本注册表与数据集血缘 ({models.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                每个模型版本均强绑定训练数据集 SHA-256 指纹与盲测门控结果，确保 GxP 监管可回溯。
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadModels()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新台账
            </button>
          </div>

          {models.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              当前管线暂无已注册模型，请在左侧绑定当前科学数据集触发首轮离线盲测。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-3">模型编号与名称</th>
                    <th className="py-2 px-3">状态</th>
                    <th className="py-2 px-3 text-right">R² / RMSE / ECE</th>
                    <th className="py-2 px-3">训练数据集血缘</th>
                    <th className="py-2 px-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {models.map((m) => {
                    const st = STAGE_LABEL[m.stage];
                    return (
                      <tr key={m.modelId} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-slate-900">
                            {m.modelId} · {m.version}
                          </div>
                          <div className="text-slate-700 mt-0.5">{m.name}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {m.taskDomainLabel}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className={st.cls}>{st.text}</div>
                          <div className={`text-[11px] mt-0.5 ${DRIFT_LABEL[m.driftStatus].cls}`}>
                            {DRIFT_LABEL[m.driftStatus].text}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-900 font-semibold">
                            R² {m.evalMetrics.scaffoldSplitR2.toFixed(2)} · RMSE{' '}
                            {m.evalMetrics.temporalSplitRmse.toFixed(2)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            ECE {m.evalMetrics.eceCalibrationError.toFixed(3)} · Top10%{' '}
                            {m.evalMetrics.top10EnrichmentFold.toFixed(1)}x
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          <div className="text-slate-800">
                            {m.trainingDatasetId} ({m.sampleCount})
                          </div>
                          <div className="text-slate-500">
                            DS SHA {m.trainingDatasetSha256.slice(0, 10)}…
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {m.stage === 'champion_prod' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              现网运行中
                            </span>
                          ) : m.stage === 'challenger_shadow' ? (
                            <button
                              type="button"
                              disabled={
                                mutationDisabled || !m.gatePassed || promotingId === m.modelId
                              }
                              onClick={() => void handlePromote(m)}
                              className="px-2.5 py-1 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded disabled:opacity-40 whitespace-nowrap"
                            >
                              {promotingId === m.modelId ? '切换中...' : '晋升生产'}
                            </button>
                          ) : (
                            <span className="text-slate-400">已归档</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
        </>
      )}
    </div>
  );
};
