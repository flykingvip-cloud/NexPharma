import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Layers, Plus, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import type {
  Modality,
  PlatformAssetCategory,
  PlatformAssetRecord,
  ProjectInfo,
} from '../types/discovery';
import { knowledgeClient, type OpenBotIdentity } from '../services/knowledgeClient';

interface PlatformAssetLibraryPanelProps {
  project: ProjectInfo;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onAssetAdopted?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const CATEGORY_OPTIONS: { id: 'all' | PlatformAssetCategory; label: string }[] = [
  { id: 'all', label: '全部分类' },
  { id: 'lnp_lipid', label: 'LNP 可电离脂质' },
  { id: 'utr_element', label: 'mRNA / circRNA 元件' },
  { id: 'linker_payload', label: 'ADC 连接子与载荷' },
  { id: 'privileged_scaffold', label: '优势药效母核' },
  { id: 'assay_sop', label: '测定 SOP / 细胞模型' },
  { id: 'toxicophore_rule', label: '毒理警示避坑规则' },
];

const MATURITY_LABELS: Record<PlatformAssetRecord['maturityTier'], { text: string; cls: string }> = {
  validated_platform: { text: '平台已验证', cls: 'text-emerald-700 font-semibold' },
  pilot_verified: { text: '中试/先导验证', cls: 'text-sky-800 font-medium' },
  exploratory: { text: '探索沉淀中', cls: 'text-amber-700 font-medium' },
};

const IP_LABELS: Record<PlatformAssetRecord['ipStatus'], string> = {
  proprietary_filed: '自有专利已布局',
  fto_cleared: 'FTO 核查通过',
  open_reference: '内部通用规则/参考',
};

export const PlatformAssetLibraryPanel: React.FC<PlatformAssetLibraryPanelProps> = ({
  project,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onAssetAdopted,
  onNotify,
}) => {
  const [assets, setAssets] = useState<PlatformAssetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState<'all' | PlatformAssetCategory>('all');
  const [query, setQuery] = useState('');
  const [adoptingId, setAdoptingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [newCategory, setNewCategory] = useState<PlatformAssetCategory>('lnp_lipid');
  const [modalityScope, setModalityScope] = useState<Modality | 'multi_modal'>(
    project.modalities[0] ?? 'small_molecule',
  );
  const [keySpec, setKeySpec] = useState('');
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.listPlatformAssets(identity, {
        category: category === 'all' ? undefined : category,
        query: query.trim() || undefined,
      });
      setAssets(res.assets);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载企业级平台资产库失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, category, query, onNotify]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const stats = useMemo(() => {
    const validatedCount = assets.filter((a) => a.maturityTier === 'validated_platform').length;
    const totalAdoptions = assets.reduce((sum, a) => sum + a.adoptions.length, 0);
    const adoptedInCurrent = assets.filter((a) =>
      a.adoptions.some((ad) => ad.projectId === project.id),
    ).length;
    return { total: assets.length, validatedCount, totalAdoptions, adoptedInCurrent };
  }, [assets, project.id]);

  const handleAdopt = async (asset: PlatformAssetRecord) => {
    setAdoptingId(asset.assetId);
    try {
      const res = await knowledgeClient.adoptPlatformAsset(identity, {
        assetId: asset.assetId,
        projectId: project.id,
        note: `从企业级平台资产库一键复用至管线 ${project.code}`,
      });
      if (!res.ok || !res.asset) {
        onNotify?.(res.message || '复用平台资产失败', 'error');
        return;
      }
      setAssets((prev) =>
        prev.map((item) => (item.assetId === res.asset!.assetId ? res.asset! : item)),
      );
      onAssetAdopted?.();
      onNotify?.(
        res.alreadyAdopted
          ? `${asset.assetId} 已在当前管线复用清单中`
          : `已将平台资产 ${asset.assetId}（${asset.name}）复用到 ${project.code} 并写入审计链`,
      );
    } finally {
      setAdoptingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await knowledgeClient.createPlatformAsset(identity, {
        name,
        category: newCategory,
        modalityScope,
        keySpec,
        summary,
        sourceProjectId: project.id,
      });
      if (!res.ok || !res.asset) {
        onNotify?.(res.message || '沉淀企业级平台资产失败', 'error');
        return;
      }
      setAssets((prev) => [res.asset!, ...prev]);
      setName('');
      setKeySpec('');
      setSummary('');
      setShowCreateForm(false);
      onAssetAdopted?.();
      onNotify?.(`已沉淀新的企业级跨管线平台资产 ${res.asset.assetId}（SHA-256 已存证）`);
    } finally {
      setSubmitting(false);
    }
  };

  const mutationDisabled = isQaReadOnly || isFrozen;

  return (
    <div className="space-y-6">
      {/* Header & Cross-Pipeline Summary */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>跨管线研发复用</span>
              <span aria-hidden="true">·</span>
              <span>目标管线 {project.code}</span>
            </div>
            <h2 className="text-xl font-semibold text-slate-900">
              企业级平台资产库与跨管线复用台账
            </h2>
            <p className="text-sm text-slate-600">
              沉淀经多轮验证的 LNP 可电离脂质、mRNA/circRNA 调控元件、ADC 连接子载荷、优势母核与毒理避坑规则，支持一键复用到新管线并留痕溯源。
            </p>
          </div>
          <div className="flex items-center gap-6 shrink-0 font-mono tabular-nums text-xs">
            <div>
              <div className="font-sans text-slate-500">平台组件总数</div>
              <div className="text-xl font-semibold text-slate-900 mt-0.5">{stats.total}</div>
            </div>
            <div>
              <div className="font-sans text-slate-500">平台级已验证</div>
              <div className="text-xl font-semibold text-emerald-700 mt-0.5">
                {stats.validatedCount}
              </div>
            </div>
            <div>
              <div className="font-sans text-slate-500">累计跨管线复用</div>
              <div className="text-xl font-semibold text-sky-800 mt-0.5">
                {stats.totalAdoptions} 次
              </div>
            </div>
            <div>
              <div className="font-sans text-slate-500">当前管线已采纳</div>
              <div className="text-xl font-semibold text-slate-900 mt-0.5">
                {stats.adoptedInCurrent}
              </div>
            </div>
          </div>
        </div>

        {/* Filter & Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg" role="tablist">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={category === opt.id}
                onClick={() => setCategory(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  category === opt.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="检索脂质、UTR、母核或参数..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600 w-56"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadAssets()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <button
              type="button"
              disabled={mutationDisabled}
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {showCreateForm ? '收起录入' : '沉淀新平台资产'}
            </button>
          </div>
        </div>

        {mutationDisabled && (
          <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {isFrozen
                ? '当前管线处于申报期只读锁库状态（HTTP 409），已禁止向该管线追加资产复用绑定。'
                : 'QA 合规官处于只读职责分离模式，仅可查阅平台资产清单与跨管线复用审计链。'}
            </span>
          </div>
        )}

        {/* Collapsible Create New Enterprise Asset Form */}
        {showCreateForm && !mutationDisabled && (
          <form
            onSubmit={handleCreate}
            className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900">
                从管线 {project.code} 提炼并沉淀跨管线可复用资产
              </span>
              <span className="text-slate-500">提交后自动生成 SHA-256 指纹并供全企业管线检索复用</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label htmlFor="pas-name" className="block text-slate-700 font-medium mb-1">
                  资产名称
                </label>
                <input
                  id="pas-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="如：NX-LNP-LYO3 冻干保护脂质体系"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                />
              </div>
              <div>
                <label htmlFor="pas-cat" className="block text-slate-700 font-medium mb-1">
                  资产类别
                </label>
                <select
                  id="pas-cat"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as PlatformAssetCategory)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                >
                  {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="pas-mod" className="block text-slate-700 font-medium mb-1">
                  适用模态
                </label>
                <select
                  id="pas-mod"
                  value={modalityScope}
                  onChange={(e) => setModalityScope(e.target.value as Modality | 'multi_modal')}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                >
                  <option value="mrna_lnp">mRNA / LNP 核酸</option>
                  <option value="small_molecule">小分子</option>
                  <option value="adc">ADC 偶联药物</option>
                  <option value="antibody">单抗 / 双抗</option>
                  <option value="peptide">多肽 / 大环多肽</option>
                  <option value="multi_modal">跨模态通用</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="pas-spec" className="block text-slate-700 font-medium mb-1">
                  核心技术指标 (Key Spec)
                </label>
                <input
                  id="pas-spec"
                  required
                  value={keySpec}
                  onChange={(e) => setKeySpec(e.target.value)}
                  placeholder="如：粒径 80 nm · 2–8°C 稳定 6 个月 · 包封率 ≥ 92%"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                />
              </div>
              <div>
                <label htmlFor="pas-summary" className="block text-slate-700 font-medium mb-1">
                  跨管线复用价值与边界说明
                </label>
                <input
                  id="pas-summary"
                  required
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="说明适用场景、已验证证据与 IP 边界..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40"
              >
                {submitting ? '正在存证入库...' : '确认沉淀至企业资产库'}
              </button>
            </div>
          </form>
        )}

        {/* Asset Registry Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-3">平台资产与技术摘要</th>
                <th className="py-2.5 px-3">分类与 IP 状态</th>
                <th className="py-2.5 px-3">关键实测规格</th>
                <th className="py-2.5 px-3">跨管线复用记录</th>
                <th className="py-2.5 px-3 text-right">复用操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {assets.map((asset) => {
                const mat = MATURITY_LABELS[asset.maturityTier];
                const isAdoptedHere = asset.adoptions.some((a) => a.projectId === project.id);
                return (
                  <tr key={asset.assetId} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3 px-3 max-w-md">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                        <span className="font-semibold text-slate-800">{asset.assetId}</span>
                        <span aria-hidden="true">·</span>
                        <span className={mat.cls}>{mat.text}</span>
                        <span aria-hidden="true">·</span>
                        <span>来源 {asset.sourceProjectId}</span>
                      </div>
                      <div className="font-semibold text-slate-900 mt-0.5 text-sm">
                        {asset.name}
                      </div>
                      <p className="text-slate-600 mt-1 leading-relaxed">{asset.summary}</p>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-medium text-slate-800">{asset.categoryLabel}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {IP_LABELS[asset.ipStatus]} · {asset.owner}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-800 max-w-xs">
                      {asset.keySpec}
                    </td>
                    <td className="py-3 px-3 text-[11px]">
                      <div className="font-mono font-semibold text-slate-800">
                        已复用 {asset.adoptions.length} 条管线
                      </div>
                      {asset.adoptions.length > 0 ? (
                        <div className="text-slate-500 mt-0.5">
                          {asset.adoptions.map((ad) => ad.projectId).join(' · ')}
                        </div>
                      ) : (
                        <div className="text-slate-400 mt-0.5">待其他管线一键引入</div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {isAdoptedHere ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <Check className="w-3.5 h-3.5" />
                          已在 {project.code} 启用
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={mutationDisabled || adoptingId === asset.assetId}
                          onClick={() => void handleAdopt(asset)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded-md disabled:opacity-40 whitespace-nowrap"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          {adoptingId === asset.assetId ? '绑定中...' : `复用到 ${project.code}`}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {assets.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    当前筛选条件下暂无平台资产。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
