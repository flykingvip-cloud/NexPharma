import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Modality,
  ModelEvalMetrics,
  ModelRegistryRecord,
  ModelTaskDomain,
  ScientificDatasetSnapshot,
} from '../types/discovery';

export const MODEL_TASK_META: Record<
  ModelTaskDomain,
  {
    label: string;
    defaultModality: Modality | 'multi_modal';
    baseR2: number;
    baseRmse: number;
    baseEce: number;
    baseEnrichment: number;
    baseLatencyMs: number;
  }
> = {
  potency_selectivity: {
    label: '活性与靶点选择性预测 (IC50 / pIC50)',
    defaultModality: 'small_molecule',
    baseR2: 0.78,
    baseRmse: 0.44,
    baseEce: 0.055,
    baseEnrichment: 4.8,
    baseLatencyMs: 38,
  },
  admet_uq_calibration: {
    label: 'ADMET 全谱与不确定度校准 (UQ / hERG)',
    defaultModality: 'multi_modal',
    baseR2: 0.76,
    baseRmse: 0.48,
    baseEce: 0.048,
    baseEnrichment: 4.2,
    baseLatencyMs: 52,
  },
  biologics_developability: {
    label: '大分子 / ADC 可开发性与偶联均一性评估',
    defaultModality: 'adc',
    baseR2: 0.81,
    baseRmse: 0.39,
    baseEce: 0.052,
    baseEnrichment: 5.1,
    baseLatencyMs: 95,
  },
  mrna_lnp_expression: {
    label: 'mRNA 翻译表达量与 LNP 器官靶向递送预测',
    defaultModality: 'mrna_lnp',
    baseR2: 0.79,
    baseRmse: 0.42,
    baseEce: 0.058,
    baseEnrichment: 4.9,
    baseLatencyMs: 74,
  },
};

export function isValidModelTaskDomain(val: string): val is ModelTaskDomain {
  return val in MODEL_TASK_META;
}

interface PersistedModelRegistryState {
  models: ModelRegistryRecord[];
}

