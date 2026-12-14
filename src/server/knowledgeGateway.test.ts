import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KnowledgeGateway } from './knowledgeGateway.ts';
import {
  normalizeAuditEventsPayload,
  normalizeCitationVerifyPayload,
  normalizeSearchPayload,
  normalizeSpacesPayload,
} from './liveAdapters.ts';
import { WorkbenchStore } from './workbenchStore.ts';
import { INITIAL_MOLECULES } from '../data/seedData.ts';
import {
  buildEnterpriseOpenBotBundle,
  ENTERPRISE_PUBLIC_WORKERS,
  MCP_PERMISSION_MATRIX,
  PERSONAL_COPILOT_TEMPLATES,
} from '../data/openBotCatalog.ts';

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

test('liveAdapters normalize snake_case KnowledgeOS v2 payloads into camelCase workbench schemas', () => {
  const spacesRes = normalizeSpacesPayload({
    items: [
      {
        space_id: 'SPC-KRAS-G12D',
        pipeline_code: 'PRJ-KRAS-G12D',
        name: 'KRAS G12D 空间',
        is_frozen: true,
        freeze_reason: 'IND legal hold',
        asset_count: 12,
      },
    ],
  });
  assert.equal(spacesRes.spaces.length, 1);
  assert.equal(spacesRes.spaces[0].spaceId, 'SPC-KRAS-G12D');
  assert.equal(spacesRes.spaces[0].frozen, true);
  assert.equal(spacesRes.spaces[0].freezeReason, 'IND legal hold');
  assert.equal(spacesRes.spaces[0].assetCount, 12);

  const searchRes = normalizeSearchPayload(
    {
      space_id: 'SPC-KRAS-G12D',
      results: [
        {
          doc_id: 'DOC-LIVE-01',
          chunk_id: 'chunk-09',
          title: '竞品专利 FTO 摘要',
          snippet: 'WO2025123456 权利要求未覆盖当前环丙基取代位点。',
          content_sha256: 'abc123',
          relevance_score: 0.94,
        },
      ],
    },
    'SPC-KRAS-G12D',
  );
  assert.equal(searchRes.total, 1);
  assert.equal(searchRes.hits[0].docId, 'DOC-LIVE-01');
  assert.equal(searchRes.hits[0].chunkId, 'chunk-09');
  assert.equal(searchRes.hits[0].sha256, 'abc123');
  assert.equal(searchRes.hits[0].relevanceScore, 0.94);

  const verifyRes = normalizeCitationVerifyPayload({
    verified: true,
    canonical_uri: 'kb://live/SPC-KRAS-G12D/DOC-LIVE-01@v1.0#chunk-09',
    sha256_match: true,
    audit_event_id: 'EVT-999',
  });
  assert.equal(verifyRes.verified, true);
  assert.equal(verifyRes.status, 'verified');
  assert.equal(verifyRes.canonicalUri, 'kb://live/SPC-KRAS-G12D/DOC-LIVE-01@v1.0#chunk-09');
  assert.equal(verifyRes.auditEventId, 'EVT-999');

  const auditRes = normalizeAuditEventsPayload({
    chain_valid: true,
    items: [
      {
        event_id: 'EVT-LIVE-1',
        space_id: 'SPC-KRAS-G12D',
        event_type: 'COMPLIANCE_WRITE_BLOCKED_409',
        http_status: 409,
        target_id: 'MF-108',
        entry_hash: 'deadbeef',
        v21_trace: { policy_decision: 'DENY_FROZEN_409', tenant_id: 't1' },
      },
    ],
  });
  assert.equal(auditRes.chainValid, true);
  assert.equal(auditRes.events[0].eventId, 'EVT-LIVE-1');
  assert.equal(auditRes.events[0].httpStatus, 409);
  assert.equal(auditRes.events[0].v21Trace.policy_decision, 'DENY_FROZEN_409');
});

test('KnowledgeGateway exposes MCP JSON-RPC tool definitions and safe unconfigured live probe', async () => {
  const gw = new KnowledgeGateway(null);
  const rpcTools = gw.getMcpJsonRpcToolDefinitions();
  assert.equal(rpcTools.length, 16);
  assert.ok(rpcTools.every((t) => t.inputSchema.type === 'object' && Array.isArray(t.inputSchema.required)));

  const probe = await gw.probeLiveUpstream('陈明远 博士');
  assert.equal(probe.mode, 'simulation');
  assert.equal(probe.liveConfigured, false);
  assert.equal(probe.ok, false);
  assert.ok(probe.message.includes('KNOWLEDGE_SDK_BASE_URL'));
});

