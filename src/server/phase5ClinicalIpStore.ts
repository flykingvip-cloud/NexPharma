import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BiomarkerStrategy,
  ClinicalCohortPoint,
  ClinicalProtocolSimulation,
  CompetitorPipelineEntry,
  EscalationDesign,
  FtoRiskLevel,
  Modality,
  MoleculeCandidate,
  PatentFtoRecord,
  ProjectInfo,
  TranslationalIndDossier,
} from '../types/discovery';

interface PersistedPhase5State {
  patents: PatentFtoRecord[];
  competitors: CompetitorPipelineEntry[];
  frozenProtocols: ClinicalProtocolSimulation[];
}

export const ESCALATION_DESIGN_LABELS: Record<EscalationDesign, string> = {
  boin: 'BOIN 贝叶斯最优区间设计',
  mtpi2: 'mTPI-2 改良毒性概率区间',
  three_plus_three: '传统 3+3 爬坡设计',
};

export const BIOMARKER_STRATEGY_LABELS: Record<BiomarkerStrategy, string> = {
  all_comers: '全人群入组 (All-Comers)',
  biomarker_enriched: '生物标志物富集入组 (Enriched)',
  companion_dx_strict: '伴随诊断精准分层 (CDx Strict)',
};

export function isValidEscalationDesign(val: string): val is EscalationDesign {
  return val === 'boin' || val === 'mtpi2' || val === 'three_plus_three';
}

export function isValidBiomarkerStrategy(val: string): val is BiomarkerStrategy {
  return (
    val === 'all_comers' ||
    val === 'biomarker_enriched' ||
    val === 'companion_dx_strict'
  );
}

