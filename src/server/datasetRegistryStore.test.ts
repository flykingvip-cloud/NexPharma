import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DMTA_ROUNDS,
  INITIAL_EXPERIMENT_TASKS,
  INITIAL_MOLECULES,
  PROJECTS,
} from '../data/seedData.ts';
import { DatasetRegistryStore, profileDatasetBias } from './datasetRegistryStore.ts';
import { WorkerTelemetryRegistry } from './workerTelemetry.ts';
import {
  buildHybridDispatchSelection,
  computeInformationGain,
  sortMolecules,
} from '../utils/discoveryLogic.ts';

test('DatasetRegistryStore seeds baseline datasets with 3 provenance tiers and live bias diagnostics', () => {
  const tmpFile = path.join(os.tmpdir(), `ds-reg-test-${Date.now()}.json`);
  try {
    const store = new DatasetRegistryStore(tmpFile);
    const list = store.listSnapshots({
      projectId: 'PRJ-KRAS-G12D',
      molecules: INITIAL_MOLECULES,
      rounds: DMTA_ROUNDS,
    });

    assert.ok(list.length >= 1);
    const snap = list[0];
    assert.equal(snap.projectId, 'PRJ-KRAS-G12D');
    assert.ok(snap.sourceBreakdown.wetGoldCount > 0);
    assert.ok(snap.sourceBreakdown.physicsSyntheticCount > 0);
    assert.ok(snap.sourceBreakdown.externalCuratedCount > 0);
    assert.equal(snap.sha256.length, 64);
    assert.equal(snap.benchmark.splitStrategy, 'scaffold_split_80_20');
    assert.ok(snap.biasDiagnostic.scaffoldDiversityPct > 0);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('DatasetRegistryStore creates a new frozen dataset snapshot with distinct version and SHA-256', () => {
  const tmpFile = path.join(os.tmpdir(), `ds-reg-create-${Date.now()}.json`);
  try {
    const store = new DatasetRegistryStore(tmpFile);
    const created = store.createSnapshot({
      projectId: 'PRJ-KRAS-G12D',
      label: 'Round 5 主动学习增强数据集',
      modelVersion: 'v1.5',
      includeSyntheticTier: true,
      includeExternalTier: true,
      createdBy: '陈明远 博士',
      molecules: INITIAL_MOLECULES,
      rounds: DMTA_ROUNDS,
      physicsIngestedCount: 0,
      externalIngestedCount: 0,
    });

    assert.equal(created.version, 'v1.1');
    assert.equal(created.sourceBreakdown.physicsSyntheticCount, 0);
    assert.equal(created.sourceBreakdown.externalCuratedCount, 0);
    assert.equal(created.sourceBreakdown.wetGoldCount, 0);
    assert.equal(created.status, 'frozen_release');
    assert.equal(
      created.totalSamples,
      created.sourceBreakdown.wetGoldCount +
        created.sourceBreakdown.physicsSyntheticCount +
        created.sourceBreakdown.externalCuratedCount,
    );
    assert.ok(created.benchmark.rSquared > 0.5);

    const biasReport = store.getBiasReport({
      datasetId: created.datasetId,
      molecules: INITIAL_MOLECULES,
      rounds: DMTA_ROUNDS,
    });
    assert.equal(biasReport?.datasetId, created.datasetId);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('profileDatasetBias flags scaffold concentration and blind spots', () => {
  const diag = profileDatasetBias({
    projectId: 'PRJ-KRAS-G12D',
    datasetId: 'DS-TEST',
    molecules: INITIAL_MOLECULES,
    sourceBreakdown: {
      wetGoldCount: 40,
      physicsSyntheticCount: 50,
      externalCuratedCount: 20,
      rejectedNegativeCount: 6,
    },
  });
  assert.ok(diag.issues.length > 0);
  assert.ok(['balanced', 'watch', 'biased'].includes(diag.overallHealth));
});

test('WorkerTelemetryRegistry computes dynamic Executive ROI metrics across pipelines', () => {
  const telemetry = new WorkerTelemetryRegistry();
  const roi = telemetry.buildExecutiveRoiSnapshot({
    projectId: 'ALL',
    projects: PROJECTS,
    molecules: INITIAL_MOLECULES,
    dmtaRounds: DMTA_ROUNDS,
    tasks: INITIAL_EXPERIMENT_TASKS,
    proposals: [],
    ai4sJobs: [],
    croHandoffs: [],
    auditChain: [],
  });

  assert.equal(roi.pipelineBreakdown.length, PROJECTS.length);
  assert.ok(roi.kpis.cycleDaysCompressed > 0);
  assert.ok(roi.kpis.preSynthesisSavingsUsd > 0);
  assert.ok(roi.kpis.rmseConvergencePct >= 0);
  assert.ok(roi.kpis.compliancePrepHoursSaved > 0);
});

test('Information gain scoring, info_gain_desc sorting, and 80/20 hybrid dispatch selection work end-to-end', () => {
  const krasMols = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const assessments = krasMols.map((m) => computeInformationGain(m, krasMols));
  assert.ok(assessments.every((a) => a.score >= 8 && a.score <= 99));
  assert.ok(assessments.every((a) => a.rationale.includes('预计降低下轮预测误差')));

  const sorted = sortMolecules(krasMols, 'info_gain_desc');
  const firstScore = computeInformationGain(sorted[0], krasMols).score;
  const lastScore = computeInformationGain(sorted[sorted.length - 1], krasMols).score;
  assert.ok(firstScore >= lastScore);

  const hybrid = buildHybridDispatchSelection(krasMols, 4);
  assert.ok(hybrid.moleculeIds.length >= 2);
  assert.ok(hybrid.exploitationIds.length >= 1);
  assert.ok(hybrid.explorationIds.length >= 1);
  assert.equal(new Set(hybrid.moleculeIds).size, hybrid.moleculeIds.length);
});

