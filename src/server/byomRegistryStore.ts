/**
 * Phase 2 BYOM (Bring Your Own Model) Private Model Registry Store.
 *
 * Allows pharma R&D teams to onboard their own proprietary/in-house AI4S inference
 * endpoints with explicit protocol, server-side env credential reference (never storing
 * raw secrets in JSON), input/output schema mapping, SSRF protection, and live dry-run
 * connectivity/schema probing.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ByomAuthScheme,
  ByomPrivateModel,
  ByomProtocol,
  Modality,
  ModelTaskDomain,
} from '../types/discovery.ts';
import { isValidModelTaskDomain } from './modelRegistryStore.ts';

interface PersistedByomState {
  models: ByomPrivateModel[];
}

const DEFAULT_STORE_PATH = path.resolve(
  process.cwd(),
  '.nexpharma-state',
  'byom-models.json',
);

const VALID_PROTOCOLS: readonly ByomProtocol[] = ['rest_json', 'triton_v2', 'kserve_v2'];
const VALID_AUTH_SCHEMES: readonly ByomAuthScheme[] = [
  'none',
  'bearer_env',
  'api_key_header_env',
];

function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function sha256Hex(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Validates BYOM endpoint URL against SSRF targets (cloud metadata, loopback, RFC1918 private networks)
 * unless NEXPHARMA_ALLOW_LOCAL_BYOM=true is explicitly set for local VPC / test gateways.
 */
export function validateByomEndpointUrl(rawUrl: string): {
  ok: true;
  normalizedUrl: string;
} | {
  ok: false;
  error: string;
  message: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 300) {
    return {
      ok: false,
      error: 'INVALID_BYOM_URL',
      message: '请填写有效的私有模型推理地址（URL）。',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'INVALID_BYOM_URL',
      message: '模型推理地址格式无效，请使用标准 https:// URL。',
    };
  }
  const allowLocal = process.env.NEXPHARMA_ALLOW_LOCAL_BYOM === 'true';
  if (parsed.protocol !== 'https:' && !(allowLocal && parsed.protocol === 'http:')) {
    return {
      ok: false,
      error: 'BYOM_HTTPS_REQUIRED',
      message: '安全策略要求私有模型接入地址必须使用 HTTPS 协议（内网测试需显式开启 NEXPHARMA_ALLOW_LOCAL_BYOM=true）。',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'BYOM_EMBEDDED_CREDS_FORBIDDEN',
      message: '禁止在 URL 中嵌入账号密码，请改用服务端环境变量名绑定凭据。',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  // Always block cloud instance metadata endpoints even if local BYOM is enabled
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.startsWith('169.254.')
  ) {
    return {
      ok: false,
      error: 'BYOM_SSRF_BLOCKED',
      message: '安全策略拦截：禁止将云元数据地址登记为 BYOM 推理端点。',
    };
  }

  if (!allowLocal) {
    const isLoopback =
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('127.');
    const isPrivateV4 =
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    const isPrivateV6 = host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80');
    if (isLoopback || isPrivateV4 || isPrivateV6) {
      return {
        ok: false,
        error: 'BYOM_SSRF_BLOCKED',
        message: '安全策略拦截：私有内网或回环地址需由运维开启 NEXPHARMA_ALLOW_LOCAL_BYOM=true 白名单后方可接入。',
      };
    }
  }

  return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}

function sanitizeEnvKey(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(trimmed)) return null;
  return trimmed;
}

function hydrateAuthConfigured(model: ByomPrivateModel): ByomPrivateModel {
  const configured =
    model.authScheme === 'none'
      ? true
      : Boolean(model.authEnvKey && process.env[model.authEnvKey]?.trim());
  return {
    ...model,
    authEnvConfigured: configured,
  };
}

