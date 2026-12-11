import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe2,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type {
  CompetitorPipelineEntry,
  MoleculeCandidate,
  PatentFtoRecord,
  ProjectInfo,
} from '../types/discovery';
import { MODALITY_LABELS } from '../utils/discoveryLogic';
import {
  knowledgeClient,
  type OpenBotIdentity,
} from '../services/knowledgeClient';

interface IpCompetitivePanelProps {
  project: ProjectInfo;
  molecules: MoleculeCandidate[];
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onInspectMolecule?: (moleculeId: string) => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const RISK_META: Record<
  PatentFtoRecord['riskLevel'],
  { label: string; cls: string }
> = {
  clear: { label: '● FTO 风险放行', cls: 'text-emerald-700 font-semibold' },
  design_around_needed: {
    label: '▲ 需规避设计',
    cls: 'text-amber-700 font-semibold',
  },
  blocking_risk: {
    label: '× 侵权红线预警',
    cls: 'text-rose-700 font-semibold',
  },
};

export const IpCompetitivePanel: React.FC<IpCompetitivePanelProps> = ({
  project,
  molecules,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onInspectMolecule,
  onNotify,
}) => {
  const [patents, setPatents] = useState<PatentFtoRecord[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorPipelineEntry[]>([]);
  const [summary, setSummary] = useState({
    totalPatents: 0,
    blockingCount: 0,
    designAroundCount: 0,
    clearCount: 0,
    ftoReadinessPct: 100,
  });
  const [loading, setLoading] = useState<boolean>(false);
  const [selectedMoleculeId, setSelectedMoleculeId] = useState<string>(
    molecules[0]?.id ?? '',
  );
  const [screening, setScreening] = useState<boolean>(false);
  const [mitigatingPatentId, setMitigatingPatentId] = useState<string | null>(null);
  const [mitigationNote, setMitigationNote] = useState<string>('');
  const [submittingMitigation, setSubmittingMitigation] = useState<boolean>(false);

  useEffect(() => {
    if (!molecules.some((m) => m.id === selectedMoleculeId)) {
      setSelectedMoleculeId(molecules[0]?.id ?? '');
    }
  }, [molecules, selectedMoleculeId]);

  const loadLandscape = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.getIpLandscape(identity, project.id);
      setPatents(res.patents);
      setCompetitors(res.competitors);
      setSummary(res.summary);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载全球竞争格局与专利 FTO 数据失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, project.id, onNotify]);

  useEffect(() => {
    void loadLandscape();
  }, [loadLandscape]);

  const mutationDisabled = isQaReadOnly || isFrozen;

  const handleScreenCandidate = async () => {
    if (!selectedMoleculeId) return;
    setScreening(true);
    try {
      const res = await knowledgeClient.screenCandidateFto(identity, {
        projectId: project.id,
        moleculeId: selectedMoleculeId,
      });
      if (!res.ok || !res.record) {
        onNotify?.(res.message || '执行候选实体专利 FTO 实时检索失败', 'error');
        return;
      }
      if (res.patents) setPatents(res.patents);
      if (res.competitors) setCompetitors(res.competitors);
      if (res.summary) setSummary(res.summary);
      onNotify?.(
        `已完成 ${selectedMoleculeId} 全球专利 FTO 检索（重叠度 ${res.record.overlapScorePct}%，SHA-256 指纹已写入受控审计链）`,
      );
    } finally {
      setScreening(false);
    }
  };

