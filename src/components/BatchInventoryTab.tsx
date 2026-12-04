import React, { useMemo, useState } from 'react';
import { AlertTriangle, FlaskConical, Package, Plus } from 'lucide-react';
import type { CompoundBatch, MoleculeCandidate } from '../types/discovery';
import { getMoleculeInventorySummary } from '../utils/discoveryLogic';
import type { DispatchDraftPayload } from './DispatchDrawer';

interface BatchInventoryTabProps {
  molecule: MoleculeCandidate;
  batches: CompoundBatch[];
  isQaReadOnly: boolean;
  isFrozen: boolean;
  onRegisterBatch: (
    payload: Omit<CompoundBatch, 'lotId' | 'registeredAt'>,
  ) => Promise<boolean> | boolean;
  onOpenDispatch: (moleculeIds: string[], draft?: DispatchDraftPayload) => void;
}

const QC_TEXT: Record<CompoundBatch['lcmsStatus'], { label: string; cls: string }> = {
  pass: { label: '● 通过', cls: 'text-emerald-700' },
  warn: { label: '△ 复核', cls: 'text-amber-700' },
  pending: { label: '○ 待检', cls: 'text-slate-500' },
};

export const BatchInventoryTab: React.FC<BatchInventoryTabProps> = ({
  molecule,
  batches,
  isQaReadOnly,
  isFrozen,
  onRegisterBatch,
  onOpenDispatch,
}) => {
  const molBatches = useMemo(
    () => batches.filter((b) => b.moleculeId === molecule.id),
    [batches, molecule.id],
  );
  const summary = useMemo(
    () => getMoleculeInventorySummary(molecule.id, batches),
    [molecule.id, batches],
  );

  const [showRegister, setShowRegister] = useState(false);
  const [saltForm, setSaltForm] = useState('HCl 盐 (1:1)');
  const [purityPct, setPurityPct] = useState('98.5');
  const [lcmsStatus, setLcmsStatus] = useState<CompoundBatch['lcmsStatus']>('pass');
  const [nmrStatus, setNmrStatus] = useState<CompoundBatch['nmrStatus']>('pass');
  const [availableMg, setAvailableMg] = useState('50');
  const [dmsoStockUl, setDmsoStockUl] = useState('250');
  const [storageLocation, setStorageLocation] = useState('上海张江 · -20℃ B3-12');
  const [synthesizedBy, setSynthesizedBy] = useState('内部化学合成与工艺平台');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const purity = Number(purityPct);
    const mg = Number(availableMg);
    const dmso = Number(dmsoStockUl);
    if (!Number.isFinite(purity) || purity <= 0 || purity > 100) {
      setFormError('HPLC 纯度需在 0–100% 之间');
      return;
    }
    if (!Number.isFinite(mg) || mg < 0 || !Number.isFinite(dmso) || dmso < 0) {
      setFormError('可用干粉质量与 DMSO 母液体积必须为非负数值');
      return;
    }
    if (!storageLocation.trim() || !saltForm.trim()) {
      setFormError('请填写盐型与库位信息');
      return;
    }
    setFormError('');
    setSubmitting(true);
    try {
      const ok = await onRegisterBatch({
        moleculeId: molecule.id,
        projectId: molecule.projectId,
        saltForm: saltForm.trim(),
        purityPct: Number(purity.toFixed(1)),
        lcmsStatus,
        nmrStatus,
        availableMg: Number(mg.toFixed(1)),
        dmsoStockUl: Math.round(dmso),
        storageLocation: storageLocation.trim(),
        synthesizedBy: synthesizedBy.trim() || '内部化学合成与工艺平台',
        notes: notes.trim() || undefined,
      });
      if (ok !== false) {
        setShowRegister(false);
        setNotes('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Summary Metrics Bar */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">总可用干粉库存</div>
          <div
            className={`text-base font-semibold font-mono tabular-nums mt-0.5 ${
              summary.lowStock ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {summary.totalMg} <span className="text-xs font-normal text-slate-500">mg</span>
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">10 mM DMSO 母液</div>
          <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
            {summary.totalDmsoUl} <span className="text-xs font-normal text-slate-500">μL</span>
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">最高 HPLC 纯度</div>
          <div className="text-base font-semibold font-mono tabular-nums text-emerald-700 mt-0.5">
            {summary.bestPurityPct !== null ? `${summary.bestPurityPct.toFixed(1)}%` : '—'}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">已登记实体批次</div>
          <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
            {summary.batchCount} <span className="text-xs font-normal text-slate-500">个 Lot</span>
          </div>
        </div>
      </div>

      {/* Low Stock Alert */}
      {summary.lowStock && (
        <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              当前实体库存仅剩 <strong className="font-mono">{summary.totalMg} mg</strong>（低于 15 mg
              警戒线），派发体外/体内测试前建议先安排补合。
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              onOpenDispatch([molecule.id], {
                moleculeIds: [molecule.id],
                taskType: '化学合成',
                croPartner: '内部化学合成与工艺平台',
                sampleAmountMg: 100,
                concentrationGradient: '工艺补合 100 mg · HPLC 纯度 ≥ 98%，附 LC-MS/NMR 谱图',
                controlGroup: '对照原 Lot 核验手性与晶型一致性',
                priority: '高',
                sourceLabel: '低库存预警自动预填',
                rationale: `${molecule.id} 当前可用干粉库存仅 ${summary.totalMg} mg，发起 100 mg 补合以保障后续 Assay 与体内 PK 排期。`,
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-medium whitespace-nowrap"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            一键派发补合
          </button>
        </div>
      )}

      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-slate-600">
          <Package className="w-3.5 h-3.5 text-slate-500" />
          <span>Parent Compound ({molecule.id}) → 多批次/盐型实体台账（派发测试自动扣减）</span>
        </div>
        <button
          type="button"
          onClick={() => setShowRegister((prev) => !prev)}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-medium whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          {showRegister ? '收起登记表单' : '登记新合成批次 (Lot)'}
        </button>
      </div>

      {/* Register New Lot Form */}
      {showRegister && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-semibold text-slate-900">
              登记新化合物实体批次 · {molecule.id}
            </span>
            {(isQaReadOnly || isFrozen) && (
              <span className="text-[11px] text-rose-700 font-medium">
                {isFrozen ? '合规冻结态（提交将触发 409 拦截）' : 'QA 只读态（提交将触发 403 拦截）'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600">盐型 / 晶型</span>
              <input
                type="text"
                value={saltForm}
                onChange={(e) => setSaltForm(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600">HPLC 纯度 (%)</span>
              <input
                type="number"
                step="0.1"
                value={purityPct}
                onChange={(e) => setPurityPct(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600">入库干粉质量 (mg)</span>
              <input
                type="number"
                step="1"
                value={availableMg}
                onChange={(e) => setAvailableMg(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600">10 mM DMSO 母液 (μL)</span>
              <input
                type="number"
                step="10"
                value={dmsoStockUl}
                onChange={(e) => setDmsoStockUl(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600">LC-MS 质检</span>
              <select
                value={lcmsStatus}
                onChange={(e) => setLcmsStatus(e.target.value as CompoundBatch['lcmsStatus'])}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 focus:bg-white"
              >
                <option value="pass">通过 (分子量匹配)</option>
                <option value="warn">需复核 (副峰提示)</option>
                <option value="pending">待检</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600">HNMR 结构确证</span>
              <select
                value={nmrStatus}
                onChange={(e) => setNmrStatus(e.target.value as CompoundBatch['nmrStatus'])}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 focus:bg-white"
              >
                <option value="pass">通过 (图谱无异构)</option>
                <option value="warn">含微量残留溶剂</option>
                <option value="pending">待检</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600">存放库位</span>
              <input
                type="text"
                value={storageLocation}
                onChange={(e) => setStorageLocation(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600">合成执行方 / CRO</span>
              <input
                type="text"
                value={synthesizedBy}
                onChange={(e) => setSynthesizedBy(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-slate-600">工艺 / 谱图备注（可选）</span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="例如：手性 ee 99.3%，满足 GLP 预毒理用样..."
              className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
            />
          </label>

          {formError && <div className="text-rose-700 font-medium">{formError}</div>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowRegister(false)}
              className="px-3 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium"
            >
              {submitting ? '入库登记中...' : '确认入库并写入审计链'}
            </button>
          </div>
        </form>
      )}

      {/* Batch Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {molBatches.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-2">
            <div>该分子尚未登记实体合成批次（Lot）。</div>
            <button
              type="button"
              onClick={() => setShowRegister(true)}
              className="text-sky-700 hover:underline font-medium"
            >
              立即登记首批合成样品 →
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 font-medium">批次编号 / 盐型</th>
                  <th className="py-2.5 px-3 font-medium">HPLC / 谱图 QC</th>
                  <th className="py-2.5 px-3 font-medium text-right">可用干粉</th>
                  <th className="py-2.5 px-3 font-medium text-right">DMSO 母液</th>
                  <th className="py-2.5 px-3 font-medium">库位与来源</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {molBatches.map((lot) => {
                  const lcms = QC_TEXT[lot.lcmsStatus];
                  const nmr = QC_TEXT[lot.nmrStatus];
                  return (
                    <tr key={lot.lotId} className="hover:bg-slate-50/70 align-top">
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-900">{lot.lotId}</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">{lot.saltForm}</div>
                        {lot.notes && (
                          <div className="text-[11px] text-slate-500 mt-1 leading-snug max-w-xs">
                            {lot.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">
                          HPLC {lot.purityPct.toFixed(1)}%
                        </div>
                        <div className="text-[11px] font-sans mt-0.5 space-x-2">
                          <span className={lcms.cls}>LC-MS {lcms.label}</span>
                          <span className={nmr.cls}>NMR {nmr.label}</span>
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          lot.availableMg < 15 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {lot.availableMg} mg
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {lot.dmsoStockUl} μL
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-slate-800">{lot.storageLocation}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {lot.synthesizedBy} · <span className="font-mono">{lot.registeredAt}</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