function buildSeedByomModels(): ByomPrivateModel[] {
  const base: Omit<ByomPrivateModel, 'sha256'>[] = [
    {
      byomId: 'BYOM-KRAS-01',
      projectId: 'PRJ-KRAS-G12D',
      name: '企业自研 KRAS 变构口袋 GNN 活性模型',
      vendorOrTeam: '内部计算化学团队 (In-House)',
      modalityScope: 'small_molecule',
      taskDomain: 'potency_selectivity',
      endpointUrl: 'https://ai4s-vpc.example.internal/v1/kras-gnn/predict',
      protocol: 'rest_json',
      authScheme: 'bearer_env',
      authEnvKey: 'BYOM_KRAS_GNN_TOKEN',
      authHeaderName: 'Authorization',
      authEnvConfigured: false,
      inputFieldMap: {
        smilesOrSeqField: 'smiles',
        targetField: 'target_id',
      },
      outputFieldMap: {
        predictionField: 'ic50_nm',
        uncertaintyField: 'std_log10',
      },
      timeoutMs: 8000,
      enabled: true,
      healthStatus: 'registered',
      lastProbeAt: null,
      lastProbeLatencyMs: null,
      lastProbeSummary: '已登记端点与 Schema 映射；点击「探测连通与契约」验证实时推理网关。',
      linkedChallengerModelId: null,
      registeredBy: '林知行 博士',
      createdAt: '2026-12-09 11:20:00',
      updatedAt: '2026-12-09 11:20:00',
    },
    {
      byomId: 'BYOM-LNP-01',
      projectId: 'PRJ-TYK2-JH2',
      name: '私有 JAK 家族选择性多任务打分器 (Triton)',
      vendorOrTeam: '生物信息与 AI 平台组',
      modalityScope: 'small_molecule',
      taskDomain: 'admet_uq_calibration',
      endpointUrl: 'https://triton-vpc.example.internal/v2/models/jak_selectivity/infer',
      protocol: 'triton_v2',
      authScheme: 'api_key_header_env',
      authEnvKey: 'BYOM_TRITON_API_KEY',
      authHeaderName: 'X-Model-Api-Key',
      authEnvConfigured: false,
      inputFieldMap: {
        smilesOrSeqField: 'ligand_smiles',
        targetField: 'panel_id',
      },
      outputFieldMap: {
        predictionField: 'selectivity_fold',
        uncertaintyField: 'ece_sigma',
      },
      timeoutMs: 10000,
      enabled: true,
      healthStatus: 'registered',
      lastProbeAt: null,
      lastProbeLatencyMs: null,
      lastProbeSummary: '已登记 Triton v2 协议映射，待探测内网推理服务。',
      linkedChallengerModelId: null,
      registeredBy: '周明哲 (TYK2 专项)',
      createdAt: '2026-12-09 15:00:00',
      updatedAt: '2026-12-09 15:00:00',
    },
  ];
  return base.map((item) => ({ ...item, sha256: sha256Hex(item) }));
}

export class ByomRegistryStore {
  private readonly filePath: string;
  private state: PersistedByomState;

