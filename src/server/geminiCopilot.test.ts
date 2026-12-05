import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { INITIAL_MOLECULES } from '../data/seedData';
import { KnowledgeGateway } from './knowledgeGateway';
import {
  buildGeminiGenerateConfig,
  redactSmilesForLlm,
  runCopilotChat,
  validateGroundedCitations,
} from './geminiCopilot';

test('redactSmilesForLlm scrubs raw SMILES and cyclic peptides while preserving IDs, IC50, ADMET, and SOPs', () => {
  const mf108 = INITIAL_MOLECULES.find((m) => m.id === 'MF-108')!;
  const peptide = INITIAL_MOLECULES.find((m) => m.smilesOrSeq.startsWith('cyclo['))!;

  const sampleText = [
    `请评估候选分子 MF-108（靶点 KRAS G12D，IC50 3.2 nM，hERG > 30 μM，CYP3A4 抑制 < 10%）。`,
    `母核 SMILES: ${mf108.smilesOrSeq}`,
    `对照多肽序列：${peptide.smilesOrSeq}`,
    `补充自由输入结构式 O=C(NC1=CC=NC2=C1C=CN2C)C3CC3，需参考 SOP-TOX-004 与 [DOC-SOP-HERG-004]。`,
  ].join('\n');

  const knownMols = INITIAL_MOLECULES.map((m) => ({ id: m.id, smilesOrSeq: m.smilesOrSeq }));
  const { redactedText, redactedCount, redacted } = redactSmilesForLlm(
    sampleText,
    knownMols,
    'MF-108',
  );

  assert.equal(redacted, true);
  assert.ok(redactedCount >= 3);
  assert.equal(redactedText.includes(mf108.smilesOrSeq), false);
  assert.equal(redactedText.includes(peptide.smilesOrSeq), false);
  assert.equal(redactedText.includes('O=C(NC1=CC=NC2=C1C=CN2C)C3CC3'), false);
  assert.ok(redactedText.includes('[REDACTED_SMILES:MF-108]'));
  assert.ok(redactedText.includes(`[REDACTED_SMILES:${peptide.id}]`));

  // Ensure scientific metadata and identifiers remain intact
  assert.ok(redactedText.includes('MF-108'));
  assert.ok(redactedText.includes('KRAS G12D'));
  assert.ok(redactedText.includes('IC50 3.2 nM'));
  assert.ok(redactedText.includes('hERG > 30 μM'));
  assert.ok(redactedText.includes('CYP3A4'));
  assert.ok(redactedText.includes('SOP-TOX-004'));
  assert.ok(redactedText.includes('[DOC-SOP-HERG-004]'));
});

