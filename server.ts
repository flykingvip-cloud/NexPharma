import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  knowledgeGateway,
  type ActorType,
  type AgentProposalStatus,
  type AgentProposalType,
  type Ai4sModelTaskType,
  type DomainEventType,
  type GatewayMode,
  type IpClassification,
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
import {
  renderPipelineCompendiumHtml,
  renderSingleAssetPrintHtml,
  type PrintableKnowledgeAsset,
  type PrintableLearningStats,
  type PrintablePipelineSpace,
} from './src/server/knowledgePublicationRenderer.ts';
import { buildWetLabOrderFormDocument } from './src/server/knowledgeAssetTemplates.ts';
import { workbenchStore, type WorkbenchSnapshot } from './src/server/workbenchStore.ts';
import {
  workerTelemetryRegistry,
  type WorkerTelemetryReportInput,
} from './src/server/workerTelemetry.ts';
import { delegationPolicyStore } from './src/server/delegationPolicyStore.ts';
import { croCommGovernanceStore } from './src/server/croCommGovernanceStore.ts';
import {
  runCopilotChat,
  type CopilotWorkflowMode,
} from './src/server/geminiCopilot.ts';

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

function getAllowedPipelines(req: express.Request): string[] | null {
  const raw = safeDecodeHeader(req.header('X-OpenBot-Allowed-Pipelines'));
  if (!raw) return null;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : null;
}

function getCroPartner(req: express.Request): string {
  return safeDecodeHeader(req.header('X-OpenBot-Cro-Partner')) || '药明康德';
}

function getTraceId(req: express.Request): string | undefined {
  const raw = safeDecodeHeader(req.header('X-Trace-Id'));
  return raw && raw.length <= 80 ? raw : undefined;
}

function getActorType(req: express.Request): ActorType | undefined {
  const raw = safeDecodeHeader(req.header('X-Actor-Type'));
  if (raw === 'HUMAN' || raw === 'HUMAN_CONFIRMED_AGENT' || raw === 'SYSTEM') return raw;
  return undefined;
}

function getSignatureMeaning(req: express.Request): string | undefined {
  const raw = safeDecodeHeader(req.header('X-Signature-Meaning'));
  return raw && raw.length <= 160 ? raw : undefined;
}

function getIdempotencyKey(req: express.Request): string | undefined {
  const raw = safeDecodeHeader(req.header('Idempotency-Key'));
  return raw && raw.length <= 120 ? raw : undefined;
}

function detectMutatedProjects(
  current: WorkbenchSnapshot,
  patch: Partial<WorkbenchSnapshot>,
  explicitPipelineId?: string,
): string[] {
  const affected = new Set<string>();
  if (explicitPipelineId) affected.add(explicitPipelineId);

  const checkArrayByProject = <T extends { projectId?: string }>(
    prevArr: T[],
    nextArr?: T[],
  ) => {
    if (!Array.isArray(nextArr)) return;
    const prevByProject = new Map<string, T[]>();
    const nextByProject = new Map<string, T[]>();
    for (const item of prevArr) {
      if (!item.projectId) continue;
      const list = prevByProject.get(item.projectId) ?? [];
      list.push(item);
      prevByProject.set(item.projectId, list);
    }
    for (const item of nextArr) {
      if (!item.projectId) continue;
      const list = nextByProject.get(item.projectId) ?? [];
      list.push(item);
      nextByProject.set(item.projectId, list);
    }
    const allKeys = new Set([...prevByProject.keys(), ...nextByProject.keys()]);
    for (const key of allKeys) {
      if (JSON.stringify(prevByProject.get(key) ?? []) !== JSON.stringify(nextByProject.get(key) ?? [])) {
        affected.add(key);
      }
    }
  };

  checkArrayByProject(current.molecules, patch.molecules);
  checkArrayByProject(current.tasks, patch.tasks);
  checkArrayByProject(current.annotations, patch.annotations);
  checkArrayByProject(current.assayQcHistory, patch.assayQcHistory);
  checkArrayByProject(current.compoundBatches, patch.compoundBatches);
  checkArrayByProject(current.electronicSignatures, patch.electronicSignatures);
  checkArrayByProject(current.dmtaRounds, patch.dmtaRounds);

  if (patch.tppProfiles && typeof patch.tppProfiles === 'object') {
    const allKeys = new Set([
      ...Object.keys(current.tppProfiles || {}),
      ...Object.keys(patch.tppProfiles || {}),
    ]);
    for (const key of allKeys) {
      if (JSON.stringify(current.tppProfiles?.[key]) !== JSON.stringify(patch.tppProfiles?.[key])) {
        affected.add(key);
      }
    }
  }

  return Array.from(affected);
}

function projectStateForExternalCro(
  fullState: WorkbenchSnapshot,
  croPartner: string,
): WorkbenchSnapshot {
  const assignedTasks = fullState.tasks.filter((t) =>
    t.croPartner.includes(croPartner) || croPartner.includes(t.croPartner),
  );
  const assignedMolIds = new Set<string>();
  for (const t of assignedTasks) {
    for (const mId of t.moleculeIds) assignedMolIds.add(mId);
  }
  const maskedMolecules = fullState.molecules
    .filter((m) => assignedMolIds.has(m.id))
    .map((m) => ({
      ...m,
      name: `脱敏样品 ${m.id}`,
      smilesOrSeq: `REDACTED-IP-LOT::${m.id}`,
      scaffoldSummary: '[外部 CRO 权限隔离：结构骨架已屏蔽]',
      sarDeltaSummary: '[外部 CRO 权限隔离：SAR 构效已屏蔽]',
      decisionNote: '',
      admetTable: [],
      retrosynthesisRoutes: [],
      patentReferences: [],
      modificationSites: [],
      pocketInteractions: [],
    }));
  const assignedBatches = fullState.compoundBatches.filter((b) => assignedMolIds.has(b.moleculeId));

  return {
    projects: [],
    molecules: maskedMolecules,
    tasks: assignedTasks,
    annotations: [],
    verifiedRisks: {},
    tppProfiles: {},
    assayQcHistory: fullState.assayQcHistory.filter((b) =>
      b.croPartner.includes(croPartner) || croPartner.includes(b.croPartner),
    ),
    compoundBatches: assignedBatches,
    electronicSignatures: [],
    dmtaRounds: [],
    updatedAt: fullState.updatedAt,
  };
}

function filterStateByAllowedPipelines(
  fullState: WorkbenchSnapshot,
  allowedPipelines: string[],
): WorkbenchSnapshot {
  const allowedSet = new Set(allowedPipelines);
  const isAllowed = (projectId: string) => {
    const space = knowledgeGateway.getSpaceByProjectOrSpaceId(projectId);
    return (
      allowedSet.has(projectId) ||
      (space ? allowedSet.has(space.spaceId) || allowedSet.has(space.pipelineCode) : false)
    );
  };
  const filteredTpp: WorkbenchSnapshot['tppProfiles'] = {};
  for (const [k, v] of Object.entries(fullState.tppProfiles || {})) {
    if (isAllowed(k)) filteredTpp[k] = v;
  }
  return {
    projects: (fullState.projects || []).filter((p) => isAllowed(p.id)),
    molecules: fullState.molecules.filter((m) => isAllowed(m.projectId)),
    tasks: fullState.tasks.filter((t) => isAllowed(t.projectId)),
    annotations: fullState.annotations.filter((a) => isAllowed(a.projectId)),
    verifiedRisks: fullState.verifiedRisks,
    tppProfiles: filteredTpp,
    assayQcHistory: fullState.assayQcHistory.filter((b) => isAllowed(b.projectId)),
    compoundBatches: fullState.compoundBatches.filter((b) => isAllowed(b.projectId)),
    electronicSignatures: fullState.electronicSignatures.filter((s) => isAllowed(s.projectId)),
    dmtaRounds: fullState.dmtaRounds.filter((r) => isAllowed(r.projectId)),
    updatedAt: fullState.updatedAt,
  };
}