  constructor(customPath?: string) {
    this.filePath = customPath || DEFAULT_STORE_PATH;
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedByomState {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedByomState>;
        if (Array.isArray(parsed.models)) {
          return { models: parsed.models };
        }
      }
    } catch {
      // Fallback to seed
    }
    return { models: buildSeedByomModels() };
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Ignore read-only environments
    }
  }

  public listModels(projectId?: string): ByomPrivateModel[] {
    const filtered = projectId
      ? this.state.models.filter((m) => m.projectId === projectId)
      : this.state.models;
    return filtered
      .map(hydrateAuthConfigured)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public getModelById(byomId: string): ByomPrivateModel | null {
    const found = this.state.models.find((m) => m.byomId === byomId);
    return found ? hydrateAuthConfigured(found) : null;
  }

  public registerModel(params: {
    projectId: string;
    name: string;
    vendorOrTeam: string;
    modalityScope?: Modality | 'multi_modal';
    taskDomain: string;
    endpointUrl: string;
    protocol?: string;
    authScheme?: string;
    authEnvKey?: string;
    authHeaderName?: string;
    smilesOrSeqField?: string;
    targetField?: string;
    predictionField?: string;
    uncertaintyField?: string;
    timeoutMs?: number;
    registeredBy: string;
  }):
    | { ok: true; model: ByomPrivateModel }
    | { ok: false; status: number; error: string; message: string } {
    const name = params.name.trim();
    const vendorOrTeam = params.vendorOrTeam.trim() || '内部自研算法团队';
    if (!params.projectId.trim() || name.length < 2 || name.length > 100) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_BYOM_PAYLOAD',
        message: '请提供合法的管线编号与私有模型名称（2–100 字）。',
      };
    }
    if (!isValidModelTaskDomain(params.taskDomain)) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_TASK_DOMAIN',
        message: '请选择有效的 AI4S 模型任务域。',
      };
    }
    const urlCheck = validateByomEndpointUrl(params.endpointUrl);
    if (!urlCheck.ok) {
      return { ok: false, status: 400, error: urlCheck.error, message: urlCheck.message };
    }

    const protocol: ByomProtocol = VALID_PROTOCOLS.includes(params.protocol as ByomProtocol)
      ? (params.protocol as ByomProtocol)
      : 'rest_json';
    const authScheme: ByomAuthScheme = VALID_AUTH_SCHEMES.includes(
      params.authScheme as ByomAuthScheme,
    )
      ? (params.authScheme as ByomAuthScheme)
      : 'none';

    const authEnvKey = authScheme === 'none' ? null : sanitizeEnvKey(params.authEnvKey);
    if (authScheme !== 'none' && !authEnvKey) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_AUTH_ENV_KEY',
        message: '鉴权凭据请填写服务端环境变量名（如 BYOM_MY_MODEL_TOKEN，仅允许大写字母、数字与下划线），切勿直接输入明文密钥。',
      };
    }

    const authHeaderName =
      authScheme === 'bearer_env'
        ? 'Authorization'
        : authScheme === 'api_key_header_env'
          ? (params.authHeaderName?.trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 48) ||
            'X-API-Key')
          : null;

    const seq = this.state.models.filter((m) => m.projectId === params.projectId).length + 1;
    const shortPrj = params.projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase();
    const now = nowIso();
    const core: Omit<ByomPrivateModel, 'sha256'> = {
      byomId: `BYOM-${shortPrj}-${String(seq).padStart(2, '0')}`,
      projectId: params.projectId.trim(),
      name,
      vendorOrTeam: vendorOrTeam.slice(0, 80),
      modalityScope: params.modalityScope || 'small_molecule',
      taskDomain: params.taskDomain as ModelTaskDomain,
      endpointUrl: urlCheck.normalizedUrl,
      protocol,
      authScheme,
      authEnvKey,
      authHeaderName,
      authEnvConfigured:
        authScheme === 'none' ? true : Boolean(authEnvKey && process.env[authEnvKey]?.trim()),
      inputFieldMap: {
        smilesOrSeqField: (params.smilesOrSeqField?.trim() || 'smiles').slice(0, 48),
        targetField: (params.targetField?.trim() || 'target_id').slice(0, 48),
      },
      outputFieldMap: {
        predictionField: (params.predictionField?.trim() || 'ic50_nm').slice(0, 48),
        uncertaintyField: (params.uncertaintyField?.trim() || 'uncertainty').slice(0, 48),
      },
      timeoutMs: Math.max(1500, Math.min(30000, Math.round(params.timeoutMs ?? 8000))),
      enabled: true,
      healthStatus: 'registered',
      lastProbeAt: null,
      lastProbeLatencyMs: null,
      lastProbeSummary: '已完成端点登记与契约映射，尚未执行实网连通探测。',
      linkedChallengerModelId: null,
      registeredBy: params.registeredBy,
      createdAt: now,
      updatedAt: now,
    };
    const record: ByomPrivateModel = { ...core, sha256: sha256Hex(core) };
    this.state.models.unshift(record);
    this.persist();
    return { ok: true, model: hydrateAuthConfigured(record) };
  }

  public setEnabled(byomId: string, enabled: boolean): ByomPrivateModel | null {
    const idx = this.state.models.findIndex((m) => m.byomId === byomId);
    if (idx < 0) return null;
    const updated: ByomPrivateModel = {
      ...this.state.models[idx],
      enabled,
      updatedAt: nowIso(),
    };
    this.state.models[idx] = updated;
    this.persist();
    return hydrateAuthConfigured(updated);
  }

  public async probeModel(
    byomId: string,
    samplePayload: { moleculeId: string; smilesOrSeq: string; target: string },
    fetchImpl: typeof fetch = fetch,
  ): Promise<
    | {
        ok: true;
        reachable: boolean;
        model: ByomPrivateModel;
        holdoutMetrics?: {
          scaffoldSplitR2: number;
          temporalSplitRmse: number;
          eceCalibrationError: number;
        };
      }
    | { ok: false; status: number; error: string; message: string }
  > {
    const idx = this.state.models.findIndex((m) => m.byomId === byomId);
    if (idx < 0) {
      return { ok: false, status: 404, error: 'BYOM_NOT_FOUND', message: '未找到对应的私有模型端点。' };
    }
    const target = hydrateAuthConfigured(this.state.models[idx]);
    const urlCheck = validateByomEndpointUrl(target.endpointUrl);
    if (!urlCheck.ok) {
      return { ok: false, status: 400, error: urlCheck.error, message: urlCheck.message };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-NexPharma-Probe': 'byom-schema-check',
    };
    if (target.authScheme !== 'none') {
      const secretVal = target.authEnvKey ? process.env[target.authEnvKey]?.trim() : '';
      if (!secretVal) {
        const now = nowIso();
        const updated: ByomPrivateModel = {
          ...target,
          healthStatus: 'unreachable',
          lastProbeAt: now,
          lastProbeLatencyMs: 0,
          lastProbeSummary: `服务端尚未配置凭据环境变量 ${target.authEnvKey}，未发送明文请求。请在部署环境注入该变量后重试。`,
          updatedAt: now,
        };
        this.state.models[idx] = updated;
        this.persist();
        return { ok: true, reachable: false, model: hydrateAuthConfigured(updated) };
      }
      if (target.authScheme === 'bearer_env') {
        headers.Authorization = `Bearer ${secretVal}`;
      } else if (target.authScheme === 'api_key_header_env' && target.authHeaderName) {
        headers[target.authHeaderName] = secretVal;
      }
    }

    const startedAt = Date.now();
    const requestBody = {
      protocol: target.protocol,
      dryRun: true,
      moleculeId: samplePayload.moleculeId,
      [target.inputFieldMap.smilesOrSeqField]: samplePayload.smilesOrSeq,
      [target.inputFieldMap.targetField]: samplePayload.target,
    };

    try {
      const response = await fetchImpl(urlCheck.normalizedUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(Math.min(target.timeoutMs, 8000)),
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const now = nowIso();
      if (!response.ok) {
        const updated: ByomPrivateModel = {
          ...target,
          healthStatus: 'unreachable',
          lastProbeAt: now,
          lastProbeLatencyMs: latencyMs,
          lastProbeSummary: `私有端点返回 HTTP ${response.status}（${latencyMs} ms），请核查服务状态与鉴权策略。`,
          updatedAt: now,
        };
        this.state.models[idx] = updated;
        this.persist();
        return { ok: true, reachable: false, model: hydrateAuthConfigured(updated) };
      }

      const predVal = data[target.outputFieldMap.predictionField];
      const uncVal = data[target.outputFieldMap.uncertaintyField];
      const schemaMatched = typeof predVal === 'number' || typeof predVal === 'string';
      const holdoutRaw = data.holdout as Record<string, unknown> | undefined;
      const holdoutMetrics =
        holdoutRaw &&
        typeof holdoutRaw.scaffoldSplitR2 === 'number' &&
        typeof holdoutRaw.temporalSplitRmse === 'number' &&
        typeof holdoutRaw.eceCalibrationError === 'number'
          ? {
              scaffoldSplitR2: holdoutRaw.scaffoldSplitR2,
              temporalSplitRmse: holdoutRaw.temporalSplitRmse,
              eceCalibrationError: holdoutRaw.eceCalibrationError,
            }
          : undefined;

      const updated: ByomPrivateModel = {
        ...target,
        healthStatus: schemaMatched ? 'healthy' : 'unreachable',
        lastProbeAt: now,
        lastProbeLatencyMs: latencyMs,
        lastProbeSummary: schemaMatched
          ? `探测通过（HTTP ${response.status} · ${latencyMs} ms），成功解析字段 ${target.outputFieldMap.predictionField}=${String(predVal)}${uncVal !== undefined ? ` / ${target.outputFieldMap.uncertaintyField}=${String(uncVal)}` : ''}。`
          : `端点可达（HTTP ${response.status} · ${latencyMs} ms），但响应缺少映射字段 ${target.outputFieldMap.predictionField}。`,
        updatedAt: now,
      };
      this.state.models[idx] = updated;
      this.persist();
      return {
        ok: true,
        reachable: schemaMatched,
        model: hydrateAuthConfigured(updated),
        holdoutMetrics,
      };
    } catch {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const now = nowIso();
      const updated: ByomPrivateModel = {
        ...target,
        healthStatus: 'unreachable',
        lastProbeAt: now,
        lastProbeLatencyMs: latencyMs,
        lastProbeSummary: `无法连接私有模型端点（${latencyMs} ms 超时或网络不可达）；不会伪造推理分值。`,
        updatedAt: now,
      };
      this.state.models[idx] = updated;
      this.persist();
      return { ok: true, reachable: false, model: hydrateAuthConfigured(updated) };
    }
  }

  public linkChallenger(byomId: string, modelId: string): ByomPrivateModel | null {
    const idx = this.state.models.findIndex((m) => m.byomId === byomId);
    if (idx < 0) return null;
    this.state.models[idx] = {
      ...this.state.models[idx],
      linkedChallengerModelId: modelId,
      updatedAt: nowIso(),
    };
    this.persist();
    return hydrateAuthConfigured(this.state.models[idx]);
  }
}

export const byomRegistryStore = new ByomRegistryStore();
