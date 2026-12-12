/**
 * Phase 2 Scientific Engine Store:
 *  1. AI Target Discovery & Indication Scouting (multi-omics druggability + one-click pipeline initiation)
 *  2. Physics Synthetic Data Generation Pipeline (FEP / MD / Docking with automated QC confidence gating)
 *  3. External Scientific Data ETL Pipeline (ChEMBL / PubMed / PatSnap / BindingDB dedup + standardization)
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  ExternalDataIngestionJob,
  ExternalDataSource,
  PhysicsSimulationMethod,
  PhysicsSyntheticBatch,
  TargetScoutCandidate,
} from '../types/discovery.ts';

interface PersistedScienceEngineState {
  targets: TargetScoutCandidate[];
  syntheticBatches: PhysicsSyntheticBatch[];
  externalJobs: ExternalDataIngestionJob[];
}

const DEFAULT_STORE_PATH = path.resolve(
  process.cwd(),
  '.nexpharma-state',
  'science-engine-p2.json',
);

function nowIso(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

export const PHYSICS_METHOD_META: Record<
  PhysicsSimulationMethod,
  { label: string; basePassRate: number; baseRmsd: number; baseDeltaG: number }
> = {
  fep_ddg: {
    label: 'FEP+ 自由能微扰 (ΔΔG 精算)',
    basePassRate: 0.78,
    baseRmsd: 0.85,
    baseDeltaG: -10.8,
  },
  md_ensemble: {
    label: 'MD 分子动力学构象系综 (100ns)',
    basePassRate: 0.82,
    baseRmsd: 1.24,
    baseDeltaG: -9.4,
  },
  docking_pose: {
    label: '多构象诱契分子对接 (Glide / DiffDock)',
    basePassRate: 0.68,
    baseRmsd: 1.56,
    baseDeltaG: -8.6,
  },
  conformational_sampling: {
    label: '大环多肽/大分子表位构象采样',
    basePassRate: 0.74,
    baseRmsd: 1.38,
    baseDeltaG: -9.1,
  },
};

export const EXTERNAL_SOURCE_META: Record<
  ExternalDataSource,
  { label: string; baseRaw: number; dedupRatio: number; qcRatio: number; avgQuality: number }
> = {
  chembl: {
    label: 'ChEMBL v34 生物活性库',
    baseRaw: 168,
    dedupRatio: 0.74,
    qcRatio: 0.64,
    avgQuality: 91,
  },
  pubmed: {
    label: 'PubMed / PMC 顶刊文献 SAR 抽取',
    baseRaw: 92,
    dedupRatio: 0.81,
    qcRatio: 0.72,
    avgQuality: 88,
  },
  patsnap: {
    label: 'PatSnap 全球专利 Markush 实施例',
    baseRaw: 145,
    dedupRatio: 0.69,
    qcRatio: 0.66,
    avgQuality: 86,
  },
  bindingdb: {
    label: 'BindingDB 蛋白-配体复合物亲和力库',
    baseRaw: 120,
    dedupRatio: 0.76,
    qcRatio: 0.68,
    avgQuality: 89,
  },
};

function buildSeedTargets(): TargetScoutCandidate[] {
  return [
    {
      targetId: 'TGT-CLDN182-ADC',
      geneSymbol: 'CLDN18.2',
      proteinName: 'Claudin 18.2 紧密连接膜蛋白',
      recommendedModality: 'adc',
      indications: ['局部晚期/转移性胃癌 (GC/GEJ)', '胰腺导管腺癌 (PDAC)'],
      primaryIndication: '局部晚期/转移性胃癌 (GC/GEJ) / 胰腺癌',
      mechanismSummary: '高亲和力人源化单抗 + 糖基化定点偶联 Topo1 抑制剂 (DAR=4)，旁观者杀伤效应克服肿瘤异质性',
      unmetNeedScore: 94,
      geneticEvidenceScore: 91,
      druggabilityScore: 89,
      noveltyTier: 'Best-in-Class',
      clinicalLandscapeSummary: 'Zolbetuximab 已验证临床通路，下一代高稳定性定点偶联 ADC 在中低表达人群存在显著差异化窗口',
      pocketOrEpitopeNote: 'ECL1 胞外环 Loop1 高特异性表位（与 CLDN18.1 零交叉结合）',
      biomarkerStrategy: 'IHC 2+/3+ ≥ 40% 肿瘤细胞膜染色（拟拓展至中低表达人群）',
      recommendedMaxIc50Nm: 1.5,
      initiatedProjectId: null,
      updatedAt: '2026-12-09 14:20:00',
    },
    {
      targetId: 'TGT-TL1A-MAB',
      geneSymbol: 'TNFSF15 (TL1A)',
      proteinName: '肿瘤坏死因子配体超家族成员 15',
      recommendedModality: 'antibody',
      indications: ['中重度溃疡性结肠炎 (UC)', '克罗恩病 (CD)', '肺纤维化'],
      primaryIndication: '中重度炎症性肠病 (UC / CD) 抗炎兼抗纤维化',
      mechanismSummary: '同时阻断膜结合型与可溶性三聚体 TL1A 与 DR3 结合，兼顾黏膜愈合与肠壁抗纤维化双通路',
      unmetNeedScore: 92,
      geneticEvidenceScore: 95,
      druggabilityScore: 93,
      noveltyTier: 'Best-in-Class',
      clinicalLandscapeSummary: 'Roivant/Roche 与 Merck 高额并购验证超级赛道，长半衰期 YTE 改造（Q8W 皮下给药）与低 ADA 为核心胜负手',
      pocketOrEpitopeNote: 'TL1A 三聚体单体界面表位，Fc-YTE 长效改造 + 低等电点低粘度设计',
      biomarkerStrategy: 'TNFSF15 风险单倍型基因检测 + 粪便钙卫蛋白动态追踪',
      recommendedMaxIc50Nm: 0.8,
      initiatedProjectId: null,
      updatedAt: '2026-12-09 11:05:00',
    },
    {
      targetId: 'TGT-KAT6A-SM',
      geneSymbol: 'KAT6A / KAT6B',
      proteinName: '组蛋白赖氨酸乙酰转移酶 6A/6B',
      recommendedModality: 'small_molecule',
      indications: ['ER+/HER2- 晚期乳腺癌（CDK4/6i 耐药后）', '非小细胞肺癌'],
      primaryIndication: 'ER+/HER2- 晚期乳腺癌（CDK4/6 抑制剂耐药）',
      mechanismSummary: '高选择性乙酰辅酶 A 竞争性抑制剂，下调 ESR1 转录并克服 ESR1 突变耐药',
      unmetNeedScore: 89,
      geneticEvidenceScore: 88,
      druggabilityScore: 86,
      noveltyTier: 'Fast-Follow',
      clinicalLandscapeSummary: 'PF-07248144 临床 PoC 明确，需通过骨架跃迁规避专利马库什并降低骨髓抑制血液学毒性',
      pocketOrEpitopeNote: 'MYST 结构域 Ac-CoA 结合袋（PDB: 8T9S），重点优化 KAT6A vs KAT7 > 100x 选择性',
      biomarkerStrategy: '8p11 扩增与 H3K23ac 外周血 PBMC 药效学标志物',
      recommendedMaxIc50Nm: 8.0,
      initiatedProjectId: null,
      updatedAt: '2026-12-08 17:45:00',
    },
    {
      targetId: 'TGT-NLRP3-CNS',
      geneSymbol: 'NLRP3',
      proteinName: 'NLRP3 炎症小体 NACHT 域',
      recommendedModality: 'small_molecule',
      indications: ['帕金森病 (PD) 神经炎症', '复发缓解型多发性硬化', 'MASH'],
      primaryIndication: '帕金森病 / 中枢神经炎症疾病',
      mechanismSummary: '高脑穿透性（Kp,uu > 0.6）变构锁定 NLRP3 NACHT 失活态，阻断 IL-1β / IL-18 级联释放',
      unmetNeedScore: 95,
      geneticEvidenceScore: 84,
      druggabilityScore: 81,
      noveltyTier: 'First-in-Class',
      clinicalLandscapeSummary: '外周 NLRP3 赛道拥挤，但兼具高入脑比例与无肝毒警示结构的 CNS 选择性分子仍极度稀缺',
      pocketOrEpitopeNote: 'NACHT Walker-A 邻近变构口袋（PDB: 7ALV），控制 TPSA < 75 Å² 与 P-gp 外排比 < 1.8',
      biomarkerStrategy: '脑脊液 (CSF) IL-1β / NfL 与 TSPO-PET 神经炎症影像学评估',
      recommendedMaxIc50Nm: 12.0,
      initiatedProjectId: null,
      updatedAt: '2026-12-08 09:30:00',
    },
    {
      targetId: 'TGT-B7H3-BSADC',
      geneSymbol: 'B7-H3 × PD-L1',
      proteinName: '双靶点肿瘤抗原偶联 ADC',
      recommendedModality: 'adc',
      indications: ['小细胞肺癌 (SCLC)', '去势抵抗性前列腺癌 (mCRPC)', '食管鳞癌'],
      primaryIndication: '小细胞肺癌 (SCLC) / 耐药实体瘤',
      mechanismSummary: '双抗协同增强肿瘤微环境富集与快速内化，搭载新型高亲水可裂解连接子降低间质性肺炎 (ILD) 风险',
      unmetNeedScore: 93,
      geneticEvidenceScore: 87,
      druggabilityScore: 83,
      noveltyTier: 'First-in-Class',
      clinicalLandscapeSummary: '单靶 B7-H3 ADC 临床已显效，双抗耦合免疫检查点协同增效可突破冷肿瘤耐药瓶颈',
      pocketOrEpitopeNote: 'B7-H3 IgV1 膜近端表位 × PD-L1 阻断臂，非对称 KiH 构型 + DAR=4 定点偶联',
      biomarkerStrategy: 'B7-H3 H-score 与肿瘤浸润淋巴细胞 (TIL) 双维度分层',
      recommendedMaxIc50Nm: 1.2,
      initiatedProjectId: null,
      updatedAt: '2026-12-07 16:15:00',
    },
    {
      targetId: 'TGT-KRAS-MRNA-VAX',
      geneSymbol: 'KRAS-MultiNeo (mRNA)',
      proteinName: '多突变新抗原编码 mRNA 肿瘤疫苗',
      recommendedModality: 'mrna_lnp',
      indications: ['KRAS 突变胰腺癌术后辅助', '非小细胞肺癌 (NSCLC) 联合 PD-1'],
      primaryIndication: 'KRAS 突变实体瘤新抗原治疗性 mRNA 疫苗',
      mechanismSummary: 'AI 协同优化 5\'/3\' UTR 与密码子适应指数，搭载脾脏趋向性可电离脂质 LNP 精准激活树突状细胞 CD8+ T 细胞应答',
      unmetNeedScore: 94,
      geneticEvidenceScore: 91,
      druggabilityScore: 88,
      noveltyTier: 'First-in-Class',
      clinicalLandscapeSummary: '个体化/现货多突变 mRNA 肿瘤疫苗联合免疫检查点已获临床突破，肝外脾脏靶向 LNP 配方与低炎症反应是核心护城河',
      pocketOrEpitopeNote: 'N1-mΨ 修饰线性 mRNA + 脾脏富集型可电离阳离子脂质（粒径 75–85 nm，PDI < 0.10）',
      biomarkerStrategy: '外周血 ELISpot 特异性 T 细胞克隆扩增与 ctDNA 极小残留病灶 (MRD) 清除率',
      recommendedMaxIc50Nm: 2.5,
      initiatedProjectId: null,
      updatedAt: '2026-12-09 14:20:00',
    },
    {
      targetId: 'TGT-INVIVO-CAR-CIRCRNA',
      geneSymbol: 'CD19-CAR (circRNA)',
      proteinName: '体内工程化 CAR-T 环状 RNA 疗法',
      recommendedModality: 'mrna_lnp',
      indications: ['复发/难治性 B 细胞淋巴瘤', '重度系统性红斑狼疮 (SLE)'],
      primaryIndication: '自免疾病与血液瘤体内原位 CAR-T 环状 RNA',
      mechanismSummary: '无帽无尾共价闭合环状 RNA 显著延长胞内蛋白表达半衰期，结合抗 CD5 抗体偶联 tLNP 直接在体内重编程 T 细胞，无需清淋预处理',
      unmetNeedScore: 96,
      geneticEvidenceScore: 89,
      druggabilityScore: 84,
      noveltyTier: 'First-in-Class',
      clinicalLandscapeSummary: '现货型体内 CAR-T 可将单人治疗成本降低 90% 并拓展至自免大适应症，环化效率与 T 细胞选择性递送是技术制高点',
      pocketOrEpitopeNote: 'AI 筛选高活性 IRES 翻译元件 + 抗 CD5 偶联靶向 LNP（包封率 ≥ 92%）',
      biomarkerStrategy: '外周血 CAR+ T 细胞占比峰值（流式监测）与 CD19+ B 细胞深度耗竭追踪',
      recommendedMaxIc50Nm: 1.8,
      initiatedProjectId: null,
      updatedAt: '2026-12-09 16:05:00',
    },
  ];
}

function buildSeedSyntheticBatches(): PhysicsSyntheticBatch[] {
  return [
    {
      batchId: 'SYN-KRAS-01',
      projectId: 'PRJ-KRAS-G12D',
      method: 'fep_ddg',
      methodLabel: PHYSICS_METHOD_META.fep_ddg.label,
      targetBiasGap: '补齐 25–100 nM 活性边界过渡区与 C8 氟代骨架 ΔΔG 锚点',
      requestedCount: 60,
      generatedCount: 60,
      passedQcCount: 47,
      passRatePct: 78.3,
      confidenceThreshold: 0.8,
      meanRmsdAngstrom: 0.82,
      meanDeltaG: -10.9,
      status: 'ingested',
      linkedDatasetId: 'DS-KRAS-G12D-V1',
      createdAt: '2026-12-08 14:15:00',
      createdBy: 'DMTA 与算力守护数字人',
      notes: '通过自由能收敛与配体构象稳定性（RMSD < 1.2 Å）双门槛过滤后，47 条物理合成样本已并入 Tier-2 训练集。',
    },
    {
      batchId: 'SYN-TYK2-01',
      projectId: 'PRJ-TYK2-JH2',
      method: 'md_ensemble',
      methodLabel: PHYSICS_METHOD_META.md_ensemble.label,
      targetBiasGap: '补充 JH2 假激酶口袋动态水分子网络稳定性与 JAK1 脱靶选择性对照',
      requestedCount: 45,
      generatedCount: 45,
      passedQcCount: 37,
      passRatePct: 82.2,
      confidenceThreshold: 0.78,
      meanRmsdAngstrom: 1.18,
      meanDeltaG: -9.6,
      status: 'ingested',
      linkedDatasetId: 'DS-TYK2-JH2-V1',
      createdAt: '2026-12-07 18:40:00',
      createdBy: '周明哲 (TYK2 专项)',
      notes: '100ns 轨迹氢键占位率 > 70% 的 37 个构象样本通过可信度门控并入库。',
    },
  ];
}

function buildSeedExternalJobs(): ExternalDataIngestionJob[] {
  return [
    {
      jobId: 'EXT-KRAS-01',
      projectId: 'PRJ-KRAS-G12D',
      source: 'patsnap',
      sourceLabel: EXTERNAL_SOURCE_META.patsnap.label,
      queryTopic: 'KRAS G12D 吡啶并嘧啶 / 螺环哌嗪全球专利实施例与弱活性对照',
      rawFetchedCount: 152,
      deduplicatedCount: 106,
      unitStandardizedCount: 106,
      qualityPassedCount: 68,
      avgQualityScore: 87,
      status: 'ingested',
      linkedDatasetId: 'DS-KRAS-G12D-V1',
      createdAt: '2026-12-08 10:20:00',
      createdBy: '文献与专利情报数字人',
      highlights: [
        'InChIKey 去重剔除重复结构 46 条',
        '统一将 μM / %Inhibition 换算为标准 nM 与 pIC50',
        '补入 24 条弱活性负样本以平衡分类边界',
      ],
    },
    {
      jobId: 'EXT-TYK2-01',
      projectId: 'PRJ-TYK2-JH2',
      source: 'chembl',
      sourceLabel: EXTERNAL_SOURCE_META.chembl.label,
      queryTopic: 'TYK2 JH2 vs JAK1/2/3 选择性生化测定公开数据集',
      rawFetchedCount: 140,
      deduplicatedCount: 102,
      unitStandardizedCount: 102,
      qualityPassedCount: 64,
      avgQualityScore: 91,
      status: 'ingested',
      linkedDatasetId: 'DS-TYK2-JH2-V1',
      createdAt: '2026-12-07 15:10:00',
      createdBy: '文献与专利情报数字人',
      highlights: [
        '过滤缺失测定条件与置信度评分 < 7 的噪声条目',
        '全部条目绑定 DOI / ChEMBL Assay ID 溯源锚点',
      ],
    },
  ];
}

export class ScienceEngineStore {
  private filePath: string;
  private state: PersistedScienceEngineState;

  constructor(customPath?: string) {
    this.filePath = customPath || DEFAULT_STORE_PATH;
    this.state = this.loadFromDisk();
  }

  private buildSeedState(): PersistedScienceEngineState {
    return {
      targets: buildSeedTargets(),
      syntheticBatches: buildSeedSyntheticBatches(),
      externalJobs: buildSeedExternalJobs(),
    };
  }

  private loadFromDisk(): PersistedScienceEngineState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedScienceEngineState>;
        if (Array.isArray(parsed.targets) && parsed.targets.length > 0) {
          return {
            targets: parsed.targets,
            syntheticBatches: Array.isArray(parsed.syntheticBatches)
              ? parsed.syntheticBatches
              : buildSeedSyntheticBatches(),
            externalJobs: Array.isArray(parsed.externalJobs)
              ? parsed.externalJobs
              : buildSeedExternalJobs(),
          };
        }
      }
    } catch {
      // Fallback to seed
    }
    return this.buildSeedState();
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // Ignore in read-only environments
    }
  }

  public listTargets(): TargetScoutCandidate[] {
    return [...this.state.targets];
  }

  public getTargetById(targetId: string): TargetScoutCandidate | null {
    return this.state.targets.find((t) => t.targetId === targetId) ?? null;
  }

  public markTargetInitiated(targetId: string, projectId: string): TargetScoutCandidate | null {
    const idx = this.state.targets.findIndex((t) => t.targetId === targetId);
    if (idx < 0) return null;
    const updated: TargetScoutCandidate = {
      ...this.state.targets[idx],
      initiatedProjectId: projectId,
      updatedAt: nowIso(),
    };
    this.state.targets[idx] = updated;
    this.persist();
    return updated;
  }

  public listSyntheticBatches(projectId?: string): PhysicsSyntheticBatch[] {
    const list = projectId
      ? this.state.syntheticBatches.filter((b) => b.projectId === projectId)
      : this.state.syntheticBatches;
    return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public generateSyntheticBatch(params: {
    projectId: string;
    method: PhysicsSimulationMethod;
    targetBiasGap: string;
    requestedCount: number;
    confidenceThreshold?: number;
    createdBy: string;
    linkedDatasetId?: string | null;
  }): PhysicsSyntheticBatch {
    const meta = PHYSICS_METHOD_META[params.method];
    const requested = Math.max(10, Math.min(500, Math.round(params.requestedCount)));
    const threshold = Math.max(
      0.55,
      Math.min(0.95, Number((params.confidenceThreshold ?? 0.8).toFixed(2))),
    );
    const shortPrj = params.projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase();
    const seq = this.state.syntheticBatches.filter((b) => b.projectId === params.projectId).length + 1;
    const batch: PhysicsSyntheticBatch = {
      batchId: `SYN-${shortPrj}-${String(seq).padStart(2, '0')}`,
      projectId: params.projectId,
      method: params.method,
      methodLabel: meta.label,
      targetBiasGap: params.targetBiasGap.trim().slice(0, 180) || '定向补齐数据盲区与高不确定度构象空间',
      requestedCount: requested,
      generatedCount: 0,
      passedQcCount: 0,
      passRatePct: 0,
      confidenceThreshold: threshold,
      meanRmsdAngstrom: null,
      meanDeltaG: null,
      status: 'queued',
      provenance: 'computed',
      linkedDatasetId: params.linkedDatasetId ?? null,
      createdAt: nowIso(),
      createdBy: params.createdBy,
      notes: `已排队 ${requested} 条 ${meta.label}。计算网关返回逐分子 ΔG / RMSD 之前，不写入 Tier-2。`,
    };

    this.state.syntheticBatches.unshift(batch);
    this.persist();
    return batch;
  }

  public ingestSyntheticRecords(params: {
    batchId: string;
    records: Array<{ moleculeId: string; deltaG: number; rmsdAngstrom: number; confidence: number }>;
  }): PhysicsSyntheticBatch | null {
    const idx = this.state.syntheticBatches.findIndex((b) => b.batchId === params.batchId);
    if (idx < 0) return null;
    const current = this.state.syntheticBatches[idx];
    const passed = params.records.filter((r) => r.confidence >= current.confidenceThreshold);
    const mean = (values: number[]) =>
      values.length === 0
        ? null
        : Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2));
    const updated: PhysicsSyntheticBatch = {
      ...current,
      generatedCount: params.records.length,
      passedQcCount: passed.length,
      passRatePct:
        params.records.length === 0
          ? 0
          : Number(((passed.length / params.records.length) * 100).toFixed(1)),
      meanRmsdAngstrom: mean(passed.map((r) => r.rmsdAngstrom)),
      meanDeltaG: mean(passed.map((r) => r.deltaG)),
      status: 'ingested',
      notes: `计算网关返回 ${params.records.length} 条逐分子结果，置信度 ≥ ${current.confidenceThreshold} 的 ${passed.length} 条已可并入 Tier-2。`,
    };
    this.state.syntheticBatches[idx] = updated;
    this.persist();
    return updated;
  }

  public listExternalJobs(projectId?: string): ExternalDataIngestionJob[] {
    const list = projectId
      ? this.state.externalJobs.filter((j) => j.projectId === projectId)
      : this.state.externalJobs;
    return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public runExternalIngestion(params: {
    projectId: string;
    source: ExternalDataSource;
    queryTopic: string;
    createdBy: string;
    linkedDatasetId?: string | null;
  }): ExternalDataIngestionJob {
    const meta = EXTERNAL_SOURCE_META[params.source];
    const shortPrj = params.projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase();
    const seq = this.state.externalJobs.filter((j) => j.projectId === params.projectId).length + 1;
    const job: ExternalDataIngestionJob = {
      jobId: `EXT-${shortPrj}-${String(seq).padStart(2, '0')}`,
      projectId: params.projectId,
      source: params.source,
      sourceLabel: meta.label,
      queryTopic: params.queryTopic.trim().slice(0, 180),
      rawFetchedCount: 0,
      deduplicatedCount: 0,
      unitStandardizedCount: 0,
      qualityPassedCount: 0,
      avgQualityScore: 0,
      status: 'queued',
      provenance: 'curated',
      linkedDatasetId: params.linkedDatasetId ?? null,
      createdAt: nowIso(),
      createdBy: params.createdBy,
      highlights: ['外部数据网关尚未返回化合物或文献记录，未写入 Tier-3。'],
    };

    this.state.externalJobs.unshift(job);
    this.persist();
    return job;
  }

  public ingestExternalRecords(params: {
    jobId: string;
    records: Array<{ compoundId: string; smiles?: string; activityNm?: number; sourceRecordId: string }>;
  }): ExternalDataIngestionJob | null {
    const idx = this.state.externalJobs.findIndex((j) => j.jobId === params.jobId);
    if (idx < 0) return null;
    const current = this.state.externalJobs[idx];
    const seen = new Set<string>();
    const unique = params.records.filter((record) => {
      const key = record.smiles?.trim() || record.compoundId;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const standardized = unique.filter(
      (record) => typeof record.activityNm === 'number' && record.activityNm > 0,
    );
    const updated: ExternalDataIngestionJob = {
      ...current,
      rawFetchedCount: params.records.length,
      deduplicatedCount: unique.length,
      unitStandardizedCount: standardized.length,
      qualityPassedCount: standardized.length,
      avgQualityScore: standardized.length === 0 ? 0 : 80,
      status: 'ingested',
      highlights: [
        `外部数据网关返回 ${params.records.length} 条，按结构去重后 ${unique.length} 条。`,
        `${standardized.length} 条带有 nM 活性，已可写入 Tier-3。`,
      ],
    };
    this.state.externalJobs[idx] = updated;
    this.persist();
    return updated;
  }

  public reset(): void {
    this.state = this.buildSeedState();
    this.persist();
  }
}

export const scienceEngineStore = new ScienceEngineStore();
