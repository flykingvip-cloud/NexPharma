import fs from 'node:fs';
import path from 'node:path';
import {
  DMTA_ROUNDS,
  INITIAL_ANNOTATIONS,
  INITIAL_ASSAY_BATCHES,
  INITIAL_COMPOUND_BATCHES,
  INITIAL_ELECTRONIC_SIGNATURES,
  INITIAL_EXPERIMENT_TASKS,
  INITIAL_MOLECULES,
  INITIAL_TPP_PROFILES,
  PROJECTS,
} from '../data/seedData.ts';
import type {
  AssayImportBatch,
  CompoundBatch,
  DmtaRoundStat,
  ElectronicSignatureRecord,
  ExperimentTask,
  Modality,
  MoleculeCandidate,
  ProjectInfo,
  ReviewAnnotation,
  RiskVerificationRecord,
  TppProfile,
} from '../types/discovery.ts';

export interface WorkbenchSnapshot {
  projects: ProjectInfo[];
  molecules: MoleculeCandidate[];
  tasks: ExperimentTask[];
  annotations: ReviewAnnotation[];
  verifiedRisks: Record<string, RiskVerificationRecord>;
  tppProfiles: Record<string, TppProfile>;
  assayQcHistory: AssayImportBatch[];
  compoundBatches: CompoundBatch[];
  electronicSignatures: ElectronicSignatureRecord[];
  dmtaRounds: DmtaRoundStat[];
  updatedAt: string;
}

export class WorkbenchStore {
  private storagePath: string | null;
  private state: WorkbenchSnapshot;

  constructor(storagePath: string | null = path.resolve(process.cwd(), '.bionexus-data', 'workbench-state.json')) {
    this.storagePath = storagePath;
    this.state = this.loadOrSeed();
  }

  private buildSeedState(): WorkbenchSnapshot {
    return {
      projects: structuredClone(PROJECTS),
      molecules: structuredClone(INITIAL_MOLECULES),
      tasks: structuredClone(INITIAL_EXPERIMENT_TASKS),
      annotations: structuredClone(INITIAL_ANNOTATIONS),
      verifiedRisks: {},
      tppProfiles: structuredClone(INITIAL_TPP_PROFILES),
      assayQcHistory: structuredClone(INITIAL_ASSAY_BATCHES),
      compoundBatches: structuredClone(INITIAL_COMPOUND_BATCHES),
      electronicSignatures: structuredClone(INITIAL_ELECTRONIC_SIGNATURES),
      dmtaRounds: structuredClone(DMTA_ROUNDS),
      updatedAt: new Date().toISOString(),
    };
  }