  const handleMitigateSubmit = async (patentId: string) => {
    if (mitigationNote.trim().length < 4) {
      onNotify?.('请填写至少 4 字的规避设计或专利律师 FTO 意见说明', 'error');
      return;
    }
    setSubmittingMitigation(true);
    try {
      const res = await knowledgeClient.mitigatePatentRisk(identity, {
        patentId,
        projectId: project.id,
        note: mitigationNote.trim(),
      });
      if (!res.ok) {
        onNotify?.(res.message || '提交专利规避设计确认失败', 'error');
        return;
      }
      if (res.patents) setPatents(res.patents);
      if (res.competitors) setCompetitors(res.competitors);
      if (res.summary) setSummary(res.summary);
      setMitigatingPatentId(null);
      setMitigationNote('');
      onNotify?.(`已确认专利 ${patentId} 的规避设计方案并归档 FTO 放行意见`);
    } finally {
      setSubmittingMitigation(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* FTO Provenance & Human Legal Review Disclosure */}
      <div className="px-4 py-3 rounded-lg border border-amber-200 bg-amber-50/80 text-xs text-amber-950 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong className="font-semibold">FTO 法务边界与数据出处声明：</strong>
          未配置外部商业专利检索引擎（PATENT_FTO_API_URL）时，一键检索结果标记为
          <span className="font-mono font-semibold mx-1">simulated (本地骨架初筛模拟器)</span>
          ，系统<strong>绝不自动签发 FTO 放行结论</strong>；所有正式 FTO 放行均须由专利律师人工核查并手动提交规避签核意见。
        </div>
      </div>

      {/* Top Header & Real-time Candidate FTO Screening Controls */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-slate-500">
              <Scale className="w-3.5 h-3.5 text-sky-700" />
              <span>全球专利 FTO 防御与竞品临床格局雷达</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-700">{project.code}</span>
            </div>
            <h2 className="text-base font-semibold text-slate-900">
              {project.target} 核心专利侵权预警（Markush / 序列 / LNP）与 BIC 差异化定位
            </h2>
            <p className="text-slate-600 max-w-3xl leading-relaxed">
              在进入高成本临床前毒理与 CMC 放大前，实时评估候选实体的全球专利新颖性、在先权项重叠度与同靶点临床竞品基准，并沉淀不可篡改的 FTO 规避审计记录。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="选择待检索候选实体"
              value={selectedMoleculeId}
              onChange={(e) => setSelectedMoleculeId(e.target.value)}
              disabled={molecules.length === 0 || screening}
              className="px-2.5 py-1.5 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
            >
              {molecules.map((mol) => (
                <option key={mol.id} value={mol.id}>
                  {mol.id} · {mol.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void handleScreenCandidate()}
              disabled={mutationDisabled || screening || !selectedMoleculeId}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              {screening ? '正在检索全球专利库...' : '运行 FTO 实时检索'}
            </button>

            <button
              type="button"
              onClick={() => void loadLandscape()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>

        {/* 4 Calibrated IP & Competitive KPI Cells */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
          <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-md">
            <div className="text-slate-500">FTO 自由实施就绪度</div>
            <div className="mt-1 flex items-baseline">
              <span
                className={`text-2xl font-semibold font-mono tabular-nums ${
                  summary.ftoReadinessPct >= 80
                    ? 'text-emerald-700'
                    : summary.ftoReadinessPct >= 50
                      ? 'text-amber-700'
                      : 'text-rose-700'
                }`}
              >
                {summary.ftoReadinessPct}
              </span>
              <span className="text-xs font-mono text-slate-500 ml-1">%</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              已放行 {summary.clearCount} / {summary.totalPatents} 项核心检索
            </div>
          </div>

          <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-md">
            <div className="text-slate-500">待规避 / 阻塞红线</div>
            <div className="mt-1 flex items-baseline">
              <span
                className={`text-2xl font-semibold font-mono tabular-nums ${
                  summary.blockingCount > 0
                    ? 'text-rose-700'
                    : summary.designAroundCount > 0
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {summary.blockingCount + summary.designAroundCount}
              </span>
              <span className="text-xs font-mono text-slate-500 ml-1.5">项</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              红线阻塞 {summary.blockingCount} · 需规避 {summary.designAroundCount}
            </div>
          </div>

          <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-md">
            <div className="text-slate-500">全球同靶点在研竞品</div>
            <div className="mt-1 flex items-baseline">
              <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {competitors.length}
              </span>
              <span className="text-xs font-mono text-slate-500 ml-1.5">条</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              实时追踪临床 I–III 期基准数据
            </div>
          </div>

          <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-md">
            <div className="text-slate-500">权限与合规治理状态</div>
            <div className="mt-1.5 font-medium text-slate-900">
              {isFrozen ? (
                <span className="text-rose-700">▲ 申报期锁库（只读）</span>
              ) : isQaReadOnly ? (
                <span className="text-amber-700">▲ QA 审计只读模式</span>
              ) : (
                <span className="text-emerald-700">● 允许检索与规避签核</span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              全部 FTO 意见写入 SHA-256 审计链
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Column Split: Left Patent FTO Register (7 cols) / Right Global Competitors (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                核心在先专利 FTO 侵权风险与规避设计台账
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                按结构/序列/脂质权项重叠度排序，支持法务与化学/生物负责人在线核销规避方案
              </p>
            </div>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {patents.length} 份检索记录
            </span>
          </div>

          <div className="divide-y divide-slate-200">
            {patents.map((pat) => {
              const riskMeta = pat.mitigated ? RISK_META.clear : RISK_META[pat.riskLevel];
              const isEditing = mitigatingPatentId === pat.patentId;
              return (
                <div key={pat.patentId} className="p-5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">
                        {pat.patentNumber}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">{pat.assignee}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500">
                        {pat.jurisdiction} · 届满 {pat.expiryYear}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {pat.provenance === 'simulated' && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                          本地初筛模拟 (simulated)
                        </span>
                      )}
                      {pat.requiresHumanLegalSignoff && !pat.mitigated && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-medium">
                          须专利律师人工签核
                        </span>
                      )}
                      <span className={`font-mono text-[11px] ${riskMeta.cls}`}>
                        {riskMeta.label}
                      </span>
                    </div>
                  </div>

                  <div className="font-medium text-slate-900 text-[13px]">{pat.title}</div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
                    <div>
                      <div className="text-slate-500">权项重叠度评分</div>
                      <div
                        className={`font-mono tabular-nums font-semibold text-sm mt-0.5 ${
                          pat.overlapScorePct >= 62
                            ? 'text-rose-700'
                            : pat.overlapScorePct >= 42
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {pat.overlapScorePct}%
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">涉及药物模态</div>
                      <div className="font-medium text-slate-800 mt-0.5">
                        {MODALITY_LABELS[pat.modalityScope]}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">关联候选实体</div>
                      <div className="mt-0.5">
                        {pat.screenedMoleculeId && onInspectMolecule ? (
                          <button
                            type="button"
                            onClick={() => onInspectMolecule(pat.screenedMoleculeId!)}
                            className="font-mono font-medium text-sky-700 hover:text-sky-900 underline underline-offset-2"
                          >
                            {pat.screenedMoleculeId}
                          </button>
                        ) : (
                          <span className="font-mono text-slate-600">
                            {pat.screenedMoleculeId ?? '全管线基线'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1 text-slate-600 leading-relaxed">
                    <div>
                      <span className="text-slate-500 font-medium">核心权利要求聚焦：</span>
                      {pat.claimFocus}
                    </div>
                    <div>
                      <span className="text-sky-800 font-medium">AI 规避设计策略：</span>
                      {pat.designAroundStrategy}
                    </div>
                  </div>

                  {pat.mitigated && pat.mitigatedNote ? (
                    <div className="flex items-start gap-2 p-2.5 bg-emerald-50/70 border border-emerald-200 rounded text-emerald-900">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-medium">
                          已确认规避放行 · {pat.mitigatedBy} ({pat.mitigatedAt})
                        </div>
                        <div className="text-emerald-800 mt-0.5">{pat.mitigatedNote}</div>
                      </div>
                    </div>
                  ) : isEditing ? (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                      <label className="block text-slate-700 font-medium">
                        填写专利律师 FTO 核查意见或骨架/序列规避确认说明
                      </label>
                      <textarea
                        rows={2}
                        value={mitigationNote}
                        onChange={(e) => setMitigationNote(e.target.value)}
                        placeholder="例如：已完成螺环母核跃迁并经外部专利代理师复核，落入独立新颖性范围..."
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-sky-600"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMitigatingPatentId(null);
                            setMitigationNote('');
                          }}
                          className="px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={submittingMitigation}
                          onClick={() => void handleMitigateSubmit(pat.patentId)}
                          className="px-3 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded whitespace-nowrap"
                        >
                          {submittingMitigation ? '归档中...' : '确认规避并写入审计链'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-[11px] text-slate-400">
                        SHA-256: {pat.sha256.slice(0, 16)}… · 更新于 {pat.updatedAt}
                      </span>
                      <button
                        type="button"
                        disabled={mutationDisabled}
                        onClick={() => {
                          setMitigatingPatentId(pat.patentId);
                          setMitigationNote('');
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-sky-800 hover:text-sky-950 bg-sky-50 hover:bg-sky-100 border border-sky-200 disabled:opacity-40 rounded whitespace-nowrap"
                      >
                        提交规避确认与 FTO 放行
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Right 5 cols: Global Clinical Competitive Landscape */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe2 className="w-4 h-4 text-sky-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                全球同靶点临床竞品基准与差异化壁垒
              </h3>
            </div>
            <span className="font-mono text-[11px] text-slate-500">ClinicalTrials / CDE</span>
          </div>

          <div className="divide-y divide-slate-200">
            {competitors.map((comp) => (
              <div key={comp.entryId} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">
                    {comp.drugCode}{' '}
                    <span className="font-normal text-slate-500">· {comp.sponsor}</span>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-sky-800 whitespace-nowrap">
                    {comp.clinicalPhase}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">
                  靶点：{comp.target} · 模态：{MODALITY_LABELS[comp.modality]}
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded space-y-1.5 leading-relaxed">
                  <div className="text-slate-600">
                    <span className="font-medium text-slate-700">竞品临床基准与短板：</span>
                    {comp.primaryBenchmark}
                  </div>
                  <div className="text-sky-900">
                    <span className="font-semibold text-sky-800">我方 BIC 差异化优势：</span>
                    {comp.differentiationAdvantage}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {mutationDisabled && (
            <div className="px-4 py-3 bg-amber-50 border-t border-amber-200 flex items-center gap-2 text-[11px] text-amber-900">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>
                {isFrozen
                  ? '当前管线处于申报锁库只读状态，FTO 检索与规避核销已受控锁定。'
                  : 'QA 合规官处于职责分离只读模式，仅允许查阅 FTO 审计台账。'}
              </span>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
