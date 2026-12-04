import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCroAssayBatch,
  computeActiveLearningReadiness,
  computeDryWetDeviation,
  computeMatchedMolecularPairs,
  computeStageMetrics,
  evaluateParetoFront,
  evaluateTppCompliance,
  filterMolecules,
  getMoleculeInventorySummary,
  parseCroAssayCsv,
  reserveBatchInventory,
  runActiveLearningRetrain,
  sortMolecules,
  syncMoleculeWetLabData,
  validateDispatchForm,
} from './discoveryLogic';
import {
  DMTA_ROUNDS,
  INITIAL_ASSAY_BATCHES,
  INITIAL_COMPOUND_BATCHES,
  INITIAL_MOLECULES,
  INITIAL_TPP_PROFILES,
  PIPELINE_STAGES,
} from '../data/seedData';
import type { AssayImportBatch, MetricWithCI } from '../types/discovery';

test('filterMolecules filters by project, modality, stage, uncertainty, and search query', () => {
  const allKras = filterMolecules(INITIAL_MOLECULES, {
    projectId: 'PRJ-KRAS-G12D',
    stage: 'all',
    modality: 'all',
    hypothesis: 'all',
    status: 'all',
    minScore: 0,
    maxUncertainty: 20,
    minFeasibility: 0,
    onlyAnomalies: false,
    searchQuery: '',
  });
  assert.equal(allKras.length, 11);

  const peptidesOnly = filterMolecules(INITIAL_MOLECULES, {
    projectId: 'PRJ-KRAS-G12D',
    stage: 'all',
    modality: 'peptide',
    hypothesis: 'all',
    status: 'all',
    minScore: 0,
    maxUncertainty: 20,
    minFeasibility: 0,
    onlyAnomalies: false,
    searchQuery: '',
  });
  assert.equal(peptidesOnly.length, 3);
  assert.ok(peptidesOnly.every((m) => m.modality === 'peptide'));

  const anomaliesOnly = filterMolecules(INITIAL_MOLECULES, {
    projectId: 'PRJ-KRAS-G12D',
    stage: 'all',
    modality: 'all',
    hypothesis: 'all',
    status: 'all',
    minScore: 0,
    maxUncertainty: 20,
    minFeasibility: 0,
    onlyAnomalies: true,
    searchQuery: '',
  });
  assert.ok(anomaliesOnly.length >= 3);
  assert.ok(anomaliesOnly.some((m) => m.id === 'MF-097'));

  const searchResult = filterMolecules(INITIAL_MOLECULES, {
    projectId: 'PRJ-KRAS-G12D',
    stage: 'all',
    modality: 'all',
    hypothesis: 'all',
    status: 'all',
    minScore: 0,
    maxUncertainty: 20,
    minFeasibility: 0,
    onlyAnomalies: false,
    searchQuery: 'MF-108',
  });
  assert.equal(searchResult.length, 1);
  assert.equal(searchResult[0].id, 'MF-108');
});

test('sortMolecules orders correctly by score descending and IC50 ascending', () => {
  const kras = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const byScore = sortMolecules(kras, 'score_desc');
  assert.equal(byScore[0].id, 'MF-108');
  assert.ok(byScore[0].compositeScore >= byScore[1].compositeScore);

  const byIc50 = sortMolecules(kras, 'ic50_asc');
  assert.equal(byIc50[0].id, 'MF-108');
  assert.equal(byIc50[0].ic50WetNm, 1.8);
});