test('POST /api/copilot/chat gracefully falls back with HTTP 200 and verifiable citations when GEMINI_API_KEY is unset', async () => {
  const gw = new KnowledgeGateway(null);
  const app = express();
  app.use(express.json());
  app.post('/api/copilot/chat', async (req, res) => {
    const result = await runCopilotChat({
      request: {
        projectId: req.body.projectId,
        moleculeId: req.body.moleculeId,
        peerMoleculeId: req.body.peerMoleculeId,
        prompt: req.body.prompt,
        role: req.body.role || '药物化学',
        actor: req.body.actor || '陈明远 博士',
        mode: req.body.mode || 'full_cro_plan',
      },
      knowledgeGateway: gw,
      molecules: INITIAL_MOLECULES,
      env: {
        GEMINI_API_KEY: '',
        COPILOT_ALLOW_GEMINI_DEMO: 'true',
      },
    });
    res.json(result);
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/api/copilot/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'PRJ-KRAS-G12D',
        moleculeId: 'MF-108',
        peerMoleculeId: 'MF-097',
        prompt: '对比 MF-108 与 MF-097 的 hERG 风险并起草 CRO 方案',
        role: '药物化学',
        actor: '陈明远 博士',
        mode: 'full_cro_plan',
      }),
    });

    assert.equal(response.status, 200);
    const body = (await response.json()) as Awaited<ReturnType<typeof runCopilotChat>>;
    assert.equal(body.ok, true);
    assert.equal(body.engine, 'deterministic-fallback');
    assert.equal(body.redacted, true);
    assert.ok(body.fallbackReason && body.fallbackReason.includes('GEMINI_API_KEY'));
    assert.ok(body.summaryLines.length >= 2);
    assert.ok(body.citations.length >= 1);
    assert.ok(body.toolTraces.length >= 3);
    assert.ok(body.dispatchDraft && body.dispatchDraft.taskType);

    const spaceAssets = gw.listAssets('SPC-KRAS-G12D');
    const knownDocIds = new Set(spaceAssets.map((a) => a.docId));
    for (const cit of body.citations) {
      assert.equal(cit.verified, true);
      assert.ok(knownDocIds.has(cit.docId), `Citation ${cit.docId} must exist in space assets`);
    }

    const audits = gw.listAuditEvents('SPC-KRAS-G12D');
    assert.equal(audits.chainValid, true);
    const copilotAudit = audits.events.find((e) => e.eventId === body.auditEventId);
    assert.ok(copilotAudit, 'COPILOT_GEMINI_INFERENCE audit entry must exist');
    assert.equal(copilotAudit.eventType, 'COPILOT_GEMINI_INFERENCE');
    assert.equal(copilotAudit.v21Trace.redacted, true);
    assert.equal(copilotAudit.v21Trace.copilot_engine, 'deterministic-fallback');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('PRIVATE_VPC_ONLY / CONFIDENTIAL_IP blocks outbound Gemini unless COPILOT_ALLOW_GEMINI_DEMO=true', async () => {
  const gw = new KnowledgeGateway(null);
  let geminiCalled = false;

  const res = await runCopilotChat({
    request: {
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      prompt: '评估 MF-108 的干湿实验偏差',
      role: '药物化学',
      actor: '陈明远 博士',
      mode: 'dmta_deviation',
    },
    knowledgeGateway: gw,
    molecules: INITIAL_MOLECULES,
    env: {
      GEMINI_API_KEY: 'test-live-key-placeholder',
      COPILOT_ALLOW_GEMINI_DEMO: 'false',
    },
    generateContentFn: async () => {
      geminiCalled = true;
      return '{}';
    },
  });

  assert.equal(geminiCalled, false);
  assert.equal(res.engine, 'deterministic-fallback');
  assert.equal(res.redacted, true);
  assert.ok(res.fallbackReason && res.fallbackReason.includes('PRIVATE_VPC_ONLY'));
  assert.equal(res.complianceStatus.llmChannelPolicy, 'PRIVATE_VPC_ONLY');
});

