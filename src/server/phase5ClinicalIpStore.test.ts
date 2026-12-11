import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Phase5ClinicalIpStore } from './phase5ClinicalIpStore';
import { Phase3EngineStore } from './phase3EngineStore';
import { INITIAL_MOLECULES, PROJECTS } from '../data/seedData';

function makeTempFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-p5-'));
  return path.join(dir, name);
}

test('Phase5ClinicalIpStore loads seeded IP FTO landscape, screens candidate molecule, and mitigates risk with SHA-256', () => {
  const store = new Phase5ClinicalIpStore(makeTempFile('p5-ip.json'));
  const project = PROJECTS[0];
  const mol = INITIAL_MOLECULES.find((m) => m.projectId === project.id)!;

  const initial = store.getIpLandscape(project);
  assert.ok(initial.patents.length >= 2);
  assert.ok(initial.competitors.length >= 2);

  const screened = store.screenCandidateFto({
    project,
    molecule: mol,
    actor: '林致远 (项目负责人)',
  });
  assert.equal(screened.projectId, project.id);
  assert.equal(screened.screenedMoleculeId, mol.id);
  assert.equal(screened.sha256.length, 64);

  const unmitigated = initial.patents.find((p) => !p.mitigated);
  assert.ok(unmitigated, 'should have an unmitigated seed patent to verify mitigation');

  const mitRes = store.mitigatePatentRisk({
    patentId: unmitigated.patentId,
    note: '已完成骨架跃迁并取得外部专利代理师 FTO 无侵权意见书。',
    actor: '林致远 (项目负责人)',
  });
  assert.equal(mitRes.ok, true);
  if (mitRes.ok) {
    assert.equal(mitRes.patent.mitigated, true);
    assert.equal(mitRes.patent.riskLevel, 'clear');
    assert.notEqual(mitRes.patent.sha256, unmitigated.sha256);
  }
});

test('Phase5ClinicalIpStore simulates BOIN vs 3+3 clinical trial with biomarker enrichment and freezes protocol draft', () => {
  const p5 = new Phase5ClinicalIpStore(makeTempFile('p5-clin.json'));
  const p3 = new Phase3EngineStore(makeTempFile('p3-clin.json'));
  const project = PROJECTS[0];
  const mol = INITIAL_MOLECULES.find((m) => m.projectId === project.id)!;

  const dossier = p3.buildTranslationalIndDossier({
    project,
    molecule: mol,
    compoundBatches: [],
    electronicSignatures: [],
    autoLabRuns: [],
    auditEventCount: 10,
  });

  const simAllComers = p5.simulateClinicalProtocol({
    project,
    molecule: mol,
    dossier,
    escalationDesign: 'three_plus_three',
    biomarkerStrategy: 'all_comers',
    targetSampleSize: 48,
  });

  const simBoinCdx = p5.simulateClinicalProtocol({
    project,
    molecule: mol,
    dossier,
    escalationDesign: 'boin',
    biomarkerStrategy: 'companion_dx_strict',
    targetSampleSize: 48,
  });

  assert.equal(simBoinCdx.cohorts.length, 5);
  assert.ok(
    simBoinCdx.projectedOrrPct > simAllComers.projectedOrrPct,
    'biomarker enrichment should improve projected ORR over all-comers',
  );
  assert.ok(
    simBoinCdx.projectedPowerPct > simAllComers.projectedPowerPct,
    'BOIN + CDx enrichment should increase statistical power',
  );
  assert.ok(simBoinCdx.estimatedCostSavingsWan > simAllComers.estimatedCostSavingsWan);

  const frozen = p5.freezeClinicalProtocol({
    project,
    molecule: mol,
    dossier,
    escalationDesign: 'boin',
    biomarkerStrategy: 'companion_dx_strict',
    targetSampleSize: 48,
    actor: '林致远 (项目负责人)',
  });
  assert.equal(frozen.frozen, true);
  assert.equal(frozen.sha256.length, 64);

  const loaded = p5.getFrozenProtocol(project.id, mol.id);
  assert.ok(loaded);
  assert.equal(loaded?.protocolId, frozen.protocolId);
});