test('computeDryWetDeviation detects high fold deviation on log-scale IC50 and handles pending wet data', () => {
  const highDevMetric: MetricWithCI = {
    label: 'IC50',
    key: 'ic50',
    unit: 'nM',
    predicted: 8.2,
    ciLow: 4.9,
    ciHigh: 13.6,
    wetMeasured: 68.4,
    targetThreshold: '< 15 nM',
    higherIsBetter: false,
    scale: 'log',
    deviationAlertPct: 50,
  };
  const res = computeDryWetDeviation(highDevMetric);
  assert.equal(res.hasWetData, true);
  assert.equal(res.isHighDeviation, true);
  assert.equal(res.direction, 'worse');
  assert.ok((res.foldChange ?? 0) > 8);

  const pendingMetric: MetricWithCI = {
    ...highDevMetric,
    wetMeasured: null,
  };
  const pendingRes = computeDryWetDeviation(pendingMetric);
  assert.equal(pendingRes.hasWetData, false);
  assert.equal(pendingRes.direction, 'pending');
  assert.equal(pendingRes.isHighDeviation, false);
});

test('computeStageMetrics computes conversion and elimination rates per project and modality', () => {
  const summaryAll = computeStageMetrics(PIPELINE_STAGES, INITIAL_MOLECULES, 'PRJ-KRAS-G12D', 'all');
  assert.equal(summaryAll.length, 6);
  const wetStage = summaryAll.find((s) => s.stage.id === 'wet_lab');
  assert.ok(wetStage);
  assert.ok(wetStage.activeCandidateCount >= 3);
  assert.equal(
    Number((wetStage.conversionRatePct + wetStage.eliminationRatePct).toFixed(1)),
    100.0,
  );
});

