/**
 * Phase 3 Enterprise Platform Asset Library & Population Coverage / Personalized Fast-Track Store.
 *
 * 1. Cross-Pipeline Enterprise Platform Asset Library:
 *    - Reusable validated platform modules (LNP ionizable lipids, mRNA/circRNA UTR/IRES elements,
 *      ADC linkers/payloads, privileged scaffolds, assay SOPs, toxicophore exclusion rules).
 *    - Tracks one-click cross-pipeline adoption lineage with SHA-256 checksums.
 *
 * 2. Population Coverage & Personalized Fast-Track (N-of-1 / Companion-Dx / Neoantigen):
 *    - Computes transparent mathematical cohort union coverage 1 - Π(1 - p_i) and required screening N.
 *    - Tracks individualized fast-track cases across 5 timed milestones (NGS -> Design -> GMP Micro-Batch -> Rapid QC -> Dosing).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Modality,
  PersonalizedTrackCase,
  PersonalizedTrackStage,
  PlatformAssetCategory,
  PlatformAssetMaturity,
  PlatformAssetRecord,
  PopulationSubgroupMarker,
} from '../types/discovery.ts';

interface PersistedPhase3PlatformState {
  assets: PlatformAssetRecord[];
  personalizedCases: PersonalizedTrackCase[];
}

const DEFAULT_STORE_PATH = path.resolve(
  process.cwd(),
  '.nexpharma-state',
  'platform-assets-p3.json',
);

export const ASSET_CATEGORY_LABELS: Record<PlatformAssetCategory, string> = {
  lnp_lipid: 'LNP 可电离脂质配方',
  utr_element: 'mRNA / circRNA 调控元件',
  linker_payload: 'ADC 连接子与载荷模块',
  privileged_scaffold: '优势药效母核与骨架库',
  assay_sop: '标准测定 SOP 与细胞模型',
  toxicophore_rule: '毒理警示与避坑规则',
};

export const PERSONALIZED_STAGE_ORDER: readonly PersonalizedTrackStage[] = [
  'ngs_sequencing',
  'neoantigen_design',
  'gmp_micro_batch',
  'rapid_release_qc',
  'patient_dosing',
];

export const PERSONALIZED_STAGE_LABELS: Record<PersonalizedTrackStage, string> = {
  ngs_sequencing: '1. 患者肿瘤测序与 HLA 分型',
  neoantigen_design: '2. 个体化序列/表位 AI 设计',
  gmp_micro_batch: '3. 小批量定制 GMP 制备',
  rapid_release_qc: '4. 快速放行质检 (Rapid QC)',
  patient_dosing: '5. 临床中心冷链放行与给药',
};

function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function sha256Hex(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function computePopulationUnionCoverage(
  markers: PopulationSubgroupMarker[],
  targetEnrolledN: number,
): {
  selectedCount: number;
  combinedCoveragePct: number;
  estimatedScreenPoolN: number;
  screenFailureRatePct: number;
} {
  const active = markers.filter(
    (m) => m.included && Number.isFinite(m.prevalencePct) && m.prevalencePct > 0,
  );
  if (active.length === 0) {
    return {
      selectedCount: 0,
      combinedCoveragePct: 0,
      estimatedScreenPoolN: 0,
      screenFailureRatePct: 100,
    };
  }
  // Independent allele/marker union probability: P(union) = 1 - Π(1 - p_i)
  let complement = 1;
  for (const m of active) {
    const p = Math.max(0, Math.min(0.99, m.prevalencePct / 100));
    complement *= 1 - p;
  }
  const combinedCoveragePct = Number(((1 - complement) * 100).toFixed(1));
  const safeN = Math.max(6, Math.min(2000, Math.round(targetEnrolledN)));
  const estimatedScreenPoolN =
    combinedCoveragePct > 0 ? Math.ceil(safeN / (combinedCoveragePct / 100)) : 0;
  const screenFailureRatePct = Number(Math.max(0, 100 - combinedCoveragePct).toFixed(1));
  return {
    selectedCount: active.length,
    combinedCoveragePct,
    estimatedScreenPoolN,
    screenFailureRatePct,
  };
}

export function getDefaultPopulationMarkers(modality: Modality): PopulationSubgroupMarker[] {
  if (modality === 'mrna_lnp') {
    return [
      { markerId: 'HLA-A1101', label: 'HLA-A*11:01（东亚高频等位基因）', region: 'CN', prevalencePct: 38.5, included: true },
      { markerId: 'HLA-A0201', label: 'HLA-A*02:01（全球通用等位基因）', region: 'Global', prevalencePct: 31.2, included: true },
      { markerId: 'HLA-A2402', label: 'HLA-A*24:02（亚太常见等位基因）', region: 'CN', prevalencePct: 26.8, included: true },
      { markerId: 'HLA-A0301', label: 'HLA-A*03:01（欧美补充等位基因）', region: 'Global', prevalencePct: 18.4, included: false },
    ];
  }
  if (modality === 'adc' || modality === 'antibody') {
    return [
      { markerId: 'IHC-3P', label: '靶抗原高表达 (IHC 3+)', region: 'Global', prevalencePct: 24.0, included: true },
      { markerId: 'IHC-2P', label: '靶抗原中表达 (IHC 2+ ≥40%)', region: 'CN', prevalencePct: 28.5, included: true },
      { markerId: 'IHC-LOW', label: '低表达旁观者拓展人群 (IHC 1+)', region: 'Global', prevalencePct: 22.0, included: false },
    ];
  }
  return [
    { markerId: 'KRAS-G12D', label: 'KRAS G12D 驱动突变（胰腺癌/结直肠癌）', region: 'CN', prevalencePct: 34.0, included: true },
    { markerId: 'KRAS-G12V', label: 'KRAS G12V 交叉敏感亚群', region: 'Global', prevalencePct: 21.5, included: true },
    { markerId: 'COMUT-TP53', label: 'TP53 共突变耐药分层亚群', region: 'Global', prevalencePct: 19.0, included: false },
  ];
}

function buildSeedAssets(): PlatformAssetRecord[] {
  const base: Omit<PlatformAssetRecord, 'sha256'>[] = [
    {
      assetId: 'PAS-LNP-01',
      name: 'NX-LNP-SP08 脾脏趋向性可电离脂质递送系统',
      category: 'lnp_lipid',
      categoryLabel: ASSET_CATEGORY_LABELS.lnp_lipid,
      modalityScope: 'mrna_lnp',
      maturityTier: 'validated_platform',
      keySpec: '粒径 76 nm · PDI 0.08 · 包封率 94.2% · 脾/肝表达比 8.2x',
      ipStatus: 'proprietary_filed',
      sourceProjectId: 'PRJ-KRAS-G12D',
      summary: '含可降解酯键支链尾链的可电离阳离子脂质，已完成啮齿类与 NHP 肝外递送验证，可直接复用于肿瘤新抗原 mRNA 与体内 CAR-T 管线。',
      adoptions: [
        {
          projectId: 'PRJ-KRAS-G12D',
          adoptedBy: '林知行 博士',
          adoptedAt: '2026-12-08 10:00:00',
          note: '作为核酸联合拓展备选递送载体归档',
        },
      ],
      owner: '制剂与递送平台组',
      createdAt: '2026-12-05 09:30:00',
      updatedAt: '2026-12-08 10:00:00',
    },
    {
      assetId: 'PAS-UTR-02',
      name: 'IRES-NX3 / 5\'UTR-NX09 高表达长效翻译元件组',
      category: 'utr_element',
      categoryLabel: ASSET_CATEGORY_LABELS.utr_element,
      modalityScope: 'mrna_lnp',
      maturityTier: 'validated_platform',
      keySpec: 'MFE -382 kcal/mol · CAI 0.92 · 表达半衰期提升 2.4x',
      ipStatus: 'proprietary_filed',
      sourceProjectId: 'PRJ-KRAS-G12D',
      summary: '跨抗原通用的低免疫原性 UTR 与环状 RNA IRES 翻译元件库，经体外树突状细胞表达曲线验证，减少重复序列摸索周期。',
      adoptions: [],
      owner: 'RNA 序列工程组',
      createdAt: '2026-12-06 14:20:00',
      updatedAt: '2026-12-06 14:20:00',
    },
    {
      assetId: 'PAS-LNK-03',
      name: 'NX-LNK-HC4 高亲水可裂解连接子-Topo1 载荷平台',
      category: 'linker_payload',
      categoryLabel: ASSET_CATEGORY_LABELS.linker_payload,
      modalityScope: 'adc',
      maturityTier: 'pilot_verified',
      keySpec: 'DAR 4.0 定点偶联 · SEC 聚体 1.1% · 血浆 7d 游离载荷 < 0.8%',
      ipStatus: 'fto_cleared',
      sourceProjectId: 'PRJ-KRAS-G12D',
      summary: '聚肌氨酸亲水修饰连接子组合，兼容多种实体瘤单抗/双抗骨架，降低非特异性游离毒素释放与 ILD 风险。',
      adoptions: [],
      owner: '生物偶联与大分子平台组',
      createdAt: '2026-12-07 11:15:00',
      updatedAt: '2026-12-07 11:15:00',
    },
    {
      assetId: 'PAS-SCF-04',
      name: 'SCF-PYR-08 吡啶并嘧啶螺环刚性母核库（低 hERG）',
      category: 'privileged_scaffold',
      categoryLabel: ASSET_CATEGORY_LABELS.privileged_scaffold,
      modalityScope: 'small_molecule',
      maturityTier: 'validated_platform',
      keySpec: 'hERG IC50 > 30 μM · LogD 2.6 · CYP3A4 抑制 < 12%',
      ipStatus: 'proprietary_filed',
      sourceProjectId: 'PRJ-KRAS-G12D',
      summary: '在 KRAS G12D 管线经干湿 3 轮验证的高选择性优势母核，已剥离核心警示片段，可复用于激酶/变构口袋骨架跃迁。',
      adoptions: [
        {
          projectId: 'PRJ-TYK2-JH2',
          adoptedBy: '陈明远 博士',
          adoptedAt: '2026-12-09 16:10:00',
          note: '复用低 hERG 碱性中心替代片段以优化 TYK2 JH2 安全窗',
        },
      ],
      owner: '药物化学核心骨架组',
      createdAt: '2026-12-04 16:00:00',
      updatedAt: '2026-12-09 16:10:00',
    },
    {
      assetId: 'PAS-TOX-05',
      name: '跨管线 hERG / 肝毒结构警示与负样本避坑规则集 v2',
      category: 'toxicophore_rule',
      categoryLabel: ASSET_CATEGORY_LABELS.toxicophore_rule,
      modalityScope: 'multi_modal',
      maturityTier: 'validated_platform',
      keySpec: '沉淀 42 条 SMARTS 警示规则 · 拦截率 91% · 关联 CRO 失败归档',
      ipStatus: 'open_reference',
      sourceProjectId: 'PRJ-TYK2-JH2',
      summary: '汇总历次湿实验淘汰的强碱胺 hERG 风险与反应性代谢物负样本规律，自动接入新管线首轮候选过滤。',
      adoptions: [
        {
          projectId: 'PRJ-KRAS-G12D',
          adoptedBy: '赵谨言 (QA)',
          adoptedAt: '2026-12-08 17:30:00',
          note: '纳入首轮筛选自动拦截基线',
        },
      ],
      owner: 'DMPK 与毒理评估组',
      createdAt: '2026-12-03 13:45:00',
      updatedAt: '2026-12-08 17:30:00',
    },
  ];
  return base.map((item) => ({ ...item, sha256: sha256Hex(item) }));
}

function buildSeedPersonalizedCases(): PersonalizedTrackCase[] {
  const base: Omit<PersonalizedTrackCase, 'sha256'>[] = [
    {
      caseId: 'PFT-2026-001',
      projectId: 'PRJ-KRAS-G12D',
      patientCohortCode: 'COH-PDAC-G12D-01',
      indication: 'KRAS G12D 阳性术后胰腺癌个体化辅助治疗',
      hlaProfile: 'HLA-A*11:01 / HLA-A*24:02',
      neoantigenCount: 16,
      currentStage: 'gmp_micro_batch',
      targetTurnaroundDays: 28,
      elapsedDays: 14,
      releaseStatus: 'in_progress',
      stageHistory: [
        {
          stage: 'ngs_sequencing',
          completedAt: '2026-12-02 10:15:00',
          actor: '临床转化组',
          note: '完成 WES + RNA-seq 突变检出与 HLA 四位分型确认',
        },
        {
          stage: 'neoantigen_design',
          completedAt: '2026-12-06 16:40:00',
          actor: '陈明远 博士',
          note: '锁定 16 个高亲和力表位并复用平台 UTR-NX09 元件',
        },
      ],
      createdBy: '林知行 博士',
      createdAt: '2026-12-01 09:00:00',
      updatedAt: '2026-12-06 16:40:00',
    },
    {
      caseId: 'PFT-2026-002',
      projectId: 'PRJ-TYK2-JH2',
      patientCohortCode: 'COH-SLE-IFN-02',
      indication: '高 IFN-I 特征基因伴随诊断精准分层队列',
      hlaProfile: 'IFN-Gene-High / TYK2-rs34536443-WT',
      neoantigenCount: 4,
      currentStage: 'rapid_release_qc',
      targetTurnaroundDays: 21,
      elapsedDays: 16,
      releaseStatus: 'qc_passed',
      stageHistory: [
        {
          stage: 'ngs_sequencing',
          completedAt: '2026-12-01 11:00:00',
          actor: '伴随诊断实验室',
          note: '外周血 4-Gene IFN 评分确认阳性分层',
        },
        {
          stage: 'neoantigen_design',
          completedAt: '2026-12-04 14:20:00',
          actor: '周明哲 (TYK2 专项)',
          note: '匹配个体化剂量分级与药效标志物采样窗口',
        },
        {
          stage: 'gmp_micro_batch',
          completedAt: '2026-12-09 09:30:00',
          actor: 'CMC 临床供药组',
          note: '完成临床分装与盲态编码',
        },
      ],
      createdBy: '周明哲 (TYK2 专项)',
      createdAt: '2026-11-30 08:30:00',
      updatedAt: '2026-12-09 09:30:00',
    },
  ];
  return base.map((item) => ({ ...item, sha256: sha256Hex(item) }));
}

export class PlatformAssetStore {
  private readonly filePath: string;
  private state: PersistedPhase3PlatformState;

  constructor(customPath?: string) {
    this.filePath = customPath || DEFAULT_STORE_PATH;
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedPhase3PlatformState {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(
          fs.readFileSync(this.filePath, 'utf8'),
        ) as Partial<PersistedPhase3PlatformState>;
        if (Array.isArray(parsed.assets) && Array.isArray(parsed.personalizedCases)) {
          return {
            assets: parsed.assets,
            personalizedCases: parsed.personalizedCases,
          };
        }
      }
    } catch {
      // Fallback to seed
    }
    return {
      assets: buildSeedAssets(),
      personalizedCases: buildSeedPersonalizedCases(),
    };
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

  public listAssets(filter?: {
    category?: string;
    modality?: string;
    query?: string;
  }): PlatformAssetRecord[] {
    let items = [...this.state.assets];
    if (filter?.category && filter.category !== 'all') {
      items = items.filter((a) => a.category === filter.category);
    }
    if (filter?.modality && filter.modality !== 'all') {
      items = items.filter(
        (a) => a.modalityScope === filter.modality || a.modalityScope === 'multi_modal',
      );
    }
    if (filter?.query?.trim()) {
      const q = filter.query.trim().toLowerCase();
      items = items.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.keySpec.toLowerCase().includes(q) ||
          a.summary.toLowerCase().includes(q) ||
          a.assetId.toLowerCase().includes(q),
      );
    }
    return items.sort((a, b) => b.adoptions.length - a.adoptions.length || b.updatedAt.localeCompare(a.updatedAt));
  }

  public getAssetById(assetId: string): PlatformAssetRecord | null {
    return this.state.assets.find((a) => a.assetId === assetId) ?? null;
  }

  public createAsset(params: {
    name: string;
    category: string;
    modalityScope: Modality | 'multi_modal';
    maturityTier?: PlatformAssetMaturity;
    keySpec: string;
    ipStatus?: PlatformAssetRecord['ipStatus'];
    sourceProjectId: string;
    summary: string;
    owner: string;
  }):
    | { ok: true; asset: PlatformAssetRecord }
    | { ok: false; status: number; error: string; message: string } {
    const name = params.name.trim();
    const keySpec = params.keySpec.trim();
    const summary = params.summary.trim();
    if (!(params.category in ASSET_CATEGORY_LABELS)) {
      return { ok: false, status: 400, error: 'INVALID_CATEGORY', message: '请选择有效的平台资产分类。' };
    }
    if (name.length < 2 || name.length > 100 || keySpec.length < 2 || summary.length < 4) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_ASSET_PAYLOAD',
        message: '请填写完整的资产名称、关键指标参数与复用说明。',
      };
    }
    const category = params.category as PlatformAssetCategory;
    const seq = this.state.assets.length + 1;
    const now = nowIso();
    const core: Omit<PlatformAssetRecord, 'sha256'> = {
      assetId: `PAS-${category.slice(0, 3).toUpperCase()}-${String(seq).padStart(2, '0')}`,
      name,
      category,
      categoryLabel: ASSET_CATEGORY_LABELS[category],
      modalityScope: params.modalityScope || 'multi_modal',
      maturityTier: params.maturityTier || 'pilot_verified',
      keySpec: keySpec.slice(0, 180),
      ipStatus: params.ipStatus || 'proprietary_filed',
      sourceProjectId: params.sourceProjectId.trim(),
      summary: summary.slice(0, 400),
      adoptions: [],
      owner: params.owner.trim() || '研发平台组',
      createdAt: now,
      updatedAt: now,
    };
    const record: PlatformAssetRecord = { ...core, sha256: sha256Hex(core) };
    this.state.assets.unshift(record);
    this.persist();
    return { ok: true, asset: record };
  }

  public adoptAssetIntoProject(params: {
    assetId: string;
    projectId: string;
    adoptedBy: string;
    note: string;
  }):
    | { ok: true; asset: PlatformAssetRecord; alreadyAdopted: boolean }
    | { ok: false; status: number; error: string; message: string } {
    const idx = this.state.assets.findIndex((a) => a.assetId === params.assetId);
    if (idx < 0) {
      return { ok: false, status: 404, error: 'ASSET_NOT_FOUND', message: '未找到对应的企业级平台资产。' };
    }
    const current = this.state.assets[idx];
    const pid = params.projectId.trim();
    if (current.adoptions.some((a) => a.projectId === pid)) {
      return { ok: true, asset: current, alreadyAdopted: true };
    }
    const now = nowIso();
    const updatedCore: Omit<PlatformAssetRecord, 'sha256'> = {
      ...current,
      adoptions: [
        {
          projectId: pid,
          adoptedBy: params.adoptedBy,
          adoptedAt: now,
          note: params.note.trim().slice(0, 200) || `一键复用到管线 ${pid}`,
        },
        ...current.adoptions,
      ],
      updatedAt: now,
    };
    const updated: PlatformAssetRecord = { ...updatedCore, sha256: sha256Hex(updatedCore) };
    this.state.assets[idx] = updated;
    this.persist();
    return { ok: true, asset: updated, alreadyAdopted: false };
  }

  public listPersonalizedCases(projectId?: string): PersonalizedTrackCase[] {
    const items = projectId
      ? this.state.personalizedCases.filter((c) => c.projectId === projectId)
      : this.state.personalizedCases;
    return [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public getPersonalizedCase(caseId: string): PersonalizedTrackCase | null {
    return this.state.personalizedCases.find((c) => c.caseId === caseId) ?? null;
  }

  public createPersonalizedCase(params: {
    projectId: string;
    patientCohortCode: string;
    indication: string;
    hlaProfile: string;
    neoantigenCount: number;
    targetTurnaroundDays?: number;
    createdBy: string;
  }):
    | { ok: true; trackCase: PersonalizedTrackCase }
    | { ok: false; status: number; error: string; message: string } {
    const patientCohortCode = params.patientCohortCode.trim();
    const indication = params.indication.trim();
    const hlaProfile = params.hlaProfile.trim();
    if (!params.projectId.trim() || patientCohortCode.length < 2 || indication.length < 2 || hlaProfile.length < 2) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_PERSONALIZED_CASE',
        message: '请填写完整的队列/样本编号、适应症与 HLA/分子分型特征。',
      };
    }
    const now = nowIso();
    const seq = this.state.personalizedCases.length + 1;
    const core: Omit<PersonalizedTrackCase, 'sha256'> = {
      caseId: `PFT-2026-${String(seq).padStart(3, '0')}`,
      projectId: params.projectId.trim(),
      patientCohortCode: patientCohortCode.slice(0, 60),
      indication: indication.slice(0, 120),
      hlaProfile: hlaProfile.slice(0, 100),
      neoantigenCount: Math.max(1, Math.min(60, Math.round(params.neoantigenCount || 12))),
      currentStage: 'ngs_sequencing',
      targetTurnaroundDays: Math.max(7, Math.min(90, Math.round(params.targetTurnaroundDays ?? 28))),
      elapsedDays: 1,
      releaseStatus: 'in_progress',
      stageHistory: [
        {
          stage: 'ngs_sequencing',
          completedAt: now,
          actor: params.createdBy,
          note: '建立个体化快轨档案并启动测序/分子分型复核',
        },
      ],
      createdBy: params.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    const record: PersonalizedTrackCase = { ...core, sha256: sha256Hex(core) };
    this.state.personalizedCases.unshift(record);
    this.persist();
    return { ok: true, trackCase: record };
  }

  public advancePersonalizedCase(params: {
    caseId: string;
    actor: string;
    note: string;
    daysDelta?: number;
  }):
    | { ok: true; trackCase: PersonalizedTrackCase }
    | { ok: false; status: number; error: string; message: string } {
    const idx = this.state.personalizedCases.findIndex((c) => c.caseId === params.caseId);
    if (idx < 0) {
      return { ok: false, status: 404, error: 'CASE_NOT_FOUND', message: '未找到对应的个体化快轨案例。' };
    }
    const current = this.state.personalizedCases[idx];
    const currPos = PERSONALIZED_STAGE_ORDER.indexOf(current.currentStage);
    if (currPos < 0 || currPos >= PERSONALIZED_STAGE_ORDER.length - 1) {
      return {
        ok: false,
        status: 409,
        error: 'CASE_ALREADY_COMPLETED',
        message: '该个体化快轨案例已完成全部放行与给药里程碑。',
      };
    }
    const nextStage = PERSONALIZED_STAGE_ORDER[currPos + 1];
    const now = nowIso();
    const addedDays = Math.max(1, Math.min(20, Math.round(params.daysDelta ?? 4)));
    const nextStatus: PersonalizedTrackCase['releaseStatus'] =
      nextStage === 'patient_dosing'
        ? 'dosed'
        : nextStage === 'rapid_release_qc'
          ? 'qc_passed'
          : 'in_progress';
    const updatedCore: Omit<PersonalizedTrackCase, 'sha256'> = {
      ...current,
      currentStage: nextStage,
      elapsedDays: current.elapsedDays + addedDays,
      releaseStatus: nextStatus,
      stageHistory: [
        ...current.stageHistory,
        {
          stage: nextStage,
          completedAt: now,
          actor: params.actor,
          note: params.note.trim().slice(0, 200) || `推进至 ${PERSONALIZED_STAGE_LABELS[nextStage]}`,
        },
      ],
      updatedAt: now,
    };
    const updated: PersonalizedTrackCase = { ...updatedCore, sha256: sha256Hex(updatedCore) };
    this.state.personalizedCases[idx] = updated;
    this.persist();
    return { ok: true, trackCase: updated };
  }
}

export const platformAssetStore = new PlatformAssetStore();