test('Direct Gemini mode sends strictly SMILES-redacted context, validates citations, enforces QA SoD, and logs audit', async () => {
  const gw = new KnowledgeGateway(null);
  const mf108 = INITIAL_MOLECULES.find((m) => m.id === 'MF-108')!;
  const mf097 = INITIAL_MOLECULES.find((m) => m.id === 'MF-097')!;
  const spaceAssets = gw.listAssets('SPC-KRAS-G12D');
  const realDocId = spaceAssets[0].docId;

  let capturedPrompt = '';
  let capturedModel = '';

  const res = await runCopilotChat({
    request: {
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      peerMoleculeId: 'MF-097',
      prompt: `请分析 MF-108（SMILES: ${mf108.smilesOrSeq}）与 MF-097 的安全性差异并给出 CRO 建议`,
      role: '药物化学',
      actor: '陈明远 博士',
      mode: 'full_cro_plan',
    },
    knowledgeGateway: gw,
    molecules: INITIAL_MOLECULES,
    env: {
      GEMINI_API_KEY: 'test-valid-gemini-key',
      GEMINI_COPILOT_MODEL: 'gemini-4-hydrogen',
      COPILOT_ALLOW_GEMINI_DEMO: 'true',
    },
    generateContentFn: async ({ model, prompt }) => {
      capturedModel = model;
      capturedPrompt = prompt;
      return JSON.stringify({
        summaryLines: [
          `MF-108 综合表现优于 MF-097，建议优先推进体内毒理确认 [${realDocId}]`,
          '已过滤未验证外部来源 [DOC-HALLUCINATED-999]',
        ],
        citedDocIds: [realDocId, 'DOC-HALLUCINATED-999'],
        dispatchDraft: {
          recommended: true,
          taskType: '体内 PK/PD 与安全性',
          croPartner: '药明康德 DMPK/毒理平台',
          sampleAmountMg: 30,
          concentrationGradient: '10 点 3 倍梯度 (0.1 nM – 10 μM, n=3)',
          controlGroup: 'MRTX1133 (阳性对照) + DMSO',
          priority: '高',
          rationale: `依据 ${realDocId} 建议补齐体内 PK 与 hERG 安全性验证`,
        },
      });
    },
  });

  assert.equal(capturedModel, 'gemini-4-hydrogen');
  assert.equal(capturedPrompt.includes(mf108.smilesOrSeq), false);
  assert.equal(capturedPrompt.includes(mf097.smilesOrSeq), false);
  assert.ok(capturedPrompt.includes('[REDACTED_SMILES:MF-108]'));

  assert.equal(res.ok, true);
  assert.equal(res.engine, 'gemini');
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.equal(res.redacted, true);
  assert.ok(res.summaryLines[0].includes(`[${realDocId}]`));
  assert.deepEqual(
    res.citations.map((c) => c.docId),
    [realDocId],
  );
  assert.ok(res.dispatchDraft && res.dispatchDraft.sampleAmountMg === 30);

  const audits = gw.listAuditEvents('SPC-KRAS-G12D');
  const copilotAudit = audits.events.find((e) => e.eventId === res.auditEventId)!;
  assert.equal(copilotAudit.eventType, 'COPILOT_GEMINI_INFERENCE');
  assert.equal(copilotAudit.v21Trace.model_version, 'gemini-4-hydrogen');
  assert.equal(copilotAudit.v21Trace.redacted, true);
  assert.deepEqual(copilotAudit.v21Trace.citation_ids, [realDocId]);

  // QA SoD: QA 合规官 must never receive an actionable dispatchDraft
  const qaRes = await runCopilotChat({
    request: {
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      prompt: '核查 MF-108 合规与 FTO',
      role: 'QA 合规官',
      actor: '赵谨言 (QA)',
      mode: 'full_cro_plan',
    },
    knowledgeGateway: gw,
    molecules: INITIAL_MOLECULES,
    env: {
      GEMINI_API_KEY: 'test-valid-gemini-key',
      COPILOT_ALLOW_GEMINI_DEMO: 'true',
    },
    generateContentFn: async () =>
      JSON.stringify({
        summaryLines: [`QA 核查完成 [${realDocId}]`],
        citedDocIds: [realDocId],
        dispatchDraft: { recommended: true, taskType: '化学合成', sampleAmountMg: 20 },
      }),
  });
  assert.equal(qaRes.engine, 'gemini');
  assert.equal(qaRes.dispatchDraft, undefined);

  // Also verify validateGroundedCitations discards unknown docIds cleanly
  const checked = validateGroundedCitations(['DOC-FAKE-000', realDocId], [], spaceAssets);
  assert.deepEqual(
    checked.map((c) => c.docId),
    [realDocId],
  );
});

