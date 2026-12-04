import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  knowledgeGateway,
  type GatewayMode,
  type KnowledgeAssetRecord,
} from './src/server/knowledgeGateway.ts';
import { workbenchStore } from './src/server/workbenchStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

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

  // BioNexus Persistent Workbench State
  app.get('/api/bionexus/state', (_req, res) => {
    res.json(workbenchStore.getState());
  });

  app.put('/api/bionexus/state', (req, res) => {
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
  });

  // 21 CFR Part 11 Dual-Approval Co-Sign (allows QA & independent reviewers; enforces Four-Eyes 403 & Frozen 409)
  app.post('/api/bionexus/signatures/:sigId/cosign', (req, res) => {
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
  });

  app.post('/api/bionexus/state/reset', (_req, res) => {
    const state = workbenchStore.reset();
    knowledgeGateway.resetToSeed();
    res.json({
      state,
      gateway: knowledgeGateway.getStatus(),
    });
  });

  // Health & Gateway status
  app.get('/api/knowledge/status', (_req, res) => {
    res.json(knowledgeGateway.getStatus());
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
        res.status(proxied.status || 200).json(proxied.data);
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
        res.status(proxied.status || 200).json(proxied.data);
        return;
      }
    } catch {
      // fall through to local error if live mode fails
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', message: '上游 knowledge-sdk 冻结请求失败' });
      return;
    }

    const result = knowledgeGateway.freezeSpace(spaceId, reason, actor, role);
    res.status(result.status).json(result.body);
  });

  // POST /api/knowledge/v2/spaces/:spaceId/unfreeze
  app.post('/api/knowledge/v2/spaces/:spaceId/unfreeze', (req, res) => {
    const spaceId = String(req.params.spaceId || '');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const result = knowledgeGateway.unfreezeSpace(spaceId, reason, getActor(req), getRole(req));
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
        { space_id: spaceId, query },
      );
      if (proxied.proxied) {
        res.status(proxied.status || 200).json(proxied.data);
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
        res.status(proxied.status || 200).json(proxied.data);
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
  app.get('/api/knowledge/v2/assets', (req, res) => {
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId : undefined;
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
        res.status(proxied.status || 201).json(proxied.data);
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
        res.status(proxied.status || 200).json(proxied.data);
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

  // OpenBot Dual-Brain MCP Tool Registry & Invocation
  app.get('/api/mcp/tools', (_req, res) => {
    res.json({ tools: knowledgeGateway.getMcpToolManifest() });
  });

  app.post('/api/mcp/invoke', (req, res) => {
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
