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
} from '../data/seedData.ts';
import type {
  AssayImportBatch,
  CompoundBatch,
  DmtaRoundStat,
  ElectronicSignatureRecord,
  ExperimentTask,
  MoleculeCandidate,
  ReviewAnnotation,
  RiskVerificationRecord,
  TppProfile,
} from '../types/discovery.ts';

export interface WorkbenchSnapshot {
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

  public reset(): WorkbenchSnapshot {
    const seed = this.buildSeedState();
    this.state = seed;
    this.persist(seed);
    return seed;
  }
}

export const workbenchStore = new WorkbenchStore();