  private loadOrSeed(): WorkbenchSnapshot {
    if (!this.storagePath) return this.buildSeedState();
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<WorkbenchSnapshot>;
        if (
          Array.isArray(parsed.molecules) &&
          Array.isArray(parsed.tasks) &&
          Array.isArray(parsed.annotations)
        ) {
          const projects =
            Array.isArray(parsed.projects) && parsed.projects.length > 0
              ? parsed.projects
              : structuredClone(PROJECTS);
          const verifiedRisks =
            parsed.verifiedRisks && typeof parsed.verifiedRisks === 'object' && !Array.isArray(parsed.verifiedRisks)
              ? parsed.verifiedRisks
              : {};
          const tppProfiles =
            parsed.tppProfiles && typeof parsed.tppProfiles === 'object' && !Array.isArray(parsed.tppProfiles)
              ? parsed.tppProfiles
              : structuredClone(INITIAL_TPP_PROFILES);
          const assayQcHistory = Array.isArray(parsed.assayQcHistory)
            ? parsed.assayQcHistory
            : structuredClone(INITIAL_ASSAY_BATCHES);
          const compoundBatches = Array.isArray(parsed.compoundBatches)
            ? parsed.compoundBatches
            : structuredClone(INITIAL_COMPOUND_BATCHES);
          const electronicSignatures = Array.isArray(parsed.electronicSignatures)
            ? parsed.electronicSignatures
            : structuredClone(INITIAL_ELECTRONIC_SIGNATURES);
          const dmtaRounds = Array.isArray(parsed.dmtaRounds)
            ? parsed.dmtaRounds
            : structuredClone(DMTA_ROUNDS);
          return {
            projects,
            molecules: parsed.molecules,
            tasks: parsed.tasks,
            annotations: parsed.annotations,
            verifiedRisks,
            tppProfiles,
            assayQcHistory,
            compoundBatches,
            electronicSignatures,
            dmtaRounds,
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
          };
        }
      }
    } catch {
      // Fall back to seed state if file is unreadable
    }
    const seed = this.buildSeedState();
    this.persist(seed);
    return seed;
  }

  private persist(next: WorkbenchSnapshot): void {
    if (!this.storagePath) return;
    const dir = path.dirname(this.storagePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.storagePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storagePath);
  }

  public getState(): WorkbenchSnapshot {
    return this.state;
  }

  public saveState(
    patch: Partial<
      Pick<
        WorkbenchSnapshot,
        | 'projects'
        | 'molecules'
        | 'tasks'
        | 'annotations'
        | 'verifiedRisks'
        | 'tppProfiles'
        | 'assayQcHistory'
        | 'compoundBatches'
        | 'electronicSignatures'
        | 'dmtaRounds'
      >
    >,
  ): WorkbenchSnapshot {
    const next: WorkbenchSnapshot = {
      projects: Array.isArray(patch.projects) && patch.projects.length > 0 ? patch.projects : this.state.projects,
      molecules: Array.isArray(patch.molecules) ? patch.molecules : this.state.molecules,
      tasks: Array.isArray(patch.tasks) ? patch.tasks : this.state.tasks,
      annotations: Array.isArray(patch.annotations) ? patch.annotations : this.state.annotations,
      verifiedRisks:
        patch.verifiedRisks && typeof patch.verifiedRisks === 'object' && !Array.isArray(patch.verifiedRisks)
          ? patch.verifiedRisks
          : this.state.verifiedRisks,
      tppProfiles:
        patch.tppProfiles && typeof patch.tppProfiles === 'object' && !Array.isArray(patch.tppProfiles)
          ? patch.tppProfiles
          : this.state.tppProfiles,
      assayQcHistory: Array.isArray(patch.assayQcHistory)
        ? patch.assayQcHistory
        : this.state.assayQcHistory,
      compoundBatches: Array.isArray(patch.compoundBatches)
        ? patch.compoundBatches
        : this.state.compoundBatches,
      electronicSignatures: Array.isArray(patch.electronicSignatures)
        ? patch.electronicSignatures
        : this.state.electronicSignatures,
      dmtaRounds: Array.isArray(patch.dmtaRounds) ? patch.dmtaRounds : this.state.dmtaRounds,
      updatedAt: new Date().toISOString(),
    };
    this.state = next;
    this.persist(next);
    return next;
  }

  public createProject(
    input: {
      id: string;
      code?: string;
      name: string;
      target: string;
      indication: string;
      mechanism?: string;
      pocketId?: string;
      leadScientist?: string;
      modalities?: Modality[];
      modelVersion?: string;
      pmOwnerBotId?: string;
      pmOwnerBotName?: string;
    },
    tppInput?: {
      maxIc50Nm?: number;
      minSafetyScore?: number;
      minSolubilityScore?: number;
      minFeasibilityPct?: number;
      maxUncertainty?: number;
      updatedBy?: string;
    },
  ): { project: ProjectInfo; tppProfile: TppProfile; created: boolean } {
    const cleanId = input.id.trim().toUpperCase().startsWith('PRJ-')
      ? input.id.trim().toUpperCase()
      : `PRJ-${input.id.trim().toUpperCase().replace(/[^A-Z0-9-]+/g, '-')}`;
    const existing = this.state.projects.find((p) => p.id === cleanId);
    if (existing) {
      const existingTpp = this.state.tppProfiles[cleanId] || Object.values(this.state.tppProfiles)[0];
      return { project: existing, tppProfile: existingTpp, created: false };
    }
    const now = new Date().toISOString();
    const shortSuffix = cleanId.replace(/^PRJ-/, '').slice(0, 12) || 'NEW';
    const project: ProjectInfo = {
      id: cleanId,
      code: input.code?.trim() || `NP-${shortSuffix}`,
      name: input.name.trim(),
      target: input.target.trim(),
      mechanism: input.mechanism?.trim() || '选择性靶向小分子抑制剂',
      pocketId: input.pocketId?.trim() || `PKT-${shortSuffix}-01`,
      indication: input.indication.trim(),
      currentRound: 1,
      modelVersion: input.modelVersion?.trim() || 'BioMol-Gen v3.4',
      leadScientist: input.leadScientist?.trim() || '林知行 博士',
      modalities:
        Array.isArray(input.modalities) && input.modalities.length > 0
          ? input.modalities
          : ['small_molecule'],
      ...(input.pmOwnerBotId ? { pmOwnerBotId: input.pmOwnerBotId } : {}),
      ...(input.pmOwnerBotName ? { pmOwnerBotName: input.pmOwnerBotName } : {}),
    };
    const tppProfile: TppProfile = {
      projectId: cleanId,
      updatedAt: now.slice(0, 16).replace('T', ' '),
      updatedBy: tppInput?.updatedBy?.trim() || project.leadScientist,
      thresholds: {
        maxIc50Nm: typeof tppInput?.maxIc50Nm === 'number' && Number.isFinite(tppInput.maxIc50Nm) ? tppInput.maxIc50Nm : 15,
        minSafetyScore:
          typeof tppInput?.minSafetyScore === 'number' && Number.isFinite(tppInput.minSafetyScore)
            ? tppInput.minSafetyScore
            : 80,
        minSolubilityScore:
          typeof tppInput?.minSolubilityScore === 'number' && Number.isFinite(tppInput.minSolubilityScore)
            ? tppInput.minSolubilityScore
            : 70,
        minFeasibilityPct:
          typeof tppInput?.minFeasibilityPct === 'number' && Number.isFinite(tppInput.minFeasibilityPct)
            ? tppInput.minFeasibilityPct
            : 75,
        maxUncertainty:
          typeof tppInput?.maxUncertainty === 'number' && Number.isFinite(tppInput.maxUncertainty)
            ? tppInput.maxUncertainty
            : 0.2,
      },
      weights: {
        potency: 0.35,
        selectivity: 0.25,
        adme: 0.15,
        safety: 0.15,
        synthesizability: 0.1,
      },
    };
    this.saveState({
      projects: [...this.state.projects, project],
      tppProfiles: {
        ...this.state.tppProfiles,
        [cleanId]: tppProfile,
      },
    });
    return { project, tppProfile, created: true };
  }

  public seedInitialRoundMoleculesForProject(
    project: ProjectInfo,
    tppProfile?: TppProfile,
  ): { molecules: MoleculeCandidate[]; created: boolean } {
    const existing = this.state.molecules.filter((m) => m.projectId === project.id);
    if (existing.length > 0) {
      return { molecules: existing, created: false };
    }
    const baseTemplate = structuredClone(INITIAL_MOLECULES[0]);
    const prefixRaw = project.id
      .replace(/^PRJ-/, '')
      .replace(/[^A-Z0-9]/gi, '')
      .slice(0, 4)
      .toUpperCase();
    const prefix = prefixRaw || 'NP';
    const maxIc50 = tppProfile?.thresholds.maxIc50Nm ?? 15;
    const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const modality = project.modalities[0] || 'small_molecule';
    const snapshotId = `SNAP-${prefix}-R1`;

    const isAdc = modality === 'adc';
    const isAntibody = modality === 'antibody';
    const isMrnaLnp = modality === 'mrna_lnp';
    const isBiologic = isAdc || isAntibody;

    const specs = isAdc
      ? [
          {
            suffix: '001',
            name: `${project.name} · 糖基化定点偶联 ADC-A (DAR=4 · DXd)`,
            hypothesisBranch: `H1: 糖基化定点偶联 + 可裂解 GGFG-DXd 旁观者杀伤`,
            compositeScore: 89.2,
            ic50PredNm: Number(Math.max(0.3, maxIc50 * 0.42).toFixed(2)),
            saScore: 3.6,
            feasibilityPct: 87,
            priority: 'P0' as const,
            sarDeltaSummary: `DAR=4.0 均一性 96% · 肿瘤细胞内化率 84% · SEC 聚体 1.1%`,
            biologicsProfile: {
              dar: 4.0,
              linkerType: '组织蛋白酶可裂解 GGFG 四肽连接子',
              payloadClass: 'Topo1 抑制剂 (DXd 衍生物)',
              conjugationSite: 'Fc N297 糖基化定点偶联',
              internalizationPct: 84,
              plasmaStabilityDays: 14.5,
              secAggregationPct: 1.1,
              immunogenicityRisk: 'pass' as const,
              epitopeSummary: `${project.pocketId} · 膜近端高内化表位`,
            },
            seqOrSmiles: `mAb(HuIgG1-N297Q)-GGFG-DXd [DAR=4.0 | KD=0.38 nM]`,
          },
          {
            suffix: '002',
            name: `${project.name} · 高亲水连接子 ADC-B (DAR=6 · 低 ILD 风险)`,
            hypothesisBranch: `H2: 聚肌氨酸亲水臂降低非特异性吞噬与肺间质毒性`,
            compositeScore: 85.4,
            ic50PredNm: Number(Math.max(0.5, maxIc50 * 0.65).toFixed(2)),
            saScore: 4.1,
            feasibilityPct: 82,
            priority: 'P1' as const,
            sarDeltaSummary: `DAR=6.0 · 血浆脱落率 <1.8%/14d · 聚体 1.6%`,
            biologicsProfile: {
              dar: 6.0,
              linkerType: '聚肌氨酸 (PSAR) 亲水遮蔽可裂解连接子',
              payloadClass: '新型喜树碱类 Topo1 抑制剂',
              conjugationSite: '链间二硫键工程化半胱氨酸偶联',
              internalizationPct: 79,
              plasmaStabilityDays: 13.2,
              secAggregationPct: 1.6,
              immunogenicityRisk: 'pass' as const,
              epitopeSummary: `${project.pocketId} · 酸敏解离循环利用表位`,
            },
            seqOrSmiles: `mAb(HuIgG1-S239C)-PSAR-ValCit-CPT [DAR=6.0 | KD=0.61 nM]`,
          },
          {
            suffix: '003',
            name: `${project.name} · 备选微管载荷 ADC-C (DAR=4 · MMAE)`,
            hypothesisBranch: `H3: 高效微管蛋白抑制载荷对比验证治疗窗`,
            compositeScore: 80.1,
            ic50PredNm: Number(Math.max(0.8, maxIc50 * 0.88).toFixed(2)),
            saScore: 3.3,
            feasibilityPct: 90,
            priority: 'P1' as const,
            sarDeltaSummary: `成熟工艺（可行度 90%）· 需重点监控外周神经毒性窗口`,
            biologicsProfile: {
              dar: 3.9,
              linkerType: '经典 mc-Val-Cit-PAB 可裂解连接子',
              payloadClass: '微管聚合抑制剂 (MMAE)',
              conjugationSite: '部分还原链间半胱氨酸偶联',
              internalizationPct: 75,
              plasmaStabilityDays: 9.8,
              secAggregationPct: 2.4,
              immunogenicityRisk: 'warn' as const,
              epitopeSummary: `${project.pocketId} · 标准高亲和表位`,
            },
            seqOrSmiles: `mAb(HuIgG1)-mc-VC-PAB-MMAE [DAR=3.9 | KD=0.92 nM]`,
          },
        ]
      : isAntibody
        ? [
            {
              suffix: '001',
              name: `${project.name} · 长效 Fc-YTE 全人源单抗 Ab-A`,
              hypothesisBranch: `H1: 三聚体表位锁定 + Fc-YTE 延长半衰期支持 Q8W 皮下给药`,
              compositeScore: 90.4,
              ic50PredNm: Number(Math.max(0.2, maxIc50 * 0.45).toFixed(2)),
              saScore: 2.8,
              feasibilityPct: 92,
              priority: 'P0' as const,
              sarDeltaSummary: `KD=0.18 nM · 预测半衰期 28 天 · 150 mg/mL 粘度 7.4 cP`,
              biologicsProfile: {
                internalizationPct: 42,
                plasmaStabilityDays: 28.0,
                secAggregationPct: 0.8,
                immunogenicityRisk: 'pass' as const,
                epitopeSummary: `${project.pocketId} · 全中和阻断表位 (Fc-YTE)`,
              },
              seqOrSmiles: `HuIgG1-LALA-YTE [VH-CDR3: ARDYGGYFDY | pI=7.6 | SEC 99.2%]`,
            },
            {
              suffix: '002',
              name: `${project.name} · 低免疫原性去脱酰胺变体 Ab-B`,
              hypothesisBranch: `H2: CDR-H2 去除 NG 脱酰胺热点提升加速稳定性`,
              compositeScore: 86.2,
              ic50PredNm: Number(Math.max(0.4, maxIc50 * 0.72).toFixed(2)),
              saScore: 2.7,
              feasibilityPct: 94,
              priority: 'P1' as const,
              sarDeltaSummary: `T20 人源化评分 94.6 · 40°C 4周聚体增幅 <0.5%`,
              biologicsProfile: {
                internalizationPct: 38,
                plasmaStabilityDays: 25.5,
                secAggregationPct: 0.9,
                immunogenicityRisk: 'pass' as const,
                epitopeSummary: `${project.pocketId} · 低 ADA 风险优化表位`,
              },
              seqOrSmiles: `HuIgG1-YTE-DeamidFree [VH-CDR3: ARDYGSYFDY | pI=7.4 | SEC 99.1%]`,
            },
            {
              suffix: '003',
              name: `${project.name} · pH 依赖清道夫双功能变体 Ab-C`,
              hypothesisBranch: `H3: 组氨酸扫描实现内体酸性解离，降低靶点介导药物处置 (TMDD)`,
              compositeScore: 82.5,
              ic50PredNm: Number(Math.max(0.6, maxIc50 * 0.92).toFixed(2)),
              saScore: 3.4,
              feasibilityPct: 85,
              priority: 'P1' as const,
              sarDeltaSummary: `pH 7.4/6.0 解离比 18x · 显著降低高抗原负荷给药剂量`,
              biologicsProfile: {
                internalizationPct: 68,
                plasmaStabilityDays: 22.0,
                secAggregationPct: 1.5,
                immunogenicityRisk: 'pass' as const,
                epitopeSummary: `${project.pocketId} · pH 依赖清道夫循环表位`,
              },
              seqOrSmiles: `HuIgG1-Sweeping-His [VH-CDR3: ARHYGGYFDH | pI=7.2 | SEC 98.5%]`,
              nucleicAcidLnpProfile: undefined,
            },
          ]
        : isMrnaLnp
          ? [
              {
                suffix: '001',
                name: `${project.name} · AI-UTR 优选序列 + 脾脏靶向 LNP-A`,
                hypothesisBranch: `H1: AI 联合优化 5'/3' UTR 与高稳定茎环折叠 + 脾脏富集脂质`,
                compositeScore: 90.6,
                ic50PredNm: Number(Math.max(0.5, maxIc50 * 0.45).toFixed(2)),
                saScore: 3.2,
                feasibilityPct: 89,
                priority: 'P0' as const,
                sarDeltaSummary: `蛋白表达量较基准提升 3.4x · 粒径 78 nm (PDI 0.07) · 包封率 94.8%`,
                biologicsProfile: undefined,
                nucleicAcidLnpProfile: {
                  constructType: '线性修饰 mRNA (N1-mΨ)' as const,
                  utrOptimizationScore: 94,
                  caiIndex: 0.92,
                  mfeKcalMol: -468.5,
                  lnpLipidId: 'NX-LNP-SP08 (可电离脂质)',
                  particleSizeNm: 78,
                  pdi: 0.07,
                  encapsulationPct: 94.8,
                  organTropism: '脾脏树突状细胞 / 肝外淋巴结富集 (脾/肝比 4.2x)',
                  innateImmuneRisk: 'pass' as const,
                },
                seqOrSmiles: `5'Cap1-UTR_NX09-CDS(CAI=0.92,N1-mΨ)-PolyA(110) @ NX-LNP-SP08`,
              },
              {
                suffix: '002',
                name: `${project.name} · 长效环状 circRNA + 靶向 tLNP-B`,
                hypothesisBranch: `H2: 工程化 IRES 环状 RNA 延长胞内持续表达至 >120h`,
                compositeScore: 87.2,
                ic50PredNm: Number(Math.max(0.8, maxIc50 * 0.68).toFixed(2)),
                saScore: 3.9,
                feasibilityPct: 83,
                priority: 'P0' as const,
                sarDeltaSummary: `环化效率 88% · 胞内半衰期较线性提升 2.8x · 包封率 92.6%`,
                biologicsProfile: undefined,
                nucleicAcidLnpProfile: {
                  constructType: '环状 RNA (circRNA)' as const,
                  utrOptimizationScore: 90,
                  caiIndex: 0.89,
                  mfeKcalMol: -512.0,
                  lnpLipidId: 'NX-tLNP-CD5 (靶向偶联脂质)',
                  particleSizeNm: 84,
                  pdi: 0.09,
                  encapsulationPct: 92.6,
                  organTropism: '外周血 CD5+ T 细胞与脾脏淋巴滤泡精准递送',
                  innateImmuneRisk: 'pass' as const,
                },
                seqOrSmiles: `circRNA[IRES-NX3-ORF-Spacer] (1.92kb) @ NX-tLNP-CD5`,
              },
              {
                suffix: '003',
                name: `${project.name} · 高热稳定冻干配方候选 LNP-C`,
                hypothesisBranch: `H3: 2–8°C 冷链稳定可冻干 LNP 制剂备选方案`,
                compositeScore: 81.9,
                ic50PredNm: Number(Math.max(1.1, maxIc50 * 0.86).toFixed(2)),
                saScore: 3.5,
                feasibilityPct: 86,
                priority: 'P1' as const,
                sarDeltaSummary: `冻干复溶粒径增量 < 6 nm · 天然免疫激活需体内复测确认`,
                biologicsProfile: undefined,
                nucleicAcidLnpProfile: {
                  constructType: '线性修饰 mRNA (N1-mΨ)' as const,
                  utrOptimizationScore: 86,
                  caiIndex: 0.87,
                  mfeKcalMol: -442.0,
                  lnpLipidId: 'NX-LNP-LYO2 (冻干保护配方)',
                  particleSizeNm: 91,
                  pdi: 0.12,
                  encapsulationPct: 90.4,
                  organTropism: '肌肉引流淋巴结 + 脾脏双通路递送',
                  innateImmuneRisk: 'warn' as const,
                },
                seqOrSmiles: `5'Cap1-UTR_NX14-CDS(CAI=0.87)-PolyA(100) @ NX-LNP-LYO2`,
              },
            ]
          : (() => {
              const upperId = `${project.id} ${project.target}`.toUpperCase();
              const isNlrp3 = upperId.includes('NLRP3');
              const isKat6 = upperId.includes('KAT6');
              if (isNlrp3) {
                return [
                  {
                    suffix: '001',
                    name: `${project.name} · R1 优选先导 A（高入脑螺环哒嗪母核）`,
                    hypothesisBranch: `H1: NACHT 变构口袋非磺酰脲螺环哒嗪骨架（低 TPSA 68 Å² · 高 Kp,uu）`,
                    compositeScore: 88.4,
                    ic50PredNm: Number(Math.max(1.8, maxIc50 * 0.42).toFixed(1)),
                    saScore: 3.1,
                    feasibilityPct: 87,
                    priority: 'P0' as const,
                    sarDeltaSummary: `预测 IC50=5.0 nM · 预测脑血比 Kp,uu=0.72 · TPSA=68.4 Å² · P-gp ER=1.28`,
                    biologicsProfile: undefined,
                    nucleicAcidLnpProfile: undefined,
                    seqOrSmiles: `CC1(C)CC2(CN(c3nnc(C4=CC(F)=CC(OC)=C4)cc3)C2)CO1`,
                  },
                  {
                    suffix: '002',
                    name: `${project.name} · R1 优选先导 B（氟代吡唑并嘧啶高选择性）`,
                    hypothesisBranch: `H2: Walker-A 疏水亚袋氟代修饰降低 hERG 并消除肝毒警示结构`,
                    compositeScore: 84.9,
                    ic50PredNm: Number(Math.max(2.6, maxIc50 * 0.68).toFixed(1)),
                    saScore: 2.8,
                    feasibilityPct: 92,
                    priority: 'P0' as const,
                    sarDeltaSummary: `4 步汇聚合成（可行度 92%）· 预测 hERG > 40 μM · 脑穿透 Kp,uu=0.64`,
                    biologicsProfile: undefined,
                    nucleicAcidLnpProfile: undefined,
                    seqOrSmiles: `Fc1ccc(-c2cc3c(nn2)CN(C2CC(F)(F)C2)CC3)cc1OC(F)F`,
                  },
                  {
                    suffix: '003',
                    name: `${project.name} · R1 备份先导 C（三氟甲基氧杂螺环长半衰期）`,
                    hypothesisBranch: `H3: 阻断 CYP3A4 氧化代谢位点以支持 QD 口服给药`,
                    compositeScore: 81.2,
                    ic50PredNm: Number(Math.max(3.8, maxIc50 * 0.88).toFixed(1)),
                    saScore: 3.4,
                    feasibilityPct: 84,
                    priority: 'P1' as const,
                    sarDeltaSummary: `预测人肝微粒体 t1/2=118 min · 待体外 PBMC IL-1β 抑制实验验证`,
                    biologicsProfile: undefined,
                    nucleicAcidLnpProfile: undefined,
                    seqOrSmiles: `FC(F)(F)c1cc(-c2nc3c(s2)CN(C2COC2)CC3)ccc1N1CCOCC1`,
                  },
                ];
              }
              if (isKat6) {
                return [
                  {
                    suffix: '001',
                    name: `${project.name} · R1 优选先导 A（苯并异噁唑磺酰胺跃迁骨架）`,
                    hypothesisBranch: `H1: MYST 结构域 Ac-CoA 口袋骨架跃迁（KAT6A/KAT7 > 120x）`,
                    compositeScore: 87.6,
                    ic50PredNm: Number(Math.max(1.2, maxIc50 * 0.45).toFixed(1)),
                    saScore: 3.0,
                    feasibilityPct: 88,
                    priority: 'P0' as const,
                    sarDeltaSummary: `AI4S Round 1 首选命中 · 预测 KAT6A IC50=3.6 nM · KAT7 选择性 145x`,
                    biologicsProfile: undefined,
                    nucleicAcidLnpProfile: undefined,
                    seqOrSmiles: `COc1cc2onc(NS(=O)(=O)c3ccc(F)c(C4CC4)c3)c2cc1OC`,
                  },
                  {
                    suffix: '002',
                    name: `${project.name} · R1 优选先导 B（低骨髓抑制极性尾链）`,
                    hypothesisBranch: `H2: 极性尾链调控游离药物暴露窗以降低中性粒细胞减少风险`,
                    compositeScore: 84.1,
                    ic50PredNm: Number(Math.max(2.0, maxIc50 * 0.72).toFixed(1)),
                    saScore: 2.9,
                    feasibilityPct: 91,
                    priority: 'P1' as const,
                    sarDeltaSummary: `合成 4 步可达（可行度 91%）· 预测 hERG > 35 μM`,
                    biologicsProfile: undefined,
                    nucleicAcidLnpProfile: undefined,
                    seqOrSmiles: `COc1cc2c(cc1OC)c(NS(=O)(=O)c1cc(F)cc(C3COC3)c1)no2`,
                  },
                  {
                    suffix: '003',
                    name: `${project.name} · R1 备份先导 C（氟代阻断微粒体代谢）`,
                    hypothesisBranch: `H3: 苯环代谢软点氟代阻断提升口服暴露`,
                    compositeScore: 80.3,
                    ic50PredNm: Number(Math.max(3.5, maxIc50 * 0.95).toFixed(1)),
                    saScore: 3.4,
                    feasibilityPct: 83,
                    priority: 'P1' as const,
                    sarDeltaSummary: `预测肝微粒体 t1/2 = 96 min · 待体外生化与 H3K23ac 细胞测定验证`,
                    biologicsProfile: undefined,
                    nucleicAcidLnpProfile: undefined,
                    seqOrSmiles: `FC(F)Oc1cc2onc(NS(=O)(=O)c3ccc(Cl)c(N4CCOCC4)c3)c2cc1F`,
                  },
                ];
              }
              return [
                {
                  suffix: '001',
                  name: `${project.name} · R1 优选先导 A（高活性骨架）`,
                  hypothesisBranch: `H1: ${project.target.slice(0, 28)} 变构/活性口袋氢键优化`,
                  compositeScore: 86.8,
                  ic50PredNm: Number(Math.max(1.2, maxIc50 * 0.45).toFixed(1)),
                  saScore: 3.1,
                  feasibilityPct: 86,
                  priority: 'P0' as const,
                  sarDeltaSummary: `AI4S Round 1 首选命中 · 预测 IC50 ≤ ${Math.max(1.2, maxIc50 * 0.45).toFixed(1)} nM`,
                  biologicsProfile: undefined,
                  nucleicAcidLnpProfile: undefined,
                  seqOrSmiles: `Cc1nc2c(c(N3CCN(C)CC3)n1)CCN(C(=O)c1ccc(F)cc1)C2`,
                },
                {
                  suffix: '002',
                  name: `${project.name} · R1 优选先导 B（高选择性/低 hERG）`,
                  hypothesisBranch: `H2: 极性尾链修饰降低 hERG 阻断风险`,
                  compositeScore: 83.4,
                  ic50PredNm: Number(Math.max(2.0, maxIc50 * 0.72).toFixed(1)),
                  saScore: 2.9,
                  feasibilityPct: 91,
                  priority: 'P1' as const,
                  sarDeltaSummary: `合成 3 步可达（可行度 91%）· 预测 hERG > 35 μM`,
                  biologicsProfile: undefined,
                  nucleicAcidLnpProfile: undefined,
                  seqOrSmiles: `COc1ccc(C(=O)N2CCc3nc(C)nc(N4CCC(O)CC4)c3C2)cc1F`,
                },
                {
                  suffix: '003',
                  name: `${project.name} · R1 备份先导 C（改善微粒体稳定性）`,
                  hypothesisBranch: `H3: 代谢软点氟代阻断提升口服暴露`,
                  compositeScore: 79.6,
                  ic50PredNm: Number(Math.max(3.5, maxIc50 * 0.95).toFixed(1)),
                  saScore: 3.5,
                  feasibilityPct: 82,
                  priority: 'P1' as const,
                  sarDeltaSummary: `预测肝微粒体 t1/2 = 88 min · 待体外生化测定验证`,
                  biologicsProfile: undefined,
                  nucleicAcidLnpProfile: undefined,
                  seqOrSmiles: `FC(F)(F)c1ccc(C(=O)N2CCc3nc(C4CC4)nc(N4CCOCC4)c3C2)cc1`,
                },
              ];
            })();

    const generated: MoleculeCandidate[] = specs.map((spec, idx) => {
      const mol = structuredClone(baseTemplate);
      mol.id = `${prefix}-${spec.suffix}`;
      mol.projectId = project.id;
      mol.name = spec.name;
      mol.modality = modality;
      if (spec.seqOrSmiles) {
        mol.smilesOrSeq = spec.seqOrSmiles;
      }
      if (spec.biologicsProfile) {
        mol.biologicsProfile = spec.biologicsProfile;
      }
      if ('nucleicAcidLnpProfile' in spec && spec.nucleicAcidLnpProfile) {
        mol.nucleicAcidLnpProfile = spec.nucleicAcidLnpProfile;
      }
      mol.scaffoldSummary = isBiologic
        ? `${project.mechanism} · ${spec.biologicsProfile?.epitopeSummary ?? 'AI 抗体/偶联体定向设计'}`
        : isMrnaLnp
          ? `${project.mechanism} · ${'nucleicAcidLnpProfile' in spec && spec.nucleicAcidLnpProfile ? spec.nucleicAcidLnpProfile.lnpLipidId : 'AI mRNA-LNP 定向设计'}`
          : `${project.mechanism} · Round 1 AI4S 定向生成骨架 #${idx + 1}`;
      mol.hypothesisBranch = spec.hypothesisBranch;
      mol.stage = 'generation_vs';
      mol.status = 'pending_review';
      mol.priority = spec.priority;
      mol.compositeScore = spec.compositeScore;
      mol.scoreUncertainty = Number((3.8 + idx * 0.7).toFixed(1));
      mol.ic50PredNm = spec.ic50PredNm;
      mol.ic50WetNm = null;
      mol.saScore = spec.saScore;
      mol.feasibilityPct = spec.feasibilityPct;
      mol.wetLabStatusLabel = isBiologic
        ? 'AI 大分子序列与可开发性初筛完成 · 待表达纯化验证'
        : isMrnaLnp
          ? 'AI 序列折叠与 LNP 配方初筛完成 · 待体外转染与体内表达验证'
          : 'AI4S Round 1 生成 · 待湿实验验证';
      mol.modelVersion = project.modelVersion;
      mol.dataSnapshotId = snapshotId;
      mol.dmtaRound = 1;
      mol.parentId = null;
      mol.lineageEditLabel = isBiologic
        ? `Round 1 AI 抗体亲和力成熟与可开发性优化 (${project.pocketId})`
        : isMrnaLnp
          ? `Round 1 AI 序列 UTR/MFE 协同优化与 LNP 靶向配方设计`
          : `Round 1 AI4S 口袋从头生成 (${project.pocketId})`;
      mol.lineageOutcome = 'as_expected';
      mol.sarDeltaSummary = spec.sarDeltaSummary;
      mol.updatedAt = nowStr;
      mol.decisionNote = `立项批准后由 AI4S (${project.modelVersion}) 自动生成，待 DMTA 数字人评估并提交首轮湿实验验证提案。`;
      mol.anomalyFlags = [];
      mol.dryWetMetrics = mol.dryWetMetrics.map((m) => {
        const isPrimaryIc50 = m.key === 'ic50' || m.key === 'biochem_ic50';
        return {
          ...m,
          predicted: isPrimaryIc50 ? spec.ic50PredNm : m.predicted,
          wetMeasured: null,
          targetThreshold: isPrimaryIc50 ? `< ${maxIc50} nM` : m.targetThreshold,
        };
      });
      if (isMrnaLnp && 'nucleicAcidLnpProfile' in spec && spec.nucleicAcidLnpProfile) {
        const lnp = spec.nucleicAcidLnpProfile;
        mol.admetTable = [
          {
            name: 'LNP 粒径 (DLS Z-Avg)',
            category: '理化性质',
            predictedValue: `${lnp.particleSizeNm} nm`,
            uncertainty: '± 4 nm',
            wetValue: null,
            status: lnp.particleSizeNm <= 90 ? 'pass' : 'warn',
            threshold: '65–95 nm',
          },
          {
            name: '多分散指数 (PDI)',
            category: '理化性质',
            predictedValue: `${lnp.pdi}`,
            uncertainty: '± 0.02',
            wetValue: null,
            status: lnp.pdi <= 0.12 ? 'pass' : 'warn',
            threshold: '< 0.15',
          },
          {
            name: 'RiboGreen 包封率 (EE%)',
            category: '吸收与分布',
            predictedValue: `${lnp.encapsulationPct}%`,
            uncertainty: '± 1.5%',
            wetValue: null,
            status: lnp.encapsulationPct >= 90 ? 'pass' : 'warn',
            threshold: '≥ 90%',
          },
          {
            name: '天然免疫激活 / 补体风险',
            category: '安全性毒理',
            predictedValue: lnp.innateImmuneRisk === 'pass' ? '低风险 (IFN-α/IL-6 基线)' : '轻度预警',
            uncertainty: '± 10%',
            wetValue: null,
            status: lnp.innateImmuneRisk,
            threshold: '低风险',
          },
        ];
      }
      if (isBiologic && spec.biologicsProfile) {
        mol.admetTable = [
          {
            name: 'SEC-HPLC 聚体比例',
            category: '理化性质',
            predictedValue: `${spec.biologicsProfile.secAggregationPct}%`,
            uncertainty: '±0.3%',
            wetValue: null,
            status: spec.biologicsProfile.secAggregationPct <= 2.0 ? 'pass' : 'warn',
            threshold: '< 2.0%',
          },
          {
            name: '肿瘤细胞内化率 (24h)',
            category: '吸收与分布',
            predictedValue: `${spec.biologicsProfile.internalizationPct}%`,
            uncertainty: '±4.2%',
            wetValue: null,
            status: spec.biologicsProfile.internalizationPct >= 60 ? 'pass' : 'warn',
            threshold: isAdc ? '≥ 70%' : '按机制设定',
          },
          {
            name: '人血浆稳定性 / 半衰期',
            category: '代谢与排泄',
            predictedValue: `${spec.biologicsProfile.plasmaStabilityDays} 天`,
            uncertainty: '±1.8 天',
            wetValue: null,
            status: 'pass',
            threshold: isAdc ? '≥ 10 天' : '≥ 21 天',
          },
          {
            name: 'T 细胞表位免疫原性 (ADA 风险)',
            category: '安全性毒理',
            predictedValue: spec.biologicsProfile.immunogenicityRisk === 'pass' ? '低风险 (T20=93.4)' : '中风险 (待去免疫原性)',
            uncertainty: '置信度 88%',
            wetValue: null,
            status: spec.biologicsProfile.immunogenicityRisk,
            threshold: '低风险',
          },
        ];
      }
      if (!isBiologic && !isMrnaLnp && `${project.id} ${project.target}`.toUpperCase().includes('NLRP3')) {
        mol.admetTable = [
          {
            name: '血脑屏障穿透比 (Kp,uu,brain)',
            category: '吸收与分布',
            predictedValue: idx === 0 ? '0.72' : idx === 1 ? '0.64' : '0.58',
            uncertainty: '±0.07',
            wetValue: null,
            status: idx <= 1 ? 'pass' : 'warn',
            threshold: '> 0.60',
          },
          {
            name: '拓扑极性表面积 (TPSA)',
            category: '理化性质',
            predictedValue: idx === 0 ? '68.4 Å²' : idx === 1 ? '64.2 Å²' : '73.8 Å²',
            uncertainty: '精确计算',
            wetValue: null,
            status: 'pass',
            threshold: '< 75 Å²',
          },
          {
            name: 'MDCK-MDR1 P-gp 外排比 (ER)',
            category: '吸收与分布',
            predictedValue: idx === 0 ? '1.28' : idx === 1 ? '1.42' : '1.65',
            uncertainty: '±0.18',
            wetValue: null,
            status: 'pass',
            threshold: '< 1.8',
          },
          {
            name: '人肝微粒体稳定性 (HLM t1/2)',
            category: '代谢与排泄',
            predictedValue: idx === 0 ? '104 min' : idx === 1 ? '92 min' : '118 min',
            uncertainty: '±11 min',
            wetValue: null,
            status: 'pass',
            threshold: '> 60 min',
          },
          {
            name: 'hERG 心脏钾通道 IC50',
            category: '安全性毒理',
            predictedValue: idx === 0 ? '38.5 μM' : idx === 1 ? '44.2 μM' : '31.0 μM',
            uncertainty: '±4.2 μM',
            wetValue: null,
            status: 'pass',
            threshold: '> 30 μM',
          },
          {
            name: 'DILI 肝毒性警示 (非磺酰脲)',
            category: '安全性毒理',
            predictedValue: '低风险 (0 结构警示)',
            uncertainty: '置信度 91%',
            wetValue: null,
            status: 'pass',
            threshold: '低风险',
          },
        ];
        mol.pocketInteractions = [
          {
            id: `PI-${prefix}-${spec.suffix}-1`,
            residue: 'Ala228 (Walker-A)',
            chain: 'A',
            type: 'hbond',
            distanceAngstrom: 2.8,
            strength: '强',
            description: '哒嗪/吡唑环氮原子与 Ala228 主链形成刚性氢键，锁定 NACHT 域失活态',
            ligandAtomIndex: 4,
            residueCoord: [1.8, 0.6, -1.2],
          },
          {
            id: `PI-${prefix}-${spec.suffix}-2`,
            residue: 'Arg578 (HD2 亚域)',
            chain: 'A',
            type: 'pi_stack',
            distanceAngstrom: 3.3,
            strength: '强',
            description: '氟代芳环与 Arg578 胍基形成稳定 π-阳离子作用，显著增强对 NLRP3 选择性',
            ligandAtomIndex: 9,
            residueCoord: [-2.1, 1.4, 0.8],
          },
          {
            id: `PI-${prefix}-${spec.suffix}-3`,
            residue: 'Thr439 / Phe575',
            chain: 'A',
            type: 'hydrophobic',
            distanceAngstrom: 3.5,
            strength: '中',
            description: '螺环氧杂环精准占据疏水空腔同时控制整体 TPSA < 70 Å² 保障入脑',
            ligandAtomIndex: 14,
            residueCoord: [0.4, -1.9, 1.5],
          },
        ];
        mol.retrosynthesisRoutes = [
          {
            id: `RETRO-${prefix}-${spec.suffix}`,
            name: '路线 A：钯催化偶联 + 螺环氨解 4 步汇聚合成',
            totalSteps: 4,
            feasibilityScore: 92 - idx * 3,
            estimatedCostUsd: 1680 + idx * 180,
            estimatedLeadDays: 9 + idx,
            feasible: true,
            warningNote: '绿灯：无重金属残留风险，98% 砌块现货可采购，放大工艺友好',
            steps: [
              {
                stepNumber: 1,
                reactionName: 'Suzuki-Miyaura 选择性偶联',
                reactants: ['3,6-二氯哒嗪', '氟代芳基硼酸'],
                product: '单氯哒嗪芳基中间体 Int-1',
                reagents: 'Pd(dppf)Cl2, K2CO3, 1,4-二氧六环/水, 80°C',
                yieldPct: 84,
                confidence: 0.94,
                buildingBlockStatus: '现货',
                unitCostUsd: 420,
              },
              {
                stepNumber: 2,
                reactionName: '螺环胺亲核芳香取代 (SNAr)',
                reactants: ['Int-1', '氧杂螺环胺砌块'],
                product: '非磺酰脲核心骨架中间体 Int-2',
                reagents: 'DIPEA, NMP, 110°C 微波/连续流',
                yieldPct: 82,
                confidence: 0.91,
                buildingBlockStatus: '现货',
                unitCostUsd: 560,
              },
              {
                stepNumber: 3,
                reactionName: '温和脱保护与重结晶纯化',
                reactants: ['Int-2'],
                product: '游离碱粗品 (纯度 98.4%)',
                reagents: 'EtOH/H2O 梯度降温结晶',
                yieldPct: 88,
                confidence: 0.95,
                buildingBlockStatus: '现货',
                unitCostUsd: 380,
              },
              {
                stepNumber: 4,
                reactionName: '晶型筛选与 HPLC 质控放行',
                reactants: ['游离碱粗品'],
                product: `${mol.id} 合格原料药 (HPLC ≥ 99.1%)`,
                reagents: '甲磺酸盐/晶型 A 工艺微调',
                yieldPct: 91,
                confidence: 0.96,
                buildingBlockStatus: '现货',
                unitCostUsd: 320,
              },
            ],
          },
        ];
        mol.patentReferences = [
          {
            id: `PAT-${prefix}-${spec.suffix}-1`,
            patentNo: 'WO2020/234715A1',
            assignee: 'NodThera / Inflazome (Roche)',
            title: 'Sulfonylurea and Tricyclic NLRP3 Inflammasome Inhibitors',
            similarity: Number((0.41 - idx * 0.04).toFixed(2)),
            ftoRisk: 'pass',
            claimNote: '专利覆盖传统磺酰脲类母核；我方非磺酰脲螺环哒嗪骨架处于明确专利空白区',
            year: 2020,
          },
        ];
      }
      return mol;
    });

    const hasRound1 = this.state.dmtaRounds.some((r) => r.projectId === project.id && r.round === 1);
    const round1Template = structuredClone(DMTA_ROUNDS[0]);
    const nextRounds: DmtaRoundStat[] = hasRound1
      ? this.state.dmtaRounds
      : [
          ...this.state.dmtaRounds,
          {
            ...round1Template,
            round: 1,
            projectId: project.id,
            label: 'R1 立项冷启动 (AI4S 生成)',
            modelVersion: project.modelVersion,
            designedCount: 120,
            assayedCount: 0,
            newSamplesIngested: 0,
          },
        ];

    this.saveState({
      molecules: [...generated, ...this.state.molecules],
      dmtaRounds: nextRounds,
    });
    return { molecules: generated, created: true };
  }

  public reset(): WorkbenchSnapshot {
    const seed = this.buildSeedState();
    this.state = seed;
    this.persist(seed);
    return seed;
  }
}

export const workbenchStore = new WorkbenchStore();
