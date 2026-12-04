import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KnowledgeGateway } from './knowledgeGateway.ts';
import { WorkbenchStore } from './workbenchStore.ts';
import { INITIAL_MOLECULES } from '../data/seedData.ts';

test('KnowledgeGateway maps pharma pipelines 1:1 to isolated spaces', () => {
  const gw = new KnowledgeGateway(null);
  const spaces = gw.listSpaces();
  assert.equal(spaces.length, 2);
  assert.ok(spaces.some((s) => s.spaceId === 'SPC-KRAS-G12D' && s.projectId === 'PRJ-KRAS-G12D'));
  assert.ok(spaces.some((s) => s.spaceId === 'SPC-TYK2-JH2' && s.projectId === 'PRJ-TYK2-JH2'));

  const krasSearch = gw.searchKnowledge({
    spaceId: 'SPC-KRAS-G12D',
    query: 'TYK2',
    actor: 'test-user',
  });
  assert.equal(krasSearch.status, 200);
  assert.equal(krasSearch.body.hits.length, 0);
});

test('KnowledgeGateway verifies citations with SHA-256 checksum and writes audit trail', () => {
  const gw = new KnowledgeGateway(null);
  const search = gw.searchKnowledge({
    spaceId: 'SPC-KRAS-G12D',
    query: 'hERG',
    moleculeId: 'MF-108',
    actor: '陈明远 博士',
  });
  assert.ok(search.body.hits.length >= 1);
  const hit = search.body.hits[0];

  const verified = gw.verifyCitation({
    docId: hit.docId,
    version: hit.version,
    chunkId: hit.chunkId,
    sha256: hit.sha256,
    actor: '陈明远 博士',
  });
  assert.equal(verified.body.verified, true);
  assert.equal(verified.body.status, 'verified');
  assert.equal(verified.body.canonicalUri, hit.uri);

  const tampered = gw.verifyCitation({
    docId: hit.docId,
    version: hit.version,
    chunkId: hit.chunkId,
    sha256: 'deadbeef',
    actor: '陈明远 博士',
  });
  assert.equal(tampered.body.verified, false);
  assert.equal(tampered.body.status, 'mismatch');
});

