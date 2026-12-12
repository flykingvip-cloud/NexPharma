import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, CheckCircle2, ClipboardList, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import type {
  CmcCogsModelSnapshot,
  DmfFilingRecord,
  InProcessQcCheck,
  ProjectInfo,
  RegulatoryChecklistItem,
  RegulatoryTrackBoard,
} from '../types/discovery';
import { knowledgeClient, type OpenBotIdentity } from '../services/knowledgeClient';

interface CmcCogsRegulatoryPanelProps {
  project: ProjectInfo;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onUpdated?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const DMF_STATUS_LABEL: Record<DmfFilingRecord['status'], { text: string; cls: string }> = {
  active_A: { text: '已激活 “A” 状态', cls: 'text-emerald-700 font-semibold' },
  under_review: { text: '审评核查中', cls: 'text-sky-800 font-medium' },
  submitted: { text: '已递交登记', cls: 'text-amber-700 font-medium' },
  drafting: { text: '资料编撰中', cls: 'text-slate-500' },
};

const QC_STATUS_LABEL: Record<InProcessQcCheck['status'], { text: string; cls: string }> = {
  pass: { text: '符合放行标准', cls: 'text-emerald-700 font-semibold' },
  deviation: { text: '偏差预警 (OOS/OOT)', cls: 'text-rose-700 font-semibold' },
  pending: { text: '待测定', cls: 'text-slate-500' },
};

export const CmcCogsRegulatoryPanel: React.FC<CmcCogsRegulatoryPanelProps> = ({
  project,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onUpdated,
  onNotify,
}) => {
  const [innerTab, setInnerTab] = useState<'cogs' | 'dmf_qc' | 'multitrack'>('cogs');
  const [loading, setLoading] = useState(false);

  const [cogs, setCogs] = useState<CmcCogsModelSnapshot | null>(null);
  const [dmfList, setDmfList] = useState<DmfFilingRecord[]>([]);
  const [qcList, setQcList] = useState<InProcessQcCheck[]>([]);
  const [tracks, setTracks] = useState<RegulatoryTrackBoard[]>([]);

  // COGS editable inputs
  const [commDoses, setCommDoses] = useState<number>(200000);
  const [commYield, setCommYield] = useState<number>(78);
  const [targetPrice, setTargetPrice] = useState<number>(120);
  const [savingCogs, setSavingCogs] = useState(false);

  // DMF form state
  const [dmfName, setDmfName] = useState('');
  const [dmfNumber, setDmfNumber] = useState('');
  const [dmfSupplier, setDmfSupplier] = useState('');
  const [dmfAuthority, setDmfAuthority] = useState<DmfFilingRecord['authority']>('NMPA_CDE');
  const [dmfRole, setDmfRole] = useState<DmfFilingRecord['materialRole']>('api');

  // IPC QC form state
  const [qcBatch, setQcBatch] = useState('');
  const [qcStep, setQcStep] = useState('');
  const [qcParam, setQcParam] = useState('');
  const [qcLimit, setQcLimit] = useState('');
  const [qcValue, setQcValue] = useState('');
  const [qcMode, setQcMode] = useState<InProcessQcCheck['patSensorMode']>('inline_pat');

  const [updatingKey, setUpdatingKey] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.getPhase4CmcRegOverview(identity, project.id);
      setCogs(res.cogs);
      setDmfList(res.dmfRecords);
      setQcList(res.ipcQcChecks);
      setTracks(res.regulatoryTracks);
      const commTier = res.cogs.tiers.find((t) => t.scale === 'commercial_scale');
      if (commTier) {
        setCommDoses(commTier.batchDoses);
        setCommYield(commTier.overallYieldPct);
      }
      setTargetPrice(res.cogs.targetCommercialPriceUsd);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载 CMC 成本与多轨注册看板失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, project.id, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRecalculateCogs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCogs(true);
    try {
      const res = await knowledgeClient.recalculateCmcCogs(identity, {
        projectId: project.id,
        commercialBatchDoses: commDoses,
        commercialYieldPct: commYield,
        targetCommercialPriceUsd: targetPrice,
      });
      if (!res.ok || !res.cogs) {
        onNotify?.(res.message || '更新 CMC COGS 成本基线失败', 'error');
        return;
      }
      setCogs(res.cogs);
      onUpdated?.();
      onNotify?.(`已保存 ${project.code} 商业化放大 COGS 工程成本基线（SHA-256 已存证）`);
    } finally {
      setSavingCogs(false);
    }
  };