test('Gemini upstream failure gracefully degrades to deterministic-fallback with HTTP 200', async () => {
  const gw = new KnowledgeGateway(null);
  const res = await runCopilotChat({
    request: {
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      prompt: '分析 MF-108 的 FTO 与 SOP',
      role: '药物化学',
      actor: '陈明远 博士',
      mode: 'fto_sop_verify',
    },
    knowledgeGateway: gw,
    molecules: INITIAL_MOLECULES,
    env: {
      GEMINI_API_KEY: 'test-valid-gemini-key',
      COPILOT_ALLOW_GEMINI_DEMO: 'true',
    },
    generateContentFn: async () => {
      throw new Error('upstream 503 service unavailable');
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.engine, 'deterministic-fallback');
  assert.equal(res.redacted, true);
  assert.ok(res.fallbackReason && res.fallbackReason.includes('503'));
  assert.ok(res.citations.length >= 1);
});

test('404 on primary Gemini model automatically retries fallback model (gemini-flash-latest)', async () => {
  const gw = new KnowledgeGateway(null);
  const spaceAssets = gw.listAssets('SPC-KRAS-G12D');
  const realDocId = spaceAssets[0].docId;
  const triedModels: string[] = [];

  const res = await runCopilotChat({
    request: {
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      prompt: '核查 MF-108 的 hERG 与 FTO',
      role: '药物化学',
      actor: '陈明远 博士',
      mode: 'fto_sop_verify',
    },
    knowledgeGateway: gw,
    molecules: INITIAL_MOLECULES,
    env: {
      GEMINI_API_KEY: 'test-standalone-key',
      GEMINI_COPILOT_MODEL: 'gemini-4-hydrogen',
      COPILOT_ALLOW_GEMINI_DEMO: 'true',
    },
    generateContentFn: async ({ model }) => {
      triedModels.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error('{"error":{"code":404,"status":"NOT_FOUND"}}');
      }
      return JSON.stringify({
        summaryLines: [`已完成 MF-108 核查 [${realDocId}]`],
        citedDocIds: [realDocId],
      });
    },
  });

  assert.deepEqual(triedModels, ['gemini-4-hydrogen', 'gemini-flash-latest']);
  assert.equal(res.engine, 'gemini');
  assert.equal(res.model, 'gemini-flash-latest');
  assert.equal(res.redacted, true);
});

test('buildGeminiGenerateConfig sets temperature=0.2, maxOutputTokens=2048, thinkingBudget=0 for Flash/2.5 and compact JSON instruction', async () => {
  const flashCfg = buildGeminiGenerateConfig('gemini-flash-latest', 'sys') as Record<string, unknown>;
  assert.equal(flashCfg.temperature, 0.2);
  assert.equal(flashCfg.maxOutputTokens, 2048);
  assert.deepEqual(flashCfg.thinkingConfig, { thinkingBudget: 0 });

  const v25Cfg = buildGeminiGenerateConfig('gemini-2.5-flash', 'sys') as Record<string, unknown>;
  assert.equal(v25Cfg.temperature, 0.2);
  assert.equal(v25Cfg.maxOutputTokens, 2048);
  assert.deepEqual(v25Cfg.thinkingConfig, { thinkingBudget: 0 });

  const v4Cfg = buildGeminiGenerateConfig('gemini-4-hydrogen', 'sys') as Record<string, unknown>;
  assert.equal(v4Cfg.maxOutputTokens, 2048);
  assert.equal('temperature' in v4Cfg, false);

  const gw = new KnowledgeGateway(null);
  const realDocId = gw.listAssets('SPC-KRAS-G12D')[0].docId;
  let capturedSystem = '';
  await runCopilotChat({
    request: {
      projectId: 'PRJ-KRAS-G12D',
      moleculeId: 'MF-108',
      prompt: '简要核查 MF-108',
      role: '药物化学',
      actor: '陈明远 博士',
      mode: 'fto_sop_verify',
    },
    knowledgeGateway: gw,
    molecules: INITIAL_MOLECULES,
    env: {
      GEMINI_API_KEY: 'test-standalone-key',
      GEMINI_COPILOT_MODEL: 'gemini-flash-latest',
      COPILOT_ALLOW_GEMINI_DEMO: 'true',
    },
    generateContentFn: async ({ systemInstruction }) => {
      capturedSystem = systemInstruction;
      return JSON.stringify({
        summaryLines: [`核查完成 [${realDocId}]`],
        citedDocIds: [realDocId],
      });
    },
  });
  assert.ok(
    capturedSystem.includes('严格输出紧凑 JSON，禁止多余空白或重复字符，单条 summaryLines 不超过 120 字。'),
  );
});


