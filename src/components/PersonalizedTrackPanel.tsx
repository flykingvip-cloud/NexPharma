import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import type {
  PersonalizedTrackCase,
  PersonalizedTrackStage,
  PopulationSubgroupMarker,
  ProjectInfo,
} from '../types/discovery';
import { knowledgeClient, type OpenBotIdentity } from '../services/knowledgeClient';

interface PersonalizedTrackPanelProps {
  project: ProjectInfo;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onUpdated?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const STAGE_META: { id: PersonalizedTrackStage; short: string; label: string }[] = [
  { id: 'ngs_sequencing', short: '1. 测序分型', label: '患者样本测序与 HLA / 生物标志物分型' },
  { id: 'neoantigen_design', short: '2. 序列设计', label: '个体化序列/表位与平台元件快速组装' },
  { id: 'gmp_micro_batch', short: '3. 小批制备', label: '小批量个体化 GMP 定制制备' },
  { id: 'rapid_release_qc', short: '4. 快速放行', label: '快速放行 QC（无菌/内毒素/纯度）' },
  { id: 'patient_dosing', short: '5. 临床给药', label: '临床中心冷链放行与患者给药' },
];

export const PersonalizedTrackPanel: React.FC<PersonalizedTrackPanelProps> = ({
  project,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onUpdated,
  onNotify,
}) => {
  const [markers, setMarkers] = useState<PopulationSubgroupMarker[]>([]);
  const [targetEnrolledN, setTargetEnrolledN] = useState<number>(48);
  const [cases, setCases] = useState<PersonalizedTrackCase[]>([]);
  const [loading, setLoading] = useState(false);
  const [advancingId, setAdvancingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create case form state
  const [cohortCode, setCohortCode] = useState('');
  const [indication, setIndication] = useState(project.indication);
  const [hlaProfile, setHlaProfile] = useState('HLA-A*11:01 / HLA-A*02:01');
  const [neoantigenCount, setNeoantigenCount] = useState<number>(14);
  const [targetTurnaroundDays, setTargetTurnaroundDays] = useState<number>(28);
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.listPersonalizedTracks(identity, project.id);
      setCases(res.cases);
      setMarkers((prev) => (prev.length > 0 ? prev : res.defaultMarkers));
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载人群覆盖率与个体化快轨失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, project.id, onNotify]);

  useEffect(() => {
    setMarkers([]);
    setIndication(project.indication);
    void loadData();
  }, [project.id, project.indication, loadData]);

  // Pure mathematical independent-frequency union: P(union) = 1 - Π(1 - p_i)
  const coverage = useMemo(() => {
    const active = markers.filter((m) => m.included && m.prevalencePct > 0);
    if (active.length === 0) {
      return { combinedPct: 0, screenPoolN: 0, screenFailPct: 100 };
    }
    let complement = 1;
    for (const m of active) {
      const p = Math.max(0, Math.min(0.99, m.prevalencePct / 100));
      complement *= 1 - p;
    }
    const combinedPct = Number(((1 - complement) * 100).toFixed(1));
    const screenPoolN = combinedPct > 0 ? Math.ceil(targetEnrolledN / (combinedPct / 100)) : 0;
    const screenFailPct = Number(Math.max(0, 100 - combinedPct).toFixed(1));
    return { combinedPct, screenPoolN, screenFailPct };
  }, [markers, targetEnrolledN]);

  const toggleMarker = (markerId: string) => {
    setMarkers((prev) =>
      prev.map((m) => (m.markerId === markerId ? { ...m, included: !m.included } : m)),
    );
  };

