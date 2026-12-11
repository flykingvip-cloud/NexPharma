import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  evaluateReleaseGate,
  ModelRegistryStore,
} from './modelRegistryStore';
import { DatasetRegistryStore } from './datasetRegistryStore';
import { WorkbenchStore } from './workbenchStore';
import { ScienceEngineStore } from './scienceEngineStore';
import { Phase3EngineStore } from './phase3EngineStore';
import { DMTA_ROUNDS, INITIAL_MOLECULES } from '../data/seedData';
import type { ModelEvalMetrics } from '../types/discovery';

function makeTempFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-p4-'));
  return path.join(dir, name);
}

test('ModelRegistryStore registers offline blind-eval Challenger bound to dataset SHA-256 and promotes atomically', () => {
  const modelStore = new ModelRegistryStore(makeTempFile('models.json'));
  const datasetStore = new DatasetRegistryStore(makeTempFile('datasets.json'));

  const before = modelStore.listModels('PRJ-KRAS-G12D');
  assert.ok(before.length >= 2, 'should seed Champion and Challenger for PRJ-KRAS-G12D');
  const initialChampion = before.find((m) => m.stage === 'champion_prod');
  assert.ok(initialChampion);

  const krasMols = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const krasRounds = DMTA_ROUNDS.filter((r) => r.projectId === 'PRJ-KRAS-G12D');
  const snapshot = datasetStore.listSnapshots({
    projectId: 'PRJ-KRAS-G12D',
    molecules: krasMols,
    rounds: krasRounds,
  })[0];
  assert.ok(snapshot, 'dataset snapshot should exist');

  const evaluated = modelStore.registerAndEvaluateModel({
    projectId: 'PRJ-KRAS-G12D',
    name: 'NexPotency-3D-GNN · Phase4 盲评挑战版',
    taskDomain: 'potency_selectivity',
    modalityScope: 'small_molecule',
    dataset: snapshot,
    createdBy: '林致远',
  });

  assert.equal(evaluated.stage, 'challenger_shadow');
  assert.equal(evaluated.trainingDatasetId, snapshot.datasetId);
  assert.equal(evaluated.trainingDatasetSha256, snapshot.sha256.slice(0, 32));
  assert.equal(evaluated.gatePassed, true);

  const promotedRes = modelStore.promoteChallengerToChampion({
    modelId: evaluated.modelId,
    promotedBy: '林致远 (项目负责人)',
  });
  assert.equal(promotedRes.ok, true);
  if (promotedRes.ok) {
    assert.equal(promotedRes.promoted.stage, 'champion_prod');
    assert.equal(promotedRes.archivedChampionId, initialChampion.modelId);
    assert.ok(promotedRes.promoted.version.endsWith('-Prod'));
  }

  const archivedOld = modelStore.getModelById(initialChampion.modelId);
  assert.equal(archivedOld?.stage, 'archived');

  // Re-promoting current champion returns HTTP 409 conflict
  const dupRes = modelStore.promoteChallengerToChampion({
    modelId: evaluated.modelId,
    promotedBy: '林致远 (项目负责人)',
  });
  assert.equal(dupRes.ok, false);
  if (!dupRes.ok) {
    assert.equal(dupRes.status, 409);
  }
});

test('evaluateReleaseGate blocks promotion when Scaffold-Split R2, ECE, or Temporal RMSE fails threshold', () => {
  const modelStore = new ModelRegistryStore(makeTempFile('models-gate.json'));
  const champion = modelStore
    .listModels('PRJ-KRAS-G12D')
    .find((m) => m.stage === 'champion_prod')!;

  const badMetrics: ModelEvalMetrics = {
    scaffoldSplitR2: 0.65,
    temporalSplitRmse: 0.59,
    eceCalibrationError: 0.11,
    top10EnrichmentFold: 3.1,
    inferenceLatencyMs: 42,
  };

  const gate = evaluateReleaseGate(badMetrics, champion);
  assert.equal(gate.passed, false);
  assert.match(gate.summary, /Scaffold-Split R²/);
  assert.match(gate.summary, /ECE/);
  assert.match(gate.summary, /Temporal RMSE/);
});

test('mRNA/LNP target initiates pipeline with nucleicAcidLnpProfile candidates and adapts IND translational dossier', () => {
  const scienceStore = new ScienceEngineStore(makeTempFile('science.json'));
  const workbenchStore = new WorkbenchStore(makeTempFile('workbench.json'));
  const phase3Store = new Phase3EngineStore(makeTempFile('phase3.json'));

  const targets = scienceStore.listTargets();
  const mrnaTarget = targets.find((t) => t.targetId === 'TGT-KRAS-MRNA-VAX');
  assert.ok(mrnaTarget, 'should seed mRNA/LNP target TGT-KRAS-MRNA-VAX');
  assert.equal(mrnaTarget.recommendedModality, 'mrna_lnp');

  const created = workbenchStore.createProject({
    id: 'PRJ-MRNA-KRAS-TEST',
    code: 'NP-MRNA-TEST',
    name: 'KRAS 多新抗原 mRNA 肿瘤疫苗测试管线',
    target: mrnaTarget.geneSymbol,
    indication: mrnaTarget.indications.join(' / '),
    modalities: ['mrna_lnp'],
    leadScientist: '林致远',
  });
  assert.equal(created.created, true);

  const seeded = workbenchStore.seedInitialRoundMoleculesForProject(
    created.project,
    created.tppProfile,
  );
  assert.equal(seeded.created, true);
  assert.equal(seeded.molecules.length, 3);

  const firstMol = seeded.molecules[0];
  assert.equal(firstMol.modality, 'mrna_lnp');
  assert.ok(firstMol.nucleicAcidLnpProfile, 'mRNA/LNP candidate must carry nucleicAcidLnpProfile');
  assert.ok(firstMol.nucleicAcidLnpProfile.particleSizeNm > 0);
  assert.ok(firstMol.nucleicAcidLnpProfile.encapsulationPct >= 90);

  const dossier = phase3Store.buildTranslationalIndDossier({
    project: created.project,
    molecule: firstMol,
    compoundBatches: [],
    electronicSignatures: [],
    autoLabRuns: [],
    auditEventCount: 6,
  });
  assert.equal(dossier.modality, 'mrna_lnp');
  assert.equal(dossier.predictedOralBioavailabilityPct, null);
  assert.match(dossier.dosingRegimenSummary, /LNP/);
  const cmcModule = dossier.modules.find((m) => m.moduleCode === 'M3.2.S_CMC_Drug_Substance');
  assert.ok(cmcModule);
  assert.ok(
    cmcModule.keyFindings.some((f) => f.includes('LNP') || f.includes('包封率')),
    'M3.2.S findings should include LNP formulation and encapsulation details',
  );
});
