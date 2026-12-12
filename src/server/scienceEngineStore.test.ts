import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ScienceEngineStore } from './scienceEngineStore';
import { DatasetRegistryStore } from './datasetRegistryStore';
import { WorkbenchStore } from './workbenchStore';
import { DMTA_ROUNDS, INITIAL_MOLECULES } from '../data/seedData';

function makeTempFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-p2-'));
  return path.join(dir, name);
}

test('ScienceEngineStore seeds multi-modality targets and marks initiated pipeline', () => {
  const store = new ScienceEngineStore(makeTempFile('science-targets.json'));
  const targets = store.listTargets();
  assert.ok(targets.length >= 5, 'Should seed at least 5 multi-modality targets');
  assert.ok(targets.some((t) => t.recommendedModality === 'adc'));
  assert.ok(targets.some((t) => t.recommendedModality === 'antibody'));
  assert.ok(targets.some((t) => t.recommendedModality === 'small_molecule'));

  const updated = store.markTargetInitiated('TGT-CLDN182-ADC', 'PRJ-CLDN182-ADC');
  assert.ok(updated);
  assert.equal(updated.initiatedProjectId, 'PRJ-CLDN182-ADC');
});

test('Physics synthetic data generation gates RMSD/ΔG QC and live-increments DatasetRegistry Tier-2', () => {
  const scienceStore = new ScienceEngineStore(makeTempFile('science-synth.json'));
  const datasetStore = new DatasetRegistryStore(makeTempFile('dataset-synth.json'));

  const projectMols = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const projectRounds = DMTA_ROUNDS.filter((r) => r.projectId === 'PRJ-KRAS-G12D');
  const beforeList = datasetStore.listSnapshots({
    projectId: 'PRJ-KRAS-G12D',
    molecules: projectMols,
    rounds: projectRounds,
  });
  assert.ok(beforeList.length > 0);
  const before = beforeList[0];
  const beforeTier2 = before.sourceBreakdown.physicsSyntheticCount;
  const beforeHash = before.sha256;

  const batch = scienceStore.generateSyntheticBatch({
    projectId: 'PRJ-KRAS-G12D',
    method: 'fep_ddg',
    targetBiasGap: '高 LipE / 低清除率盲区（FEP+ 精准补盲）',
    requestedCount: 400,
    confidenceThreshold: 0.8,
    createdBy: 'Dr. Lin (Chem)',
    linkedDatasetId: before.datasetId,
  });
  assert.equal(batch.requestedCount, 400);
  assert.equal(batch.status, 'queued');
  assert.equal(batch.passedQcCount, 0);
  assert.equal(batch.meanDeltaG, null);

  const ingested = scienceStore.ingestSyntheticRecords({
    batchId: batch.batchId,
    records: [
      { moleculeId: 'MF-108', deltaG: -10.2, rmsdAngstrom: 0.8, confidence: 0.91 },
      { moleculeId: 'MF-104', deltaG: -8.1, rmsdAngstrom: 1.4, confidence: 0.6 },
    ],
  });
  assert.ok(ingested);
  assert.equal(ingested.status, 'ingested');
  assert.equal(ingested.passedQcCount, 1);

  const after = datasetStore.augmentTierCounts({
    projectId: 'PRJ-KRAS-G12D',
    syntheticDelta: ingested.passedQcCount,
    molecules: projectMols,
    rounds: projectRounds,
  });
  assert.ok(after);
  assert.equal(after.sourceBreakdown.physicsSyntheticCount, beforeTier2 + ingested.passedQcCount);
  assert.notEqual(after.sha256, beforeHash);
});

