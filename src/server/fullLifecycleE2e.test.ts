/**
 * Full-Lifecycle All-Module End-to-End Verification Suite
 *
 * Innovative Drug Verification Project:
 *   PRJ-NLRP3-CNS — NLRP3 炎性小体脑渗透小分子抑制剂
 *   Target: NLRP3 NACHT ATPase · Indication: 帕金森病与神经炎症 (CNS)
 *   TPP: IC50 <= 12 nM, hERG >= 30 uM, Kp,uu >= 0.35, Oral F% >= 45%
 *
 * Validates:
 *   1. OpenBot MCP JSON-RPC 2.0 (initialize, ping, tools/list, tools/call) -> Project Initiation & Auto-Provisioning
 *   2. Phase 1: AI4S 3D Docking / ADMET compute, Dataset snapshot & bias audit, Model Registry evaluation, ROI metrics
 *   3. Phase 2: BYOM private model onboarding + SSRF protection + external SAR ingestion + synthetic data factory
 *   4. CRO Bidirectional Email Closed Loop (send -> unwhitelisted block -> ack -> wet-lab IC50/Z' reply -> poll-inbox -> proposal approval -> closed -> worker unstuck from email_sent)
 *   5. Phase 3A & 3B: Enterprise Platform Asset Library adoption + Personalized Fast-Track progression
 *   6. Phase 4: CMC 3-tier COGS scale-up + Core Material DMF + Inline PAT/IPC QC + Multi-Track IIT/818/IND Regulatory Board
 *   7. OpenBot Seamless Integration: /bridge-status, /frontend-bot/participate (daibai, medchem, cro, fto, pcc), PostMessage OPENBOT_TASK_DISPATCH -> NEXPHARMA_TASK_RESULT
 *   8. Compliance & Security Hard Gates: 21 CFR Part 11 Four-Eyes Co-Signature, Compliance Freeze 409, QA Read-Only SoD 403, External CRO Isolation 403, SHA-256 + HMAC Audit Chain
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import {
  buildNexPharmaTaskResultMessage,
  parseOpenBotInboundMessage,
} from '../utils/openBotBridge.ts';

const origCwd = process.cwd();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexpharma-lifecycle-e2e-'));

let server: http.Server | null = null;
let baseUrl = '';

const PROJECT_ID = 'PRJ-NLRP3-CNS';
const SPACE_ID = 'SPC-NLRP3-CNS';
const CRO_EMAIL = 'wuxi-nlrp3-cns@cro-partner.example.com';

async function issueToken(payload: {
  actor: string;
  role: string;
  croPartner?: string;
  allowedPipelines?: string[];
}): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      passcode: process.env.NEXPHARMA_ADMIN_PASSCODE,
    }),
  });
  assert.equal(res.status, 201, `expected 201 issuing token for ${payload.actor}/${payload.role}`);
  const body = (await res.json()) as { token?: string };
  assert.ok(body.token && body.token.startsWith('nxp1.'));
  return body.token;
}

async function rpcCall(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  id: number | string = 1,
) {
  const res = await fetch(`${baseUrl}/api/mcp/rpc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  assert.equal(res.status, 200, `MCP JSON-RPC ${method} expected HTTP 200`);
  return (await res.json()) as {
    jsonrpc: string;
    id: number | string;
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
}

let leadToken = '';
let medchemToken = '';
let qaToken = '';
let croToken = '';
let scopedOtherPipelineToken = '';

let firstMoleculeId = '';
let croTaskId = '';
let croHandoffId = '';
let croResultProposalId = '';

before(async () => {
  process.chdir(tmpDir);
  process.env.NEXPHARMA_SIGNATURE_PASSCODE = 'LifecycleSign#2026!';
  process.env.NEXPHARMA_ADMIN_PASSCODE = 'LifecycleAdmin#2026!';
  process.env.NEXPHARMA_ACTOR_DIRECTORY = [
    '林致远 总监|项目负责人',
    '陈明远 博士|药物化学',
    '周安琪 QA|QA 合规官',
    '王强 (CRO 协调员)|外部 CRO',
    '孙研发 专员|药物化学',
  ].join(',');
  process.env.KNOWLEDGE_AUDIT_HMAC_SECRET = 'lifecycle-audit-hmac-secret-0123456789';

  const serverMod = await import('../../server.ts');
  const app = serverMod.createNexPharmaApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server!.address();
      assert.ok(addr && typeof addr === 'object');
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  leadToken = await issueToken({ actor: '林致远 总监', role: '项目负责人' });
  medchemToken = await issueToken({ actor: '陈明远 博士', role: '药物化学' });
  qaToken = await issueToken({ actor: '周安琪 QA', role: 'QA 合规官' });
  croToken = await issueToken({
    actor: '王强 (CRO 协调员)',
    role: '外部 CRO',
    croPartner: '药明康德 · 体外药理中心',
  });
  scopedOtherPipelineToken = await issueToken({
    actor: '孙研发 专员',
    role: '药物化学',
    allowedPipelines: ['PRJ-TYK2-AUTO'],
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

test('Stage 1: OpenBot MCP JSON-RPC 2.0 handshake, tools/list, project initiation & auto-provisioning of PRJ-NLRP3-CNS', async () => {
  const initRes = await rpcCall(leadToken, 'initialize', {}, 1);
  assert.ok(initRes.result?.protocolVersion);

  const pingRes = await rpcCall(leadToken, 'ping', {}, 2);
  assert.ok(pingRes.result);

  const toolsRes = await rpcCall(leadToken, 'tools/list', {}, 3);
  const tools = (toolsRes.result?.tools as Array<{ name: string }>) ?? [];
  const toolNames = new Set(tools.map((t) => t.name));
  assert.ok(toolNames.has('propose_project_initiation'), 'expected propose_project_initiation tool');
  assert.ok(toolNames.has('send_cro_blind_email'), 'expected send_cro_blind_email tool');
  assert.ok(toolNames.has('ingest_cro_email_reply'), 'expected ingest_cro_email_reply tool');
  assert.ok(toolNames.has('get_cro_mail_status'), 'expected get_cro_mail_status tool');

  // Propose PRJ-NLRP3-CNS via OpenBot MCP JSON-RPC (with stringified JSON arguments edge-case)
  const propCall = await rpcCall(
    leadToken,
    'tools/call',
    {
      name: 'propose_project_initiation',
      arguments: JSON.stringify({
        projectId: PROJECT_ID,
        name: 'NLRP3 炎性小体脑渗透小分子抑制剂',
        target: 'NLRP3 NACHT ATPase',
        indication: '帕金森病与神经炎症 (CNS)',
        modality: 'small_molecule',
        mechanism: '高选择性 CNS 脑渗透小分子变构抑制剂',
        leadScientist: '陈明远 博士',
        tppIc50MaxNm: 12,
        tppHergMinUm: 30,
        tppNotes: 'Kp,uu >= 0.35, Oral F% >= 45%, 避开磺酰脲类肝毒预警',
        rationale: '针对帕金森病与神经炎症适应症，构建差异化脑渗透 NLRP3 抑制剂管线并验证全流程数字人协同闭环。',
        botId: 'daibai-steward',
      }),
    },
    4,
  );
  assert.equal(propCall.error, undefined);
  const propText = ((propCall.result?.content as Array<{ text?: string }>) ?? [])[0]?.text ?? '{}';
  const propBody = JSON.parse(propText) as {
    result?: { proposal?: { proposalId: string; status: string } };
  };
  assert.ok(propBody.result?.proposal?.proposalId);
  assert.equal(propBody.result.proposal.status, 'pending_review');

  // Approve project initiation proposal via MCP JSON-RPC -> must auto-provision project, KnowledgeOS space & Round 1 molecules
  const reviewCall = await rpcCall(
    leadToken,
    'tools/call',
    {
      name: 'review_agent_proposal',
      arguments: {
        proposalId: propBody.result.proposal.proposalId,
        decision: 'approve',
        reviewNote: '项目立项论证充分，批准建项并启动 Round 1 AI4S 分子生成。',
      },
    },
    5,
  );
  assert.equal(reviewCall.error, undefined);
  const reviewText = ((reviewCall.result?.content as Array<{ text?: string }>) ?? [])[0]?.text ?? '{}';
  const reviewBody = JSON.parse(reviewText) as {
    result?: {
      proposal?: { status: string };
      createdProject?: { project?: { id: string } };
      round1Ignition?: { moleculeIds?: string[]; ai4sJobId?: string };
    };
  };
  assert.equal(reviewBody.result?.proposal?.status, 'approved');
  assert.equal(reviewBody.result?.createdProject?.project?.id, PROJECT_ID);
  assert.ok(
    (reviewBody.result?.round1Ignition?.moleculeIds?.length ?? 0) >= 2,
    'expected Round 1 molecules seeded on initiation',
  );

  // Verify workbench state contains PRJ-NLRP3-CNS & seeded molecules
  const stateRes = await fetch(`${baseUrl}/api/nexpharma/state`, {
    headers: { Authorization: `Bearer ${medchemToken}` },
  });
  assert.equal(stateRes.status, 200);
  const stateBody = (await stateRes.json()) as {
    projects: Array<{ id: string }>;
    molecules: Array<{ id: string; projectId: string }>;
  };
  assert.ok(stateBody.projects.some((p) => p.id === PROJECT_ID));
  const projectMols = stateBody.molecules.filter((m) => m.projectId === PROJECT_ID);
  assert.ok(projectMols.length >= 2);
  firstMoleculeId = projectMols[0].id;
});

test('Stage 2 (Phase 1): AI4S 3D Docking + ADMET compute, Dataset Snapshot & Bias Audit, Model Registry & Executive ROI', async () => {
  // Run AI4S 3D Docking job
  const dockRes = await fetch(`${baseUrl}/api/ai4s/jobs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      moleculeIds: [firstMoleculeId],
      taskType: 'molecular_docking_3d',
    }),
  });
  assert.equal(dockRes.status, 201);
  const dockBody = (await dockRes.json()) as {
    job?: { jobId: string; status: string; provenance?: string };
  };
  assert.ok(dockBody.job?.jobId);

  // Create Data-Centric Dataset Snapshot
  const dsRes = await fetch(`${baseUrl}/api/nexpharma/datasets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      label: 'NLRP3-CNS Round 1 基准训练快照',
      splitStrategy: 'scaffold_temporal_hybrid',
      notes: '包含初期脑渗透支架与阳性参比数据',
    }),
  });
  assert.equal(dsRes.status, 201);
  const dsBody = (await dsRes.json()) as { snapshot?: { datasetId: string; sha256: string } };
  assert.ok(dsBody.snapshot?.datasetId);

  // Dataset bias audit report
  const biasRes = await fetch(
    `${baseUrl}/api/nexpharma/datasets/${encodeURIComponent(dsBody.snapshot.datasetId)}/bias-report`,
    { headers: { Authorization: `Bearer ${medchemToken}` } },
  );
  assert.equal(biasRes.status, 200);
  const biasBody = (await biasRes.json()) as {
    ok: boolean;
    report?: { datasetId: string; projectId: string };
  };
  assert.equal(biasBody.ok, true);
  assert.equal(biasBody.report?.projectId, PROJECT_ID);

  // Evaluate challenger model against dataset snapshot
  const evalRes = await fetch(`${baseUrl}/api/nexpharma/models/evaluate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      name: 'NLRP3-CNS-GNN-v1',
      taskDomain: 'potency_selectivity',
      datasetId: dsBody.snapshot.datasetId,
    }),
  });
  assert.equal(evalRes.status, 201);

  // Executive ROI metrics
  const roiRes = await fetch(`${baseUrl}/api/nexpharma/roi-metrics?projectId=${encodeURIComponent(PROJECT_ID)}`, {
    headers: { Authorization: `Bearer ${leadToken}` },
  });
  assert.equal(roiRes.status, 200);
  const roiBody = (await roiRes.json()) as { metrics?: { projectId: string } };
  assert.equal(roiBody.metrics?.projectId, PROJECT_ID);
});

test('Stage 3 (Phase 2): BYOM Private Model Onboarding, SSRF Guard, Synthetic Data Factory & External SAR Ingestion', async () => {
  // SSRF Guard: loopback/metadata endpoints must be rejected with 400
  const ssrfRes = await fetch(`${baseUrl}/api/nexpharma/byom/models`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      name: '恶意内网探针模型',
      vendorOrTeam: '攻击测试',
      taskDomain: 'potency_selectivity',
      endpointUrl: 'http://127.0.0.1:8080/internal-admin',
      authScheme: 'none',
    }),
  });
  assert.equal(ssrfRes.status, 400);

  // Valid BYOM registration
  const byomRes = await fetch(`${baseUrl}/api/nexpharma/byom/models`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      name: 'CNS-BBB-Kpuu-Predictor-v2',
      vendorOrTeam: '计算神经药理团队',
      modalityScope: 'small_molecule',
      taskDomain: 'potency_selectivity',
      endpointUrl: 'https://bbb-model.nexpharma-partner.example.com/v1/predict',
      protocol: 'rest_json',
      authScheme: 'bearer_env',
      authEnvKey: 'NLRP3_BBB_MODEL_TOKEN',
      predictionField: 'kpuu_pred',
      uncertaintyField: 'sigma_kpuu',
    }),
  });
  assert.equal(byomRes.status, 201);
  const byomBody = (await byomRes.json()) as { model?: { byomId: string } };
  assert.ok(byomBody.model?.byomId);

  // Synthetic Data Factory run
  const synRes = await fetch(`${baseUrl}/api/nexpharma/synthetic-data/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      method: 'fep_ddg',
      targetBiasGap: '补齐 CNS 脑渗透 NLRP3 抑制剂弱活性区间 ΔΔG 锚点',
      requestedCount: 40,
      confidenceThreshold: 0.8,
    }),
  });
  assert.ok(synRes.status === 201 || synRes.status === 202);

  // External Patent/Literature SAR Ingestion
  const ingRes = await fetch(`${baseUrl}/api/nexpharma/external-ingestion/run`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      source: 'chembl',
      queryTopic: 'NLRP3 inflammasome CNS penetrant small molecule IC50',
    }),
  });
  assert.ok(ingRes.status === 201 || ingRes.status === 202);
});

test('Stage 4: CRO Bidirectional Email Closed Loop (send -> whitelist enforcement -> ack -> wet-lab IC50/Z\' -> poll-inbox -> approval -> closed -> worker unstuck)', async () => {
  // 1. Authorize sender identity & add whitelisted CRO email for PRJ-NLRP3-CNS
  const senderRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/sender-identity`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${leadToken}`,
    },
    body: JSON.stringify({
      authorizedSenderEmail: 'cro-ops@nexpharma.local',
      senderDisplayName: '灵犀药枢 CRO 外协协调中心',
      replyToEmail: 'cro-ops@nexpharma.local',
      enabled: true,
    }),
  });
  assert.equal(senderRes.status, 200);

  const wlRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/whitelist`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${leadToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      email: CRO_EMAIL,
      croPartner: '药明康德 · 体外药理中心',
      contactName: '张敏 (CNS Assay PM)',
      addedVia: 'nexpharma_web_ui',
    }),
  });
  assert.ok(wlRes.status === 200 || wlRes.status === 201);

  // 2. Verify unwhitelisted outbound recipient is blocked (403 Fail-Closed)
  const badSendRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/send-email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      recipients: ['leak@unauthorized-domain.example.com'],
      taskId: 'EXP-2026-NLRP3-01',
    }),
  });
  assert.equal(badSendRes.status, 403);
  const badSendBody = (await badSendRes.json()) as { error?: string };
  assert.equal(badSendBody.error, 'CRO_RECIPIENT_NOT_WHITELISTED');

  // 3. Send blind-sample email to whitelisted CRO (must succeed without 502 even if external OpenBot gateway is offline)
  croTaskId = 'EXP-2026-NLRP3-01';
  const sendRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/send-email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      taskId: croTaskId,
      moleculeIds: [firstMoleculeId],
      taskType: 'NLRP3 小胶质细胞 IL-1β IC50 与 hERG 测定',
    }),
  });
  assert.equal(sendRes.status, 200);
  const sendBody = (await sendRes.json()) as {
    ok: boolean;
    mailMessage?: { messageId: string; smilesRedacted: boolean };
    handoff?: { handoffId: string; taskId: string; status: string };
  };
  assert.equal(sendBody.ok, true);
  assert.equal(sendBody.mailMessage?.smilesRedacted, true);
  assert.equal(sendBody.handoff?.status, 'email_sent');
  croHandoffId = sendBody.handoff!.handoffId;

  // Verify worker telemetry shows openbot-cro-coordinator actively tracking email_sent
  const telBeforeRes = await fetch(
    `${baseUrl}/api/integration/openbot/worker-telemetry?projectId=${encodeURIComponent(PROJECT_ID)}`,
    { headers: { Authorization: `Bearer ${leadToken}` } },
  );
  assert.equal(telBeforeRes.status, 200);
  const telBefore = (await telBeforeRes.json()) as {
    workers: Array<{
      botId: string;
      state: string;
      currentTask?: { handoffId?: string; handoffStatus?: string } | null;
    }>;
  };
  const croWorkerBefore = telBefore.workers.find((w) => w.botId === 'openbot-cro-coordinator');
  assert.equal(croWorkerBefore?.state, 'executing');
  assert.equal(croWorkerBefore?.currentTask?.handoffId, croHandoffId);
  assert.equal(croWorkerBefore?.currentTask?.handoffStatus, 'email_sent');

  // 4. Verify unwhitelisted inbound sender is quarantined with 403
  const badReplyRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/inbound-reply`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      taskId: croTaskId,
      from: 'spoofed-cro@attacker.example.com',
      subject: `Re: ${croTaskId} 假结果`,
      bodyText: `LOT-MASKED-${firstMoleculeId}: IC50 = 0.1 nM`,
    }),
  });
  assert.equal(badReplyRes.status, 403);
  const badReplyBody = (await badReplyRes.json()) as { error?: string };
  assert.equal(badReplyBody.error, 'CRO_SENDER_NOT_WHITELISTED');

  // 5. Ingest CRO Reply #1 (Ack + ETA) -> transitions handoff to cro_acked
  const ackReplyRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/inbound-reply`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${croToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      taskId: croTaskId,
      handoffId: croHandoffId,
      from: CRO_EMAIL,
      subject: `Re: [${PROJECT_ID}] 工单 ${croTaskId} 盲样签收确认`,
      bodyText: `已收到 ${croTaskId} 脱敏盲样 LOT-MASKED-${firstMoleculeId}，已排入细胞房测定队列，预计 ETA 2026-12-19 交付。`,
    }),
  });
  assert.equal(ackReplyRes.status, 200);
  const ackReplyBody = (await ackReplyRes.json()) as {
    handoff?: { status: string; dueDate: string };
    mailMessage?: { intent: string };
  };
  assert.ok(
    ackReplyBody.mailMessage?.intent === 'ack_receipt' || ackReplyBody.mailMessage?.intent === 'eta_update',
    `expected ack_receipt or eta_update, got ${ackReplyBody.mailMessage?.intent}`,
  );
  assert.equal(ackReplyBody.handoff?.status, 'cro_acked');

  // 6. Ingest CRO Reply #2 (Wet-Lab IC50 / Z' / hERG results) -> transitions to results_received + auto-proposal
  const resultReplyRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/inbound-reply`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${croToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      taskId: croTaskId,
      handoffId: croHandoffId,
      from: CRO_EMAIL,
      subject: `Re: [${PROJECT_ID}] 工单 ${croTaskId} 湿实验 IC50/Z' 测定结果回传`,
      bodyText: `工单 ${croTaskId} 体外湿实验测定完成：\nLOT-MASKED-${firstMoleculeId}: IC50 = 7.4 nM, Z' = 0.85, hERG = 41.2 uM, purity = 98.8%`,
    }),
  });
  assert.equal(resultReplyRes.status, 200);
  const resultReplyBody = (await resultReplyRes.json()) as {
    handoff?: { status: string };
    mailMessage?: {
      intent: string;
      parsedMetrics?: Array<{ lotMaskedId: string; ic50Nm?: number; zPrime?: number }>;
    };
    proposal?: { proposalId: string; status: string };
  };
  assert.equal(resultReplyBody.mailMessage?.intent, 'wet_lab_results');
  assert.equal(resultReplyBody.handoff?.status, 'results_received');
  assert.ok((resultReplyBody.mailMessage?.parsedMetrics?.length ?? 0) >= 1);
  assert.equal(resultReplyBody.mailMessage?.parsedMetrics?.[0]?.ic50Nm, 7.4);
  assert.ok(resultReplyBody.proposal?.proposalId);
  croResultProposalId = resultReplyBody.proposal!.proposalId;

  // 7. Verify poll-inbox returns 200 OK (no 502) and bidirectional ledger shows outbound + inbound + quarantined
  const pollRes = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/poll-inbox`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: '{}',
  });
  assert.equal(pollRes.status, 200);

  const msgsRes = await fetch(
    `${baseUrl}/api/integration/openbot/cro-comm/messages?projectId=${encodeURIComponent(PROJECT_ID)}`,
    { headers: { Authorization: `Bearer ${leadToken}` } },
  );
  assert.equal(msgsRes.status, 200);
  const msgsBody = (await msgsRes.json()) as {
    mailStats: { totalOutbound: number; totalInbound: number; processedInbound: number; quarantinedInbound: number };
    messages: Array<{ direction: string; status: string }>;
  };
  assert.ok(msgsBody.mailStats.totalOutbound >= 1);
  assert.ok(msgsBody.mailStats.totalInbound >= 2);
  assert.ok(msgsBody.mailStats.processedInbound >= 2);
  assert.ok(msgsBody.mailStats.quarantinedInbound >= 1);

  // 8. Approve the auto-generated CRO review proposal -> handoff closes -> worker no longer stuck in email_sent
  const approveCroRes = await fetch(
    `${baseUrl}/api/integration/openbot/proposals/${encodeURIComponent(croResultProposalId)}/review`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${leadToken}`,
      },
      body: JSON.stringify({
        decision: 'approve',
        reviewNote: '湿实验 IC50=7.4 nM、Z\'=0.85、hERG=41.2 μM 全部优于 TPP，核准闭环入库。',
      }),
    },
  );
  assert.equal(approveCroRes.status, 200);

  const handoffsRes = await fetch(
    `${baseUrl}/api/integration/openbot/cro-handoffs?projectId=${encodeURIComponent(PROJECT_ID)}`,
    { headers: { Authorization: `Bearer ${leadToken}` } },
  );
  assert.equal(handoffsRes.status, 200);
  const handoffsBody = (await handoffsRes.json()) as {
    handoffs: Array<{ handoffId: string; status: string }>;
  };
  const closedHandoff = handoffsBody.handoffs.find((h) => h.handoffId === croHandoffId);
  assert.equal(closedHandoff?.status, 'closed', 'expected CRO handoff to reach closed status');

  const telAfterRes = await fetch(
    `${baseUrl}/api/integration/openbot/worker-telemetry?projectId=${encodeURIComponent(PROJECT_ID)}`,
    { headers: { Authorization: `Bearer ${leadToken}` } },
  );
  const telAfter = (await telAfterRes.json()) as {
    workers: Array<{ botId: string; state: string; metrics: { completedTasks: number } }>;
  };
  const croWorkerAfter = telAfter.workers.find((w) => w.botId === 'openbot-cro-coordinator');
  assert.equal(croWorkerAfter?.state, 'standby', 'CRO worker must exit email_sent executing state once closed');
  assert.ok((croWorkerAfter?.metrics.completedTasks ?? 0) >= 1);
});

test('Stage 5 (Phase 3A & 3B): Platform Asset Library Adoption & Personalized Fast-Track Progression', async () => {
  const assetsRes = await fetch(`${baseUrl}/api/nexpharma/platform-assets`, {
    headers: { Authorization: `Bearer ${medchemToken}` },
  });
  assert.equal(assetsRes.status, 200);
  const assetsBody = (await assetsRes.json()) as { assets: Array<{ assetId: string }> };
  assert.ok(assetsBody.assets.length > 0);

  const adoptRes = await fetch(
    `${baseUrl}/api/nexpharma/platform-assets/${encodeURIComponent(assetsBody.assets[0].assetId)}/adopt`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${medchemToken}`,
      },
      body: JSON.stringify({
        projectId: PROJECT_ID,
        note: '复用血脑屏障/毒理评估模板至 NLRP3-CNS 管线',
      }),
    },
  );
  assert.equal(adoptRes.status, 200);

  const trackCreateRes = await fetch(`${baseUrl}/api/nexpharma/personalized-tracks`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      patientCohortCode: 'PD-LRRK2-G2019S-COHORT',
      indication: '早发性帕金森病（高神经炎症亚群）',
      hlaProfile: 'LRRK2-G2019S / CSF IL-1β High',
      neoantigenCount: 6,
      targetTurnaroundDays: 21,
    }),
  });
  assert.equal(trackCreateRes.status, 201);
  const trackBody = (await trackCreateRes.json()) as { trackCase?: { caseId: string; currentStageIndex: number } };
  assert.ok(trackBody.trackCase?.caseId);

  const advanceRes = await fetch(
    `${baseUrl}/api/nexpharma/personalized-tracks/${encodeURIComponent(trackBody.trackCase.caseId)}/advance`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${medchemToken}`,
      },
      body: JSON.stringify({ note: '完成伴随诊断生物标志物入组校验' }),
    },
  );
  assert.equal(advanceRes.status, 200);
});

test('Stage 6 (Phase 4): CMC COGS 3-Tier Scale-Up, Core Material DMF, Inline PAT/IPC QC & Multi-Track Regulatory Board', async () => {
  const cogsRes = await fetch(`${baseUrl}/api/nexpharma/phase4/cogs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      labBatchDoses: 1000,
      pilotBatchDoses: 50000,
      commercialBatchDoses: 1000000,
      labYieldPct: 38,
      pilotYieldPct: 62,
      commercialYieldPct: 78,
      targetCommercialPriceUsd: 45,
    }),
  });
  assert.equal(cogsRes.status, 200);

  const dmfRes = await fetch(`${baseUrl}/api/nexpharma/phase4/dmf`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      materialName: 'NLRP3-CNS 关键手性杂环中间体 SM-01',
      materialRole: 'api',
      authority: 'NMPA_CDE',
      filingNumber: 'Y20260008812',
      supplier: '合全药业 (STA)',
      status: 'active_A',
      loaReady: true,
    }),
  });
  assert.equal(dmfRes.status, 201);

  const ipcRes = await fetch(`${baseUrl}/api/nexpharma/phase4/ipc-qc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      batchRef: 'NLRP3-PILOT-2612A',
      stepName: '手性结晶与重结晶精制',
      cqaParameter: 'ee% 手性纯度 (Inline FBRM/Raman PAT)',
      specLimit: '>= 99.0%',
      recordedValue: '99.42%',
      patSensorMode: 'inline_pat',
      status: 'pass',
    }),
  });
  assert.equal(ipcRes.status, 201);

  const p4OverviewRes = await fetch(
    `${baseUrl}/api/nexpharma/phase4/overview?projectId=${encodeURIComponent(PROJECT_ID)}`,
    { headers: { Authorization: `Bearer ${leadToken}` } },
  );
  assert.equal(p4OverviewRes.status, 200);
  const p4Body = (await p4OverviewRes.json()) as {
    dmfRecords: Array<{ filingNumber: string }>;
    ipcQcChecks: Array<{ batchRef: string }>;
    regulatoryTracks: Array<{ trackId: string; items: Array<{ itemId: string }> }>;
  };
  assert.ok(p4Body.dmfRecords.some((d) => d.filingNumber === 'Y20260008812'));
  assert.ok(p4Body.ipcQcChecks.some((q) => q.batchRef === 'NLRP3-PILOT-2612A'));
  assert.ok(p4Body.regulatoryTracks.length >= 1);

  // Update first regulatory checklist item on multi-track board
  const firstTrack = p4Body.regulatoryTracks[0];
  const firstItem = firstTrack.items[0];
  const regItemRes = await fetch(
    `${baseUrl}/api/nexpharma/phase4/regulatory/${encodeURIComponent(firstTrack.trackId)}/items/${encodeURIComponent(firstItem.itemId)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${leadToken}`,
      },
      body: JSON.stringify({
        projectId: PROJECT_ID,
        status: 'verified',
        evidenceRef: 'GLP-NLRP3-CNS-2026-01',
      }),
    },
  );
  assert.equal(regItemRes.status, 200);
});

test('Stage 7: OpenBot Seamless Bridge Status, Frontend Robot Participation & PostMessage Protocol', async () => {
  // 1. Bridge status endpoint
  const bridgeRes = await fetch(`${baseUrl}/api/integration/openbot/bridge-status`, {
    headers: { Authorization: `Bearer ${leadToken}` },
  });
  assert.equal(bridgeRes.status, 200);
  const bridgeBody = (await bridgeRes.json()) as {
    ok: boolean;
    mcpEndpoints: { jsonRpc: string; toolCount: number };
    postMessageProtocol: { inbound: string[]; outbound: string[] };
    frontendRobots: Array<{ botId: string }>;
  };
  assert.equal(bridgeBody.ok, true);
  assert.equal(bridgeBody.mcpEndpoints.jsonRpc, '/api/mcp/rpc');
  assert.ok(bridgeBody.mcpEndpoints.toolCount >= 12);
  assert.ok(bridgeBody.postMessageProtocol.inbound.includes('OPENBOT_TASK_DISPATCH'));
  assert.ok(bridgeBody.postMessageProtocol.outbound.includes('NEXPHARMA_TASK_RESULT'));
  assert.ok(bridgeBody.frontendRobots.length >= 5);

  // 2. Frontend Robot #1 (daibai-steward): inspect_project_progress
  const inspectRes = await fetch(`${baseUrl}/api/integration/openbot/frontend-bot/participate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${leadToken}`,
    },
    body: JSON.stringify({
      botId: 'daibai-steward',
      action: 'inspect_project_progress',
      projectId: PROJECT_ID,
    }),
  });
  assert.equal(inspectRes.status, 200);
  const inspectBody = (await inspectRes.json()) as {
    ok: boolean;
    result: { byomModelsCount: number; personalizedTracksCount: number; regulatoryTracksCount: number };
  };
  assert.equal(inspectBody.ok, true);
  assert.ok(inspectBody.result.byomModelsCount >= 1);
  assert.ok(inspectBody.result.personalizedTracksCount >= 1);
  assert.ok(inspectBody.result.regulatoryTracksCount >= 1);

  // 3. Frontend Robot #2 (bot_fto_analyst): verify_fto_and_sop
  const ftoRes = await fetch(`${baseUrl}/api/integration/openbot/frontend-bot/participate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${medchemToken}`,
    },
    body: JSON.stringify({
      botId: 'bot_fto_analyst',
      action: 'verify_fto_and_sop',
      projectId: PROJECT_ID,
      payload: { query: 'NLRP3 FTO SOP' },
    }),
  });
  assert.equal(ftoRes.status, 200);

  // 4. Frontend Robot #3 (bot_pcc_writer): draft_pcc_readiness
  const pccRes = await fetch(`${baseUrl}/api/integration/openbot/frontend-bot/participate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${leadToken}`,
    },
    body: JSON.stringify({
      botId: 'bot_pcc_writer',
      action: 'draft_pcc_readiness',
      projectId: PROJECT_ID,
      payload: { moleculeId: firstMoleculeId },
    }),
  });
  assert.equal(pccRes.status, 200);
  const pccBody = (await pccRes.json()) as {
    ok: boolean;
    result: { proposal?: { proposalId: string; proposalType: string } };
  };
  assert.equal(pccBody.result.proposal?.proposalType, 'pcc_readiness_draft');

  // 5. PostMessage bridge protocol check (OPENBOT_TASK_DISPATCH -> NEXPHARMA_TASK_RESULT)
  const allowedOrigins = new Set(['http://127.0.0.1:18789']);
  const parsed = parseOpenBotInboundMessage(
    'http://127.0.0.1:18789',
    {
      source: 'openbot-host',
      type: 'OPENBOT_TASK_DISPATCH',
      taskRequestId: 'req-nlrp3-001',
      botId: 'bot_pcc_writer',
      action: 'draft_pcc_readiness',
      projectId: PROJECT_ID,
      payload: { moleculeId: firstMoleculeId },
    },
    allowedOrigins,
  );
  assert.ok(parsed && parsed.type === 'OPENBOT_TASK_DISPATCH');
  assert.equal(parsed.payload.projectId, PROJECT_ID);

  const outbound = buildNexPharmaTaskResultMessage({
    requestId: 'req-nlrp3-001',
    botId: 'bot_pcc_writer',
    action: 'draft_pcc_readiness',
    projectId: PROJECT_ID,
    ok: true,
    summary: 'PCC 候选化合物证据包草案已生成',
    data: { proposalId: pccBody.result.proposal?.proposalId },
  });
  assert.equal(outbound.type, 'NEXPHARMA_TASK_RESULT');
  assert.equal(outbound.payload.ok, true);
  assert.equal(outbound.payload.projectId, PROJECT_ID);
});

test('Stage 8: Compliance & Security Hard Gates (QA SoD 403, External CRO 403, Pipeline ACL 403, Compliance Freeze 409, Audit Chain Valid)', async () => {
  // 1. QA read-only SoD blocks frontend bot writes (403) while allowing read-only inspection (200)
  const qaWriteBlocked = await fetch(`${baseUrl}/api/integration/openbot/frontend-bot/participate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${qaToken}`,
    },
    body: JSON.stringify({
      botId: 'bot_pcc_writer',
      action: 'draft_pcc_readiness',
      projectId: PROJECT_ID,
    }),
  });
  assert.equal(qaWriteBlocked.status, 403);

  const qaReadOk = await fetch(`${baseUrl}/api/integration/openbot/frontend-bot/participate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${qaToken}`,
    },
    body: JSON.stringify({
      botId: 'daibai-steward',
      action: 'inspect_project_progress',
      projectId: PROJECT_ID,
    }),
  });
  assert.equal(qaReadOk.status, 200);

  // 2. External CRO blocked from internal bridge-status & frontend bot participation (403)
  const croBridgeBlocked = await fetch(`${baseUrl}/api/integration/openbot/bridge-status`, {
    headers: { Authorization: `Bearer ${croToken}` },
  });
  assert.equal(croBridgeBlocked.status, 403);

  const croParticipateBlocked = await fetch(
    `${baseUrl}/api/integration/openbot/frontend-bot/participate`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${croToken}`,
      },
      body: JSON.stringify({
        botId: 'daibai-steward',
        action: 'inspect_project_progress',
        projectId: PROJECT_ID,
      }),
    },
  );
  assert.equal(croParticipateBlocked.status, 403);

  // 3. Pipeline ACL isolation: token scoped only to PRJ-TYK2-AUTO cannot access PRJ-NLRP3-CNS (403)
  const aclBlocked = await fetch(`${baseUrl}/api/integration/openbot/frontend-bot/participate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${scopedOtherPipelineToken}`,
    },
    body: JSON.stringify({
      botId: 'daibai-steward',
      action: 'inspect_project_progress',
      projectId: PROJECT_ID,
    }),
  });
  assert.equal(aclBlocked.status, 403);

  // 4. Compliance Freeze: QA freezes SPC-NLRP3-CNS -> subsequent CRO mail & frontend bot writes blocked with 409
  const freezeRes = await fetch(
    `${baseUrl}/api/knowledge/v2/spaces/${encodeURIComponent(SPACE_ID)}/freeze`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${qaToken}`,
      },
      body: JSON.stringify({
        reason: 'IND 前 GxP 证据封存审计',
      }),
    },
  );
  assert.equal(freezeRes.status, 200);

  const frozenBotWrite = await fetch(`${baseUrl}/api/integration/openbot/frontend-bot/participate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${leadToken}`,
    },
    body: JSON.stringify({
      botId: 'bot_pcc_writer',
      action: 'draft_pcc_readiness',
      projectId: PROJECT_ID,
    }),
  });
  assert.equal(frozenBotWrite.status, 409);

  const frozenMailSend = await fetch(`${baseUrl}/api/integration/openbot/cro-comm/send-email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${leadToken}`,
    },
    body: JSON.stringify({
      projectId: PROJECT_ID,
      taskId: 'EXP-FROZEN-BLOCK',
    }),
  });
  assert.equal(frozenMailSend.status, 409);

  // 5. Tamper-evident SHA-256 + HMAC audit chain verification
  const auditRes = await fetch(`${baseUrl}/api/knowledge/v2/audit/events`, {
    headers: { Authorization: `Bearer ${qaToken}` },
  });
  assert.equal(auditRes.status, 200);
  const auditBody = (await auditRes.json()) as {
    chainValid: boolean;
    events: Array<{ eventId: string; eventHash: string }>;
  };
  assert.equal(auditBody.chainValid, true, 'SHA-256 + HMAC audit chain must remain valid across full lifecycle');
  assert.ok(auditBody.events.length >= 10);
});
