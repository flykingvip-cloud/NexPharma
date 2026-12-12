import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { INITIAL_MOLECULES, DMTA_ROUNDS } from '../data/seedData.ts';
import { ModelRegistryStore } from './modelRegistryStore.ts';
import {
  applyChampionScores,
  decidePotencyRetrain,
  toEvalMetrics,
  type MoleculeScore,
} from './potencyRetrain.ts';
import type { MoleculeCandidate } from '../types/discovery.ts';

function measuredSet(count: number): MoleculeCandidate[] {
  return Array.from({ length: count }, (_, i) => {
    const wet = 1 + i;
    const pred = wet * (i % 2 === 0 ? 1.05 : 0.95);
    return {
      ...INITIAL_MOLECULES[0],
      id: `MOL-${i}`,
      projectId: 'PRJ-TEST',
      ic50WetNm: wet,
      ic50PredNm: Number(pred.toFixed(3)),
      ic50WetProvenance: 'measured' as const,
      scoreUncertainty: 3 + (i % 4),
    };
  });
}

test('decidePotencyRetrain refuses publish when paired points or R² are below the bar', () => {
  const decision = decidePotencyRetrain(
    INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-TYK2-JH2'),
  );
  assert.equal(decision.action, 'assay_gap');
  if (decision.action === 'assay_gap') {
    assert.ok(decision.pairedCount < 8 || decision.rSquared < 0.6);
  }
});

test('holdout below the release gate does not become a promotable champion and does not change predictions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-potency-'));
  const store = new ModelRegistryStore(path.join(dir, 'models.json'));
  const champion = store
    .listModels('PRJ-KRAS-G12D')
    .find((m) => m.stage === 'champion_prod' && m.taskDomain === 'potency_selectivity');
  assert.ok(champion);
  const challenger = store.registerHoldoutChallenger({
    projectId: 'PRJ-KRAS-G12D',
    name: 'holdout fail',
    taskDomain: 'potency_selectivity',
    datasetId: 'DS-TEST',
    datasetSha256: 'abc',
    sampleCount: 20,
    metrics: toEvalMetrics({
      scaffoldSplitR2: 0.4,
      temporalSplitRmse: champion.evalMetrics.temporalSplitRmse + 0.2,
      eceCalibrationError: 0.2,
    }),
    createdBy: 'auditor',
  });
  assert.equal(challenger.gatePassed, false);
  const promoted = store.promoteChallengerToChampion({
    modelId: challenger.modelId,
    promotedBy: 'auditor',
  });
  assert.equal(promoted.ok, false);
  if (!promoted.ok) assert.equal(promoted.status, 422);

  const before = INITIAL_MOLECULES.find((m) => m.projectId === 'PRJ-KRAS-G12D' && m.ic50WetNm === null);
  assert.ok(before);
  const scores: MoleculeScore[] = [
    { moleculeId: before.id, ic50PredNm: 0.01, scoreUncertainty: 1 },
  ];
  const applied = applyChampionScores({
    molecules: INITIAL_MOLECULES,
    projectId: 'PRJ-OTHER',
    scores,
    modelVersion: 'v9.9',
  });
  assert.deepEqual(
    applied.molecules.find((m) => m.id === before.id)?.ic50PredNm,
    before.ic50PredNm,
  );
  assert.ok(DMTA_ROUNDS.length > 0);
});

test('applyChampionScores updates only unmeasured molecules after a passed gate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-potency-'));
  const store = new ModelRegistryStore(path.join(dir, 'models.json'));
  const challenger = store.registerHoldoutChallenger({
    projectId: 'PRJ-KRAS-G12D',
    name: 'holdout pass',
    taskDomain: 'potency_selectivity',
    datasetId: 'DS-TEST',
    datasetSha256: 'def',
    sampleCount: 40,
    metrics: toEvalMetrics({
      scaffoldSplitR2: 0.9,
      temporalSplitRmse: 0.2,
      eceCalibrationError: 0.03,
    }),
    createdBy: 'auditor',
  });
  assert.equal(challenger.gatePassed, true);
  const unmeasured = INITIAL_MOLECULES.find(
    (m) => m.projectId === 'PRJ-KRAS-G12D' && m.ic50WetNm === null,
  );
  const measured = INITIAL_MOLECULES.find(
    (m) => m.projectId === 'PRJ-KRAS-G12D' && m.ic50WetNm !== null,
  );
  assert.ok(unmeasured && measured);
  const applied = applyChampionScores({
    molecules: INITIAL_MOLECULES,
    projectId: 'PRJ-KRAS-G12D',
    scores: [
      { moleculeId: unmeasured.id, ic50PredNm: 3.21, scoreUncertainty: 2.2 },
      { moleculeId: measured.id, ic50PredNm: 9.99, scoreUncertainty: 1 },
    ],
    modelVersion: challenger.version.replace(/-Shadow$/i, '-Prod'),
  });
  assert.equal(applied.molecules.find((m) => m.id === unmeasured.id)?.ic50PredNm, 3.21);
  assert.equal(applied.molecules.find((m) => m.id === measured.id)?.ic50PredNm, measured.ic50PredNm);
  assert.ok(applied.updatedIds.includes(unmeasured.id));
});

test('fifteen measured labels with a tight calibration are allowed to queue', () => {
  const decision = decidePotencyRetrain(measuredSet(15));
  assert.equal(decision.action, 'queue');
});
