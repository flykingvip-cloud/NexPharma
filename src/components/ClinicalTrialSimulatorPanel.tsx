import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import type {
  BiomarkerStrategy,
  ClinicalProtocolSimulation,
  EscalationDesign,
  MoleculeCandidate,
  ProjectInfo,
} from '../types/discovery';
import {
  knowledgeClient,
  type OpenBotIdentity,
} from '../services/knowledgeClient';

interface ClinicalTrialSimulatorPanelProps {
  project: ProjectInfo;
  molecule: MoleculeCandidate;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onProtocolFrozen?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const DESIGN_OPTIONS: { id: EscalationDesign; label: string; hint: string }[] = [
  { id: 'boin', label: 'BOIN 贝叶斯最优区间', hint: '更精准锁定 MTD/RP2D，减少低效剂量组入组' },
  { id: 'mtpi2', label: 'mTPI-2 改良毒性区间', hint: '平衡毒性安全边界与爬坡效率' },
  { id: 'three_plus_three', label: '传统 3+3 爬坡设计', hint: '保守基线对照，周期较长' },
];

const BIOMARKER_OPTIONS: { id: BiomarkerStrategy; label: string; hint: string }[] = [
  { id: 'all_comers', label: '全人群入组', hint: '入组快，但稀释客观缓解率与检验效能' },
  { id: 'biomarker_enriched', label: '生物标志物富集', hint: '显著抬升 ORR 与统计效能，推荐 I/II 期' },
  { id: 'companion_dx_strict', label: '伴随诊断精准分层', hint: '最大化疗效信号与加速附条件批准潜力' },
];

export const ClinicalTrialSimulatorPanel: React.FC<ClinicalTrialSimulatorPanelProps> = ({
  project,
  molecule,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onProtocolFrozen,
  onNotify,
}) => {
  const [escalationDesign, setEscalationDesign] = useState<EscalationDesign>('boin');
  const [biomarkerStrategy, setBiomarkerStrategy] =
    useState<BiomarkerStrategy>('biomarker_enriched');
  const [targetSampleSize, setTargetSampleSize] = useState<number>(48);
  const [protocol, setProtocol] = useState<ClinicalProtocolSimulation | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [freezing, setFreezing] = useState<boolean>(false);
  const [hoveredCohortIdx, setHoveredCohortIdx] = useState<number | null>(null);

  const loadSimulation = useCallback(
    async (explicit?: {
      escalationDesign: EscalationDesign;
      biomarkerStrategy: BiomarkerStrategy;
      targetSampleSize: number;
    }) => {
      setLoading(true);
      try {
        const res = await knowledgeClient.getClinicalProtocolSimulation(identity, {
          projectId: project.id,
          moleculeId: molecule.id,
          ...(explicit ?? {}),
        });
        setProtocol(res.protocol);
        if (!explicit) {
          setEscalationDesign(res.protocol.escalationDesign);
          setBiomarkerStrategy(res.protocol.biomarkerStrategy);
          setTargetSampleSize(res.protocol.targetSampleSize);
        }
      } catch (err) {
        onNotify?.(
          err instanceof Error ? err.message : '加载临床 I/II 期模拟方案失败',
          'error',
        );
      } finally {
        setLoading(false);
      }
    },
    [identity, project.id, molecule.id, onNotify],
  );

  useEffect(() => {
    void loadSimulation();
  }, [loadSimulation]);

  const handleParamChange = (next: {
    escalationDesign?: EscalationDesign;
    biomarkerStrategy?: BiomarkerStrategy;
    targetSampleSize?: number;
  }) => {
    const merged = {
      escalationDesign: next.escalationDesign ?? escalationDesign,
      biomarkerStrategy: next.biomarkerStrategy ?? biomarkerStrategy,
      targetSampleSize: next.targetSampleSize ?? targetSampleSize,
    };
    setEscalationDesign(merged.escalationDesign);
    setBiomarkerStrategy(merged.biomarkerStrategy);
    setTargetSampleSize(merged.targetSampleSize);
    void loadSimulation(merged);
  };

  const handleFreezeProtocol = async () => {
    setFreezing(true);
    try {
      const res = await knowledgeClient.freezeClinicalProtocol(identity, {
        projectId: project.id,
        moleculeId: molecule.id,
        escalationDesign,
        biomarkerStrategy,
        targetSampleSize,
      });
      if (!res.ok || !res.protocol) {
        onNotify?.(res.message || '定稿锁定临床 I/II 期方案失败', 'error');
        return;
      }
      setProtocol(res.protocol);
      onProtocolFrozen?.();
      onNotify?.(
        `已定稿锁定 ${molecule.id} 临床 I/II 期方案草案（${res.protocol.protocolId}，SHA-256 指纹已写入受控审计链）`,
      );
    } finally {
      setFreezing(false);
    }
  };

  const mutationDisabled = isQaReadOnly || isFrozen;

  if (loading && !protocol) {
    return (
      <div className="py-12 text-center text-xs text-slate-500">
        正在基于 FIH 外推剂量与安全治疗窗模拟临床 I/II 期爬坡与患者分层方案...
      </div>
    );
  }

  if (!protocol) {
    return (
      <div className="py-12 text-center text-xs text-slate-500">
        暂未加载到临床试验方案模拟结果。
      </div>
    );
  }

  // Dual-axis SVG geometry for Dose Escalation DLT vs Efficacy Curve
  const svgW = 540;
  const svgH = 210;
  const padL = 44;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const maxPct = 85;
  const count = Math.max(1, protocol.cohorts.length - 1);

  const getX = (idx: number) => padL + (idx / count) * plotW;
  const getY = (pct: number) => padT + plotH - (Math.min(maxPct, pct) / maxPct) * plotH;

  const orrPoints = protocol.cohorts
    .map((c, i) => `${getX(i).toFixed(1)},${getY(c.projectedResponsePct).toFixed(1)}`)
    .join(' ');
  const dltPoints = protocol.cohorts
    .map((c, i) => `${getX(i).toFixed(1)},${getY(c.expectedDltRatePct).toFixed(1)}`)
    .join(' ');
  const targetToxY = getY(30);
  const activeCohort =
    hoveredCohortIdx !== null ? protocol.cohorts[hoveredCohortIdx] : null;

  return (
    <div className="space-y-5 text-xs">
      {/* Parameter Calibration Control Bar */}
      <section className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="w-3.5 h-3.5 text-sky-700" />
            <span className="font-semibold text-slate-900">
              临床 I/II 期适应性方案与生物标志物患者分层模拟器
            </span>
            <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-mono font-semibold">
              {protocol.provenance ?? 'predicted'} · 标准正态近似双比例功效 (α=0.05)
            </span>
          </div>
          {protocol.frozen && (
            <span className="font-mono text-[11px] font-semibold text-emerald-700">
              ● 已定稿锁定 ({protocol.protocolId} · {protocol.frozenAt})
            </span>
          )}
        </div>
        {protocol.methodologyNote && (
          <p className="text-[11px] text-slate-600 leading-relaxed bg-white border border-slate-200/80 rounded px-3 py-1.5">
            {protocol.methodologyNote}
          </p>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-600">
              剂量爬坡统计设计
            </label>
            <div className="flex flex-col gap-1">
              {DESIGN_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleParamChange({ escalationDesign: opt.id })}
                  className={`text-left px-2.5 py-1.5 rounded border transition-colors ${
                    escalationDesign === opt.id
                      ? 'bg-white border-sky-600 text-slate-900 font-medium'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-white'
                  }`}
                >
                  <div>{opt.label}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-600">
              生物标志物患者分层策略
            </label>
            <div className="flex flex-col gap-1">
              {BIOMARKER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleParamChange({ biomarkerStrategy: opt.id })}
                  className={`text-left px-2.5 py-1.5 rounded border transition-colors ${
                    biomarkerStrategy === opt.id
                      ? 'bg-white border-sky-600 text-slate-900 font-medium'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-white'
                  }`}
                >
                  <div>{opt.label}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="clinical-sample-size" className="font-medium text-slate-600">
                  计划总入组样本量 (N)
                </label>
                <span className="font-mono tabular-nums font-semibold text-sky-800 text-sm">
                  {targetSampleSize} 例
                </span>
              </div>
              <input
                id="clinical-sample-size"
                type="range"
                min={24}
                max={120}
                step={6}
                value={targetSampleSize}
                onChange={(e) =>
                  handleParamChange({ targetSampleSize: Number(e.target.value) })
                }
                className="w-full mt-2 accent-sky-700"
              />
              <div className="flex justify-between font-mono text-[10px] text-slate-400">
                <span>24 例</span>
                <span>72 例</span>
                <span>120 例</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleFreezeProtocol()}
              disabled={mutationDisabled || freezing}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              {freezing
                ? '正在签核锁定草案...'
                : protocol.frozen
                  ? '更新并重新定稿方案草案'
                  : '定稿锁定 Pre-IND 临床方案草案'}
            </button>
          </div>
        </div>
      </section>

      {/* 4 Calibrated Clinical KPI Cards */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-lg border border-slate-200 bg-white">
          <div className="text-slate-500">统计检验效能 (Power)</div>
          <div
            className={`mt-1 text-xl font-mono font-semibold tabular-nums ${
              protocol.projectedPowerPct >= 80 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {protocol.projectedPowerPct}%
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {protocol.projectedPowerPct >= 80 ? '● 满足 II 期概念验证门槛' : '▲ 建议扩增样本或强化分层'}
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 bg-white">
          <div className="text-slate-500">预测客观缓解率 (ORR)</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-mono font-semibold tabular-nums text-sky-800">
              {protocol.projectedOrrPct}%
            </span>
            <span className="font-mono text-[11px] text-emerald-700">
              +{protocol.projectedOrrPct - protocol.socBaselineOrrPct}% vs SoC
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
            现行标准疗法 SoC 基准 {protocol.socBaselineOrrPct}%
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 bg-white">
          <div className="text-slate-500">预计完成入组周期</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
              {protocol.enrollmentMonths}
            </span>
            <span className="font-mono text-slate-500">个月</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            多中心竞争入组估算
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 bg-white">
          <div className="text-slate-500">对比传统 3+3 节约经费</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-xl font-mono font-semibold tabular-nums text-emerald-700">
              ¥{protocol.estimatedCostSavingsWan}
            </span>
            <span className="font-mono text-slate-500">万元</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            减少无效剂量组与入组冗余
          </div>
        </div>
      </section>

      {/* Dual-Axis Dose-Escalation DLT Toxicity & Efficacy Curve */}
      <section className="border border-slate-200 rounded-lg bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-semibold text-slate-900">
              剂量爬坡 DLT 毒性概率 vs 预测临床缓解率曲线 (DL1–DL5)
            </h4>
            <p className="text-[11px] text-slate-500">
              推荐 RP2D：{protocol.recommendedRp2dLabel}
            </p>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-0.5 bg-sky-700 inline-block" />
              预测 ORR (%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-0.5 border-t-2 border-dashed border-rose-600 inline-block" />
              预期 DLT 毒性 (%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-0.5 border-t border-amber-500 inline-block" />
              30% 靶毒性红线
            </span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full max-w-[640px] h-auto cursor-crosshair"
            role="img"
            aria-label="剂量爬坡 DLT 毒性与临床疗效预测曲线"
          >
            {[0, 20, 40, 60, 80].map((tick) => {
              const y = getY(tick);
              return (
                <g key={tick}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={svgW - padR}
                    y2={y}
                    stroke="#E2E8F0"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="#64748B"
                    className="font-mono"
                  >
                    {tick}%
                  </text>
                </g>
              );
            })}

            {/* 30% Target Toxicity Limit */}
            <line
              x1={padL}
              y1={targetToxY}
              x2={svgW - padR}
              y2={targetToxY}
              stroke="#D97706"
              strokeWidth="1"
              strokeDasharray="4 3"
            />
            <text
              x={svgW - padR}
              y={targetToxY - 4}
              textAnchor="end"
              fontSize="9"
              fill="#B45309"
              className="font-mono"
            >
              Target DLT 30%
            </text>

            {/* ORR solid curve */}
            <polyline
              fill="none"
              stroke="#0369A1"
              strokeWidth="2"
              points={orrPoints}
            />
            {/* DLT dashed curve */}
            <polyline
              fill="none"
              stroke="#E11D48"
              strokeWidth="2"
              strokeDasharray="5 3"
              points={dltPoints}
            />

            {protocol.cohorts.map((c, idx) => {
              const x = getX(idx);
              const yOrr = getY(c.projectedResponsePct);
              const yDlt = getY(c.expectedDltRatePct);
              const isHovered = hoveredCohortIdx === idx;
              return (
                <g
                  key={c.cohortLevel}
                  onMouseEnter={() => setHoveredCohortIdx(idx)}
                  onMouseLeave={() => setHoveredCohortIdx(null)}
                >
                  {isHovered && (
                    <line
                      x1={x}
                      y1={padT}
                      x2={x}
                      y2={svgH - padB}
                      stroke="#94A3B8"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                  )}
                  <circle
                    cx={x}
                    cy={yOrr}
                    r={isHovered ? 5 : 3.5}
                    fill="#0369A1"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                  <circle
                    cx={x}
                    cy={yDlt}
                    r={isHovered ? 5 : 3.5}
                    fill="#E11D48"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                  <text
                    x={x}
                    y={svgH - 15}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#334155"
                    className="font-mono font-semibold"
                  >
                    {c.cohortLevel}
                  </text>
                  <text
                    x={x}
                    y={svgH - 3}
                    textAnchor="middle"
                    fontSize="9"
                    fill="#64748B"
                    className="font-mono"
                  >
                    {c.doseLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {activeCohort && (
          <div className="px-3 py-1.5 bg-slate-900 text-slate-100 rounded font-mono text-[11px] flex flex-wrap items-center justify-between gap-2">
            <span>
              当前悬停队列：{activeCohort.cohortLevel} ({activeCohort.doseLabel})
            </span>
            <span>
              预测 ORR {activeCohort.projectedResponsePct}% · 预期 DLT {activeCohort.expectedDltRatePct}% · 计划入组 {activeCohort.plannedPatients} 例
            </span>
          </div>
        )}

        {/* Key Inclusion & Biomarker Criteria */}
        <div className="pt-3 border-t border-slate-100 space-y-1.5">
          <div className="font-semibold text-slate-900">
            关键入排标准与伴随 PK/PD 采样要点
          </div>
          <ul className="space-y-1 text-slate-600 list-disc pl-4">
            {protocol.keyInclusionCriteria.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
          <div className="pt-1 font-mono text-[11px] text-slate-400">
            方案指纹 SHA-256: {protocol.sha256.slice(0, 20)}…
          </div>
        </div>
      </section>

      {protocol.frozen && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md flex items-center gap-2 text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>
            该临床 I/II 期方案草案已由 <strong>{protocol.frozenBy}</strong> 于{' '}
            <span className="font-mono">{protocol.frozenAt}</span> 定稿锁定并同步至 Pre-IND 证据包。
          </span>
        </div>
      )}

      {mutationDisabled && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-md flex items-center gap-2 text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            {isFrozen
              ? '当前管线处于申报期只读锁库状态，允许参数试算预览但禁止重新定稿锁定。'
              : 'QA 合规官处于职责分离只读模式，允许核查模拟曲线但禁止定稿锁定临床方案。'}
          </span>
        </div>
      )}
    </div>
  );
};
