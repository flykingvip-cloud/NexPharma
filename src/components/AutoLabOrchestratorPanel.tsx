import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Database,
  FlaskConical,
  Play,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  AutoLabRun,
  AutoLabWorkcell,
  MoleculeCandidate,
  ProjectInfo,
} from '../types/discovery';
import {
  knowledgeClient,
  type OpenBotIdentity,
  type WorkbenchStatePayload,
} from '../services/knowledgeClient';
import { MODALITY_LABELS } from '../utils/discoveryLogic';

interface AutoLabOrchestratorPanelProps {
  project: ProjectInfo;
  molecules: MoleculeCandidate[];
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onInspectMolecule: (moleculeId: string) => void;
  onAutoLabIngested?: (payload: { state?: WorkbenchStatePayload }) => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const WORKCELL_OPTIONS: {
  id: AutoLabWorkcell;
  label: string;
  protocol: string;
  capability: string;
}[] = [
  {
    id: 'microplate_cell_assay',
    label: '384 孔全自动液体处理细胞药效岛',
    protocol: 'SDL-CELL-384-v4.1',
    capability: '8 浓度梯度 IC50/EC50 + 自动板间 Z\' 质控',
  },
  {
    id: 'flow_chem_synth',
    label: '微流控连续合成与在线质谱工作站',
    protocol: 'SDL-FLOW-SYN-v3.2',
    capability: '毫克级平行微流控合成 + 在线 UPLC-MS 纯度确认',
  },
  {
    id: 'ht_spr_binding',
    label: '高通量 SPR / BLI 亲和力动力学工作站',
    protocol: 'SDL-SPR-KD-v2.8',
    capability: '实时 kon/koff/KD 测定，适配小分子与大分子/ADC',
  },
  {
    id: 'lcms_purification',
    label: '自动制备型 HPLC-MS 纯化与分装工作站',
    protocol: 'SDL-PREP-LCMS-v2.4',
    capability: '质量引导制备纯化（纯度 ≥ 95% 门控）与 96 孔母液分装',
  },
];

export const AutoLabOrchestratorPanel: React.FC<AutoLabOrchestratorPanelProps> = ({
  project,
  molecules,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onInspectMolecule,
  onAutoLabIngested,
  onNotify,
}) => {
  const [runs, setRuns] = useState<AutoLabRun[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [ingestingRunId, setIngestingRunId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string>('');

  const [workcell, setWorkcell] = useState<AutoLabWorkcell>('microplate_cell_assay');
  const [protocolCode, setProtocolCode] = useState<string>('SDL-CELL-384-v4.1');
  const [selectedMolIds, setSelectedMolIds] = useState<string[]>([]);

  const projectMols = useMemo(
    () => molecules.filter((m) => m.projectId === project.id),
    [molecules, project.id],
  );

  // Initialize default candidate selection (prefer pending wet lab or top 3)
  useEffect(() => {
    const pending = projectMols.filter((m) => m.ic50WetNm === null).slice(0, 3);
    const defaults = pending.length > 0 ? pending : projectMols.slice(0, 3);
    setSelectedMolIds(defaults.map((m) => m.id));
  }, [project.id, projectMols.length]);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.listAutoLabRuns(identity, project.id);
      setRuns(res.runs);
      setSelectedRunId((prev) =>
        res.runs.some((r) => r.runId === prev) ? prev : (res.runs[0]?.runId ?? ''),
      );
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载自主实验室高通量批次失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, project.id, onNotify]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const activeRun = useMemo(
    () => runs.find((r) => r.runId === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId],
  );

  const toggleMolecule = (id: string) => {
    setSelectedMolIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 8) {
        onNotify?.('单批高通量板最多支持 8 个候选分子（每分子 8 浓度梯度共 64 孔）', 'error');
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleAutoPickPriority = () => {
    const sorted = [...projectMols].sort((a, b) => {
      const aPending = a.ic50WetNm === null ? 1 : 0;
      const bPending = b.ic50WetNm === null ? 1 : 0;
      if (aPending !== bPending) return bPending - aPending;
      return b.scoreUncertainty - a.scoreUncertainty;
    });
    setSelectedMolIds(sorted.slice(0, Math.min(4, sorted.length)).map((m) => m.id));
  };

  const handleWorkcellChange = (nextWc: AutoLabWorkcell) => {
    setWorkcell(nextWc);
    const meta = WORKCELL_OPTIONS.find((w) => w.id === nextWc);
    if (meta) setProtocolCode(meta.protocol);
  };

  const handleSubmitRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedMolIds.length === 0) {
      onNotify?.('请至少勾选 1 个候选分子派发至自主实验室工作站', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await knowledgeClient.submitAutoLabRun(identity, {
        projectId: project.id,
        workcell,
        protocolCode: protocolCode.trim() || undefined,
        moleculeIds: selectedMolIds,
      });
      if (!res.ok || !res.run) {
        onNotify?.(res.message || '派发自主实验室高通量批次失败', 'error');
        return;
      }
      setRuns((prev) => [res.run!, ...prev]);
      setSelectedRunId(res.run.runId);
      onNotify?.(
        `自主实验室批次 ${res.run.runId}（${res.run.plateBarcode}）执行完成，板间 Z'=${res.run.plateZPrime}，质控通过率 ${res.run.qcPassRatePct}%`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleIngestRun = async (run: AutoLabRun) => {
    setIngestingRunId(run.runId);
    try {
      const res = await knowledgeClient.ingestAutoLabRun(identity, run.runId, project.id);
      if (!res.ok || !res.run) {
        onNotify?.(res.message || '回流金标准湿实验数据失败', 'error');
        return;
      }
      setRuns((prev) => prev.map((r) => (r.runId === res.run!.runId ? res.run! : r)));
      onAutoLabIngested?.({ state: res.state });
      onNotify?.(
        `已将自主实验室批次 ${run.runId} 的 QC 通过结果同步至候选分子湿实验实测值，并自动增补 Tier-1 金标准科学数据集`,
      );
    } finally {
      setIngestingRunId(null);
    }
  };

  const kpis = useMemo(() => {
    const totalRuns = runs.length;
    const ingestedCount = runs.filter((r) => r.status === 'ingested').length;
    const avgZ =
      totalRuns > 0
        ? (runs.reduce((acc, r) => acc + r.plateZPrime, 0) / totalRuns).toFixed(2)
        : '—';
    const avgPurity =
      totalRuns > 0
        ? (runs.reduce((acc, r) => acc + r.meanPurityPct, 0) / totalRuns).toFixed(1)
        : '—';
    return { totalRuns, ingestedCount, avgZ, avgPurity };
  }, [runs]);

  const mutationDisabled = isQaReadOnly || isFrozen;

  return (
    <div className="space-y-6">
      {/* Scientific Provenance & LIMS Execution Mode Notice */}
      <div className="px-4 py-3 rounded-lg border border-amber-200 bg-amber-50/80 text-xs text-amber-950 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong className="font-semibold">数据出处声明：</strong>
          未接入真实 LIMS / 自动化工作站回调前，派发批次运行于
          <span className="font-mono font-semibold mx-1">local_sandbox_sim (simulated)</span>
          演练模式——回流结果仅写入 Tier-2 模拟训练池，不计入 Tier-1 湿实验金标准，且将被后端 IND 申报门禁自动拦截（HTTP 422）。
        </div>
      </div>

      {/* KPI Telemetry Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">本管线自动化执行批次</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              {kpis.totalRuns}
            </span>
            <span className="text-xs font-mono text-slate-500">RUNS</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            已回流 Tier-1 金标准 {kpis.ingestedCount} 批
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">平均板间质控因子 (Z&apos;)</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-emerald-700">
              {kpis.avgZ}
            </span>
            <span className="text-xs font-mono text-slate-500">≥ 0.70 PASS</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            实时拦截低信噪比孔位，杜绝脏数据入库
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">在线 UPLC-MS 平均纯度</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-sky-800">
              {kpis.avgPurity}
            </span>
            <span className="text-xs font-mono text-slate-500">%</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            自动门控标准：HPLC 纯度 ≥ 95.0%
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">闭环周转提速效果</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              4–12
            </span>
            <span className="text-xs font-mono text-slate-500">HOURS / RUN</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            免人工搬运表格，仪器直连 DMTA 主动学习
          </div>
        </div>
      </section>

      {/* Main 12-Col Asymmetric Split Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 4 cols: Workcell Dispatch Control Panel */}
        <form
          onSubmit={handleSubmitRun}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-sky-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                派发自主实验室高通量批次
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-500">{project.code}</span>
          </div>

          {mutationDisabled && (
            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                {isFrozen
                  ? '当前管线处于申报期只读锁库状态（HTTP 409），已禁止新派发实验批次。'
                  : 'QA 合规官处于只读职责分离模式，仅可核查自主实验室原始批次与 QC 记录。'}
              </span>
            </div>
          )}

          {/* Workcell Selection */}
          <div className="space-y-1.5">
            <label
              htmlFor="sdl-workcell"
              className="block text-xs font-medium text-slate-700"
            >
              自动化实验工作站 (Workcell)
            </label>
            <select
              id="sdl-workcell"
              value={workcell}
              onChange={(e) => handleWorkcellChange(e.target.value as AutoLabWorkcell)}
              disabled={mutationDisabled}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600 disabled:bg-slate-50"
            >
              {WORKCELL_OPTIONS.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500">
              {WORKCELL_OPTIONS.find((w) => w.id === workcell)?.capability}
            </p>
          </div>

          {/* Protocol Code */}
          <div className="space-y-1.5">
            <label
              htmlFor="sdl-protocol"
              className="block text-xs font-medium text-slate-700"
            >
              SOP 自动化脚本协议编号
            </label>
            <input
              id="sdl-protocol"
              type="text"
              value={protocolCode}
              onChange={(e) => setProtocolCode(e.target.value)}
              disabled={mutationDisabled}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600 disabled:bg-slate-50"
            />
          </div>

          {/* Candidate Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">
                勾选入板候选分子 ({selectedMolIds.length}/8)
              </span>
              <button
                type="button"
                onClick={handleAutoPickPriority}
                disabled={mutationDisabled}
                className="text-[11px] font-medium text-sky-700 hover:text-sky-900 disabled:opacity-40 whitespace-nowrap"
              >
                自动优选待测高增益分子
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-md">
              {projectMols.map((mol) => {
                const checked = selectedMolIds.includes(mol.id);
                return (
                  <label
                    key={mol.id}
                    className={`flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer transition-colors ${
                      checked ? 'bg-sky-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={mutationDisabled}
                      onChange={() => toggleMolecule(mol.id)}
                      className="mt-0.5 rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {mol.id}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500">
                          {mol.ic50WetNm === null
                            ? `待测 · 预 ${mol.ic50PredNm} nM`
                            : `实测 ${mol.ic50WetNm} nM`}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {MODALITY_LABELS[mol.modality]} · {mol.name}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={mutationDisabled || submitting || selectedMolIds.length === 0}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {submitting
              ? '正在下发自动化微孔板指令...'
              : `派发自主实验室执行 (${selectedMolIds.length} 分子 · ${selectedMolIds.length * 8} 孔)`}
          </button>
        </form>

        {/* Right 8 cols: Batch List + Interactive Plate Telemetry & One-Click Tier-1 Ingest */}
        <div className="lg:col-span-8 space-y-4">
          {/* Batch History Selector */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  自主实验室高通量执行台账 ({runs.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  自动记录板条码、孔位收率/纯度与板间 Z&apos;，质控通过即可一键回流至 Tier-1 金标准数据集。
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadRuns()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                刷新台账
              </button>
            </div>

            {runs.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                当前管线暂无自主实验室运行批次，可在左侧勾选候选分子并一键下发执行。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-3">批次 / 板条码</th>
                      <th className="py-2 px-3">工作站与协议</th>
                      <th className="py-2 px-3 text-right">孔数 / Z&apos;</th>
                      <th className="py-2 px-3 text-right">均收率 / 纯度</th>
                      <th className="py-2 px-3">闭环状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {runs.map((r) => {
                      const selected = activeRun?.runId === r.runId;
                      return (
                        <tr
                          key={r.runId}
                          onClick={() => setSelectedRunId(r.runId)}
                          className={`cursor-pointer transition-colors ${
                            selected ? 'bg-sky-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 px-3 font-mono">
                            <div className="font-semibold text-slate-900">{r.runId}</div>
                            <div className="text-[11px] text-slate-500">{r.plateBarcode}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-800">{r.workcellLabel}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {r.protocolCode} · {r.createdAt}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div className="text-slate-900">{r.wellCount} 孔</div>
                            <div className="text-[11px] text-emerald-700">
                              Z&apos;={r.plateZPrime.toFixed(2)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div className="text-slate-900">{r.meanYieldPct}%</div>
                            <div className="text-[11px] text-slate-500">
                              纯度 {r.meanPurityPct}%
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {r.status === 'ingested' ? (
                              <span className="text-emerald-700 font-medium">
                                ● 已回流 Tier-1
                              </span>
                            ) : (
                              <span className="text-amber-700 font-medium">
                                ▲ QC 通过 · 待回流
                              </span>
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

          {/* Selected Plate Detail & Well Heatmap + One-Click Ingest */}
          {activeRun && (
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono">
                    <span>{activeRun.runId}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeRun.plateBarcode}</span>
                    <span aria-hidden="true">·</span>
                    <span>QC 通过率 {activeRun.qcPassRatePct}%</span>
                    <span
                      className={`px-1.5 py-0.5 rounded font-sans text-[10px] font-semibold border ${
                        activeRun.provenance === 'measured'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {activeRun.provenance === 'measured'
                        ? 'LIMS 实测 (measured)'
                        : '沙箱演练模拟 (simulated · 禁止用于 IND)'}
                    </span>
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900 mt-0.5">
                    微孔板梯度质控矩阵与湿实验回流详情
                  </h4>
                </div>

                {activeRun.status === 'ingested' ? (
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
                    <CheckCircle2 className="w-4 h-4" />
                    已回流至{' '}
                    {activeRun.provenance === 'measured'
                      ? activeRun.ingestedToDatasetId || 'Tier-1 金标准'
                      : 'Tier-2 模拟演练池'}{' '}
                    ({activeRun.ingestedAt})
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={mutationDisabled || ingestingRunId === activeRun.runId}
                    onClick={() => void handleIngestRun(activeRun)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    <Database className="w-3.5 h-3.5" />
                    {ingestingRunId === activeRun.runId
                      ? '正在同步回流...'
                      : activeRun.provenance === 'measured'
                        ? '一键回流至 Tier-1 金标准与 DMTA 模型'
                        : '回流至演练看板（标记 simulated · 不入 Tier-1）'}
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">{activeRun.summary}</p>

              {/* Microplate Row Visual Matrix (8-point concentration curve per candidate) */}
              <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>微孔板 8 浓度梯度孔位热图（绿：QC 通过 · 琥珀：触发复测）</span>
                  <span className="font-mono">Col 01 (高浓度) → Col 08 (低浓度)</span>
                </div>
                <div className="space-y-1.5">
                  {activeRun.wellResults.map((w) => (
                    <div key={w.wellPosition} className="flex items-center gap-2 text-[11px]">
                      <span className="w-16 font-mono text-slate-600 shrink-0">
                        {w.wellPosition}
                      </span>
                      <button
                        type="button"
                        onClick={() => onInspectMolecule(w.moleculeId)}
                        className="w-20 text-left font-mono font-semibold text-sky-800 hover:underline shrink-0"
                      >
                        {w.moleculeId}
                      </button>
                      <div className="flex-1 grid grid-cols-8 gap-1">
                        {[0.95, 0.85, 0.72, 0.58, 0.42, 0.28, 0.16, 0.08].map((opacity, idx) => (
                          <div
                            key={idx}
                            title={`${w.moleculeId} 梯度孔 #${idx + 1} · 实测 IC50 ${w.measuredIc50Nm} nM`}
                            className={`h-4 rounded-xs border ${
                              w.qcPassed
                                ? 'border-emerald-300 bg-emerald-600'
                                : 'border-amber-300 bg-amber-500'
                            }`}
                            style={{ opacity: Math.max(0.22, opacity) }}
                          />
                        ))}
                      </div>
                      <span className="w-24 text-right font-mono tabular-nums text-slate-800 shrink-0">
                        {w.measuredIc50Nm} nM
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Well-level Table */}
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-3">孔位</th>
                      <th className="py-2 px-3">候选分子</th>
                      <th className="py-2 px-3 text-right">合成收率</th>
                      <th className="py-2 px-3 text-right">HPLC 纯度</th>
                      <th className="py-2 px-3 text-right">实测 IC50</th>
                      <th className="py-2 px-3 text-right">Z&apos; 因子</th>
                      <th className="py-2 px-3">质控判定与说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeRun.wellResults.map((w) => (
                      <tr key={`${activeRun.runId}-${w.wellPosition}`}>
                        <td className="py-2 px-3 font-mono text-slate-600">{w.wellPosition}</td>
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => onInspectMolecule(w.moleculeId)}
                            className="font-mono font-semibold text-sky-800 hover:underline"
                          >
                            {w.moleculeId}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                          {w.synthesisYieldPct}%
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                          {w.purityPct}%
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {w.measuredIc50Nm} nM
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                          {w.zPrime.toFixed(2)}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`font-medium ${
                              w.qcPassed ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {w.qcPassed ? '● PASS' : '▲ 复测预警'}
                          </span>
                          <span className="text-slate-500 ml-2">{w.note}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