test('KnowledgeGateway enforces HTTP 409 SPACE_COMPLIANCE_FROZEN on frozen spaces and preserves hash chain', () => {
  const gw = new KnowledgeGateway(null);
  const freezeRes = gw.freezeSpace(
    'SPC-KRAS-G12D',
    'PCC lock IND window',
    '赵谨言 (QA)',
    'QA 合规官',
  );
  assert.equal(freezeRes.status, 200);

  const blocked = gw.ingestAsset({
    spaceId: 'SPC-KRAS-G12D',
    category: 'DMTA 决策快照',
    title: 'Attempted write during legal hold',
    content: 'Should be rejected with 409',
    moleculeIds: ['MF-108'],
    snapshotRef: 'SNAP-BLOCK-TEST',
    actor: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(blocked.status, 409);
  assert.equal((blocked.body as { error?: string }).error, 'SPACE_COMPLIANCE_FROZEN');

  const auditAfterBlock = gw.listAuditEvents('SPC-KRAS-G12D');
  assert.equal(auditAfterBlock.chainValid, true);
  assert.equal(auditAfterBlock.events[0].eventType, 'COMPLIANCE_WRITE_BLOCKED_409');
  assert.equal(auditAfterBlock.events[0].httpStatus, 409);

  const unfreezeRes = gw.unfreezeSpace(
    'SPC-KRAS-G12D',
    'QA release approved',
    '赵谨言 (QA)',
    'QA 合规官',
  );
  assert.equal(unfreezeRes.status, 200);

  const allowed = gw.ingestAsset({
    spaceId: 'SPC-KRAS-G12D',
    category: '负样本归档',
    title: 'MF-097 淘汰归档',
    content: '氧化代谢软点导致干湿偏差超阈值，沉淀为负样本。',
    moleculeIds: ['MF-097'],
    snapshotRef: 'SNAP-R4-NEG',
    actor: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(allowed.status, 201);
  assert.equal(gw.verifyAuditChain().valid, true);
});

test('KnowledgeGateway enforces HTTP 403 SOD_READ_ONLY_QA for QA role writes and logs audit event', () => {
  const gw = new KnowledgeGateway(null);
  const blocked = gw.ingestAsset({
    spaceId: 'SPC-KRAS-G12D',
    category: 'DMTA 决策快照',
    title: 'QA attempted research mutation',
    content: 'Should be denied by SoD policy',
    moleculeIds: ['MF-108'],
    snapshotRef: 'SNAP-SOD-TEST',
    actor: '赵谨言 (QA)',
    role: 'QA 合规官',
  });
  assert.equal(blocked.status, 403);
  assert.equal((blocked.body as { error?: string }).error, 'SOD_READ_ONLY_QA');

  const audit = gw.listAuditEvents('SPC-KRAS-G12D');
  assert.equal(audit.chainValid, true);
  assert.equal(audit.events[0].eventType, 'SOD_WRITE_BLOCKED_403');
  assert.equal(audit.events[0].httpStatus, 403);
  assert.equal(audit.events[0].v21Trace.policy_decision, 'DENY_AUTH_403');
});

test('KnowledgeGateway exports GxP compliance bundle with SHA-256 digest and accurate security counters', () => {
  const gw = new KnowledgeGateway(null);
  const search = gw.searchKnowledge({
    spaceId: 'SPC-KRAS-G12D',
    query: 'hERG',
    actor: '陈明远 博士',
  });
  const hit = search.body.hits[0];
  gw.verifyCitation({
    docId: hit.docId,
    version: hit.version,
    chunkId: hit.chunkId,
    sha256: hit.sha256,
    actor: '陈明远 博士',
  });
  gw.ingestAsset({
    spaceId: 'SPC-KRAS-G12D',
    category: 'DMTA 决策快照',
    title: 'QA SoD attempt',
    content: 'Blocked 403',
    moleculeIds: ['MF-108'],
    snapshotRef: 'SNAP-SOD-BUNDLE',
    actor: '赵谨言 (QA)',
    role: 'QA 合规官',
  });
  gw.freezeSpace('SPC-KRAS-G12D', 'Audit hold', '赵谨言 (QA)', 'QA 合规官');
  gw.ingestAsset({
    spaceId: 'SPC-KRAS-G12D',
    category: 'DMTA 决策快照',
    title: 'Frozen write attempt',
    content: 'Blocked 409',
    moleculeIds: ['MF-108'],
    snapshotRef: 'SNAP-409-BUNDLE',
    actor: '陈明远 博士',
    role: '药物化学',
  });

  const bundle = gw.exportComplianceBundle('SPC-KRAS-G12D');
  assert.equal(bundle.schemaVersion, 'KnowledgeOS-GxP-SoD-Export/v2.2');
  assert.equal(bundle.chainValid, true);
  assert.match(bundle.bundleSha256, /^[a-f0-9]{64}$/);
  assert.equal(bundle.securitySummary.blocked403Count, 1);
  assert.equal(bundle.securitySummary.blocked409Count, 1);
  assert.ok(bundle.securitySummary.citationVerifyCount >= 1);
  assert.equal(bundle.space?.spaceId, 'SPC-KRAS-G12D');
});

test('KnowledgeGateway executes OpenBot dual-brain MCP tools and records audit traces', () => {
  const gw = new KnowledgeGateway(null);
  const draft = gw.invokeMcpTool({
    toolName: 'draft_cro_dispatch',
    args: { moleculeId: 'MF-108', spaceId: 'SPC-KRAS-G12D' },
    actor: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(draft.status, 200);
  const body = draft.body as unknown as {
    result: { moleculeIds: string[]; taskType: string };
    auditEventId: string;
  };
  assert.deepEqual(body.result.moleculeIds, ['MF-108']);
  assert.ok(body.result.taskType.length > 0);
  assert.ok(body.auditEventId.startsWith('EVT-'));
  assert.equal(gw.verifyAuditChain().valid, true);
});

test('KnowledgeGateway blocks non-QA role from unfreezing space with HTTP 403 QA_APPROVAL_REQUIRED', () => {
  const gw = new KnowledgeGateway(null);
  gw.freezeSpace('SPC-KRAS-G12D', 'IND hold', '陈明远 博士', '药物化学');

  const denied = gw.unfreezeSpace('SPC-KRAS-G12D', 'Dev trying to unlock', '陈明远 博士', '药物化学');
  assert.equal(denied.status, 403);
  assert.equal((denied.body as { error?: string }).error, 'QA_APPROVAL_REQUIRED');
  assert.equal(gw.listSpaces().find((s) => s.spaceId === 'SPC-KRAS-G12D')?.frozen, true);

  const allowed = gw.unfreezeSpace('SPC-KRAS-G12D', 'QA approved release', '赵谨言 (QA)', 'QA 合规官');
  assert.equal(allowed.status, 200);
  assert.equal(gw.listSpaces().find((s) => s.spaceId === 'SPC-KRAS-G12D')?.frozen, false);
  assert.equal(gw.verifyAuditChain().valid, true);
});

test('KnowledgeGateway MCP tools read live workbench molecules instead of static seed data', () => {
  const gw = new KnowledgeGateway(null);
  const liveMolecules = structuredClone(INITIAL_MOLECULES);
  const mf108 = liveMolecules.find((m) => m.id === 'MF-108')!;
  mf108.status = 'rejected';
  mf108.ic50WetNm = 42.5;
  mf108.wetLabStatusLabel = '实时回流覆盖值';

  const res = gw.invokeMcpTool({
    toolName: 'get_molecule_evidence',
    args: { moleculeId: 'MF-108', spaceId: 'SPC-KRAS-G12D' },
    actor: '陈明远 博士',
    role: '药物化学',
    molecules: liveMolecules,
  });
  assert.equal(res.status, 200);
  const body = res.body as unknown as {
    result: { status: string; ic50WetNm: number; wetLabStatusLabel: string };
  };
  assert.equal(body.result.status, 'rejected');
  assert.equal(body.result.ic50WetNm, 42.5);
  assert.equal(body.result.wetLabStatusLabel, '实时回流覆盖值');
});

test('KnowledgeGateway and WorkbenchStore persist state and verifiedRisks across restarts and cleanly reset to seed', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bionexus-persist-'));
  const knowledgeFile = path.join(tmpDir, 'knowledge-store.json');
  const workbenchFile = path.join(tmpDir, 'workbench-state.json');

  try {
    const gw1 = new KnowledgeGateway(knowledgeFile);
    const freeze = gw1.freezeSpace('SPC-KRAS-G12D', 'Persistence check', '赵谨言 (QA)', 'QA 合规官');
    assert.equal(freeze.status, 200);
    const auditCountBeforeRestart = gw1.listAuditEvents().events.length;

    const gw2 = new KnowledgeGateway(knowledgeFile);
    const kras = gw2.listSpaces().find((s) => s.spaceId === 'SPC-KRAS-G12D');
    assert.equal(kras?.frozen, true);
    assert.equal(kras?.freezeReason, 'Persistence check');
    assert.equal(gw2.listAuditEvents().events.length, auditCountBeforeRestart);
    assert.equal(gw2.verifyAuditChain().valid, true);

    gw2.resetToSeed();
    const gw3 = new KnowledgeGateway(knowledgeFile);
    assert.equal(gw3.listSpaces().find((s) => s.spaceId === 'SPC-KRAS-G12D')?.frozen, false);

    const wb1 = new WorkbenchStore(workbenchFile);
    const initialCount = wb1.getState().annotations.length;
    const initialBatchCount = wb1.getState().assayQcHistory.length;
    const defaultKrasMaxIc50 = wb1.getState().tppProfiles['PRJ-KRAS-G12D'].thresholds.maxIc50Nm;
    wb1.saveState({
      annotations: [
        {
          id: 'ANN-TEST-PERSIST',
          projectId: 'PRJ-KRAS-G12D',
          targetType: 'molecule',
          targetId: 'MF-108',
          author: '陈明远 博士',
          role: '药物化学',
          tag: '结论',
          timestamp: '2026-12-03 15:00',
          content: '持久化回归验证批注',
        },
        ...wb1.getState().annotations,
      ],
      verifiedRisks: {
        'MF-108:baseline-ok': {
          checked: true,
          actor: '陈明远 博士',
          role: '药物化学',
          timestamp: '2026-12-03 16:50',
        },
      },
      tppProfiles: {
        ...wb1.getState().tppProfiles,
        'PRJ-KRAS-G12D': {
          ...wb1.getState().tppProfiles['PRJ-KRAS-G12D'],
          thresholds: {
            ...wb1.getState().tppProfiles['PRJ-KRAS-G12D'].thresholds,
            maxIc50Nm: 5,
          },
        },
      },
      assayQcHistory: [
        {
          batchId: 'QC-PERSIST-TEST',
          projectId: 'PRJ-KRAS-G12D',
          protocolVersion: 'SOP-KRAS-TR-FRET-v2.4',
          croPartner: '药明康德生物测定部',
          importedAt: '2026-12-03 17:15',
          importedBy: '陈明远 博士',
          rowCount: 2,
          outlierCount: 0,
          zPrime: 0.82,
          signalToBackground: 7.4,
          positiveCtrlIc50Nm: 2.1,
          qcStatus: 'pass',
        },
        ...wb1.getState().assayQcHistory,
      ],
    });

    const wb2 = new WorkbenchStore(workbenchFile);
    assert.equal(wb2.getState().annotations.length, initialCount + 1);
    assert.equal(wb2.getState().annotations[0].id, 'ANN-TEST-PERSIST');
    assert.equal(wb2.getState().verifiedRisks['MF-108:baseline-ok']?.checked, true);
    assert.equal(wb2.getState().tppProfiles['PRJ-KRAS-G12D'].thresholds.maxIc50Nm, 5);
    assert.equal(wb2.getState().assayQcHistory.length, initialBatchCount + 1);
    assert.equal(wb2.getState().assayQcHistory[0].batchId, 'QC-PERSIST-TEST');
    assert.ok(wb2.getState().compoundBatches.length >= 6);
    assert.ok(wb2.getState().electronicSignatures.length >= 2);
    assert.ok(wb2.getState().dmtaRounds.length >= 7);

    wb2.reset();
    const wb3 = new WorkbenchStore(workbenchFile);
    assert.equal(wb3.getState().annotations.length, initialCount);
    assert.deepEqual(wb3.getState().verifiedRisks, {});
    assert.equal(wb3.getState().tppProfiles['PRJ-KRAS-G12D'].thresholds.maxIc50Nm, defaultKrasMaxIc50);
    assert.equal(wb3.getState().assayQcHistory.length, initialBatchCount);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('KnowledgeGateway enforces 21 CFR Part 11 Four-Eyes Co-Sign (403 self-cosign, 409 frozen, 200 independent QA co-sign)', () => {
  const gw = new KnowledgeGateway(null);

  const selfAttempt = gw.recordComplianceCoSign({
    spaceIdOrProjectId: 'PRJ-KRAS-G12D',
    signatureId: 'ESIG-2026-001',
    moleculeId: 'MF-108',
    signerActor: '陈明远 博士',
    coSignerActor: '陈明远 博士',
    coSignerRole: '药物化学',
    coSignNote: '尝试自审自批',
  });
  assert.equal(selfAttempt.status, 403);
  assert.equal((selfAttempt.body as { error?: string }).error, 'SELF_COSIGN_FORBIDDEN');

  const qaApproved = gw.recordComplianceCoSign({
    spaceIdOrProjectId: 'PRJ-KRAS-G12D',
    signatureId: 'ESIG-2026-001',
    moleculeId: 'MF-108',
    signerActor: '陈明远 博士',
    coSignerActor: '赵谨言 (QA)',
    coSignerRole: 'QA 合规官',
    coSignNote: '已核查 FTO、板间质控与审计链，同意双人复核批准',
  });
  assert.equal(qaApproved.status, 200);
  const body = qaApproved.body as { coSignHash: string; audit: { eventType: string } };
  assert.match(body.coSignHash, /^[a-f0-9]{64}$/);
  assert.equal(body.audit.eventType, 'COMPLIANCE_COSIGN_APPROVED');
  assert.equal(gw.verifyAuditChain().valid, true);

  gw.freezeSpace('SPC-KRAS-G12D', 'IND hold', '赵谨言 (QA)', 'QA 合规官');
  const frozenAttempt = gw.recordComplianceCoSign({
    spaceIdOrProjectId: 'PRJ-KRAS-G12D',
    signatureId: 'ESIG-2026-009',
    moleculeId: 'MF-108',
    signerActor: '陈明远 博士',
    coSignerActor: '赵谨言 (QA)',
    coSignerRole: 'QA 合规官',
    coSignNote: '冻结期尝试签章',
  });
  assert.equal(frozenAttempt.status, 409);
  assert.equal((frozenAttempt.body as { error?: string }).error, 'SPACE_COMPLIANCE_FROZEN');
});
