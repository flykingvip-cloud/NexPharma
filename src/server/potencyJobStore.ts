import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { HoldoutMetrics, MoleculeScore } from './potencyRetrain.ts';

export interface PendingChampionScores {
  modelId: string;
  projectId: string;
  holdoutRmse: number;
  measuredCount: number;
  scores: MoleculeScore[];
}

export interface PotencyRetrainJob {
  jobId: string;
  projectId: string;
  status: 'queued' | 'challenger_registered';
  datasetSha256: string;
  measuredCount: number;
  gatewayConnected: boolean;
  createdBy: string;
  createdAt: string;
  modelId?: string;
  gatePassed?: boolean;
}

interface PersistedPotencyJobs {
  jobs: PotencyRetrainJob[];
  pending: PendingChampionScores[];
}

export class PotencyJobStore {
  private filePath: string;
  private jobs: PotencyRetrainJob[] = [];
  private pending: PendingChampionScores[] = [];

  constructor(filePath?: string) {
    this.filePath =
      filePath ?? path.resolve(process.cwd(), '.nexpharma-state', 'potency-jobs.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as PersistedPotencyJobs;
      this.jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
      this.pending = Array.isArray(parsed.pending) ? parsed.pending : [];
    } catch {
      this.jobs = [];
      this.pending = [];
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ jobs: this.jobs, pending: this.pending }, null, 2),
        'utf8',
      );
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore read-only test environments
    }
  }

  public enqueue(job: PotencyRetrainJob): PotencyRetrainJob {
    this.jobs.unshift(job);
    this.persist();
    return job;
  }

  public getJob(jobId: string): PotencyRetrainJob | null {
    return this.jobs.find((j) => j.jobId === jobId) ?? null;
  }

  public markRegistered(
    jobId: string,
    update: { modelId: string; gatePassed: boolean },
  ): PotencyRetrainJob | null {
    const idx = this.jobs.findIndex((j) => j.jobId === jobId);
    if (idx < 0) return null;
    this.jobs[idx] = { ...this.jobs[idx], status: 'challenger_registered', ...update };
    this.persist();
    return this.jobs[idx];
  }

  public stageScores(scores: PendingChampionScores): void {
    this.pending = this.pending.filter((p) => p.modelId !== scores.modelId);
    this.pending.unshift(scores);
    this.persist();
  }

  public takePending(modelId: string): PendingChampionScores | null {
    const found = this.pending.find((p) => p.modelId === modelId) ?? null;
    if (!found) return null;
    this.pending = this.pending.filter((p) => p.modelId !== modelId);
    this.persist();
    return found;
  }
}

export const potencyJobStore = new PotencyJobStore();
