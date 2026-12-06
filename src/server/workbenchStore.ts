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

  public reset(): WorkbenchSnapshot {
    const seed = this.buildSeedState();
    this.state = seed;
    this.persist(seed);
    return seed;
  }
}

export const workbenchStore = new WorkbenchStore();
