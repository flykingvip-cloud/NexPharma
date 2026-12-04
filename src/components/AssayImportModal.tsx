import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { AssayImportBatch, MoleculeCandidate } from '../types/discovery';
import {
  parseCroAssayCsv,
  type CroAssayPreviewRow,
} from '../utils/discoveryLogic';

interface AssayImportModalProps {
  isOpen: boolean;
  projectId: string;
  projectCode: string;
  molecules: MoleculeCandidate[];
  history: AssayImportBatch[];
  isFrozen?: boolean;
  isQaReadOnly?: boolean;
  onClose: () => void;
  onCommitBatch: (payload: {
    croPartner: string;
    protocolVersion: string;
    positiveCtrlIc50Nm: number;
    rows: CroAssayPreviewRow[];
    avgZPrime: number;
    avgSignalToBackground: number;
    qcStatus: 'pass' | 'warn' | 'fail';
    outlierCount: number;
  }) => Promise<boolean>;
}

const CRO_LABS = [
  '药明康德 · 体外生化与 ADME 中心',
  '内部肿瘤细胞学平台',
  '康龙化成 · 安全药理与膜片钳平台',
  '药明康德 · 体内药代中心',
];

function buildSampleCsv(projectId: string, withAnomaly: boolean): string {
  if (projectId === 'PRJ-TYK2-JH2') {
    return withAnomaly
      ? [
          'molecule_id,ic50_wet_nm,herg_ic50_um,solubility_ug_ml,microsome_t12_min,hill_slope,z_prime,s_b_ratio',
          'TY-204,0.36,34.5,88,132,1.04,0.85,8.6',
          'TY-211,14.8,11.2,28,39,2.45,0.44,2.6',
        ].join('\n')
      : [
          'molecule_id,ic50_wet_nm,herg_ic50_um,solubility_ug_ml,microsome_t12_min,hill_slope,z_prime,s_b_ratio',
          'TY-204,0.35,35.2,92,135,1.02,0.87,9.2',
          'TY-211,1.75,26.8,74,88,1.08,0.81,7.8',
        ].join('\n');
  }
  return withAnomaly
    ? [
        'molecule_id,ic50_wet_nm,herg_ic50_um,solubility_ug_ml,microsome_t12_min,hill_slope,z_prime,s_b_ratio',
        'MF-108,1.7,32.5,84,96,1.03,0.83,7.9',
        'MF-104,2.8,24.0,68,72,1.11,0.79,7.1',
        'MF-115,42.5,8.4,19,24,2.55,0.46,2.7',
      ].join('\n')
    : [
        'molecule_id,ic50_wet_nm,herg_ic50_um,solubility_ug_ml,microsome_t12_min,hill_slope,z_prime,s_b_ratio',
        'MF-108,1.6,34.0,88,98,1.02,0.85,8.2',
        'MF-104,2.6,26.5,72,76,1.06,0.82,7.5',
        'MF-112,3.4,38.0,95,112,0.98,0.80,7.2',
      ].join('\n');
}