function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function sha256Hex(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function buildSeedPatents(): PatentFtoRecord[] {
  const seeds: Omit<PatentFtoRecord, 'sha256'>[] = [
    {
      patentId: 'PAT-KRAS-01',
      projectId: 'PRJ-KRAS-G12D',
      patentNumber: 'WO2021/041671A1',
      title: 'Pyrido[4,3-d]pyrimidine KRAS G12D 变构抑制剂马库什母核',
      assignee: 'Mirati Therapeutics / BMS',
      jurisdiction: 'WO / PCT',
      expiryYear: 2040,
      modalityScope: 'small_molecule',
      claimFocus: '权利要求 1–14：吡啶并嘧啶双环母核 + 3,8-二氮杂双环辛烷盐桥基团',
      overlapScorePct: 68,
      riskLevel: 'design_around_needed',
      designAroundStrategy:
        '采用 NexPharma 骨架跃迁后的螺环氮杂双环替代 3,8-二氮杂双环，同时在 C2 位引入二氟环丁胺，脱离马库什通式保护范围。',
      mitigated: false,
      mitigatedNote: null,
      mitigatedBy: null,
      mitigatedAt: null,
      screenedMoleculeId: 'MF-104',
      updatedAt: '2026-12-09 14:20:00',
    },
    {
      patentId: 'PAT-KRAS-02',
      projectId: 'PRJ-KRAS-G12D',
      patentNumber: 'WO2022/187528A1',
      title: 'KRAS G12D 分子胶与非共价 Switch-II 口袋大环抑制剂',
      assignee: 'Revolution Medicines',
      jurisdiction: 'US / EP / CN',
      expiryYear: 2042,
      modalityScope: 'peptide',
      claimFocus: '权利要求 1–9：三元复合物 Cyclophilin A 依赖性大环肽构型',
      overlapScorePct: 24,
      riskLevel: 'clear',
      designAroundStrategy:
        '我方候选分子直接结合 Switch-II 变构口袋（非 CypA 分子胶机制），序列与环化拓扑重叠度仅 24%，FTO 风险可控。',
      mitigated: true,
      mitigatedNote: '专利代理师已完成初审比对，确认为独立作用机制与新颖母核。',
      mitigatedBy: '法务 IP 团队',
      mitigatedAt: '2026-12-08 18:10:00',
      screenedMoleculeId: 'MF-112',
      updatedAt: '2026-12-08 18:10:00',
    },
    {
      patentId: 'PAT-TYK2-01',
      projectId: 'PRJ-TYK2-JH2',
      patentNumber: 'US10,183,932B2',
      title: '氘代吡啶哒嗪酰胺类 TYK2 JH2 假激酶域变构抑制剂',
      assignee: 'Bristol Myers Squibb (Deucravacitinib)',
      jurisdiction: 'US / EP / CN',
      expiryYear: 2036,
      modalityScope: 'small_molecule',
      claimFocus: '权利要求 1–18：哒嗪甲酰胺核心及 C-D3 氘代甲基取代基',
      overlapScorePct: 54,
      riskLevel: 'design_around_needed',
      designAroundStrategy:
        '使用全非氘代三唑并吡啶母核替代哒嗪甲酰胺，并在溶剂暴露区引入刚性氧杂螺环，兼顾 TYK2/JAK1 > 200x 选择性与完全独立 IP。',
      mitigated: false,
      mitigatedNote: null,
      mitigatedBy: null,
      mitigatedAt: null,
      screenedMoleculeId: 'TY-204',
      updatedAt: '2026-12-09 11:05:00',
    },
  ];
  return seeds.map((s) => ({ ...s, sha256: sha256Hex(s) }));
}

function buildSeedCompetitors(): CompetitorPipelineEntry[] {
  return [
    {
      entryId: 'CMP-KRAS-01',
      projectId: 'PRJ-KRAS-G12D',
      sponsor: 'Mirati / BMS',
      drugCode: 'MRTX1133',
      target: 'KRAS G12D',
      modality: 'small_molecule',
      clinicalPhase: 'Phase I/II',
      primaryBenchmark: '口服生物利用度偏低（临床需探索改良制剂），PDAC ORR ~22%',
      differentiationAdvantage:
        '我方候选分子口服 F > 42% 且 hERG 安全窗提升 4.5 倍，具备同类最佳（BIC）口服给药优势。',
    },
    {
      entryId: 'CMP-KRAS-02',
      projectId: 'PRJ-KRAS-G12D',
      sponsor: 'Revolution Medicines',
      drugCode: 'RMC-9805 (Zoldonrasib)',
      target: 'KRAS G12D (ON)',
      modality: 'small_molecule',
      clinicalPhase: 'Phase I/II',
      primaryBenchmark: 'NSCLC ORR 30%，分子量较大（> 850 Da），中枢穿透受限',
      differentiationAdvantage:
        '我方分子分子量控制在 520 Da 以内、合成仅 6 步，CMC 成本较三元分子胶低 60% 以上。',
    },
    {
      entryId: 'CMP-KRAS-03',
      projectId: 'PRJ-KRAS-G12D',
      sponsor: '恒瑞医药 / 劲方医药',
      drugCode: 'HRS-4642 / GFH375',
      target: 'KRAS G12D',
      modality: 'small_molecule',
      clinicalPhase: 'Phase II',
      primaryBenchmark: '脂质体静脉/口服剂型临床验证中，存在肝酶轻度升高信号',
      differentiationAdvantage:
        '通过三源数据偏置纠偏与 DMPK 提前过滤，我方分子无明显 CYP 抑制与反应性代谢物警报。',
    },
    {
      entryId: 'CMP-TYK2-01',
      projectId: 'PRJ-TYK2-JH2',
      sponsor: 'Takeda / Nimbus',
      drugCode: 'TAK-279 (Zasocitinib)',
      target: 'TYK2 JH2',
      modality: 'small_molecule',
      clinicalPhase: 'Phase III',
      primaryBenchmark: 'PASI 75 达 67%，银屑病与银屑病关节炎三期推进中',
      differentiationAdvantage:
        '我方新一代非氘代母核进一步压缩 PK 谷峰比，支持 QD 低剂量并拓展至 SLE 自身免疫适应症。',
    },
  ];
}

function buildDynamicLandscapeForProject(project: ProjectInfo): {
  patents: PatentFtoRecord[];
  competitors: CompetitorPipelineEntry[];
} {
  const modality: Modality = project.modalities[0] ?? 'small_molecule';
  const shortCode = project.id.replace(/^PRJ-/, '').slice(0, 8).toUpperCase();
  const now = nowIso();

  let claimFocus = '权利要求 1–12：核心杂环母核与关键疏水药效团组合';
  let strategy = '采用骨架跃迁引入新颖桥环/螺环替代原有母核，确保全球马库什检索无侵权冲突。';
  let benchmark = '同类靶点早期临床验证中，存在治疗窗偏窄或耐药突变逃逸挑战';
  let diff = '借助 NexPharma 干湿闭环多目标优化（MPO），在活性与安全性双维度形成同类最佳差异化壁垒。';

  if (modality === 'adc') {
    claimFocus = '权利要求 1–15：抗肿瘤抗原 CDR 序列 + GGFG 可裂解连接子 + 喜树碱类拓扑异构酶载荷';
    strategy = '采用定点糖基化偶联（DAR=4.0 均一性）与自研亲水型 β-葡萄糖醛酸苷连接子，规避传统 GGFG-DXd 专利族。';
    benchmark = '同靶点 ADC 临床 I/II 期 ILD 间质性肺病发生率 8–12%，DAR 均一性有待提升';
    diff = '高血浆稳定性（>18 天）+ 旁观者效应可控释放，显著降低脱靶毒素蓄积与 ILD 风险。';
  } else if (modality === 'antibody') {
    claimFocus = '权利要求 1–10：人源化重链/轻链 CDR3 结合表位及 FcRn YTE 半衰期延长突变';
    strategy = '通过 AI 表位重新设计锁定非竞争性构象表位，并采用自主 Fc 工程化位点，完全绕开在先抗体序列权项。';
    benchmark = '同靶点单抗临床需每 2 周皮下/静脉给药，高浓度制剂存在聚体黏度偏高问题';
    diff = 'SEC 聚体率 < 1.5% 且半衰期显著延长，支持 Q4W–Q8W 皮下制剂便利给药。';
  } else if (modality === 'mrna_lnp') {
    claimFocus = '权利要求 1–20：可电离氨基脂质尾链结构（ALC-0315 / SM-102 族）及 5′/3′ UTR 序列修饰';
    strategy = '采用自研可降解酯键支链可电离脂质（脾脏靶向 LNP）联合 AI 生成原创 UTR 序列与 circRNA 拓扑，彻底规避头部 LNP 专利壁垒。';
    benchmark = '传统肝靶向 LNP 伴随较高肝脏转氨酶升高与全身炎症因子波动，冷链要求 -80°C';
    diff = '脾脏/目标器官选择性富集 + 低天然免疫激活风险 + 2–8°C 冻干稳定配方，具备显著 CMC 与商业化优势。';
  }

  const patCore: Omit<PatentFtoRecord, 'sha256'> = {
    patentId: `PAT-${shortCode}-01`,
    projectId: project.id,
    patentNumber: modality === 'mrna_lnp' ? 'WO2023/114820A1' : 'WO2023/089412A1',
    title: `${project.target} 核心${modality === 'mrna_lnp' ? '核酸序列与 LNP 递送脂质' : modality === 'adc' ? '偶联连接子与载荷' : '分子实体'}在先专利族`,
    assignee: modality === 'mrna_lnp' ? 'Moderna / BioNTech 关联专利族' : '全球头部跨国药企专利族',
    jurisdiction: 'WO / PCT',
    expiryYear: 2042,
    modalityScope: modality,
    claimFocus,
    overlapScorePct: modality === 'mrna_lnp' ? 46 : 52,
    riskLevel: 'design_around_needed',
    designAroundStrategy: strategy,
    mitigated: false,
    mitigatedNote: null,
    mitigatedBy: null,
    mitigatedAt: null,
    screenedMoleculeId: null,
    updatedAt: now,
  };

  const patents: PatentFtoRecord[] = [{ ...patCore, sha256: sha256Hex(patCore) }];
  const competitors: CompetitorPipelineEntry[] = [
    {
      entryId: `CMP-${shortCode}-01`,
      projectId: project.id,
      sponsor: '全球领先 Biotech / MNC',
      drugCode: `${project.target.slice(0, 6).toUpperCase()}-Ref-01`,
      target: project.target,
      modality,
      clinicalPhase: 'Phase I/II',
      primaryBenchmark: benchmark,
      differentiationAdvantage: diff,
    },
  ];
  return { patents, competitors };
}

export class Phase5ClinicalIpStore {
  private readonly filePath: string;
  private state: PersistedPhase5State;

  constructor(filePath?: string) {
    this.filePath =
      filePath ?? path.resolve(process.cwd(), '.nexpharma-state/phase5-clinical-ip.json');
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedPhase5State {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedPhase5State>;
        if (Array.isArray(parsed.patents) && parsed.patents.length > 0) {
          return {
            patents: parsed.patents,
            competitors: Array.isArray(parsed.competitors)
              ? parsed.competitors
              : buildSeedCompetitors(),
            frozenProtocols: Array.isArray(parsed.frozenProtocols)
              ? parsed.frozenProtocols
              : [],
          };
        }
      }
    } catch {
      // fall back to clean seed
    }
    return {
      patents: buildSeedPatents(),
      competitors: buildSeedCompetitors(),
      frozenProtocols: [],
    };
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // ignore read-only env
    }
  }

  private ensureProjectLandscape(project: ProjectInfo): void {
    const hasPatents = this.state.patents.some((p) => p.projectId === project.id);
    if (!hasPatents) {
      const dynamic = buildDynamicLandscapeForProject(project);
      this.state.patents.push(...dynamic.patents);
      this.state.competitors.push(...dynamic.competitors);
      this.persist();
    }
  }

  public getIpLandscape(project: ProjectInfo): {
    patents: PatentFtoRecord[];
    competitors: CompetitorPipelineEntry[];
    summary: {
      totalPatents: number;
      blockingCount: number;
      designAroundCount: number;
      clearCount: number;
      ftoReadinessPct: number;
    };
  } {
    this.ensureProjectLandscape(project);
    const patents = this.state.patents.filter((p) => p.projectId === project.id);
    const competitors = this.state.competitors.filter((c) => c.projectId === project.id);

    const blockingCount = patents.filter(
      (p) => !p.mitigated && p.riskLevel === 'blocking_risk',
    ).length;
    const designAroundCount = patents.filter(
      (p) => !p.mitigated && p.riskLevel === 'design_around_needed',
    ).length;
    const clearCount = patents.filter((p) => p.mitigated || p.riskLevel === 'clear').length;
    const ftoReadinessPct =
      patents.length === 0 ? 100 : Math.round((clearCount / patents.length) * 100);

    return {
      patents,
      competitors,
      summary: {
        totalPatents: patents.length,
        blockingCount,
        designAroundCount,
        clearCount,
        ftoReadinessPct,
      },
    };
  }

  public getPatentById(patentId: string): PatentFtoRecord | null {
    return this.state.patents.find((p) => p.patentId === patentId) ?? null;
  }

  public screenCandidateFto(params: {
    project: ProjectInfo;
    molecule: MoleculeCandidate;
    actor: string;
  }): PatentFtoRecord {
    this.ensureProjectLandscape(params.project);
    const livePatentConnected = Boolean(process.env.PATENT_FTO_API_URL?.trim());
    const provenance = livePatentConnected ? ('measured' as const) : ('simulated' as const);
    const hashSeed = parseInt(
      sha256Hex({ id: params.molecule.id, smiles: params.molecule.smilesOrSeq }).slice(0, 6),
      16,
    );
    const overlapScorePct = 18 + (hashSeed % 55); // 18%..72%
    // Without a live patent database + human legal review, NEVER auto-mark 'clear' or mitigated=true
    const riskLevel: FtoRiskLevel =
      overlapScorePct >= 62
        ? 'blocking_risk'
        : 'design_around_needed';

    const shortId = params.molecule.id.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase();
    const seq = this.state.patents.filter((p) => p.projectId === params.project.id).length + 1;
    const claimFocus =
      params.molecule.modality === 'mrna_lnp'
        ? `序列 UTR/ORF 折叠特征与 LNP 脂质 (${params.molecule.nucleicAcidLnpProfile?.lnpLipidId ?? '自研脂质'}) 启发式初筛`
        : params.molecule.modality === 'adc' || params.molecule.modality === 'antibody'
          ? `CDR 序列同源性、表位权项及连接子-载荷 (${params.molecule.biologicsProfile?.linkerType ?? '偶联模块'}) 启发式初筛`
          : `核心母核指纹相似度启发式初筛（非正式马库什检索，须由专利律师复核）`;

    const strategy =
      overlapScorePct < 42
        ? `[待专利律师人工复核] 本地启发式初筛显示 ${params.molecule.id} 估算重叠度 ${overlapScorePct}%，但系统未连接官方专利检索库且无权自动放行 FTO，请由专利律师核验并签署人工放行意见。`
        : overlapScorePct < 62
          ? `[待规避设计复核] 本地启发式初筛提示潜在重叠 (${overlapScorePct}%)，请由专利律师结合真实专利库核查权利要求边界并签署 FTO 意见书。`
          : `[高风险警示] 本地启发式初筛重叠度估算达 ${overlapScorePct}%，请暂停 CMC 放大并立即交由专利法务团队开展正式检索与骨架规避评估。`;

    const core: Omit<PatentFtoRecord, 'sha256'> = {
      patentId: `PAT-SCR-${shortId}-${String(seq).padStart(2, '0')}`,
      projectId: params.project.id,
      patentNumber: `FTO-SIM-${new Date().getFullYear()}-${String(1000 + (hashSeed % 8999))}`,
      title: livePatentConnected
        ? `候选物 ${params.molecule.id} (${params.molecule.name}) 专利侵权与新颖性检索`
        : `[模拟初筛 · 非正式检索] 候选物 ${params.molecule.id} (${params.molecule.name}) 骨架新颖性预评估`,
      assignee: livePatentConnected
        ? `外部专利检索接口 · 发起人 ${params.actor}`
        : `本地骨架初筛模拟器（未连接真实专利数据库 · 须法务人工复核）· 发起人 ${params.actor}`,
      jurisdiction: 'WO / PCT',
      expiryYear: 2044,
      modalityScope: params.molecule.modality,
      claimFocus,
      overlapScorePct,
      riskLevel,
      designAroundStrategy: strategy,
      // FTO is a binding legal determination: NEVER auto-mitigate or auto-sign on behalf of counsel
      mitigated: false,
      mitigatedNote: null,
      mitigatedBy: null,
      mitigatedAt: null,
      screenedMoleculeId: params.molecule.id,
      provenance,
      requiresHumanLegalSignoff: true,
      updatedAt: nowIso(),
    };

    const record: PatentFtoRecord = { ...core, sha256: sha256Hex(core) };
    this.state.patents.unshift(record);
    this.persist();
    return record;
  }

  public mitigatePatentRisk(params: {
    patentId: string;
    note: string;
    actor: string;
  }):
    | { ok: true; patent: PatentFtoRecord }
    | { ok: false; status: number; error: string; message: string } {
    const idx = this.state.patents.findIndex((p) => p.patentId === params.patentId);
    if (idx < 0) {
      return {
        ok: false,
        status: 404,
        error: 'PATENT_NOT_FOUND',
        message: '未找到对应的专利 FTO 风险记录。',
      };
    }
    const existing = this.state.patents[idx];
    const now = nowIso();
    const updatedCore: Omit<PatentFtoRecord, 'sha256'> = {
      ...existing,
      mitigated: true,
      riskLevel: 'clear',
      mitigatedNote: params.note.trim().slice(0, 280),
      mitigatedBy: params.actor,
      mitigatedAt: now,
      updatedAt: now,
    };
    const updated: PatentFtoRecord = {
      ...updatedCore,
      sha256: sha256Hex(updatedCore),
    };
    this.state.patents[idx] = updated;
    this.persist();
    return { ok: true, patent: updated };
  }

  public getFrozenProtocol(
    projectId: string,
    moleculeId: string,
  ): ClinicalProtocolSimulation | null {
    return (
      this.state.frozenProtocols.find(
        (p) => p.projectId === projectId && p.moleculeId === moleculeId,
      ) ?? null
    );
  }

  public simulateClinicalProtocol(params: {
    project: ProjectInfo;
    molecule: MoleculeCandidate;
    dossier: TranslationalIndDossier;
    escalationDesign: EscalationDesign;
    biomarkerStrategy: BiomarkerStrategy;
    targetSampleSize: number;
  }): ClinicalProtocolSimulation {
    const sampleSize = Math.max(12, Math.min(300, Math.round(params.targetSampleSize)));
    const isWeightBased =
      params.molecule.modality === 'adc' ||
      params.molecule.modality === 'antibody' ||
      params.molecule.modality === 'mrna_lnp';
    const doseUnit: 'mg' | 'mg/kg' = isWeightBased ? 'mg/kg' : 'mg';

    const startDose = Math.max(0.05, params.dossier.projectedFihStartDoseMg);
    const effDose = Math.max(startDose * 2, params.dossier.projectedEfficaciousDoseMg);
    const ti = Math.max(4, params.dossier.therapeuticIndexFold);

    // Biomarker enrichment lifts ORR and statistical power while shortening required sample size
    const biomarkerOrrBoost =
      params.biomarkerStrategy === 'companion_dx_strict'
        ? 18
        : params.biomarkerStrategy === 'biomarker_enriched'
          ? 11
          : 0;
    const designEfficiencyBonus =
      params.escalationDesign === 'boin'
        ? 6
        : params.escalationDesign === 'mtpi2'
          ? 4
          : 0;

    const socBaselineOrrPct =
      params.molecule.modality === 'mrna_lnp'
        ? 24
        : params.molecule.modality === 'adc'
          ? 28
          : 22;
    const moleculePotencyBonus = Math.round((params.molecule.compositeScore - 70) * 0.45);
    const projectedOrrPct = Math.max(
      socBaselineOrrPct + 6,
      Math.min(78, socBaselineOrrPct + 12 + biomarkerOrrBoost + moleculePotencyBonus),
    );

    // Standard single-arm exact-normal approximation power against historical SoC benchmark (two-sided alpha=0.05)
    const p0 = socBaselineOrrPct / 100;
    const p1 = projectedOrrPct / 100;
    const zAlpha = 1.959964; // two-sided alpha = 0.05
    const se0 = Math.sqrt((p0 * (1 - p0)) / sampleSize);
    const se1 = Math.sqrt((p1 * (1 - p1)) / sampleSize);
    const zStat = se1 > 0 ? ((p1 - p0) - zAlpha * se0) / se1 : 0;
    // Abramowitz & Stegun 7.1.26 standard normal CDF approximation Φ(z)
    const erfApprox = (x: number): number => {
      const sign = x >= 0 ? 1 : -1;
      const ax = Math.abs(x);
      const t = 1 / (1 + 0.3275911 * ax);
      const y =
        1 -
        (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
          0.254829592) *
          t) *
          Math.exp(-ax * ax);
      return sign * y;
    };
    const normalCdf = (z: number): number => 0.5 * (1 + erfApprox(z / Math.SQRT2));
    const projectedPowerPct = Number(
      Math.max(5.0, Math.min(99.5, normalCdf(zStat) * 100)).toFixed(1),
    );

    // Enrollment duration (months) — strict CDx slows screening slightly per patient but needs fewer patients overall
    const screenFactor =
      params.biomarkerStrategy === 'companion_dx_strict'
        ? 1.18
        : params.biomarkerStrategy === 'biomarker_enriched'
          ? 1.06
          : 0.95;
    const designSpeedFactor =
      params.escalationDesign === 'boin'
        ? 0.82
        : params.escalationDesign === 'mtpi2'
          ? 0.88
          : 1.05;
    const enrollmentMonths = Number(
      Math.max(6, (sampleSize / 4.2) * screenFactor * designSpeedFactor).toFixed(1),
    );

    // Estimated Phase I/II cost savings compared to unstratified traditional 3+3 design (in 万元)
    const baselineTraditionalCostWan = 2400;
    const designSavings =
      params.escalationDesign === 'boin'
        ? 420
        : params.escalationDesign === 'mtpi2'
          ? 290
          : 0;
    const biomarkerSavings =
      params.biomarkerStrategy === 'companion_dx_strict'
        ? 560
        : params.biomarkerStrategy === 'biomarker_enriched'
          ? 380
          : 0;
    const estimatedCostSavingsWan = Math.min(
      baselineTraditionalCostWan - 600,
      designSavings + biomarkerSavings + Math.round((projectedPowerPct - 70) * 6),
    );

    // 5 Dose Escalation Cohorts from FIH Start Dose up to ~1.4x Efficacious Dose
    const multipliers = [1, 2, 4, 6, 8];
    const stepRatio = Math.pow((effDose * 1.35) / startDose, 1 / 4);
    const cohorts: ClinicalCohortPoint[] = multipliers.map((_, idx) => {
      const doseRaw = startDose * Math.pow(stepRatio, idx);
      const doseValue = Number(doseRaw >= 10 ? doseRaw.toFixed(0) : doseRaw.toFixed(2));
      const dltBase = 2.5 + Math.pow(idx + 1, 2.05) * (14 / ti);
      const expectedDltRatePct = Number(Math.min(48, Math.max(1.5, dltBase)).toFixed(1));
      const responseCurve =
        projectedOrrPct * (0.28 + 0.72 * (1 - Math.exp(-0.55 * (idx + 1))));
      const projectedResponsePct = Number(Math.min(82, responseCurve).toFixed(1));
      const plannedPatients =
        params.escalationDesign === 'three_plus_three'
          ? idx < 3
            ? 3
            : 6
          : idx === 3
            ? Math.max(9, Math.round(sampleSize * 0.35))
            : idx === 4
              ? 6
              : 3;

      return {
        cohortLevel: `DL${idx + 1}`,
        doseLabel: `${doseValue} ${doseUnit}`,
        doseValue,
        expectedDltRatePct,
        projectedResponsePct,
        plannedPatients,
      };
    });

    const recommendedRp2dLabel = `${cohorts[3].doseLabel} (${cohorts[3].cohortLevel} · 预计 DLT ${cohorts[3].expectedDltRatePct}% < 30% 靶毒性界值)`;

    const biomarkerText =
      params.molecule.modality === 'mrna_lnp'
        ? 'HLA-A*02:01 / 新抗原表位表达阳性 + 外周血 ELISpot 免疫基线达标'
        : params.molecule.modality === 'adc'
          ? `${params.project.target} 免疫组化 IHC 2+/3+ 膜表达阳性（中心实验室复核）`
          : `${params.project.target} 组织 NGS 或血浆 ctDNA 突变/通路激活阳性`;

    const keyInclusionCriteria: string[] = [
      `适应症范围：经标准治疗进展或不耐受的 ${params.project.indication} 患者（ECOG PS 0–1）`,
      params.biomarkerStrategy === 'all_comers'
        ? `入组策略：全人群入组，但同步采集基线组织/ctDNA 进行回顾性生物标志物探索`
        : `生物标志物富集标准：${biomarkerText}`,
      `爬坡停药准则：采用 ${ESCALATION_DESIGN_LABELS[params.escalationDesign]}，目标 DLT 毒性界值 25%–30%`,
      `伴随 PK/PD 采样：第 1 周期密集 PK 采样联合靶点占有率（RO / pERK / 细胞因子）实时外推 RP2D`,
    ];

    const existingFrozen = this.getFrozenProtocol(params.project.id, params.molecule.id);
    const isSameAsFrozen =
      existingFrozen &&
      existingFrozen.escalationDesign === params.escalationDesign &&
      existingFrozen.biomarkerStrategy === params.biomarkerStrategy &&
      existingFrozen.targetSampleSize === sampleSize;

    const core: Omit<ClinicalProtocolSimulation, 'sha256'> = {
      protocolId:
        existingFrozen?.protocolId ??
        `PROT-${params.molecule.id.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`,
      projectId: params.project.id,
      moleculeId: params.molecule.id,
      moleculeName: params.molecule.name,
      modality: params.molecule.modality,
      doseUnit,
      escalationDesign: params.escalationDesign,
      biomarkerStrategy: params.biomarkerStrategy,
      biomarkerLabel: BIOMARKER_STRATEGY_LABELS[params.biomarkerStrategy],
      targetSampleSize: sampleSize,
      projectedPowerPct,
      projectedOrrPct,
      socBaselineOrrPct,
      enrollmentMonths,
      estimatedCostSavingsWan,
      recommendedRp2dLabel,
      cohorts,
      keyInclusionCriteria,
      frozen: Boolean(isSameAsFrozen),
      frozenBy: isSameAsFrozen ? existingFrozen.frozenBy : null,
      frozenAt: isSameAsFrozen ? existingFrozen.frozenAt : null,
      provenance: 'predicted',
      methodologyNote:
        '单臂/历史对照二项分布正态近似统计功效计算（α=0.05 双侧）；预期 ORR 与剂量组 DLT 曲线为基于非临床假设的模型预测值，正式临床定稿须经生物统计师独立复核。',
    };

    return {
      ...core,
      sha256: sha256Hex(core),
    };
  }

  public freezeClinicalProtocol(params: {
    project: ProjectInfo;
    molecule: MoleculeCandidate;
    dossier: TranslationalIndDossier;
    escalationDesign: EscalationDesign;
    biomarkerStrategy: BiomarkerStrategy;
    targetSampleSize: number;
    actor: string;
  }): ClinicalProtocolSimulation {
    const sim = this.simulateClinicalProtocol(params);
    const frozenCore: Omit<ClinicalProtocolSimulation, 'sha256'> = {
      ...sim,
      frozen: true,
      frozenBy: params.actor,
      frozenAt: nowIso(),
    };
    const frozenRecord: ClinicalProtocolSimulation = {
      ...frozenCore,
      sha256: sha256Hex(frozenCore),
    };

    const idx = this.state.frozenProtocols.findIndex(
      (p) => p.projectId === params.project.id && p.moleculeId === params.molecule.id,
    );
    if (idx >= 0) {
      this.state.frozenProtocols[idx] = frozenRecord;
    } else {
      this.state.frozenProtocols.unshift(frozenRecord);
    }
    this.persist();
    return frozenRecord;
  }

  public reset(): void {
    this.state = {
      patents: buildSeedPatents(),
      competitors: buildSeedCompetitors(),
      frozenProtocols: [],
    };
    this.persist();
  }
}

export const phase5ClinicalIpStore = new Phase5ClinicalIpStore();