function resolveMcpTargetSpaces(
  args: Record<string, unknown>,
  molecules: WorkbenchSnapshot['molecules'],
): string[] {
  const targets = new Set<string>();
  if (typeof args.spaceId === 'string' && args.spaceId.trim()) {
    targets.add(args.spaceId.trim());
  }
  const molIds: string[] = [];
  if (typeof args.moleculeId === 'string' && args.moleculeId.trim()) {
    molIds.push(args.moleculeId.trim());
  }
  if (Array.isArray(args.moleculeIds)) {
    for (const id of args.moleculeIds) {
      if (typeof id === 'string' && id.trim()) molIds.push(id.trim());
    }
  }
  for (const molId of molIds) {
    const found = molecules.find((m) => m.id === molId);
    if (found) targets.add(found.projectId);
  }
  return Array.from(targets);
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
        'Content-Type, Authorization, X-KB-Actor, X-OpenBot-Role, X-OpenBot-Token, X-OpenBot-Allowed-Pipelines, X-OpenBot-Cro-Partner, X-Trace-Id, X-Actor-Type, X-Signature-Meaning, Idempotency-Key, X-Pipeline-Id, X-Requested-With',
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
    const outbox = knowledgeGateway.getOutboxStatus();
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
      outbox: {
        pendingCount: outbox.pendingCount,
        deliveredCount: outbox.deliveredCount,
      },
      openBot: {
        industryModule: 'pharma_rd',
        recommendedMountMode: 'same_origin_nav_and_deeplink_sso',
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
      outboxPendingCount: knowledgeGateway.getOutboxStatus().pendingCount,
    });
  });

  // Persistent Outbox Queue Status & Replay (Phase 2 Hard Acceptance #2)
  app.get('/api/integration/outbox', (_req, res) => {
    res.json(knowledgeGateway.getOutboxStatus());
  });

  app.post('/api/integration/outbox/replay', async (_req, res) => {
    const result = await knowledgeGateway.replayOutbox();
    res.json({
      ...result,
      outbox: knowledgeGateway.getOutboxStatus(),
    });
  });

  // OpenBot CRO Coordinator Bot Handoff & Follow-up Routes (openbot-cro-coordinator)
  app.get('/api/integration/openbot/cro-handoffs', (req, res) => {
    const role = getRole(req);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
    if (role === '外部 CRO') {
      const handoffs = knowledgeGateway.listCroHandoffs({
        croPartner: getCroPartner(req),
      });
      res.json({
        bot: knowledgeGateway.getCroBotConfigStatus(),
        handoffs,
      });
      return;
    }
    const allowedPipelines = getAllowedPipelines(req);
    const handoffs = knowledgeGateway.listCroHandoffs({
      projectId,
      allowedPipelines,
    });
    res.json({
      bot: knowledgeGateway.getCroBotConfigStatus(),
      handoffs,
    });
  });

  app.post('/api/integration/openbot/cro-handoffs', async (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/integration/openbot/cro-handoffs',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: 'POST /api/integration/openbot/cro-handoffs',
        message: 'QA 合规官处于只读职责分离模式，禁止触发 CRO 外协机器人派单。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId.trim() : '';
    const croPartner = typeof req.body?.croPartner === 'string' ? req.body.croPartner.trim() : '';
    const taskType = typeof req.body?.taskType === 'string' ? req.body.taskType.trim() : '';
    const moleculeIds = Array.isArray(req.body?.moleculeIds)
      ? req.body.moleculeIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

    if (!taskId || !projectId || !croPartner || !taskType || moleculeIds.length === 0) {
      res.status(400).json({
        error: 'INVALID_HANDOFF_PAYLOAD',
        message: 'taskId、projectId、croPartner、taskType 与 moleculeIds 均为必填项。',
      });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: taskId,
        traceId,
        channel: 'OpenBot-CRO-Handoff',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const sampleAmountMg = Number(req.body?.sampleAmountMg) || 25;
    const concentrationGradient =
      typeof req.body?.concentrationGradient === 'string' ? req.body.concentrationGradient : '';
    const controlGroup = typeof req.body?.controlGroup === 'string' ? req.body.controlGroup : '';
    const result = await knowledgeGateway.dispatchToOpenBotCroBot({
      taskId,
      projectId,
      croPartner,
      taskType,
      moleculeIds,
      lotId: typeof req.body?.lotId === 'string' ? req.body.lotId.trim() : undefined,
      sampleAmountMg,
      concentrationGradient,
      controlGroup,
      priority: typeof req.body?.priority === 'string' ? req.body.priority : '高',
      dueDate: typeof req.body?.dueDate === 'string' ? req.body.dueDate : '',
      notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
      actor,
      role,
      traceId,
    });
    // Also archive a standardized PH-EXP-* Wet-Lab Order Form into KnowledgeOS (non-blocking fail-safe)
    if (result.status === 201) {
      const spaceId = projectId.startsWith('PRJ-') ? projectId.replace(/^PRJ-/, 'SPC-') : projectId;
      const orderForm = buildWetLabOrderFormDocument({
        orderId: taskId,
        projectId,
        spaceId,
        vendorName: croPartner,
        assayType: taskType,
        sampleMg: `${sampleAmountMg} mg`,
        dilutionSpec: concentrationGradient || '按标准协议执行',
        controlSpec: controlGroup || 'DMSO 阴性对照 + 阳性参比物',
        actor,
        role,
        molecules: workbenchStore.getState().molecules,
        moleculeIds,
        traceId,
      });
      void knowledgeGateway
        .proxyLiveIfEnabled('POST', '/v2/assets', actor, {
          space_id: spaceId,
          title: orderForm.cleanTitle,
          content: orderForm.markdown,
          metadata: {
            category: 'CRO 实验报告',
            molecule_ids: moleculeIds,
            snapshot_ref: taskId,
            ip_classification: 'CONFIDENTIAL_IP',
            llm_channel_policy: 'PRIVATE_VPC_ONLY',
            trace_id: traceId,
            tags: orderForm.tags,
          },
        })
        .catch(() => undefined);
    }
    res.status(result.status).json(result.body);
  });

  app.post('/api/integration/openbot/cro-handoffs/:handoffId/followup', async (req, res) => {
    const handoffId = String(req.params.handoffId || '').trim();
    const actionRaw = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    const allowedActions = new Set(['send_email', 'send_reminder', 'cro_ack', 'retry_webhook']);
    if (!allowedActions.has(actionRaw)) {
      res.status(400).json({ error: 'INVALID_ACTION', message: 'action 必须为 send_email / send_reminder / cro_ack / retry_webhook' });
      return;
    }
    const action = actionRaw as 'send_email' | 'send_reminder' | 'cro_ack' | 'retry_webhook';
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/integration/openbot/cro-handoffs/${handoffId}/followup(${action})`,
        targetId: handoffId,
        message: 'QA 合规官为只读职责分离角色，不可修改外协跟进状态。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (role === '外部 CRO') {
      const croPartner = getCroPartner(req);
      const owned = knowledgeGateway
        .listCroHandoffs({ croPartner })
        .some((h) => h.handoffId === handoffId || h.taskId === handoffId);
      if (action !== 'cro_ack' || !owned) {
        const denied = knowledgeGateway.recordCroAccessDenied({
          spaceIdOrProjectId: 'PRJ-KRAS-G12D',
          actor,
          croPartner,
          action: `POST /cro-handoffs/${handoffId}/followup(${action})`,
          targetId: handoffId,
          traceId,
        });
        res.status(denied.status).json(denied.body);
        return;
      }
    }

    const result = await knowledgeGateway.triggerCroBotFollowUp({
      handoffId,
      action,
      actor,
      role,
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      traceId,
    });
    res.status(result.status).json(result.body);
  });

  // External OpenBot Bot Runner Webhook Callback (secured with OPENBOT_MCP_TOKEN when configured)
  app.post('/api/integration/openbot/cro-handoffs/:handoffId/callback', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: false });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error || 'MCP_UNAUTHORIZED', message: auth.message || '缺少或无效的 OpenBot 回调令牌' });
      return;
    }
    const handoffId = String(req.params.handoffId || '').trim();
    const actionRaw = typeof req.body?.action === 'string' ? req.body.action.trim() : 'send_email';
    const action: 'send_email' | 'send_reminder' | 'cro_ack' =
      actionRaw === 'cro_ack' || actionRaw === 'send_reminder' ? actionRaw : 'send_email';
    const result = await knowledgeGateway.triggerCroBotFollowUp({
      handoffId,
      action,
      actor: getActor(req) || 'OpenBot CRO 外协跟进机器人',
      role: 'OpenBot Bot',
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      traceId: getTraceId(req),
    });
    res.status(result.status).json(result.body);
  });

  // ==================== OpenBot Unified Event Bus ====================
  app.get('/api/integration/openbot/events', (req, res) => {
    const role = getRole(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor: getActor(req),
        croPartner: getCroPartner(req),
        action: 'GET /api/integration/openbot/events',
        traceId: getTraceId(req),
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    const events = knowledgeGateway.listDomainEvents({
      projectId: typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined,
      targetBotId: typeof req.query.targetBotId === 'string' ? req.query.targetBotId.trim() : undefined,
      unacknowledgedOnly: req.query.unacknowledgedOnly === 'true',
      allowedPipelines: getAllowedPipelines(req),
    });
    res.json({
      summary: knowledgeGateway.getAutomationSummary(),
      events,
    });
  });

  app.post('/api/integration/openbot/events/emit', async (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/integration/openbot/events/emit',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId:
          typeof req.body?.projectId === 'string' && req.body.projectId.trim()
            ? req.body.projectId.trim()
            : 'PRJ-KRAS-G12D',
        actor,
        role,
        action: 'POST /api/integration/openbot/events/emit',
        message: 'QA 合规官只读模式，不可手动派发研发领域事件。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const validEvents = new Set<DomainEventType>([
      'CRO_TASK_DISPATCHED',
      'WET_LAB_DEVIATION_HIGH',
      'CANDIDATE_FTO_SCAN_NEEDED',
      'CRO_ASSAY_RETURNED',
      'AI4S_JOB_COMPLETED',
      'COMPLIANCE_SECURITY_ALERT',
    ]);
    const eventType = String(req.body?.eventType || '') as DomainEventType;
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    if (!validEvents.has(eventType) || !projectId || !targetId || !summary) {
      res.status(400).json({ error: 'INVALID_EVENT_PAYLOAD', message: 'eventType、projectId、targetId、summary 为必填项。' });
      return;
    }
    const event = await knowledgeGateway.emitDomainEvent({
      eventType,
      projectId,
      targetId,
      summary,
      payload: req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {},
      actor,
      role,
      traceId,
    });
    res.status(201).json({ event });
  });

  app.post('/api/integration/openbot/events/ack', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const eventIds = Array.isArray(req.body?.eventIds)
      ? req.body.eventIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const acknowledgedCount = knowledgeGateway.ackDomainEvents(eventIds);
    res.json({ acknowledgedCount });
  });

  // ==================== OpenBot Agent Proposal Inbox ====================
  app.get('/api/integration/openbot/proposals', (req, res) => {
    const role = getRole(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor: getActor(req),
        croPartner: getCroPartner(req),
        action: 'GET /api/integration/openbot/proposals',
        traceId: getTraceId(req),
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    const statusRaw = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
    const validStatus = new Set(['pending_review', 'approved', 'rejected', 'auto_executed']);
    const proposals = knowledgeGateway.listAgentProposals({
      projectId: typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined,
      status: statusRaw && validStatus.has(statusRaw) ? (statusRaw as AgentProposalStatus) : undefined,
      allowedPipelines: getAllowedPipelines(req),
    });
    res.json({
      summary: knowledgeGateway.getAutomationSummary(),
      proposals,
    });
  });

  app.post('/api/integration/openbot/proposals', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor: getActor(req),
        croPartner: getCroPartner(req),
        action: 'POST /api/integration/openbot/proposals',
        traceId: getTraceId(req),
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId:
          typeof req.body?.projectId === 'string' && req.body.projectId.trim()
            ? req.body.projectId.trim()
            : 'PRJ-KRAS-G12D',
        actor: getActor(req),
        role,
        action: 'POST /api/integration/openbot/proposals',
        message: 'QA 合规官只读职责分离模式，禁止提交研发业务提案。',
        traceId: getTraceId(req),
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const rationale = typeof req.body?.rationale === 'string' ? req.body.rationale.trim() : '';
    const botId = typeof req.body?.botId === 'string' ? req.body.botId.trim() : 'openbot-agent';
    const proposalTypeRaw = typeof req.body?.proposalType === 'string' ? req.body.proposalType.trim() : '';
    const validTypes = new Set<AgentProposalType>([
      'project_initiation',
      'cro_dispatch_draft',
      'sar_modification',
      'fto_risk_review',
      'retrain_trigger',
      'pcc_readiness_draft',
    ]);
    if (!projectId || !title || !rationale || !validTypes.has(proposalTypeRaw as AgentProposalType)) {
      res.status(400).json({ error: 'INVALID_PROPOSAL_PAYLOAD', message: 'projectId、proposalType、title、rationale 均为必填项。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor: getActor(req),
        role,
        targetId: title,
        traceId: getTraceId(req),
        channel: 'OpenBot-Proposal-Inbox',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const result = knowledgeGateway.submitAgentProposal({
      projectId,
      proposalType: proposalTypeRaw as AgentProposalType,
      botId,
      botName: typeof req.body?.botName === 'string' ? req.body.botName.trim() : botId,
      moleculeIds: Array.isArray(req.body?.moleculeIds)
        ? req.body.moleculeIds.filter((x: unknown): x is string => typeof x === 'string')
        : [],
      title,
      rationale,
      confidenceScore: typeof req.body?.confidenceScore === 'number' ? req.body.confidenceScore : 0.9,
      citations: Array.isArray(req.body?.citations)
        ? req.body.citations.filter((x: unknown): x is string => typeof x === 'string')
        : [],
      actionPayload: req.body?.actionPayload && typeof req.body.actionPayload === 'object' ? req.body.actionPayload : {},
      riskTier: req.body?.riskTier === 'low_auto' ? 'low_auto' : 'gxp_human_gate',
      traceId: getTraceId(req),
    });
    if (result.status === 201 && result.body.proposal) {
      const proposal = result.body.proposal as import('./src/server/knowledgeGateway.ts').AgentProposalRecord;
      if (proposal.status === 'pending_review') {
        const emittedEvent = await knowledgeGateway.emitProposalSubmittedEvent(proposal);
        res.status(result.status).json({ ...result.body, emittedEvent });
        return;
      }
    }
    res.status(result.status).json(result.body);
  });

  // Re-push all (or a specific) pending_review proposals to OpenBot frontend digital workers
  // so no pending approval node is ever stuck without reaching the frontend PM bot.
  app.post('/api/integration/openbot/proposals/sync-pending', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const targetProposalId =
      typeof req.body?.proposalId === 'string' && req.body.proposalId.trim()
        ? req.body.proposalId.trim()
        : undefined;
    const delegatedOnly = req.body?.delegatedOnly === true;
    const pending = knowledgeGateway
      .listAgentProposals({ status: 'pending_review', allowedPipelines: getAllowedPipelines(req) })
      .filter((p) => !targetProposalId || p.proposalId === targetProposalId)
      .filter((p) =>
        !delegatedOnly
          ? true
          : Boolean(
              delegationPolicyStore.findMatchingPolicy({
                proposalType: p.proposalType,
                confidenceScore: p.confidenceScore,
                projectId: p.projectId,
              }),
            ),
      );
    const synced: Array<{ proposalId: string; eventId: string; deliveryStatus: string }> = [];
    for (const proposal of pending.slice(0, 15)) {
      const evt = await knowledgeGateway.emitProposalSubmittedEvent(proposal);
      synced.push({
        proposalId: proposal.proposalId,
        eventId: evt.eventId,
        deliveryStatus: evt.deliveryStatus,
      });
    }
    res.json({ ok: true, delegatedOnly, syncedCount: synced.length, synced });
  });

  app.post('/api/integration/openbot/proposals/:proposalId/review', async (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /proposals/${req.params.proposalId}/review`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/integration/openbot/proposals/${req.params.proposalId}/review`,
        targetId: String(req.params.proposalId || ''),
        message: 'QA 合规官处于只读核查模式，禁止审批执行研发数字人提案。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const decision = req.body?.decision;
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: 'INVALID_DECISION', message: 'decision 必须为 approve 或 reject。' });
      return;
    }
    const reviewNote = typeof req.body?.reviewNote === 'string' ? req.body.reviewNote : undefined;
    const delegatedBy = typeof req.body?.delegatedBy === 'string' ? req.body.delegatedBy.trim() : undefined;
    const delegatedPolicyId =
      typeof req.body?.delegatedPolicyId === 'string' ? req.body.delegatedPolicyId.trim() : undefined;
    const result = knowledgeGateway.reviewAgentProposal({
      proposalId: String(req.params.proposalId || '').trim(),
      decision,
      actor,
      role,
      reviewNote,
      traceId,
      delegatedBy,
      delegatedPolicyId,
    });
    if (result.status === 200 && decision === 'approve' && delegatedPolicyId) {
      delegationPolicyStore.recordAutoApproval(delegatedPolicyId);
    }
    if (result.status === 200 && result.body.proposal) {
      const proposal = result.body.proposal as import('./src/server/knowledgeGateway.ts').AgentProposalRecord;
      const audit = result.body.audit as { eventId?: string } | undefined;
      // Preserve the proposal's original traceId so the 6-stage Pipeline State Machine tracks
      // initiation -> approval -> AI4S Round 1 kickoff -> DMTA in one continuous lineage.
      const effectiveTraceId = proposal.traceId || traceId;

      // When a conversational project_initiation proposal is approved by the user,
      // automatically provision the project in WorkbenchStore + seed Round 1 AI4S candidates +
      // provision KnowledgeOS space + submit AI4S molecule_generation job + draft Round 1 proposal!
      let createdProject: Record<string, unknown> | undefined;
      let createdSpace: Record<string, unknown> | undefined;
      let round1Ignition: Record<string, unknown> | undefined;
      if (decision === 'approve' && proposal.proposalType === 'project_initiation') {
        const p = proposal.actionPayload ?? {};
        const modalityRaw = p.modality === 'peptide' ? 'peptide' : 'small_molecule';
        const projRes = workbenchStore.createProject(
          {
            id: typeof p.projectId === 'string' && p.projectId.trim() ? p.projectId : proposal.projectId,
            code: typeof p.code === 'string' ? p.code : undefined,
            name: typeof p.name === 'string' && p.name.trim() ? p.name : proposal.title,
            target: typeof p.target === 'string' && p.target.trim() ? p.target : 'TBD Target',
            indication: typeof p.indication === 'string' && p.indication.trim() ? p.indication : 'TBD Indication',
            mechanism: typeof p.mechanism === 'string' ? p.mechanism : undefined,
            leadScientist: typeof p.leadScientist === 'string' && p.leadScientist.trim() ? p.leadScientist : actor,
            modalities: [modalityRaw],
            pmOwnerBotId: proposal.botId,
            pmOwnerBotName: proposal.botName,
          },
          {
            maxIc50Nm: typeof p.tppIc50MaxNm === 'number' ? p.tppIc50MaxNm : undefined,
            updatedBy: actor,
          },
        );
        createdProject = projRes as unknown as Record<string, unknown>;
        const spaceRes = await knowledgeGateway.ensureSpaceForProject({
          project: projRes.project,
          actor,
          role,
          traceId: effectiveTraceId,
        });
        createdSpace = spaceRes as unknown as Record<string, unknown>;

        const seeded = workbenchStore.seedInitialRoundMoleculesForProject(
          projRes.project,
          projRes.tppProfile,
        );
        const seededIds = seeded.molecules.map((m) => m.id);
        if (proposal.moleculeIds.length === 0 && seededIds.length > 0) {
          proposal.moleculeIds = seededIds;
        }
        const ai4sRes = await knowledgeGateway.submitAi4sJob({
          projectId: projRes.project.id,
          taskType: 'molecule_generation',
          moleculeIds: seededIds,
          requestedBy: 'DMTA 与算力守护数字人',
          role: 'OpenBot 数字人',
          requestedByBotId: 'bot_medchem_designer',
          traceId: effectiveTraceId,
        });
        const topMol = seeded.molecules[0];
        const ai4sJob = (ai4sRes.body as { job?: { jobId?: string; engineName?: string; modelVersion?: string } }).job;
        let round1Proposal: Record<string, unknown> | undefined;
        if (topMol) {
          const r1PropRes = knowledgeGateway.submitAgentProposal({
            projectId: projRes.project.id,
            proposalType: 'cro_dispatch_draft',
            botId: 'bot_medchem_designer',
            botName: 'DMTA 与算力守护数字人',
            moleculeIds: seededIds,
            title: `Round 1 冷启动派单建议：${topMol.id} 等 ${seededIds.length} 个 AI4S 首轮分子进入体外生化/ADMET 验证`,
            rationale: `立项批准后已自动完成 AI4S 首轮定向生成作业 ${ai4sJob?.jobId ?? 'AI4S-R1'}（${ai4sJob?.engineName ?? 'MolGen-PocketDiff'}），筛选出 ${seededIds.join('、')} 共 ${seededIds.length} 个满足 TPP 初筛门槛（${topMol.sarDeltaSummary}）的候选分子。建议科学家复核后一键派发首轮体外活性与微粒体稳定性湿实验。`,
            confidenceScore: 0.92,
            citations: [ai4sJob?.jobId ?? 'AI4S-R1', spaceRes.space.spaceId],
            actionPayload: {
              moleculeIds: seededIds,
              taskType: '体外生化/细胞测定',
              croPartner: '内部肿瘤细胞学与生化平台',
              sampleAmountMg: 10,
              priority: '高',
            },
            riskTier: 'gxp_human_gate',
            traceId: effectiveTraceId,
          });
          if (r1PropRes.status === 201 && r1PropRes.body.proposal) {
            round1Proposal = r1PropRes.body.proposal as Record<string, unknown>;
            await knowledgeGateway.emitProposalSubmittedEvent(
              r1PropRes.body.proposal as import('./src/server/knowledgeGateway.ts').AgentProposalRecord,
            );
          }
        }
        round1Ignition = {
          moleculesCreated: seeded.created,
          moleculeIds: seededIds,
          ai4sJobId: ai4sJob?.jobId,
          round1ProposalId: round1Proposal?.proposalId,
        };
      }

      const projectRecord = workbenchStore
        .getState()
        .projects.find((pr) => pr.id === proposal.projectId);
      const [followUpEvent, learningSync] = await Promise.all([
        knowledgeGateway.emitProposalReviewedEvent({
          proposal,
          decision,
          actor,
          role,
          reviewNote,
          traceId: effectiveTraceId,
          reviewedVia: delegatedBy ? 'delegated_auto' : 'nexpharma_web_ui',
          pmOwnerBotId: projectRecord?.pmOwnerBotId || proposal.botId,
        }),
        knowledgeGateway.recordProposalLearningFeedback({
          proposal,
          decision,
          actor,
          role,
          reviewNote,
          auditEventId: audit?.eventId,
          traceId: effectiveTraceId,
          molecules: workbenchStore.getState().molecules,
        }),
      ]);
      res.status(result.status).json({
        ...result.body,
        ...(createdProject ? { createdProject } : {}),
        ...(createdSpace ? { createdSpace } : {}),
        ...(round1Ignition ? { round1Ignition } : {}),
        followUpEvent,
        learningSync,
      });
      return;
    }
    res.status(result.status).json(result.body);
  });

  // ==================== KnowledgeOS Self-Learning Telemetry ====================
  app.get('/api/integration/knowledge/learning-stats', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId.trim() : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const stats = await knowledgeGateway.getKnowledgeLearningStats({
      actor: getActor(req),
      spaceId,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    res.json(stats);
  });

  // ==================== Human-Authorized Delegated Auto-Review Policies ====================
  app.get('/api/integration/openbot/delegation-policies', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    res.json({ ok: true, policies: delegationPolicyStore.listPolicies() });
  });

  app.put('/api/integration/openbot/delegation-policies/:policyId', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const actor = getActor(req);
    const role = getRole(req);
    const result = delegationPolicyStore.updatePolicy({
      policyId: String(req.params.policyId || '').trim(),
      enabled: req.body?.enabled === true,
      minConfidenceScore:
        typeof req.body?.minConfidenceScore === 'number' ? req.body.minConfidenceScore : undefined,
      projectScope:
        typeof req.body?.projectScope === 'string' ? req.body.projectScope : undefined,
      delegatedBotId:
        typeof req.body?.delegatedBotId === 'string' ? req.body.delegatedBotId : undefined,
      delegatedBotName:
        typeof req.body?.delegatedBotName === 'string' ? req.body.delegatedBotName : undefined,
      actor,
      role,
    });
    // When a delegation policy is newly enabled, retroactively sweep matching pending_review
    // proposals so already-waiting items are immediately verified and released by the delegated
    // frontend bot instead of remaining stuck waiting for manual human click.
    let autoSyncedPendingCount = 0;
    if (result.status === 200 && req.body?.enabled === true) {
      const pending = knowledgeGateway
        .listAgentProposals({ status: 'pending_review', allowedPipelines: getAllowedPipelines(req) })
        .filter((p) =>
          Boolean(
            delegationPolicyStore.findMatchingPolicy({
              proposalType: p.proposalType,
              confidenceScore: p.confidenceScore,
              projectId: p.projectId,
            }),
          ),
        );
      for (const proposal of pending.slice(0, 15)) {
        await knowledgeGateway.emitProposalSubmittedEvent(proposal).catch(() => undefined);
        autoSyncedPendingCount += 1;
      }
    }
    res.status(result.status).json({
      ...result.body,
      ...(autoSyncedPendingCount > 0 ? { autoSyncedPendingCount } : {}),
    });
  });

  // ==================== CRO Operational Email Identity & Per-Project Whitelist ====================
  app.get('/api/integration/openbot/cro-comm/config', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    if (getRole(req) === '外部 CRO') {
      res.status(403).json({
        error: 'CRO_GOVERNANCE_FORBIDDEN',
        message: '外部 CRO 角色不可查看或修改企业 CRO 联络邮箱授权与白名单配置。',
      });
      return;
    }
    res.json({ ok: true, ...croCommGovernanceStore.getSnapshot() });
  });

  app.put('/api/integration/openbot/cro-comm/sender-identity', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO' || role === 'QA 合规官') {
      res.status(403).json({
        error: 'CRO_SENDER_AUTH_FORBIDDEN',
        message: `${role} 不可变更 CRO 外协协调数字人的对外发信运营身份授权。`,
      });
      return;
    }
    const result = croCommGovernanceStore.updateSenderIdentity({
      authorizedSenderEmail:
        typeof req.body?.authorizedSenderEmail === 'string'
          ? req.body.authorizedSenderEmail
          : undefined,
      senderDisplayName:
        typeof req.body?.senderDisplayName === 'string' ? req.body.senderDisplayName : undefined,
      replyToEmail:
        typeof req.body?.replyToEmail === 'string' ? req.body.replyToEmail : undefined,
      enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
      grantorActor: getActor(req),
      grantorRole: role,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.code, message: result.message });
      return;
    }
    res.json({ ok: true, senderIdentity: result.senderIdentity });
  });

  app.post('/api/integration/openbot/cro-comm/whitelist', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO' || role === 'QA 合规官') {
      res.status(403).json({
        error: 'CRO_WHITELIST_FORBIDDEN',
        message: `${role} 不可修改项目外部 CRO 邮箱白名单。`,
      });
      return;
    }
    const result = croCommGovernanceStore.addWhitelistEntry({
      projectId: String(req.body?.projectId || '').trim(),
      email: String(req.body?.email || '').trim(),
      croPartner: typeof req.body?.croPartner === 'string' ? req.body.croPartner : undefined,
      contactName: typeof req.body?.contactName === 'string' ? req.body.contactName : undefined,
      role: typeof req.body?.role === 'string' ? req.body.role : undefined,
      addedBy: getActor(req),
      addedVia:
        req.body?.addedVia === 'project_init' || req.body?.addedVia === 'openbot_cro_assistant'
          ? req.body.addedVia
          : 'nexpharma_web_ui',
    });
    if (!result.ok) {
      res.status(400).json({ error: result.code, message: result.message });
      return;
    }
    res.status(result.created ? 201 : 200).json({ ok: true, entry: result.entry });
  });

  app.delete('/api/integration/openbot/cro-comm/whitelist', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO' || role === 'QA 合规官') {
      res.status(403).json({
        error: 'CRO_WHITELIST_FORBIDDEN',
        message: `${role} 不可删除项目外部 CRO 邮箱白名单。`,
      });
      return;
    }
    const projectId = String(req.body?.projectId || req.query.projectId || '').trim();
    const email = String(req.body?.email || req.query.email || '').trim();
    const removed = croCommGovernanceStore.removeWhitelistEntry(projectId, email);
    res.json({ ok: true, removed, projectId, email });
  });

  const resolveOpenBotGatewayBaseUrl = () => {
    const raw =
      process.env.OPENBOT_GATEWAY_BASE_URL?.trim() ||
      process.env.OPENBOT_CRO_BOT_WEBHOOK_URL?.trim() ||
      process.env.OPENBOT_EVENTS_WEBHOOK_URL?.trim() ||
      'http://127.0.0.1:18789';
    try {
      const parsed = new URL(raw);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return 'http://127.0.0.1:18789';
    }
  };

  app.post('/api/integration/openbot/cro-comm/send-email', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO' || role === 'QA 合规官') {
      res.status(403).json({
        error: 'CRO_EMAIL_SEND_FORBIDDEN',
        message: `${role} 无权触发外部 CRO 邮件发送。`,
      });
      return;
    }
    const senderIdentity = croCommGovernanceStore.getSenderIdentity();
    if (!senderIdentity.enabled) {
      res.status(400).json({
        error: 'CRO_SENDER_NOT_AUTHORIZED',
        message: '请先授权并启用「CRO 外协协调数字人」的对外专用联络邮箱。',
      });
      return;
    }
    const projectId = String(req.body?.projectId || 'PRJ-MTRJ-01').trim();
    const requestedEmails = Array.isArray(req.body?.recipients)
      ? (req.body.recipients as unknown[]).filter((e): e is string => typeof e === 'string')
      : undefined;
    const validation = croCommGovernanceStore.validateRecipientsForProject(
      projectId,
      requestedEmails,
    );
    if (validation.blocked.length > 0) {
      res.status(403).json({
        error: 'CRO_RECIPIENT_NOT_WHITELISTED',
        message: `以下收件邮箱不在项目 ${projectId} 白名单内，已拦截外发：${validation.blocked.join(', ')}`,
      });
      return;
    }
    if (validation.allowed.length === 0) {
      res.status(400).json({
        error: 'CRO_WHITELIST_EMPTY',
        message: `项目 ${projectId} 尚未登记任何外部 CRO 白名单邮箱。`,
      });
      return;
    }

    const taskId = String(req.body?.taskId || 'EXP-2026-045').trim();
    const subject =
      typeof req.body?.subject === 'string' && req.body.subject.trim()
        ? req.body.subject.trim()
        : `[灵犀药枢-NexPharma 盲样派单] ${taskId} · ${projectId} 湿实验外协协同`;
    const bodyText =
      typeof req.body?.bodyText === 'string' && req.body.bodyText.trim()
        ? req.body.bodyText.trim()
        : [
            `您好（${validation.allowed.map((e) => `${e.contactName}/${e.croPartner}`).join('、')}）：`,
            ``,
            `灵犀药枢项目 ${projectId} 已通过内部审批并由 CRO 外协协调数字人（openbot-cro-coordinator）向您派发盲样实验工单 ${taskId}。`,
            `- 盲样编码：LOT-MASKED-${projectId.replace(/^PRJ-/, '')}-001（未公开 SMILES 已按 CONFIDENTIAL_IP 强制脱敏）`,
            `- 发件授权邮箱：${senderIdentity.authorizedSenderEmail}（授权人：${senderIdentity.grantorActor || '项目负责人'}）`,
            `- 请直接回复本邮件确认收样、告知预计交付日期，或在实验完成后直接回复测定结果（请保留主题中的工单号 ${taskId}），我们的数字人将自动收信审查并推送给项目负责人复核。`,
          ].join('\n');

    const payload = {
      senderIdentity,
      recipients: validation.allowed.map((e) => e.email),
      projectId,
      taskId,
      subject,
      bodyText,
      traceId: `trc_cromail_send_${Date.now().toString(36)}`,
    };
    const bodyStr = JSON.stringify(payload);
    const hmacSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET?.trim() || '';
    const fwdHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (hmacSecret) {
      fwdHeaders['X-NexPharma-Signature'] = crypto
        .createHmac('sha256', hmacSecret)
        .update(bodyStr)
        .digest('hex');
    }

    try {
      const gwBase = resolveOpenBotGatewayBaseUrl();
      const gwRes = await fetch(`${gwBase}/webhooks/cro-mail/send`, {
        method: 'POST',
        headers: fwdHeaders,
        body: bodyStr,
        signal: AbortSignal.timeout(25_000),
      });
      const gwBody = (await gwRes.json().catch(() => ({}))) as Record<string, unknown>;
      res.status(gwRes.ok ? 200 : gwRes.status).json(gwBody);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'OPENBOT_GATEWAY_UNREACHABLE',
        message: `调用 OpenBot 发信网关失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  app.post('/api/integration/openbot/cro-comm/poll-inbox', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const bodyStr = '{}';
    const hmacSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET?.trim() || '';
    const fwdHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (hmacSecret) {
      fwdHeaders['X-NexPharma-Signature'] = crypto
        .createHmac('sha256', hmacSecret)
        .update(bodyStr)
        .digest('hex');
    }
    try {
      const gwBase = resolveOpenBotGatewayBaseUrl();
      const gwRes = await fetch(`${gwBase}/webhooks/cro-mail/poll`, {
        method: 'POST',
        headers: fwdHeaders,
        body: bodyStr,
        signal: AbortSignal.timeout(25_000),
      });
      const gwBody = (await gwRes.json().catch(() => ({}))) as Record<string, unknown>;
      res.status(gwRes.ok ? 200 : gwRes.status).json(gwBody);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'OPENBOT_GATEWAY_UNREACHABLE',
        message: `调用 OpenBot 收信巡检失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  // ==================== Digital Worker Command Center Telemetry ====================
  app.get('/api/integration/openbot/worker-telemetry', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO') {
      res.status(403).json({
        error: 'CRO_TELEMETRY_FORBIDDEN',
        message: '外部 CRO 角色不可查看内部数字人指挥台遥测数据。',
      });
      return;
    }
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : 'ALL';
    const allowedPipelines = getAllowedPipelines(req);
    const snapshot = workerTelemetryRegistry.buildSnapshot({
      projectId,
      events: knowledgeGateway.listDomainEvents({ allowedPipelines }),
      proposals: knowledgeGateway.listAgentProposals({ allowedPipelines }),
      ai4sJobs: knowledgeGateway.listAi4sJobs({ allowedPipelines }),
      croHandoffs: knowledgeGateway.listCroHandoffs({ allowedPipelines }),
      auditChain: knowledgeGateway.listAuditEvents().events,
      assets: knowledgeGateway.listAssets(),
      chainValid: knowledgeGateway.verifyAuditChain().valid,
    });
    res.json(snapshot);
  });

  app.post('/api/integration/openbot/worker-telemetry', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Partial<WorkerTelemetryReportInput>) : {};
    const runId = typeof body.runId === 'string' ? body.runId.trim() : '';
    const botId = typeof body.botId === 'string' ? body.botId.trim() : '';
    const status = body.status;
    if (!runId || !botId || (status !== 'executing' && status !== 'completed' && status !== 'error')) {
      res.status(400).json({
        error: 'INVALID_TELEMETRY_REPORT',
        message: 'runId、botId 与有效 status (executing|completed|error) 为必填项。',
      });
      return;
    }
    const run = workerTelemetryRegistry.recordRuntimeReport({
      runId,
      botId,
      botName: typeof body.botName === 'string' ? body.botName : undefined,
      eventType: typeof body.eventType === 'string' ? body.eventType : undefined,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      moleculeId: typeof body.moleculeId === 'string' ? body.moleculeId : undefined,
      traceId: typeof body.traceId === 'string' ? body.traceId : undefined,
      status,
      taskTitle: typeof body.taskTitle === 'string' ? body.taskTitle : undefined,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      startedAtMs: typeof body.startedAtMs === 'number' ? body.startedAtMs : undefined,
      elapsedMs: typeof body.elapsedMs === 'number' ? body.elapsedMs : undefined,
      auditEventIds: Array.isArray(body.auditEventIds)
        ? body.auditEventIds.filter((x): x is string => typeof x === 'string')
        : undefined,
      intermediateNotes: Array.isArray(body.intermediateNotes)
        ? body.intermediateNotes.filter((x): x is string => typeof x === 'string')
        : undefined,
    });
    res.status(202).json({ ok: true, run });
  });

  // ==================== Pipeline Stage State Machine Runs ====================
  app.get('/api/integration/openbot/pipeline-runs', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
    const traceId = typeof req.query.traceId === 'string' ? req.query.traceId.trim() : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const runs = knowledgeGateway.listPipelineStageRuns({
      projectId,
      traceId,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    res.json({ ok: true, count: runs.length, runs });
  });

  // ==================== AI4S Scientific Model Compute Gateway ====================
  app.get('/api/ai4s/jobs', (req, res) => {
    const role = getRole(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor: getActor(req),
        croPartner: getCroPartner(req),
        action: 'GET /api/ai4s/jobs',
        traceId: getTraceId(req),
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    const jobs = knowledgeGateway.listAi4sJobs({
      projectId: typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined,
      allowedPipelines: getAllowedPipelines(req),
    });
    res.json({
      summary: knowledgeGateway.getAutomationSummary(),
      jobs,
    });
  });

  app.post('/api/ai4s/jobs', async (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/ai4s/jobs',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId:
          typeof req.body?.projectId === 'string' && req.body.projectId.trim()
            ? req.body.projectId.trim()
            : 'PRJ-KRAS-G12D',
        actor,
        role,
        action: 'POST /api/ai4s/jobs',
        message: 'QA 合规官只读模式，禁止发起 AI4S 计算作业。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const taskTypeRaw = typeof req.body?.taskType === 'string' ? req.body.taskType.trim() : '';
    const validTasks = new Set<Ai4sModelTaskType>([
      'molecular_docking_3d',
      'admet_herg_predict',
      'retrosynthesis_plan',
      'active_learning_retrain',
      'molecule_generation',
    ]);
    const moleculeIds = Array.isArray(req.body?.moleculeIds)
      ? req.body.moleculeIds.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
    if (!projectId || !validTasks.has(taskTypeRaw as Ai4sModelTaskType) || moleculeIds.length === 0) {
      res.status(400).json({ error: 'INVALID_AI4S_JOB', message: 'projectId、taskType 与 moleculeIds 为必填项。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: moleculeIds[0],
        traceId,
        channel: 'NexPharma-AI4S-Gateway',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const result = await knowledgeGateway.submitAi4sJob({
      projectId,
      taskType: taskTypeRaw as Ai4sModelTaskType,
      moleculeIds,
      requestedBy: actor,
      role,
      requestedByBotId: typeof req.body?.requestedByBotId === 'string' ? req.body.requestedByBotId : undefined,
      traceId,
    });
    res.status(result.status).json(result.body);
  });

  // One-Click Autonomous Digital Worker Cycle (AI4S Compute -> Event Bus -> OpenBot Proposal)
  app.post('/api/integration/openbot/autonomous-cycle', async (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : 'PRJ-KRAS-G12D';
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId,
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/integration/openbot/autonomous-cycle',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        action: 'POST /api/integration/openbot/autonomous-cycle',
        message: 'QA 合规官处于只读职责分离模式，禁止启动全自动数字人巡检与写入。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const result = await knowledgeGateway.runAutonomousBotCycle({
      projectId,
      molecules: workbenchStore.getState().molecules,
      actor,
      role,
    });
    res.status(result.status).json(result.body);
  });

  // Persistent Workbench State (mounted on both /api/nexpharma/* and legacy /api/bionexus/*)
  const handleGetWorkbenchState: express.RequestHandler = (req, res) => {
    const role = getRole(req);
    const fullState = workbenchStore.getState();

    // External CRO restricted & SMILES-redacted projection
    if (role === '外部 CRO') {
      res.json(projectStateForExternalCro(fullState, getCroPartner(req)));
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    const requestedProject =
      (typeof req.query.projectId === 'string' && req.query.projectId.trim()) ||
      safeDecodeHeader(req.header('X-Pipeline-Id'));

    if (requestedProject && allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: requestedProject,
        allowedPipelines,
        actor: getActor(req),
        role,
        targetId: requestedProject,
        traceId: getTraceId(req),
        channel: 'NexPharma-State-API',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    if (allowedPipelines) {
      res.json(filterStateByAllowedPipelines(fullState, allowedPipelines));
      return;
    }

    res.json(fullState);
  };

  const handlePutWorkbenchState: express.RequestHandler = (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: safeDecodeHeader(req.header('X-Pipeline-Id')) || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'PUT /api/nexpharma/state',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: safeDecodeHeader(req.header('X-Pipeline-Id')) || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: 'PUT /api/nexpharma/state',
        message: 'QA 合规官为只读职责分离角色，禁止修改研发工作台业务数据。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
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

    const current = workbenchStore.getState();
    const explicitPipeline = safeDecodeHeader(req.header('X-Pipeline-Id')) || undefined;
    const mutatedProjects = detectMutatedProjects(
      current,
      {
        molecules,
        tasks,
        annotations,
        tppProfiles,
        assayQcHistory,
        compoundBatches,
        electronicSignatures,
        dmtaRounds,
      },
      explicitPipeline,
    );

    // Phase 2 Hard Acceptance #3: Cross-pipeline ACL check on mutations
    const allowedPipelines = getAllowedPipelines(req);
    for (const prjId of mutatedProjects) {
      if (allowedPipelines) {
        const acl = knowledgeGateway.checkPipelineAccess({
          spaceIdOrProjectId: prjId,
          allowedPipelines,
          actor,
          role,
          targetId: prjId,
          traceId,
          channel: 'NexPharma-State-Write',
        });
        if (!acl.allowed) {
          res.status(acl.status).json(acl.body);
          return;
        }
      }

      // Phase 2 Hard Acceptance #1: Dual-409 enforcement on frozen spaces!
      const frozenCheck = knowledgeGateway.isSpaceFrozen(prjId);
      if (frozenCheck.frozen) {
        const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
          spaceIdOrProjectId: prjId,
          actor,
          role,
          targetId: prjId,
          traceId,
        });
        res.status(blocked.status).json(blocked.body);
        return;
      }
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

    if (coSignerRole === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor: coSignerActor,
        croPartner: getCroPartner(req),
        action: `POST /signatures/${sigId}/cosign`,
        targetId: sigId,
        traceId: getTraceId(req),
      });
      res.status(denied.status).json(denied.body);
      return;
    }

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

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: target.projectId,
        allowedPipelines,
        actor: coSignerActor,
        role: coSignerRole,
        targetId: target.id,
        traceId: getTraceId(req),
        channel: 'NexPharma-CoSign',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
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
    app.get(`${prefix}/projects`, (_req, res) => {
      res.json({ projects: workbenchStore.getState().projects });
    });
    app.put(`${prefix}/state`, handlePutWorkbenchState);
    app.post(`${prefix}/signatures/:sigId/cosign`, handleCoSignSignature);
    app.post(`${prefix}/state/reset`, handleResetWorkbenchState);
  }
  app.get('/api/workbench/projects', (_req, res) => {
    res.json({ projects: workbenchStore.getState().projects });
  });

  app.post('/api/workbench/projects/:projectId/kickoff-round1', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const projectId = String(req.params.projectId || '').trim();
    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) {
      res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: `未找到管线 ${projectId}` });
      return;
    }
    const actor = getActor(req);
    const role = getRole(req);
    const existingProp = knowledgeGateway
      .listAgentProposals({ projectId })
      .find((p) => p.proposalType === 'project_initiation');
    const traceId = getTraceId(req) || existingProp?.traceId;
    const spaceRes = await knowledgeGateway.ensureSpaceForProject({
      project,
      actor,
      role,
      traceId,
    });
    const seeded = workbenchStore.seedInitialRoundMoleculesForProject(
      project,
      state.tppProfiles[project.id],
    );
    const seededIds = seeded.molecules.map((m) => m.id);
    const ai4sRes = await knowledgeGateway.submitAi4sJob({
      projectId: project.id,
      taskType: 'molecule_generation',
      moleculeIds: seededIds,
      requestedBy: 'DMTA 与算力守护数字人',
      role: 'OpenBot 数字人',
      requestedByBotId: 'bot_medchem_designer',
      traceId,
    });
    const topMol = seeded.molecules[0];
    const ai4sJob = (ai4sRes.body as { job?: { jobId?: string; engineName?: string } }).job;
    let round1Proposal: Record<string, unknown> | undefined;
    if (topMol) {
      const r1PropRes = knowledgeGateway.submitAgentProposal({
        projectId: project.id,
        proposalType: 'cro_dispatch_draft',
        botId: 'bot_medchem_designer',
        botName: 'DMTA 与算力守护数字人',
        moleculeIds: seededIds,
        title: `Round 1 冷启动派单建议：${topMol.id} 等 ${seededIds.length} 个 AI4S 首轮分子进入体外生化/ADMET 验证`,
        rationale: `已自动完成 AI4S 首轮定向生成作业 ${ai4sJob?.jobId ?? 'AI4S-R1'}（${ai4sJob?.engineName ?? 'MolGen-PocketDiff'}），筛选出 ${seededIds.join('、')} 共 ${seededIds.length} 个候选分子（${topMol.sarDeltaSummary}）。建议科学家复核后一键派发首轮体外验证湿实验。`,
        confidenceScore: 0.92,
        citations: [ai4sJob?.jobId ?? 'AI4S-R1', spaceRes.space.spaceId],
        actionPayload: {
          moleculeIds: seededIds,
          taskType: '体外生化/细胞测定',
          croPartner: '内部肿瘤细胞学与生化平台',
          sampleAmountMg: 10,
          priority: '高',
        },
        riskTier: 'gxp_human_gate',
        traceId,
      });
      if (r1PropRes.status === 201 && r1PropRes.body.proposal) {
        round1Proposal = r1PropRes.body.proposal as Record<string, unknown>;
        await knowledgeGateway.emitProposalSubmittedEvent(
          r1PropRes.body.proposal as import('./src/server/knowledgeGateway.ts').AgentProposalRecord,
        );
      }
    }
    res.status(201).json({
      ok: true,
      projectId: project.id,
      spaceId: spaceRes.space.spaceId,
      traceId,
      moleculesCreated: seeded.created,
      moleculeIds: seededIds,
      ai4sJob,
      round1Proposal,
    });
  });

  // Health & Gateway status
  app.get('/api/knowledge/status', (_req, res) => {
    res.json({
      ...knowledgeGateway.getStatus(),
      mcpAuthConfigured: Boolean(OPENBOT_MCP_TOKEN),
      corsAllowedOriginsCount: ALLOWED_ORIGINS.size,
      outboxPendingCount: knowledgeGateway.getOutboxStatus().pendingCount,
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
        if (status >= 200 && status < 300) {
          const normalized = normalizeSpacesPayload(proxied.data);
          knowledgeGateway.syncSpacesFromUpstream(normalized.spaces);
          res.status(status).json(normalized);
          return;
        }
        res.status(status).json(proxied.data);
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
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: spaceId,
        actor,
        croPartner: getCroPartner(req),
        action: `POST /v2/spaces/${spaceId}:freeze`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: spaceId,
        allowedPipelines,
        actor,
        role,
        targetId: spaceId,
        traceId,
        channel: 'KnowledgeOS-Freeze',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        `/v2/spaces/${encodeURIComponent(spaceId)}:freeze`,
        actor,
        { reason },
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        if (status >= 200 && status < 300) {
          knowledgeGateway.freezeSpace(
            spaceId,
            reason || 'Live 申报期合规只读冻结',
            actor,
            role,
          );
        }
        res.status(status).json(normalizeSpaceMutationPayload(proxied.data));
        return;
      }
    } catch (err) {
      const queued = knowledgeGateway.enqueueOutbox({
        idempotencyKey: getIdempotencyKey(req),
        v2Path: `/v2/spaces/${encodeURIComponent(spaceId)}:freeze`,
        spaceId,
        actor,
        role,
        traceId,
        payload: { reason },
        lastError: err instanceof Error ? err.message : '上游冻结网络异常',
      });
      res.status(202).json({
        queuedInOutbox: true,
        deduplicated: queued.deduplicated,
        item: queued.item,
        message: '上游 KnowledgeOS 暂不可达，冻结指令已持久化至本地 Outbox 队列等待断网恢复重放。',
      });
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
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: spaceId,
        actor,
        croPartner: getCroPartner(req),
        action: `POST /v2/spaces/${spaceId}:unfreeze`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role !== 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: spaceId,
        actor,
        role,
        action: `POST /v2/spaces/${spaceId}:unfreeze`,
        targetId: spaceId,
        message: '解除申报期合规冻结必须由「QA 合规官」角色审批执行（SoD 职责分离约束）。',
        traceId,
      });
      res.status(403).json({
        ...blocked.body,
        error: 'QA_APPROVAL_REQUIRED',
      });
      return;
    }

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        `/v2/spaces/${encodeURIComponent(spaceId)}:unfreeze`,
        actor,
        { reason, role },
      );
      if (proxied.proxied) {
        const status = proxied.status || 200;
        if (status >= 200 && status < 300) {
          knowledgeGateway.unfreezeSpace(
            spaceId,
            reason || 'QA 合规审批解除冻结',
            actor,
            role,
          );
        }
        res.status(status).json(normalizeSpaceMutationPayload(proxied.data));
        return;
      }
    } catch (err) {
      const queued = knowledgeGateway.enqueueOutbox({
        idempotencyKey: getIdempotencyKey(req),
        v2Path: `/v2/spaces/${encodeURIComponent(spaceId)}:unfreeze`,
        spaceId,
        actor,
        role,
        traceId,
        payload: { reason, role },
        lastError: err instanceof Error ? err.message : '上游解冻网络异常',
      });
      res.status(202).json({
        queuedInOutbox: true,
        deduplicated: queued.deduplicated,
        item: queued.item,
        message: '上游 KnowledgeOS 暂不可达，解冻指令已持久化至本地 Outbox 队列等待重放。',
      });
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
    const role = getRole(req);
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: spaceId || 'SPC-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /v2/retrieval:search',
        targetId: moleculeId || query,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && spaceId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: spaceId,
        allowedPipelines,
        actor,
        role,
        targetId: moleculeId || spaceId,
        traceId,
        channel: 'KnowledgeOS-Retrieval',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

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
    const role = getRole(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'SPC-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /v2/citations:verify',
        targetId: docId,
        traceId: getTraceId(req),
      });
      res.status(denied.status).json(denied.body);
      return;
    }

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
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: spaceId || 'SPC-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /v2/assets',
        targetId: spaceId,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && spaceId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: spaceId,
        allowedPipelines,
        actor,
        role,
        targetId: spaceId,
        traceId,
        channel: 'KnowledgeOS-Assets',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'GET',
        spaceId ? `/v2/assets?space_id=${encodeURIComponent(spaceId)}` : '/v2/assets',
        actor,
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

  // GET /api/knowledge/v2/assets/:docId/print — Single-document A4 printable HTML report (with SVG chart & GxP stamp)
  app.get('/api/knowledge/v2/assets/:docId/print', async (req, res) => {
    const docId = String(req.params.docId || '').trim();
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId.trim() : '';
    const actor = getActor(req);
    let assets: PrintableKnowledgeAsset[] = [];
    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'GET',
        spaceId ? `/v2/assets?space_id=${encodeURIComponent(spaceId)}` : '/v2/assets',
        actor,
      );
      if (proxied.proxied && proxied.status && proxied.status >= 200 && proxied.status < 300) {
        const normalized = normalizeAssetsPayload(proxied.data, spaceId);
        assets = (normalized.assets ?? []) as PrintableKnowledgeAsset[];
      } else {
        assets = knowledgeGateway.listAssets(spaceId || undefined) as PrintableKnowledgeAsset[];
      }
    } catch {
      assets = knowledgeGateway.listAssets(spaceId || undefined) as PrintableKnowledgeAsset[];
    }
    const target = assets.find((a) => a.docId === docId);
    if (!target) {
      res.status(404).type('text/plain; charset=utf-8').send(`未找到文档 ${docId}`);
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderSingleAssetPrintHtml(target));
  });

  // GET /api/knowledge/v2/spaces/:spaceId/compendium — Full Pipeline Dossier Compendium (A4 printable HTML/PDF)
  app.get('/api/knowledge/v2/spaces/:spaceId/compendium', async (req, res) => {
    const spaceId = String(req.params.spaceId || '').trim();
    const actor = getActor(req);
    let space: PrintablePipelineSpace | undefined;
    let assets: PrintableKnowledgeAsset[] = [];
    try {
      const [spacesRes, assetsRes] = await Promise.all([
        knowledgeGateway.proxyLiveIfEnabled('GET', '/v2/spaces', actor),
        knowledgeGateway.proxyLiveIfEnabled('GET', `/v2/assets?space_id=${encodeURIComponent(spaceId)}`, actor),
      ]);
      if (spacesRes.proxied && spacesRes.status && spacesRes.status >= 200 && spacesRes.status < 300) {
        const normSpaces = normalizeSpacesPayload(spacesRes.data);
        space = (normSpaces.spaces ?? []).find((s) => s.spaceId === spaceId || s.projectId === spaceId);
      }
      if (assetsRes.proxied && assetsRes.status && assetsRes.status >= 200 && assetsRes.status < 300) {
        const normAssets = normalizeAssetsPayload(assetsRes.data, spaceId);
        assets = (normAssets.assets ?? []) as PrintableKnowledgeAsset[];
      }
    } catch {
      // Fall back to local gateway state
    }
    if (!space) {
      const localSpace = knowledgeGateway.listSpaces().find((s) => s.spaceId === spaceId || s.projectId === spaceId);
      if (localSpace) {
        space = localSpace;
      } else {
        space = { spaceId, name: spaceId };
      }
    }
    if (assets.length === 0) {
      assets = knowledgeGateway.listAssets(space.spaceId) as PrintableKnowledgeAsset[];
    }
    const learningStats = (await knowledgeGateway.getKnowledgeLearningStats({
      actor,
      spaceId: space.spaceId,
      limit: 20,
    })) as PrintableLearningStats;
    const status = knowledgeGateway.getStatus();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderPipelineCompendiumHtml({
        space,
        assets,
        learningStats,
        chainValid: status.chainValid,
        auditCount: status.auditCount,
      }),
    );
  });

  // POST /api/knowledge/v2/assets (enforces 409 SPACE_COMPLIANCE_FROZEN, CONFIDENTIAL_IP SMILES redaction & Outbox durability)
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
    const ipClassification = req.body?.ipClassification as IpClassification | undefined;
    const redactSmiles = req.body?.redactSmiles !== false;
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    const actorType = (req.body?.actorType as ActorType | undefined) ?? getActorType(req);
    const signatureMeaning =
      (typeof req.body?.signatureMeaning === 'string' ? req.body.signatureMeaning.trim() : undefined) ??
      getSignatureMeaning(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: spaceId || 'SPC-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /v2/assets',
        targetId: title,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: spaceId || 'SPC-KRAS-G12D',
        actor,
        role,
        action: 'POST /v2/assets',
        targetId: title || spaceId || 'assets',
        message: '职责分离 (SoD) 拦截：QA 合规官为只读核查与导证角色，禁止向 KnowledgeOS 写入研发业务资产。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!spaceId || !title || !content) {
      res.status(400).json({ error: 'INVALID_ASSET_PAYLOAD', message: 'spaceId、title、content 均为必填项' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: spaceId,
        allowedPipelines,
        actor,
        role,
        targetId: moleculeIds[0] || spaceId,
        traceId,
        channel: 'KnowledgeOS-Ingest',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const upstreamPayload = {
      space_id: spaceId,
      title,
      content,
      metadata: {
        category,
        moleculeIds,
        snapshotRef,
        ip_classification: ipClassification || 'CONFIDENTIAL_IP',
        llm_channel_policy: 'PRIVATE_VPC_ONLY',
        actor_type: actorType || 'HUMAN',
        signature_meaning: signatureMeaning,
        trace_id: traceId,
      },
    };

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'POST',
        '/v2/assets',
        actor,
        upstreamPayload,
      );
      if (proxied.proxied) {
        const status = proxied.status || 201;
        const normalized = normalizeAssetIngestPayload(proxied.data, spaceId);
        if (status === 409) {
          const recorded = knowledgeGateway.recordUpstreamFrozenWriteBlock({
            spaceIdOrProjectId: spaceId,
            actor,
            role,
            targetId: moleculeIds[0] || title || spaceId,
            action: 'POST /v2/assets',
            traceId,
          });
          res.status(409).json({
            ...normalized,
            error: 'SPACE_COMPLIANCE_FROZEN',
            audit: recorded.audit,
          });
          return;
        }
        res.status(status).json(normalized);
        return;
      }
    } catch (err) {
      const queued = knowledgeGateway.enqueueOutbox({
        idempotencyKey: getIdempotencyKey(req),
        v2Path: '/v2/assets',
        spaceId,
        actor,
        role,
        traceId,
        payload: upstreamPayload,
        lastError: err instanceof Error ? err.message : '上游资产入库网络异常',
      });
      res.status(202).json({
        queuedInOutbox: true,
        deduplicated: queued.deduplicated,
        item: queued.item,
        message: '上游 KnowledgeOS 暂不可达，资产已持久化至本地 Outbox 队列，网络恢复后将幂等重放（零丢单、零重复审计）。',
      });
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
      actorType,
      signatureMeaning,
      traceId,
      ipClassification,
      redactSmiles,
    });
    res.status(result.status).json(result.body);
  });

  // GET /api/knowledge/v2/audit/events
  app.get('/api/knowledge/v2/audit/events', async (req, res) => {
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId : undefined;
    const actor = getActor(req);
    const role = getRole(req);
    const allowedPipelines = getAllowedPipelines(req);

    if (allowedPipelines && spaceId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: spaceId,
        allowedPipelines,
        actor,
        role,
        targetId: spaceId,
        traceId: getTraceId(req),
        channel: 'KnowledgeOS-Audit',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    try {
      const proxied = await knowledgeGateway.proxyLiveIfEnabled(
        'GET',
        spaceId ? `/v2/audit/events?space_id=${encodeURIComponent(spaceId)}` : '/v2/audit/events',
        actor,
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

  // GET /api/knowledge/v2/audit/export (GxP SoD Compliance Audit Package with role-based IP redaction)
  app.get('/api/knowledge/v2/audit/export', (req, res) => {
    const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId : undefined;
    const role = getRole(req);
    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && spaceId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: spaceId,
        allowedPipelines,
        actor: getActor(req),
        role,
        targetId: spaceId,
        traceId: getTraceId(req),
        channel: 'KnowledgeOS-Audit-Export',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }
    const bundle = knowledgeGateway.exportComplianceBundle(spaceId, { viewerRole: role });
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
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    const toolName = typeof req.body?.toolName === 'string' ? req.body.toolName : '';
    const args =
      req.body?.args && typeof req.body.args === 'object' && !Array.isArray(req.body.args)
        ? (req.body.args as Record<string, unknown>)
        : {};

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: typeof args.spaceId === 'string' ? args.spaceId : 'SPC-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `MCP:${toolName || 'invoke'}`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (!toolName) {
      res.status(400).json({ error: 'TOOL_NAME_REQUIRED', message: '缺少 toolName 参数' });
      return;
    }

    const molecules = workbenchStore.getState().molecules;
    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const targetSpaces = resolveMcpTargetSpaces(args, molecules);
      for (const target of targetSpaces) {
        const acl = knowledgeGateway.checkPipelineAccess({
          spaceIdOrProjectId: target,
          allowedPipelines,
          actor,
          role,
          targetId: `${toolName}:${target}`,
          traceId,
          channel: 'OpenBot-MCP-REST',
        });
        if (!acl.allowed) {
          res.status(acl.status).json(acl.body);
          return;
        }
      }
    }

    const result = knowledgeGateway.invokeMcpTool({
      toolName,
      args,
      actor,
      role,
      molecules,
      projects: workbenchStore.getState().projects,
      traceId,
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
      const actor = getActor(req);
      const role = getRole(req);
      const traceId = getTraceId(req);
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (role === '外部 CRO') {
        const denied = knowledgeGateway.recordCroAccessDenied({
          spaceIdOrProjectId: typeof toolArgs.spaceId === 'string' ? toolArgs.spaceId : 'SPC-KRAS-G12D',
          actor,
          croPartner: getCroPartner(req),
          action: `MCP-RPC:${toolName || 'call'}`,
          traceId,
        });
        res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: denied.body.message, data: denied.body },
        });
        return;
      }

      if (!toolName) {
        res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: 'Missing required params.name for tools/call' },
        });
        return;
      }

      const molecules = workbenchStore.getState().molecules;
      const allowedPipelines = getAllowedPipelines(req);
      if (allowedPipelines) {
        const targetSpaces = resolveMcpTargetSpaces(toolArgs, molecules);
        for (const target of targetSpaces) {
          const acl = knowledgeGateway.checkPipelineAccess({
            spaceIdOrProjectId: target,
            allowedPipelines,
            actor,
            role,
            targetId: `${toolName}:${target}`,
            traceId,
            channel: 'OpenBot-MCP-JSONRPC',
          });
          if (!acl.allowed) {
            res.status(403).json({
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32003, message: String(acl.body.message || 'Forbidden'), data: acl.body },
            });
            return;
          }
        }
      }

      const invokeRes = knowledgeGateway.invokeMcpTool({
        toolName,
        args: toolArgs,
        actor,
        role,
        molecules,
        projects: workbenchStore.getState().projects,
        traceId,
      });
      if (invokeRes.status !== 200) {
        const rpcCode = invokeRes.status === 403 || invokeRes.status === 409 ? -32003 : -32602;
        res.status(invokeRes.status).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: {
            code: rpcCode,
            message: (invokeRes.body as { message?: string }).message || 'Tool execution failed',
            data: invokeRes.body,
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

  // Dual-Brain Research Copilot (Server-side Direct Gemini + Grounded RAG + SMILES Redaction + VPC Fallback)
  app.post('/api/copilot/chat', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const headerActor = safeDecodeHeader(req.header('X-KB-Actor'));
    const headerRole = safeDecodeHeader(req.header('X-OpenBot-Role'));
    const bodyActor =
      typeof body.actor === 'string' ? body.actor.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 120) : '';
    const bodyRole =
      typeof body.role === 'string' ? body.role.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 60) : '';

    const actor = headerActor || bodyActor || getActor(req);
    const role = headerRole || bodyRole || getRole(req);
    const traceId = getTraceId(req);

    const projectId = typeof body.projectId === 'string' ? body.projectId.trim().slice(0, 64) : undefined;
    const moleculeId = typeof body.moleculeId === 'string' ? body.moleculeId.trim().slice(0, 64) : undefined;
    const peerMoleculeId =
      typeof body.peerMoleculeId === 'string' ? body.peerMoleculeId.trim().slice(0, 64) : undefined;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 2000) : '';
    const rawMode = typeof body.mode === 'string' ? body.mode.trim() : 'custom';
    const mode: CopilotWorkflowMode =
      rawMode === 'full_cro_plan' ||
      rawMode === 'dmta_deviation' ||
      rawMode === 'fto_sop_verify' ||
      rawMode === 'custom'
        ? rawMode
        : 'custom';

    const molecules = workbenchStore.getState().molecules;
    const resolvedTargetSpace =
      projectId ||
      molecules.find((m) => m.id === moleculeId)?.projectId ||
      'PRJ-KRAS-G12D';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: resolvedTargetSpace,
        actor,
        croPartner: getCroPartner(req),
        action: 'COPILOT:chat',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const targetSpaces = resolveMcpTargetSpaces(
        {
          ...(projectId ? { projectId } : {}),
          ...(moleculeId ? { moleculeId } : {}),
          ...(peerMoleculeId ? { moleculeIds: [moleculeId, peerMoleculeId].filter(Boolean) } : {}),
        },
        molecules,
      );
      for (const target of targetSpaces) {
        const acl = knowledgeGateway.checkPipelineAccess({
          spaceIdOrProjectId: target,
          allowedPipelines,
          actor,
          role,
          targetId: `copilot:${moleculeId || target}`,
          traceId,
          channel: 'NexPharma-Copilot',
        });
        if (!acl.allowed) {
          res.status(acl.status).json(acl.body);
          return;
        }
      }
    }

    try {
      const result = await runCopilotChat({
        request: {
          projectId,
          moleculeId,
          peerMoleculeId,
          prompt,
          role,
          actor,
          mode,
          traceId,
        },
        knowledgeGateway,
        molecules,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : '双脑副驾推理失败';
      res.status(500).json({ ok: false, error: 'COPILOT_INTERNAL_ERROR', message });
    }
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

  const host = process.env.HOST || '0.0.0.0';
  app.listen(PORT, host, () => {
    console.log(`NexPharma server running on http://${host}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NexPharma server:', err);
  process.exit(1);
});
