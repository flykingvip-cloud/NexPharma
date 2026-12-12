import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  ByomAuthScheme,
  ByomPrivateModel,
  ByomProtocol,
  Modality,
  ModelTaskDomain,
  ProjectInfo,
} from '../types/discovery';
import {
  knowledgeClient,
  type OpenBotIdentity,
} from '../services/knowledgeClient';

interface ByomRegistryTabProps {
  project: ProjectInfo;
  identity: OpenBotIdentity;
  isQaReadOnly?: boolean;
  isFrozen?: boolean;
  onUpdated?: () => void;
  onNotify?: (msg: string, tone?: 'default' | 'error') => void;
}

const PROTOCOL_LABELS: Record<ByomProtocol, string> = {
  rest_json: 'REST JSON 标准推理接口',
  triton_v2: 'NVIDIA Triton v2 推理协议',
  kserve_v2: 'KServe v2 容器化推理协议',
};

const AUTH_LABELS: Record<ByomAuthScheme, string> = {
  none: '内网免鉴权 (仅限私有 VPC)',
  bearer_env: 'Bearer Token (绑定服务端环境变量)',
  api_key_header_env: '自定义 API-Key Header (绑定服务端环境变量)',
};

const HEALTH_META: Record<ByomPrivateModel['healthStatus'], { text: string; cls: string }> = {
  healthy: { text: '● 连通且契约校验通过', cls: 'text-emerald-700 font-semibold' },
  registered: { text: '○ 已登记待实网探测', cls: 'text-slate-600 font-medium' },
  unreachable: { text: '× 探测失败 / 凭据未就绪', cls: 'text-rose-700 font-semibold' },
};

const TASK_DOMAIN_LABELS: Record<ModelTaskDomain, string> = {
  potency_selectivity: '活性与靶点选择性预测 (IC50 / pIC50)',
  admet_uq_calibration: 'ADMET 全谱与不确定度校准 (UQ / hERG)',
  biologics_developability: '大分子 / ADC 可开发性评估',
  mrna_lnp_expression: 'mRNA 翻译表达与 LNP 靶向递送',
};

