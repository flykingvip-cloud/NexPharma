import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KnowledgeGateway } from './knowledgeGateway.ts';
import { INITIAL_MOLECULES } from '../data/seedData.ts';
import {
  buildMcpRpcGetDescriptor,
  handleMcpJsonRpcRequest,
  resolveMcpTargetSpaces,
} from './mcpRpcHandler.ts';

function createTestContext(overrides?: {
  role?: string;
  actor?: string;
  allowedPipelines?: string[] | null;
}) {
  const tmpFile = path.join(
    os.tmpdir(),
    `nexpharma-mcp-rpc-test-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );
  const gateway = new KnowledgeGateway(tmpFile);
  return {
    cleanup: () => {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore
      }
    },
    ctx: {
      actor: overrides?.actor ?? '陈明远 博士',
      role: overrides?.role ?? '研发评审负责人',
      croPartner: '药明康德',
      traceId: 'trc_mcp_rpc_test',
      allowedPipelines: overrides?.allowedPipelines ?? null,
      molecules: INITIAL_MOLECULES,
      knowledgeGateway: gateway,
    },
  };
}

test('MCP JSON-RPC lifecycle methods return 200 with non-empty JSON-RPC result (never 204 empty body)', (t) => {
  const { ctx, cleanup } = createTestContext();
  t.after(cleanup);

  const initRes = handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    ctx,
  );
  assert.equal(initRes.status, 200);
  assert.equal(initRes.body.jsonrpc, '2.0');
  assert.equal(initRes.body.id, 1);
  assert.ok(initRes.body.result && typeof initRes.body.result === 'object');

  // Critical regression test: notifications/initialized must return HTTP 200 with non-empty result
  const notifRes = handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 2, method: 'notifications/initialized', params: {} },
    ctx,
  );
  assert.equal(notifRes.status, 200);
  assert.equal(notifRes.body.jsonrpc, '2.0');
  assert.equal(notifRes.body.id, 2);
  assert.deepEqual(notifRes.body.result, {
    acknowledged: true,
    ok: true,
    method: 'notifications/initialized',
  });

  // Also works when id is omitted (pure JSON-RPC notification)
  const notifNoId = handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    ctx,
  );
  assert.equal(notifNoId.status, 200);
  assert.equal(notifNoId.body.id, null);
  assert.ok(notifNoId.body.result && typeof notifNoId.body.result === 'object');

  const pingRes = handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 3, method: 'ping' }, ctx);
  assert.equal(pingRes.status, 200);
  assert.deepEqual(pingRes.body.result, { ok: true, pong: true });

  const listRes = handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }, ctx);
  assert.equal(listRes.status, 200);
  const expectedToolCount = ctx.knowledgeGateway.getMcpJsonRpcToolDefinitions().length;
  const tools = (listRes.body.result as { tools: unknown[] }).tools;
  assert.ok(Array.isArray(tools) && tools.length === expectedToolCount && tools.length >= 11);

  const descriptor = buildMcpRpcGetDescriptor(ctx.knowledgeGateway);
  assert.equal(descriptor.jsonrpc, '2.0');
  assert.equal((descriptor.result as { toolCount: number }).toolCount, expectedToolCount);
});

test('MCP tools/call returns non-empty structuredContent and content across all 11 tools and parameter aliases', (t) => {
  const { ctx, cleanup } = createTestContext();
  t.after(cleanup);
  const handoffs = ctx.knowledgeGateway.listCroHandoffs();
  const firstHandoffId = handoffs[0]?.handoffId || 'OB-CRO-041';

  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [
    { name: 'get_molecule_evidence', arguments: { moleculeId: 'MF-108' } },
    { name: 'query_dmta_deviation', arguments: { moleculeId: 'MF-108' } },
    { name: 'compare_candidates', arguments: { moleculeIds: ['MF-108', 'MF-097'] } },
    { name: 'verify_fto_and_sop', arguments: { spaceId: 'SPC-KRAS-G12D', query: 'hERG', moleculeId: 'MF-108' } },
    { name: 'draft_cro_dispatch', arguments: { moleculeId: 'MF-108', spaceId: 'SPC-KRAS-G12D' } },
    { name: 'list_pending_cro_handoffs', arguments: { projectId: 'PRJ-KRAS-G12D' } },
    { name: 'report_cro_bot_followup', arguments: { handoffId: firstHandoffId, action: 'send_reminder', note: 'RPC test' } },
    { name: 'poll_domain_events', arguments: { projectId: 'PRJ-KRAS-G12D' } },
    {
      name: 'submit_agent_proposal',
      arguments: {
        projectId: 'PRJ-KRAS-G12D',
        proposalType: 'sar_modification',
        botId: 'bot-sar-architect',
        moleculeIds: ['MF-108'],
        title: 'RPC 提案测试',
        rationale: '验证 JSON-RPC tools/call 返回非空结果',
      },
    },
    {
      name: 'submit_ai4s_compute_job',
      arguments: { projectId: 'PRJ-KRAS-G12D', taskType: 'admet_herg_predict', moleculeIds: ['MF-108'] },
    },
    { name: 'get_ai4s_job_status', arguments: { projectId: 'PRJ-KRAS-G12D' } },
  ];

  for (const call of calls) {
    const res = handleMcpJsonRpcRequest(
      { jsonrpc: '2.0', id: call.name, method: 'tools/call', params: call },
      ctx,
    );
    assert.equal(res.status, 200, `Expected 200 for ${call.name}`);
    const result = res.body.result as {
      content: Array<{ type: string; text: string }>;
      structuredContent: Record<string, unknown>;
      isError: boolean;
    };
    assert.ok(result, `Expected non-empty result for ${call.name}`);
    assert.equal(result.isError, false);
    assert.ok(result.content?.[0]?.text && result.content[0].text.length > 2);
    assert.ok(result.structuredContent && typeof result.structuredContent === 'object');
    assert.equal(result.structuredContent.toolName, call.name);
  }

  // Compatibility with toolName + JSON-stringified arguments
  const aliasRes = handleMcpJsonRpcRequest(
    {
      jsonrpc: '2.0',
      id: 'alias-1',
      method: 'tools/call',
      params: { toolName: 'get_molecule_evidence', arguments: JSON.stringify({ moleculeId: 'MF-108' }) },
    },
    ctx,
  );
  assert.equal(aliasRes.status, 200);
  assert.equal(
    ((aliasRes.body.result as { structuredContent: { result: { id: string } } }).structuredContent.result).id,
    'MF-108',
  );

  // Invalid JSON string arguments returns JSON-RPC -32602
  const badArgsRes = handleMcpJsonRpcRequest(
    {
      jsonrpc: '2.0',
      id: 'bad-args',
      method: 'tools/call',
      params: { name: 'get_molecule_evidence', arguments: '{not-valid-json' },
    },
    ctx,
  );
  assert.equal(badArgsRes.status, 400);
  assert.equal((badArgsRes.body.error as { code: number }).code, -32602);
});

test('MCP JSON-RPC enforces CRO isolation, projectId pipeline ACL, QA SoD, and standard error codes', (t) => {
  // resolveMcpTargetSpaces includes projectId in addition to spaceId and moleculeId
  const targets = resolveMcpTargetSpaces({ projectId: 'PRJ-TYK2-AUTO' }, INITIAL_MOLECULES);
  assert.deepEqual(targets, ['PRJ-TYK2-AUTO']);

  // Pipeline ACL blocks cross-pipeline projectId access
  const aclHelper = createTestContext({ allowedPipelines: ['PRJ-KRAS-G12D'] });
  t.after(aclHelper.cleanup);
  const aclCtx = aclHelper.ctx;
  const aclDenied = handleMcpJsonRpcRequest(
    {
      jsonrpc: '2.0',
      id: 'acl-1',
      method: 'tools/call',
      params: { name: 'poll_domain_events', arguments: { projectId: 'PRJ-TYK2-AUTO' } },
    },
    aclCtx,
  );
  assert.equal(aclDenied.status, 403);
  assert.equal((aclDenied.body.error as { code: number }).code, -32003);

  // External CRO denied
  const croHelper = createTestContext({ role: '外部 CRO' });
  t.after(croHelper.cleanup);
  const croCtx = croHelper.ctx;
  const croDenied = handleMcpJsonRpcRequest(
    {
      jsonrpc: '2.0',
      id: 'cro-1',
      method: 'tools/call',
      params: { name: 'get_molecule_evidence', arguments: { moleculeId: 'MF-108' } },
    },
    croCtx,
  );
  assert.equal(croDenied.status, 403);
  assert.equal((croDenied.body.error as { code: number }).code, -32003);

  // QA SoD denied on mutating tool
  const qaHelper = createTestContext({ role: 'QA 合规官' });
  t.after(qaHelper.cleanup);
  const qaCtx = qaHelper.ctx;
  const qaDenied = handleMcpJsonRpcRequest(
    {
      jsonrpc: '2.0',
      id: 'qa-1',
      method: 'tools/call',
      params: {
        name: 'submit_agent_proposal',
        arguments: { projectId: 'PRJ-KRAS-G12D', proposalType: 'sar_modification', botId: 'bot', title: 't', rationale: 'r' },
      },
    },
    qaCtx,
  );
  assert.equal(qaDenied.status, 403);
  assert.equal((qaDenied.body.error as { code: number }).code, -32003);

  // Invalid request & unknown method
  const invalidReq = handleMcpJsonRpcRequest({ method: 'tools/list' }, aclCtx);
  assert.equal(invalidReq.status, 400);
  assert.equal((invalidReq.body.error as { code: number }).code, -32600);

  const unknownMethod = handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 'u1', method: 'unknown/method' }, aclCtx);
  assert.equal(unknownMethod.status, 404);
  assert.equal((unknownMethod.body.error as { code: number }).code, -32601);
});