function buildHillCurvePoints(ic50Nm: number, hillSlope: number): string {
  // Log10 concentration from -2 (0.01 nM) to 4 (10000 nM)
  const pts: string[] = [];
  const safeIc50 = Math.max(0.05, ic50Nm);
  const slope = Math.max(0.4, Math.min(3.0, hillSlope));
  for (let i = 0; i <= 40; i++) {
    const logC = -1 + (i / 40) * 5; // 0.1 nM -> 10,000 nM
    const c = Math.pow(10, logC);
    const inhibitionPct = 100 / (1 + Math.pow(safeIc50 / c, slope));
    const x = 36 + (i / 40) * 244;
    const y = 132 - (inhibitionPct / 100) * 108;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

export const AssayImportModal: React.FC<AssayImportModalProps> = ({
  isOpen,
  projectId,
  projectCode,
  molecules,
  history,
  isFrozen = false,
  isQaReadOnly = false,
  onClose,
  onCommitBatch,
}) => {
  const projectMols = useMemo(
    () => molecules.filter((m) => m.projectId === projectId),
    [molecules, projectId],
  );
  const projectHistory = useMemo(
    () => history.filter((b) => b.projectId === projectId),
    [history, projectId],
  );

  const [croPartner, setCroPartner] = useState<string>(CRO_LABS[0]);
  const [protocolVersion, setProtocolVersion] = useState<string>(
    projectId === 'PRJ-TYK2-JH2' ? 'SOP-TYK2-JH2-HTRF-v1.9' : 'SOP-KRAS-TRFRET-v2.5',
  );
  const [positiveCtrlIc50, setPositiveCtrlIc50] = useState<string>(
    projectId === 'PRJ-TYK2-JH2' ? '0.42' : '1.65',
  );
  const [csvText, setCsvText] = useState<string>(() => buildSampleCsv(projectId, false));
  const [selectedRowMolId, setSelectedRowMolId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [tab, setTab] = useState<'import' | 'history'>('import');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const parsed = useMemo(
    () => parseCroAssayCsv(csvText, projectMols),
    [csvText, projectMols],
  );

  const focusedRow = useMemo(() => {
    const validRows = parsed.rows.filter((r) => r.valid);
    if (selectedRowMolId) {
      const hit = validRows.find((r) => r.moleculeId === selectedRowMolId);
      if (hit) return hit;
    }
    return validRows[0] ?? null;
  }, [parsed.rows, selectedRowMolId]);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleCommit = async () => {
    if (parsed.matchedCount === 0) return;
    setSubmitting(true);
    try {
      const ok = await onCommitBatch({
        croPartner,
        protocolVersion: protocolVersion.trim() || 'SOP-STD-v1.0',
        positiveCtrlIc50Nm: Number(positiveCtrlIc50) || 1.5,
        rows: parsed.rows,
        avgZPrime: parsed.avgZPrime,
        avgSignalToBackground: parsed.avgSignalToBackground,
        qcStatus: parsed.qcStatus,
        outlierCount: parsed.outlierCount,
      });
      if (ok) {
        setTab('history');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="CRO 湿实验 CSV 导入与 Assay QC 质控台"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-sky-700" />
              <h2 className="text-base font-semibold text-slate-900">
                CRO 湿实验数据批量导入与板间质控（Assay QC）· {projectCode}
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              解析 CRO 实测 CSV，校验 Z&apos;-factor / 信噪比 / Hill 剂量曲线，并按实验协议版本写入干湿真值库与 ADMET 全谱
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭 CRO 导入窗口"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {(isFrozen || isQaReadOnly) && (
          <div className="px-6 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 flex items-center gap-2">
            {isFrozen ? (
              <Lock className="w-3.5 h-3.5 text-rose-700 shrink-0" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            )}
            <span>
              {isFrozen
                ? '当前管线处于合规只读冻结态：可预演 CSV 质控分析，正式入库将由服务端 HTTP 409 阻断并留痕。'
                : '当前为 QA 合规官只读模式（SoD）：可审阅质控报告与历史批次，入库写入将触发服务端 HTTP 403 拦截留痕。'}
            </span>
          </div>
        )}

        {/* Tabs */}
        <div className="px-6 pt-3 pb-2 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md text-xs">
            <button
              type="button"
              onClick={() => setTab('import')}
              className={`px-3 py-1.5 rounded font-medium ${
                tab === 'import' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
              }`}
            >
              新建 CSV 批量质控导入
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`px-3 py-1.5 rounded font-medium ${
                tab === 'history' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
              }`}
            >
              已归档质控批次 ({projectHistory.length})
            </button>
          </div>

          {tab === 'import' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setCsvText(buildSampleCsv(projectId, false))}
                className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
              >
                载入达标批次样例
              </button>
              <button
                type="button"
                onClick={() => setCsvText(buildSampleCsv(projectId, true))}
                className="px-2.5 py-1 rounded border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900"
              >
                载入含离群/Z&apos;告警样例
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 font-medium"
              >
                <Upload className="w-3.5 h-3.5" />
                上传 .csv 文件
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {tab === 'import' ? (
            <>
              {/* Protocol Provenance Bar */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="space-y-1">
                  <label htmlFor="qc-cro-lab" className="block font-medium text-slate-700">
                    数据来源 CRO / 实验室
                  </label>
                  <select
                    id="qc-cro-lab"
                    value={croPartner}
                    onChange={(e) => setCroPartner(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
                  >
                    {CRO_LABS.map((lab) => (
                      <option key={lab} value={lab}>
                        {lab}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="qc-protocol" className="block font-medium text-slate-700">
                    Assay Protocol 协议版本（防跨方法混比）
                  </label>
                  <input
                    id="qc-protocol"
                    type="text"
                    value={protocolVersion}
                    onChange={(e) => setProtocolVersion(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="qc-pos-ctrl" className="block font-medium text-slate-700">
                    本批次阳性参比 IC50 (nM)
                  </label>
                  <input
                    id="qc-pos-ctrl"
                    type="number"
                    step="0.01"
                    value={positiveCtrlIc50}
                    onChange={(e) => setPositiveCtrlIc50(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded-md"
                  />
                </div>
              </div>

              {/* CSV Input */}
              <div className="space-y-1">
                <label htmlFor="qc-csv-textarea" className="block text-xs font-medium text-slate-700">
                  实测数据表（支持字段：molecule_id, ic50_wet_nm, herg_ic50_um, solubility_ug_ml, microsome_t12_min, hill_slope, z_prime, s_b_ratio）
                </label>
                <textarea
                  id="qc-csv-textarea"
                  rows={4}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                />
              </div>

              {/* Plate QC Summary Banner */}
              <div
                className={`p-3.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
                  parsed.qcStatus === 'pass'
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                    : parsed.qcStatus === 'warn'
                      ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                      : 'bg-rose-50/80 border-rose-200 text-rose-950'
                }`}
              >
                <div className="flex items-start gap-2">
                  {parsed.qcStatus === 'pass' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-semibold">
                      Assay QC 自动质控判定：
                      {parsed.qcStatus === 'pass'
                        ? '通过 (PASS)'
                        : parsed.qcStatus === 'warn'
                          ? '预警放行 (WARN)'
                          : '质控失败 (FAIL)'}
                    </div>
                    <div className="mt-0.5 opacity-90">{parsed.qcSummary}</div>
                  </div>
                </div>
                <div className="flex items-center gap-4 font-mono tabular-nums">
                  <div>
                    <span className="text-[11px] opacity-70 block font-sans">均值 Z&apos;-factor</span>
                    <span className="font-semibold text-sm">{parsed.avgZPrime.toFixed(2)}</span>
                  </div>
                  <div>
                    <span className="text-[11px] opacity-70 block font-sans">均值 S/B</span>
                    <span className="font-semibold text-sm">
                      {parsed.avgSignalToBackground.toFixed(1)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] opacity-70 block font-sans">匹配 / 离群</span>
                    <span className="font-semibold text-sm">
                      {parsed.matchedCount} / {parsed.outlierCount}
                    </span>
                  </div>
                </div>
              </div>

              {parsed.errors.length > 0 && (
                <div className="text-xs text-rose-700 space-y-0.5">
                  {parsed.errors.map((err, idx) => (
                    <div key={idx}>• {err}</div>
                  ))}
                </div>
              )}

              {/* Split: Preview Table (7 cols) + Dose-Response Hill Curve SVG (5 cols) */}
              {parsed.rows.length > 0 && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-7 overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                          <th className="py-2 px-3">分子 ID</th>
                          <th className="py-2 px-2 text-right">预测 / 实测 IC50</th>
                          <th className="py-2 px-2 text-right">偏差倍数</th>
                          <th className="py-2 px-2 text-right">Z&apos; / Hill</th>
                          <th className="py-2 px-3">质控状态</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        {parsed.rows.map((row) => {
                          const isSelected = focusedRow?.moleculeId === row.moleculeId;
                          return (
                            <tr
                              key={`${row.rowIndex}-${row.moleculeId}`}
                              onClick={() => row.valid && setSelectedRowMolId(row.moleculeId)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2 px-3 font-semibold text-slate-900">
                                {row.moleculeId}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <span className="text-slate-400">
                                  {row.matchedMolecule ? row.matchedMolecule.ic50PredNm : '—'}
                                </span>
                                <span className="mx-1 text-slate-300">/</span>
                                <span className="font-semibold text-slate-900">
                                  {row.ic50WetNm ?? '—'} nM
                                </span>
                              </td>
                              <td
                                className={`py-2 px-2 text-right font-semibold ${
                                  row.foldVsPredicted !== null && row.foldVsPredicted >= 5
                                    ? 'text-rose-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {row.foldVsPredicted !== null ? `${row.foldVsPredicted}x` : '—'}
                              </td>
                              <td className="py-2 px-2 text-right text-slate-700">
                                {row.zPrime.toFixed(2)} / {row.hillSlope.toFixed(2)}
                              </td>
                              <td className="py-2 px-3 font-sans">
                                {row.qcFlags.length === 0 ? (
                                  <span className="text-emerald-700 font-medium">● 达标</span>
                                ) : (
                                  <span className="text-rose-700">{row.qcFlags[0]}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Interactive Dose-Response 4PL Hill Curve */}
                  <div className="lg:col-span-5 border border-slate-200 rounded-lg p-3.5 bg-slate-50/50 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">
                        剂量-反应拟合曲线 (4PL Hill)
                      </span>
                      <span className="font-mono text-sky-800 font-semibold">
                        {focusedRow?.moleculeId ?? '—'}
                      </span>
                    </div>
                    {focusedRow && focusedRow.matchedMolecule && focusedRow.ic50WetNm !== null ? (
                      <>
                        <svg
                          viewBox="0 0 300 160"
                          className="w-full h-auto bg-white border border-slate-200 rounded"
                          role="img"
                          aria-label={`${focusedRow.moleculeId} 剂量反应拟合曲线`}
                        >
                          {[24, 51, 78, 105, 132].map((y, idx) => (
                            <g key={y}>
                              <line x1="36" y1={y} x2="280" y2={y} stroke="#F1F5F9" />
                              <text
                                x="30"
                                y={y + 3}
                                textAnchor="end"
                                fontSize="8.5"
                                fill="#94A3B8"
                                fontFamily="IBM Plex Mono"
                              >
                                {100 - idx * 25}%
                              </text>
                            </g>
                          ))}
                          {/* 50% Inhibition Reference Line */}
                          <line
                            x1="36"
                            y1="78"
                            x2="280"
                            y2="78"
                            stroke="#CBD5E1"
                            strokeDasharray="3 3"
                          />
                          {/* Predicted Curve */}
                          <polyline
                            fill="none"
                            stroke="#94A3B8"
                            strokeWidth="1.6"
                            strokeDasharray="4 3"
                            points={buildHillCurvePoints(focusedRow.matchedMolecule.ic50PredNm, 1.0)}
                          />
                          {/* Wet Measured Curve */}
                          <polyline
                            fill="none"
                            stroke={focusedRow.isOutlier ? '#DC2626' : '#0284C7'}
                            strokeWidth="2.2"
                            points={buildHillCurvePoints(focusedRow.ic50WetNm, focusedRow.hillSlope)}
                          />
                          {/* X axis ticks */}
                          {[
                            { x: 36, lbl: '0.1nM' },
                            { x: 133, lbl: '10nM' },
                            { x: 231, lbl: '1μM' },
                            { x: 280, lbl: '10μM' },
                          ].map((t) => (
                            <text
                              key={t.lbl}
                              x={t.x}
                              y="148"
                              textAnchor="middle"
                              fontSize="8.5"
                              fill="#64748B"
                              fontFamily="IBM Plex Mono"
                            >
                              {t.lbl}
                            </text>
                          ))}
                        </svg>
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-600">
                          <span>虚线：预测 {focusedRow.matchedMolecule.ic50PredNm} nM</span>
                          <span className={focusedRow.isOutlier ? 'text-rose-700 font-semibold' : 'text-sky-800 font-semibold'}>
                            实线：实测 {focusedRow.ic50WetNm} nM (h={focusedRow.hillSlope.toFixed(2)})
                          </span>
                        </div>
                      </>
                    ) : (
                      <p className="py-8 text-center text-xs text-slate-400">
                        点击左侧有效行预览剂量-反应拟合曲线
                      </p>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* History Tab */
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
              {projectHistory.length === 0 ? (
                <p className="p-8 text-center text-xs text-slate-500">暂无已归档 CRO 质控批次。</p>
              ) : (
                projectHistory.map((b) => (
                  <div
                    key={b.batchId}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">{b.batchId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-sky-800">{b.protocolVersion}</span>
                        <span className="text-slate-400">·</span>
                        <span
                          className={`font-semibold ${
                            b.qcStatus === 'pass'
                              ? 'text-emerald-700'
                              : b.qcStatus === 'warn'
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {b.qcStatus === 'pass'
                            ? '● QC 通过'
                            : b.qcStatus === 'warn'
                              ? '△ 预警放行'
                              : '× QC 异常'}
                        </span>
                      </div>
                      <div className="text-slate-600">
                        {b.croPartner} · 导入人 {b.importedBy} · {b.importedAt}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-700 flex items-center gap-4 shrink-0">
                      <span>Z&apos;={b.zPrime.toFixed(2)}</span>
                      <span>S/B={b.signalToBackground.toFixed(1)}</span>
                      <span>阳性参比 {b.positiveCtrlIc50Nm} nM</span>
                      <span>
                        {b.rowCount} 条 / 离群 {b.outlierCount}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            确认入库将同步更新干湿对照表、ADMET 全谱、异常标记并写入 KnowledgeOS 审计链
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
            >
              关闭
            </button>
            {tab === 'import' && (
              <button
                type="button"
                disabled={submitting || parsed.matchedCount === 0}
                onClick={handleCommit}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-md"
              >
                {submitting
                  ? '入库归档中...'
                  : `确认质控入库并同步闭环 (${parsed.matchedCount} 条)`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
