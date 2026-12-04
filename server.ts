import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  knowledgeGateway,
  type GatewayMode,
  type KnowledgeAssetRecord,
} from './src/server/knowledgeGateway.ts';
import {
  normalizeAssetIngestPayload,
  normalizeAssetsPayload,
  normalizeAuditEventsPayload,
  normalizeCitationVerifyPayload,
  normalizeSearchPayload,
  normalizeSpaceMutationPayload,
  normalizeSpacesPayload,
} from './src/server/liveAdapters.ts';
import { workbenchStore } from './src/server/workbenchStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(',')) {
    const trimmed = part.trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        set.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origins
    }
  }
  return set;
}

const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.OPENBOT_ALLOWED_ORIGINS);
const OPENBOT_MCP_TOKEN = (process.env.OPENBOT_MCP_TOKEN || '').trim();

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const digestA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function isSameOriginBrowserRequest(req: express.Request): boolean {
  const secFetchSite = (req.header('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite === 'same-origin') return true;
  const origin = req.header('Origin');
  const host = (req.header('X-Forwarded-Host') || req.header('Host') || '').split(',')[0]?.trim();
  if (origin && host && req.header('X-Requested-With') === 'NexPharma-UI') {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

function verifyMcpCallerAuth(
  req: express.Request,
  options: { allowSameOriginUi: boolean },
): { ok: boolean; error?: string; message?: string } {
  if (!OPENBOT_MCP_TOKEN) return { ok: true };
  if (options.allowSameOriginUi && isSameOriginBrowserRequest(req)) {
    return { ok: true };
  }
  const authHeader = req.header('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const tokenHeader = (req.header('X-OpenBot-Token') || '').trim();
  const provided = bearer || tokenHeader;
  if (!provided || !constantTimeTokenMatch(provided, OPENBOT_MCP_TOKEN)) {
    return {
      ok: false,
      error: 'MCP_UNAUTHORIZED',
      message: '缺少或无效的 OpenBot MCP 访问令牌（请提供 Authorization: Bearer 或 X-OpenBot-Token）。',
    };
  }
  return { ok: true };
}

function safeDecodeHeader(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function getActor(req: express.Request): string {
  const headerActor = safeDecodeHeader(req.header('X-KB-Actor'));
  if (headerActor && headerActor.length <= 120) return headerActor;
  return process.env.KNOWLEDGE_SDK_DEFAULT_ACTOR?.trim() || '陈明远 博士';
}

function getRole(req: express.Request): string {
  const headerRole = safeDecodeHeader(req.header('X-OpenBot-Role'));
  if (headerRole && headerRole.length <= 60) return headerRole;
  return '研发评审负责人';
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // Explicit allowlist CORS middleware for OpenBot cross-origin integration (never wildcard *)
  app.use('/api', (req, res, next) => {
    const origin = req.header('Origin');
    if (origin && ALLOWED_ORIGINS.has(origin.replace(/\/+$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-KB-Actor, X-OpenBot-Role, X-OpenBot-Token, X-Requested-With',
      );
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (req.method === 'OPTIONS') {
      res.status(403).json({ error: 'CORS_ORIGIN_FORBIDDEN', message: '来源域名未列入 OPENBOT_ALLOWED_ORIGINS 白名单' });
      return;
    }
    next();
  });

  // Service Health & Integration Readiness
  app.get('/api/health', (_req, res) => {
    const status = knowledgeGateway.getStatus();
    res.json({
      ok: true,
      service: '灵犀药枢-NexPharma',
      package: 'nexpharma-discovery-platform',
      version: '0.2.0',
      uptimeSec: Math.round(process.uptime()),
      gateway: {
        mode: status.mode,
        liveConfigured: status.liveConfigured,
        hmacConfigured: status.hmacConfigured,
        tenantId: status.tenantId,
        chainValid: status.chainValid,
        auditCount: status.auditCount,
      },
      openBot: {
        industryModule: 'pharma_rd',
        mcpRestEndpoints: ['/api/mcp/tools', '/api/mcp/invoke'],
        mcpJsonRpcEndpoint: '/api/mcp/rpc',
        mcpAuthConfigured: Boolean(OPENBOT_MCP_TOKEN),
        corsAllowedOriginsCount: ALLOWED_ORIGINS.size,
      },
      workbenchEndpoints: {
        primary: '/api/nexpharma/state',
        legacyAlias: '/api/bionexus/state',
      },
    });
  });

  // Live KnowledgeOS Connectivity & HMAC Handshake Probe (server-configured URL only)
  app.post('/api/integration/probe', async (req, res) => {
    const probe = await knowledgeGateway.probeLiveUpstream(getActor(req));
    res.json({
      ...probe,
      mcpAuthConfigured: Boolean(OPENBOT_MCP_TOKEN),
      corsAllowedOriginsCount: ALLOWED_ORIGINS.size,
    });
  });

  // Persistent Workbench State (mounted on both /api/nexpharma/* and legacy /api/bionexus/*)
  const handleGetWorkbenchState: express.RequestHandler = (_req, res) => {
    res.json(workbenchStore.getState());
  };

  const handlePutWorkbenchState: express.RequestHandler = (req, res) => {
    if (getRole(req) === 'QA 合规官') {
      res.status(403).json({
        error: 'SOD_READ_ONLY_QA',
        message: 'QA 合规官为只读职责分离角色，禁止修改研发工作台业务数据。',
      });
      return;
    }
    const {
      molecules,
      tasks,
      annotations,
      verifiedRisks,
      tppProfiles,
      assayQcHistory,
      compoundBatches,
      electronicSignatures,
      dmtaRounds,
    } = req.body ?? {};
    if (
      (molecules !== undefined && !Array.isArray(molecules)) ||
      (tasks !== undefined && !Array.isArray(tasks)) ||
      (annotations !== undefined && !Array.isArray(annotations)) ||
      (verifiedRisks !== undefined &&
        (typeof verifiedRisks !== 'object' || verifiedRisks === null || Array.isArray(verifiedRisks))) ||
      (tppProfiles !== undefined &&
        (typeof tppProfiles !== 'object' || tppProfiles === null || Array.isArray(tppProfiles))) ||
      (assayQcHistory !== undefined && !Array.isArray(assayQcHistory)) ||
      (compoundBatches !== undefined && !Array.isArray(compoundBatches)) ||
      (electronicSignatures !== undefined && !Array.isArray(electronicSignatures)) ||
      (dmtaRounds !== undefined && !Array.isArray(dmtaRounds))
    ) {
      res.status(400).json({ error: 'INVALID_WORKBENCH_STATE', message: '工作台持久化数据格式无效' });
      return;
    }
    const saved = workbenchStore.saveState({
      molecules,
      tasks,
      annotations,
      verifiedRisks,
      tppProfiles,
      assayQcHistory,
      compoundBatches,
      electronicSignatures,
      dmtaRounds,
    });
    res.json(saved);
  };

  // 21 CFR Part 11 Dual-Approval Co-Sign (enforces Four-Eyes 403 & Frozen 409)
  const handleCoSignSignature: express.RequestHandler = (req, res) => {
    const sigId = String(req.params.sigId || '').trim();
    const coSignNote = typeof req.body?.coSignNote === 'string' ? req.body.coSignNote.trim() : '';
    const coSignerActor = getActor(req);
    const coSignerRole = getRole(req);

    if (!coSignNote) {
      res.status(400).json({ error: 'COSIGN_NOTE_REQUIRED', message: '执行二审电子复核签章必须填写核查意见' });
      return;
    }

    const currentSigs = workbenchStore.getState().electronicSignatures;
    const target = currentSigs.find((s) => s.id === sigId);
    if (!target) {
      res.status(404).json({ error: 'SIGNATURE_NOT_FOUND', message: '未找到对应的电子签核记录' });
      return;
    }
    if (target.status === 'dual_approved') {
      res.status(409).json({ error: 'ALREADY_DUAL_APPROVED', message: '该电子签核已完成双人复核批准，禁止重复签章' });
      return;
    }

    const gwRes = knowledgeGateway.recordComplianceCoSign({
      spaceIdOrProjectId: target.projectId,
      signatureId: target.id,
      moleculeId: target.moleculeId,
      signerActor: target.signerActor,
      coSignerActor,
      coSignerRole,
      coSignNote,
    });
    if (gwRes.status !== 200) {
      res.status(gwRes.status).json(gwRes.body);
      return;
    }

    const { coSignedAt, coSignHash, audit } = gwRes.body as {
      coSignedAt: string;
      coSignHash: string;
      audit: unknown;
    };
    const updatedSig = {
      ...target,
      status: 'dual_approved' as const,
      meaning: '质量复核批准' as const,
      coSignerActor,
      coSignerRole,
      coSignedAt,
      coSignNote,
      coSignHash,
    };
    const nextSigs = currentSigs.map((s) => (s.id === sigId ? updatedSig : s));
    workbenchStore.saveState({ electronicSignatures: nextSigs });
    res.json({ signature: updatedSig, audit });
  };

  const handleResetWorkbenchState: express.RequestHandler = (_req, res) => {
    const state = workbenchStore.reset();
    knowledgeGateway.resetToSeed();
    res.json({
      state,
      gateway: knowledgeGateway.getStatus(),
    });
  };

  for (const prefix of ['/api/nexpharma', '/api/bionexus']) {
    app.get(`${prefix}/state`, handleGetWorkbenchState);
    app.put(`${prefix}/state`, handlePutWorkbenchState);
    app.post(`${prefix}/signatures/:sigId/cosign`, handleCoSignSignature);
    app.post(`${prefix}/state/reset`, handleResetWorkbenchState);
  }

  // Health & Gateway status
  app.get('/api/knowledge/status', (_req, res) => {
    res.json({
      ...knowledgeGateway.getStatus(),
      mcpAuthConfigured: Boolean(OPENBOT_MCP_TOKEN),
      corsAllowedOriginsCount: ALLOWED_ORIGINS.size,
    });
  });

  // Toggle simulation vs live HTTP proxy mode
  app.post('/api/knowledge/mode', (req, res) => {
    const mode = req.body?.mode as GatewayMode;
    if (mode !== 'simulation' && mode !== 'live') {
      res.status(400).json({ error: 'INVALID_MODE', message: 'mode 必须为 simulation 或 live' });
      return;
    }
    const result = knowledgeGateway.setMode(mode);
    res.status(result.ok ? 200 : 400).json(result);
  });

  // GET /api/knowledge/v2/spaces
  app.get('/api/knowledge/v2/spaces', async (req, res) => {
    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled('GET', '/v2/spaces', getActor(req));
      if (proxied.proxied) {
        const status = proxied.status || 200;
        res.status(status).json(status >= 200 && status < 300 ? normalizeSpacesPayload(proxied.data) : proxied.data);
        return;
      }
      res.json({ spaces: knowledgeGateway.listSpaces() });
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '无法连接配置的 knowledge-sdk 服务，请检查网络或切换高仿真模式' });
    }
  });

  // POST /api/knowledge/v2/spaces/:spaceId/freeze
  app.post('/api/knowledge/v2/spaces/:spaceId/freeze', async (req, res) => {
    const spaceId = String(req.params.spaceId || '');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const actor = getActor(req);
    const role = getRole(req);

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        `/v2/spaces/${encodeURIComponent(spaceId)}:freeze`,
        actor,
        { reason },
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        res.status(status).json(normalizeSpaceMutationPayload(proxied.data));
        return;
      }
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游 knowledge-sdk 冻结请求失败' });
      return;
    }

    const result = knowledgeGateway.freezeSpace(spaceId, reason, actor, role);
    res.status(result.status).json(result.body);
  });

  // POST /api/knowledge/v2/spaces/:spaceId/unfreeze
  app.post('/api/knowledge/v2/spaces/:spaceId/unfreeze', async (req, res) => {
    const spaceId = String(req.params.spaceId || '');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const actor = getActor(req);
    const role = getRole(req);

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        `/v2/spaces/${encodeURIComponent(spaceId)}:unfreeze`,
        actor,
        { reason, role },
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        res.status(status).json(normalizeSpaceMutationPayload(proxied.data));
        return;
      }
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游 knowledge-sdk 解冻请求失败' });
      return;
    }

    const result = knowledgeGateway.unfreezeSpace(spaceId, reason, actor, role);
    res.status(result.status).json(result.body);
  });

  // POST /api/knowledge/v2/retrieval/search
  app.post('/api/knowledge/v2/retrieval/search', async (req, res) => {
    const spaceId = typeof req.body?.spaceId === 'string' ? req.body.spaceId : '';
    const query = typeof req.body?.query === 'string' ? req.body.query : '';
    const moleculeId = typeof req.body?.moleculeId === 'string' ? req.body.moleculeId : undefined;
    const actor = getActor(req);

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        '/v2/retrieval:search',
        actor,
        { space_id: spaceId, query, ...(moleculeId ? { molecule_id: moleculeId } : {}) },
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        res.status(status).json(
          status >= 200 && status < 300 ? normalizeSearchPayload(proxied.data, spaceId) : proxied.data,
        );
        return;
      }
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游 knowledge-sdk 检索失败' });
      return;
    }

    const result = knowledgeGateway.searchKnowledge({ spaceId, query, moleculeId, actor });
    res.status(result.status).json(result.body);
  });

  // POST /api/knowledge/v2/citations/verify
  app.post('/api/knowledge/v2/citations/verify', async (req, res) => {
    const docId = typeof req.body?.docId === 'string' ? req.body.docId : '';
    const version = typeof req.body?.version === 'string' ? req.body.version : 'v1.0';
    const chunkId = typeof req.body?.chunkId === 'string' ? req.body.chunkId : 'chunk-01';
    const sha256 = typeof req.body?.sha256 === 'string' ? req.body.sha256 : undefined;
    const actor = getActor(req);

    if (!docId) {
      res.status(400).json({ error: 'DOC_ID_REQUIRED', message: '缺少 docId 参数' });
      return;
    }

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        '/v2/citations:verify',
        actor,
        { doc_id: docId, version, chunk_id: chunkId, sha256 },
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        res.status(status).json(
          status >= 200 && status < 300 ? normalizeCitationVerifyPayload(proxied.data) : proxied.data,
        );
        return;
      }
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游引用核验失败' });
      return;
    }

    const result = knowledgeGateway.verifyCitation({ docId, version, chunkId, sha256, actor });
    res.status(result.status).json(result.body);
  });

  // GET /api/knowledge/v2/assets
  app.get('/api/knowledge/v2/assets', async (req, res) => {
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId : undefined;
    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'GET',
        spaceId ? `/v2/assets?space_id=${encodeURIComponent(spaceId)}` : '/v2/assets',
        getActor(req),
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        res.status(status).json(
          status >= 200 && status < 300 ? normalizeAssetsPayload(proxied.data, spaceId || '') : proxied.data,
        );
        return;
      }
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游受控资产查询失败' });
      return;
    }
    res.json({ assets: knowledgeGateway.listAssets(spaceId) });
  });

  // POST /api/knowledge/v2/assets (enforces 409 SPACE_COMPLIANCE_FROZEN)
  app.post('/api/knowledge/v2/assets', async (req, res) => {
    const spaceId = typeof req.body?.spaceId === 'string' ? req.body.spaceId : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    const category = (req.body?.category || 'DMTA 决策快照') as KnowledgeAssetRecord['category'];
    const moleculeIds = Array.isArray(req.body?.moleculeIds)
      ? req.body.moleculeIds.filter((x: unknown): x is string => typeof x === 'string')
      : [];
    const snapshotRef = typeof req.body?.snapshotRef === 'string' ? req.body.snapshotRef : 'SNAP-AUTO';
    const eventType = req.body?.eventType;
    const actor = getActor(req);
    const role = getRole(req);

    if (!spaceId || !title || !content) {
      res.status(400).json({ error: 'INVALID_ASSET_PAYLOAD', message: 'spaceId、title、content 均为必填项' });
      return;
    }

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        '/v2/assets',
        actor,
        { space_id: spaceId, title, content, metadata: { category, moleculeIds, snapshotRef } },
      );
      if (proxied.proxied) {
        const status = proxied.status || 201;
        res.status(status).json(normalizeAssetIngestPayload(proxied.data, spaceId));
        return;
      }
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游资产入库失败' });
      return;
    }

    const result = knowledgeGateway.ingestAsset({
      spaceId,
      category,
      title,
      content,
      moleculeIds,
      snapshotRef,
      actor,
      role,
      eventType,
    });
    res.status(result.status).json(result.body);
  });

  // GET /api/knowledge/v2/audit/events
  app.get('/api/knowledge/v2/audit/events', async (req, res) => {
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId : undefined;
    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'GET',
        spaceId ? `/v2/audit/events?space_id=${encodeURIComponent(spaceId)}` : '/v2/audit/events',
        getActor(req),
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        res.status(status).json(
          status >= 200 && status < 300 ? normalizeAuditEventsPayload(proxied.data) : proxied.data,
        );
        return;
      }
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游审计流查询失败' });
      return;
    }

    res.json(knowledgeGateway.listAuditEvents(spaceId));
  });

  // GET /api/knowledge/v2/audit/export (GxP SoD Compliance Audit Package)
  app.get('/api/knowledge/v2/audit/export', (req, res) => {
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId : undefined;
    const bundle = knowledgeGateway.exportComplianceBundle(spaceId);
    res.json(bundle);
  });

  // OpenBot Dual-Brain MCP Tool Registry & Invocation (REST)
  app.get('/api/mcp/tools', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    res.json({ tools: knowledgeGateway.getMcpToolManifest() });
  });

  app.post('/api/mcp/invoke', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const toolName = typeof req.body?.toolName === 'string' ? req.body.toolName : '';
    const args =
      req.body?.args && typeof req.body.args === 'object' && !Array.isArray(req.body.args)
        ? (req.body.args as Record<string, unknown>)
        : {};
    if (!toolName) {
      res.status(400).json({ error: 'TOOL_NAME_REQUIRED', message: '缺少 toolName 参数' });
      return;
    }
    const result = knowledgeGateway.invokeMcpTool({
      toolName,
      args,
      actor: getActor(req),
      role: getRole(req),
      molecules: workbenchStore.getState().molecules,
    });
    res.status(result.status).json(result.body);
  });

  // OpenBot Standard MCP JSON-RPC 2.0 Endpoint (initialize / tools/list / tools/call)
  app.post('/api/mcp/rpc', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: false });
    if (!auth.ok) {
      res.status(401).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32001, message: auth.message },
      });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      res.status(400).json({
        jsonrpc: '2.0',
        id: body?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' },
      });
      return;
    }

    const rpcId = body.id ?? null;
    const method = body.method;
    const params =
      body.params && typeof body.params === 'object' && !Array.isArray(body.params)
        ? (body.params as Record<string, unknown>)
        : {};

    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'nexpharma-mcp-server',
            version: '0.2.0',
          },
        },
      });
      return;
    }

    if (method === 'notifications/initialized') {
      res.status(204).end();
      return;
    }

    if (method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          tools: knowledgeGateway.getMcpJsonRpcToolDefinitions(),
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!toolName) {
        res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: 'Missing required params.name for tools/call' },
        });
        return;
      }
      const invokeRes = knowledgeGateway.invokeMcpTool({
        toolName,
        args: toolArgs,
        actor: getActor(req),
        role: getRole(req),
        molecules: workbenchStore.getState().molecules,
      });
      if (invokeRes.status !== 200) {
        res.status(invokeRes.status).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: {
            code: -32602,
            message: (invokeRes.body as { message?: string }).message || 'Tool execution failed',
          },
        });
        return;
      }
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          content: [{ type: 'text', text: JSON.stringify(invokeRes.body, null, 2) }],
          structuredContent: invokeRes.body,
          isError: false,
        },
      });
      return;
    }

    res.status(404).json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NexPharma server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NexPharma server:', err);
  process.exit(1);
});