test('External ETL ingestion runs 4-step pipeline and live-increments DatasetRegistry Tier-3', () => {
  const scienceStore = new ScienceEngineStore(makeTempFile('science-etl.json'));
  const datasetStore = new DatasetRegistryStore(makeTempFile('dataset-etl.json'));

  const projectMols = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const projectRounds = DMTA_ROUNDS.filter((r) => r.projectId === 'PRJ-KRAS-G12D');
  const before = datasetStore.listSnapshots({
    projectId: 'PRJ-KRAS-G12D',
    molecules: projectMols,
    rounds: projectRounds,
  })[0];
  const beforeTier3 = before.sourceBreakdown.externalCuratedCount;

  const job = scienceStore.runExternalIngestion({
    projectId: 'PRJ-KRAS-G12D',
    source: 'chembl',
    queryTopic: 'KRAS G12D selective allosteric inhibitors',
    createdBy: 'Dr. Lin (Chem)',
    linkedDatasetId: before.datasetId,
  });
  assert.equal(job.status, 'queued');
  assert.equal(job.rawFetchedCount, 0);
  const ingested = scienceStore.ingestExternalRecords({
    jobId: job.jobId,
    records: [
      { compoundId: 'CHEMBL1', smiles: 'CCO', activityNm: 12, sourceRecordId: 'CHEMBL1' },
      { compoundId: 'CHEMBL1-DUP', smiles: 'CCO', activityNm: 12, sourceRecordId: 'DUP' },
    ],
  });
  assert.ok(ingested);
  assert.equal(ingested.deduplicatedCount, 1);
  assert.equal(ingested.qualityPassedCount, 1);

  const after = datasetStore.augmentTierCounts({
    projectId: 'PRJ-KRAS-G12D',
    externalDelta: ingested.qualityPassedCount,
    molecules: projectMols,
    rounds: projectRounds,
  });
  assert.ok(after);
  assert.equal(after.sourceBreakdown.externalCuratedCount, beforeTier3 + ingested.qualityPassedCount);
});

test('WorkbenchStore initiates ADC and Antibody pipelines with rich biologicsProfile candidates', () => {
  const wbStore = new WorkbenchStore(makeTempFile('workbench-multimodal.json'));

  const adcCreated = wbStore.createProject({
    id: 'PRJ-CLDN182-ADC',
    code: 'NX-CLDN182-ADC',
    name: 'CLDN18.2 胃癌/胰腺癌定点偶联 ADC',
    target: 'CLDN18.2 (高选择性肿瘤抗原)',
    indication: 'CLDN18.2+ 晚期胃癌 / 胰腺导管腺癌',
    modalities: ['adc'],
    leadScientist: 'Dr. Lin (Chem)',
  });
  assert.equal(adcCreated.created, true);
  const adcSeed = wbStore.seedInitialRoundMoleculesForProject(
    adcCreated.project,
    adcCreated.tppProfile,
  );
  assert.equal(adcSeed.created, true);
  assert.ok(adcSeed.molecules.length >= 2);
  assert.equal(adcSeed.molecules[0].modality, 'adc');
  assert.ok(adcSeed.molecules[0].biologicsProfile);
  assert.equal(typeof adcSeed.molecules[0].biologicsProfile?.dar, 'number');
  assert.ok(adcSeed.molecules[0].biologicsProfile?.linkerType);
  assert.ok(adcSeed.molecules[0].biologicsProfile?.payloadClass);

  const mabCreated = wbStore.createProject({
    id: 'PRJ-TL1A-MAB',
    code: 'NX-TL1A-MAB',
    name: 'TL1A 炎症性肠病长效人源化单抗',
    target: 'TNFSF15 / TL1A (三聚体表位)',
    indication: '中重度溃疡性结肠炎 / 克罗恩病',
    modalities: ['antibody'],
    leadScientist: 'Dr. Lin (Chem)',
  });
  assert.equal(mabCreated.created, true);
  const mabSeed = wbStore.seedInitialRoundMoleculesForProject(
    mabCreated.project,
    mabCreated.tppProfile,
  );
  assert.equal(mabSeed.created, true);
  assert.ok(mabSeed.molecules.length >= 2);
  assert.equal(mabSeed.molecules[0].modality, 'antibody');
  assert.ok(mabSeed.molecules[0].biologicsProfile);
  assert.equal(typeof mabSeed.molecules[0].biologicsProfile?.secAggregationPct, 'number');
});
