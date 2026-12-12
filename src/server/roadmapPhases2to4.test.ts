import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ByomRegistryStore,
  validateByomEndpointUrl,
} from './byomRegistryStore.ts';
import {
  computePopulationUnionCoverage,
  getDefaultPopulationMarkers,
  PlatformAssetStore,
} from './platformAssetStore.ts';
import {
  calculateCmcCogsSnapshot,
  Phase4CmcRegStore,
} from './phase4CmcRegStore.ts';

function makeTempFile(name: string): { dir: string; filePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `nexpharma-${name}-`));
  return { dir, filePath: path.join(dir, `${name}.json`) };
}

test('Phase 2 BYOM: SSRF validation blocks cloud metadata, loopback, private IP, HTTP, and embedded creds', () => {
  const blockedUrls = [
    'http://169.254.169.254/latest/meta-data/',
    'https://169.254.169.254/computeMetadata/v1/',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://127.0.0.1:8080/predict',
    'https://localhost/v1/predict',
    'https://10.0.0.12/v1/predict',
    'https://192.168.1.20/v1/predict',
    'http://ai4s.pharma.example.com/v1/predict',
    'https://user:pass@ai4s.pharma.example.com/v1/predict',
  ];
  for (const url of blockedUrls) {
    const res = validateByomEndpointUrl(url);
    assert.equal(res.ok, false, `Expected ${url} to be rejected`);
  }

  const valid = validateByomEndpointUrl('https://ai4s.pharma.example.com/v1/predict/');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.normalizedUrl, 'https://ai4s.pharma.example.com/v1/predict');
  }
});