test('Phase 2 Hard Acceptance #1 & #3: Dual-409 freeze block, cross-pipeline ACL ks_v7_security_event, and CRO denial', () => {
  const gw = new KnowledgeGateway(null);

  // Cross-pipeline ACL: TYK2-only account attempting to access KRAS space -> 403 + ks_v7_security_event
  const deniedAcl = gw.checkPipelineAccess({
    spaceIdOrProjectId: 'PRJ-KRAS-G12D',
    allowedPipelines: ['PRJ-TYK2-JH2'],
    actor: '周明哲 (TYK2 专项)',
    role: '计算化学',
    targetId: 'MF-108',
    traceId: 'trc_acl_001',
    channel: 'OpenBot-MCP-JSONRPC',
  });
  assert.equal(deniedAcl.allowed, false);
  assert.equal(deniedAcl.status, 403);
  assert.equal(deniedAcl.body.error, 'PIPELINE_SCOPE_FORBIDDEN');
  assert.equal(deniedAcl.body.securityEventSchema, 'ks_v7_security_event');

  const allowedAcl = gw.checkPipelineAccess({
    spaceIdOrProjectId: 'SPC-TYK2-JH2',
    allowedPipelines: ['PRJ-TYK2-JH2'],
    actor: '周明哲 (TYK2 专项)',
    role: '计算化学',
  });
  assert.equal(allowedAcl.allowed, true);

  // Dual-409 freeze guard on NexPharma workbench mutation
  gw.freezeSpace('SPC-KRAS-G12D', 'IND hold', '赵谨言 (QA)', 'QA 合规官');
  assert.equal(gw.isSpaceFrozen('PRJ-KRAS-G12D').frozen, true);
  const dualBlock = gw.recordFrozenWorkbenchMutationBlock({
    spaceIdOrProjectId: 'PRJ-KRAS-G12D',
    actor: '陈明远 博士',
    role: '药物化学',
    targetId: 'PRJ-KRAS-G12D',
    traceId: 'trc_freeze_409',
  });
  assert.equal(dualBlock.status, 409);
  assert.equal(dualBlock.body.error, 'SPACE_COMPLIANCE_FROZEN');
  assert.equal(dualBlock.body.audit.v21Trace.security_event_schema, 'ks_v7_security_event');
  assert.equal(dualBlock.body.audit.v21Trace.trace_id, 'trc_freeze_409');

  // External CRO denied access audit
  const croDeny = gw.recordCroAccessDenied({
    spaceIdOrProjectId: 'SPC-KRAS-G12D',
    actor: '药明康德 CRO 协作者',
    croPartner: '药明康德生物测定部',
    action: 'POST /v2/retrieval:search',
  });
  assert.equal(croDeny.status, 403);
  assert.equal(croDeny.body.error, 'CRO_SCOPE_FORBIDDEN');
  assert.equal(gw.verifyAuditChain().valid, true);
});

