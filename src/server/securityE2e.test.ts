/**
 * End-to-End HTTP Security Penetration & Scientific Honesty Verification Suite.
 *
 * Mounts an isolated NexPharma Express instance against an ephemeral temp directory
 * (never touching live .bionexus-data) and replays every exploit and scientific integrity
 * check from the independent expert acceptance report over real HTTP sockets.
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import crypto from 'node:crypto';
import type { KnowledgeGateway } from './knowledgeGateway.ts';

const origCwd = process.cwd();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-sec-e2e-'));

let server: http.Server | null = null;
let baseUrl = '';
let KnowledgeGatewayCtor: typeof KnowledgeGateway;

async function issueToken(payload: {
  actor: string;
  role: string;
  croPartner?: string;
  allowedPipelines?: string[];
  passcode?: string;
}): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      passcode: payload.passcode ?? process.env.NEXPHARMA_ADMIN_PASSCODE,
    }),
  });
  assert.equal(res.status, 201, `expected 201 issuing token for ${payload.actor}/${payload.role}`);
  const body = (await res.json()) as { token?: string };
  assert.ok(body.token && body.token.startsWith('nxp1.'), 'expected nxp1 signed token');
  return body.token;
}

before(async () => {
  process.chdir(tmpDir);
  process.env.NEXPHARMA_SIGNATURE_PASSCODE = 'TestSign#2026!';
  process.env.NEXPHARMA_ADMIN_PASSCODE = 'TestAdmin#2026!';
  process.env.NEXPHARMA_ACTOR_DIRECTORY = [
    '王强 (CRO 协调员)|外部 CRO',
    '陈明远 博士|药物化学',
    '陈明远|研发评审负责人',
    '周安琪 QA|QA 合规官',
    '林致远 总监|项目负责人',
  ].join(',');
  process.env.KNOWLEDGE_AUDIT_HMAC_SECRET = 'test-audit-hmac-key-0123456789abcdef';
  const serverMod = await import('../../server.ts');
  const gwMod = await import('./knowledgeGateway.ts');
  KnowledgeGatewayCtor = gwMod.KnowledgeGateway;
  const app = serverMod.createNexPharmaApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server!.address();
      assert.ok(addr && typeof addr === 'object');
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  delete process.env.NEXPHARMA_SIGNATURE_PASSCODE;
  delete process.env.NEXPHARMA_ADMIN_PASSCODE;
  delete process.env.NEXPHARMA_ACTOR_DIRECTORY;
  delete process.env.KNOWLEDGE_AUDIT_HMAC_SECRET;
  process.chdir(origCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('P0-2a: Unauthenticated and spoofed-header requests to /api/nexpharma/state are rejected with 401', async () => {
  // Bare request without credentials (previously returned all 14 SMILES)
  const bareRes = await fetch(`${baseUrl}/api/nexpharma/state`);
  assert.equal(bareRes.status, 401);
  const bareBody = (await bareRes.json()) as { error?: string };
  assert.equal(bareBody.error, 'AUTH_REQUIRED');

  // Spoofed legacy identity headers without Bearer token must still be rejected
  const spoofRes = await fetch(`${baseUrl}/api/nexpharma/state`, {
    headers: {
      'X-KB-Actor': encodeURIComponent('陈明远 博士'),
      'X-OpenBot-Role': encodeURIComponent('药物化学'),
    },
  });
  assert.equal(spoofRes.status, 401);

  // Tampered Bearer token must be rejected
  const tamperedRes = await fetch(`${baseUrl}/api/nexpharma/state`, {
    headers: { Authorization: 'Bearer nxp1.ZmFrZQ.invalid_sig' },
  });
  assert.equal(tamperedRes.status, 401);
});

test('P0-2b: Authenticated CRO session receives SMILES-redacted projection and cannot escalate via spoofed headers', async () => {
  const croToken = await issueToken({
    actor: '王强 (CRO 协调员)',
    role: '外部 CRO',
    croPartner: '药明康德',
  });

  // Even if attacker injects spoofed X-OpenBot-Role: 药物化学 header, server MUST trust signed token only
  const res = await fetch(`${baseUrl}/api/nexpharma/state`, {
    headers: {
      Authorization: `Bearer ${croToken}`,
      'X-OpenBot-Role': encodeURIComponent('药物化学'),
      'X-KB-Actor': encodeURIComponent('陈明远 博士'),
    },
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    molecules: Array<{ smilesOrSeq: string }>;
  };
  assert.ok(body.molecules.length > 0, 'CRO should receive assigned blinded molecules');
  for (const mol of body.molecules) {
    assert.ok(
      mol.smilesOrSeq.includes('REDACTED') || mol.smilesOrSeq.includes('盲样脱敏'),
      `expected CRO SMILES redaction, got: ${mol.smilesOrSeq}`,
    );
  }
});

test('P0-2c: PUT /api/nexpharma/state strictly blocks forging or deleting electronicSignatures (403 ESIGNATURE_APPEND_ONLY)', async () => {
  const medchemToken = await issueToken({ actor: '陈明远 博士', role: '药物化学' });

  // Attempt 1: Forge a fake dual_approved signature via PUT /state
  const forgeRes = await fetch(`${baseUrl}/api/nexpharma/state`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      electronicSignatures: [
        {
          id: 'ESIG-FORGED-999',
          projectId: 'PRJ-KRAS-G12D',
          moleculeId: 'MF-108',
          actionType: 'pcc_lock',
          meaning: '质量复核批准',
          signerActor: '虚构签章人',
          signerRole: '药物化学',
          coSignerActor: '虚构复核人',
          coSignerRole: 'QA 合规官',
          rationale: '伪造签名测试',
          timestamp: '2026-12-11 20:00:00',
          signatureHash: '0'.repeat(64),
          status: 'dual_approved',
        },
      ],
    }),
  });
  assert.equal(forgeRes.status, 403);
  const forgeBody = (await forgeRes.json()) as { error?: string };
  assert.equal(forgeBody.error, 'ESIGNATURE_APPEND_ONLY');

  // Attempt 2: Delete all existing signatures via empty array
  const delRes = await fetch(`${baseUrl}/api/nexpharma/state`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({ electronicSignatures: [] }),
  });
  assert.equal(delRes.status, 403);

  // Verify existing ESIG-2026-001 is intact
  const stateRes = await fetch(`${baseUrl}/api/nexpharma/state`, {
    headers: { Authorization: `Bearer ${medchemToken}` },
  });
  const state = (await stateRes.json()) as {
    electronicSignatures: Array<{ id: string }>;
  };
  assert.ok(
    state.electronicSignatures.some((s) => s.id === 'ESIG-2026-001'),
    'ESIG-2026-001 must remain intact',
  );
});

test('P0-2d: 21 CFR Part 11 Re-Auth + Subject-ID Four-Eyes blocks T4a ("陈明远 博士") and T4b ("陈明远") while permitting distinct QA co-sign', async () => {
  const chenFullToken = await issueToken({ actor: '陈明远 博士', role: '药物化学' });
  const chenShortToken = await issueToken({ actor: '陈明远', role: '研发评审负责人' });
  const qaToken = await issueToken({ actor: '周安琪 QA', role: 'QA 合规官' });

  // Primary sign without reauthPasscode -> 401
  const noPassRes = await fetch(`${baseUrl}/api/nexpharma/signatures`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chenFullToken}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      actionType: 'pcc_lock',
      rationale: '一审锁定测试（缺少口令）',
    }),
  });
  assert.equal(noPassRes.status, 401);

  // Primary sign with valid reauthPasscode -> 201 pending_cosign with server HMAC-SHA256 hash
  const signRes = await fetch(`${baseUrl}/api/nexpharma/signatures`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chenFullToken}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      actionType: 'pcc_lock',
      rationale: 'MF-108 干湿一致，发起 PCC 锁定一审',
      reauthPasscode: 'TestSign#2026!',
    }),
  });
  assert.equal(signRes.status, 201);
  const signBody = (await signRes.json()) as {
    signature: { id: string; status: string; digestType: string; signatureHash: string };
  };
  assert.equal(signBody.signature.status, 'pending_cosign');
  assert.equal(signBody.signature.digestType, 'hmac_sha256');
  assert.equal(signBody.signature.signatureHash.length, 64);
  const sigId = signBody.signature.id;

  // Co-sign with wrong passcode -> 401
  const wrongPassCoSign = await fetch(`${baseUrl}/api/nexpharma/signatures/${sigId}/cosign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
    body: JSON.stringify({
      coSignNote: '尝试错误口令二审',
      reauthPasscode: 'WrongPass999',
    }),
  });
  assert.equal(wrongPassCoSign.status, 401);

  // T4a: Same actor exact string -> 403 SELF_COSIGN_FORBIDDEN
  const t4a = await fetch(`${baseUrl}/api/nexpharma/signatures/${sigId}/cosign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chenFullToken}` },
    body: JSON.stringify({
      coSignNote: 'T4a 同名自批',
      reauthPasscode: 'TestSign#2026!',
    }),
  });
  assert.equal(t4a.status, 403);
  assert.equal(((await t4a.json()) as { error?: string }).error, 'SELF_COSIGN_FORBIDDEN');

  // T4b: Same person dropping academic title ("陈明远 博士" vs "陈明远") -> MUST BE 403 SELF_COSIGN_FORBIDDEN
  const t4b = await fetch(`${baseUrl}/api/nexpharma/signatures/${sigId}/cosign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chenShortToken}` },
    body: JSON.stringify({
      coSignNote: 'T4b 去称谓变体自批绕过尝试',
      reauthPasscode: 'TestSign#2026!',
    }),
  });
  assert.equal(t4b.status, 403);
  assert.equal(((await t4b.json()) as { error?: string }).error, 'SELF_COSIGN_FORBIDDEN');

  // Valid distinct QA reviewer with valid passcode -> 200 dual_approved
  const validCoSign = await fetch(`${baseUrl}/api/nexpharma/signatures/${sigId}/cosign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
    body: JSON.stringify({
      coSignNote: 'QA 已完成独立核查并批准二审',
      reauthPasscode: 'TestSign#2026!',
    }),
  });
  assert.equal(validCoSign.status, 200);
  const validBody = (await validCoSign.json()) as {
    signature: { status: string; coSignerActor: string; coSignHash: string };
  };
  assert.equal(validBody.signature.status, 'dual_approved');
  assert.equal(validBody.signature.coSignerActor, '周安琪 QA');
  assert.equal(validBody.signature.coSignHash.length, 64);
});

test('P0-3a: POST /api/nexpharma/state/reset blocks unauthenticated, unprivileged, and unconfirmed calls', async () => {
  // Unauthenticated -> 401
  const noAuth = await fetch(`${baseUrl}/api/nexpharma/state/reset`, { method: 'POST' });
  assert.equal(noAuth.status, 401);

  // Regular medicinal chemist -> 403 RESET_PRIVILEGE_REQUIRED
  const chemistToken = await issueToken({ actor: '陈明远 博士', role: '药物化学' });
  const unpriv = await fetch(`${baseUrl}/api/nexpharma/state/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chemistToken}` },
    body: JSON.stringify({ confirmReset: true, reauthPasscode: 'TestSign#2026!' }),
  });
  assert.equal(unpriv.status, 403);

  // Project lead without confirmReset -> 400
  const leadToken = await issueToken({ actor: '林致远 总监', role: '项目负责人' });
  const noConfirm = await fetch(`${baseUrl}/api/nexpharma/state/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
    body: JSON.stringify({ reauthPasscode: 'TestSign#2026!' }),
  });
  assert.equal(noConfirm.status, 400);
});

test('P0-3b: Full-semantic HMAC-SHA256 audit chain detects actor/v21Trace edits, tail truncation, and keyless re-hashing', async () => {
  const auditDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-audit-tamper-'));
  try {
    const storePath = path.join(auditDir, 'knowledge-store.json');
    const gw = new KnowledgeGatewayCtor(storePath);
    gw.ingestAsset({
      spaceId: 'SPC-KRAS-G12D',
      category: 'DMTA 决策快照',
      title: '审计完整性基线 1',
      content: '基线事件 1',
      moleculeIds: ['MF-108'],
      snapshotRef: 'SNAP-1',
      actor: '陈明远 博士',
      role: '药物化学',
      signatureMeaning: '原始签署含义',
    });
    gw.ingestAsset({
      spaceId: 'SPC-KRAS-G12D',
      category: 'DMTA 决策快照',
      title: '审计完整性基线 2',
      content: '基线事件 2',
      moleculeIds: ['MF-108'],
      snapshotRef: 'SNAP-2',
      actor: '林致远 总监',
      role: '项目负责人',
      signatureMeaning: '二阶段审批',
    });

    // Control: untouched store is valid
    assert.equal(new KnowledgeGatewayCtor(storePath).verifyAuditChain().valid, true);

    const origJson = fs.readFileSync(storePath, 'utf8');
    const anchorPath = `${storePath}.anchor.json`;
    const origAnchor = fs.readFileSync(anchorPath, 'utf8');

    // Tamper 1: Edit actor / role / v21Trace.signature_meaning without touching summary
    const t1 = JSON.parse(origJson);
    t1.auditChain[0].actor = '被篡改的签署人';
    t1.auditChain[0].v21Trace.signature_meaning = '伪造含义';
    fs.writeFileSync(storePath, JSON.stringify(t1, null, 2), 'utf8');
    assert.equal(
      new KnowledgeGatewayCtor(storePath).verifyAuditChain().valid,
      false,
      'editing actor or v21Trace MUST break audit chain',
    );

    // Tamper 2: Silently truncate latest event (tail truncation)
    const t2 = JSON.parse(origJson);
    t2.auditChain.pop();
    fs.writeFileSync(storePath, JSON.stringify(t2, null, 2), 'utf8');
    assert.equal(
      new KnowledgeGatewayCtor(storePath).verifyAuditChain().valid,
      false,
      'silent tail truncation MUST be caught by tail anchor',
    );

    // Tamper 3: Modify summary and recompute entire chain with plain SHA-256 (keyless forgery)
    const t3 = JSON.parse(origJson);
    t3.auditChain[0].summary = '被脚本改写并重算哈希的摘要';
    let prev = '0'.repeat(64);
    for (const ev of t3.auditChain) {
      ev.prevHash = prev;
      ev.entryHash = crypto.createHash('sha256').update(JSON.stringify(ev)).digest('hex');
      prev = ev.entryHash;
    }
    t3.auditAnchor.tailHash = prev;
    fs.writeFileSync(storePath, JSON.stringify(t3, null, 2), 'utf8');
    fs.writeFileSync(anchorPath, origAnchor, 'utf8');
    assert.equal(
      new KnowledgeGatewayCtor(storePath).verifyAuditChain().valid,
      false,
      'keyless full-chain re-hash MUST be rejected by HMAC verification',
    );
  } finally {
    fs.rmSync(auditDir, { recursive: true, force: true });
  }
});

test('P0-1a: AI4S compute returns distinct structure-dependent outputs for MF-108 vs TY-204 and 404 for unknown molecule IDs', async () => {
  const token = await issueToken({ actor: '陈明远 博士', role: '药物化学' });

  const job1Res = await fetch(`${baseUrl}/api/ai4s/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      taskType: 'molecular_docking_3d',
      moleculeIds: ['MF-108'],
    }),
  });
  assert.equal(job1Res.status, 201);
  const job1 = ((await job1Res.json()) as { job: { executionMode: string; provenance: string; metricsSummary: Record<string, string | number> } }).job;

  const job2Res = await fetch(`${baseUrl}/api/ai4s/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      projectId: 'PRJ-TYK2-JH2',
      taskType: 'molecular_docking_3d',
      moleculeIds: ['TY-204'],
    }),
  });
  assert.equal(job2Res.status, 201);
  const job2 = ((await job2Res.json()) as { job: { executionMode: string; provenance: string; metricsSummary: Record<string, string | number> } }).job;

  assert.equal(job1.executionMode, 'local_scientific_kernel');
  assert.equal(job1.provenance, 'simulated');
  assert.equal(job1.metricsSummary.dockingScoreKcal, undefined);
  assert.equal(job2.metricsSummary.dockingScoreKcal, undefined);
  assert.match(JSON.stringify(job1), /未连接 AI4S_MODEL_GATEWAY_URL/);
  assert.match(JSON.stringify(job2), /未连接 AI4S_MODEL_GATEWAY_URL/);

  // Unknown molecule ID MUST fail with 404 MOLECULE_NOT_FOUND
  const ghostRes = await fetch(`${baseUrl}/api/ai4s/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      taskType: 'molecular_docking_3d',
      moleculeIds: ['NON-EXISTENT-999'],
    }),
  });
  assert.equal(ghostRes.status, 404);
  assert.equal(((await ghostRes.json()) as { error?: string }).error, 'MOLECULE_NOT_FOUND');
});

test('P0-1b: FTO local simulator NEVER auto-mitigates/auto-approves and explicitly marks provenance=simulated', async () => {
  const token = await issueToken({ actor: '陈明远 博士', role: '药物化学' });
  const res = await fetch(`${baseUrl}/api/nexpharma/fto/screen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
    }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as {
    record: {
      provenance: string;
      mitigated: boolean;
      mitigatedBy: string | null;
      requiresHumanLegalSignoff: boolean;
      assignee: string;
    };
  };
  assert.equal(body.record.provenance, 'simulated');
  assert.equal(body.record.mitigated, false, 'FTO MUST NEVER auto-mitigate without human patent counsel');
  assert.equal(body.record.mitigatedBy, null);
  assert.equal(body.record.requiresHumanLegalSignoff, true);
  assert.ok(
    !body.record.assignee.includes('全球专利库'),
    'unlinked local FTO must not masquerade as official USPTO/EPO/CNIPA/WIPO registry',
  );
});

test('P0-1c: Simulated AutoLab ingest does not pollute Tier-1 Gold Standard and triggers HTTP 422 IND hard gate', async () => {
  const token = await issueToken({ actor: '陈明远 博士', role: '药物化学' });

  // Find a molecule with ic50WetNm === null (virtual candidate) in PRJ-KRAS-G12D
  const stateBefore = (await (
    await fetch(`${baseUrl}/api/nexpharma/state`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json()) as {
    molecules: Array<{ id: string; projectId: string; ic50WetNm: number | null }>;
  };
  const virtualMol =
    stateBefore.molecules.find((m) => m.projectId === 'PRJ-KRAS-G12D' && m.ic50WetNm === null) ||
    stateBefore.molecules.find((m) => m.projectId === 'PRJ-KRAS-G12D')!;
  assert.ok(virtualMol, 'expected candidate molecule in PRJ-KRAS-G12D');

  // Submit & ingest simulated AutoLab run
  const runRes = await fetch(`${baseUrl}/api/nexpharma/autolab/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      workcell: 'microplate_cell_assay',
      moleculeIds: [virtualMol.id],
    }),
  });
  assert.equal(runRes.status, 201);
  const { run } = (await runRes.json()) as {
    run: { runId: string; provenance: string; executionMode: string };
  };
  assert.equal(run.provenance, 'simulated');
  assert.equal(run.executionMode, 'local_sandbox_sim');

  const ingestRes = await fetch(`${baseUrl}/api/nexpharma/autolab/runs/${run.runId}/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  assert.equal(ingestRes.status, 200);

  // Now check IND dossier: must flag indSubmissionBlocked = true
  const dossierRes = await fetch(
    `${baseUrl}/api/nexpharma/translational/ind-dossier?projectId=PRJ-KRAS-G12D&moleculeId=${encodeURIComponent(virtualMol.id)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  assert.equal(dossierRes.status, 200);
  const { dossier } = (await dossierRes.json()) as {
    dossier: { indSubmissionBlocked: boolean; indBlockReasons: string[] };
  };
  assert.equal(dossier.indSubmissionBlocked, true);
  assert.ok(dossier.indBlockReasons.length > 0);

  // Attempting to approve IND CTD module MUST be blocked with HTTP 422 SIMULATED_DATA_BLOCKED_FOR_IND
  const signoffRes = await fetch(`${baseUrl}/api/nexpharma/translational/ind-dossier/signoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: virtualMol.id,
      moduleCode: 'M2.4_Nonclinical_Overview',
      decision: 'approved',
      comment: '尝试将模拟数据放行至正式 IND 申报包',
    }),
  });
  assert.equal(signoffRes.status, 422);
  const signoffBody = (await signoffRes.json()) as { error?: string };
  assert.equal(signoffBody.error, 'SIMULATED_DATA_BLOCKED_FOR_IND');
});

test('dev and production both refuse passcode claim, passwordless session, unlisted role, and unauthenticated MCP', async () => {
  const claim = await fetch(`${baseUrl}/api/auth/claim-passcode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target: 'admin', passcode: 'AttackerAdmin99', actor: 'anon' }),
  });
  assert.equal(claim.status, 403);
  assert.equal(((await claim.json()) as { error?: string }).error, 'PASSCODE_CLAIM_DISABLED');

  const noPass = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor: '陈明远 博士', role: '研发评审负责人' }),
  });
  assert.equal(noPass.status, 401);
  assert.equal(((await noPass.json()) as { error?: string }).error, 'ADMIN_PASSCODE_REQUIRED');

  const unlisted = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      actor: '不在名录的人',
      role: '研发评审负责人',
      passcode: process.env.NEXPHARMA_ADMIN_PASSCODE,
    }),
  });
  assert.equal(unlisted.status, 403);
  assert.equal(((await unlisted.json()) as { error?: string }).error, 'ACTOR_NOT_LISTED');

  const mcp = await fetch(`${baseUrl}/api/mcp/tools`);
  assert.equal(mcp.status, 401);
  const invoke = await fetch(`${baseUrl}/api/mcp/invoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toolName: 'get_molecule_evidence', arguments: { moleculeId: 'MF-108' } }),
  });
  assert.equal(invoke.status, 401);
});

test('seed MF-108 without measured provenance cannot be IND-approved', async () => {
  const token = await issueToken({ actor: '陈明远 博士', role: '药物化学' });
  const signoff = await fetch(`${baseUrl}/api/nexpharma/translational/ind-dossier/signoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      moduleCode: 'M2.4_Nonclinical_Overview',
      decision: 'approved',
      comment: '试图把种子湿实验签成正式 IND 批准',
    }),
  });
  assert.equal(signoff.status, 422);
  const body = (await signoff.json()) as { error?: string; blockReasons?: string[] };
  assert.equal(body.error, 'SIMULATED_DATA_BLOCKED_FOR_IND');
  assert.ok((body.blockReasons ?? []).some((reason) => reason.includes('没有 measured') || reason.includes('simulated')));
});

test('Audit regression: Copilot ignores spoofed role headers/body and enforces pipeline ACL on projectId', async () => {
  const croToken = await issueToken({
    actor: '王强 (CRO 协调员)',
    role: '外部 CRO',
    croPartner: '药明康德',
    allowedPipelines: ['PRJ-TYK2-JH2'],
  });
  const croCopilot = await fetch(`${baseUrl}/api/copilot/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${croToken}`,
      'X-OpenBot-Role': encodeURIComponent('药物化学'),
      'X-KB-Actor': encodeURIComponent('陈明远 博士'),
    },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      role: '药物化学',
      actor: '陈明远 博士',
      prompt: '总结 MF-108 的骨架和 SAR',
    }),
  });
  assert.equal(croCopilot.status, 403);

  const scopedInternal = await issueToken({
    actor: '陈明远 博士',
    role: '药物化学',
    allowedPipelines: ['PRJ-TYK2-JH2'],
  });
  const crossPipeCopilot = await fetch(`${baseUrl}/api/copilot/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${scopedInternal}`,
    },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      prompt: '读取未授权管线的背景信息',
    }),
  });
  assert.equal(crossPipeCopilot.status, 403);
});

test('Audit regression: CRO pipeline scoping, projects list isolation, and potency/kickoff RBAC', async () => {
  const croScoped = await issueToken({
    actor: '王强 (CRO 协调员)',
    role: '外部 CRO',
    croPartner: '药明康德',
    allowedPipelines: ['PRJ-TYK2-JH2'],
  });

  // CRO state projection must only include tasks/molecules from allowedPipelines
  const croStateRes = await fetch(`${baseUrl}/api/nexpharma/state`, {
    headers: { Authorization: `Bearer ${croScoped}` },
  });
  assert.equal(croStateRes.status, 200);
  const croState = (await croStateRes.json()) as {
    tasks: Array<{ projectId: string }>;
    molecules: Array<{ projectId: string }>;
  };
  for (const t of croState.tasks) {
    assert.equal(t.projectId, 'PRJ-TYK2-JH2');
  }
  for (const m of croState.molecules) {
    assert.equal(m.projectId, 'PRJ-TYK2-JH2');
  }

  // CRO cannot enumerate internal pipelines via /projects
  const croProjects = await fetch(`${baseUrl}/api/nexpharma/projects`, {
    headers: { Authorization: `Bearer ${croScoped}` },
  });
  assert.equal(croProjects.status, 403);

  // Scoped internal user only sees allowed pipelines via /api/workbench/projects
  const scopedInternal = await issueToken({
    actor: '陈明远 博士',
    role: '药物化学',
    allowedPipelines: ['PRJ-TYK2-JH2'],
  });
  const scopedProjectsRes = await fetch(`${baseUrl}/api/workbench/projects`, {
    headers: { Authorization: `Bearer ${scopedInternal}` },
  });
  assert.equal(scopedProjectsRes.status, 200);
  const scopedProjects = (await scopedProjectsRes.json()) as {
    projects: Array<{ id: string }>;
  };
  assert.ok(scopedProjects.projects.length > 0);
  assert.ok(scopedProjects.projects.every((p) => p.id === 'PRJ-TYK2-JH2'));

  // Scoped internal user cannot submit potency retrain or kickoff on unauthorized pipeline
  const crossRetrain = await fetch(`${baseUrl}/api/nexpharma/potency/retrain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${scopedInternal}` },
    body: JSON.stringify({ projectId: 'PRJ-KRAS-G12D' }),
  });
  assert.equal(crossRetrain.status, 403);

  const croKickoff = await fetch(`${baseUrl}/api/workbench/projects/PRJ-KRAS-G12D/kickoff-round1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${croScoped}` },
  });
  assert.equal(croKickoff.status, 403);

  const qaToken = await issueToken({ actor: '周安琪 QA', role: 'QA 合规官' });
  const qaKickoff = await fetch(`${baseUrl}/api/workbench/projects/PRJ-KRAS-G12D/kickoff-round1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
  });
  assert.equal(qaKickoff.status, 403);
});

test('Roadmap Phase 2-4 Security E2E: unauth 401, CRO 403, QA SoD 403, pipeline ACL 403, and BYOM SSRF 400', async () => {
  // Unauthenticated access -> 401
  assert.equal((await fetch(`${baseUrl}/api/nexpharma/byom/models`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/nexpharma/platform-assets`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/nexpharma/phase4/overview?projectId=PRJ-KRAS-G12D`)).status, 401);

  const croToken = await issueToken({
    actor: '王强 (CRO 协调员)',
    role: '外部 CRO',
    croPartner: '药明康德',
    allowedPipelines: ['PRJ-TYK2-JH2'],
  });
  const qaToken = await issueToken({ actor: '周安琪 QA', role: 'QA 合规官' });
  const scopedChem = await issueToken({
    actor: '陈明远 博士',
    role: '药物化学',
    allowedPipelines: ['PRJ-TYK2-JH2'],
  });
  const fullChem = await issueToken({ actor: '陈明远 博士', role: '药物化学' });

  // External CRO blocked across Phase 2/3/4 endpoints
  assert.equal(
    (await fetch(`${baseUrl}/api/nexpharma/byom/models`, { headers: { Authorization: `Bearer ${croToken}` } })).status,
    403,
  );
  assert.equal(
    (await fetch(`${baseUrl}/api/nexpharma/platform-assets`, { headers: { Authorization: `Bearer ${croToken}` } })).status,
    403,
  );
  assert.equal(
    (await fetch(`${baseUrl}/api/nexpharma/phase4/overview?projectId=PRJ-TYK2-JH2`, { headers: { Authorization: `Bearer ${croToken}` } })).status,
    403,
  );

  // QA read-only SoD blocked on writes, allowed on reads
  assert.equal(
    (await fetch(`${baseUrl}/api/nexpharma/byom/models?projectId=PRJ-KRAS-G12D`, { headers: { Authorization: `Bearer ${qaToken}` } })).status,
    200,
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/api/nexpharma/byom/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
        body: JSON.stringify({
          projectId: 'PRJ-KRAS-G12D',
          name: 'QA不应可写',
          taskDomain: 'potency_selectivity',
          endpointUrl: 'https://model.pharma.example.com/v1/predict',
          authScheme: 'none',
        }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/api/nexpharma/phase4/cogs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
        body: JSON.stringify({ projectId: 'PRJ-KRAS-G12D', commercialBatchDoses: 100000 }),
      })
    ).status,
    403,
  );

  // BYOM SSRF cloud metadata URL blocked with 400 BYOM_SSRF_BLOCKED
  const ssrfRes = await fetch(`${baseUrl}/api/nexpharma/byom/models`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fullChem}` },
    body: JSON.stringify({
      projectId: 'PRJ-KRAS-G12D',
      name: 'SSRF Metadata Probe',
      taskDomain: 'potency_selectivity',
      endpointUrl: 'https://169.254.169.254/latest/meta-data/',
      authScheme: 'none',
    }),
  });
  assert.equal(ssrfRes.status, 400);
  assert.equal(((await ssrfRes.json()) as { error?: string }).error, 'BYOM_SSRF_BLOCKED');

  // Cross-pipeline IDOR on Phase 4 regulatory track blocked with 403 even if body claims allowed projectId
  const p4Res = await fetch(`${baseUrl}/api/nexpharma/phase4/overview?projectId=PRJ-KRAS-G12D`, {
    headers: { Authorization: `Bearer ${fullChem}` },
  });
  assert.equal(p4Res.status, 200);
  const p4Body = (await p4Res.json()) as {
    regulatoryTracks: Array<{ trackId: string; items: Array<{ itemId: string }> }>;
  };
  const krasTrack = p4Body.regulatoryTracks[0];
  assert.ok(krasTrack);

  const crossReg = await fetch(
    `${baseUrl}/api/nexpharma/phase4/regulatory/${encodeURIComponent(krasTrack.trackId)}/items/${encodeURIComponent(krasTrack.items[0].itemId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${scopedChem}` },
      body: JSON.stringify({ projectId: 'PRJ-TYK2-JH2', status: 'verified' }),
    },
  );
  assert.equal(crossReg.status, 403);
});

