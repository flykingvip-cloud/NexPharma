import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  ShieldAlert,
} from 'lucide-react';
import type {
  IndCtdModuleCode,
  IndCtdModuleItem,
  MoleculeCandidate,
  ProjectInfo,
  TranslationalIndDossier,
} from '../types/discovery';
import {
  knowledgeClient,
  type OpenBotIdentity,
} from '../services/knowledgeClient';
import { ClinicalTrialSimulatorPanel } from './ClinicalTrialSimulatorPanel';
import { PersonalizedTrackPanel } from './PersonalizedTrackPanel';

interface IndTranslationalPanelProps {
  project: ProjectInfo;
  molecule: MoleculeCandidate;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onDossierLoaded?: (dossier: TranslationalIndDossier) => void;
  onSignedOff?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const MODULE_STATUS_META: Record<
  IndCtdModuleItem['status'],
  { label: string; cls: string }
> = {
  ready: { label: '● 申报就绪', cls: 'text-emerald-700 font-semibold' },
  in_review: { label: '▲ 审评补强中', cls: 'text-amber-700 font-semibold' },
  gap_detected: { label: '× 存在关键缺口', cls: 'text-rose-700 font-semibold' },
};

export const IndTranslationalPanel: React.FC<IndTranslationalPanelProps> = ({
  project,
  molecule,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onDossierLoaded,
  onSignedOff,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'ctd' | 'clinical_sim' | 'personalized_track'>('ctd');
  const [dossier, setDossier] = useState<TranslationalIndDossier | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [activeModule, setActiveModule] = useState<IndCtdModuleCode>(
    'M2.4_Nonclinical_Overview',
  );
  const [decision, setDecision] = useState<'approved' | 'revision_requested'>('approved');
  const [comment, setComment] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  const loadDossier = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.getTranslationalIndDossier(
        identity,
        project.id,
        molecule.id,
      );
      setDossier(res.dossier);
      onDossierLoaded?.(res.dossier);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载临床前转化与 IND CTD 核查包失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, project.id, molecule.id, onDossierLoaded, onNotify]);

  useEffect(() => {
    void loadDossier();
  }, [loadDossier]);

