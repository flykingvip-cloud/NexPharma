import crypto from 'node:crypto';
import type { DmtaRoundStat, MoleculeCandidate, ModelEvalMetrics } from '../types/discovery.ts';

export const MIN_PAIRED_POINTS = 8;
export const MIN_CALIBRATION_R2 = 0.6;
export const MIN_NEW_MEASURED_LABELS = 15;

export interface HoldoutMetrics {
  scaffoldSplitR2: number;
  temporalSplitRmse: number;
  eceCalibrationError: number;
  top10EnrichmentFold?: number;
  inferenceLatencyMs?: number;
}

export interface MoleculeScore {
  moleculeId: string;
  ic50PredNm: number;
  scoreUncertainty: number;
}

export type RetrainDecision =
  | { action: 'assay_gap'; pairedCount: number; rSquared: number; message: string }
  | {
      action: 'skipped_insufficient_labels';
      measuredCount: number;
      assayCandidateIds: string[];
      message: string;
    }
  | { action: 'queue'; measuredCount: number; datasetSha256: string; message: string };

export function isMeasuredLabel(molecule: MoleculeCandidate): boolean {
  return (
    molecule.ic50WetNm !== null &&
    molecule.ic50WetNm > 0 &&
    molecule.ic50WetProvenance === 'measured'
  );
}

export function calibrationFromPairs(
  molecules: MoleculeCandidate[],
): { pairedCount: number; rSquared: number } {
  const points = molecules.filter(
    (m) => m.ic50WetNm !== null && m.ic50WetNm > 0 && m.ic50PredNm > 0,
  );
  if (points.length < 2) {
    return { pairedCount: points.length, rSquared: 0 };
  }
  const logs = points.map((m) => ({
    pred: Math.log10(m.ic50PredNm),
    wet: Math.log10(m.ic50WetNm as number),
  }));
  const meanWet = logs.reduce((acc, p) => acc + p.wet, 0) / logs.length;
  const ssTot = logs.reduce((acc, p) => acc + (p.wet - meanWet) ** 2, 0);
  const ssRes = logs.reduce((acc, p) => acc + (p.wet - p.pred) ** 2, 0);
  const rSquared =
    ssTot > 0.0001 ? Number(Math.max(0, Math.min(0.99, 1 - ssRes / ssTot)).toFixed(2)) : 0;
  return { pairedCount: points.length, rSquared };
}

export function datasetFingerprint(molecules: MoleculeCandidate[]): string {
  const rows = molecules
    .filter(isMeasuredLabel)
    .map((m) => `${m.id}:${m.ic50WetNm}`)
    .sort();
  return crypto.createHash('sha256').update(rows.join('|')).digest('hex');
}

export function decidePotencyRetrain(molecules: MoleculeCandidate[]): RetrainDecision {
  const { pairedCount, rSquared } = calibrationFromPairs(molecules);
  if (pairedCount < MIN_PAIRED_POINTS || rSquared < MIN_CALIBRATION_R2) {
    return {
      action: 'assay_gap',
      pairedCount,
      rSquared,
      message: `成对样本 ${pairedCount} 条、校准 R² ${rSquared.toFixed(2)}，未达到发布门槛（至少 ${MIN_PAIRED_POINTS} 条且 R² ≥ ${MIN_CALIBRATION_R2}）。当前只能补测，不能发布新模型。`,
    };
  }
  const measured = molecules.filter(isMeasuredLabel);
  const assayCandidateIds = molecules
    .filter((m) => m.ic50WetNm === null)
    .sort((a, b) => b.scoreUncertainty - a.scoreUncertainty)
    .slice(0, 8)
    .map((m) => m.id);
  if (measured.length < MIN_NEW_MEASURED_LABELS) {
    return {
      action: 'skipped_insufficient_labels',
      measuredCount: measured.length,
      assayCandidateIds,
      message: `出处为 measured 的实测只有 ${measured.length} 条，不足 ${MIN_NEW_MEASURED_LABELS} 条。不训练，请优先补测 ${assayCandidateIds.join('、') || '尚未测定的分子'}。`,
    };
  }
  return {
    action: 'queue',
    measuredCount: measured.length,
    datasetSha256: datasetFingerprint(molecules),
    message: '已排队等待活性模型计算网关。未返回留出集指标前，不改变模型版本和预测值。',
  };
}

export function toEvalMetrics(holdout: HoldoutMetrics): ModelEvalMetrics {
  return {
    scaffoldSplitR2: holdout.scaffoldSplitR2,
    temporalSplitRmse: holdout.temporalSplitRmse,
    eceCalibrationError: holdout.eceCalibrationError,
    top10EnrichmentFold: holdout.top10EnrichmentFold ?? 0,
    inferenceLatencyMs: holdout.inferenceLatencyMs ?? 0,
  };
}

export function applyChampionScores(params: {
  molecules: MoleculeCandidate[];
  projectId: string;
  scores: MoleculeScore[];
  modelVersion: string;
}): { molecules: MoleculeCandidate[]; updatedIds: string[] } {
  const byId = new Map(params.scores.map((s) => [s.moleculeId, s]));
  const updatedIds: string[] = [];
  const molecules = params.molecules.map((m) => {
    if (m.projectId !== params.projectId) return m;
    if (m.ic50WetNm !== null) return m;
    const score = byId.get(m.id);
    if (!score) return m;
    updatedIds.push(m.id);
    return {
      ...m,
      ic50PredNm: score.ic50PredNm,
      scoreUncertainty: score.scoreUncertainty,
      modelVersion: params.modelVersion,
    };
  });
  return { molecules, updatedIds };
}

export function appendChampionRound(params: {
  rounds: DmtaRoundStat[];
  projectId: string;
  modelVersion: string;
  holdoutRmse: number;
  measuredCount: number;
  actor: string;
}): DmtaRoundStat[] {
  const projectRounds = params.rounds.filter((r) => r.projectId === params.projectId);
  const latest = projectRounds[projectRounds.length - 1];
  const nextRound = (latest?.round ?? 0) + 1;
  const created: DmtaRoundStat = {
    projectId: params.projectId,
    round: nextRound,
    label: `DMTA R${nextRound}`,
    modelVersion: params.modelVersion,
    designedCount: latest?.designedCount ?? 0,
    synthesizedCount: latest?.synthesizedCount ?? 0,
    assayedCount: latest?.assayedCount ?? 0,
    newSamplesIngested: params.measuredCount,
    potencyRmse: params.holdoutRmse,
    admetMae: latest?.admetMae ?? 0,
    hitRatePct: latest?.hitRatePct ?? 0,
    triggerReason: `由 ${params.actor} 晋升 Champion ${params.modelVersion}。RMSE ${params.holdoutRmse} 来自留出集，不是固定步长。`,
    status: 'active',
    phaseProgress: {
      design: 'done',
      synthesis: 'done',
      assay: 'done',
      analysis: 'done',
    },
  };
  return params.rounds
    .map((r) => (r.projectId === params.projectId ? { ...r, status: 'completed' as const } : r))
    .concat(created);
}
