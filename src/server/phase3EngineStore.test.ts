import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Phase3EngineStore } from './phase3EngineStore';
import { DatasetRegistryStore } from './datasetRegistryStore';
import { WorkbenchStore } from './workbenchStore';
import { DMTA_ROUNDS, INITIAL_MOLECULES, PROJECTS } from '../data/seedData';

function makeTempFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-p3-'));
  return path.join(dir, name);
}

test('Phase3EngineStore executes Self-Driving Lab run and ingests QC-passed results into DatasetRegistry Tier-1', () => {
  const p3 = new Phase3EngineStore(makeTempFile('p3-sdl.json'));
  const ds = new DatasetRegistryStore(makeTempFile('ds-sdl.json'));

  const krasMols = INITIAL_MOLECULES.filter((m) => m.projectId === 'PRJ-KRAS-G12D');
  const krasRounds = DMTA_ROUNDS.filter((r) => r.projectId === 'PRJ-KRAS-G12D');
  const before = ds.listSnapshots({
    projectId: 'PRJ-KRAS-G12D',
    molecules: krasMols,
    rounds: krasRounds,
  })[0];
  const beforeWetGold = before.sourceBreakdown.wetGoldCount;

  const run = p3.submitAutoLabRun({
    projectId: 'PRJ-KRAS-G12D',
    workcell: 'microplate_cell_assay',
    molecules: krasMols.slice(0, 3),
    createdBy: 'Dr. Lin (Chem)',
  });
  assert.equal(run.moleculeIds.length, 3);
  assert.equal(run.wellCount, 24);
  assert.equal(run.status, 'qc_passed');
  assert.ok(run.plateZPrime >= 0.6);

  const passedCount = run.wellResults.filter((w) => w.qcPassed).length;
  const delta = Math.max(1, passedCount * 4);
  const afterDs = ds.augmentTierCounts({
    projectId: 'PRJ-KRAS-G12D',
    wetGoldDelta: delta,
    molecules: krasMols,
    rounds: krasRounds,
  });
  assert.ok(afterDs);
  assert.equal(afterDs.sourceBreakdown.wetGoldCount, beforeWetGold + delta);

  const ingested = p3.markAutoLabRunIngested(run.runId, afterDs.datasetId);
  assert.ok(ingested);
  assert.equal(ingested.status, 'ingested');
  assert.equal(ingested.ingestedToDatasetId, afterDs.datasetId);
});

test('Phase3EngineStore builds FIH Translational PK/PD & 4-module ICH M4 IND CTD dossier and persists SHA-256 signoff', () => {
  const p3 = new Phase3EngineStore(makeTempFile('p3-ind.json'));
  const project = PROJECTS[0];
  const molecule = INITIAL_MOLECULES.find((m) => m.projectId === project.id)!;

  const initialDossier = p3.buildTranslationalIndDossier({
    project,
    molecule,
    compoundBatches: [],
    electronicSignatures: [],
    autoLabRuns: p3.listAutoLabRuns(project.id),
    auditEventCount: 12,
  });
  assert.equal(initialDossier.modules.length, 4);
  assert.ok(initialDossier.indReadinessScore > 0 && initialDossier.indReadinessScore <= 100);
  assert.ok(initialDossier.projectedFihStartDoseMg > 0);
  assert.ok(initialDossier.projectedEfficaciousDoseMg >= initialDossier.projectedFihStartDoseMg);
  assert.ok(initialDossier.therapeuticIndexFold > 0);

  const signoff = p3.recordIndModuleSignoff({
    projectId: project.id,
    moleculeId: molecule.id,
    moduleCode: 'M2.6_Pharmacology_PK_Tox',
    decision: 'approved',
    comment: '药理与 DMPK 干湿对照全部复核通过，满足 Pre-IND 递交标准。',
    signedBy: 'Dr. Lin (Chem)',
    signedRole: '药物化学',
  });
  assert.equal(signoff.sha256.length, 64);

  const refreshedDossier = p3.buildTranslationalIndDossier({
    project,
    molecule,
    compoundBatches: [],
    electronicSignatures: [],
    autoLabRuns: p3.listAutoLabRuns(project.id),
    auditEventCount: 13,
  });
  const m26 = refreshedDossier.modules.find((m) => m.moduleCode === 'M2.6_Pharmacology_PK_Tox');
  assert.ok(m26?.latestSignoff);
  assert.equal(m26?.latestSignoff?.signoffId, signoff.signoffId);
});

test('Phase3EngineStore adapts FIH Translational dosing and CMC findings for ADC modality candidates', () => {
  const p3 = new Phase3EngineStore(makeTempFile('p3-adc-ind.json'));
  const wb = new WorkbenchStore(makeTempFile('wb-adc-ind.json'));
  const created = wb.createProject({
    id: 'PRJ-CLDN182-ADC',
    code: 'NX-CLDN182-ADC',
    name: 'CLDN18.2 胃癌定点偶联 ADC',
    target: 'CLDN18.2',
    indication: 'CLDN18.2+ 晚期胃癌',
    modalities: ['adc'],
    leadScientist: 'Dr. Lin (Chem)',
  });
  const seeded = wb.seedInitialRoundMoleculesForProject(created.project, created.tppProfile);
  const adcMol = seeded.molecules[0];

  const dossier = p3.buildTranslationalIndDossier({
    project: created.project,
    molecule: adcMol,
    compoundBatches: [],
    electronicSignatures: [],
    autoLabRuns: [],
    auditEventCount: 6,
  });
  assert.equal(dossier.modality, 'adc');
  assert.equal(dossier.predictedOralBioavailabilityPct, null);
  assert.ok(dossier.dosingRegimenSummary.includes('IV Q3W'));
  const m32 = dossier.modules.find((m) => m.moduleCode === 'M3.2.S_CMC_Drug_Substance');
  assert.ok(m32?.keyFindings.some((f) => f.includes('DAR=')));
});
