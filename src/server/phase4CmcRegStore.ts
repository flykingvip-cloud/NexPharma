/**
 * Phase 4 CMC Full-Lifecycle COGS Costing, DMF & In-Process QC (IPC/PAT),
 * and Multi-Track Registration Board (IIT / 818 / IND) Store.
 *
 * Bridges PCC lock into CMC scale-up cost engineering, excipient/API DMF tracking,
 * inline PAT/IPC quality attributes, and parallel multi-track regulatory pathways
 * (IIT, 818 accelerated/personalized pathway, and standard NMPA/FDA IND).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CmcCogsModelSnapshot,
  CmcScaleTierEstimate,
  DmfFilingRecord,
  InProcessQcCheck,
  Modality,
  RegulatoryChecklistItem,
  RegulatoryTrackBoard,
  RegulatoryTrackType,
} from '../types/discovery.ts';

interface PersistedPhase4State {
  cogsByProject: Record<string, CmcCogsModelSnapshot>;
  dmfRecords: DmfFilingRecord[];
  ipcQcChecks: InProcessQcCheck[];
  regulatoryTracks: RegulatoryTrackBoard[];
}

const DEFAULT_STORE_PATH = path.resolve(
  process.cwd(),
  '.nexpharma-state',
  'phase4-cmc-reg.json',
);

function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function sha256Hex(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export interface CogsCalculationParams {
  projectId: string;
  modality: Modality;
  labBatchDoses?: number;
  pilotBatchDoses?: number;
  commercialBatchDoses?: number;
  labYieldPct?: number;
  pilotYieldPct?: number;
  commercialYieldPct?: number;
  rawMaterialBaseUsd?: number;
  consumableBaseUsd?: number;
  targetCommercialPriceUsd?: number;
  updatedBy: string;
}

const MODALITY_COST_DEFAULTS: Record<
  Modality,
  {
    labDoses: number;
    pilotDoses: number;
    commDoses: number;
    labYield: number;
    pilotYield: number;
    commYield: number;
    rawBase: number;
    consumableBase: number;
    facilityLab: number;
    qcLab: number;
    fillLab: number;
    targetPrice: number;
    note: string;
  }
> = {
  small_molecule: {
    labDoses: 1200,
    pilotDoses: 25000,
    commDoses: 300000,
    labYield: 42,
    pilotYield: 64,
    commYield: 78,
    rawBase: 14000,
    consumableBase: 6500,
    facilityLab: 28000,
    qcLab: 18000,
    fillLab: 5500,
    targetPrice: 45,
    note: '小分子口服制剂：重点核算关键手性中间体国产化、催化步骤收率提升及连续流放大降本。',
  },
  peptide: {
    labDoses: 800,
    pilotDoses: 15000,
    commDoses: 180000,
    labYield: 36,
    pilotYield: 58,
    commYield: 72,
    rawBase: 22000,
    consumableBase: 14000,
    facilityLab: 36000,
    qcLab: 22000,
    fillLab: 9500,
    targetPrice: 120,
    note: '多肽/大环多肽：重点核算固相/液相片段缩合收率、层析纯化溶剂回收与无菌灌装摊薄。',
  },
  adc: {
    labDoses: 400,
    pilotDoses: 6000,
    commDoses: 60000,
    labYield: 45,
    pilotYield: 65,
    commYield: 76,
    rawBase: 62000,
    consumableBase: 48000,
    facilityLab: 85000,
    qcLab: 42000,
    fillLab: 18000,
    targetPrice: 1800,
    note: 'ADC 偶联药物：综合核算裸抗表达滴度 (g/L)、定点偶联载荷/连接子单耗与高活隔离器冻干成本。',
  },
  antibody: {
    labDoses: 600,
    pilotDoses: 12000,
    commDoses: 150000,
    labYield: 55,
    pilotYield: 72,
    commYield: 82,
    rawBase: 38000,
    consumableBase: 32000,
    facilityLab: 72000,
    qcLab: 34000,
    fillLab: 14000,
    targetPrice: 650,
    note: '单抗/双抗生物药：重点核算 2000L 一次性反应器滴度放大、Protein A 填料循环复用与制剂灌装摊薄。',
  },
  mrna_lnp: {
    labDoses: 500,
    pilotDoses: 10000,
    commDoses: 200000,
    labYield: 40,
    pilotYield: 62,
    commYield: 78,
    rawBase: 26000,
    consumableBase: 54000,
    facilityLab: 60000,
    qcLab: 48000,
    fillLab: 16000,
    targetPrice: 320,
    note: 'mRNA / LNP 核酸药物：重点核算 IVT 酶/加帽试剂国产替代、自研可电离脂质放大与 2–8°C 冻干冷链降本。',
  },
};

export function calculateCmcCogsSnapshot(params: CogsCalculationParams): CmcCogsModelSnapshot {
  const defaults = MODALITY_COST_DEFAULTS[params.modality] ?? MODALITY_COST_DEFAULTS.small_molecule;
  const labDoses = Math.max(50, Math.round(params.labBatchDoses ?? defaults.labDoses));
  const pilotDoses = Math.max(labDoses, Math.round(params.pilotBatchDoses ?? defaults.pilotDoses));
  const commDoses = Math.max(pilotDoses, Math.round(params.commercialBatchDoses ?? defaults.commDoses));

  const labYield = Math.max(10, Math.min(98, Number(params.labYieldPct ?? defaults.labYield)));
  const pilotYield = Math.max(10, Math.min(98, Number(params.pilotYieldPct ?? defaults.pilotYield)));
  const commYield = Math.max(10, Math.min(98, Number(params.commercialYieldPct ?? defaults.commYield)));

  const rawBase = Math.max(500, Number(params.rawMaterialBaseUsd ?? defaults.rawBase));
  const consumableBase = Math.max(200, Number(params.consumableBaseUsd ?? defaults.consumableBase));
  const targetCommercialPriceUsd = Math.max(
    1,
    Number(params.targetCommercialPriceUsd ?? defaults.targetPrice),
  );

  // Engineering scale-up economy-of-scale power laws (0.65 exponent for materials, semi-fixed GMP/QC)
  const buildTier = (
    scale: CmcScaleTierEstimate['scale'],
    scaleLabel: string,
    doses: number,
    yieldPct: number,
    materialBulkDiscount: number,
    facilityMultiplier: number,
    qcMultiplier: number,
    fillMultiplier: number,
  ): CmcScaleTierEstimate => {
    const scaleRatio = doses / labDoses;
    const yieldAdjustment = labYield / yieldPct;
    const rawMaterialUsd = Math.round(
      rawBase * Math.pow(scaleRatio, 0.72) * materialBulkDiscount * yieldAdjustment,
    );
    const consumableEnzymeLipidUsd = Math.round(
      consumableBase * Math.pow(scaleRatio, 0.68) * materialBulkDiscount * yieldAdjustment,
    );
    const gmpFacilityLaborUsd = Math.round(defaults.facilityLab * facilityMultiplier);
    const qcReleaseTestingUsd = Math.round(defaults.qcLab * qcMultiplier);
    const fillFinishColdChainUsd = Math.round(defaults.fillLab * fillMultiplier);
    const batchTotalCostUsd =
      rawMaterialUsd +
      consumableEnzymeLipidUsd +
      gmpFacilityLaborUsd +
      qcReleaseTestingUsd +
      fillFinishColdChainUsd;
    const unitCogsUsd = Number((batchTotalCostUsd / doses).toFixed(2));
    return {
      scale,
      scaleLabel,
      batchDoses: doses,
      overallYieldPct: yieldPct,
      batchTotalCostUsd,
      unitCogsUsd,
      reductionVsLabPct: 0,
      breakdown: {
        rawMaterialUsd,
        consumableEnzymeLipidUsd,
        gmpFacilityLaborUsd,
        qcReleaseTestingUsd,
        fillFinishColdChainUsd,
      },
    };
  };

  const lab = buildTier('lab_gram', '小试克级 / 概念批', labDoses, labYield, 1.0, 1.0, 1.0, 1.0);
  const pilot = buildTier('pilot_gmp', '中试临床 GMP 批', pilotDoses, pilotYield, 0.72, 2.4, 1.85, 2.2);
  const comm = buildTier('commercial_scale', '商业化放大批', commDoses, commYield, 0.45, 5.2, 2.9, 6.5);

  const labUnit = Math.max(0.01, lab.unitCogsUsd);
  pilot.reductionVsLabPct = Number((((labUnit - pilot.unitCogsUsd) / labUnit) * 100).toFixed(1));
  comm.reductionVsLabPct = Number((((labUnit - comm.unitCogsUsd) / labUnit) * 100).toFixed(1));

  const now = nowIso();
  const core: Omit<CmcCogsModelSnapshot, 'sha256'> = {
    projectId: params.projectId,
    modality: params.modality,
    modelType: 'engineering_cost_model',
    assumptionsNote: `${defaults.note}（工程成本核算模型，按批次规模与收率动态折算，用于 CMC 降本与 BD 定价测算，不替代财务实账。）`,
    targetCommercialPriceUsd,
    tiers: [lab, pilot, comm],
    updatedBy: params.updatedBy,
    updatedAt: now,
  };
  return { ...core, sha256: sha256Hex(core) };
}

function computeTrackReadiness(items: RegulatoryChecklistItem[]): number {
  if (items.length === 0) return 0;
  const score = items.reduce((acc, item) => {
    if (item.status === 'verified') return acc + 1;
    if (item.status === 'in_progress') return acc + 0.4;
    return acc;
  }, 0);
  return Math.round((score / items.length) * 100);
}

function buildDefaultTracksForProject(projectId: string): RegulatoryTrackBoard[] {
  const now = nowIso();
  const makeTrack = (
    trackType: RegulatoryTrackType,
    trackLabel: string,
    authorityScope: string,
    targetTimelineWeeks: number,
    strategicGoal: string,
    items: Omit<RegulatoryChecklistItem, 'updatedBy' | 'updatedAt'>[],
  ): RegulatoryTrackBoard => {
    const fullItems: RegulatoryChecklistItem[] = items.map((item) => ({
      ...item,
      updatedBy: item.status === 'verified' ? '临床注册与 CMC 组' : null,
      updatedAt: item.status === 'verified' ? '2026-12-08 15:00:00' : null,
    }));
    const core: Omit<RegulatoryTrackBoard, 'sha256'> = {
      trackId: `REG-${trackType}-${projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase()}`,
      projectId,
      trackType,
      trackLabel,
      authorityScope,
      targetTimelineWeeks,
      strategicGoal,
      readinessPct: computeTrackReadiness(fullItems),
      items: fullItems,
      updatedAt: now,
    };
    return { ...core, sha256: sha256Hex(core) };
  };

  return [
    makeTrack(
      'IIT',
      'IIT 研究者发起临床快轨',
      '三甲医院伦理委员会 (EC) / 卫健委备案',
      12,
      '6 个月内获取首批人体安全与药效概念验证 (PoC) 信号，为 BD 授权与融资提供临床背书。',
      [
        {
          itemId: 'iit-1',
          title: '临床研究方案定稿与主要研究者 (PI) 签字确认',
          ownerRole: '临床医学',
          required: true,
          status: 'verified',
          evidenceRef: 'CLIN-PROTO-DRAFT-V1',
        },
        {
          itemId: 'iit-2',
          title: '中试/小试样品第三方放行检验报告 (COA / 内毒素 / 无菌)',
          ownerRole: 'CMC / QC',
          required: true,
          status: 'in_progress',
          evidenceRef: 'Pending-COA-Batch',
        },
        {
          itemId: 'iit-3',
          title: '探索性 14 天重复给药安全药理与起始剂量论证摘要',
          ownerRole: '毒理与转化',
          required: true,
          status: 'in_progress',
          evidenceRef: 'TOX-DRF-14D',
        },
        {
          itemId: 'iit-4',
          title: '医院学术委员会与伦理委员会 (IRB/EC) 批件归档',
          ownerRole: '临床运营 / QA',
          required: true,
          status: 'pending',
          evidenceRef: '',
        },
      ],
    ),
    makeTrack(
      'REG_818',
      '818 / 临床急需与个体化特批通道',
      'NMPA 突破性/特批前置沟通 & 滚动递交',
      18,
      '面向未满足临床急需与个体化肿瘤/罕见病适应症，利用早期 PoC 与平台共性 CMC 证据加速审评。',
      [
        {
          itemId: '818-1',
          title: '未满足临床需求与人群覆盖率流行病学论证包',
          ownerRole: '临床转化',
          required: true,
          status: 'verified',
          evidenceRef: 'EPI-COV-2026',
        },
        {
          itemId: '818-2',
          title: '平台共性递送系统/骨架跨管线安全与药学桥接证明',
          ownerRole: 'CMC 平台组',
          required: true,
          status: 'in_progress',
          evidenceRef: 'PAS-PLATFORM-BRIDGE',
        },
        {
          itemId: '818-3',
          title: '在线 QC (PAT/IPC) 快速放行质控策略与 28 天周期 SOP',
          ownerRole: 'QA / QC',
          required: true,
          status: 'pending',
          evidenceRef: '',
        },
        {
          itemId: '818-4',
          title: 'CDE Pre-IND / 突破性治疗沟通交流会议纪要',
          ownerRole: '注册法规',
          required: true,
          status: 'pending',
          evidenceRef: '',
        },
      ],
    ),
    makeTrack(
      'IND',
      '标准 IND 注册申报（NMPA / FDA 双报）',
      'NMPA CDE / US FDA ICH M4 CTD',
      32,
      '满足中美双报完整 GLP/GMP 监管合规门槛，夯实全球多中心临床与跨国药企 License-out 交易资产。',
      [
        {
          itemId: 'ind-1',
          title: 'ICH M4 CTD M2.4 / M2.6 非临床药理 PK/PD 与双种属 GLP 毒理',
          ownerRole: '药理 / 毒理',
          required: true,
          status: 'in_progress',
          evidenceRef: 'CTD-M2.4-M2.6',
        },
        {
          itemId: 'ind-2',
          title: 'CTD M3.2.S 原料药工艺验证、杂质谱与核心辅料/脂质 DMF 关联激活',
          ownerRole: 'CMC / 注册',
          required: true,
          status: 'in_progress',
          evidenceRef: 'CTD-M3.2.S',
        },
        {
          itemId: 'ind-3',
          title: '21 CFR Part 11 双人电子签章与 KnowledgeOS 审计链全量验真',
          ownerRole: 'QA 合规官',
          required: true,
          status: 'verified',
          evidenceRef: 'AUDIT-CHAIN-HMAC',
        },
        {
          itemId: 'ind-4',
          title: '真实湿实验实测数据闭环（解除 IND 422 模拟数据阻断门禁）',
          ownerRole: '项目负责人',
          required: true,
          status: 'pending',
          evidenceRef: '',
        },
      ],
    ),
  ];
}

function buildSeedDmfRecords(): DmfFilingRecord[] {
  return [
    {
      dmfId: 'DMF-KRAS-01',
      projectId: 'PRJ-KRAS-G12D',
      materialName: '核心吡啶并嘧啶螺环原料药 (API)',
      materialRole: 'api',
      authority: 'NMPA_CDE',
      filingNumber: 'Y20260004812',
      supplier: '合全药业 / 自研工艺',
      status: 'under_review',
      loaReady: true,
      updatedBy: 'CMC 工艺组',
      updatedAt: '2026-12-08 14:10:00',
    },
    {
      dmfId: 'DMF-KRAS-02',
      projectId: 'PRJ-KRAS-G12D',
      materialName: 'NX-LNP-SP08 脾脏靶向可电离阳离子脂质（平台共用）',
      materialRole: 'lnp_lipid',
      authority: 'FDA_DMF',
      filingNumber: 'DMF-IV-039241',
      supplier: '内部制剂平台 / 合作 CDMO',
      status: 'active_A',
      loaReady: true,
      updatedBy: '注册法规组',
      updatedAt: '2026-12-09 10:05:00',
    },
    {
      dmfId: 'DMF-TYK2-01',
      projectId: 'PRJ-TYK2-JH2',
      materialName: '氘代吡啶酰胺中间体与口服固体制剂辅料',
      materialRole: 'excipient',
      authority: 'NMPA_CDE',
      filingNumber: 'F20260001924',
      supplier: '药用辅料战略供应商',
      status: 'active_A',
      loaReady: true,
      updatedBy: 'CMC 工艺组',
      updatedAt: '2026-12-07 16:40:00',
    },
  ];
}

function buildSeedIpcQcChecks(): InProcessQcCheck[] {
  return [
    {
      qcId: 'IPC-KRAS-01',
      projectId: 'PRJ-KRAS-G12D',
      batchRef: 'LOT-MF108-PILOT-01',
      stepName: 'Step 5 螺环偶联与结晶纯化',
      cqaParameter: '在线 HPLC 主峰纯度 / 单杂控制',
      specLimit: '纯度 ≥ 99.0%，单杂 ≤ 0.15%',
      recordedValue: '纯度 99.42%，最大单杂 0.08%',
      patSensorMode: 'inline_pat',
      provenance: 'measured',
      status: 'pass',
      recordedBy: 'CMC 在线质控组',
      recordedAt: '2026-12-08 18:20:00',
    },
    {
      qcId: 'IPC-KRAS-02',
      projectId: 'PRJ-KRAS-G12D',
      batchRef: 'LOT-MF108-PILOT-01',
      stepName: 'Step 6 真空干燥后残溶放行',
      cqaParameter: 'ICH Q3C 二类残留溶剂 (GC-FID)',
      specLimit: 'DMF ≤ 880 ppm，二氯甲烷 ≤ 600 ppm',
      recordedValue: 'DMF 145 ppm，DCM < 30 ppm',
      patSensorMode: 'atline_ipc',
      provenance: 'measured',
      status: 'pass',
      recordedBy: '分析化学 QC 组',
      recordedAt: '2026-12-09 09:15:00',
    },
    {
      qcId: 'IPC-TYK2-01',
      projectId: 'PRJ-TYK2-JH2',
      batchRef: 'LOT-TY204-PILOT-01',
      stepName: '氘代率同位素丰度在线核查',
      cqaParameter: 'LC-MS 关键位点氘代丰度',
      specLimit: '≥ 98.5% D-incorporation',
      recordedValue: '99.1% D-incorporation',
      patSensorMode: 'atline_ipc',
      provenance: 'measured',
      status: 'pass',
      recordedBy: '分析化学 QC 组',
      recordedAt: '2026-12-08 11:30:00',
    },
  ];
}

export class Phase4CmcRegStore {
  private readonly filePath: string;
  private state: PersistedPhase4State;

  constructor(customPath?: string) {
    this.filePath = customPath || DEFAULT_STORE_PATH;
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedPhase4State {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(
          fs.readFileSync(this.filePath, 'utf8'),
        ) as Partial<PersistedPhase4State>;
        if (
          parsed.cogsByProject &&
          Array.isArray(parsed.dmfRecords) &&
          Array.isArray(parsed.ipcQcChecks) &&
          Array.isArray(parsed.regulatoryTracks)
        ) {
          return {
            cogsByProject: parsed.cogsByProject,
            dmfRecords: parsed.dmfRecords,
            ipcQcChecks: parsed.ipcQcChecks,
            regulatoryTracks: parsed.regulatoryTracks,
          };
        }
      }
    } catch {
      // Fallback to seed
    }
    return {
      cogsByProject: {},
      dmfRecords: buildSeedDmfRecords(),
      ipcQcChecks: buildSeedIpcQcChecks(),
      regulatoryTracks: [
        ...buildDefaultTracksForProject('PRJ-KRAS-G12D'),
        ...buildDefaultTracksForProject('PRJ-TYK2-JH2'),
      ],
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

  public getCogsModel(projectId: string, modality: Modality): CmcCogsModelSnapshot {
    const existing = this.state.cogsByProject[projectId];
    if (existing) return existing;
    const computed = calculateCmcCogsSnapshot({
      projectId,
      modality,
      updatedBy: 'CMC 工程核算模型',
    });
    this.state.cogsByProject[projectId] = computed;
    this.persist();
    return computed;
  }

  public saveCogsModel(params: CogsCalculationParams): CmcCogsModelSnapshot {
    const computed = calculateCmcCogsSnapshot(params);
    this.state.cogsByProject[params.projectId] = computed;
    this.persist();
    return computed;
  }

  public listDmfRecords(projectId: string): DmfFilingRecord[] {
    return this.state.dmfRecords
      .filter((d) => d.projectId === projectId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public addDmfRecord(params: {
    projectId: string;
    materialName: string;
    materialRole: DmfFilingRecord['materialRole'];
    authority: DmfFilingRecord['authority'];
    filingNumber: string;
    supplier: string;
    status: DmfFilingRecord['status'];
    loaReady: boolean;
    updatedBy: string;
  }):
    | { ok: true; record: DmfFilingRecord }
    | { ok: false; status: number; error: string; message: string } {
    const materialName = params.materialName.trim();
    const filingNumber = params.filingNumber.trim();
    const supplier = params.supplier.trim();
    if (materialName.length < 2 || filingNumber.length < 2 || supplier.length < 2) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_DMF_PAYLOAD',
        message: '请填写完整的物料名称、DMF/登记号与供应商信息。',
      };
    }
    const seq = this.state.dmfRecords.filter((d) => d.projectId === params.projectId).length + 1;
    const shortPrj = params.projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase();
    const record: DmfFilingRecord = {
      dmfId: `DMF-${shortPrj}-${String(seq).padStart(2, '0')}`,
      projectId: params.projectId.trim(),
      materialName: materialName.slice(0, 120),
      materialRole: params.materialRole,
      authority: params.authority,
      filingNumber: filingNumber.slice(0, 64),
      supplier: supplier.slice(0, 80),
      status: params.status,
      loaReady: Boolean(params.loaReady),
      updatedBy: params.updatedBy,
      updatedAt: nowIso(),
    };
    this.state.dmfRecords.unshift(record);
    this.persist();
    return { ok: true, record };
  }

  public listIpcQcChecks(projectId: string): InProcessQcCheck[] {
    return this.state.ipcQcChecks
      .filter((q) => q.projectId === projectId)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  }

  public addIpcQcCheck(params: {
    projectId: string;
    batchRef: string;
    stepName: string;
    cqaParameter: string;
    specLimit: string;
    recordedValue: string;
    patSensorMode: InProcessQcCheck['patSensorMode'];
    status: InProcessQcCheck['status'];
    recordedBy: string;
  }):
    | { ok: true; check: InProcessQcCheck }
    | { ok: false; status: number; error: string; message: string } {
    const batchRef = params.batchRef.trim();
    const stepName = params.stepName.trim();
    const cqaParameter = params.cqaParameter.trim();
    const specLimit = params.specLimit.trim();
    const recordedValue = params.recordedValue.trim();
    if (batchRef.length < 2 || stepName.length < 2 || cqaParameter.length < 2 || specLimit.length < 2) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_IPC_QC_PAYLOAD',
        message: '请填写完整的批次号、工艺步骤、关键质量属性 (CQA) 与放行标准。',
      };
    }
    const seq = this.state.ipcQcChecks.filter((q) => q.projectId === params.projectId).length + 1;
    const shortPrj = params.projectId.replace(/^PRJ-/, '').slice(0, 6).toUpperCase();
    const check: InProcessQcCheck = {
      qcId: `IPC-${shortPrj}-${String(seq).padStart(2, '0')}`,
      projectId: params.projectId.trim(),
      batchRef: batchRef.slice(0, 64),
      stepName: stepName.slice(0, 80),
      cqaParameter: cqaParameter.slice(0, 80),
      specLimit: specLimit.slice(0, 100),
      recordedValue: recordedValue.slice(0, 100) || '待测',
      patSensorMode: params.patSensorMode,
      provenance: recordedValue ? 'measured' : 'pending',
      status: params.status,
      recordedBy: params.recordedBy,
      recordedAt: nowIso(),
    };
    this.state.ipcQcChecks.unshift(check);
    this.persist();
    return { ok: true, check };
  }

  public listRegulatoryTracks(projectId: string): RegulatoryTrackBoard[] {
    let tracks = this.state.regulatoryTracks.filter((t) => t.projectId === projectId);
    if (tracks.length === 0) {
      tracks = buildDefaultTracksForProject(projectId);
      this.state.regulatoryTracks.push(...tracks);
      this.persist();
    }
    const order: Record<RegulatoryTrackType, number> = { IIT: 0, REG_818: 1, IND: 2 };
    return [...tracks].sort((a, b) => order[a.trackType] - order[b.trackType]);
  }

  public getRegulatoryTrackById(trackId: string): RegulatoryTrackBoard | null {
    return this.state.regulatoryTracks.find((t) => t.trackId === trackId) ?? null;
  }

  public updateRegulatoryItem(params: {
    trackId: string;
    itemId: string;
    status: RegulatoryChecklistItem['status'];
    evidenceRef?: string;
    actor: string;
  }):
    | { ok: true; track: RegulatoryTrackBoard }
    | { ok: false; status: number; error: string; message: string } {
    const idx = this.state.regulatoryTracks.findIndex((t) => t.trackId === params.trackId);
    if (idx < 0) {
      return { ok: false, status: 404, error: 'TRACK_NOT_FOUND', message: '未找到对应的多轨注册看板。' };
    }
    const track = this.state.regulatoryTracks[idx];
    const itemIdx = track.items.findIndex((i) => i.itemId === params.itemId);
    if (itemIdx < 0) {
      return { ok: false, status: 404, error: 'ITEM_NOT_FOUND', message: '未找到对应的注册核查条目。' };
    }
    const now = nowIso();
    const nextItems = track.items.map((item, i) =>
      i === itemIdx
        ? {
            ...item,
            status: params.status,
            evidenceRef:
              params.evidenceRef !== undefined
                ? params.evidenceRef.trim().slice(0, 120)
                : item.evidenceRef,
            updatedBy: params.actor,
            updatedAt: now,
          }
        : item,
    );
    const updatedCore: Omit<RegulatoryTrackBoard, 'sha256'> = {
      ...track,
      items: nextItems,
      readinessPct: computeTrackReadiness(nextItems),
      updatedAt: now,
    };
    const updated: RegulatoryTrackBoard = { ...updatedCore, sha256: sha256Hex(updatedCore) };
    this.state.regulatoryTracks[idx] = updated;
    this.persist();
    return { ok: true, track: updated };
  }
}

export const phase4CmcRegStore = new Phase4CmcRegStore();
