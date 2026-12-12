import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Atom,
  CheckCircle2,
  Database,
  Globe,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  ExternalDataIngestionJob,
  ExternalDataSource,
  PhysicsSimulationMethod,
  PhysicsSyntheticBatch,
  ProjectInfo,
  ScientificDatasetSnapshot,
} from '../types/discovery';
import { knowledgeClient, type OpenBotIdentity } from '../services/knowledgeClient';

interface DatasetBiasCenterProps {
  project: ProjectInfo;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onJumpToActiveExploration?: () => void;
  onDatasetFrozen?: (snapshot: ScientificDatasetSnapshot) => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const HEALTH_DISPLAY: Record<
  ScientificDatasetSnapshot['biasDiagnostic']['overallHealth'],
  { glyph: string; label: string; cls: string }
> = {
  balanced: { glyph: '●', label: '分布均衡', cls: 'text-emerald-700' },
  watch: { glyph: '△', label: '轻度偏差关注', cls: 'text-amber-700' },
  biased: { glyph: '▲', label: '存在显著数据盲区', cls: 'text-rose-700' },
};

const SEVERITY_LABEL: Record<
  'high' | 'warn' | 'info',
  { glyph: string; text: string; cls: string }
> = {
  high: { glyph: '▲', text: '高优补采', cls: 'text-rose-700' },
  warn: { glyph: '△', text: '建议关注', cls: 'text-amber-700' },
  info: { glyph: '●', text: '常规提示', cls: 'text-sky-700' },
};

const PHYSICS_METHODS: { id: PhysicsSimulationMethod; label: string }[] = [
  { id: 'fep_ddg', label: 'FEP+ 自由能微扰 (ΔΔG 精算)' },
  { id: 'md_ensemble', label: 'MD 分子动力学构象系综 (100ns)' },
  { id: 'docking_pose', label: '多构象诱契分子对接 (Glide / DiffDock)' },
  { id: 'conformational_sampling', label: '大环多肽/大分子表位构象采样' },
];

const EXTERNAL_SOURCES: { id: ExternalDataSource; label: string }[] = [
  { id: 'chembl', label: 'ChEMBL v34 生物活性库' },
  { id: 'patsnap', label: 'PatSnap 全球专利 Markush 实施例' },
  { id: 'pubmed', label: 'PubMed / PMC 顶刊文献 SAR 抽取' },
  { id: 'bindingdb', label: 'BindingDB 蛋白-配体亲和力库' },
];

export const DatasetBiasCenter: React.FC<DatasetBiasCenterProps> = ({
  project,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onJumpToActiveExploration,
  onDatasetFrozen,
  onNotify,
}) => {
  const [innerTab, setInnerTab] = useState<'bias' | 'synthetic' | 'external'>('bias');
  const [snapshots, setSnapshots] = useState<ScientificDatasetSnapshot[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [creating, setCreating] = useState<boolean>(false);
  const [showCreateForm, setShowCreateForm] = useState<boolean>(false);
  const [labelDraft, setLabelDraft] = useState<string>(
    `Round ${project.currentRound + 1} 主动学习增强训练集`,
  );
  const [includeSynthetic, setIncludeSynthetic] = useState<boolean>(true);
  const [includeExternal, setIncludeExternal] = useState<boolean>(true);
  const [notesDraft, setNotesDraft] = useState<string>('');

  // Phase 2: Physics Synthetic Data state
  const [syntheticBatches, setSyntheticBatches] = useState<PhysicsSyntheticBatch[]>([]);
  const [simMethod, setSimMethod] = useState<PhysicsSimulationMethod>('fep_ddg');
  const [simGapDraft, setSimGapDraft] = useState<string>(
    '补齐活性边界过渡区与高不确定度新母核 ΔΔG 锚点',
  );
  const [simCount, setSimCount] = useState<number>(60);
  const [simThreshold, setSimThreshold] = useState<number>(0.8);
  const [runningSim, setRunningSim] = useState<boolean>(false);

  // Phase 2: External ETL state
  const [externalJobs, setExternalJobs] = useState<ExternalDataIngestionJob[]>([]);
  const [extSource, setExtSource] = useState<ExternalDataSource>('chembl');
  const [extTopicDraft, setExtTopicDraft] = useState<string>(
    `${project.target} 公开高选择性 SAR 与弱活性负样本对照集`,
  );
  const [runningExt, setRunningExt] = useState<boolean>(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [dsRes, synRes, extRes] = await Promise.all([
        knowledgeClient.listDatasets(identity, project.id),
        knowledgeClient.listSyntheticBatches(identity, project.id),
        knowledgeClient.listExternalJobs(identity, project.id),
      ]);
      setSnapshots(dsRes.snapshots);
      if (dsRes.snapshots.length > 0) {
        const first = dsRes.snapshots[0];
        setSelectedId((prev) =>
          dsRes.snapshots.some((s) => s.datasetId === prev) ? prev : first.datasetId,
        );
        if (first.biasDiagnostic.issues[0]) {
          setSimGapDraft(first.biasDiagnostic.issues[0].title);
        }
      }
      setSyntheticBatches(synRes.batches);
      setExternalJobs(extRes.jobs);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '加载科学数据中心状态失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLabelDraft(`Round ${project.currentRound + 1} 主动学习增强训练集`);
    setExtTopicDraft(`${project.target} 公开高选择性 SAR 与弱活性负样本对照集`);
    void loadAll();
  }, [project.id, identity.actor]);

  const activeSnap =
    snapshots.find((s) => s.datasetId === selectedId) ?? snapshots[0] ?? null;

  const handleFreezeSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labelDraft.trim()) return;
    setCreating(true);
    try {
      const res = await knowledgeClient.createDatasetSnapshot(identity, {
        projectId: project.id,
        label: labelDraft.trim(),
        modelVersion: project.modelVersion,
        notes: notesDraft.trim() || undefined,
        includeSyntheticTier: includeSynthetic,
        includeExternalTier: includeExternal,
      });
      if (!res.ok || !res.snapshot) {
        onNotify?.(res.message || '冻结数据集快照失败', 'error');
        return;
      }
      setSnapshots((prev) => [res.snapshot!, ...prev]);
      setSelectedId(res.snapshot.datasetId);
      setShowCreateForm(false);
      setNotesDraft('');
      onDatasetFrozen?.(res.snapshot);
      onNotify?.(
        `已冻结科学数据集 ${res.snapshot.datasetId}（${res.snapshot.version}），Scaffold-Split 评测已同步写入审计链`,
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRunSyntheticBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningSim(true);
    try {
      const res = await knowledgeClient.generateSyntheticBatch(identity, {
        projectId: project.id,
        method: simMethod,
        targetBiasGap: simGapDraft,
        requestedCount: simCount,
        confidenceThreshold: simThreshold,
      });
      if (!res.ok || !res.batch) {
        onNotify?.(res.message || '生成物理合成数据批次失败', 'error');
        return;
      }
      setSyntheticBatches((prev) => [res.batch!, ...prev]);
      if (res.updatedDataset) {
        setSnapshots((prev) =>
          prev.map((s) =>
            s.datasetId === res.updatedDataset!.datasetId ? res.updatedDataset! : s,
          ),
        );
        onDatasetFrozen?.(res.updatedDataset);
      }
      onNotify?.(
        res.batch.status === 'ingested'
          ? `物理计算批次 ${res.batch.batchId} 已入库：${res.batch.passedQcCount}/${res.batch.generatedCount} 条通过置信度门控`
          : `物理计算批次 ${res.batch.batchId} 已排队。网关未返回逐分子结果，未写入 Tier-2。`,
      );
    } finally {
      setRunningSim(false);
    }
  };

  const handleRunExternalEtl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extTopicDraft.trim()) return;
    setRunningExt(true);
    try {
      const res = await knowledgeClient.runExternalIngestion(identity, {
        projectId: project.id,
        source: extSource,
        queryTopic: extTopicDraft.trim(),
      });
      if (!res.ok || !res.job) {
        onNotify?.(res.message || '外部科学数据清洗入库失败', 'error');
        return;
      }
      setExternalJobs((prev) => [res.job!, ...prev]);
      if (res.updatedDataset) {
        setSnapshots((prev) =>
          prev.map((s) =>
            s.datasetId === res.updatedDataset!.datasetId ? res.updatedDataset! : s,
          ),
        );
        onDatasetFrozen?.(res.updatedDataset);
      }
      onNotify?.(
        res.job.status === 'ingested'
          ? `外部数据任务 ${res.job.jobId} 已入库：去重后 ${res.job.qualityPassedCount} 条带活性记录`
          : `外部数据任务 ${res.job.jobId} 已排队。网关未返回化合物记录，未写入 Tier-3。`,
      );
    } finally {
      setRunningExt(false);
    }
  };

  const totalSamples = activeSnap?.totalSamples || 1;
  const wetPct = activeSnap
    ? Math.round((activeSnap.sourceBreakdown.wetGoldCount / totalSamples) * 100)
    : 0;
  const synthPct = activeSnap
    ? Math.round((activeSnap.sourceBreakdown.physicsSyntheticCount / totalSamples) * 100)
    : 0;
  const extPct = Math.max(0, 100 - wetPct - synthPct);

  const healthMeta = activeSnap ? HEALTH_DISPLAY[activeSnap.biasDiagnostic.overallHealth] : null;

  return (
    <section className="bg-white border border-slate-200 rounded-lg">
      {/* Top Bar */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Data-Centric 科学数据飞轮</span>
            <span aria-hidden="true">·</span>
            <span>三层数据溯源</span>
            <span aria-hidden="true">·</span>
            <span>物理合成数据与外部清洗入库</span>
          </div>
          <h2 className="text-base font-semibold text-slate-900 mt-0.5">
            科学数据集治理、物理合成数据与外部情报入库中心
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {snapshots.length > 0 && (
            <select
              aria-label="选择科学数据集快照版本"
              value={activeSnap?.datasetId ?? ''}
              onChange={(e) => setSelectedId(e.target.value)}
              className="text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-sky-600"
            >
              {snapshots.map((s) => (
                <option key={s.datasetId} value={s.datasetId}>
                  {s.datasetId} ({s.version} · {s.totalSamples} 条)
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新诊断
          </button>

          {!isQaReadOnly && (
            <button
              type="button"
              disabled={isFrozen}
              onClick={() => {
                setInnerTab('bias');
                setShowCreateForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
            >
              <Database className="w-3.5 h-3.5" />
              {showCreateForm ? '收起冻结表单' : '冻结新数据集快照'}
            </button>
          )}
        </div>
      </div>

      {/* Inner Scientific Data Sub-Navigation */}
      <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md"
          role="tablist"
          aria-label="科学数据中心子模块"
        >
          <button
            type="button"
            role="tab"
            aria-selected={innerTab === 'bias'}
            onClick={() => setInnerTab('bias')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              innerTab === 'bias'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-3.5 h-3.5 text-sky-700" />
            三源偏差与基准门控
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={innerTab === 'synthetic'}
            onClick={() => setInnerTab('synthetic')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              innerTab === 'synthetic'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Atom className="w-3.5 h-3.5 text-sky-700" />
            物理合成数据流水线 ({syntheticBatches.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={innerTab === 'external'}
            onClick={() => setInnerTab('external')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              innerTab === 'external'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Globe className="w-3.5 h-3.5 text-sky-700" />
            外部数据库清洗入库 ({externalJobs.length})
          </button>
        </div>

        {onJumpToActiveExploration && (
          <button
            type="button"
            onClick={onJumpToActiveExploration}
            className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:text-sky-900 whitespace-nowrap shrink-0"
          >
            前往候选池筛选探索样本
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Create New Frozen Dataset Form */}
      {showCreateForm && !isQaReadOnly && innerTab === 'bias' && (
        <form
          onSubmit={handleFreezeSnapshot}
          className="px-5 py-4 bg-sky-50/40 border-b border-slate-200 space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                新数据集快照名称
              </label>
              <input
                type="text"
                required
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                placeholder="例如：Round 5 主动学习增强训练集"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                冻结说明与补数备注（选填）
              </label>
              <input
                type="text"
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                placeholder="记录本批次新纳入的湿实验或补采锚点范围"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked disabled className="rounded border-slate-300" />
                <span>湿实验金标准（必选）</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSynthetic}
                  onChange={(e) => setIncludeSynthetic(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>纳入物理模拟合成数据（置信 A/B 级）</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeExternal}
                  onChange={(e) => setIncludeExternal(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>纳入外部清洗专利/文献 SAR 对照集</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creating || isFrozen}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md"
              >
                <Lock className="w-3.5 h-3.5" />
                {creating ? '计算 SHA-256 并冻结中...' : '确认冻结并写入审计链'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 1: 3-Tier Provenance, Benchmark Gate & Bias Profiler */}
      {innerTab === 'bias' && (
        <>
          {!activeSnap ? (
            <div className="p-8 text-center text-xs text-slate-500">
              正在加载当前管线科学数据集诊断...
            </div>
          ) : (
            <div className="p-5 space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Left: 3-Tier Provenance Composition */}
                <div className="p-4 border border-slate-200 rounded-md space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">三层数据来源构成与溯源</h3>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      SHA-256: {activeSnap.sha256.slice(0, 12)}…
                    </span>
                  </div>

                  <div className="w-full h-2.5 bg-slate-100 rounded overflow-hidden flex">
                    <div
                      style={{ width: `${wetPct}%` }}
                      className="bg-emerald-600 h-full"
                      title={`湿实验金标准 ${wetPct}%`}
                    />
                    <div
                      style={{ width: `${synthPct}%` }}
                      className="bg-sky-600 h-full"
                      title={`物理模拟 A/B 级 ${synthPct}%`}
                    />
                    <div
                      style={{ width: `${extPct}%` }}
                      className="bg-slate-400 h-full"
                      title={`外部清洗对照 ${extPct}%`}
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                    <div>
                      <div className="text-slate-500">湿实验金标准</div>
                      <div className="font-mono tabular-nums font-semibold text-emerald-700 text-sm mt-0.5">
                        {activeSnap.sourceBreakdown.wetGoldCount}
                        <span className="text-[11px] font-normal text-slate-500 ml-1">
                          ({wetPct}%)
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">物理模拟 A/B 级</div>
                      <div className="font-mono tabular-nums font-semibold text-sky-700 text-sm mt-0.5">
                        {activeSnap.sourceBreakdown.physicsSyntheticCount}
                        <span className="text-[11px] font-normal text-slate-500 ml-1">
                          ({synthPct}%)
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">外部清洗库</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-800 text-sm mt-0.5">
                        {activeSnap.sourceBreakdown.externalCuratedCount}
                        <span className="text-[11px] font-normal text-slate-500 ml-1">
                          ({extPct}%)
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">归档失败负样本</div>
                      <div className="font-mono tabular-nums font-semibold text-amber-700 text-sm mt-0.5">
                        {activeSnap.sourceBreakdown.rejectedNegativeCount} 条
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                    <span>快照：{activeSnap.label}</span>
                    <span aria-hidden="true">·</span>
                    <span>冻结人：{activeSnap.createdBy}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{activeSnap.createdAt}</span>
                  </div>
                </div>

                {/* Right: Scaffold-Split Benchmark Gate */}
                <div className="p-4 border border-slate-200 rounded-md space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Scaffold-Split 80/20 基准评测门控
                    </h3>
                    <span
                      className={`text-xs font-semibold ${
                        activeSnap.benchmark.passedGate ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {activeSnap.benchmark.passedGate ? '● 评测达标，可发版' : '△ 建议先补数再发版'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <div className="text-slate-500">效价 RMSE</div>
                      <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
                        {activeSnap.benchmark.potencyRmse.toFixed(2)}
                        <span className="text-[11px] font-normal text-slate-500 ml-1">log</span>
                      </div>
                      <div className="text-[11px] font-mono text-emerald-700 mt-0.5">
                        基线 {activeSnap.benchmark.prevPotencyRmse.toFixed(2)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <div className="text-slate-500">ADMET MAE</div>
                      <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
                        {activeSnap.benchmark.admetMae.toFixed(2)}
                      </div>
                      <div className="text-[11px] font-mono text-emerald-700 mt-0.5">
                        基线 {activeSnap.benchmark.prevAdmetMae.toFixed(2)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <div className="text-slate-500">跨骨架 R²</div>
                      <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
                        {activeSnap.benchmark.rSquared.toFixed(2)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                        评测集 {activeSnap.benchmark.benchmarkSize} 条
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 text-xs text-slate-600 flex items-start gap-2">
                    {activeSnap.benchmark.passedGate ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    )}
                    <span>
                      切分规模（Train {activeSnap.benchmark.trainSize} / Val{' '}
                      {activeSnap.benchmark.valSize} / Benchmark{' '}
                      {activeSnap.benchmark.benchmarkSize}）· {activeSnap.benchmark.gateNote}
                    </span>
                  </div>
                </div>
              </div>

              {/* Data Bias & Blind-Spot Diagnostics */}
              <div className="border border-slate-200 rounded-md">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-semibold text-slate-900">
                      数据分布健康度与偏差诊断（Data Bias Profiler）
                    </h3>
                    {healthMeta && (
                      <span className={`text-xs font-semibold ${healthMeta.cls}`}>
                        {healthMeta.glyph} {healthMeta.label}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-600">
                    <span>母核多样性 {activeSnap.biasDiagnostic.scaffoldDiversityPct}%</span>
                    <span aria-hidden="true">·</span>
                    <span>正负样本比 {activeSnap.biasDiagnostic.positiveNegativeRatio}</span>
                    <span aria-hidden="true">·</span>
                    <span>湿实验覆盖 {activeSnap.biasDiagnostic.wetCoveragePct}%</span>
                    <span aria-hidden="true">·</span>
                    <span>高不确定度分子 {activeSnap.biasDiagnostic.highUncertaintyCount} 个</span>
                  </div>
                </div>

                {activeSnap.biasDiagnostic.issues.length === 0 ? (
                  <div className="p-4 text-xs text-emerald-700">
                    ● 当前数据集母核多样性、正负样本比例及活性区间覆盖均处于健康平衡区间。
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {activeSnap.biasDiagnostic.issues.map((issue) => {
                      const sev = SEVERITY_LABEL[issue.severity];
                      return (
                        <div
                          key={issue.id}
                          className="px-4 py-3 flex flex-col md:flex-row md:items-start justify-between gap-2 text-xs"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className={`font-semibold whitespace-nowrap ${sev.cls}`}>
                                {sev.glyph} {sev.text}
                              </span>
                              <span className="font-semibold text-slate-900">{issue.title}</span>
                            </div>
                            <p className="text-slate-600 leading-relaxed">{issue.detail}</p>
                          </div>
                          <div className="md:max-w-xs shrink-0 text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2 space-y-1.5">
                            <span className="text-slate-500 block">建议纠偏动作</span>
                            <span className="block">{issue.recommendedAction}</span>
                            <div className="flex items-center gap-3 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setSimGapDraft(issue.title);
                                  setInnerTab('synthetic');
                                }}
                                className="text-[11px] font-medium text-sky-700 hover:text-sky-900"
                              >
                                用物理合成补盲 →
                              </button>
                              <button
                                type="button"
                                onClick={() => setInnerTab('external')}
                                className="text-[11px] font-medium text-slate-700 hover:text-slate-950"
                              >
                                外部补库 →
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 2: Physics Synthetic Data Generation Pipeline */}
      {innerTab === 'synthetic' && (
        <div className="p-5 space-y-5">
          {!isQaReadOnly && (
            <form
              onSubmit={handleRunSyntheticBatch}
              className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-900">
                  针对数据缺口触发批量物理模拟数据生成（自动置信度质控后并入 Tier-2 训练集）
                </div>
                <span className="text-slate-500">支持 FEP+ / MD / 对接 / 构象采样</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-4">
                  <label className="block text-slate-600 mb-1">物理计算引擎</label>
                  <select
                    value={simMethod}
                    onChange={(e) => setSimMethod(e.target.value as PhysicsSimulationMethod)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                  >
                    {PHYSICS_METHODS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-4">
                  <label className="block text-slate-600 mb-1">定向补齐的数据缺口</label>
                  <input
                    type="text"
                    value={simGapDraft}
                    onChange={(e) => setSimGapDraft(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-slate-600 mb-1">生成样本数</label>
                  <input
                    type="number"
                    min={10}
                    max={500}
                    step={10}
                    value={simCount}
                    onChange={(e) => setSimCount(Number(e.target.value) || 50)}
                    className="w-full px-2.5 py-1.5 font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-slate-600 mb-1">置信度放行门槛</label>
                  <select
                    value={String(simThreshold)}
                    onChange={(e) => setSimThreshold(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                  >
                    <option value="0.72">≥ 0.72 (宽放行)</option>
                    <option value="0.8">≥ 0.80 (标准 A/B)</option>
                    <option value="0.88">≥ 0.88 (严控 A 级)</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-slate-500">
                  系统将自动计算构象 RMSD 与 ΔG 收敛度，仅放行达标样本并同步刷新数据集 SHA-256 与审计留痕。
                </span>
                <button
                  type="submit"
                  disabled={runningSim || isFrozen}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" />
                  {runningSim ? '批量模拟与 QC 过滤中...' : '运行物理合成流水线'}
                </button>
              </div>
            </form>
          )}

          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900">
                物理合成数据入库批次记录 ({syntheticBatches.length})
              </span>
              <span className="text-slate-500">仅展示通过置信度门控的 Tier-2 数据资产</span>
            </div>
            {syntheticBatches.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                当前管线暂无物理合成数据批次，可在上方发起定向 FEP/MD 补数。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-white border-b border-slate-200 text-slate-500">
                      <th className="py-2.5 px-4 font-medium">批次编号</th>
                      <th className="py-2.5 px-4 font-medium">计算引擎与补盲目标</th>
                      <th className="py-2.5 px-4 font-medium text-right">通过 QC / 总生成</th>
                      <th className="py-2.5 px-4 font-medium text-right">均 RMSD / ΔG</th>
                      <th className="py-2.5 px-4 font-medium">置信门槛</th>
                      <th className="py-2.5 px-4 font-medium">发起人与时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {syntheticBatches.map((b) => (
                      <tr key={b.batchId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                          {b.batchId}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{b.methodLabel}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{b.targetBiasGap}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          <span className="font-semibold text-emerald-700">+{b.passedQcCount}</span>
                          <span className="text-slate-400"> / {b.requestedCount}</span>
                          <div className="text-[11px] text-slate-500">{b.passRatePct}% 放行</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          <div>{b.meanRmsdAngstrom === null ? '—' : `${b.meanRmsdAngstrom} Å`}</div>
                          <div className="text-[11px] text-slate-500">
                            {b.meanDeltaG === null ? '排队中' : `${b.meanDeltaG} kcal/mol`}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                          ≥ {b.confidenceThreshold}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <div>{b.createdBy}</div>
                          <div className="font-mono text-[11px] text-slate-400">{b.createdAt}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: External Scientific Data ETL Ingestion Pipeline */}
      {innerTab === 'external' && (
        <div className="p-5 space-y-5">
          {!isQaReadOnly && (
            <form
              onSubmit={handleRunExternalEtl}
              className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-900">
                  外部公开/商业数据库自动抽取、InChIKey 去重、单位标准化与质控入库（Tier-3）
                </div>
                <span className="text-slate-500">ChEMBL · PatSnap · PubMed · BindingDB</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-4">
                  <label className="block text-slate-600 mb-1">外部科学数据源</label>
                  <select
                    value={extSource}
                    onChange={(e) => setExtSource(e.target.value as ExternalDataSource)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                  >
                    {EXTERNAL_SOURCES.map((src) => (
                      <option key={src.id} value={src.id}>
                        {src.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-8">
                  <label className="block text-slate-600 mb-1">检索与清洗主题（靶点 / 骨架 / 竞品专利）</label>
                  <input
                    type="text"
                    required
                    value={extTopicDraft}
                    onChange={(e) => setExtTopicDraft(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-600"
                    placeholder="例如：KRAS G12D 竞品专利弱活性对照集"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-slate-500">
                  自动执行 4 步 ETL：原始抽取 → 规范 SMILES/InChIKey 去重 → μM/nM 换算 pIC50 → 质量评分过滤入库。
                </span>
                <button
                  type="submit"
                  disabled={runningExt || isFrozen}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                >
                  <Globe className="w-3.5 h-3.5" />
                  {runningExt ? '清洗去重与入库中...' : '执行外部数据清洗入库'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-3">
            {externalJobs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-slate-200 rounded-md">
                当前管线暂无外部数据库清洗入库记录。
              </div>
            ) : (
              externalJobs.map((job) => (
                <div
                  key={job.jobId}
                  className="p-4 border border-slate-200 rounded-md space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">{job.jobId}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-medium text-sky-800">{job.sourceLabel}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-700">{job.queryTopic}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">
                      {job.createdBy} · {job.createdAt}
                    </span>
                  </div>

                  {/* 4-Stage ETL Funnel Counters */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <div className="text-slate-500">1. 原始抓取</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900 text-sm mt-0.5">
                        {job.rawFetchedCount} 条
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <div className="text-slate-500">2. InChIKey 去重后</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900 text-sm mt-0.5">
                        {job.deduplicatedCount} 条
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <div className="text-slate-500">3. 单位标准化</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900 text-sm mt-0.5">
                        {job.unitStandardizedCount} 条
                      </div>
                    </div>
                    <div className="p-2.5 bg-emerald-50/60 rounded border border-emerald-200">
                      <div className="text-emerald-800">4. 质控入库 (均分 {job.avgQualityScore})</div>
                      <div className="font-mono tabular-nums font-semibold text-emerald-700 text-sm mt-0.5">
                        +{job.qualityPassedCount} 条
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 pt-1">
                    {job.highlights.map((h, i) => (
                      <span key={i}>● {h}</span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
};