test('Phase 2 BYOM: registers with env-key binding, refuses plaintext secrets, and probes honestly', async () => {
  const { dir, filePath } = makeTempFile('byom');
  try {
    const store = new ByomRegistryStore(filePath);

    // Rejects lowercase / plaintext secret instead of ENV_VAR_NAME
    const badKey = store.registerModel({
      projectId: 'PRJ-KRAS-G12D',
      name: '自研模型 A',
      vendorOrTeam: '计算化学组',
      taskDomain: 'potency_selectivity',
      endpointUrl: 'https://model.pharma.example.com/v1/infer',
      protocol: 'rest_json',
      authScheme: 'bearer_env',
      authEnvKey: 'sk-plaintext-secret-1234',
      registeredBy: '陈明远 博士',
    });
    assert.equal(badKey.ok, false);
    if (!badKey.ok) assert.equal(badKey.error, 'INVALID_AUTH_ENV_KEY');

    // Valid registration
    const created = store.registerModel({
      projectId: 'PRJ-KRAS-G12D',
      name: '企业自研 KRAS-GNN-v3',
      vendorOrTeam: '计算化学组',
      taskDomain: 'potency_selectivity',
      endpointUrl: 'https://model.pharma.example.com/v1/infer',
      protocol: 'rest_json',
      authScheme: 'bearer_env',
      authEnvKey: 'TEST_BYOM_UNIT_TOKEN',
      predictionField: 'ic50_nm',
      uncertaintyField: 'sigma_log',
      registeredBy: '陈明远 博士',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    // Missing env var -> honest unreachable without sending request
    delete process.env.TEST_BYOM_UNIT_TOKEN;
    const missingEnvProbe = await store.probeModel(created.model.byomId, {
      moleculeId: 'MF-108',
      smilesOrSeq: 'CCO',
      target: 'KRAS G12D',
    });
    assert.equal(missingEnvProbe.ok, true);
    if (missingEnvProbe.ok) {
      assert.equal(missingEnvProbe.reachable, false);
      assert.equal(missingEnvProbe.model.healthStatus, 'unreachable');
      assert.match(missingEnvProbe.model.lastProbeSummary, /TEST_BYOM_UNIT_TOKEN/);
    }

    // With env var + mock fetch returning valid schema + holdout metrics -> healthy
    process.env.TEST_BYOM_UNIT_TOKEN = 'unit-secret-token';
    let capturedAuthHeader = '';
    const mockFetch: typeof fetch = async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuthHeader = headers.Authorization || '';
      return new Response(
        JSON.stringify({
          ic50_nm: 2.4,
          sigma_log: 0.18,
          holdout: {
            scaffoldSplitR2: 0.86,
            temporalSplitRmse: 0.34,
            eceCalibrationError: 0.041,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const okProbe = await store.probeModel(
      created.model.byomId,
      { moleculeId: 'MF-108', smilesOrSeq: 'CCO', target: 'KRAS G12D' },
      mockFetch,
    );
    assert.equal(capturedAuthHeader, 'Bearer unit-secret-token');
    assert.equal(okProbe.ok, true);
    if (okProbe.ok) {
      assert.equal(okProbe.reachable, true);
      assert.equal(okProbe.model.healthStatus, 'healthy');
      assert.equal(okProbe.holdoutMetrics?.scaffoldSplitR2, 0.86);
    }

    // Persistence check across store reload
    const reloaded = new ByomRegistryStore(filePath);
    const persisted = reloaded.getModelById(created.model.byomId);
    assert.equal(persisted?.healthStatus, 'healthy');
  } finally {
    delete process.env.TEST_BYOM_UNIT_TOKEN;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 3A & 3B: Platform Asset cross-pipeline reuse, union coverage math, and 5-stage personalized track', () => {
  const { dir, filePath } = makeTempFile('phase3-platform');
  try {
    const store = new PlatformAssetStore(filePath);

    const created = store.createAsset({
      name: 'NX-LNP-LUNG-09 肺靶向可电离脂质',
      category: 'lnp_lipid',
      modalityScope: 'mrna_lnp',
      keySpec: '粒径 82 nm · 肺/肝比 6.4x · 包封率 93%',
      sourceProjectId: 'PRJ-KRAS-G12D',
      summary: '经动物体内生物分布验证的肺部富集脂质纳米粒平台组件。',
      owner: '制剂平台组',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    // First adoption into PRJ-TYK2-JH2
    const adopt1 = store.adoptAssetIntoProject({
      assetId: created.asset.assetId,
      projectId: 'PRJ-TYK2-JH2',
      adoptedBy: '林知行 博士',
      note: '跨管线复用测试',
    });
    assert.equal(adopt1.ok, true);
    if (adopt1.ok) {
      assert.equal(adopt1.alreadyAdopted, false);
      assert.equal(adopt1.asset.adoptions.length, 1);
    }

    // Second adoption into same project is idempotent
    const adopt2 = store.adoptAssetIntoProject({
      assetId: created.asset.assetId,
      projectId: 'PRJ-TYK2-JH2',
      adoptedBy: '林知行 博士',
      note: '重复复用幂等校验',
    });
    assert.equal(adopt2.ok, true);
    if (adopt2.ok) {
      assert.equal(adopt2.alreadyAdopted, true);
      assert.equal(adopt2.asset.adoptions.length, 1);
    }

    // Mathematical cohort union coverage: 1 - (1 - 0.5) * (1 - 0.2) = 0.6 -> 60.0%
    const cov = computePopulationUnionCoverage(
      [
        { markerId: 'M1', label: 'A', region: 'CN', prevalencePct: 50, included: true },
        { markerId: 'M2', label: 'B', region: 'Global', prevalencePct: 20, included: true },
        { markerId: 'M3', label: 'C', region: 'Global', prevalencePct: 30, included: false },
      ],
      60,
    );
    assert.equal(cov.selectedCount, 2);
    assert.equal(cov.combinedCoveragePct, 60.0);
    assert.equal(cov.estimatedScreenPoolN, 100);
    assert.equal(cov.screenFailureRatePct, 40.0);
    assert.ok(getDefaultPopulationMarkers('mrna_lnp').length >= 3);

    // 5-stage Personalized Fast-Track lifecycle
    const pCase = store.createPersonalizedCase({
      projectId: 'PRJ-KRAS-G12D',
      patientCohortCode: 'COH-UNIT-01',
      indication: 'KRAS G12D 结直肠癌新抗原疫苗',
      hlaProfile: 'HLA-A*11:01',
      neoantigenCount: 18,
      targetTurnaroundDays: 28,
      createdBy: '林知行 博士',
    });
    assert.equal(pCase.ok, true);
    if (!pCase.ok) return;
    assert.equal(pCase.trackCase.currentStage, 'ngs_sequencing');

    let latest = pCase.trackCase;
    for (let step = 0; step < 4; step += 1) {
      const adv = store.advancePersonalizedCase({
        caseId: latest.caseId,
        actor: '林知行 博士',
        note: `推进第 ${step + 2} 阶段`,
        daysDelta: 5,
      });
      assert.equal(adv.ok, true);
      if (adv.ok) latest = adv.trackCase;
    }
    assert.equal(latest.currentStage, 'patient_dosing');
    assert.equal(latest.releaseStatus, 'dosed');

    // Advancing past final stage returns 409
    const overflow = store.advancePersonalizedCase({
      caseId: latest.caseId,
      actor: '林知行 博士',
      note: '不应超过最终阶段',
    });
    assert.equal(overflow.ok, false);
    if (!overflow.ok) assert.equal(overflow.status, 409);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 4 CMC COGS scale-up math, DMF/IPC-QC recording, and IIT/818/IND readiness calculation', () => {
  const { dir, filePath } = makeTempFile('phase4-cmc-reg');
  try {
    const store = new Phase4CmcRegStore(filePath);

    // Scale-up COGS strictly reduces unit cost from lab -> pilot -> commercial
    const cogs = calculateCmcCogsSnapshot({
      projectId: 'PRJ-KRAS-G12D',
      modality: 'mrna_lnp',
      commercialBatchDoses: 250000,
      commercialYieldPct: 80,
      targetCommercialPriceUsd: 300,
      updatedBy: 'CMC 工程负责人',
    });
    assert.equal(cogs.modelType, 'engineering_cost_model');
    assert.equal(cogs.tiers.length, 3);
    assert.ok(cogs.tiers[0].unitCogsUsd > cogs.tiers[1].unitCogsUsd);
    assert.ok(cogs.tiers[1].unitCogsUsd > cogs.tiers[2].unitCogsUsd);
    assert.ok(cogs.tiers[2].reductionVsLabPct > 80);

    // DMF & IPC/PAT QC recording
    const dmf = store.addDmfRecord({
      projectId: 'PRJ-KRAS-G12D',
      materialName: '自研脂质 DSPC-NX',
      materialRole: 'lnp_lipid',
      authority: 'FDA_DMF',
      filingNumber: 'DMF-IV-998120',
      supplier: '内部制剂平台',
      status: 'active_A',
      loaReady: true,
      updatedBy: '注册法规组',
    });
    assert.equal(dmf.ok, true);

    const qc = store.addIpcQcCheck({
      projectId: 'PRJ-KRAS-G12D',
      batchRef: 'LOT-UNIT-01',
      stepName: '微流控包封与切向流超滤',
      cqaParameter: 'LNP 粒径 / PDI (在线 DLS)',
      specLimit: '70–90 nm, PDI ≤ 0.12',
      recordedValue: '78.4 nm, PDI 0.08',
      patSensorMode: 'inline_pat',
      status: 'pass',
      recordedBy: '分析化学 QC 组',
    });
    assert.equal(qc.ok, true);
    if (qc.ok) assert.equal(qc.check.provenance, 'measured');

    // Multi-track regulatory board readiness updates accurately
    const tracks = store.listRegulatoryTracks('PRJ-KRAS-G12D');
    assert.equal(tracks.length, 3);
    const iit = tracks.find((t) => t.trackType === 'IIT')!;
    assert.ok(iit);
    for (const item of iit.items) {
      const upd = store.updateRegulatoryItem({
        trackId: iit.trackId,
        itemId: item.itemId,
        status: 'verified',
        evidenceRef: `EV-${item.itemId}`,
        actor: '临床注册负责人',
      });
      assert.equal(upd.ok, true);
    }
    const iitFinal = store.getRegulatoryTrackById(iit.trackId)!;
    assert.equal(iitFinal.readinessPct, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