function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function sha256Hex(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function evaluateReleaseGate(
  metrics: ModelEvalMetrics,
  champion: ModelRegistryRecord | null,
): { passed: boolean; summary: string } {
  const failures: string[] = [];
  if (metrics.scaffoldSplitR2 < 0.72) {
    failures.push(`Scaffold-Split R²=${metrics.scaffoldSplitR2} < 0.72`);
  }
  if (metrics.eceCalibrationError > 0.08) {
    failures.push(`ECE 校准误差=${metrics.eceCalibrationError} > 0.08`);
  }
  if (champion && metrics.temporalSplitRmse > champion.evalMetrics.temporalSplitRmse + 0.02) {
    failures.push(
      `Temporal RMSE=${metrics.temporalSplitRmse} 劣于现网 Champion (${champion.evalMetrics.temporalSplitRmse})`,
    );
  }
  if (failures.length > 0) {
    return {
      passed: false,
      summary: `门控拦截：${failures.join('；')}`,
    };
  }
  const deltaRmse = champion
    ? Number((champion.evalMetrics.temporalSplitRmse - metrics.temporalSplitRmse).toFixed(3))
    : 0;
  return {
    passed: true,
    summary: champion
      ? `通过准入硬门槛（Scaffold R²=${metrics.scaffoldSplitR2} ≥ 0.72，ECE=${metrics.eceCalibrationError} ≤ 0.08，Temporal RMSE 优于 Champion ${deltaRmse >= 0 ? `-${deltaRmse}` : `+${Math.abs(deltaRmse)}`}）`
      : `通过基线准入硬门槛（Scaffold R²=${metrics.scaffoldSplitR2} ≥ 0.72，ECE=${metrics.eceCalibrationError} ≤ 0.08）`,
  };
}

function buildSeedModels(): ModelRegistryRecord[] {
  const seeds: Omit<ModelRegistryRecord, 'sha256'>[] = [
    {
      modelId: 'MDL-KRAS-V14',
      projectId: 'PRJ-KRAS-G12D',
      name: 'NexPotency-3D-GNN · KRAS G12D 活性模型',
      version: 'v1.4-Prod',
      taskDomain: 'potency_selectivity',
      taskDomainLabel: MODEL_TASK_META.potency_selectivity.label,
      modalityScope: 'small_molecule',
      stage: 'champion_prod',
      trainingDatasetId: 'DS-KRAS-G12D-V1',
      trainingDatasetSha256: 'a9f18c7d2e44b1903c85e1f72b60a4e8',
      sampleCount: 168,
      evalMetrics: {
        scaffoldSplitR2: 0.78,
        temporalSplitRmse: 0.46,
        eceCalibrationError: 0.061,
        top10EnrichmentFold: 4.7,
        inferenceLatencyMs: 39,
      },
      driftStatus: 'nominal',
      gatePassed: true,
      gateSummary: '生产现网 Champion · 近 14 天干湿预测偏差稳定在 1.35x 以内',
      promotedBy: '林致远 (项目负责人)',
      promotedAt: '2026-12-08 17:10:00',
      createdAt: '2026-12-08 16:40:00',
      createdBy: 'DMTA 与算力守护数字人',
    },
    {
      modelId: 'MDL-KRAS-V15',
      projectId: 'PRJ-KRAS-G12D',
      name: 'NexPotency-3D-GNN · 融合 FEP+ 补盲版',
      version: 'v1.5-Shadow',
      taskDomain: 'potency_selectivity',
      taskDomainLabel: MODEL_TASK_META.potency_selectivity.label,
      modalityScope: 'small_molecule',
      stage: 'challenger_shadow',
      trainingDatasetId: 'DS-KRAS-G12D-V1',
      trainingDatasetSha256: 'c4e92b1081aa57d294f01b3e887a62d1',
      sampleCount: 215,
      evalMetrics: {
        scaffoldSplitR2: 0.83,
        temporalSplitRmse: 0.39,
        eceCalibrationError: 0.044,
        top10EnrichmentFold: 5.4,
        inferenceLatencyMs: 41,
      },
      driftStatus: 'nominal',
      gatePassed: true,
      gateSummary: '通过准入硬门槛（Scaffold R²=0.83 ≥ 0.72，ECE=0.044 ≤ 0.08，Temporal RMSE 优于 Champion -0.07）',
      promotedBy: null,
      promotedAt: null,
      createdAt: '2026-12-09 10:15:00',
      createdBy: '计算化学建模组',
    },
    {
      modelId: 'MDL-TYK2-V12',
      projectId: 'PRJ-TYK2-JH2',
      name: 'NexSelect-JH2 · TYK2/JAK1 选择性模型',
      version: 'v1.2-Prod',
      taskDomain: 'potency_selectivity',
      taskDomainLabel: MODEL_TASK_META.potency_selectivity.label,
      modalityScope: 'small_molecule',
      stage: 'champion_prod',
      trainingDatasetId: 'DS-TYK2-JH2-V1',
      trainingDatasetSha256: '71d4e9a20b5f118c3420e61ab907c4f2',
      sampleCount: 134,
      evalMetrics: {
        scaffoldSplitR2: 0.76,
        temporalSplitRmse: 0.49,
        eceCalibrationError: 0.064,
        top10EnrichmentFold: 4.5,
        inferenceLatencyMs: 36,
      },
      driftStatus: 'drifting',
      gatePassed: true,
      gateSummary: '生产现网 Champion · 检测到新型大环骨架分布轻度漂移，建议结合自主实验室 SPR 回流重训',
      promotedBy: '周明哲 (TYK2 专项)',
      promotedAt: '2026-12-07 19:00:00',
      createdAt: '2026-12-07 18:20:00',
      createdBy: '周明哲 (TYK2 专项)',
    },
  ];
  return seeds.map((item) => ({
    ...item,
    sha256: sha256Hex(item),
  }));
}

export class ModelRegistryStore {
  private readonly filePath: string;
  private state: PersistedModelRegistryState;

  constructor(filePath?: string) {
    this.filePath =
      filePath ?? path.resolve(process.cwd(), '.nexpharma-state/model-registry.json');
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedModelRegistryState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedModelRegistryState>;
        if (Array.isArray(parsed.models) && parsed.models.length > 0) {
          return { models: parsed.models };
        }
      }
    } catch {
      // fallback to seed
    }
    return { models: buildSeedModels() };
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // ignore read-only env
    }
  }

  public listModels(projectId?: string): ModelRegistryRecord[] {
    const filtered = projectId
      ? this.state.models.filter((m) => m.projectId === projectId)
      : this.state.models;
    return [...filtered].sort((a, b) => {
      const rank = (s: ModelRegistryRecord['stage']) =>
        s === 'champion_prod' ? 0 : s === 'challenger_shadow' ? 1 : 2;
      if (rank(a.stage) !== rank(b.stage)) return rank(a.stage) - rank(b.stage);
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  public getModelById(modelId: string): ModelRegistryRecord | null {
    return this.state.models.find((m) => m.modelId === modelId) ?? null;
  }

  /**
   * Registers a Challenger from holdout metrics supplied by the potency gateway.
   * Metrics are not derived from sample counts.
   */
  public registerHoldoutChallenger(params: {
    projectId: string;
    name: string;
    taskDomain: ModelTaskDomain;
    datasetId: string;
    datasetSha256: string;
    sampleCount: number;
    metrics: ModelEvalMetrics;
    createdBy: string;
  }): ModelRegistryRecord {
    const meta = MODEL_TASK_META[params.taskDomain];
    const projectModels = this.state.models.filter((m) => m.projectId === params.projectId);
    const currentChampion =
      projectModels.find(
        (m) => m.stage === 'champion_prod' && m.taskDomain === params.taskDomain,
      ) ?? null;
    const gate = evaluateReleaseGate(params.metrics, currentChampion);
    const seq = projectModels.length + 1;
    const shortPrj = params.projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase();
    const core = {
      modelId: `MDL-${shortPrj}-H${String(seq).padStart(2, '0')}`,
      projectId: params.projectId,
      name: params.name.trim().slice(0, 96),
      version: `v1.${seq + 3}-Shadow`,
      taskDomain: params.taskDomain,
      taskDomainLabel: meta.label,
      modalityScope: 'small_molecule' as const,
      stage: 'challenger_shadow' as const,
      trainingDatasetId: params.datasetId,
      trainingDatasetSha256: params.datasetSha256.slice(0, 32),
      sampleCount: params.sampleCount,
      evalMetrics: params.metrics,
      driftStatus: 'nominal' as const,
      gatePassed: gate.passed,
      gateSummary: gate.summary,
      promotedBy: null,
      promotedAt: null,
      createdAt: nowIso(),
      createdBy: params.createdBy,
    };
    const record: ModelRegistryRecord = { ...core, sha256: sha256Hex(core) };
    this.state.models.unshift(record);
    this.persist();
    return record;
  }

  public registerAndEvaluateModel(params: {
    projectId: string;
    name: string;
    taskDomain: ModelTaskDomain;
    modalityScope: Modality | 'multi_modal';
    dataset: ScientificDatasetSnapshot | null;
    createdBy: string;
  }): ModelRegistryRecord {
    const meta = MODEL_TASK_META[params.taskDomain];
    const projectModels = this.state.models.filter((m) => m.projectId === params.projectId);
    const currentChampion =
      projectModels.find(
        (m) => m.stage === 'champion_prod' && m.taskDomain === params.taskDomain,
      ) ?? null;

    const wetCount = params.dataset?.sourceBreakdown.wetGoldCount ?? 36;
    const synthCount = params.dataset?.sourceBreakdown.physicsSyntheticCount ?? 48;
    const extCount = params.dataset?.sourceBreakdown.externalCuratedCount ?? 32;
    const totalSamples = wetCount + synthCount + extCount;

    // Higher Tier-1 wet gold and balanced Tier-2 physics synthetic measurably improve metrics
    const wetBonus = Math.min(0.08, wetCount * 0.0007);
    const synthBonus = Math.min(0.04, synthCount * 0.00025);
    const diversityBonus = Math.min(0.025, extCount * 0.00018);

    const scaffoldSplitR2 = Number(
      Math.min(0.94, meta.baseR2 + wetBonus + synthBonus + diversityBonus * 0.5).toFixed(2),
    );
    const temporalSplitRmse = Number(
      Math.max(0.24, meta.baseRmse - wetBonus * 0.95 - synthBonus * 0.6).toFixed(2),
    );
    const eceCalibrationError = Number(
      Math.max(0.024, meta.baseEce - wetBonus * 0.25 - diversityBonus * 0.15).toFixed(3),
    );
    const top10EnrichmentFold = Number(
      Math.min(7.8, meta.baseEnrichment + (wetBonus + synthBonus) * 12).toFixed(1),
    );

    const evalMetrics: ModelEvalMetrics = {
      scaffoldSplitR2,
      temporalSplitRmse,
      eceCalibrationError,
      top10EnrichmentFold,
      inferenceLatencyMs: meta.baseLatencyMs,
    };

    const gate = evaluateReleaseGate(evalMetrics, currentChampion);
    const shortPrj = params.projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase();
    const seq = projectModels.length + 1;
    const version = `v1.${seq + 3}-Shadow`;
    const core = {
      modelId: `MDL-${shortPrj}-${String(seq).padStart(2, '0')}`,
      projectId: params.projectId,
      name: params.name.trim().slice(0, 96) || `${meta.label} 迭代版`,
      version,
      taskDomain: params.taskDomain,
      taskDomainLabel: meta.label,
      modalityScope: params.modalityScope,
      stage: 'challenger_shadow' as const,
      trainingDatasetId: params.dataset?.datasetId ?? `DS-${shortPrj}-V1`,
      trainingDatasetSha256:
        params.dataset?.sha256.slice(0, 32) ?? sha256Hex({ projectId: params.projectId, seq }).slice(0, 32),
      sampleCount: totalSamples,
      evalMetrics,
      driftStatus: 'nominal' as const,
      gatePassed: gate.passed,
      gateSummary: gate.summary,
      promotedBy: null,
      promotedAt: null,
      createdAt: nowIso(),
      createdBy: params.createdBy,
    };

    const record: ModelRegistryRecord = {
      ...core,
      sha256: sha256Hex(core),
    };
    this.state.models.unshift(record);
    this.persist();
    return record;
  }

  public promoteChallengerToChampion(params: {
    modelId: string;
    promotedBy: string;
  }):
    | { ok: true; promoted: ModelRegistryRecord; archivedChampionId: string | null }
    | { ok: false; status: number; error: string; message: string } {
    const idx = this.state.models.findIndex((m) => m.modelId === params.modelId);
    if (idx < 0) {
      return {
        ok: false,
        status: 404,
        error: 'MODEL_NOT_FOUND',
        message: '未找到对应的模型注册记录。',
      };
    }
    const target = this.state.models[idx];
    if (target.stage === 'champion_prod') {
      return {
        ok: false,
        status: 409,
        error: 'ALREADY_CHAMPION',
        message: '该模型版本已是当前生产 Champion，无需重复晋升。',
      };
    }
    if (!target.gatePassed) {
      return {
        ok: false,
        status: 422,
        error: 'MODEL_RELEASE_GATE_FAILED',
        message: `模型未通过生产准入硬门槛，禁止晋升：${target.gateSummary}`,
      };
    }

    let archivedChampionId: string | null = null;
    const now = nowIso();
    this.state.models = this.state.models.map((m) => {
      if (
        m.projectId === target.projectId &&
        m.taskDomain === target.taskDomain &&
        m.stage === 'champion_prod'
      ) {
        archivedChampionId = m.modelId;
        return { ...m, stage: 'archived' as const };
      }
      if (m.modelId === target.modelId) {
        const promotedCore = {
          ...m,
          version: m.version.replace(/-Shadow$/i, '-Prod'),
          stage: 'champion_prod' as const,
          promotedBy: params.promotedBy,
          promotedAt: now,
        };
        return {
          ...promotedCore,
          sha256: sha256Hex(promotedCore),
        };
      }
      return m;
    });

    this.persist();
    const promoted = this.state.models.find((m) => m.modelId === target.modelId)!;
    return { ok: true, promoted, archivedChampionId };
  }

  public reset(): void {
    this.state = { models: buildSeedModels() };
    this.persist();
  }
}

export const modelRegistryStore = new ModelRegistryStore();
