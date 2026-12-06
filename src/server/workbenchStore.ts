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

    const specs = [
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
      },
    ];

    const generated: MoleculeCandidate[] = specs.map((spec, idx) => {
      const mol = structuredClone(baseTemplate);
      mol.id = `${prefix}-${spec.suffix}`;
      mol.projectId = project.id;
      mol.name = spec.name;
      mol.modality = modality;
      mol.scaffoldSummary = `${project.mechanism} · Round 1 AI4S 定向生成骨架 #${idx + 1}`;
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
      mol.wetLabStatusLabel = 'AI4S Round 1 生成 · 待湿实验验证';
      mol.modelVersion = project.modelVersion;
      mol.dataSnapshotId = snapshotId;
      mol.dmtaRound = 1;
      mol.parentId = null;
      mol.lineageEditLabel = `Round 1 AI4S 口袋从头生成 (${project.pocketId})`;
      mol.lineageOutcome = 'as_expected';
      mol.sarDeltaSummary = spec.sarDeltaSummary;
      mol.updatedAt = nowStr;
      mol.decisionNote = `立项批准后由 AI4S (${project.modelVersion}) 自动生成，待 DMTA 数字人评估并提交首轮湿实验派单/SAR 优化提案。`;
      mol.anomalyFlags = [];
      mol.dryWetMetrics = mol.dryWetMetrics.map((m) => ({
        ...m,
        predicted: m.key === 'ic50' ? spec.ic50PredNm : m.predicted,
        wetMeasured: null,
        targetThreshold: m.key === 'ic50' ? `< ${maxIc50} nM` : m.targetThreshold,
      }));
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