  const handleAddDmf = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await knowledgeClient.addDmfFiling(identity, {
      projectId: project.id,
      materialName: dmfName,
      materialRole: dmfRole,
      authority: dmfAuthority,
      filingNumber: dmfNumber,
      supplier: dmfSupplier,
      status: 'submitted',
      loaReady: true,
    });
    if (!res.ok || !res.record) {
      onNotify?.(res.message || '登记 DMF 备案记录失败', 'error');
      return;
    }
    setDmfList((prev) => [res.record!, ...prev]);
    setDmfName('');
    setDmfNumber('');
    setDmfSupplier('');
    onUpdated?.();
    onNotify?.(`已登记 DMF 备案 ${res.record.filingNumber}`);
  };

  const handleAddQc = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await knowledgeClient.addIpcQcCheck(identity, {
      projectId: project.id,
      batchRef: qcBatch,
      stepName: qcStep,
      cqaParameter: qcParam,
      specLimit: qcLimit,
      recordedValue: qcValue,
      patSensorMode: qcMode,
      status: qcValue.trim() ? 'pass' : 'pending',
    });
    if (!res.ok || !res.check) {
      onNotify?.(res.message || '记录在线 QC (IPC/PAT) 失败', 'error');
      return;
    }
    setQcList((prev) => [res.check!, ...prev]);
    setQcBatch('');
    setQcStep('');
    setQcParam('');
    setQcLimit('');
    setQcValue('');
    onUpdated?.();
    onNotify?.(`已录入工艺在线 QC 记录 ${res.check.qcId}`);
  };

  const handleCycleTrackItem = async (
    track: RegulatoryTrackBoard,
    item: RegulatoryChecklistItem,
  ) => {
    const nextStatus: RegulatoryChecklistItem['status'] =
      item.status === 'pending'
        ? 'in_progress'
        : item.status === 'in_progress'
          ? 'verified'
          : 'pending';
    const key = `${track.trackId}:${item.itemId}`;
    setUpdatingKey(key);
    try {
      const res = await knowledgeClient.updateRegulatoryTrackItem(identity, {
        projectId: project.id,
        trackId: track.trackId,
        itemId: item.itemId,
        status: nextStatus,
        evidenceRef: item.evidenceRef || `${track.trackType}-${item.itemId.toUpperCase()}`,
      });
      if (!res.ok || !res.track) {
        onNotify?.(res.message || '更新注册核查项状态失败', 'error');
        return;
      }
      setTracks((prev) => prev.map((t) => (t.trackId === res.track!.trackId ? res.track! : t)));
      onUpdated?.();
    } finally {
      setUpdatingKey(null);
    }
  };

  const mutationDisabled = isQaReadOnly || isFrozen;

  return (
    <div className="space-y-6 text-xs">
      {/* Header & Sub-Tab Strip */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>CMC 工艺放大与多轨注册</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{project.code}</span>
            </div>
            <h2 className="text-xl font-semibold text-slate-900">
              CMC 全周期 COGS 成本、DMF / 在线 QC 与多轨注册看板
            </h2>
            <p className="text-sm text-slate-600">
              贯通小试 → 中试 → 商业化放大降本核算、核心物料 DMF 备案、在线 PAT/IPC 质控与 IIT / 818 / IND 并行注册证据链。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="tablist">
              {(
                [
                  ['cogs', '全周期 COGS 成本'],
                  ['dmf_qc', 'DMF 备案与在线 QC'],
                  ['multitrack', '多轨注册 (IIT / 818 / IND)'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={innerTab === id}
                  onClick={() => setInnerTab(id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    innerTab === id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>

        {mutationDisabled && (
          <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {isFrozen
                ? '管线空间处于只读锁库状态（HTTP 409），已禁止变更 COGS、DMF、在线 QC 与注册条目。'
                : 'QA 合规官处于只读审计视角，可查阅全量成本与注册证据链。'}
            </span>
          </div>
        )}

        {/* TAB 1: CMC COGS Full-Lifecycle Costing */}
        {innerTab === 'cogs' && cogs && (
          <div className="space-y-5">
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
              {cogs.assumptionsNote}
            </p>

            {/* 3-tier Scale Comparison Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {cogs.tiers.map((tier) => {
                const marginPct =
                  cogs.targetCommercialPriceUsd > 0
                    ? Number(
                        (
                          ((cogs.targetCommercialPriceUsd - tier.unitCogsUsd) /
                            cogs.targetCommercialPriceUsd) *
                          100
                        ).toFixed(1),
                      )
                    : 0;
                return (
                  <div
                    key={tier.scale}
                    className="p-4 rounded-lg border border-slate-200 bg-white space-y-3"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <span className="font-semibold text-slate-900 text-sm">{tier.scaleLabel}</span>
                      <span className="font-mono text-[11px] text-slate-500">
                        收率 {tier.overallYieldPct}%
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between font-mono tabular-nums">
                      <div>
                        <div className="font-sans text-[11px] text-slate-500">单剂 / 单人份 COGS</div>
                        <div className="text-2xl font-semibold text-slate-900 mt-0.5">
                          ${tier.unitCogsUsd.toFixed(2)}
                        </div>
                      </div>
                      <div className="text-right">
                        {tier.reductionVsLabPct > 0 ? (
                          <div className="text-emerald-700 font-semibold">
                            较克级降本 -{tier.reductionVsLabPct}%
                          </div>
                        ) : (
                          <div className="text-slate-500">小试成本基准</div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          批次规模 {tier.batchDoses.toLocaleString()} 剂 · 总批耗 ${tier.batchTotalCostUsd.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    {/* Cost Structure Breakdown */}
                    <dl className="pt-2 border-t border-slate-100 space-y-1.5 text-[11px] font-mono tabular-nums">
                      <div className="flex justify-between">
                        <dt className="font-sans text-slate-500">原料与起始物料</dt>
                        <dd className="text-slate-800">${tier.breakdown.rawMaterialUsd.toLocaleString()}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="font-sans text-slate-500">酶 / 脂质 / 偶联关键耗材</dt>
                        <dd className="text-slate-800">
                          ${tier.breakdown.consumableEnzymeLipidUsd.toLocaleString()}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="font-sans text-slate-500">GMP 厂房折旧与人工</dt>
                        <dd className="text-slate-800">
                          ${tier.breakdown.gmpFacilityLaborUsd.toLocaleString()}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="font-sans text-slate-500">分析检测与放行 QC</dt>
                        <dd className="text-slate-800">
                          ${tier.breakdown.qcReleaseTestingUsd.toLocaleString()}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="font-sans text-slate-500">制剂灌装与冷链储运</dt>
                        <dd className="text-slate-800">
                          ${tier.breakdown.fillFinishColdChainUsd.toLocaleString()}
                        </dd>
                      </div>
                      {tier.scale === 'commercial_scale' && (
                        <div className="flex justify-between pt-1.5 border-t border-slate-100 font-semibold">
                          <dt className="font-sans text-slate-700">
                            按目标价 ${cogs.targetCommercialPriceUsd} 测算毛利率
                          </dt>
                          <dd className={marginPct >= 75 ? 'text-emerald-700' : 'text-amber-700'}>
                            {marginPct}%
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                );
              })}
            </div>

            {/* Interactive Scale-Up Sensitivity Form */}
            {!mutationDisabled && (
              <form
                onSubmit={handleRecalculateCogs}
                className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-end gap-4"
              >
                <div>
                  <label htmlFor="cogs-comm-doses" className="block text-slate-700 font-medium mb-1">
                    商业化批次规模（剂/批）
                  </label>
                  <input
                    id="cogs-comm-doses"
                    type="number"
                    min={1000}
                    step={10000}
                    value={commDoses}
                    onChange={(e) => setCommDoses(Number(e.target.value) || 200000)}
                    className="w-36 px-3 py-1.5 bg-white border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cogs-comm-yield" className="block text-slate-700 font-medium mb-1">
                    商业化工艺总收率 (%)
                  </label>
                  <input
                    id="cogs-comm-yield"
                    type="number"
                    min={15}
                    max={98}
                    value={commYield}
                    onChange={(e) => setCommYield(Number(e.target.value) || 78)}
                    className="w-28 px-3 py-1.5 bg-white border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cogs-target-price" className="block text-slate-700 font-medium mb-1">
                    BD 参考商业化定价 ($/剂)
                  </label>
                  <input
                    id="cogs-target-price"
                    type="number"
                    min={5}
                    value={targetPrice}
                    onChange={(e) => setTargetPrice(Number(e.target.value) || 120)}
                    className="w-32 px-3 py-1.5 bg-white border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingCogs}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  {savingCogs ? '核算存证中...' : '重新测算并锁定 COGS 基线'}
                </button>
              </form>
            )}
          </div>
        )}

        {/* TAB 2: DMF Filing & Online PAT / IPC QC */}
        {innerTab === 'dmf_qc' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Left: DMF Filing Table */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  核心原料药 / 脂质 / 辅料 DMF 备案台账 ({dmfList.length})
                </h3>
                <span className="text-[11px] text-slate-500">关联审评激活状态追踪</span>
              </div>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px]">
                      <th className="py-2 px-3">物料与供应商</th>
                      <th className="py-2 px-3">登记号</th>
                      <th className="py-2 px-3">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dmfList.map((d) => {
                      const st = DMF_STATUS_LABEL[d.status];
                      return (
                        <tr key={d.dmfId}>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900">{d.materialName}</div>
                            <div className="text-[11px] text-slate-500">
                              {d.supplier} · {d.loaReady ? 'LOA 授权书就绪' : '待签 LOA'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-800 whitespace-nowrap">
                            <div>{d.filingNumber}</div>
                            <div className="text-slate-500">{d.authority}</div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={st.cls}>{st.text}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {!mutationDisabled && (
                <form
                  onSubmit={handleAddDmf}
                  className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5"
                >
                  <div className="font-medium text-slate-800">新增 DMF 登记备案</div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={dmfName}
                      onChange={(e) => setDmfName(e.target.value)}
                      placeholder="物料名称（如可电离脂质/API）"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                    <input
                      required
                      value={dmfNumber}
                      onChange={(e) => setDmfNumber(e.target.value)}
                      placeholder="登记号（如 Y2026xxxx）"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded font-mono"
                    />
                    <input
                      required
                      value={dmfSupplier}
                      onChange={(e) => setDmfSupplier(e.target.value)}
                      placeholder="生产商 / CDMO"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                    <div className="flex gap-1.5">
                      <select
                        value={dmfAuthority}
                        onChange={(e) => setDmfAuthority(e.target.value as DmfFilingRecord['authority'])}
                        className="flex-1 px-2 py-1.5 bg-white border border-slate-200 rounded"
                      >
                        <option value="NMPA_CDE">NMPA CDE</option>
                        <option value="FDA_DMF">FDA DMF</option>
                        <option value="EMA_CEP">EMA CEP</option>
                      </select>
                      <select
                        value={dmfRole}
                        onChange={(e) => setDmfRole(e.target.value as DmfFilingRecord['materialRole'])}
                        className="flex-1 px-2 py-1.5 bg-white border border-slate-200 rounded"
                      >
                        <option value="api">原料药</option>
                        <option value="lnp_lipid">LNP 脂质</option>
                        <option value="linker_payload">连接子/载荷</option>
                        <option value="excipient">辅料</option>
                        <option value="plasmid_enzyme">质粒/酶</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3 py-1.5 font-medium text-white bg-slate-900 hover:bg-slate-800 rounded"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    登记 DMF 备案
                  </button>
                </form>
              )}
            </div>

            {/* Right: In-Process QC / PAT Log */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  生产工艺在线 QC（IPC / PAT 关键质量属性）({qcList.length})
                </h3>
                <span className="text-[11px] text-slate-500">实测放行记录</span>
              </div>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px]">
                      <th className="py-2 px-3">批次与工序 / CQA</th>
                      <th className="py-2 px-3">标准与实测值</th>
                      <th className="py-2 px-3">判定</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {qcList.map((q) => {
                      const st = QC_STATUS_LABEL[q.status];
                      return (
                        <tr key={q.qcId}>
                          <td className="py-2.5 px-3">
                            <div className="font-mono text-[11px] text-slate-500">
                              {q.batchRef} · {q.patSensorMode}
                            </div>
                            <div className="font-medium text-slate-900">{q.cqaParameter}</div>
                            <div className="text-[11px] text-slate-500">{q.stepName}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px]">
                            <div className="text-slate-500">限度：{q.specLimit}</div>
                            <div className="font-mono text-slate-900 font-medium mt-0.5">
                              实测：{q.recordedValue}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={st.cls}>{st.text}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {!mutationDisabled && (
                <form
                  onSubmit={handleAddQc}
                  className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5"
                >
                  <div className="font-medium text-slate-800">录入在线 QC (IPC / PAT) 检验结果</div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={qcBatch}
                      onChange={(e) => setQcBatch(e.target.value)}
                      placeholder="批次号（如 LOT-GMP-02）"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded font-mono"
                    />
                    <input
                      required
                      value={qcStep}
                      onChange={(e) => setQcStep(e.target.value)}
                      placeholder="工艺步骤（如微流控包封）"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                    <input
                      required
                      value={qcParam}
                      onChange={(e) => setQcParam(e.target.value)}
                      placeholder="CQA 参数（如 DLS 粒径/PDI）"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                    <input
                      required
                      value={qcLimit}
                      onChange={(e) => setQcLimit(e.target.value)}
                      placeholder="放行标准（如 70–90nm, PDI<0.12）"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                    <input
                      value={qcValue}
                      onChange={(e) => setQcValue(e.target.value)}
                      placeholder="实测值（如 77.4 nm, PDI 0.08）"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded font-mono"
                    />
                    <select
                      value={qcMode}
                      onChange={(e) => setQcMode(e.target.value as InProcessQcCheck['patSensorMode'])}
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    >
                      <option value="inline_pat">在线 PAT 实时传感</option>
                      <option value="atline_ipc">旁线 IPC 快速中控</option>
                      <option value="offline_release">离线放行检验</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3 py-1.5 font-medium text-white bg-slate-900 hover:bg-slate-800 rounded"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    写入在线 QC 台账
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Parallel Multi-Track Regulatory Board (IIT / 818 / IND) */}
        {innerTab === 'multitrack' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {tracks.map((track) => (
              <div
                key={track.trackId}
                className="p-4 rounded-lg border border-slate-200 bg-white flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
                    <div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {track.trackType} · 目标 {track.targetTimelineWeeks} 周
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                        {track.trackLabel}
                      </h3>
                    </div>
                    <span className="font-mono tabular-nums text-base font-semibold text-sky-800">
                      {track.readinessPct}%
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">{track.authorityScope}</div>
                  <p className="text-slate-600 leading-relaxed">{track.strategicGoal}</p>
                </div>

                <ul className="space-y-2 flex-1">
                  {track.items.map((item) => {
                    const key = `${track.trackId}:${item.itemId}`;
                    const statusText =
                      item.status === 'verified'
                        ? '已核验'
                        : item.status === 'in_progress'
                          ? '推进中'
                          : '待启动';
                    const statusCls =
                      item.status === 'verified'
                        ? 'text-emerald-700 font-semibold'
                        : item.status === 'in_progress'
                          ? 'text-sky-800 font-medium'
                          : 'text-slate-400';
                    return (
                      <li
                        key={item.itemId}
                        className="p-2.5 rounded border border-slate-200 bg-slate-50/50 space-y-1"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium text-slate-800 leading-snug">
                            {item.title}
                          </span>
                          <button
                            type="button"
                            disabled={mutationDisabled || updatingKey === key}
                            onClick={() => void handleCycleTrackItem(track, item)}
                            className={`shrink-0 text-[11px] underline-offset-2 hover:underline disabled:no-underline disabled:opacity-60 ${statusCls}`}
                          >
                            {item.status === 'verified' && (
                              <CheckCircle2 className="w-3 h-3 inline mr-0.5" />
                            )}
                            {statusText}
                          </button>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                          <span className="font-sans">{item.ownerRole}</span>
                          <span>{item.evidenceRef || '待关联证据'}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span className="inline-flex items-center gap-1 font-sans">
                    <ClipboardList className="w-3.5 h-3.5" />
                    点击条目状态切换核验
                  </span>
                  <span>SHA {track.sha256.slice(0, 10)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