  const handleSignoff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (comment.trim().length < 4) {
      onNotify?.('请填写至少 4 字的科学核查或整改意见', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await knowledgeClient.signoffIndModule(identity, {
        projectId: project.id,
        moleculeId: molecule.id,
        moduleCode: activeModule,
        decision,
        comment: comment.trim(),
      });
      if (!res.ok || !res.dossier) {
        onNotify?.(res.message || '提交 CTD 模块审核签核失败', 'error');
        return;
      }
      setDossier(res.dossier);
      onDossierLoaded?.(res.dossier);
      setComment('');
      onSignedOff?.();
      onNotify?.(
        `已完成 ${activeModule} 技术核查签核（SHA-256 指纹已写入 KnowledgeOS 审计链）`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !dossier) {
    return (
      <div className="py-12 text-center text-xs text-slate-500">
        正在计算 FIH 首次人体剂量外推与 ICH M4 CTD 模块就绪度...
      </div>
    );
  }

  if (!dossier) {
    return (
      <div className="py-12 text-center text-xs text-slate-500">
        暂未获取到该候选分子的临床前转化与 IND 申报数据。
      </div>
    );
  }

  const mutationDisabled = isQaReadOnly || isFrozen;
  const isWeightBasedDose =
    dossier.modality === 'adc' ||
    dossier.modality === 'antibody' ||
    dossier.modality === 'mrna_lnp';
  const doseUnit = isWeightBasedDose ? 'mg/kg' : 'mg';

  return (
    <div className="space-y-5 text-xs">
      {/* Sub-view Switcher: FIH & ICH M4 CTD vs Phase I/II Clinical Trial Simulator */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-200">
        <div
          className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md"
          role="tablist"
          aria-label="临床前转化与临床方案视图切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ctd'}
            onClick={() => setSubTab('ctd')}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'ctd'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            FIH 外推与 ICH M4 CTD 卷宗
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'clinical_sim'}
            onClick={() => setSubTab('clinical_sim')}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'clinical_sim'
                ? 'bg-white text-sky-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            临床 I/II 期方案与患者分层模拟
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'personalized_track'}
            onClick={() => setSubTab('personalized_track')}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'personalized_track'
                ? 'bg-white text-sky-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            人群覆盖率与个体化快轨
          </button>
        </div>
        <span className="font-mono text-[11px] text-slate-500">
          {molecule.id} · FIH {dossier.projectedFihStartDoseMg} {doseUnit}
        </span>
      </div>

      {subTab === 'clinical_sim' ? (
        <ClinicalTrialSimulatorPanel
          project={project}
          molecule={molecule}
          identity={identity}
          isQaReadOnly={isQaReadOnly}
          isFrozen={isFrozen}
          onProtocolFrozen={onSignedOff}
          onNotify={onNotify}
        />
      ) : subTab === 'personalized_track' ? (
        <PersonalizedTrackPanel
          project={project}
          identity={identity}
          isQaReadOnly={isQaReadOnly}
          isFrozen={isFrozen}
          onUpdated={onSignedOff}
          onNotify={onNotify}
        />
      ) : (
        <>
      {/* IND Hard Gate Banner when Simulated or Unmeasured Wet-Lab Data Exists */}
      {dossier.indSubmissionBlocked && (
        <div className="p-3.5 rounded-lg border border-rose-300 bg-rose-50 text-xs text-rose-950 space-y-1.5">
          <div className="font-semibold flex items-center gap-2 text-rose-900">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
            <span>
              IND 正式申报放行已阻断（HTTP 422 后端硬门禁 · 存在模拟/未实测数据）
            </span>
          </div>
          {Array.isArray(dossier.indBlockReasons) && dossier.indBlockReasons.length > 0 && (
            <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-rose-900">
              {dossier.indBlockReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-rose-800">
            须导入真实湿实验测定结果（provenance=measured）并完成非临床毒理/PK 标定后，方可提交「准予纳入申报包」签核；当前仍可提交「退回补齐实验」。
          </p>
        </div>
      )}

      {/* FIH Translational PK/PD Strip */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
          <div className="text-slate-500">IND CTD 综合就绪度</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-xl font-mono font-semibold tabular-nums text-sky-800">
              {dossier.indReadinessScore}
            </span>
            <span className="font-mono text-slate-500">/ 100</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            CMC 放大评级：{dossier.cmcScalabilityGrade}
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
          <div className="text-slate-500">FIH 起始剂量 → 有效剂量</div>
          <div className="mt-1 font-mono font-semibold tabular-nums text-base text-slate-900">
            {dossier.projectedFihStartDoseMg} → {dossier.projectedEfficaciousDoseMg}{' '}
            <span className="text-[11px] font-normal text-slate-500">{doseUnit}</span>
          </div>
          <div className="text-[11px] text-amber-800 mt-0.5">
            早期启发式估算 ({dossier.pkProvenance ?? 'simulated'}) · 须非临床 PK/MABEL 实测标定
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
          <div className="text-slate-500">预测安全治疗窗 (TI)</div>
          <div
            className={`mt-1 text-xl font-mono font-semibold tabular-nums ${
              dossier.therapeuticIndexFold >= 12 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {dossier.therapeuticIndexFold}x
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            预测人体半衰期 {dossier.predictedHumanHalfLifeHr} h
            {dossier.predictedOralBioavailabilityPct !== null
              ? ` · F=${dossier.predictedOralBioavailabilityPct}%`
              : ''}
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
          <div className="text-slate-500">临床转化给药方案建议</div>
          <div className="mt-1 font-medium text-slate-900 leading-snug">
            {dossier.dosingRegimenSummary}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {dossier.signoffs.length} 条 CTD 模块审核存证
          </div>
        </div>
      </section>

      {/* Biomarker Strategy Note */}
      <div className="px-4 py-3 rounded-lg border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-slate-900">临床生物标志物富集策略：</span>
          <span className="text-slate-600">{dossier.biomarkerEnrichmentNote}</span>
        </div>
        <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
          更新于 {dossier.updatedAt}
        </span>
      </div>

      {/* 4 ICH M4 CTD Modules */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <FileCheck2 className="w-4 h-4 text-sky-700" />
            ICH M4 CTD 核心申报模块就绪度与缺口核查
          </h3>
          <span className="text-[11px] text-slate-500">
            覆盖 M2.4 / M2.6 / M3.2.S / M4.2 全链路证据
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {dossier.modules.map((mod) => {
            const st = MODULE_STATUS_META[mod.status];
            const isSelected = activeModule === mod.moduleCode;
            return (
              <div
                key={mod.moduleCode}
                onClick={() => setActiveModule(mod.moduleCode)}
                className={`p-4 rounded-lg border transition-colors cursor-pointer space-y-2.5 ${
                  isSelected
                    ? 'border-sky-500 bg-sky-50/20'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {mod.regulatoryRef} · 责任角色：{mod.ownerRole}
                    </div>
                    <h4 className="font-semibold text-slate-900 mt-0.5">{mod.title}</h4>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono tabular-nums font-semibold text-slate-900">
                      {mod.readinessPct}%
                    </div>
                    <div className={`text-[11px] ${st.cls}`}>{st.label}</div>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      mod.status === 'ready'
                        ? 'bg-emerald-600'
                        : mod.status === 'in_review'
                          ? 'bg-amber-500'
                          : 'bg-rose-600'
                    }`}
                    style={{ width: `${mod.readinessPct}%` }}
                  />
                </div>

                <ul className="space-y-1 text-[11px] text-slate-700">
                  {mod.keyFindings.map((f, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>

                {mod.openGaps.length > 0 && (
                  <ul className="space-y-1 text-[11px] text-amber-800 pt-1 border-t border-slate-100">
                    {mod.openGaps.map((g, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0 mt-0.5" />
                        <span>待补齐缺口：{g}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {mod.latestSignoff && (
                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 font-mono">
                    最近核查：{mod.latestSignoff.signedBy} ·{' '}
                    {mod.latestSignoff.decision === 'approved' ? '通过' : '退回整改'} ·{' '}
                    SHA {mod.latestSignoff.sha256.slice(0, 12)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Module Technical Signoff Form */}
      <form
        onSubmit={handleSignoff}
        className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
            <ClipboardCheck className="w-4 h-4 text-sky-700" />
            提交 IND CTD 模块技术就绪复核签核（写入 KnowledgeOS 审计链）
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            当前选中：{activeModule}
          </span>
        </div>

        {mutationDisabled ? (
          <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {isFrozen
                ? '管线空间已进入申报期只读锁库，禁止追加签核修改。'
                : 'QA 合规官处于只读职责分离模式，请通过独立 QA 复核台完成二审。'}
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-3">
              <select
                aria-label="选择审核结论"
                value={decision}
                onChange={(e) =>
                  setDecision(e.target.value as 'approved' | 'revision_requested')
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
              >
                <option value="approved">技术就绪 · 准予纳入申报包</option>
                <option value="revision_requested">存在缺口 · 退回补齐实验</option>
              </select>
            </div>
            <div className="md:col-span-6">
              <input
                type="text"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="填写科学核查结论（如：M2.6 干湿对照与 14 天探索毒理边界已复核通过）..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
              />
            </div>
            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={
                  submitting ||
                  comment.trim().length < 4 ||
                  (dossier.indSubmissionBlocked && decision === 'approved')
                }
                className="w-full px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {submitting
                  ? '正在签核存证...'
                  : dossier.indSubmissionBlocked && decision === 'approved'
                    ? '含模拟数据 · 禁止批准放行'
                    : '确认签核并入链'}
              </button>
            </div>
          </div>
        )}
      </form>
        </>
      )}
    </div>
  );
};