test('Phase 2 Hard Acceptance #2: Persistent Outbox zero-loss recovery & idempotent zero-duplicate replay', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-outbox-'));
  const storePath = path.join(tmpDir, 'knowledge-store.json');

  try {
    const gw1 = new KnowledgeGateway(storePath);
    const first = gw1.enqueueOutbox({
      idempotencyKey: 'idem_kras_001',
      v2Path: '/v2/assets',
      spaceId: 'SPC-KRAS-G12D',
      actor: '陈明远 博士',
      role: '药物化学',
      traceId: 'trc_outbox_1',
      payload: { title: 'Outage test asset' },
      lastError: 'ECONNREFUSED',
    });
    assert.equal(first.deduplicated, false);

    // Duplicate enqueue with identical idempotencyKey must deduplicate cleanly
    const dup = gw1.enqueueOutbox({
      idempotencyKey: 'idem_kras_001',
      v2Path: '/v2/assets',
      spaceId: 'SPC-KRAS-G12D',
      actor: '陈明远 博士',
      role: '药物化学',
      payload: { title: 'Outage test asset' },
    });
    assert.equal(dup.deduplicated, true);
    assert.equal(gw1.getOutboxStatus().pendingCount, 1);

    // Simulate restart during outage -> pending item survives on disk
    const gw2 = new KnowledgeGateway(storePath);
    assert.equal(gw2.getOutboxStatus().pendingCount, 1);

    // Replay once upstream recovers
    let deliveredKeys: string[] = [];
    const replay1 = await gw2.replayOutbox(async (item) => {
      deliveredKeys.push(item.idempotencyKey);
      return { ok: true, status: 201 };
    });
    assert.equal(replay1.delivered, 1);
    assert.equal(replay1.remaining, 0);
    assert.deepEqual(deliveredKeys, ['idem_kras_001']);

    // Second replay must be a no-op (zero duplicate delivery & zero duplicate audit)
    const replay2 = await gw2.replayOutbox(async (item) => {
      deliveredKeys.push(item.idempotencyKey);
      return { ok: true, status: 201 };
    });
    assert.equal(replay2.attempted, 0);
    assert.equal(deliveredKeys.length, 1);
    assert.equal(gw2.verifyAuditChain().valid, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CONFIDENTIAL_IP redacts unpatented SMILES before indexing and records dual-track actor_type & signature_meaning', () => {
  const gw = new KnowledgeGateway(null);
  const rawSmiles = 'FC1=CC(C2=NC3=C(N=C(N4CCN(CC4)C(=O)C=C)N=C3C=C2)OC5CC5)=CC=C1';
  const res = gw.ingestAsset({
    spaceId: 'SPC-KRAS-G12D',
    category: 'DMTA 决策快照',
    title: 'MF-108 PCC 锁定快照',
    content: `PCC 锁定审批完成。SMILES：${rawSmiles}，具备成药优势。`,
    moleculeIds: ['MF-108'],
    snapshotRef: 'SNAP-PCC-108',
    actor: '陈明远 博士',
    role: '药物化学',
    actorType: 'HUMAN',
    signatureMeaning: '药化负责人 PCC 锁定审批',
    traceId: 'trc_ip_redaction',
    ipClassification: 'CONFIDENTIAL_IP',
    redactSmiles: true,
  });
  assert.equal(res.status, 201);
  const body = res.body as {
    asset: { fullText: string; ipClassification: string; llmChannelPolicy: string; smilesRedacted: boolean };
    audit: { v21Trace: { actor_type: string; signature_meaning: string; trace_id: string } };
  };
  assert.equal(body.asset.ipClassification, 'CONFIDENTIAL_IP');
  assert.equal(body.asset.llmChannelPolicy, 'PRIVATE_VPC_ONLY');
  assert.equal(body.asset.smilesRedacted, true);
  assert.ok(!body.asset.fullText.includes(rawSmiles));
  assert.ok(body.asset.fullText.includes('CONFIDENTIAL_SMILES_REF::MF-108:'));
  assert.equal(body.audit.v21Trace.actor_type, 'HUMAN');
  assert.equal(body.audit.v21Trace.signature_meaning, '药化负责人 PCC 锁定审批');
  assert.equal(body.audit.v21Trace.trace_id, 'trc_ip_redaction');
});

test('OpenBot CRO Coordinator Bot takes over WuXi dispatch with SMILES redaction, follow-up reminders, CRO ack, and MCP tools', async () => {
  const gw = new KnowledgeGateway(null);
  const rawSmiles = 'FC1=CC(C2=NC3=C(N=C(N4CCN(CC4)C(=O)C=C)N=C3C=C2)OC5CC5)=CC=C1';

  const handoffRes = await gw.dispatchToOpenBotCroBot({
    taskId: 'EXP-2026-099',
    projectId: 'PRJ-KRAS-G12D',
    croPartner: '药明康德 · 体内药代中心',
    taskType: '体内 PK/PD 与安全性',
    moleculeIds: ['MF-108'],
    lotId: 'LOT-MF108-B',
    sampleAmountMg: 50,
    concentrationGradient: 'IV 2 mpk / PO 10 mpk',
    controlGroup: 'Vehicle + MRTX1133',
    priority: '高',
    dueDate: '2026-12-18',
    notes: `请按盲样测定，SMILES: ${rawSmiles}`,
    actor: '陈明远 博士',
    role: '药物化学',
    traceId: 'trc_cro_bot_099',
  });

  assert.equal(handoffRes.status, 201);
  const { handoff, audit } = handoffRes.body as {
    handoff: {
      handoffId: string;
      assignedBotId: string;
      maskedSampleCodes: string[];
      emailDraft: { bodyPreview: string; smilesRedacted: boolean };
      status: string;
    };
    audit: { eventType: string; v21Trace: { actor_type: string; agent_id: string } };
  };
  assert.equal(handoff.assignedBotId, 'openbot-cro-coordinator');
  assert.deepEqual(handoff.maskedSampleCodes, ['LOT-MASKED-MF-108']);
  assert.equal(handoff.emailDraft.smilesRedacted, true);
  assert.ok(!handoff.emailDraft.bodyPreview.includes(rawSmiles));
  assert.ok(handoff.emailDraft.bodyPreview.includes('LOT-MASKED-MF-108'));
  assert.ok(handoff.emailDraft.bodyPreview.includes('请直接回复本邮件'));
  assert.equal(handoff.emailDraft.bodyPreview.includes('CONFIDENTIAL_IP'), false);
  assert.equal(handoff.emailDraft.bodyPreview.includes('openbot-cro-coordinator'), false);
  assert.equal(audit.eventType, 'CRO_BOT_HANDOFF');
  assert.equal(audit.v21Trace.actor_type, 'HUMAN_CONFIRMED_AGENT');
  assert.equal(audit.v21Trace.agent_id, 'openbot-cro-coordinator');

  // MCP tool: OpenBot pulls pending handoffs
  const mcpList = gw.invokeMcpTool({
    toolName: 'list_pending_cro_handoffs',
    args: { croPartner: '药明康德' },
    actor: 'openbot-cro-coordinator',
    role: 'OpenBot Bot',
  });
  assert.equal(mcpList.status, 200);
  const listed = (mcpList.body as unknown as { result: { handoffs: Array<{ taskId: string }> } }).result.handoffs;
  assert.ok(listed.some((h) => h.taskId === 'EXP-2026-099'));

  // MCP tool: OpenBot reports reminder sent
  const mcpFollow = gw.invokeMcpTool({
    toolName: 'report_cro_bot_followup',
    args: {
      handoffId: handoff.handoffId,
      action: 'send_reminder',
      note: '已向药明康德项目经理发送 D+2 进度催办邮件',
    },
    actor: 'openbot-cro-coordinator',
    role: 'OpenBot Bot',
  });
  assert.equal(mcpFollow.status, 200);
  assert.equal((mcpFollow.body as unknown as { result: { status: string } }).result.status, 'followup_sent');

  // External CRO acknowledges receipt
  const ackRes = await gw.triggerCroBotFollowUp({
    handoffId: handoff.handoffId,
    action: 'cro_ack',
    actor: '药明康德 CRO 协作者',
    role: '外部 CRO',
  });
  assert.equal(ackRes.status, 200);
  assert.equal((ackRes.body as { handoff: { status: string } }).handoff.status, 'cro_acked');

  const resultsViaReply = gw.invokeMcpTool({
    toolName: 'report_cro_bot_followup',
    args: {
      taskId: 'EXP-2026-099',
      actionType: 'cro_replied',
      note: "IC50 = 18.4 nM，Z'=0.82，Plate QC PASS",
    },
    actor: 'openbot-cro-coordinator',
    role: 'OpenBot Bot',
  });
  assert.equal(resultsViaReply.status, 200);
  assert.equal(
    (resultsViaReply.body as unknown as { result: { status: string } }).result.status,
    'results_received',
  );

  // Frozen space blocks new CRO bot handoff with 409
  gw.freezeSpace('SPC-KRAS-G12D', 'IND legal hold', '赵谨言 (QA)', 'QA 合规官');
  const frozenHandoff = await gw.dispatchToOpenBotCroBot({
    taskId: 'EXP-2026-100',
    projectId: 'PRJ-KRAS-G12D',
    croPartner: '药明康德 · 体内药代中心',
    taskType: '体内 PK/PD 与安全性',
    moleculeIds: ['MF-108'],
    sampleAmountMg: 20,
    concentrationGradient: 'IV 2 mpk',
    controlGroup: 'Vehicle',
    priority: '高',
    dueDate: '2026-12-20',
    actor: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(frozenHandoff.status, 409);
  assert.equal(gw.verifyAuditChain().valid, true);
});

test('OpenBot Autonomous Foundation: Event Bus SMILES redaction, AI4S Compute Gateway, Proposal Inbox review, 409 freeze, and 4 new MCP tools', async () => {
  const gw = new KnowledgeGateway(null);
  const rawSmiles = 'FC1=CC(C2=NC3=C(N=C(N4CCN(CC4)C(=O)C=C)N=C3C=C2)OC5CC5)=CC=C1';

  // 1. Emit domain event with unpatented SMILES -> auto-redacted & routed to bot_medchem_designer
  const evt = await gw.emitDomainEvent({
    eventType: 'WET_LAB_DEVIATION_HIGH',
    projectId: 'PRJ-KRAS-G12D',
    targetId: 'MF-108',
    summary: `湿实验偏差超阈值，SMILES: ${rawSmiles}`,
    payload: { deltaFold: 2.8, moleculeId: 'MF-108' },
    actor: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(evt.targetBotId, 'bot_medchem_designer');
  assert.equal(evt.smilesRedacted, true);
  assert.ok(!evt.summary.includes(rawSmiles));

  // 2. MCP poll_domain_events + ackDomainEvents
  const polled = gw.invokeMcpTool({
    toolName: 'poll_domain_events',
    args: { targetBotId: 'bot_medchem_designer', onlyUnacked: true },
    actor: 'bot_medchem_designer',
    role: 'OpenBot Bot',
  });
  assert.equal(polled.status, 200);
  const polledEvents = (polled.body as unknown as { result: { events: Array<{ eventId: string }> } })
    .result.events;
  assert.ok(polledEvents.some((e) => e.eventId === evt.eventId));

  const ackedCount = gw.ackDomainEvents([evt.eventId]);
  assert.equal(ackedCount, 1);

  // 3. Submit AI4S compute job via MCP & query status
  const mcpJob = gw.invokeMcpTool({
    toolName: 'submit_ai4s_compute_job',
    args: {
      projectId: 'PRJ-KRAS-G12D',
      taskType: 'admet_herg_predict',
      moleculeIds: ['MF-108'],
      botId: 'bot_medchem_designer',
    },
    actor: 'bot_medchem_designer',
    role: 'OpenBot Bot',
  });
  assert.equal(mcpJob.status, 200);
  const createdJobId = (mcpJob.body as unknown as { result: { job: { jobId: string } } }).result.job
    .jobId;
  const mcpStatus = gw.invokeMcpTool({
    toolName: 'get_ai4s_job_status',
    args: { jobId: createdJobId },
    actor: 'bot_medchem_designer',
    role: 'OpenBot Bot',
  });
  assert.equal(mcpStatus.status, 200);
  assert.equal(
    (mcpStatus.body as unknown as { result: { job: { status: string } } }).result.job.status,
    'completed',
  );

  // 4. Submit Agent Proposal via MCP & human scientist approves it
  const mcpProp = gw.invokeMcpTool({
    toolName: 'submit_agent_proposal',
    args: {
      projectId: 'PRJ-KRAS-G12D',
      proposalType: 'sar_modification',
      botId: 'bot_medchem_designer',
      botName: '药化 SAR 设计数字人',
      moleculeIds: ['MF-108'],
      title: '建议优化 MF-108 侧链极性表面积以降低 CYP3A4 抑制',
      rationale: '结合 ADMET 预测与历史构效关系，建议在 R3 位引入羟乙基。',
      confidenceScore: 0.91,
      citations: ['DOC-KRAS-SOP-01'],
      actionPayload: { annotationContent: 'R3 位引入羟乙基修饰建议' },
    },
    actor: 'bot_medchem_designer',
    role: 'OpenBot Bot',
  });
  assert.equal(mcpProp.status, 200);
  const proposalId = (
    mcpProp.body as unknown as { result: { proposal: { proposalId: string } } }
  ).result.proposal.proposalId;

  const reviewRes = gw.reviewAgentProposal({
    proposalId,
    decision: 'approve',
    actor: '陈明远 博士',
    role: '药物化学',
    reviewNote: '结构修饰合理，同意立项执行',
  });
  assert.equal(reviewRes.status, 200);
  assert.equal(
    (reviewRes.body as { proposal: { status: string } }).proposal.status,
    'approved',
  );

  // 5. Full autonomous bot cycle (AI4S -> Event Bus -> Proposal Inbox)
  const cycle = await gw.runAutonomousBotCycle({
    projectId: 'PRJ-KRAS-G12D',
    molecules: INITIAL_MOLECULES,
    actor: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(cycle.status, 201);
  const cycleBody = cycle.body as {
    job: { jobId: string };
    event: { eventId: string; eventType: string };
    proposal: { proposalId: string; status: string };
  };
  assert.ok(cycleBody.job.jobId.startsWith('AI4S-'));
  assert.equal(cycleBody.event.eventType, 'AI4S_JOB_COMPLETED');
  assert.equal(cycleBody.proposal.status, 'pending_review');

  // 6. Frozen space blocks proposal approval and AI4S job submission with HTTP 409
  gw.freezeSpace('SPC-KRAS-G12D', 'IND legal freeze', '赵谨言 (QA)', 'QA 合规官');
  const blockedReview = gw.reviewAgentProposal({
    proposalId: cycleBody.proposal.proposalId,
    decision: 'approve',
    actor: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(blockedReview.status, 409);

  const blockedJob = await gw.submitAi4sJob({
    projectId: 'PRJ-KRAS-G12D',
    taskType: 'molecular_docking_3d',
    moleculeIds: ['MF-108'],
    requestedBy: '陈明远 博士',
    role: '药物化学',
  });
  assert.equal(blockedJob.status, 409);
  assert.equal(gw.verifyAuditChain().valid, true);
});

test('OpenBot 5+5 digital worker catalog and 12-MCP permission matrix match KnowledgeGateway MCP registry 1:1', () => {
  const gw = new KnowledgeGateway(null);
  const registeredTools = new Set(gw.getMcpJsonRpcToolDefinitions().map((t) => t.name));
  const matrixTools = new Set(MCP_PERMISSION_MATRIX.map((r) => r.toolName));

  assert.equal(ENTERPRISE_PUBLIC_WORKERS.length, 5);
  assert.equal(PERSONAL_COPILOT_TEMPLATES.length, 5);
  assert.equal(MCP_PERMISSION_MATRIX.length, 16);
  assert.deepEqual(matrixTools, registeredTools);

  // Every worker/template must only reference real registered MCP tools and enforce PRIVATE_VPC_ONLY
  for (const worker of [...ENTERPRISE_PUBLIC_WORKERS, ...PERSONAL_COPILOT_TEMPLATES]) {
    assert.equal(worker.llmChannelPolicy, 'PRIVATE_VPC_ONLY');
    for (const tool of worker.allowedMcpTools) {
      assert.ok(registeredTools.has(tool), `Unknown MCP tool in catalog: ${tool}`);
    }
  }

  // External CRO must be denied 403 across all 11 MCP tools
  assert.ok(MCP_PERMISSION_MATRIX.every((r) => r.externalCro === 'deny_403'));

  const bundle = buildEnterpriseOpenBotBundle('https://nexpharma.example.com', 'SPC-KRAS-G12D') as {
    recommended_mvp_count: number;
    enterprise_public_workers: unknown[];
    personal_copilot_templates: unknown[];
  };
  assert.equal(bundle.recommended_mvp_count, 4);
  assert.equal(bundle.enterprise_public_workers.length, 5);
  assert.equal(bundle.personal_copilot_templates.length, 5);
});

test('Four-repo contract alignment: CRO retry_webhook HMAC+Idempotency-Key, MCP QA SoD 403 audit, and space-filtered bundle chain metadata', async () => {
  const prevSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET;
  const prevWebhook = process.env.OPENBOT_CRO_BOT_WEBHOOK_URL;
  const origFetch = globalThis.fetch;

  process.env.KNOWLEDGE_SDK_HMAC_SECRET = 'nexpharma-live-shared-hmac-secret-32chars-min';
  process.env.OPENBOT_CRO_BOT_WEBHOOK_URL = 'https://openbot.internal.test/webhooks/cro-coordinator';

  const capturedHeaders: Array<Record<string, string>> = [];
  const capturedBodies: string[] = [];

  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    capturedHeaders.push((init?.headers || {}) as Record<string, string>);
    capturedBodies.push(typeof init?.body === 'string' ? init.body : '');
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  try {
    const gw = new KnowledgeGateway(null);

    // 1. Trigger CRO retry_webhook -> verify X-NexPharma-Signature & Idempotency-Key
    const firstHandoffId = gw.listCroHandoffs()[0]?.handoffId;
    assert.ok(firstHandoffId);
    const retryRes = await gw.triggerCroBotFollowUp({
      handoffId: firstHandoffId,
      action: 'retry_webhook',
      actor: '陈明远 博士',
      role: '药物化学',
      traceId: 'trc_retry_sig_01',
    });
    assert.equal(retryRes.status, 200);
    assert.equal(capturedHeaders.length, 1);
    assert.ok(capturedHeaders[0]['Idempotency-Key']?.startsWith('cro-handoff-retry-'));
    assert.ok(capturedHeaders[0]['X-NexPharma-Signature']);
    const crypto = await import('node:crypto');
    const expectedSig = crypto
      .createHmac('sha256', process.env.KNOWLEDGE_SDK_HMAC_SECRET)
      .update(capturedBodies[0], 'utf8')
      .digest('hex');
    assert.equal(capturedHeaders[0]['X-NexPharma-Signature'], expectedSig);

    // 2. QA SoD blocks write/proposal/compute MCP tools & records SOD_WRITE_BLOCKED_403
    for (const toolName of [
      'draft_cro_dispatch',
      'report_cro_bot_followup',
      'submit_agent_proposal',
      'submit_ai4s_compute_job',
    ]) {
      const blocked = gw.invokeMcpTool({
        toolName,
        args: { projectId: 'PRJ-KRAS-G12D', moleculeId: 'MF-108' },
        actor: '赵谨言 (QA)',
        role: 'QA 合规官',
        traceId: `trc_qa_${toolName}`,
      });
      assert.equal(blocked.status, 403);
      assert.equal((blocked.body as { error: string }).error, 'SOD_READ_ONLY_QA');
      assert.equal(
        (blocked.body as { securityEventSchema: string }).securityEventSchema,
        'ks_v7_security_event',
      );
    }

    // QA still allowed to invoke read-only MCP tool
    const allowedQa = gw.invokeMcpTool({
      toolName: 'verify_fto_and_sop',
      args: { spaceId: 'SPC-KRAS-G12D', query: 'MF-108' },
      actor: '赵谨言 (QA)',
      role: 'QA 合规官',
    });
    assert.equal(allowedQa.status, 200);

    // 3. Single-space compliance export carries explicit space_filtered_from_global_ledger metadata
    const spaceBundle = gw.exportComplianceBundle('SPC-KRAS-G12D', { viewerRole: 'QA 合规官' });
    assert.equal(spaceBundle.chainValid, true);
    assert.equal(spaceBundle.chainScope, 'space_filtered_from_global_ledger');
    assert.equal(spaceBundle.spaceEventHashesVerified, true);
    assert.ok(spaceBundle.globalAuditCount >= spaceBundle.auditEvents.length);

    const globalBundle = gw.exportComplianceBundle(undefined, { viewerRole: 'QA 合规官' });
    assert.equal(globalBundle.chainScope, 'global_ledger');
    assert.equal(gw.verifyAuditChain().valid, true);
  } finally {
    globalThis.fetch = origFetch;
    if (prevSecret === undefined) delete process.env.KNOWLEDGE_SDK_HMAC_SECRET;
    else process.env.KNOWLEDGE_SDK_HMAC_SECRET = prevSecret;
    if (prevWebhook === undefined) delete process.env.OPENBOT_CRO_BOT_WEBHOOK_URL;
    else process.env.OPENBOT_CRO_BOT_WEBHOOK_URL = prevWebhook;
  }
});

test('Live proxy alignment: auto-live startup, upstream space freeze sync, upstream 409 audit mirroring, and export counters', () => {
  const prevBase = process.env.KNOWLEDGE_SDK_BASE_URL;
  process.env.KNOWLEDGE_SDK_BASE_URL = 'http://127.0.0.1:8088';
  try {
    const gw = new KnowledgeGateway(null);
    assert.equal(gw.getStatus().mode, 'live');

    // Upstream space sync toggles local frozen state cleanly
    gw.syncSpacesFromUpstream([
      { spaceId: 'SPC-KRAS-G12D', frozen: true, freezeReason: 'Upstream IND Hold' },
    ]);
    assert.equal(gw.isSpaceFrozen('PRJ-KRAS-G12D').frozen, true);

    gw.syncSpacesFromUpstream([{ spaceId: 'SPC-KRAS-G12D', frozen: false, freezeReason: null }]);
    assert.equal(gw.isSpaceFrozen('PRJ-KRAS-G12D').frozen, false);

    // Upstream 409 block records COMPLIANCE_WRITE_BLOCKED_409 + marks space frozen + appears in export bundle
    const up409 = gw.recordUpstreamFrozenWriteBlock({
      spaceIdOrProjectId: 'SPC-KRAS-G12D',
      actor: '陈明远 博士',
      role: '药物化学',
      targetId: 'MF-108',
      action: 'POST /v2/assets',
      traceId: 'trc_live_409',
    });
    assert.equal(up409.status, 409);
    assert.equal(up409.audit.eventType, 'COMPLIANCE_WRITE_BLOCKED_409');
    assert.equal(up409.audit.v21Trace.security_event_schema, 'ks_v7_security_event');
    assert.equal(gw.isSpaceFrozen('PRJ-KRAS-G12D').frozen, true);

    // QA SoD block records SOD_WRITE_BLOCKED_403 and appears in export bundle
    const sod403 = gw.recordSodWriteBlocked({
      spaceIdOrProjectId: 'SPC-KRAS-G12D',
      actor: '赵谨言 (QA)',
      role: 'QA 合规官',
      action: 'POST /v2/assets',
      traceId: 'trc_live_qa_403',
    });
    assert.equal(sod403.status, 403);

    const bundle = gw.exportComplianceBundle('SPC-KRAS-G12D', { viewerRole: 'QA 合规官' });
    assert.equal(bundle.chainValid, true);
    assert.ok(bundle.securitySummary.blocked409Count >= 1);
    assert.ok(bundle.securitySummary.blocked403Count >= 1);
    assert.ok(
      bundle.auditEvents.some(
        (e) => e.eventType === 'COMPLIANCE_WRITE_BLOCKED_409' && e.v21Trace.trace_id === 'trc_live_409',
      ),
    );
    assert.ok(
      bundle.auditEvents.some(
        (e) => e.eventType === 'SOD_WRITE_BLOCKED_403' && e.v21Trace.trace_id === 'trc_live_qa_403',
      ),
    );
  } finally {
    if (prevBase === undefined) delete process.env.KNOWLEDGE_SDK_BASE_URL;
    else process.env.KNOWLEDGE_SDK_BASE_URL = prevBase;
  }
});

test('Proposal lifecycle events: submitted -> human gate, approved -> next stage bot, rejected -> origin bot', async () => {
  const prevWebhook = process.env.OPENBOT_EVENT_WEBHOOK_URL;
  const prevSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET;
  const origFetch = globalThis.fetch;
  const delivered: Array<{ url: string; body: Record<string, unknown>; targetBot: string | null }> = [];
  process.env.OPENBOT_EVENT_WEBHOOK_URL = 'https://openbot.internal.test/webhooks/nexpharma-events';
  process.env.KNOWLEDGE_SDK_HMAC_SECRET = 'test-proposal-lifecycle-secret-32chars';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    delivered.push({
      url: String(input),
      body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
      targetBot: headers.get('x-openbot-target-bot'),
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  try {
    const gw = new KnowledgeGateway(null);
    const submitRes = gw.submitAgentProposal({
      projectId: 'PRJ-KRAS-G12D',
      proposalType: 'sar_modification',
      botId: 'bot_medchem_designer',
      botName: 'DMTA 与算力守护数字人',
      moleculeIds: ['MF-108'],
      title: 'MF-108 氯代优化提案',
      rationale: '降低 hERG 风险并维持 IC50 < 2 nM',
      traceId: 'trc_prop_lifecycle_1',
    });
    assert.equal(submitRes.status, 201);
    const proposal = submitRes.body.proposal as import('./knowledgeGateway.ts').AgentProposalRecord;

    const subEvt = await gw.emitProposalSubmittedEvent(proposal);
    assert.equal(subEvt.eventType, 'AGENT_PROPOSAL_SUBMITTED');
    assert.equal(subEvt.targetBotId, 'human_reviewer');
    assert.equal(subEvt.deliveryStatus, 'webhook_delivered');

    const approveEvt = await gw.emitProposalReviewedEvent({
      proposal,
      decision: 'approve',
      actor: '陈明远 博士',
      role: '项目负责人',
      reviewNote: '同意进入专利 FTO 复核',
      traceId: proposal.traceId,
    });
    assert.equal(approveEvt.eventType, 'AGENT_PROPOSAL_APPROVED');
    assert.equal(approveEvt.targetBotId, 'bot_fto_analyst');
    assert.equal(approveEvt.payload.nextStage, 'fto_and_sop_verification');
    assert.equal(approveEvt.deliveryStatus, 'webhook_delivered');

    const rejectEvt = await gw.emitProposalReviewedEvent({
      proposal,
      decision: 'reject',
      actor: '陈明远 博士',
      role: '项目负责人',
      reviewNote: '请补充溶解度与 hERG 对比数据后再提',
      traceId: proposal.traceId,
    });
    assert.equal(rejectEvt.eventType, 'AGENT_PROPOSAL_REJECTED');
    assert.equal(rejectEvt.targetBotId, 'bot_medchem_designer');
    assert.equal(rejectEvt.payload.nextStage, 'proposal_revision');
    assert.equal(rejectEvt.deliveryStatus, 'webhook_delivered');

    assert.equal(delivered.length, 3);
    assert.equal(delivered[0].body.eventType, 'AGENT_PROPOSAL_SUBMITTED');
    assert.equal(delivered[1].targetBot, 'bot_fto_analyst');
    assert.equal(delivered[2].targetBot, 'bot_medchem_designer');

    // Verify PipelineStageRun state machine projection by traceId
    const runsPending = gw.listPipelineStageRuns({ traceId: 'trc_prop_lifecycle_1' });
    assert.equal(runsPending.length, 1);
    assert.equal(runsPending[0].status, 'awaiting_human_gate');
    assert.deepEqual(runsPending[0].pendingProposalIds, [proposal.proposalId]);
    assert.ok(runsPending[0].timeline.length >= 4);

    // Approve the proposal in store -> state advances to in_progress / fto_and_sop_verification
    const reviewRes = gw.reviewAgentProposal({
      proposalId: proposal.proposalId,
      decision: 'approve',
      actor: '陈明远 博士',
      role: '项目负责人',
      traceId: 'trc_prop_lifecycle_1',
    });
    assert.equal(reviewRes.status, 200);
    await gw.emitProposalReviewedEvent({
      proposal,
      decision: 'approve',
      actor: '陈明远 博士',
      role: '项目负责人',
      traceId: 'trc_prop_lifecycle_1',
    });
    const runsApproved = gw.listPipelineStageRuns({ traceId: 'trc_prop_lifecycle_1' });
    assert.equal(runsApproved[0].pendingProposalIds.length, 0);
    assert.deepEqual(runsApproved[0].approvedProposalIds, [proposal.proposalId]);
    assert.equal(runsApproved[0].currentStage, 'fto_and_sop_verification');
    assert.equal(runsApproved[0].currentBotId, 'bot_fto_analyst');
  } finally {
    globalThis.fetch = origFetch;
    if (prevWebhook === undefined) delete process.env.OPENBOT_EVENT_WEBHOOK_URL;
    else process.env.OPENBOT_EVENT_WEBHOOK_URL = prevWebhook;
    if (prevSecret === undefined) delete process.env.KNOWLEDGE_SDK_HMAC_SECRET;
    else process.env.KNOWLEDGE_SDK_HMAC_SECRET = prevSecret;
  }
});

test('P2: recordProposalLearningFeedback posts HMAC-signed capsule to /v2/learning:feedback', async () => {
  const prevBase = process.env.KNOWLEDGE_SDK_BASE_URL;
  const prevSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET;
  process.env.KNOWLEDGE_SDK_BASE_URL = 'http://127.0.0.1:8088';
  process.env.KNOWLEDGE_SDK_HMAC_SECRET = 'test-p2-learning-hmac-secret-32chars';

  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const hdrs: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        hdrs[k.toLowerCase()] = v;
      }
    }
    calls.push({ url, headers: hdrs, body: JSON.parse(String(init?.body || '{}')) });
    return new Response(
      JSON.stringify({
        ok: true,
        capsule_doc_id: 'doc_capsule_p2_001',
        weight_delta: 0.15,
        superseded_doc_ids: ['doc_old_001'],
        impact_alerts_created: 1,
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const gw = new KnowledgeGateway();
    const submitted = gw.submitAgentProposal({
      botId: 'bot_medchem_designer',
      projectId: 'PRJ-KRAS-G12D',
      proposalType: 'sar_modification',
      title: 'MF-108 氯代优化经验沉淀',
      rationale: '降低 hERG 抑制风险',
      actionPayload: { nextStep: '推进 FTO 核查' },
      moleculeIds: ['MF-108'],
      traceId: 'trc_p2_test_001',
    });
    assert.equal(submitted.status, 201);
    const proposal = submitted.body.proposal as import('./knowledgeGateway.ts').AgentProposalRecord;

    const syncRes = await gw.recordProposalLearningFeedback({
      proposal,
      decision: 'approve',
      actor: '陈明远 博士',
      role: '项目负责人',
      reviewNote: '复核通过，写入经验胶囊',
      auditEventId: 'AUD-P2-001',
      traceId: 'trc_p2_test_001',
    });
    assert.equal(syncRes.synced, true);
    assert.equal(syncRes.capsuleDocId, 'doc_capsule_p2_001');
    assert.equal(syncRes.weightDelta, 0.15);
    assert.deepEqual(syncRes.supersededDocIds, ['doc_old_001']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://127.0.0.1:8088/v2/learning:feedback');
    assert.equal(calls[0].body.decision, 'approved');
    assert.equal(calls[0].body.proposal_id, proposal.proposalId);
    assert.ok(calls[0].headers['x-kb-signature']);
  } finally {
    globalThis.fetch = origFetch;
    if (prevBase === undefined) delete process.env.KNOWLEDGE_SDK_BASE_URL;
    else process.env.KNOWLEDGE_SDK_BASE_URL = prevBase;
    if (prevSecret === undefined) delete process.env.KNOWLEDGE_SDK_HMAC_SECRET;
    else process.env.KNOWLEDGE_SDK_HMAC_SECRET = prevSecret;
  }
});

test('Conversational agent project initiation: propose_project_initiation -> human confirmation -> WorkbenchStore + KnowledgeOS space + PH-INI charter + DMTA kickoff', async () => {
  const { WorkbenchStore } = await import('./workbenchStore.ts');
  const { buildProposalReviewFormDocument } = await import('./knowledgeAssetTemplates.ts');
  const gw = new KnowledgeGateway(null);
  const store = new WorkbenchStore(null);

  // 1. QA SoD and CRO bot are strictly blocked from initiating new projects
  const qaDenied = gw.invokeMcpTool({
    toolName: 'propose_project_initiation',
    args: {
      projectId: 'PRJ-EGFR-C797S',
      name: 'EGFR C797S 抑制剂',
      target: 'EGFR C797S',
      indication: 'NSCLC',
      rationale: 'QA should be blocked',
    },
    actor: '赵谨言 (QA)',
    role: 'QA 合规官',
  });
  assert.equal(qaDenied.status, 403);

  const croDenied = gw.invokeMcpTool({
    toolName: 'propose_project_initiation',
    args: {
      projectId: 'PRJ-EGFR-C797S',
      name: 'EGFR C797S 抑制剂',
      target: 'EGFR C797S',
      indication: 'NSCLC',
      rationale: 'CRO bot should be blocked',
      botId: 'openbot-cro-coordinator',
    },
    actor: 'CRO Bot',
    role: 'OpenBot Bot',
  });
  assert.equal(croDenied.status, 403);

  // 2. Daibai Steward proposes a brand-new pipeline after conversational intake
  const proposeRes = gw.invokeMcpTool({
    toolName: 'propose_project_initiation',
    args: {
      projectId: 'PRJ-EGFR-C797S',
      name: 'EGFR C797S 第四代选择性抑制剂',
      target: 'EGFR C797S',
      indication: '非小细胞肺癌（奥希替尼耐药）',
      modality: 'small_molecule',
      mechanism: '非共价别构/ATP竞争双机制抑制剂',
      leadScientist: '林知行 博士',
      tppIc50MaxNm: 10,
      tppHergMinUm: 30,
      tppNotes: '口服生物利用度 F >= 35%，脑穿透 Kp,uu >= 0.3',
      rationale: '针对三代 EGFR-TKI 奥希替尼耐药后的 C797S 突变患者群体，通过与用户对话明确 TPP 与立项依据。',
      botId: 'daibai-steward',
    },
    actor: '林知行 博士',
    role: '项目负责人',
  });
  assert.equal(proposeRes.status, 200);
  const resultBody = (proposeRes.body as unknown as {
    result: {
      requiresHumanConfirmation: boolean;
      proposal: { proposalId: string; projectId: string; spaceId: string; status: string; proposalType: string };
    };
  }).result;
  assert.equal(resultBody.requiresHumanConfirmation, true);
  assert.equal(resultBody.proposal.projectId, 'PRJ-EGFR-C797S');
  assert.equal(resultBody.proposal.spaceId, 'SPC-EGFR-C797S');
  assert.equal(resultBody.proposal.status, 'pending_review');
  assert.equal(resultBody.proposal.proposalType, 'project_initiation');

  // 3. Human confirms initiation -> WorkbenchStore creates project + KnowledgeGateway creates space + PH-INI charter + routes to bot_medchem_designer
  const reviewRes = gw.reviewAgentProposal({
    proposalId: resultBody.proposal.proposalId,
    decision: 'approve',
    actor: '林知行 博士',
    role: '项目负责人',
    reviewNote: '确认立项参数无误，启动 AI 驱动 DMTA 闭环。',
  });
  assert.equal(reviewRes.status, 200);

  const created = store.createProject(
    {
      id: 'PRJ-EGFR-C797S',
      name: 'EGFR C797S 第四代选择性抑制剂',
      target: 'EGFR C797S',
      indication: '非小细胞肺癌（奥希替尼耐药）',
      leadScientist: '林知行 博士',
      modalities: ['small_molecule'],
    },
    { maxIc50Nm: 10, updatedBy: '林知行 博士' },
  );
  assert.equal(created.created, true);
  assert.equal(created.project.id, 'PRJ-EGFR-C797S');
  assert.equal(store.getState().tppProfiles['PRJ-EGFR-C797S'].thresholds.maxIc50Nm, 10);

  const spaceRes = await gw.ensureSpaceForProject({
    project: created.project,
    actor: '林知行 博士',
    role: '项目负责人',
  });
  assert.equal(spaceRes.created, true);
  assert.equal(spaceRes.space.spaceId, 'SPC-EGFR-C797S');

  const nextStage = gw.resolveNextStageForProposal('project_initiation');
  assert.equal(nextStage.botId, 'bot_medchem_designer');
  assert.equal(nextStage.nextStage, 'initial_dmta_kickoff');

  const proposalRecord = reviewRes.body.proposal as import('./knowledgeGateway.ts').AgentProposalRecord;
  const charter = buildProposalReviewFormDocument({
    proposal: proposalRecord,
    decision: 'approve',
    actor: '林知行 博士',
    role: '项目负责人',
    molecules: [],
  });
  assert.equal(charter.classCode, 'PH-INI');
  assert.ok(charter.docCode.startsWith('PH-INI-'));
  assert.ok(charter.markdown.includes('EGFR C797S'));
  assert.ok(charter.markdown.includes('bot_medchem_designer'));
});