export const ByomRegistryTab: React.FC<ByomRegistryTabProps> = ({
  project,
  identity,
  isQaReadOnly = false,
  isFrozen = false,
  onUpdated,
  onNotify,
}) => {
  const [models, setModels] = useState<ByomPrivateModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Registration form fields (env-var name only, never raw API secret)
  const [name, setName] = useState('');
  const [vendorOrTeam, setVendorOrTeam] = useState('企业内部计算化学与 AI 平台组');
  const [taskDomain, setTaskDomain] = useState<ModelTaskDomain>('potency_selectivity');
  const [modalityScope, setModalityScope] = useState<Modality | 'multi_modal'>(
    project.modalities[0] || 'small_molecule',
  );
  const [endpointUrl, setEndpointUrl] = useState('https://');
  const [protocol, setProtocol] = useState<ByomProtocol>('rest_json');
  const [authScheme, setAuthScheme] = useState<ByomAuthScheme>('bearer_env');
  const [authEnvKey, setAuthEnvKey] = useState('BYOM_CUSTOM_MODEL_TOKEN');
  const [authHeaderName, setAuthHeaderName] = useState('X-Model-Api-Key');
  const [smilesOrSeqField, setSmilesOrSeqField] = useState('smiles');
  const [targetField, setTargetField] = useState('target_id');
  const [predictionField, setPredictionField] = useState('ic50_nm');
  const [uncertaintyField, setUncertaintyField] = useState('uncertainty');
  const [timeoutMs, setTimeoutMs] = useState(8000);

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await knowledgeClient.listByomModels(identity, project.id);
      setModels(res.models);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '加载 BYOM 私有模型纳管清单失败',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [identity, project.id, onNotify]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const mutationDisabled = isQaReadOnly || isFrozen;

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await knowledgeClient.registerByomModel(identity, {
        projectId: project.id,
        name: name.trim(),
        vendorOrTeam: vendorOrTeam.trim(),
        modalityScope,
        taskDomain,
        endpointUrl: endpointUrl.trim(),
        protocol,
        authScheme,
        authEnvKey: authScheme === 'none' ? undefined : authEnvKey.trim(),
        authHeaderName: authScheme === 'api_key_header_env' ? authHeaderName.trim() : undefined,
        smilesOrSeqField: smilesOrSeqField.trim(),
        targetField: targetField.trim(),
        predictionField: predictionField.trim(),
        uncertaintyField: uncertaintyField.trim(),
        timeoutMs,
      });
      if (!res.ok || !res.model) {
        onNotify?.(res.message || '登记私有模型端点失败', 'error');
        return;
      }
      setModels((prev) => [res.model!, ...prev]);
      setName('');
      setEndpointUrl('https://');
      setShowForm(false);
      onUpdated?.();
      onNotify?.(`已完成私有模型 ${res.model.byomId} (${res.model.name}) 登记并写入审计链`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (item: ByomPrivateModel) => {
    setTogglingId(item.byomId);
    try {
      const res = await knowledgeClient.toggleByomModel(identity, {
        byomId: item.byomId,
        projectId: project.id,
        enabled: !item.enabled,
      });
      if (!res.ok || !res.model) {
        onNotify?.(res.message || '切换私有模型启停状态失败', 'error');
        return;
      }
      setModels((prev) => prev.map((m) => (m.byomId === item.byomId ? res.model! : m)));
      onUpdated?.();
      onNotify?.(`私有模型 ${item.byomId} 已${res.model.enabled ? '启用' : '停用'}`);
    } finally {
      setTogglingId(null);
    }
  };

  const handleProbe = async (item: ByomPrivateModel) => {
    setProbingId(item.byomId);
    try {
      const res = await knowledgeClient.probeByomModel(identity, {
        byomId: item.byomId,
        projectId: project.id,
      });
      if (!res.ok || !res.model) {
        onNotify?.(res.message || '执行实网连通与契约探测失败', 'error');
        return;
      }
      setModels((prev) => prev.map((m) => (m.byomId === item.byomId ? res.model! : m)));
      onUpdated?.();
      onNotify?.(
        res.reachable
          ? `探测通过：${item.byomId} 响应 ${res.model.lastProbeLatencyMs ?? '-'} ms，契约字段校验成功`
          : res.model.lastProbeSummary,
        res.reachable ? 'default' : 'error',
      );
    } finally {
      setProbingId(null);
    }
  };

  const healthyCount = models.filter((m) => m.healthStatus === 'healthy').length;
  const enabledCount = models.filter((m) => m.enabled).length;

  return (
    <div className="space-y-6 text-xs">
      {/* Header & Security Boundary Strip */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="space-y-1">
            <div className="text-[11px] font-mono text-sky-800 font-semibold">
              PHASE 2 · BYOM 私有算法模型纳管 (REST / Triton v2 / KServe v2)
            </div>
            <h3 className="text-base font-semibold text-slate-900">
              企业自研 AI4S 模型统一纳管与实网契约探测
            </h3>
            <p className="text-xs text-slate-600 max-w-3xl">
              药企无需放弃多年积累的自研 QSAR、FEP 或大分子成药性模型。通过声明推理协议、输入/输出字段映射与服务端环境变量凭据引用，即可将内部算法安全纳管至统一评估与灰度晋升流水线；系统绝不落盘明文密钥，亦绝不伪造不可达端点的推理分值。
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadModels()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新台账
            </button>
            <button
              type="button"
              disabled={mutationDisabled}
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              {showForm ? '收起纳管表单' : '纳管私有模型端点'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <div className="text-slate-500">已纳管私有端点</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-slate-900 mt-0.5">
              {models.length}
            </div>
          </div>
          <div>
            <div className="text-slate-500">当前启用中</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-sky-800 mt-0.5">
              {enabledCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500">实网探测通过</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-emerald-700 mt-0.5">
              {healthyCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500">凭据与出网策略</div>
            <div className="text-xs font-medium text-slate-800 mt-1 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>仅环境变量绑定 · 强制 HTTPS 防 SSRF</span>
            </div>
          </div>
        </div>

        {mutationDisabled && (
          <div className="flex items-center gap-2 p-2.5 rounded border border-amber-200 bg-amber-50/70 text-amber-900">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {isFrozen
                ? '当前研发空间处于申报期合规只读冻结状态，暂停新增或修改 BYOM 模型配置。'
                : '当前角色为只读审计权限（QA 合规官），仅可核查 BYOM 模型登记与探测记录。'}
            </span>
          </div>
        )}
      </section>

      {/* Register Form */}
      {showForm && !mutationDisabled && (
        <form
          onSubmit={(e) => void handleRegister(e)}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between pb-2.5 border-b border-slate-200">
            <h4 className="text-sm font-semibold text-slate-900">
              登记企业私有 AI4S 模型推理端点
            </h4>
            <span className="text-[11px] text-slate-500">
              归属管线：{project.id}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1">
              <span className="text-slate-700 font-medium">私有模型名称 *</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：自研 KRAS 变构 FEP+ 代理模型 v2"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-700 font-medium">维护团队 / 内部来源</span>
              <input
                type="text"
                value={vendorOrTeam}
                onChange={(e) => setVendorOrTeam(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-700 font-medium">任务域</span>
              <select
                value={taskDomain}
                onChange={(e) => setTaskDomain(e.target.value as ModelTaskDomain)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
              >
                {(Object.keys(TASK_DOMAIN_LABELS) as ModelTaskDomain[]).map((k) => (
                  <option key={k} value={k}>
                    {TASK_DOMAIN_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1 md:col-span-2">
              <span className="text-slate-700 font-medium">推理服务地址 (HTTPS Endpoint URL) *</span>
              <input
                type="url"
                required
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://ai4s-vpc.pharma.internal/v1/predict"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white font-mono text-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-700 font-medium">推理协议标准</span>
              <select
                value={protocol}
                onChange={(e) => setProtocol(e.target.value as ByomProtocol)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
              >
                {(Object.keys(PROTOCOL_LABELS) as ByomProtocol[]).map((p) => (
                  <option key={p} value={p}>
                    {PROTOCOL_LABELS[p]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <label className="block space-y-1">
              <span className="text-slate-700 font-medium">适用模态</span>
              <select
                value={modalityScope}
                onChange={(e) => setModalityScope(e.target.value as Modality | 'multi_modal')}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
              >
                <option value="small_molecule">小分子 (Small Molecule)</option>
                <option value="peptide">多肽 / 大环多肽</option>
                <option value="adc">ADC 偶联药物</option>
                <option value="antibody">单抗 / 双抗生物药</option>
                <option value="mrna_lnp">mRNA / LNP 核酸</option>
                <option value="multi_modal">全模态通用</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-700 font-medium">鉴权方式（不存明文密钥）</span>
              <select
                value={authScheme}
                onChange={(e) => setAuthScheme(e.target.value as ByomAuthScheme)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
              >
                {(Object.keys(AUTH_LABELS) as ByomAuthScheme[]).map((s) => (
                  <option key={s} value={s}>
                    {AUTH_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            {authScheme !== 'none' && (
              <label className="block space-y-1">
                <span className="text-slate-700 font-medium">服务端环境变量名 *</span>
                <input
                  type="text"
                  required
                  value={authEnvKey}
                  onChange={(e) => setAuthEnvKey(e.target.value.toUpperCase())}
                  placeholder="BYOM_MY_MODEL_TOKEN"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white font-mono text-slate-900"
                />
              </label>
            )}
            {authScheme === 'api_key_header_env' ? (
              <label className="block space-y-1">
                <span className="text-slate-700 font-medium">自定义 Header 名</span>
                <input
                  type="text"
                  value={authHeaderName}
                  onChange={(e) => setAuthHeaderName(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white font-mono text-slate-900"
                />
              </label>
            ) : (
              <label className="block space-y-1">
                <span className="text-slate-700 font-medium">超时上限 (ms)</span>
                <input
                  type="number"
                  min={1500}
                  max={30000}
                  value={timeoutMs}
                  onChange={(e) => setTimeoutMs(Number(e.target.value))}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white font-mono tabular-nums text-slate-900"
                />
              </label>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-2 border-t border-slate-100">
            <label className="block space-y-1">
              <span className="text-slate-600">入参结构字段名</span>
              <input
                type="text"
                value={smilesOrSeqField}
                onChange={(e) => setSmilesOrSeqField(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono text-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">入参靶点字段名</span>
              <input
                type="text"
                value={targetField}
                onChange={(e) => setTargetField(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono text-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">出参预测值字段名</span>
              <input
                type="text"
                value={predictionField}
                onChange={(e) => setPredictionField(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono text-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">出参不确定度字段名</span>
              <input
                type="text"
                value={uncertaintyField}
                onChange={(e) => setUncertaintyField(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono text-slate-900"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40"
            >
              {submitting ? '正在校验并登记...' : '确认纳管端点'}
            </button>
          </div>
        </form>
      )}

      {/* Registered BYOM Models List */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <Server className="w-4 h-4 text-slate-600" />
            <span>已纳管私有模型清单（{models.length}）</span>
          </div>
          <span className="text-[11px] text-slate-500">
            探测返回 holdout 盲测指标时自动联动挂载为 Shadow Challenger
          </span>
        </div>

        {models.length === 0 ? (
          <div className="p-8 text-center text-slate-500">
            当前管线尚未纳管私有推理端点，点击右上角「纳管私有模型端点」登记企业内部 AI4S 服务。
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {models.map((item) => {
              const health = HEALTH_META[item.healthStatus];
              return (
                <div key={item.byomId} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span className="font-mono font-semibold text-slate-800">
                          {item.byomId}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.protocol.toUpperCase()}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.vendorOrTeam}</span>
                        <span aria-hidden="true">·</span>
                        <span className={health.cls}>{health.text}</span>
                      </div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        {item.name}
                      </h4>
                      <div className="font-mono text-[11px] text-slate-600 break-all">
                        {item.endpointUrl}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={mutationDisabled || probingId === item.byomId}
                        onClick={() => void handleProbe(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded-md disabled:opacity-40"
                      >
                        <Activity className="w-3.5 h-3.5" />
                        {probingId === item.byomId ? '探测中...' : '探测连通与契约'}
                      </button>
                      <button
                        type="button"
                        disabled={mutationDisabled || togglingId === item.byomId}
                        onClick={() => void handleToggle(item)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-40"
                      >
                        {item.enabled ? '停用接入' : '启用接入'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] bg-slate-50/70 border border-slate-200/80 rounded-md p-3">
                    <div>
                      <div className="text-slate-500">鉴权凭据绑定</div>
                      <div className="font-mono text-slate-800 mt-0.5">
                        {item.authScheme === 'none'
                          ? '无鉴权 (VPC 内网)'
                          : `${item.authEnvKey} (${item.authEnvConfigured ? '● 服务端已注入' : '○ 服务端未配置'})`}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">输入/输出 Schema 映射</div>
                      <div className="font-mono text-slate-800 mt-0.5">
                        IN: {item.inputFieldMap.smilesOrSeqField}, {item.inputFieldMap.targetField} → OUT: {item.outputFieldMap.predictionField}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">最近探测与挂载状态</div>
                      <div className="font-mono text-slate-800 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>
                          {item.lastProbeAt
                            ? `${item.lastProbeAt} (${item.lastProbeLatencyMs ?? '-'} ms)`
                            : '尚未探测'}
                        </span>
                        {item.linkedChallengerModelId && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            已挂载 {item.linkedChallengerModelId}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>{item.lastProbeSummary}</span>
                    <span className="font-mono text-slate-400">
                      登记人：{item.registeredBy} · SHA {item.sha256.slice(0, 10)}…
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