  const updateMarkerPrevalence = (markerId: string, val: number) => {
    const safe = Number.isFinite(val) ? Math.max(0.5, Math.min(95, val)) : 10;
    setMarkers((prev) =>
      prev.map((m) => (m.markerId === markerId ? { ...m, prevalencePct: safe } : m)),
    );
  };

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await knowledgeClient.createPersonalizedTrackCase(identity, {
        projectId: project.id,
        patientCohortCode: cohortCode,
        indication,
        hlaProfile,
        neoantigenCount,
        targetTurnaroundDays,
      });
      if (!res.ok || !res.trackCase) {
        onNotify?.(res.message || '新建个体化快轨案例失败', 'error');
        return;
      }
      setCases((prev) => [res.trackCase!, ...prev]);
      setCohortCode('');
      setShowCreateForm(false);
      onUpdated?.();
      onNotify?.(`已启动个体化快轨档案 ${res.trackCase.caseId}（目标周期 ${res.trackCase.targetTurnaroundDays} 天）`);
    } finally {
      setCreating(false);
    }
  };

  const handleAdvance = async (trackCase: PersonalizedTrackCase) => {
    setAdvancingId(trackCase.caseId);
    try {
      const res = await knowledgeClient.advancePersonalizedTrackCase(identity, {
        caseId: trackCase.caseId,
        projectId: project.id,
        note: `由 ${identity.actor} 复核放行并推进下一快轨节点`,
      });
      if (!res.ok || !res.trackCase) {
        onNotify?.(res.message || '推进个体化快轨阶段失败', 'error');
        return;
      }
      setCases((prev) =>
        prev.map((item) => (item.caseId === res.trackCase!.caseId ? res.trackCase! : item)),
      );
      onUpdated?.();
      onNotify?.(`个体化快轨 ${trackCase.caseId} 已推进至新阶段并写入审计链`);
    } finally {
      setAdvancingId(null);
    }
  };

  const mutationDisabled = isQaReadOnly || isFrozen;

  return (
    <div className="space-y-6 text-xs">
      {/* Section 1: Population Coverage Calculator */}
      <section className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              患者人群覆盖率与临床初筛规模测算
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              基于独立等位基因/亚群并集概率 P = 1 - Π(1 - pᵢ) 实时计算人群覆盖率与初筛人数，参数支持按流行病学实测比例微调。
            </p>
          </div>
          <div className="flex items-center gap-2 font-mono">
            <label htmlFor="target-enroll-n" className="text-slate-600">
              目标入组 N
            </label>
            <input
              id="target-enroll-n"
              type="number"
              min={6}
              max={1000}
              value={targetEnrolledN}
              onChange={(e) => setTargetEnrolledN(Math.max(6, Number(e.target.value) || 48))}
              className="w-20 px-2 py-1 bg-white border border-slate-300 rounded text-right tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-8 space-y-2">
            {markers.map((marker) => (
              <div
                key={marker.markerId}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 bg-white border border-slate-200 rounded-md"
              >
                <label className="flex items-center gap-2 cursor-pointer text-slate-800 font-medium">
                  <input
                    type="checkbox"
                    checked={marker.included}
                    onChange={() => toggleMarker(marker.markerId)}
                    className="rounded border-slate-300"
                  />
                  <span>{marker.label}</span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {marker.region === 'CN' ? '中国人群基准' : '全球人群基准'}
                  </span>
                </label>
                <div className="flex items-center gap-1.5 font-mono tabular-nums">
                  <span className="text-slate-500">阳性占比</span>
                  <input
                    type="number"
                    step="0.5"
                    min={0.5}
                    max={95}
                    aria-label={`${marker.label} 占比百分比`}
                    value={marker.prevalencePct}
                    onChange={(e) => updateMarkerPrevalence(marker.markerId, Number(e.target.value))}
                    className="w-16 px-2 py-1 bg-slate-50 border border-slate-200 rounded text-right"
                  />
                  <span className="text-slate-500">%</span>
                </div>
              </div>
            ))}
          </div>

          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-md p-4 space-y-3 font-mono tabular-nums">
            <div>
              <div className="font-sans text-slate-500">组合人群总覆盖率</div>
              <div className="text-2xl font-semibold text-sky-800 mt-0.5">
                {coverage.combinedPct}%
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
              <div>
                <div className="font-sans text-slate-500">预计需初筛人数</div>
                <div className="text-base font-semibold text-slate-900 mt-0.5">
                  {coverage.screenPoolN} 例
                </div>
              </div>
              <div>
                <div className="font-sans text-slate-500">预计初筛淘汰率</div>
                <div className="text-base font-semibold text-amber-700 mt-0.5">
                  {coverage.screenFailPct}%
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Personalized Fast-Track (N-of-1 / Companion-Dx) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              个体化快轨追踪（测序 → 序列设计 → 小批 GMP → 快速放行 → 给药）
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              针对肿瘤新抗原疫苗与伴随诊断精准队列，端到端盯控 28 天周转 SLA 与放行审计留痕。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <button
              type="button"
              disabled={mutationDisabled}
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              新建个体化快轨案例
            </button>
          </div>
        </div>

        {mutationDisabled && (
          <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {isFrozen
                ? '管线空间已锁定，禁止推进或新增个体化快轨记录。'
                : 'QA 合规官为只读审计视角，不可直接推进快轨节点。'}
            </span>
          </div>
        )}

        {showCreateForm && !mutationDisabled && (
          <form
            onSubmit={handleCreateCase}
            className="p-4 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-1 md:grid-cols-5 gap-3"
          >
            <input
              required
              value={cohortCode}
              onChange={(e) => setCohortCode(e.target.value)}
              placeholder="队列/样本编号（如 COH-03）"
              className="px-3 py-2 bg-white border border-slate-200 rounded-md"
            />
            <input
              required
              value={indication}
              onChange={(e) => setIndication(e.target.value)}
              placeholder="适应症"
              className="px-3 py-2 bg-white border border-slate-200 rounded-md"
            />
            <input
              required
              value={hlaProfile}
              onChange={(e) => setHlaProfile(e.target.value)}
              placeholder="HLA / 分子分型"
              className="px-3 py-2 bg-white border border-slate-200 rounded-md"
            />
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={60}
                value={neoantigenCount}
                onChange={(e) => setNeoantigenCount(Number(e.target.value) || 12)}
                aria-label="表位或位点数"
                className="w-20 px-2 py-2 bg-white border border-slate-200 rounded-md font-mono text-right"
              />
              <span className="text-slate-500">表位 /</span>
              <input
                type="number"
                min={7}
                max={90}
                value={targetTurnaroundDays}
                onChange={(e) => setTargetTurnaroundDays(Number(e.target.value) || 28)}
                aria-label="目标周转天数"
                className="w-20 px-2 py-2 bg-white border border-slate-200 rounded-md font-mono text-right"
              />
              <span className="text-slate-500">天</span>
            </div>
            <button
              type="submit"
              disabled={creating}
              className="px-3 py-2 font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40"
            >
              {creating ? '建立中...' : '启动快轨'}
            </button>
          </form>
        )}

        <div className="space-y-3">
          {cases.map((item) => {
            const stageIdx = STAGE_META.findIndex((s) => s.id === item.currentStage);
            const isComplete = stageIdx === STAGE_META.length - 1;
            const slaWarning = item.elapsedDays > item.targetTurnaroundDays;
            return (
              <div
                key={item.caseId}
                className="p-4 bg-white border border-slate-200 rounded-lg space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                      <span className="font-semibold text-slate-900">{item.caseId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.patientCohortCode}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.hlaProfile}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.neoantigenCount} 个靶向表位/特征</span>
                    </div>
                    <div className="font-semibold text-slate-900 text-sm mt-0.5">
                      {item.indication}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right font-mono tabular-nums">
                      <div className={slaWarning ? 'text-rose-700 font-semibold' : 'text-slate-900 font-semibold'}>
                        已耗时 {item.elapsedDays} / {item.targetTurnaroundDays} 天
                      </div>
                      <div className="text-[11px] text-slate-500">
                        SHA {item.sha256.slice(0, 10)}
                      </div>
                    </div>
                    {isComplete ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-4 h-4" />
                        已临床给药
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={mutationDisabled || advancingId === item.caseId}
                        onClick={() => void handleAdvance(item)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded-md disabled:opacity-40 whitespace-nowrap"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                        {advancingId === item.caseId ? '推进中...' : '放行至下一节点'}
                      </button>
                    )}
                  </div>
                </div>

                {/* 5-step milestone bar */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {STAGE_META.map((st, idx) => {
                    const done = idx < stageIdx || (isComplete && idx === stageIdx);
                    const active = idx === stageIdx && !isComplete;
                    return (
                      <div
                        key={st.id}
                        className={`px-2.5 py-2 rounded border text-[11px] ${
                          done
                            ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                            : active
                              ? 'bg-sky-50 border-sky-300 text-sky-950 font-semibold'
                              : 'bg-slate-50 border-slate-200 text-slate-400'
                        }`}
                      >
                        {st.short}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {cases.length === 0 && (
            <div className="py-8 text-center text-slate-500 border border-dashed border-slate-200 rounded-lg">
              当前管线尚无个体化快轨案例，可点击右上角启动新的个体化测序与制备追踪。
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