test('validateDispatchForm rejects empty required fields and accepts valid payload', () => {
  const invalid = validateDispatchForm({
    moleculeIds: [],
    taskType: '化学合成',
    croPartner: '',
    sampleAmountMg: 0,
    concentrationGradient: '',
    controlGroup: '',
    priority: '高',
    dueDate: '',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.moleculeIds);
  assert.ok(invalid.errors.croPartner);
  assert.ok(invalid.errors.sampleAmountMg);

  const valid = validateDispatchForm({
    moleculeIds: ['MF-108'],
    taskType: '体外生化/细胞测定',
    croPartner: '内部肿瘤细胞学平台',
    sampleAmountMg: 25,
    concentrationGradient: '10 点 3 倍稀释',
    controlGroup: 'DMSO + 阳性参比',
    priority: '高',
    dueDate: '2026-12-10',
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});

test('evaluateParetoFront identifies non-dominated candidates', () => {
  const kras = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const front = evaluateParetoFront(kras);
  assert.ok(front.includes('MF-108'));
  assert.ok(!front.includes('MF-089'));
});

test('syncMoleculeWetLabData synchronizes both dryWetMetrics and admetTable consistently', () => {
  const withPending = INITIAL_MOLECULES.find((m) =>
    m.admetTable.some((r) => r.wetValue === null),
  );
  assert.ok(withPending, 'Expected at least one seed molecule with pending admetTable wetValue');

  const synced = syncMoleculeWetLabData(
    withPending,
    'LIMS-TEST-BATCH',
    'LIMS 实时回流完成',
    '2026-12-03 17:00',
  );
  assert.ok(synced.dryWetMetrics.every((m) => m.wetMeasured !== null));
  assert.ok(synced.admetTable.every((r) => r.wetValue !== null));
  assert.ok(synced.ic50WetNm !== null);
});

test('DMTA_ROUNDS provides isolated round histories for both KRAS and TYK2 pipelines', () => {
  const krasRounds = DMTA_ROUNDS.filter((r) => r.projectId === 'PRJ-KRAS-G12D');
  const tyk2Rounds = DMTA_ROUNDS.filter((r) => r.projectId === 'PRJ-TYK2-JH2');
  assert.equal(krasRounds.length, 4);
  assert.equal(tyk2Rounds.length, 3);
  assert.equal(tyk2Rounds[tyk2Rounds.length - 1].modelVersion, 'v1.2');
});

test('evaluateTppCompliance evaluates pipeline thresholds and recomputes weighted MPO dynamically', () => {
  const mf108 = INITIAL_MOLECULES.find((m) => m.id === 'MF-108')!;
  const krasTpp = INITIAL_TPP_PROFILES['PRJ-KRAS-G12D'];
  const baseEval = evaluateTppCompliance(mf108, krasTpp);
  assert.equal(baseEval.allPassed, true);
  assert.equal(baseEval.passedCount, 5);
  assert.ok(baseEval.mpoScore > 85);

  const strictTpp = {
    ...krasTpp,
    thresholds: {
      ...krasTpp.thresholds,
      maxIc50Nm: 1.0,
    },
    weights: {
      potency: 5,
      selectivity: 5,
      adme: 5,
      safety: 5,
      synthesizability: 80,
    },
  };
  const strictEval = evaluateTppCompliance(mf108, strictTpp);
  assert.equal(strictEval.allPassed, false);
  assert.equal(strictEval.checks.find((c) => c.key === 'ic50')?.passed, false);
  assert.notEqual(strictEval.mpoScore, baseEval.mpoScore);
});

test('computeMatchedMolecularPairs identifies single R-group SAR transformations across pipelines', () => {
  const kras = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const krasPairs = computeMatchedMolecularPairs(kras);
  assert.ok(krasPairs.length >= 4);
  const leadPair = krasPairs.find((p) => p.id === 'MF-104->MF-108');
  assert.ok(leadPair, 'Expected MF-104->MF-108 matched pair');
  assert.equal(leadPair.transformPosition, 'R1');
  assert.ok(leadPair.ic50FoldImprovement > 1.5);

  const r2Pair = krasPairs.find((p) => p.id === 'MF-072->MF-104');
  assert.ok(r2Pair, 'Expected MF-072->MF-104 matched pair');
  assert.equal(r2Pair.transformPosition, 'R2');

  const tyk2 = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-TYK2-JH2');
  const tyk2Pairs = computeMatchedMolecularPairs(tyk2);
  const deutPair = tyk2Pairs.find((p) => p.id === 'TY-160->TY-204');
  assert.ok(deutPair, 'Expected TY-160->TY-204 deuteration pair');
  assert.ok(deutPair.deltaMetabolic > 0);
});

test('parseCroAssayCsv & applyCroAssayBatch validate Plate QC, flag >=5x outliers, and update wet metrics', () => {
  const kras = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');

  const passCsv = [
    'molecule_id,ic50_wet_nm,herg_ic50_um,solubility_ug_ml,microsome_t12_min,hill_slope,z_prime,s_b_ratio',
    'MF-115,4.1,26.5,72,68,1.02,0.81,7.2',
  ].join('\n');
  const passParsed = parseCroAssayCsv(passCsv, kras);
  assert.equal(passParsed.qcStatus, 'pass');
  assert.equal(passParsed.matchedCount, 1);
  assert.equal(passParsed.outlierCount, 0);

  const outlierCsv = [
    'molecule_id,ic50_wet_nm,herg_ic50_um,solubility_ug_ml,microsome_t12_min,hill_slope,z_prime,s_b_ratio',
    'MF-115,38.0,12.0,18,25,1.08,0.68,5.5',
    'MF-104,3.1,24.0,68,61,1.05,0.42,4.2',
  ].join('\n');
  const outlierParsed = parseCroAssayCsv(outlierCsv, kras);
  assert.equal(outlierParsed.qcStatus, 'warn');
  assert.equal(outlierParsed.matchedCount, 2);
  assert.equal(outlierParsed.outlierCount, 2);
  assert.ok(outlierParsed.rows[0].isOutlier);
  assert.ok((outlierParsed.rows[0].foldVsPredicted ?? 0) >= 5.0);
  assert.ok(outlierParsed.rows[1].qcFlags.some((f) => f.includes("Z'")));

  const batch: AssayImportBatch = {
    batchId: 'QC-TEST-001',
    projectId: 'PRJ-KRAS-G12D',
    protocolVersion: 'SOP-KRAS-TR-FRET-v2.4',
    croPartner: '药明康德生物测定部',
    importedAt: '2026-12-03 17:30',
    importedBy: '陈明远 博士',
    rowCount: 2,
    outlierCount: 2,
    zPrime: outlierParsed.avgZPrime,
    signalToBackground: outlierParsed.avgSignalToBackground,
    positiveCtrlIc50Nm: 2.1,
    qcStatus: outlierParsed.qcStatus,
  };

  const updated = applyCroAssayBatch(kras, outlierParsed.rows, batch);
  const mf115 = updated.find((m) => m.id === 'MF-115')!;
  assert.equal(mf115.ic50WetNm, 38.0);
  assert.ok(mf115.anomalyFlags.some((f) => f.startsWith('CRO 质控回流')));
  assert.ok(mf115.dryWetMetrics.some((m) => m.label.toLowerCase().includes('ic50') && m.wetMeasured === 38.0));
  assert.ok(mf115.dryWetMetrics.some((m) => m.label.includes('微粒体') && m.wetMeasured === 25));
  assert.ok(mf115.admetTable.some((r) => r.name.toLowerCase().includes('herg') && r.wetValue === '12 μM'));
});

test('getMoleculeInventorySummary and reserveBatchInventory track low stock and deduct preferred lot mg', () => {
  const mf104Summary = getMoleculeInventorySummary('MF-104', INITIAL_COMPOUND_BATCHES);
  assert.equal(mf104Summary.lowStock, true);
  assert.equal(mf104Summary.totalMg, 12);

  const mf108Summary = getMoleculeInventorySummary('MF-108', INITIAL_COMPOUND_BATCHES);
  assert.equal(mf108Summary.lowStock, false);
  assert.equal(mf108Summary.batchCount, 2);

  const reserved = reserveBatchInventory(
    INITIAL_COMPOUND_BATCHES,
    ['MF-108', 'MF-104'],
    25,
    'LOT-MF108-A',
  );
  assert.equal(reserved.insufficientMolecules.length, 1);
  assert.equal(reserved.insufficientMolecules[0].moleculeId, 'MF-104');
  assert.equal(reserved.deductedLots.length, 1);
  assert.equal(reserved.deductedLots[0].lotId, 'LOT-MF108-A');
  assert.equal(reserved.deductedLots[0].remainingMg, 120);
});

test('computeActiveLearningReadiness and runActiveLearningRetrain publish next version and tighten uncertainty', () => {
  const krasMols = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const krasRounds = DMTA_ROUNDS.filter((r) => r.projectId === 'PRJ-KRAS-G12D');
  const krasBatches = INITIAL_ASSAY_BATCHES.filter((b) => b.projectId === 'PRJ-KRAS-G12D');

  const readiness = computeActiveLearningReadiness(krasMols, krasRounds, krasBatches);
  assert.ok(readiness.wetMeasuredCount >= 3);
  assert.equal(readiness.currentModelVersion, 'v1.3');
  assert.equal(readiness.nextModelVersion, 'v1.4');

  const mf115Before = INITIAL_MOLECULES.find((m) => m.id === 'MF-115')!;
  const retrained = runActiveLearningRetrain(
    INITIAL_MOLECULES,
    DMTA_ROUNDS,
    'PRJ-KRAS-G12D',
    'weighted_outliers',
    '陈明远 博士',
    '2026-12-03 18:00',
  );
  assert.equal(retrained.newRound.modelVersion, 'v1.4');
  assert.ok(retrained.newRound.potencyRmse < krasRounds[krasRounds.length - 1].potencyRmse);
  const mf115After = retrained.nextMolecules.find((m) => m.id === 'MF-115')!;
  assert.equal(mf115After.modelVersion, 'v1.4');
  assert.ok(mf115After.scoreUncertainty < mf115Before.scoreUncertainty);
});
