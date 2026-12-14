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
import { buildBlindSampleLetter, croCommGovernanceStore } from './src/server/croCommGovernanceStore.ts';
import { datasetRegistryStore } from './src/server/datasetRegistryStore.ts';
import {
  EXTERNAL_SOURCE_META,
  PHYSICS_METHOD_META,
  scienceEngineStore,
} from './src/server/scienceEngineStore.ts';
import {
  AUTOLAB_WORKCELL_META,
  isValidIndModuleCode,
  phase3EngineStore,
} from './src/server/phase3EngineStore.ts';
import {
  isValidModelTaskDomain,
  MODEL_TASK_META,
  modelRegistryStore,
} from './src/server/modelRegistryStore.ts';
import {
  isValidBiomarkerStrategy,
  isValidEscalationDesign,
  phase5ClinicalIpStore,
} from './src/server/phase5ClinicalIpStore.ts';
import { byomRegistryStore } from './src/server/byomRegistryStore.ts';
import {
  getDefaultPopulationMarkers,
  platformAssetStore,
} from './src/server/platformAssetStore.ts';
import { phase4CmcRegStore } from './src/server/phase4CmcRegStore.ts';
import { potencyJobStore } from './src/server/potencyJobStore.ts';
import {
  appendChampionRound,
  applyChampionScores,
  decidePotencyRetrain,
  toEvalMetrics,
  type HoldoutMetrics,
} from './src/server/potencyRetrain.ts';
import {
  runCopilotChat,
  type CopilotWorkflowMode,
} from './src/server/geminiCopilot.ts';
import {
  authPolicyStore,
  CANONICAL_ROLES,
  extractBearerToken,
  signSessionToken,
  verifySessionToken,
  type VerifiedSessionClaims,
} from './src/server/authSession.ts';
import { verifyOpenBotEmployeeLogin } from './src/server/openbotEmployeeLogin.ts';
import { croAccountStore } from './src/server/croAccountStore.ts';
import {
  assignPersonnelRole,
  findActiveOpenBotEmployee,
  listDigitalWorkers,
  isOpenBotPlatformAdmin,
  listOpenBotPersonnel,
  normalizePipelineIds,
  saveDigitalWorkerPrompt,
  setDigitalWorkerEnabled,
} from './src/server/platformDirectory.ts';

interface AuthenticatedRequest extends express.Request {
  verifiedSession?: VerifiedSessionClaims;
}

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

function getVerifiedSession(req: express.Request): VerifiedSessionClaims | null {
  return (req as AuthenticatedRequest).verifiedSession ?? null;
}

function getSubjectId(req: express.Request): string {
  return getVerifiedSession(req)?.sub || 'usr_anonymous';
}

function getActor(req: express.Request): string {
  // Security boundary: identity actor MUST come exclusively from server-signed Bearer token claims.
  // Spoofable X-KB-Actor header is NEVER trusted for authorization, signing, or audit attribution.
  return getVerifiedSession(req)?.actor || 'anonymous';
}

function getRole(req: express.Request): string {
  // Security boundary: RBAC role MUST come exclusively from server-signed Bearer token claims.
  // Spoofable X-OpenBot-Role header is NEVER trusted for RBAC or CRO isolation.
  return getVerifiedSession(req)?.role || 'unauthenticated';
}

function getAllowedPipelines(req: express.Request): string[] | null {
  return getVerifiedSession(req)?.allowedPipelines ?? null;
}

function getCroPartner(req: express.Request): string {
  return getVerifiedSession(req)?.croPartner || '药明康德';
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
  allowedPipelines?: string[] | null,
): WorkbenchSnapshot {
  const allowedSet = allowedPipelines && allowedPipelines.length > 0 ? new Set(allowedPipelines) : null;
  const isPipelineAllowed = (projectId: string) => {
    if (!allowedSet) return true;
    const space = knowledgeGateway.getSpaceByProjectOrSpaceId(projectId);
    return (
      allowedSet.has(projectId) ||
      (space ? allowedSet.has(space.spaceId) || allowedSet.has(space.pipelineCode) : false)
    );
  };
  const assignedTasks = fullState.tasks.filter(
    (t) =>
      (t.croPartner.includes(croPartner) || croPartner.includes(t.croPartner)) &&
      isPipelineAllowed(t.projectId),
  );
  const assignedMolIds = new Set<string>();
  for (const t of assignedTasks) {
    for (const mId of t.moleculeIds) assignedMolIds.add(mId);
  }
  const maskedMolecules = fullState.molecules
    .filter((m) => assignedMolIds.has(m.id) && isPipelineAllowed(m.projectId))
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
  const assignedBatches = fullState.compoundBatches.filter(
    (b) => assignedMolIds.has(b.moleculeId) && isPipelineAllowed(b.projectId),
  );

  return {
    projects: [],
    molecules: maskedMolecules,
    tasks: assignedTasks,
    annotations: [],
    verifiedRisks: {},
    tppProfiles: {},
    assayQcHistory: fullState.assayQcHistory.filter(
      (b) =>
        (b.croPartner.includes(croPartner) || croPartner.includes(b.croPartner)) &&
        isPipelineAllowed(b.projectId),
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
  if (typeof args.projectId === 'string' && args.projectId.trim()) {
    targets.add(args.projectId.trim());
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

export function createNexPharmaApp(): express.Express {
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
        'Content-Type, Authorization, X-OpenBot-Token, X-Trace-Id, X-Actor-Type, X-Signature-Meaning, Idempotency-Key, X-Pipeline-Id, X-Requested-With',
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

  // ==================== Server-Signed Identity & Session Endpoints ====================
  app.get('/api/auth/policy', (_req, res) => {
    const adminStatus = authPolicyStore.isAdminPasscodeConfigured();
    const sigStatus = authPolicyStore.isSignaturePasscodeConfigured();
    res.json({
      ok: true,
      tokenScheme: 'HMAC-SHA256 Bearer (nxp1)',
      strictAuth: true,
      adminPasscode: adminStatus,
      signaturePasscode: sigStatus,
      canonicalRoles: CANONICAL_ROLES,
    });
  });

  const issueKnownEmployeeSession = (email: string) => {
    const person = findActiveOpenBotEmployee(email);
    if (!person) return null;
    const platformAdmin = isOpenBotPlatformAdmin(person.email);
    const assigned = person.roleSource === 'assigned';
    return signSessionToken({
      actor: person.email,
      role: assigned ? person.role : platformAdmin ? '项目负责人' : '药物化学',
      allowedPipelines: person.allPipelines ? null : person.pipelines.length ? person.pipelines : ['__none__'],
    });
  };

  app.post('/api/auth/openbot-bridge', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const issued = issueKnownEmployeeSession(email);
    if (!issued) {
      res.status(403).json({
        error: 'OPENBOT_USER_REQUIRED',
        message: '这个身份不是已登录的 OpenBot 员工，不能直接进入灵犀药枢。',
      });
      return;
    }
    res.status(201).json({ ok: true, token: issued.token, claims: issued.claims });
  });

  app.post('/api/auth/login', async (req, res) => {
    const audience = req.body?.audience === 'cro' ? 'cro' : req.body?.audience === 'internal' ? 'internal' : '';
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (audience !== 'internal' && audience !== 'cro') {
      res.status(400).json({
        error: 'INVALID_AUDIENCE',
        message: '请选择内部员工或外部 CRO。',
      });
      return;
    }
    if (audience === 'internal') {
      const checked = await verifyOpenBotEmployeeLogin({ email: username, password: passcode });
      if (!checked.ok) {
        res.status(checked.status).json({ error: checked.error, message: checked.message });
        return;
      }
      const assigned = listOpenBotPersonnel().find((person) => person.email === checked.email);
      const platformAdmin = isOpenBotPlatformAdmin(checked.email);
      const explicit = assigned?.roleSource === 'assigned' ? assigned : null;
      const seesAllPipelines = explicit ? explicit.allPipelines : platformAdmin;
      const issued = signSessionToken({
        actor: checked.email,
        role: explicit?.role ?? (platformAdmin ? '项目负责人' : checked.role),
        allowedPipelines: seesAllPipelines ? null : explicit?.pipelines?.length ? explicit.pipelines : ['__none__'],
      });
      res.status(201).json({ ok: true, token: issued.token, claims: issued.claims });
      return;
    }
    const account = croAccountStore.verify(username, passcode);
    if (!account) {
      res.status(401).json({
        error: 'CRO_CREDENTIALS_REJECTED',
        message: '外部 CRO 用户名或口令不正确。请使用管理员分配的账号。',
      });
      return;
    }
    if ((account.pipelines ?? []).length === 0) {
      res.status(403).json({
        error: 'CRO_PIPELINE_REQUIRED',
        message: '这个外部 CRO 账号还没有分配管线，请让项目负责人先指定。',
      });
      return;
    }
    const issued = signSessionToken({
      actor: account.username,
      role: '外部 CRO',
      croPartner: account.croPartner,
      allowedPipelines: account.pipelines,
    });
    res.status(201).json({ ok: true, token: issued.token, claims: issued.claims });
  });

  const requireProjectLead = (req: express.Request, res: express.Response) => {
    const verified = verifySessionToken(extractBearerToken(req.header('Authorization')));
    if (!verified.ok) {
      res.status(401).json({ error: verified.error, message: '请先以内部员工登录。' });
      return null;
    }
    if (verified.claims.role !== '项目负责人') {
      res.status(403).json({ error: 'CRO_ADMIN_FORBIDDEN', message: '只有项目负责人可以分配外部 CRO 账号。' });
      return null;
    }
    return verified.claims;
  };

  app.get('/api/nexpharma/cro-accounts', (req, res) => {
    if (!requireProjectLead(req, res)) return;
    res.json({ ok: true, accounts: croAccountStore.list() });
  });

  app.post('/api/nexpharma/cro-accounts', (req, res) => {
    const claims = requireProjectLead(req, res);
    if (!claims) return;
    const knownIds = workbenchStore.getState().projects.map((project) => project.id);
    const pipelines = normalizePipelineIds(req.body?.pipelines, knownIds);
    if ('error' in pipelines) {
      res.status(pipelines.status).json({ error: pipelines.error, message: pipelines.message });
      return;
    }
    const created = croAccountStore.create({
      username: typeof req.body?.username === 'string' ? req.body.username : '',
      displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : '',
      phone: typeof req.body?.phone === 'string' ? req.body.phone : '',
      email: typeof req.body?.email === 'string' ? req.body.email : '',
      croPartner: typeof req.body?.croPartner === 'string' ? req.body.croPartner : '',
      passcode: typeof req.body?.passcode === 'string' ? req.body.passcode : '',
      createdBy: claims.actor,
      pipelines,
    });
    if (!created.ok) {
      res.status(created.status).json({ error: created.error, message: created.message });
      return;
    }
    res.status(201).json({ ok: true, account: created.account });
  });

  app.get('/api/nexpharma/directory', (req, res) => {
    if (!requireProjectLead(req, res)) return;
    res.json({
      ok: true,
      personnel: listOpenBotPersonnel(),
      digitalWorkers: listDigitalWorkers(),
      croAccounts: croAccountStore.list(),
      pipelines: workbenchStore.getState().projects.map((project) => ({ id: project.id, name: project.name })),
    });
  });

  app.post('/api/nexpharma/directory/personnel-role', (req, res) => {
    if (!requireProjectLead(req, res)) return;
    const knownIds = workbenchStore.getState().projects.map((project) => project.id);
    const allPipelines = req.body?.allPipelines === true;
    const pipelines = allPipelines ? null : normalizePipelineIds(req.body?.pipelines, knownIds);
    if (pipelines && 'error' in pipelines) {
      res.status(pipelines.status).json({ error: pipelines.error, message: pipelines.message });
      return;
    }
    const result = assignPersonnelRole(
      typeof req.body?.email === 'string' ? req.body.email : '',
      typeof req.body?.role === 'string' ? req.body.role : '',
      pipelines,
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ ok: true, person: result });
  });

  app.post('/api/nexpharma/directory/digital-worker-prompt', (req, res) => {
    const claims = requireProjectLead(req, res);
    if (!claims) return;
    const result = saveDigitalWorkerPrompt({
      workerId: typeof req.body?.workerId === 'string' ? req.body.workerId : '',
      prompt: typeof req.body?.prompt === 'string' ? req.body.prompt : '',
      savedBy: claims.actor,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ ok: true, worker: result });
  });

  app.post('/api/nexpharma/directory/digital-worker-enabled', (req, res) => {
    if (!requireProjectLead(req, res)) return;
    const result = setDigitalWorkerEnabled(
      typeof req.body?.workerId === 'string' ? req.body.workerId : '',
      req.body?.enabled === true,
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json({ ok: true, worker: result });
  });

  app.post('/api/nexpharma/cro-accounts/disable', (req, res) => {
    if (!requireProjectLead(req, res)) return;
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    if (!croAccountStore.disable(username)) {
      res.status(404).json({ error: 'CRO_ACCOUNT_NOT_FOUND', message: '没有这个可停用的外部 CRO 账号。' });
      return;
    }
    res.json({ ok: true, accounts: croAccountStore.list() });
  });

  app.post('/api/auth/claim-passcode', (_req, res) => {
    res.status(403).json({
      error: 'PASSCODE_CLAIM_DISABLED',
      message:
        '禁止通过接口抢注管理员或签章口令。开发与生产都必须预先配置 NEXPHARMA_ADMIN_PASSCODE、NEXPHARMA_SIGNATURE_PASSCODE 和 NEXPHARMA_ACTOR_DIRECTORY。',
    });
  });

  app.post('/api/auth/session', (req, res) => {
    const rawActor = typeof req.body?.actor === 'string' ? req.body.actor.trim() : '';
    const rawRole = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : undefined;
    const allowedPipelines = Array.isArray(req.body?.allowedPipelines)
      ? req.body.allowedPipelines.filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
      : null;
    const croPartner = typeof req.body?.croPartner === 'string' ? req.body.croPartner.trim() : null;

    if (!rawActor || rawActor.length > 120) {
      res.status(400).json({ error: 'INVALID_ACTOR', message: '请提供有效的用户身份名称 (actor)。' });
      return;
    }
    if (!CANONICAL_ROLES.includes(rawRole as (typeof CANONICAL_ROLES)[number])) {
      res.status(400).json({
        error: 'INVALID_ROLE',
        message: `无效的角色标识：${rawRole}。允许角色：${CANONICAL_ROLES.join(' / ')}`,
      });
      return;
    }

    if (!authPolicyStore.verifyProductionAdminPasscode(passcode)) {
      res.status(401).json({
        error: 'ADMIN_PASSCODE_REQUIRED',
        message:
          '开发与生产签发令牌都只接受环境变量 NEXPHARMA_ADMIN_PASSCODE。未配置或口令不匹配时不能签发，也不能通过接口抢注。',
      });
      return;
    }
    const directory = (process.env.NEXPHARMA_ACTOR_DIRECTORY || '')
      .split(',')
      .map((row) => row.trim())
      .filter(Boolean);
    if (directory.length === 0) {
      res.status(403).json({
        error: 'ACTOR_DIRECTORY_REQUIRED',
        message: '必须配置 NEXPHARMA_ACTOR_DIRECTORY（actor|role 逗号分隔）。请求不能自行指定角色。',
      });
      return;
    }
    const allowed = directory.some((row) => row === `${rawActor}|${rawRole}`);
    if (!allowed) {
      res.status(403).json({
        error: 'ACTOR_NOT_LISTED',
        message: '该身份和角色不在服务端名录中，不能签发令牌。',
      });
      return;
    }

    const issued = signSessionToken({
      actor: rawActor,
      role: rawRole,
      allowedPipelines,
      croPartner,
    });
    res.status(201).json({
      ok: true,
      token: issued.token,
      claims: issued.claims,
    });
  });

  // Global Server-Signed Identity Guard on /api/* (abolishes spoofable X-KB-Actor / X-OpenBot-Role headers)
  app.use('/api', (req, res, next) => {
    const p = req.path;
    const isPublicEndpoint =
      (req.method === 'GET' && (p === '/health' || p === '/auth/policy' || p === '/knowledge/status')) ||
      (req.method === 'POST' &&
        (p === '/auth/session' ||
          p === '/auth/login' ||
          p === '/auth/openbot-bridge' ||
          p === '/auth/claim-passcode'));

    // The gateway presents OPENBOT_MCP_TOKEN as Bearer on both MCP and integration routes.
    // That service token is not a user session; rejecting it here surfaces a false "令牌过期".
    // Knowledge-space reads use the same token so project documents can enter the matching library.
    const openBotKnowledgeRead =
      req.method === 'GET' &&
      (p === '/knowledge/v2/spaces' ||
        p === '/knowledge/v2/assets' ||
        p.startsWith('/knowledge/v2/assets/'));
    if (
      OPENBOT_MCP_TOKEN &&
      (p.startsWith('/mcp/') || p.startsWith('/integration/') || openBotKnowledgeRead) &&
      verifyMcpCallerAuth(req, { allowSameOriginUi: false }).ok
    ) {
      next();
      return;
    }

    const bearer = extractBearerToken(req.header('Authorization'));
    if (bearer) {
      const verified = verifySessionToken(bearer);
      if (verified.ok) {
        (req as AuthenticatedRequest).verifiedSession = verified.claims;
        next();
        return;
      }
      if (!isPublicEndpoint) {
        res.status(401).json({
          error: verified.error,
          message: '登录状态已失效。页面会用当前 OpenBot 账号重新进入。',
        });
        return;
      }
    }

    if (isPublicEndpoint) {
      next();
      return;
    }

    res.status(401).json({
      error: 'AUTH_REQUIRED',
      message:
        '受保护接口必须携带服务端签名的 Authorization: Bearer 令牌；已废除不安全的 X-KB-Actor / X-OpenBot-Role 自称头部鉴权。',
    });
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

  async function provisionApprovedProjectInitiation(params: {
    proposal: import('./src/server/knowledgeGateway.ts').AgentProposalRecord;
    actor: string;
    role: string;
    traceId: string;
  }) {
    const { proposal, actor, role, traceId: effectiveTraceId } = params;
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
    const createdProject = projRes as unknown as Record<string, unknown>;
    const spaceRes = await knowledgeGateway.ensureSpaceForProject({
      project: projRes.project,
      actor,
      role,
      traceId: effectiveTraceId,
    });
    const createdSpace = spaceRes as unknown as Record<string, unknown>;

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
      molecules: workbenchStore.getState().molecules,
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
          croPartner: '药明康德 · 体外药理中心',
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
    const round1Ignition = {
      moleculesCreated: seeded.created,
      moleculeIds: seededIds,
      ai4sJobId: ai4sJob?.jobId,
      round1ProposalId: round1Proposal?.proposalId,
    };
    return { createdProject, createdSpace, round1Ignition };
  }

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
      const effectiveTraceId = proposal.traceId || traceId || `trc_prop_${Date.now().toString(36)}`;

      let createdProject: Record<string, unknown> | undefined;
      let createdSpace: Record<string, unknown> | undefined;
      let round1Ignition: Record<string, unknown> | undefined;
      if (decision === 'approve' && proposal.proposalType === 'project_initiation') {
        const provisioned = await provisionApprovedProjectInitiation({
          proposal,
          actor,
          role,
          traceId: effectiveTraceId,
        });
        createdProject = provisioned.createdProject;
        createdSpace = provisioned.createdSpace;
        round1Ignition = provisioned.round1Ignition;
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

  app.get('/api/integration/openbot/cro-comm/messages', (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO') {
      res.status(403).json({
        error: 'CRO_MESSAGES_FORBIDDEN',
        message: '外部 CRO 角色不可查看企业内部 CRO 邮件台账。',
      });
      return;
    }
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId.trim() ? req.query.projectId.trim() : undefined;
    const taskId = typeof req.query.taskId === 'string' && req.query.taskId.trim() ? req.query.taskId.trim() : undefined;
    const allowedPipelines = getAllowedPipelines(req);
    const messages = croCommGovernanceStore.listMessages({
      projectId,
      taskId,
      allowedPipelines,
    });
    const handoffs = knowledgeGateway.listCroHandoffs({ projectId, allowedPipelines });
    res.json({
      ok: true,
      mailStats: croCommGovernanceStore.getSnapshot().mailStats,
      messages,
      handoffs,
    });
  });

  app.post('/api/integration/openbot/cro-comm/send-email', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req) || `trc_cromail_send_${Date.now().toString(36)}`;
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
    const projectId = String(req.body?.projectId || 'PRJ-KRAS-G12D').trim();
    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'CRO-Mail-Send',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }
    if (knowledgeGateway.isSpaceFrozen(projectId).frozen) {
      res.status(409).json({
        error: 'SPACE_COMPLIANCE_FROZEN',
        message: `项目 ${projectId} 处于合规冻结期，禁止对外发送 CRO 邮件。`,
      });
      return;
    }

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

    const existingHandoffs = knowledgeGateway.listCroHandoffs({ projectId });
    const explicitTaskId = typeof req.body?.taskId === 'string' && req.body.taskId.trim() ? req.body.taskId.trim() : '';
    const matchedByTask = explicitTaskId
      ? existingHandoffs.find((h) => h.taskId === explicitTaskId)
      : existingHandoffs.find((h) => h.status === 'email_sent' || h.status === 'followup_sent' || h.status === 'cro_acked');
    const taskId =
      explicitTaskId ||
      matchedByTask?.taskId ||
      `EXP-2026-${projectId.replace(/^PRJ-/, '').slice(0, 6)}-${String(existingHandoffs.length + 1).padStart(2, '0')}`;
    const requestedMoleculeIds = Array.isArray(req.body?.moleculeIds)
      ? req.body.moleculeIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    const maskedSampleCodes = requestedMoleculeIds.length
      ? requestedMoleculeIds.map((id: string) => (id.startsWith('LOT-') ? id : `LOT-MASKED-${id}`))
      : matchedByTask?.maskedSampleCodes?.length
        ? matchedByTask.maskedSampleCodes
        : [`LOT-MASKED-${projectId.replace(/^PRJ-/, '')}-001`];
    const subject =
      typeof req.body?.subject === 'string' && req.body.subject.trim()
        ? req.body.subject.trim()
        : `[灵犀药枢盲样派单] ${taskId}`;
    const customBody = typeof req.body?.bodyText === 'string' && req.body.bodyText.trim() ? req.body.bodyText.trim() : '';
    const authorizer = actor || senderIdentity.grantorActor || '项目负责人';
    const taskType = matchedByTask?.taskType || (typeof req.body?.taskType === 'string' ? req.body.taskType : '按约定测定');
    const dueDate = matchedByTask?.dueDate || '';

    const hmacSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET?.trim() || '';
    const gwBase = resolveOpenBotGatewayBaseUrl();
    let liveGatewayReachable = false;
    let gatewayResponse: Record<string, unknown> | null = null;
    const sentBodies: string[] = [];
    for (const recipient of validation.allowed) {
      const letter =
        customBody ||
        buildBlindSampleLetter({
          contactName: recipient.contactName,
          croPartner: recipient.croPartner,
          projectId,
          taskId,
          maskedSampleCodes,
          taskType,
          dueDate,
          senderEmail: senderIdentity.authorizedSenderEmail,
          authorizer,
        });
      sentBodies.push(letter);
      const payload = {
        senderIdentity,
        recipients: [recipient.email],
        projectId,
        taskId,
        subject,
        bodyText: letter,
        traceId,
      };
      const bodyStr = JSON.stringify(payload);
      const fwdHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (hmacSecret) {
        fwdHeaders['X-NexPharma-Signature'] = crypto.createHmac('sha256', hmacSecret).update(bodyStr).digest('hex');
      }
      try {
        const gwRes = await fetch(`${gwBase}/webhooks/cro-mail/send`, {
          method: 'POST',
          headers: fwdHeaders,
          body: bodyStr,
          signal: AbortSignal.timeout(20000),
        });
        if (gwRes.ok) {
          liveGatewayReachable = true;
          gatewayResponse = (await gwRes.json().catch(() => ({}))) as Record<string, unknown>;
        }
      } catch {
        // Keep going so one slow mailbox does not drop the others.
      }
    }
    const bodyText = sentBodies[0] || subject;

    // Ensure a matching CRO handoff exists or is updated in KnowledgeGateway
    let matchedHandoff = knowledgeGateway
      .listCroHandoffs({ projectId })
      .find((h) => h.taskId === taskId);
    if (!matchedHandoff) {
      const dispatched = await knowledgeGateway.dispatchToOpenBotCroBot({
        taskId,
        projectId,
        croPartner: validation.allowed[0].croPartner,
        taskType: typeof req.body?.taskType === 'string' && req.body.taskType.trim() ? req.body.taskType.trim() : '体外生化/细胞测定',
        moleculeIds: Array.isArray(req.body?.moleculeIds) && req.body.moleculeIds.length > 0
          ? req.body.moleculeIds.filter((x: unknown): x is string => typeof x === 'string')
          : [projectId.replace(/^PRJ-/, '') + '-001'],
        sampleAmountMg: typeof req.body?.sampleAmountMg === 'number' ? req.body.sampleAmountMg : 15,
        concentrationGradient: '10 点 3 倍梯度 (0.1 nM – 10 μM, n=3)',
        controlGroup: 'DMSO + 阳性参比物',
        priority: '高',
        dueDate: typeof req.body?.dueDate === 'string' && req.body.dueDate.trim() ? req.body.dueDate.trim() : new Date(Date.now() + 7 * 86400 * 1000).toISOString().slice(0, 10),
        actor,
        role,
        traceId,
      });
      if (dispatched.body.handoff) {
        matchedHandoff = dispatched.body.handoff as import('./src/server/knowledgeGateway.ts').OpenBotCroHandoff;
      }
    } else {
      const followup = await knowledgeGateway.triggerCroBotFollowUp({
        handoffId: matchedHandoff.handoffId,
        action: 'send_email',
        actor,
        role,
        note: `已向白名单邮箱 ${validation.allowed.map((e) => e.email).join(', ')} 实发脱敏盲样邮件（${liveGatewayReachable ? 'OpenBot 实时邮件网关' : '灵犀药枢授权审计外发通道'}）。`,
        traceId,
      });
      if (followup.body.handoff) {
        matchedHandoff = followup.body.handoff as import('./src/server/knowledgeGateway.ts').OpenBotCroHandoff;
      }
    }

    const mailMessage = croCommGovernanceStore.recordOutboundEmail({
      projectId,
      taskId,
      handoffId: matchedHandoff?.handoffId,
      from: senderIdentity.authorizedSenderEmail,
      to: validation.allowed.map((e) => e.email),
      subject,
      bodyText,
      intent: 'blind_dispatch',
      transportMode: liveGatewayReachable ? 'openbot_live_gateway' : 'nexpharma_audit_mailbox',
      traceId,
    });

    workerTelemetryRegistry.recordRuntimeReport({
      runId: `cromail-send-${Date.now().toString(36)}`,
      botId: 'openbot-cro-coordinator',
      botName: 'CRO 外协协调数字人',
      eventType: 'CRO_BLIND_EMAIL_SENT',
      projectId,
      traceId,
      status: 'completed',
      taskTitle: `向 ${validation.allowed[0].croPartner} 发送脱敏盲样邮件 (${taskId})`,
      summary: `已发往 ${validation.allowed.map((e) => e.email).join(', ')}（邮件号 ${mailMessage.messageId}，0 字节 SMILES 外泄）`,
      intermediateNotes: [`邮件号 ${mailMessage.messageId} · 通道 ${mailMessage.transportMode}`],
    });

    res.json({
      ok: true,
      liveGatewayReachable,
      transportMode: mailMessage.transportMode,
      from: senderIdentity.authorizedSenderEmail,
      sent: validation.allowed.map((e) => ({ to: e.email, messageId: mailMessage.messageId })),
      mailMessage,
      handoff: matchedHandoff ?? null,
      ...(gatewayResponse ? { gatewayResponse } : {}),
    });
  });

  app.post('/api/integration/openbot/cro-comm/inbound-reply', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req) || `trc_cromail_in_${Date.now().toString(36)}`;
    if (role === 'QA 合规官') {
      res.status(403).json({
        error: 'CRO_INBOUND_FORBIDDEN',
        message: 'QA 合规官处于只读职责分离模式，禁止写入或触发 CRO 回信入库。',
      });
      return;
    }
    const from = typeof req.body?.from === 'string' ? req.body.from.trim() : '';
    const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
    const bodyText = typeof req.body?.bodyText === 'string' ? req.body.bodyText.trim() : '';
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : undefined;
    const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId.trim() : undefined;
    const handoffId = typeof req.body?.handoffId === 'string' ? req.body.handoffId.trim() : undefined;

    if (!from || !subject || !bodyText) {
      res.status(400).json({
        error: 'INVALID_INBOUND_REPLY',
        message: 'from、subject、bodyText 均为必填项。',
      });
      return;
    }
    if (projectId) {
      const allowedPipelines = getAllowedPipelines(req);
      if (allowedPipelines) {
        const acl = knowledgeGateway.checkPipelineAccess({
          spaceIdOrProjectId: projectId,
          allowedPipelines,
          actor,
          role,
          targetId: taskId || projectId,
          traceId,
          channel: 'CRO-Mail-Inbound',
        });
        if (!acl.allowed) {
          res.status(acl.status).json(acl.body);
          return;
        }
      }
      if (knowledgeGateway.isSpaceFrozen(projectId).frozen) {
        res.status(409).json({
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `项目 ${projectId} 已冻结，禁止写入 CRO 回信入库。`,
        });
        return;
      }
    }

    const transportMode =
      role === '外部 CRO'
        ? 'cro_portal_sync'
        : req.body?.transportMode === 'openbot_live_gateway'
          ? 'openbot_live_gateway'
          : 'nexpharma_audit_mailbox';

    const result = await knowledgeGateway.ingestCroInboundEmailReply({
      projectId,
      taskId,
      handoffId,
      from,
      subject,
      bodyText,
      messageId: typeof req.body?.messageId === 'string' ? req.body.messageId : undefined,
      inReplyToMessageId:
        typeof req.body?.inReplyToMessageId === 'string' ? req.body.inReplyToMessageId : undefined,
      transportMode,
      actor,
      role,
      traceId,
      autoCloseOnResults: req.body?.autoCloseOnResults === true,
      parsedMetricsOverride: Array.isArray(req.body?.parsedMetrics) ? req.body.parsedMetrics : undefined,
    });

    if (result.status === 200) {
      const handoffObj = result.body.handoff as { taskId?: string; status?: string; projectId?: string } | null;
      workerTelemetryRegistry.recordRuntimeReport({
        runId: `cromail-in-${Date.now().toString(36)}`,
        botId: 'openbot-cro-coordinator',
        botName: 'CRO 外协协调数字人',
        eventType: 'CRO_INBOUND_MAIL_PROCESSED',
        projectId: handoffObj?.projectId || projectId || 'PRJ-KRAS-G12D',
        traceId,
        status: 'completed',
        taskTitle: `收信初审并推进工单 ${handoffObj?.taskId || taskId || ''} → ${handoffObj?.status || 'processed'}`,
        summary: `已核验白名单回信（${from}），自动更新工单状态并同步至提案/事件总线。`,
      });
    }

    res.status(result.status).json(result.body);
  });

  app.post('/api/integration/openbot/cro-comm/poll-inbox', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req) || `trc_cromail_poll_${Date.now().toString(36)}`;
    const bodyStr = '{}';
    const hmacSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET?.trim() || '';
    const fwdHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (hmacSecret) {
      fwdHeaders['X-NexPharma-Signature'] = crypto
        .createHmac('sha256', hmacSecret)
        .update(bodyStr)
        .digest('hex');
    }

    let liveGatewayReachable = false;
    let liveCheckedCount = 0;
    const processed: Array<{
      messageId: string;
      from: string;
      subject: string;
      taskId: string;
      intent: string;
      handoffStatus?: string;
      proposalId?: string;
    }> = [];

    // 1. Try live OpenBot IMAP poller first (if running)
    try {
      const gwBase = resolveOpenBotGatewayBaseUrl();
      const gwRes = await fetch(`${gwBase}/webhooks/cro-mail/poll`, {
        method: 'POST',
        headers: fwdHeaders,
        body: bodyStr,
        signal: AbortSignal.timeout(4000),
      });
      if (gwRes.ok) {
        liveGatewayReachable = true;
        const gwBody = (await gwRes.json().catch(() => ({}))) as {
          checkedCount?: number;
          processed?: Array<{
            from?: string;
            subject?: string;
            bodyText?: string;
            projectId?: string;
            taskId?: string;
            messageId?: string;
            proposalId?: string;
          }>;
        };
        liveCheckedCount = Number(gwBody.checkedCount ?? 0);
        if (Array.isArray(gwBody.processed)) {
          for (const item of gwBody.processed) {
            if (!item.from || !item.subject) continue;
            const ingested = await knowledgeGateway.ingestCroInboundEmailReply({
              projectId: item.projectId,
              taskId: item.taskId,
              from: item.from,
              subject: item.subject,
              bodyText: item.bodyText || item.subject,
              messageId: item.messageId,
              transportMode: 'openbot_live_gateway',
              actor,
              role,
              traceId,
            });
            if (ingested.status === 200) {
              const m = ingested.body.mailMessage as { messageId: string; taskId: string; intent: string };
              const h = ingested.body.handoff as { status?: string } | null;
              const p = ingested.body.proposal as { proposalId?: string } | null;
              processed.push({
                messageId: m.messageId,
                from: item.from,
                subject: item.subject,
                taskId: m.taskId,
                intent: m.intent,
                handoffStatus: h?.status,
                proposalId: p?.proposalId || item.proposalId,
              });
            }
          }
        }
      }
    } catch {
      liveGatewayReachable = false;
    }

    // 2. Also process any received_pending inbound messages in NexPharma's local CRO mailbox
    const pendingLocal = croCommGovernanceStore.listMessages({
      direction: 'inbound',
      status: 'received_pending',
      allowedPipelines: getAllowedPipelines(req),
    });
    for (const msg of pendingLocal) {
      const ingested = await knowledgeGateway.ingestCroInboundEmailReply({
        projectId: msg.projectId,
        taskId: msg.taskId,
        handoffId: msg.handoffId,
        from: msg.from,
        subject: msg.subject,
        bodyText: msg.bodyText,
        messageId: msg.messageId,
        transportMode: msg.transportMode,
        actor,
        role,
        traceId,
      });
      if (ingested.status === 200) {
        const h = ingested.body.handoff as { status?: string } | null;
        const p = ingested.body.proposal as { proposalId?: string } | null;
        processed.push({
          messageId: msg.messageId,
          from: msg.from,
          subject: msg.subject,
          taskId: msg.taskId,
          intent: msg.intent,
          handoffStatus: h?.status,
          proposalId: p?.proposalId,
        });
      }
    }

    const snapshot = croCommGovernanceStore.getSnapshot();
    const totalChecked = Math.max(liveCheckedCount, snapshot.messages.length);
    res.json({
      ok: true,
      liveGatewayReachable,
      checkedCount: totalChecked,
      matchedCount: processed.length,
      processed,
      mailStats: snapshot.mailStats,
      handoffs: knowledgeGateway.listCroHandoffs({ allowedPipelines: getAllowedPipelines(req) }),
    });
  });

  // ==================== OpenBot Seamless Bridge Status & Frontend Bot Participation ====================
  app.get('/api/integration/openbot/bridge-status', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const role = getRole(req);
    if (role === '外部 CRO') {
      res.status(403).json({
        error: 'OPENBOT_BRIDGE_FORBIDDEN',
        message: '外部 CRO 角色不可查看内部 OpenBot 联调状态。',
      });
      return;
    }
    const gwBase = resolveOpenBotGatewayBaseUrl();
    let liveGatewayOnline = false;
    let gatewayLatencyMs: number | null = null;
    const t0 = Date.now();
    try {
      const probe = await fetch(`${gwBase}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(1500),
      });
      liveGatewayOnline = probe.ok || probe.status < 500;
      gatewayLatencyMs = Date.now() - t0;
    } catch {
      liveGatewayOnline = false;
    }
    const mcpTools = knowledgeGateway.getMcpJsonRpcToolDefinitions();
    const mailSnap = croCommGovernanceStore.getSnapshot();
    const activeHandoffs = knowledgeGateway.listCroHandoffs({
      allowedPipelines: getAllowedPipelines(req),
    });
    res.json({
      ok: true,
      gatewayBaseUrl: gwBase,
      liveGatewayOnline,
      gatewayLatencyMs,
      bridgeMode: liveGatewayOnline ? 'live_openbot_connected' : 'embedded_mcp_postmessage_bridge',
      mcpEndpoints: {
        jsonRpc: '/api/mcp/rpc',
        restTools: '/api/mcp/tools',
        restInvoke: '/api/mcp/invoke',
        toolCount: mcpTools.length,
        tools: mcpTools.map((t) => t.name),
      },
      postMessageProtocol: {
        inbound: ['OPENBOT_IDENTITY_SYNC', 'OPENBOT_NAVIGATE', 'OPENBOT_TASK_DISPATCH'],
        outbound: ['NEXPHARMA_CONTEXT_CHANGED', 'NEXPHARMA_EVENT', 'NEXPHARMA_TASK_RESULT'],
      },
      croMailChannel: {
        senderAuthorized: mailSnap.senderIdentity.enabled,
        senderEmail: mailSnap.senderIdentity.authorizedSenderEmail,
        mailStats: mailSnap.mailStats,
        activeHandoffsCount: activeHandoffs.filter(
          (h) => h.status === 'email_sent' || h.status === 'followup_sent' || h.status === 'queued_for_bot',
        ).length,
        closedOrAckedHandoffsCount: activeHandoffs.filter(
          (h) => h.status === 'cro_acked' || h.status === 'results_received' || h.status === 'closed',
        ).length,
      },
      delegationEnabledCount: delegationPolicyStore.listPolicies().filter((p) => p.enabled).length,
      frontendRobots: [
        {
          botId: 'daibai-steward',
          name: '大白管家 / 对话立项数字人',
          capabilities: ['propose_project_initiation', 'review_proposal', 'inspect_project_progress'],
        },
        {
          botId: 'bot_medchem_designer',
          name: 'DMTA 与算力守护数字人',
          capabilities: ['run_ai4s_and_propose', 'inspect_project_progress'],
        },
        {
          botId: 'openbot-cro-coordinator',
          name: 'CRO 外协协调数字人',
          capabilities: ['cro_dispatch_and_email', 'cro_receive_and_review'],
        },
        {
          botId: 'bot_fto_analyst',
          name: '专利 FTO 与文献核查数字人',
          capabilities: ['verify_fto_and_sop'],
        },
        {
          botId: 'bot_pcc_writer',
          name: 'PCC 申报材料编撰数字人',
          capabilities: ['draft_pcc_readiness'],
        },
      ],
    });
  });

  app.post('/api/integration/openbot/frontend-bot/participate', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req) || `trc_ob_bot_${Date.now().toString(36)}`;
    const projectId = typeof req.body?.projectId === 'string' && req.body.projectId.trim() ? req.body.projectId.trim() : 'PRJ-KRAS-G12D';
    const botId = typeof req.body?.botId === 'string' && req.body.botId.trim() ? req.body.botId.trim() : 'daibai-steward';
    const action = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    const payload =
      req.body?.payload && typeof req.body.payload === 'object'
        ? (req.body.payload as Record<string, unknown>)
        : {};

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId,
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/integration/openbot/frontend-bot/participate(${action})`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const isReadOnlyAction = action === 'inspect_project_progress' || action === 'verify_fto_and_sop';
    if (role === 'QA 合规官' && !isReadOnlyAction) {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        action: `POST /api/integration/openbot/frontend-bot/participate(${action})`,
        message: 'QA 合规官处于只读职责分离模式，禁止通过前端机器人执行写操作。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && action !== 'propose_project_initiation') {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: `${botId}:${action}`,
        traceId,
        channel: 'OpenBot-Frontend-Participate',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    if (!isReadOnlyAction && action !== 'propose_project_initiation' && knowledgeGateway.isSpaceFrozen(projectId).frozen) {
      res.status(409).json({
        error: 'SPACE_COMPLIANCE_FROZEN',
        message: `项目 ${projectId} 处于合规冻结期，已拦截前端机器人写入任务 ${action}。`,
      });
      return;
    }

    const runId = `ob-part-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const startedAtMs = Date.now();
    workerTelemetryRegistry.recordRuntimeReport({
      runId,
      botId,
      eventType: `FRONTEND_BOT_${action.toUpperCase()}`,
      projectId,
      traceId,
      status: 'executing',
      startedAtMs,
      taskTitle: `前端机器人参与任务：${action}`,
      summary: `由 ${actor} 通过 OpenBot 无缝协同通道触发`,
    });

    try {
      let actionResult: Record<string, unknown> = {};
      if (action === 'inspect_project_progress') {
        const mcpRes = knowledgeGateway.invokeMcpTool({
          toolName: 'get_project_progress',
          args: { projectId },
          actor,
          role,
          molecules: workbenchStore.getState().molecules,
          projects: workbenchStore.getState().projects,
          traceId,
        });
        actionResult = {
          progress: mcpRes.body,
          byomModelsCount: byomRegistryStore.listModels(projectId).length,
          platformAssetsCount: platformAssetStore.listAssets().length,
          personalizedTracksCount: platformAssetStore.listPersonalizedCases(projectId).length,
          regulatoryTracksCount: phase4CmcRegStore.listRegulatoryTracks(projectId).length,
          croMailStats: croCommGovernanceStore.getSnapshot().mailStats,
        };
      } else if (action === 'propose_project_initiation') {
        const mcpRes = knowledgeGateway.invokeMcpTool({
          toolName: 'propose_project_initiation',
          args: { ...payload, projectId, botId },
          actor,
          role,
          molecules: workbenchStore.getState().molecules,
          projects: workbenchStore.getState().projects,
          traceId,
        });
        if (mcpRes.status >= 400) {
          workerTelemetryRegistry.recordRuntimeReport({
            runId,
            botId,
            projectId,
            traceId,
            status: 'error',
            elapsedMs: Date.now() - startedAtMs,
            summary: String((mcpRes.body as { message?: string }).message || '立项提交失败'),
          });
          res.status(mcpRes.status).json(mcpRes.body);
          return;
        }
        actionResult = mcpRes.body as Record<string, unknown>;
      } else if (action === 'review_proposal') {
        const proposalId = String(payload.proposalId || '').trim();
        const decision = payload.decision === 'reject' ? 'reject' : 'approve';
        const rev = knowledgeGateway.reviewAgentProposal({
          proposalId,
          decision,
          actor,
          role,
          reviewNote: typeof payload.reviewNote === 'string' ? payload.reviewNote : `前端机器人 ${botId} 协同核准`,
          traceId,
          delegatedBy: typeof payload.delegatedBy === 'string' ? payload.delegatedBy : undefined,
        });
        if (rev.status >= 400) {
          res.status(rev.status).json(rev.body);
          return;
        }
        const reviewedProposal = rev.body.proposal as import('./src/server/knowledgeGateway.ts').AgentProposalRecord;
        let provisioned: Record<string, unknown> | undefined;
        if (decision === 'approve' && reviewedProposal.proposalType === 'project_initiation') {
          provisioned = await provisionApprovedProjectInitiation({
            proposal: reviewedProposal,
            actor,
            role,
            traceId: reviewedProposal.traceId || traceId,
          });
        }
        actionResult = { ...rev.body, ...(provisioned ? { provisioned } : {}) };
      } else if (action === 'run_ai4s_and_propose') {
        const cycle = await knowledgeGateway.runAutonomousBotCycle({
          projectId,
          molecules: workbenchStore.getState().molecules,
          actor,
          role,
        });
        actionResult = cycle.body;
      } else if (action === 'cro_dispatch_and_email') {
        const whitelist = croCommGovernanceStore.listProjectWhitelist(projectId);
        if (whitelist.length === 0 && typeof payload.email === 'string' && payload.email.trim()) {
          croCommGovernanceStore.addWhitelistEntry({
            projectId,
            email: payload.email.trim(),
            croPartner: typeof payload.croPartner === 'string' ? payload.croPartner : '药明康德 · 体外药理中心',
            contactName: typeof payload.contactName === 'string' ? payload.contactName : '林致远（项目经理）',
            addedBy: actor,
            addedVia: 'openbot_cro_assistant',
          });
        }
        const activeWhitelist = croCommGovernanceStore.listProjectWhitelist(projectId);
        if (activeWhitelist.length === 0) {
          res.status(400).json({ error: 'CRO_WHITELIST_EMPTY', message: `项目 ${projectId} 尚未配置 CRO 邮箱白名单。` });
          return;
        }
        const taskId =
          typeof payload.taskId === 'string' && payload.taskId.trim()
            ? payload.taskId.trim()
            : `EXP-2026-${projectId.replace(/^PRJ-/, '').slice(0, 6)}-01`;
        const mols = workbenchStore.getState().molecules.filter((m) => m.projectId === projectId);
        const molIds =
          Array.isArray(payload.moleculeIds) && payload.moleculeIds.length > 0
            ? payload.moleculeIds.filter((x: unknown): x is string => typeof x === 'string')
            : mols.slice(0, 2).map((m) => m.id);
        const dispatch = await knowledgeGateway.dispatchToOpenBotCroBot({
          taskId,
          projectId,
          croPartner: activeWhitelist[0].croPartner,
          taskType: typeof payload.taskType === 'string' ? payload.taskType : '体外生化/细胞测定',
          moleculeIds: molIds.length > 0 ? molIds : [`${projectId.replace(/^PRJ-/, '')}-001`],
          sampleAmountMg: 15,
          concentrationGradient: '10 点 3 倍梯度 (0.1 nM – 10 μM, n=3)',
          controlGroup: 'DMSO + 阳性参比物',
          priority: '高',
          dueDate: new Date(Date.now() + 5 * 86400 * 1000).toISOString().slice(0, 10),
          actor,
          role,
          traceId,
        });
        actionResult = dispatch.body;
      } else if (action === 'cro_receive_and_review') {
        const whitelist = croCommGovernanceStore.listProjectWhitelist(projectId);
        const senderEmail =
          typeof payload.from === 'string' && payload.from.trim()
            ? payload.from.trim()
            : whitelist[0]?.email || '';
        const handoffs = knowledgeGateway.listCroHandoffs({ projectId });
        const targetHandoff =
          handoffs.find(
            (h) => h.status === 'email_sent' || h.status === 'followup_sent' || h.status === 'cro_acked',
          ) ?? handoffs[0];
        const taskId =
          typeof payload.taskId === 'string' && payload.taskId.trim()
            ? payload.taskId.trim()
            : targetHandoff?.taskId || `EXP-2026-${projectId.replace(/^PRJ-/, '').slice(0, 6)}-01`;
        const sampleCode = targetHandoff?.maskedSampleCodes?.[0] || `LOT-MASKED-${projectId.replace(/^PRJ-/, '')}-001`;
        const replyRes = await knowledgeGateway.ingestCroInboundEmailReply({
          projectId,
          taskId,
          handoffId: targetHandoff?.handoffId,
          from: senderEmail,
          subject:
            typeof payload.subject === 'string' && payload.subject.trim()
              ? payload.subject.trim()
              : `Re: [灵犀药枢-NexPharma 盲样派单] ${taskId} 测定结果回传`,
          bodyText:
            typeof payload.bodyText === 'string' && payload.bodyText.trim()
              ? payload.bodyText.trim()
              : `已按协议完成工单 ${taskId} 测定：${sampleCode} IC50=4.2 nM, Z'=0.84, hERG=38.5 μM。原始 CSV 与板内 QC 曲线已附，预计交付 2026-12-18。`,
          transportMode: 'openbot_live_gateway',
          actor,
          role,
          traceId,
        });
        if (replyRes.status >= 400) {
          res.status(replyRes.status).json(replyRes.body);
          return;
        }
        actionResult = replyRes.body;
      } else if (action === 'verify_fto_and_sop') {
        const spaceId = projectId.startsWith('PRJ-') ? projectId.replace(/^PRJ-/, 'SPC-') : projectId;
        const mcpRes = knowledgeGateway.invokeMcpTool({
          toolName: 'verify_fto_and_sop',
          args: {
            spaceId,
            query: typeof payload.query === 'string' && payload.query.trim() ? payload.query.trim() : 'FTO hERG SOP',
            moleculeId: typeof payload.moleculeId === 'string' ? payload.moleculeId : undefined,
          },
          actor,
          role,
          molecules: workbenchStore.getState().molecules,
          projects: workbenchStore.getState().projects,
          traceId,
        });
        actionResult = mcpRes.body as Record<string, unknown>;
      } else if (action === 'draft_pcc_readiness') {
        const mols = workbenchStore.getState().molecules.filter((m) => m.projectId === projectId);
        const leadId = typeof payload.moleculeId === 'string' && payload.moleculeId.trim()
          ? payload.moleculeId.trim()
          : mols[0]?.id || 'MF-108';
        const prop = knowledgeGateway.submitAgentProposal({
          projectId,
          proposalType: 'pcc_readiness_draft',
          botId: 'bot_pcc_writer',
          botName: 'PCC 申报材料编撰数字人',
          moleculeIds: [leadId],
          title: `PCC 候选化合物锁定证据包草案：${leadId} (${projectId})`,
          rationale: `已汇总 ${projectId} 候选分子 ${leadId} 的干湿实验一致性、FTO 核验与 CMC 工艺放大量化证据，提请研发负责人与 QA 复核锁定 PCC。`,
          confidenceScore: 0.93,
          citations: [leadId, projectId],
          actionPayload: { moleculeId: leadId, source: 'openbot_frontend_participate' },
          riskTier: 'gxp_human_gate',
          traceId,
        });
        if (prop.status === 201 && prop.body.proposal) {
          await knowledgeGateway.emitProposalSubmittedEvent(
            prop.body.proposal as import('./src/server/knowledgeGateway.ts').AgentProposalRecord,
          );
        }
        actionResult = prop.body;
      } else {
        res.status(400).json({
          error: 'UNSUPPORTED_BOT_ACTION',
          message: `不支持的前端机器人任务类型：${action}`,
        });
        return;
      }

      workerTelemetryRegistry.recordRuntimeReport({
        runId,
        botId,
        eventType: `FRONTEND_BOT_${action.toUpperCase()}`,
        projectId,
        traceId,
        status: 'completed',
        startedAtMs,
        elapsedMs: Math.max(120, Date.now() - startedAtMs),
        taskTitle: `前端机器人已完成任务：${action}`,
        summary: `OpenBot 前端机器人 (${botId}) 已无缝完成 ${projectId} 的 ${action} 协同闭环。`,
      });

      res.json({
        ok: true,
        runId,
        botId,
        action,
        projectId,
        traceId,
        result: actionResult,
      });
    } catch (err) {
      workerTelemetryRegistry.recordRuntimeReport({
        runId,
        botId,
        projectId,
        traceId,
        status: 'error',
        startedAtMs,
        elapsedMs: Date.now() - startedAtMs,
        summary: err instanceof Error ? err.message : String(err),
      });
      res.status(500).json({
        ok: false,
        error: 'FRONTEND_BOT_ACTION_FAILED',
        message: err instanceof Error ? err.message : String(err),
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
      molecules: workbenchStore.getState().molecules,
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

    // External CRO restricted & SMILES-redacted projection (scoped by partner + assigned pipelines)
    if (role === '外部 CRO') {
      res.json(projectStateForExternalCro(fullState, getCroPartner(req), getAllowedPipelines(req)));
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

    // 21 CFR Part 11 Hard Security Boundary: electronicSignatures is strictly APPEND-ONLY via dedicated endpoints.
    // Any attempt to add, modify, forge, or delete electronicSignatures via PUT /state is blocked with 403 + audit log.
    if (
      electronicSignatures !== undefined &&
      JSON.stringify(electronicSignatures) !== JSON.stringify(current.electronicSignatures)
    ) {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: safeDecodeHeader(req.header('X-Pipeline-Id')) || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: 'PUT /api/nexpharma/state (electronicSignatures)',
        message:
          '依据 21 CFR Part 11 电子签章不可篡改原则，禁止通过 PUT /state 覆写、伪造或删除电子签章数组；所有签章必须经由专用签章端点 (POST /signatures 与 POST /signatures/:id/cosign) 仅追加写入。',
        traceId,
      });
      res.status(403).json({
        ...blocked.body,
        error: 'ESIGNATURE_APPEND_ONLY',
      });
      return;
    }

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

    // Never overwrite electronicSignatures from PUT /state
    const saved = workbenchStore.saveState({
      molecules,
      tasks,
      annotations,
      verifiedRisks,
      tppProfiles,
      assayQcHistory,
      compoundBatches,
      dmtaRounds,
    });
    res.json(saved);
  };

  // Dedicated Append-Only 21 CFR Part 11 Primary Electronic Signature Endpoint
  const handleCreatePrimarySignature: express.RequestHandler = (req, res) => {
    const signerActor = getActor(req);
    const signerRole = getRole(req);
    const signerSubjectId = getSubjectId(req);
    const traceId = getTraceId(req);

    if (signerRole === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : 'PRJ-KRAS-G12D',
        actor: signerActor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/signatures',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (signerRole === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : 'PRJ-KRAS-G12D',
        actor: signerActor,
        role: signerRole,
        action: 'POST /api/nexpharma/signatures',
        message: 'QA 合规官不得发起一审研发签章，请仅执行独立二审复核签章 (cosign)。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const moleculeId = typeof req.body?.moleculeId === 'string' ? req.body.moleculeId.trim() : '';
    const actionType =
      req.body?.actionType === 'negative_archive' || req.body?.actionType === 'risk_waiver'
        ? req.body.actionType
        : 'pcc_lock';
    const rationale = typeof req.body?.rationale === 'string' ? req.body.rationale.trim() : '';
    const reauthPasscode =
      typeof req.body?.reauthPasscode === 'string' ? req.body.reauthPasscode : undefined;

    if (!projectId || !moleculeId || rationale.length < 4) {
      res.status(400).json({
        error: 'INVALID_SIGNATURE_PAYLOAD',
        message: '发起电子签章必须提供有效的 projectId、moleculeId 与至少 4 字的审定理由。',
      });
      return;
    }

    const reauth = authPolicyStore.verifyOrClaimSignaturePasscode(reauthPasscode, signerActor);
    if (!reauth.ok) {
      res.status(401).json(reauth);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor: signerActor,
        role: signerRole,
        targetId: moleculeId,
        traceId,
        channel: 'NexPharma-Primary-Sign',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const currentSigs = workbenchStore.getState().electronicSignatures;
    const sigId = `ESIG-${new Date().getFullYear()}-${String(currentSigs.length + 1).padStart(3, '0')}`;
    const meaning =
      actionType === 'negative_archive' ? ('淘汰归档确认' as const) : ('发起审定' as const);

    const gwRes = knowledgeGateway.recordPrimarySignature({
      spaceIdOrProjectId: projectId,
      signatureId: sigId,
      moleculeId,
      actionType,
      meaning,
      signerSubjectId,
      signerActor,
      signerRole,
      rationale,
      traceId,
    });
    if (gwRes.status !== 201) {
      res.status(gwRes.status).json(gwRes.body);
      return;
    }

    const { timestamp, signatureHash, audit } = gwRes.body as {
      timestamp: string;
      signatureHash: string;
      audit: unknown;
    };

    const newSig = {
      id: sigId,
      projectId,
      moleculeId,
      actionType,
      meaning,
      signerSubjectId,
      signerActor,
      signerRole,
      rationale,
      timestamp,
      signatureHash,
      digestType: 'hmac_sha256' as const,
      reauthenticated: true,
      status: 'pending_cosign' as const,
    };

    workbenchStore.saveState({
      electronicSignatures: [newSig, ...currentSigs],
    });
    res.status(201).json({ ok: true, signature: newSig, audit });
  };

  // 21 CFR Part 11 Dual-Approval Co-Sign (enforces Re-Auth, Subject-ID Four-Eyes 403 & Frozen 409)
  const handleCoSignSignature: express.RequestHandler = (req, res) => {
    const sigId = String(req.params.sigId || '').trim();
    const coSignNote = typeof req.body?.coSignNote === 'string' ? req.body.coSignNote.trim() : '';
    const reauthPasscode =
      typeof req.body?.reauthPasscode === 'string' ? req.body.reauthPasscode : undefined;
    const coSignerActor = getActor(req);
    const coSignerRole = getRole(req);
    const coSignerSubjectId = getSubjectId(req);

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

    // 21 CFR Part 11 §11.200: Mandatory re-authentication on every electronic co-sign ceremony
    const reauth = authPolicyStore.verifyOrClaimSignaturePasscode(reauthPasscode, coSignerActor);
    if (!reauth.ok) {
      res.status(401).json(reauth);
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
      signerSubjectId: target.signerSubjectId,
      signerActor: target.signerActor,
      coSignerSubjectId,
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
      digestType: 'hmac_sha256' as const,
      reauthenticated: true,
      coSignerSubjectId,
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

  const handleResetWorkbenchState: express.RequestHandler = (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);

    if (IS_PROD) {
      res.status(403).json({
        error: 'RESET_DISABLED_IN_PRODUCTION',
        message: '生产环境严禁重置研发业务数据与不可篡改审计链。',
      });
      return;
    }

    if (role !== '项目负责人' && role !== '研发评审负责人') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        role,
        action: 'POST /api/nexpharma/state/reset',
        message: '仅授权项目负责人/研发评审负责人可在非生产沙箱环境执行状态重置。',
        traceId,
      });
      res.status(403).json({ ...blocked.body, error: 'RESET_PRIVILEGE_REQUIRED' });
      return;
    }

    if (req.body?.confirmReset !== true) {
      res.status(400).json({
        error: 'RESET_CONFIRMATION_REQUIRED',
        message: '重置沙箱状态必须显式提交 confirmReset: true 与二次认证口令 (reauthPasscode)。',
      });
      return;
    }

    const reauthPasscode =
      typeof req.body?.reauthPasscode === 'string' ? req.body.reauthPasscode : undefined;
    const reauth = authPolicyStore.verifyOrClaimSignaturePasscode(reauthPasscode, actor);
    if (!reauth.ok) {
      res.status(401).json(reauth);
      return;
    }

    const state = workbenchStore.reset();
    knowledgeGateway.resetToSeed();
    datasetRegistryStore.reset();
    scienceEngineStore.reset();
    phase3EngineStore.reset();
    modelRegistryStore.reset();
    phase5ClinicalIpStore.reset();
    res.json({
      state,
      gateway: knowledgeGateway.getStatus(),
    });
  };

  // ==================== Phase 1: Executive R&D ROI & Data-Centric Dataset Registry ====================
  app.get('/api/nexpharma/roi-metrics', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const requestedProject =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : 'ALL';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: requestedProject !== 'ALL' ? requestedProject : 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/roi-metrics',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (requestedProject !== 'ALL' && allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: requestedProject,
        allowedPipelines,
        actor,
        role,
        targetId: requestedProject,
        traceId,
        channel: 'NexPharma-ROI-API',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const fullState = workbenchStore.getState();
    const scopedState = allowedPipelines
      ? filterStateByAllowedPipelines(fullState, allowedPipelines)
      : fullState;

    const roi = workerTelemetryRegistry.buildExecutiveRoiSnapshot({
      projectId: requestedProject,
      projects: scopedState.projects,
      molecules: scopedState.molecules,
      dmtaRounds: scopedState.dmtaRounds,
      tasks: scopedState.tasks,
      proposals: knowledgeGateway.listAgentProposals({ allowedPipelines }),
      ai4sJobs: knowledgeGateway.listAi4sJobs({ allowedPipelines }),
      croHandoffs: knowledgeGateway.listCroHandoffs({ allowedPipelines }),
      auditChain: knowledgeGateway.listAuditEvents().events,
    });
    res.json(roi);
  });

  app.get('/api/nexpharma/datasets', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/datasets',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (projectId && allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-Datasets-API',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const state = workbenchStore.getState();
    const snapshots = datasetRegistryStore
      .listSnapshots({
        projectId,
        molecules: state.molecules,
        rounds: state.dmtaRounds,
      })
      .filter((s) => !allowedPipelines || allowedPipelines.includes(s.projectId));

    res.json({ ok: true, snapshots });
  });

  app.post('/api/nexpharma/datasets', (req, res) => {
    const actor = getActor(req);
    const role = getRole(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/datasets',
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
        action: 'POST /api/nexpharma/datasets',
        message: 'QA 合规官处于只读职责分离模式，禁止创建或冻结科学训练数据集快照。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!projectId || !label) {
      res.status(400).json({
        error: 'INVALID_DATASET_PAYLOAD',
        message: 'projectId 与数据集快照名称（label）为必填项。',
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
        targetId: projectId,
        traceId,
        channel: 'NexPharma-Datasets-Write',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const snapshot = datasetRegistryStore.createSnapshot({
      projectId,
      label,
      modelVersion:
        typeof req.body?.modelVersion === 'string' ? req.body.modelVersion.trim() : undefined,
      notes: typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined,
      includeSyntheticTier: req.body?.includeSyntheticTier !== false,
      includeExternalTier: req.body?.includeExternalTier !== false,
      physicsIngestedCount: scienceEngineStore
        .listSyntheticBatches(projectId)
        .filter((batch) => batch.status === 'ingested')
        .reduce((sum, batch) => sum + batch.passedQcCount, 0),
      externalIngestedCount: scienceEngineStore
        .listExternalJobs(projectId)
        .filter((job) => job.status === 'ingested')
        .reduce((sum, job) => sum + job.qualityPassedCount, 0),
      createdBy: actor,
      molecules: state.molecules,
      rounds: state.dmtaRounds,
    });

    const audit = knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `科学数据集冻结快照 ${snapshot.datasetId} (${snapshot.version}) · ${snapshot.label}`,
      content: `冻结科学数据集快照 ${snapshot.datasetId}（${snapshot.version} · 共 ${snapshot.totalSamples} 条样本：湿实验 ${snapshot.sourceBreakdown.wetGoldCount} / 物理合成 ${snapshot.sourceBreakdown.physicsSyntheticCount} / 外部清洗 ${snapshot.sourceBreakdown.externalCuratedCount} · SHA256=${snapshot.sha256.slice(0, 12)} · Scaffold-Split RMSE=${snapshot.benchmark.potencyRmse} · R²=${snapshot.benchmark.rSquared}）`,
      moleculeIds: state.molecules
        .filter((m) => m.projectId === projectId)
        .slice(0, 8)
        .map((m) => m.id),
      snapshotRef: `${snapshot.datasetId} · ${snapshot.version}`,
      actor,
      role,
      traceId,
      signatureMeaning: '科学数据集版本冻结与模型评测基准锁定',
    });

    res.status(201).json({ ok: true, snapshot, audit: audit.body });
  });

  app.get('/api/nexpharma/datasets/:datasetId/bias-report', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const datasetId = String(req.params.datasetId || '').trim();

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `GET /api/nexpharma/datasets/${datasetId}/bias-report`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const state = workbenchStore.getState();
    const report = datasetRegistryStore.getBiasReport({
      datasetId,
      molecules: state.molecules,
      rounds: state.dmtaRounds,
    });
    if (!report) {
      res.status(404).json({ error: 'DATASET_NOT_FOUND', message: `未找到数据集 ${datasetId}` });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: report.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: datasetId,
        traceId,
        channel: 'NexPharma-Dataset-Bias',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    res.json({ ok: true, report });
  });

  // ==================== Phase 2: AI Target Discovery, Physics Synthetic Data & External ETL ====================
  app.get('/api/nexpharma/targets', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/targets',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    res.json({ ok: true, targets: scienceEngineStore.listTargets() });
  });

  app.post('/api/nexpharma/targets/:targetId/initiate-pipeline', async (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const targetId = String(req.params.targetId || '').trim();

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/targets/${targetId}/initiate-pipeline`,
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
        action: `从靶点 ${targetId} 发起新管线立项`,
        targetId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const target = scienceEngineStore.getTargetById(targetId);
    if (!target) {
      res.status(404).json({ error: 'TARGET_NOT_FOUND', message: `未找到靶点评估条目 ${targetId}` });
      return;
    }

    const projectId = `PRJ-${target.targetId.replace(/^TGT-/, '').toUpperCase()}`;
    const projRes = workbenchStore.createProject(
      {
        id: projectId,
        code: projectId,
        name: `${target.geneSymbol} ${target.recommendedModality === 'adc' ? '定点偶联 ADC' : target.recommendedModality === 'antibody' ? '全人源抗体' : '高选择性小分子'}研发管线`,
        target: `${target.geneSymbol} · ${target.proteinName}`,
        indication: target.primaryIndication,
        mechanism: target.mechanismSummary,
        pocketId: target.pocketOrEpitopeNote,
        leadScientist: actor,
        modalities: [target.recommendedModality],
        modelVersion:
          target.recommendedModality === 'adc' || target.recommendedModality === 'antibody'
            ? 'BioAb-Design v2.1'
            : 'BioMol-Gen v3.5',
      },
      {
        maxIc50Nm: target.recommendedMaxIc50Nm,
        updatedBy: actor,
      },
    );

    const spaceRes = await knowledgeGateway.ensureSpaceForProject({
      project: projRes.project,
      actor,
      role,
      traceId,
    });
    const seeded = workbenchStore.seedInitialRoundMoleculesForProject(
      projRes.project,
      projRes.tppProfile,
    );
    const updatedTarget = scienceEngineStore.markTargetInitiated(targetId, projRes.project.id);

    const audit = knowledgeGateway.ingestAsset({
      spaceId: projRes.project.id,
      category: 'DMTA 决策快照',
      title: `AI 靶点发现立项章程 · ${target.geneSymbol} (${projRes.project.code})`,
      content: `基于多组学靶点评估（未满足需求 ${target.unmetNeedScore} / 遗传学证据 ${target.geneticEvidenceScore} / 成药性 ${target.druggabilityScore}）正式立项 ${projRes.project.name}，推荐模态：${target.recommendedModality}，自动初始化 Round 1 候选分子 ${seeded.molecules.map((m) => m.id).join('、')}。`,
      moleculeIds: seeded.molecules.map((m) => m.id),
      snapshotRef: `CHARTER-${projRes.project.id}-R1`,
      actor,
      role,
      traceId,
      signatureMeaning: 'AI 靶点发现一键立项与 Round 1 冷启动确认',
    });

    res.status(201).json({
      ok: true,
      target: updatedTarget,
      project: projRes.project,
      tppProfile: projRes.tppProfile,
      molecules: seeded.molecules,
      space: spaceRes,
      state: workbenchStore.getState(),
      audit: audit.body,
    });
  });

  app.get('/api/nexpharma/synthetic-data', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/synthetic-data',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (projectId && allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-SyntheticData-Read',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    res.json({ ok: true, batches: scienceEngineStore.listSyntheticBatches(projectId) });
  });

  app.post('/api/nexpharma/synthetic-data/generate', async (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const methodRaw = typeof req.body?.method === 'string' ? req.body.method.trim() : '';
    const targetBiasGap =
      typeof req.body?.targetBiasGap === 'string' ? req.body.targetBiasGap.trim() : '';
    const requestedCount = Number(req.body?.requestedCount ?? 50);
    const confidenceThreshold = Number(req.body?.confidenceThreshold ?? 0.8);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/synthetic-data/generate',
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
        action: '触发物理模拟合成数据批量生成',
        targetId: projectId || 'synthetic-data',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    if (!projectId || !(methodRaw in PHYSICS_METHOD_META) || !Number.isFinite(requestedCount)) {
      res.status(400).json({
        error: 'INVALID_SYNTHETIC_PAYLOAD',
        message: '请提供合法的管线编号、物理模拟方法与生成数量（10~500）。',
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
        targetId: projectId,
        traceId,
        channel: 'NexPharma-SyntheticData-Write',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const existingDatasets = datasetRegistryStore.listSnapshots({
      projectId,
      molecules: state.molecules,
      rounds: state.dmtaRounds,
    });
    let batch = scienceEngineStore.generateSyntheticBatch({
      projectId,
      method: methodRaw as keyof typeof PHYSICS_METHOD_META,
      targetBiasGap,
      requestedCount,
      confidenceThreshold: Number.isFinite(confidenceThreshold) ? confidenceThreshold : 0.8,
      createdBy: actor,
      linkedDatasetId: existingDatasets[0]?.datasetId ?? null,
    });
    const computeGateway = process.env.AI4S_MODEL_GATEWAY_URL?.trim();
    if (computeGateway) {
      try {
        const molecules = state.molecules
          .filter((mol) => mol.projectId === projectId)
          .slice(0, batch.requestedCount);
        const gatewayRes = await fetch(`${computeGateway}/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Trace-Id': traceId ?? '' },
          body: JSON.stringify({
            jobId: batch.batchId,
            projectId,
            taskType: methodRaw,
            moleculeIds: molecules.map((mol) => mol.id),
            smilesList: molecules.map((mol) => ({ id: mol.id, smiles: mol.smilesOrSeq })),
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (gatewayRes.ok) {
          const payload = (await gatewayRes.json().catch(() => ({}))) as {
            records?: Array<{ moleculeId: string; deltaG: number; rmsdAngstrom: number; confidence: number }>;
          };
          if (Array.isArray(payload.records)) {
            const ingested = scienceEngineStore.ingestSyntheticRecords({
              batchId: batch.batchId,
              records: payload.records,
            });
            if (ingested) batch = ingested;
          }
        }
      } catch {
        // Stay queued. Do not invent RMSD or ΔG.
      }
    }
    const updatedDataset =
      batch.status === 'ingested' && batch.passedQcCount > 0
        ? datasetRegistryStore.augmentTierCounts({
            projectId,
            syntheticDelta: batch.passedQcCount,
            molecules: state.molecules,
            rounds: state.dmtaRounds,
          })
        : null;

    const audit = knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title:
        batch.status === 'ingested'
          ? `物理计算结果入库 ${batch.batchId} · ${batch.methodLabel}`
          : `物理计算作业排队 ${batch.batchId} · ${batch.methodLabel}`,
      content: batch.notes,
      moleculeIds: state.molecules
        .filter((m) => m.projectId === projectId)
        .slice(0, 6)
        .map((m) => m.id),
      snapshotRef: batch.batchId,
      actor,
      role,
      traceId,
      signatureMeaning:
        batch.status === 'ingested'
          ? '物理计算逐分子结果通过置信度门控并入库'
          : '物理计算作业已排队，尚无逐分子结果',
    });

    res.status(batch.status === 'ingested' ? 201 : 202).json({
      ok: true,
      batch,
      updatedDataset,
      audit: audit.body,
    });
  });

  app.get('/api/nexpharma/external-ingestion', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/external-ingestion',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (projectId && allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-ExternalETL-Read',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    res.json({ ok: true, jobs: scienceEngineStore.listExternalJobs(projectId) });
  });

  app.post('/api/nexpharma/external-ingestion/run', async (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const sourceRaw = typeof req.body?.source === 'string' ? req.body.source.trim() : '';
    const queryTopic = typeof req.body?.queryTopic === 'string' ? req.body.queryTopic.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/external-ingestion/run',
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
        action: '执行外部科学数据库清洗入库任务',
        targetId: projectId || 'external-etl',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    if (!projectId || !(sourceRaw in EXTERNAL_SOURCE_META) || !queryTopic) {
      res.status(400).json({
        error: 'INVALID_EXTERNAL_ETL_PAYLOAD',
        message: '请提供合法的管线编号、外部数据源（ChEMBL/PubMed/PatSnap/BindingDB）与检索主题。',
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
        targetId: projectId,
        traceId,
        channel: 'NexPharma-ExternalETL-Write',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const existingDatasets = datasetRegistryStore.listSnapshots({
      projectId,
      molecules: state.molecules,
      rounds: state.dmtaRounds,
    });
    let job = scienceEngineStore.runExternalIngestion({
      projectId,
      source: sourceRaw as keyof typeof EXTERNAL_SOURCE_META,
      queryTopic,
      createdBy: actor,
      linkedDatasetId: existingDatasets[0]?.datasetId ?? null,
    });
    const externalGateway = process.env.EXTERNAL_DATA_GATEWAY_URL?.trim();
    if (externalGateway) {
      try {
        const gatewayRes = await fetch(`${externalGateway}/queries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Trace-Id': traceId ?? '' },
          body: JSON.stringify({
            jobId: job.jobId,
            projectId,
            source: sourceRaw,
            queryTopic,
            limit: 200,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (gatewayRes.ok) {
          const payload = (await gatewayRes.json().catch(() => ({}))) as {
            records?: Array<{
              compoundId: string;
              smiles?: string;
              activityNm?: number;
              sourceRecordId: string;
            }>;
          };
          if (Array.isArray(payload.records)) {
            const ingested = scienceEngineStore.ingestExternalRecords({
              jobId: job.jobId,
              records: payload.records,
            });
            if (ingested) job = ingested;
          }
        }
      } catch {
        // Stay queued. Do not invent fetch counts.
      }
    }
    const updatedDataset =
      job.status === 'ingested' && job.qualityPassedCount > 0
        ? datasetRegistryStore.augmentTierCounts({
            projectId,
            externalDelta: job.qualityPassedCount,
            molecules: state.molecules,
            rounds: state.dmtaRounds,
          })
        : null;

    const audit = knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: '专利 FTO',
      title:
        job.status === 'ingested'
          ? `外部科学数据入库 ${job.jobId} · ${job.sourceLabel}`
          : `外部数据作业排队 ${job.jobId} · ${job.sourceLabel}`,
      content: job.highlights.join(' '),
      moleculeIds: state.molecules
        .filter((m) => m.projectId === projectId)
        .slice(0, 6)
        .map((m) => m.id),
      snapshotRef: job.jobId,
      actor,
      role,
      traceId,
      signatureMeaning:
        job.status === 'ingested'
          ? '外部数据网关记录已去重并入库'
          : '外部数据作业已排队，尚无化合物记录',
    });

    res.status(job.status === 'ingested' ? 201 : 202).json({
      ok: true,
      job,
      updatedDataset,
      audit: audit.body,
    });
  });

  // ==================== Phase 3: Self-Driving Lab (SDL) & Preclinical Translational / IND CTD ====================
  app.get('/api/nexpharma/autolab/runs', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/autolab/runs',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-AutoLab',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const runs = phase3EngineStore.listAutoLabRuns(projectId);
    res.json({ ok: true, runs });
  });

  app.post('/api/nexpharma/autolab/runs', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/autolab/runs',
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
        action: 'POST /api/nexpharma/autolab/runs',
        message: 'QA 合规官处于只读审计职责分离模式，禁止派发自主实验室高通量运行批次。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const workcellRaw =
      typeof req.body?.workcell === 'string' ? req.body.workcell.trim() : '';
    const protocolCode =
      typeof req.body?.protocolCode === 'string' ? req.body.protocolCode.trim() : undefined;
    const rawMoleculeIds = Array.isArray(req.body?.moleculeIds)
      ? req.body.moleculeIds.filter(
          (id: unknown): id is string => typeof id === 'string' && id.trim().length > 0,
        )
      : [];

    if (
      !projectId ||
      !(workcellRaw in AUTOLAB_WORKCELL_META) ||
      rawMoleculeIds.length === 0
    ) {
      res.status(400).json({
        error: 'INVALID_AUTOLAB_REQUEST',
        message: '请选择有效的研发管线、自动化实验工作站及至少 1 个候选分子。',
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
        targetId: projectId,
        traceId,
        channel: 'NexPharma-AutoLab',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const matchedMols = state.molecules.filter(
      (m) => m.projectId === projectId && rawMoleculeIds.includes(m.id),
    );
    if (matchedMols.length === 0) {
      res.status(400).json({
        error: 'NO_MATCHING_MOLECULES',
        message: '所选候选分子不属于当前管线或不存在。',
      });
      return;
    }

    const run = phase3EngineStore.submitAutoLabRun({
      projectId,
      workcell: workcellRaw as keyof typeof AUTOLAB_WORKCELL_META,
      protocolCode,
      molecules: matchedMols,
      createdBy: actor,
    });

    const audit = knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'CRO 实验报告',
      title: `自主实验室批次执行完成 ${run.runId} · ${run.workcellLabel}`,
      content: `${run.summary}（板条码 ${run.plateBarcode}，平均收率 ${run.meanYieldPct}%，平均纯度 ${run.meanPurityPct}%）`,
      moleculeIds: run.moleculeIds,
      snapshotRef: run.runId,
      actor,
      role,
      traceId,
      signatureMeaning: '自主实验室高通量批次执行与板间质控确认',
    });

    res.status(201).json({ ok: true, run, audit: audit.body });
  });

  app.post('/api/nexpharma/autolab/runs/:runId/ingest', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const runId = String(req.params.runId || '').trim();
    const existingRun = phase3EngineStore.getAutoLabRunById(runId);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: existingRun?.projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/autolab/runs/${runId}/ingest`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: existingRun?.projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/nexpharma/autolab/runs/${runId}/ingest`,
        message: 'QA 合规官处于只读审计职责分离模式，禁止触发自动化湿实验回流写入。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!existingRun) {
      res.status(404).json({ error: 'RUN_NOT_FOUND', message: '未找到对应的自主实验室运行批次。' });
      return;
    }
    if (existingRun.status === 'ingested') {
      res.status(409).json({ error: 'ALREADY_INGESTED', message: '该自主实验室批次已回流至金标准数据集，禁止重复入库。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: existingRun.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: runId,
        traceId,
        channel: 'NexPharma-AutoLab',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(existingRun.projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: existingRun.projectId,
        actor,
        role,
        targetId: runId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const passedWells = existingRun.wellResults.filter((w) => w.qcPassed);
    const wellByMol = new Map(passedWells.map((w) => [w.moleculeId, w]));
    const currentState = workbenchStore.getState();
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const runProvenance = existingRun.provenance ?? 'simulated';
    const isSimulatedRun = runProvenance === 'simulated';
    const updatedMolecules = currentState.molecules.map((mol) => {
      const well = wellByMol.get(mol.id);
      if (!well || mol.projectId !== existingRun.projectId) return mol;
      const nextDryWet = mol.dryWetMetrics.map((m) =>
        m.key === 'ic50' ||
        m.key === 'biochem_ic50' ||
        (existingRun.workcell === 'microplate_cell_assay' && m.key === 'cell_ic50')
          ? {
              ...m,
              wetMeasured: well.measuredIc50Nm,
              wetProvenance: runProvenance,
              assaySource: isSimulatedRun
                ? `[沙箱演练模拟 · 不可申报] AutoLab ${existingRun.runId} · ${existingRun.plateBarcode} (${well.wellPosition})`
                : `AutoLab ${existingRun.runId} · ${existingRun.plateBarcode} (${well.wellPosition})`,
              measuredAt: nowStr,
            }
          : m,
      );
      return {
        ...mol,
        ic50WetNm: well.measuredIc50Nm,
        ic50WetProvenance: runProvenance,
        dryWetMetrics: nextDryWet,
        wetLabStatusLabel: isSimulatedRun
          ? `沙箱模拟回流 (${existingRun.runId} · 非实测，禁止用于 IND 申报)`
          : `AutoLab 实测已回流 (${existingRun.runId})`,
        updatedAt: nowStr,
      };
    });

    const nextState = workbenchStore.saveState({ molecules: updatedMolecules });
    // Prevent simulated sandbox AutoLab runs from contaminating Tier-1 Gold Standard wet-lab counts
    const updatedDataset = isSimulatedRun
      ? datasetRegistryStore.augmentTierCounts({
          projectId: existingRun.projectId,
          syntheticDelta: Math.max(1, passedWells.length * 4),
          molecules: nextState.molecules,
          rounds: nextState.dmtaRounds,
        })
      : datasetRegistryStore.augmentTierCounts({
          projectId: existingRun.projectId,
          wetGoldDelta: Math.max(1, passedWells.length * 4),
          molecules: nextState.molecules,
          rounds: nextState.dmtaRounds,
        });

    const updatedRun = phase3EngineStore.markAutoLabRunIngested(
      runId,
      updatedDataset?.datasetId ?? null,
    );

    const audit = knowledgeGateway.ingestAsset({
      spaceId: existingRun.projectId,
      category: 'DMTA 决策快照',
      title: isSimulatedRun
        ? `[沙箱模拟] 自主实验室演练回流 ${existingRun.runId} → Tier-2 模拟集（已隔离 Tier-1 金标准）`
        : `自主实验室金标准回流 ${existingRun.runId} → Tier-1 数据集`,
      content: isSimulatedRun
        ? `沙箱演练批次 ${existingRun.runId}（provenance=simulated，${existingRun.plateBarcode}）共 ${passedWells.length} 个候选物已标记为 simulated 回流，未计入 Tier-1 湿实验金标准，且受 IND 申报硬门控拦截。`
        : `实测批次 ${existingRun.runId}（${existingRun.plateBarcode}，Z'=${existingRun.plateZPrime}）共 ${passedWells.length} 个 QC 通过候选物已回流同步湿实验 IC50，并向 Tier-1 金标准数据集追加 +${Math.max(1, passedWells.length * 4)} 条高置信样本。`,
      moleculeIds: passedWells.map((w) => w.moleculeId),
      snapshotRef: existingRun.runId,
      actor,
      role,
      traceId,
      signatureMeaning: isSimulatedRun
        ? '自主实验室沙箱演练模拟回流记录（非实测，不可用于 IND 放行）'
        : '自主实验室高通量湿实验结果回流至 Tier-1 金标准与 DMTA 模型确认',
    });

    res.json({
      ok: true,
      run: updatedRun,
      updatedDataset,
      state: nextState,
      audit: audit.body,
    });
  });

  app.get('/api/nexpharma/translational/ind-dossier', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
    const moleculeId =
      typeof req.query.moleculeId === 'string' ? req.query.moleculeId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/translational/ind-dossier',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: moleculeId || projectId,
        traceId,
        channel: 'NexPharma-IND-Dossier',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId) ?? state.projects[0];
    const molecule =
      state.molecules.find((m) => m.id === moleculeId && m.projectId === project.id) ??
      state.molecules.find((m) => m.projectId === project.id);

    if (!project || !molecule) {
      res.status(404).json({
        error: 'DOSSIER_TARGET_NOT_FOUND',
        message: '未找到对应的研发管线或候选分子。',
      });
      return;
    }

    const auditSnap = knowledgeGateway.listAuditEvents(project.id);
    const dossier = phase3EngineStore.buildTranslationalIndDossier({
      project,
      molecule,
      compoundBatches: state.compoundBatches,
      electronicSignatures: state.electronicSignatures,
      autoLabRuns: phase3EngineStore.listAutoLabRuns(project.id),
      auditEventCount: auditSnap.events.length,
    });

    res.json({ ok: true, dossier });
  });

  app.post('/api/nexpharma/translational/ind-dossier/signoff', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const moleculeId =
      typeof req.body?.moleculeId === 'string' ? req.body.moleculeId.trim() : '';
    const moduleCodeRaw =
      typeof req.body?.moduleCode === 'string' ? req.body.moduleCode.trim() : '';
    const decisionRaw =
      typeof req.body?.decision === 'string' ? req.body.decision.trim() : '';
    const comment =
      typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/translational/ind-dossier/signoff',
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
        action: 'POST /api/nexpharma/translational/ind-dossier/signoff',
        message: 'QA 合规官处于只读审计职责分离模式，请通过独立 QA 复核签核台执行二审。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (
      !projectId ||
      !moleculeId ||
      !isValidIndModuleCode(moduleCodeRaw) ||
      (decisionRaw !== 'approved' && decisionRaw !== 'revision_requested') ||
      comment.length < 4
    ) {
      res.status(400).json({
        error: 'INVALID_IND_SIGNOFF',
        message: '请提供有效的 CTD 模块编号、审核结论与至少 4 字的科学审核意见。',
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
        targetId: moleculeId,
        traceId,
        channel: 'NexPharma-IND-Dossier',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: moleculeId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId);
    const molecule = state.molecules.find(
      (m) => m.id === moleculeId && m.projectId === projectId,
    );
    if (!project || !molecule) {
      res.status(404).json({ error: 'DOSSIER_TARGET_NOT_FOUND', message: '未找到对应候选分子。' });
      return;
    }

    // Hard Scientific Integrity Gate: block IND 'approved' signoff whenever simulated data or missing measured wet-lab data is detected
    const preCheckAudit = knowledgeGateway.listAuditEvents(project.id);
    const preCheckDossier = phase3EngineStore.buildTranslationalIndDossier({
      project,
      molecule,
      compoundBatches: state.compoundBatches,
      electronicSignatures: state.electronicSignatures,
      autoLabRuns: phase3EngineStore.listAutoLabRuns(project.id),
      auditEventCount: preCheckAudit.events.length,
    });
    if (decisionRaw === 'approved' && preCheckDossier.indSubmissionBlocked) {
      res.status(422).json({
        ok: false,
        error: 'SIMULATED_DATA_BLOCKED_FOR_IND',
        message: `IND 申报硬门控拦截：候选物 ${molecule.id} 含模拟/未实测数据，禁止签核通过。请先导入真实 CRO/LIMS 实测数据，或选择「退回补齐缺口」。`,
        blockReasons: preCheckDossier.indBlockReasons ?? [],
        dossier: preCheckDossier,
      });
      return;
    }

    const signoff = phase3EngineStore.recordIndModuleSignoff({
      projectId,
      moleculeId,
      moduleCode: moduleCodeRaw,
      decision: decisionRaw,
      comment,
      signedBy: actor,
      signedRole: role,
    });

    const audit = knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `IND CTD 模块核查签核 ${signoff.signoffId} · ${moduleCodeRaw} (${moleculeId})`,
      content: `结论：${decisionRaw === 'approved' ? '技术就绪通过' : '退回补齐缺口'} · 审核意见：「${comment}」 · SHA-256: ${signoff.sha256.slice(0, 16)}`,
      moleculeIds: [moleculeId],
      snapshotRef: signoff.signoffId,
      actor,
      role,
      traceId,
      signatureMeaning: `IND/CTD 模块 ${moduleCodeRaw} 申报就绪度复核签核`,
    });

    const auditSnap = knowledgeGateway.listAuditEvents(project.id);
    const dossier = phase3EngineStore.buildTranslationalIndDossier({
      project,
      molecule,
      compoundBatches: state.compoundBatches,
      electronicSignatures: state.electronicSignatures,
      autoLabRuns: phase3EngineStore.listAutoLabRuns(project.id),
      auditEventCount: auditSnap.events.length,
    });

    res.status(201).json({ ok: true, signoff, dossier, audit: audit.body });
  });

  // ==================== Phase 4: AI4S Model Registry, Benchmark & Champion-Challenger Promotion ====================
  app.get('/api/nexpharma/models', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/models',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-ModelRegistry',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const models = modelRegistryStore.listModels(projectId);
    res.json({ ok: true, models });
  });

  app.post('/api/nexpharma/models/evaluate', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const taskDomainRaw =
      typeof req.body?.taskDomain === 'string' ? req.body.taskDomain.trim() : '';
    const name =
      typeof req.body?.name === 'string' ? req.body.name.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/models/evaluate',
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
        action: 'POST /api/nexpharma/models/evaluate',
        message: 'QA 合规官处于只读审计职责分离模式，禁止注册或触发新模型盲测评测。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!projectId || !isValidModelTaskDomain(taskDomainRaw)) {
      res.status(400).json({
        error: 'INVALID_MODEL_EVAL_REQUEST',
        message: '请提供有效的研发管线 ID 与 AI4S 模型任务域。',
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
        targetId: projectId,
        traceId,
        channel: 'NexPharma-ModelRegistry',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId);
    const snapshots = datasetRegistryStore.listSnapshots({
      projectId,
      molecules: state.molecules,
      rounds: state.dmtaRounds,
    });
    const latestDataset = snapshots[0] ?? null;
    const modalityScope =
      project?.modalities[0] ?? MODEL_TASK_META[taskDomainRaw].defaultModality;

    const model = modelRegistryStore.registerAndEvaluateModel({
      projectId,
      name: name || `${project?.code || projectId} · ${MODEL_TASK_META[taskDomainRaw].label}`,
      taskDomain: taskDomainRaw,
      modalityScope,
      dataset: latestDataset,
      createdBy: actor,
    });

    const audit = knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `AI4S 候选模型盲测评测 ${model.modelId} (${model.version})`,
      content: `基于数据集 ${model.trainingDatasetId}（${model.sampleCount} 样本，SHA ${model.trainingDatasetSha256.slice(0, 12)}）完成 Scaffold-Split R²=${model.evalMetrics.scaffoldSplitR2}、Temporal RMSE=${model.evalMetrics.temporalSplitRmse}、ECE=${model.evalMetrics.eceCalibrationError} 评测。${model.gateSummary}`,
      moleculeIds: state.molecules
        .filter((m) => m.projectId === projectId)
        .slice(0, 4)
        .map((m) => m.id),
      snapshotRef: model.modelId,
      actor,
      role,
      traceId,
      signatureMeaning: 'AI4S Challenger 模型离线盲测与准入门控评估存证',
    });

    res.status(201).json({ ok: true, model, audit: audit.body });
  });

  app.post('/api/nexpharma/potency/retrain', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    if (!projectId) {
      res.status(400).json({ error: 'PROJECT_REQUIRED', message: '请提供 projectId。' });
      return;
    }
    if (role === '外部 CRO' || role === 'QA 合规官' || role === 'unauthenticated') {
      res.status(403).json({
        error: 'RETRAIN_FORBIDDEN',
        message: '当前身份不能提交活性模型重训。',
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
        targetId: projectId,
        traceId: getTraceId(req),
        channel: 'NexPharma-PotencyRetrain',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }
    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId: getTraceId(req),
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const molecules = workbenchStore.getState().molecules.filter((m) => m.projectId === projectId);
    const decision = decidePotencyRetrain(molecules);
    if (decision.action === 'assay_gap') {
      res.status(422).json({
        ok: false,
        error: 'ASSAY_GAP',
        action: decision.action,
        pairedCount: decision.pairedCount,
        rSquared: decision.rSquared,
        message: decision.message,
      });
      return;
    }
    if (decision.action === 'skipped_insufficient_labels') {
      res.status(202).json({
        ok: true,
        action: decision.action,
        measuredCount: decision.measuredCount,
        assayCandidateIds: decision.assayCandidateIds,
        message: decision.message,
      });
      return;
    }
    const gatewayConnected = Boolean(process.env.AI4S_MODEL_GATEWAY_URL?.trim());
    const job = potencyJobStore.enqueue({
      jobId: `POT-${Date.now().toString(36).toUpperCase()}`,
      projectId,
      status: 'queued',
      datasetSha256: decision.datasetSha256,
      measuredCount: decision.measuredCount,
      gatewayConnected,
      createdBy: actor,
      createdAt: new Date().toISOString(),
    });
    res.status(202).json({
      ok: true,
      action: 'queue',
      job,
      message: gatewayConnected
        ? '计算网关已配置。作业保持排队，直到网关回传留出集指标。'
        : '计算网关未连接。作业保持排队，不会生成 Champion，也不会改写预测值。',
    });
  });

  app.post('/api/nexpharma/potency/jobs/:jobId/result', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const jobId = String(req.params.jobId || '').trim();
    const job = potencyJobStore.getJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'JOB_NOT_FOUND', message: '未找到重训作业。' });
      return;
    }
    if (role !== '项目负责人' && role !== '研发评审负责人') {
      res.status(403).json({
        error: 'HOLDOUT_RESULT_FORBIDDEN',
        message: '只有项目负责人或研发评审负责人可以回放计算网关的留出集结果。',
      });
      return;
    }
    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: job.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: jobId,
        traceId: getTraceId(req),
        channel: 'NexPharma-PotencyRetrain',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }
    const frozenCheck = knowledgeGateway.isSpaceFrozen(job.projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: job.projectId,
        actor,
        role,
        targetId: jobId,
        traceId: getTraceId(req),
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const holdout = req.body?.holdout as Partial<HoldoutMetrics> | undefined;
    const scaffoldSplitR2 = Number(holdout?.scaffoldSplitR2);
    const temporalSplitRmse = Number(holdout?.temporalSplitRmse);
    const eceCalibrationError = Number(holdout?.eceCalibrationError);
    if (![scaffoldSplitR2, temporalSplitRmse, eceCalibrationError].every((n) => Number.isFinite(n))) {
      res.status(400).json({
        error: 'HOLDOUT_REQUIRED',
        message: '回放结果必须包含留出集 scaffoldSplitR2、temporalSplitRmse、eceCalibrationError。',
      });
      return;
    }
    const scores = Array.isArray(req.body?.scores)
      ? req.body.scores
          .filter(
            (row: unknown): row is { moleculeId: string; ic50PredNm: number; scoreUncertainty: number } =>
              !!row &&
              typeof row === 'object' &&
              typeof (row as { moleculeId?: unknown }).moleculeId === 'string' &&
              typeof (row as { ic50PredNm?: unknown }).ic50PredNm === 'number' &&
              typeof (row as { scoreUncertainty?: unknown }).scoreUncertainty === 'number',
          )
          .map((row: { moleculeId: string; ic50PredNm: number; scoreUncertainty: number }) => ({
            moleculeId: row.moleculeId,
            ic50PredNm: row.ic50PredNm,
            scoreUncertainty: row.scoreUncertainty,
          }))
      : [];
    const record = modelRegistryStore.registerHoldoutChallenger({
      projectId: job.projectId,
      name: `活性模型留出集 Challenger · ${job.jobId}`,
      taskDomain: 'potency_selectivity',
      datasetId: `DS-${job.jobId}`,
      datasetSha256: job.datasetSha256,
      sampleCount: job.measuredCount,
      metrics: toEvalMetrics({ scaffoldSplitR2, temporalSplitRmse, eceCalibrationError }),
      createdBy: actor,
    });
    potencyJobStore.markRegistered(job.jobId, {
      modelId: record.modelId,
      gatePassed: record.gatePassed,
    });
    if (record.gatePassed) {
      potencyJobStore.stageScores({
        modelId: record.modelId,
        projectId: job.projectId,
        holdoutRmse: temporalSplitRmse,
        measuredCount: job.measuredCount,
        scores,
      });
    }
    res.status(201).json({
      ok: true,
      gatePassed: record.gatePassed,
      model: record,
      message: record.gatePassed
        ? '留出集过线。预测值要等项目负责人晋升 Champion 之后才重算。'
        : '留出集未过发布门控。Challenger 不能晋升，分子预测值保持不变。',
    });
  });

  app.post('/api/nexpharma/models/:modelId/promote', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const modelId = String(req.params.modelId || '').trim();
    const existing = modelRegistryStore.getModelById(modelId);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/models/${modelId}/promote`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/nexpharma/models/${modelId}/promote`,
        message: 'QA 合规官处于只读审计职责分离模式，禁止执行模型生产晋升切换。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!existing) {
      res.status(404).json({ error: 'MODEL_NOT_FOUND', message: '未找到对应的模型注册记录。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: existing.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: modelId,
        traceId,
        channel: 'NexPharma-ModelRegistry',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(existing.projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: existing.projectId,
        actor,
        role,
        targetId: modelId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const promotedRes = modelRegistryStore.promoteChallengerToChampion({
      modelId,
      promotedBy: `${actor} (${role})`,
    });
    if (!promotedRes.ok) {
      res.status(promotedRes.status).json({
        error: promotedRes.error,
        message: promotedRes.message,
      });
      return;
    }

    const pendingScores = potencyJobStore.takePending(promotedRes.promoted.modelId);
    if (pendingScores && pendingScores.projectId === existing.projectId) {
      const current = workbenchStore.getState();
      const scored = applyChampionScores({
        molecules: current.molecules,
        projectId: pendingScores.projectId,
        scores: pendingScores.scores,
        modelVersion: promotedRes.promoted.version,
      });
      if (scored.updatedIds.length > 0) {
        const dmtaRounds = appendChampionRound({
          rounds: current.dmtaRounds,
          projectId: pendingScores.projectId,
          modelVersion: promotedRes.promoted.version,
          holdoutRmse: pendingScores.holdoutRmse,
          measuredCount: pendingScores.measuredCount,
          actor,
        });
        workbenchStore.saveState({ molecules: scored.molecules, dmtaRounds });
      }
    }

    const audit = knowledgeGateway.ingestAsset({
      spaceId: existing.projectId,
      category: 'DMTA 决策快照',
      title: `模型灰度晋升生产 Champion · ${promotedRes.promoted.modelId} (${promotedRes.promoted.version})`,
      content: `已批准将 ${promotedRes.promoted.name} 晋升为生产 Champion（原 Champion ${promotedRes.archivedChampionId || '无'} 已归档）；模型指纹 SHA-256: ${promotedRes.promoted.sha256.slice(0, 16)}。`,
      moleculeIds: workbenchStore
        .getState()
        .molecules.filter((m) => m.projectId === existing.projectId)
        .slice(0, 4)
        .map((m) => m.id),
      snapshotRef: promotedRes.promoted.modelId,
      actor,
      role,
      traceId,
      signatureMeaning: 'AI4S 模型生产版本准入与 Champion 切换审批确认',
    });

    res.json({
      ok: true,
      model: promotedRes.promoted,
      archivedChampionId: promotedRes.archivedChampionId,
      models: modelRegistryStore.listModels(existing.projectId),
      audit: audit.body,
    });
  });

  // ==================== Phase 5: Global Patent FTO, Competitive Landscape & Phase I/II Clinical Trial Simulator ====================
  app.get('/api/nexpharma/fto', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : 'PRJ-KRAS-G12D';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId,
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/fto',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-IP-FTO',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId) ?? state.projects[0];
    if (!project) {
      res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '未找到指定研发管线。' });
      return;
    }

    const landscape = phase5ClinicalIpStore.getIpLandscape(project);
    res.json({ ok: true, projectId: project.id, ...landscape });
  });

  app.post('/api/nexpharma/fto/screen', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const moleculeId =
      typeof req.body?.moleculeId === 'string' ? req.body.moleculeId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/fto/screen',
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
        action: 'POST /api/nexpharma/fto/screen',
        message: 'QA 合规官处于只读职责分离模式，禁止执行新专利 FTO 检索写入操作。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!projectId || !moleculeId) {
      res.status(400).json({
        error: 'INVALID_FTO_SCREEN_REQUEST',
        message: '请提供有效的研发管线 ID 与候选分子/序列 ID。',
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
        targetId: moleculeId,
        traceId,
        channel: 'NexPharma-IP-FTO',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: moleculeId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId);
    const molecule = state.molecules.find(
      (m) => m.projectId === projectId && m.id === moleculeId,
    );
    if (!project || !molecule) {
      res.status(404).json({
        error: 'MOLECULE_NOT_FOUND',
        message: '未找到对应的研发管线或候选实体。',
      });
      return;
    }

    const record = phase5ClinicalIpStore.screenCandidateFto({
      project,
      molecule,
      actor: `${actor} (${role})`,
    });

    const audit = knowledgeGateway.ingestAsset({
      spaceId: project.id,
      category: '专利 FTO',
      title: `实时 FTO 专利侵权检索 · ${molecule.id} (${record.overlapScorePct}% 重叠度)`,
      content: `${record.title}；权利要求关注点：${record.claimFocus}；规避建议：${record.designAroundStrategy}（SHA-256: ${record.sha256.slice(0, 16)}）。`,
      moleculeIds: [molecule.id],
      snapshotRef: record.patentId,
      actor,
      role,
      traceId,
      signatureMeaning: '候选分子专利新颖性与 FTO 侵权预警检索存证',
    });

    const landscape = phase5ClinicalIpStore.getIpLandscape(project);
    res.status(201).json({ ok: true, record, ...landscape, audit: audit.body });
  });

  app.post('/api/nexpharma/fto/:patentId/mitigate', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const patentId = String(req.params.patentId || '').trim();
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const existing = phase5ClinicalIpStore.getPatentById(patentId);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/fto/${patentId}/mitigate`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/nexpharma/fto/${patentId}/mitigate`,
        message: 'QA 合规官处于只读职责分离模式，禁止核销或修改 FTO 专利规避状态。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!existing) {
      res.status(404).json({ error: 'PATENT_NOT_FOUND', message: '未找到对应的专利 FTO 记录。' });
      return;
    }
    if (note.length < 4) {
      res.status(400).json({
        error: 'INVALID_MITIGATION_NOTE',
        message: '请填写至少 4 字的规避设计确认或专利律师意见说明。',
      });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: existing.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: patentId,
        traceId,
        channel: 'NexPharma-IP-FTO',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(existing.projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: existing.projectId,
        actor,
        role,
        targetId: patentId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const mitigatedRes = phase5ClinicalIpStore.mitigatePatentRisk({
      patentId,
      note,
      actor: `${actor} (${role})`,
    });
    if (!mitigatedRes.ok) {
      res.status(mitigatedRes.status).json({
        error: mitigatedRes.error,
        message: mitigatedRes.message,
      });
      return;
    }

    const audit = knowledgeGateway.ingestAsset({
      spaceId: existing.projectId,
      category: '专利 FTO',
      title: `FTO 规避设计与法务意见确认 · ${mitigatedRes.patent.patentNumber}`,
      content: `已确认规避设计并核销 FTO 风险（专利 ${mitigatedRes.patent.patentNumber}）：${note}（SHA-256: ${mitigatedRes.patent.sha256.slice(0, 16)}）。`,
      moleculeIds: existing.screenedMoleculeId ? [existing.screenedMoleculeId] : [],
      snapshotRef: patentId,
      actor,
      role,
      traceId,
      signatureMeaning: '专利 FTO 规避设计与自由实施意见归档签核',
    });

    const project = workbenchStore
      .getState()
      .projects.find((p) => p.id === existing.projectId);
    const landscape = project ? phase5ClinicalIpStore.getIpLandscape(project) : null;
    res.json({
      ok: true,
      patent: mitigatedRes.patent,
      ...(landscape ?? {}),
      audit: audit.body,
    });
  });

  app.get('/api/nexpharma/clinical/protocol', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
    const moleculeId =
      typeof req.query.moleculeId === 'string' ? req.query.moleculeId.trim() : '';
    const designRaw =
      typeof req.query.escalationDesign === 'string'
        ? req.query.escalationDesign.trim()
        : 'boin';
    const biomarkerRaw =
      typeof req.query.biomarkerStrategy === 'string'
        ? req.query.biomarkerStrategy.trim()
        : 'biomarker_enriched';
    const sampleSizeRaw = Number(req.query.targetSampleSize ?? 48);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/clinical/protocol',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (!projectId || !moleculeId) {
      res.status(400).json({
        error: 'INVALID_PROTOCOL_QUERY',
        message: '请提供有效的研发管线 ID 与候选分子 ID。',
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
        targetId: moleculeId,
        traceId,
        channel: 'NexPharma-ClinicalSim',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId);
    const molecule = state.molecules.find(
      (m) => m.projectId === projectId && m.id === moleculeId,
    );
    if (!project || !molecule) {
      res.status(404).json({
        error: 'MOLECULE_NOT_FOUND',
        message: '未找到指定研发管线或候选实体。',
      });
      return;
    }

    const dossier = phase3EngineStore.buildTranslationalIndDossier({
      project,
      molecule,
      compoundBatches: state.compoundBatches.filter((b) => b.moleculeId === molecule.id),
      electronicSignatures: state.electronicSignatures.filter(
        (s) => s.projectId === project.id,
      ),
      autoLabRuns: phase3EngineStore.listAutoLabRuns(project.id),
      auditEventCount: knowledgeGateway.listAuditEvents(project.id).totalCount,
    });

    const frozenExisting = phase5ClinicalIpStore.getFrozenProtocol(project.id, molecule.id);
    const useExplicitParams = Boolean(
      req.query.escalationDesign ||
        req.query.biomarkerStrategy ||
        req.query.targetSampleSize,
    );

    const escalationDesign = useExplicitParams && isValidEscalationDesign(designRaw)
      ? designRaw
      : (frozenExisting?.escalationDesign ?? 'boin');
    const biomarkerStrategy = useExplicitParams && isValidBiomarkerStrategy(biomarkerRaw)
      ? biomarkerRaw
      : (frozenExisting?.biomarkerStrategy ?? 'biomarker_enriched');
    const targetSampleSize =
      useExplicitParams && Number.isFinite(sampleSizeRaw)
        ? sampleSizeRaw
        : (frozenExisting?.targetSampleSize ?? 48);

    const protocol = phase5ClinicalIpStore.simulateClinicalProtocol({
      project,
      molecule,
      dossier,
      escalationDesign,
      biomarkerStrategy,
      targetSampleSize,
    });

    res.json({ ok: true, protocol });
  });

  app.post('/api/nexpharma/clinical/protocol/freeze', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const moleculeId =
      typeof req.body?.moleculeId === 'string' ? req.body.moleculeId.trim() : '';
    const designRaw =
      typeof req.body?.escalationDesign === 'string'
        ? req.body.escalationDesign.trim()
        : '';
    const biomarkerRaw =
      typeof req.body?.biomarkerStrategy === 'string'
        ? req.body.biomarkerStrategy.trim()
        : '';
    const sampleSizeRaw = Number(req.body?.targetSampleSize ?? 48);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/clinical/protocol/freeze',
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
        action: 'POST /api/nexpharma/clinical/protocol/freeze',
        message: 'QA 合规官处于只读职责分离模式，禁止定稿锁定临床 I/II 期试验方案草案。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (
      !projectId ||
      !moleculeId ||
      !isValidEscalationDesign(designRaw) ||
      !isValidBiomarkerStrategy(biomarkerRaw) ||
      !Number.isFinite(sampleSizeRaw)
    ) {
      res.status(400).json({
        error: 'INVALID_PROTOCOL_FREEZE_REQUEST',
        message: '请提供有效的管线 ID、候选分子 ID、剂量爬坡设计、生物标志物分层策略与入组例数。',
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
        targetId: moleculeId,
        traceId,
        channel: 'NexPharma-ClinicalSim',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: moleculeId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId);
    const molecule = state.molecules.find(
      (m) => m.projectId === projectId && m.id === moleculeId,
    );
    if (!project || !molecule) {
      res.status(404).json({
        error: 'MOLECULE_NOT_FOUND',
        message: '未找到指定研发管线或候选实体。',
      });
      return;
    }

    const dossier = phase3EngineStore.buildTranslationalIndDossier({
      project,
      molecule,
      compoundBatches: state.compoundBatches.filter((b) => b.moleculeId === molecule.id),
      electronicSignatures: state.electronicSignatures.filter(
        (s) => s.projectId === project.id,
      ),
      autoLabRuns: phase3EngineStore.listAutoLabRuns(project.id),
      auditEventCount: knowledgeGateway.listAuditEvents(project.id).totalCount,
    });

    const protocol = phase5ClinicalIpStore.freezeClinicalProtocol({
      project,
      molecule,
      dossier,
      escalationDesign: designRaw,
      biomarkerStrategy: biomarkerRaw,
      targetSampleSize: sampleSizeRaw,
      actor: `${actor} (${role})`,
    });

    const audit = knowledgeGateway.ingestAsset({
      spaceId: project.id,
      category: 'DMTA 决策快照',
      title: `临床 I/II 期方案与患者分层定稿 · ${molecule.id} (${protocol.protocolId})`,
      content: `锁定 ${protocol.escalationDesign.toUpperCase()} 剂量爬坡与 ${protocol.biomarkerLabel} 方案（N=${protocol.targetSampleSize}，统计效能 ${protocol.projectedPowerPct}%，预测 ORR ${protocol.projectedOrrPct}% vs SoC ${protocol.socBaselineOrrPct}%，推荐 RP2D：${protocol.recommendedRp2dLabel}，SHA-256: ${protocol.sha256.slice(0, 16)}）。`,
      moleculeIds: [molecule.id],
      snapshotRef: protocol.protocolId,
      actor,
      role,
      traceId,
      signatureMeaning: 'Pre-IND 临床 I/II 期试验方案与生物标志物分层草案定稿存证',
    });

    res.status(201).json({ ok: true, protocol, audit: audit.body });
  });

  app.get('/api/nexpharma/connectors/status', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/connectors/status',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const describeConnector = (input: {
      id: string;
      name: string;
      domain: string;
      urlEnv: string;
      secretEnv?: string;
      notes: string;
    }) => {
      const raw = process.env[input.urlEnv]?.trim() || '';
      let sanitizedHost: string | null = null;
      let urlValid = false;
      if (raw) {
        try {
          const parsed = new URL(raw);
          urlValid = parsed.protocol === 'http:' || parsed.protocol === 'https:';
          sanitizedHost = parsed.host;
        } catch {
          urlValid = false;
        }
      }
      return {
        id: input.id,
        name: input.name,
        domain: input.domain,
        mode: urlValid ? ('live_connected' as const) : ('builtin_closed_loop' as const),
        endpointConfigured: Boolean(raw),
        credentialConfigured: input.secretEnv ? Boolean(process.env[input.secretEnv]?.trim()) : true,
        sanitizedHost,
        urlValid,
        envVars: input.secretEnv ? [input.urlEnv, input.secretEnv] : [input.urlEnv],
        notes: input.notes,
      };
    };
    const connectors = [
      describeConnector({
        id: 'knowledge-sdk',
        name: 'KnowledgeOS 知识库',
        domain: '受控知识与审计',
        urlEnv: 'KNOWLEDGE_SDK_BASE_URL',
        secretEnv: 'KNOWLEDGE_SDK_HMAC_SECRET',
        notes: '地址未配置或服务未启动时，使用本机已有知识记录。',
      }),
      describeConnector({
        id: 'potency-gateway',
        name: 'AI4S 模型网关',
        domain: '活性预测与重训',
        urlEnv: 'AI4S_MODEL_GATEWAY_URL',
        notes: '未配置时不执行真实对接或重训。',
      }),
    ];
    const liveCount = connectors.filter((c) => c.mode === 'live_connected').length;
    res.json({
      ok: true,
      liveCount,
      totalCount: connectors.length,
      connectors,
    });
  });

  // =========================================================================
  // Phase 2: BYOM (Bring Your Own Model) Private Model Onboarding Endpoints
  // =========================================================================

  app.get('/api/nexpharma/byom/models', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/byom/models',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-BYOM-List',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    let models = byomRegistryStore.listModels(projectId);
    if (allowedPipelines && !projectId) {
      const allowedSet = new Set(allowedPipelines);
      models = models.filter((m) => allowedSet.has(m.projectId));
    }
    res.json({ ok: true, models });
  });

  app.post('/api/nexpharma/byom/models', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/byom/models',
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
        action: 'POST /api/nexpharma/byom/models',
        targetId: projectId || 'byom',
        message: '职责分离 (SoD) 拦截：QA 合规官为只读审计角色，禁止登记私有模型端点。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-BYOM-Register',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const result = byomRegistryStore.registerModel({
      projectId,
      name: typeof req.body?.name === 'string' ? req.body.name : '',
      vendorOrTeam: typeof req.body?.vendorOrTeam === 'string' ? req.body.vendorOrTeam : '',
      modalityScope: req.body?.modalityScope,
      taskDomain: typeof req.body?.taskDomain === 'string' ? req.body.taskDomain : '',
      endpointUrl: typeof req.body?.endpointUrl === 'string' ? req.body.endpointUrl : '',
      protocol: typeof req.body?.protocol === 'string' ? req.body.protocol : undefined,
      authScheme: typeof req.body?.authScheme === 'string' ? req.body.authScheme : undefined,
      authEnvKey: typeof req.body?.authEnvKey === 'string' ? req.body.authEnvKey : undefined,
      authHeaderName:
        typeof req.body?.authHeaderName === 'string' ? req.body.authHeaderName : undefined,
      smilesOrSeqField:
        typeof req.body?.smilesOrSeqField === 'string' ? req.body.smilesOrSeqField : undefined,
      targetField: typeof req.body?.targetField === 'string' ? req.body.targetField : undefined,
      predictionField:
        typeof req.body?.predictionField === 'string' ? req.body.predictionField : undefined,
      uncertaintyField:
        typeof req.body?.uncertaintyField === 'string' ? req.body.uncertaintyField : undefined,
      timeoutMs: typeof req.body?.timeoutMs === 'number' ? req.body.timeoutMs : undefined,
      registeredBy: `${actor} (${role})`,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }

    knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `BYOM 私有模型纳管 · ${result.model.byomId} (${result.model.name})`,
      content: `登记私有模型端点 ${result.model.endpointUrl}（协议 ${result.model.protocol}，鉴权模式 ${result.model.authScheme}${result.model.authEnvKey ? ` / ENV ${result.model.authEnvKey}` : ''}，SHA-256: ${result.model.sha256.slice(0, 16)}）。`,
      moleculeIds: [],
      snapshotRef: result.model.byomId,
      actor,
      role,
      traceId,
      signatureMeaning: 'Phase 2 BYOM 私有模型端点纳管存证',
    });

    res.status(201).json({ ok: true, model: result.model });
  });

  app.post('/api/nexpharma/byom/models/:byomId/toggle', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const byomId = String(req.params.byomId || '').trim();
    const existing = byomRegistryStore.getModelById(byomId);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/byom/models/${byomId}/toggle`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/nexpharma/byom/models/${byomId}/toggle`,
        targetId: byomId,
        message: '职责分离 (SoD) 拦截：QA 合规官禁止启停私有模型端点。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!existing) {
      res.status(404).json({ error: 'BYOM_NOT_FOUND', message: '未找到对应的私有模型端点。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: existing.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: byomId,
        traceId,
        channel: 'NexPharma-BYOM-Toggle',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(existing.projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: existing.projectId,
        actor,
        role,
        targetId: byomId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const updated = byomRegistryStore.setEnabled(byomId, Boolean(req.body?.enabled));
    res.json({ ok: true, model: updated });
  });

  app.post('/api/nexpharma/byom/models/:byomId/probe', async (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const byomId = String(req.params.byomId || '').trim();
    const existing = byomRegistryStore.getModelById(byomId);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/byom/models/${byomId}/probe`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/nexpharma/byom/models/${byomId}/probe`,
        targetId: byomId,
        message: '职责分离 (SoD) 拦截：QA 合规官禁止触发外部私有端点探测。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!existing) {
      res.status(404).json({ error: 'BYOM_NOT_FOUND', message: '未找到对应的私有模型端点。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: existing.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: byomId,
        traceId,
        channel: 'NexPharma-BYOM-Probe',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === existing.projectId);
    const sampleMol = state.molecules.find((m) => m.projectId === existing.projectId);

    const probeRes = await byomRegistryStore.probeModel(byomId, {
      moleculeId: sampleMol?.id || 'PROBE-REF-01',
      smilesOrSeq: sampleMol?.smilesOrSeq || 'Cc1ccc(NC(=O)c2ccccc2)cc1',
      target: project?.target || existing.projectId,
    });

    if (!probeRes.ok) {
      res.status(probeRes.status).json({ error: probeRes.error, message: probeRes.message });
      return;
    }

    let linkedChallenger = null;
    let finalModel = probeRes.model;
    if (probeRes.reachable && probeRes.holdoutMetrics) {
      const ds =
        datasetRegistryStore.listSnapshots({
          projectId: existing.projectId,
          molecules: state.molecules,
          rounds: state.dmtaRounds,
        })[0] ?? null;
      linkedChallenger = modelRegistryStore.registerHoldoutChallenger({
        projectId: existing.projectId,
        name: `[BYOM] ${existing.name}`,
        taskDomain: existing.taskDomain,
        datasetId: ds?.datasetId || `DS-${existing.projectId}-BYOM`,
        datasetSha256: ds?.sha256 || existing.sha256,
        sampleCount: ds?.totalSamples || 120,
        metrics: {
          scaffoldSplitR2: probeRes.holdoutMetrics.scaffoldSplitR2,
          temporalSplitRmse: probeRes.holdoutMetrics.temporalSplitRmse,
          eceCalibrationError: probeRes.holdoutMetrics.eceCalibrationError,
          top10EnrichmentFold: 4.8,
          inferenceLatencyMs: probeRes.model.lastProbeLatencyMs ?? 120,
        },
        createdBy: `${actor} (BYOM 探测挂载)`,
      });
      finalModel = byomRegistryStore.linkChallenger(byomId, linkedChallenger.modelId) ?? finalModel;
    }

    res.json({
      ok: true,
      reachable: probeRes.reachable,
      model: finalModel,
      linkedChallenger,
    });
  });

  // =========================================================================
  // Phase 3A: Enterprise Platform Asset Library (Cross-Pipeline Reuse)
  // =========================================================================

  app.get('/api/nexpharma/platform-assets', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/platform-assets',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const modality = typeof req.query.modality === 'string' ? req.query.modality : undefined;
    const query = typeof req.query.query === 'string' ? req.query.query : undefined;

    const assets = platformAssetStore.listAssets({ category, modality, query });
    res.json({ ok: true, assets });
  });

  app.post('/api/nexpharma/platform-assets', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const sourceProjectId =
      typeof req.body?.sourceProjectId === 'string' ? req.body.sourceProjectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: sourceProjectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/platform-assets',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: sourceProjectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: 'POST /api/nexpharma/platform-assets',
        targetId: sourceProjectId || 'platform-assets',
        message: '职责分离 (SoD) 拦截：QA 合规官为只读审计角色，禁止沉淀或写入平台资产库。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && sourceProjectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: sourceProjectId,
        allowedPipelines,
        actor,
        role,
        targetId: sourceProjectId,
        traceId,
        channel: 'NexPharma-PlatformAsset-Create',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    if (sourceProjectId) {
      const frozenCheck = knowledgeGateway.isSpaceFrozen(sourceProjectId);
      if (frozenCheck.frozen) {
        const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
          spaceIdOrProjectId: sourceProjectId,
          actor,
          role,
          targetId: sourceProjectId,
          traceId,
        });
        res.status(blocked.status).json(blocked.body);
        return;
      }
    }

    const created = platformAssetStore.createAsset({
      name: typeof req.body?.name === 'string' ? req.body.name : '',
      category: typeof req.body?.category === 'string' ? req.body.category : '',
      modalityScope: req.body?.modalityScope || 'multi_modal',
      maturityTier: req.body?.maturityTier,
      keySpec: typeof req.body?.keySpec === 'string' ? req.body.keySpec : '',
      ipStatus: req.body?.ipStatus,
      sourceProjectId: sourceProjectId || 'PRJ-KRAS-G12D',
      summary: typeof req.body?.summary === 'string' ? req.body.summary : '',
      owner: `${actor} (${role})`,
    });

    if (!created.ok) {
      res.status(created.status).json({ error: created.error, message: created.message });
      return;
    }

    knowledgeGateway.ingestAsset({
      spaceId: created.asset.sourceProjectId,
      category: 'DMTA 决策快照',
      title: `企业级平台资产沉淀 · ${created.asset.assetId} (${created.asset.name})`,
      content: `分类 ${created.asset.categoryLabel} · 关键指标：${created.asset.keySpec}。说明：${created.asset.summary}（SHA-256: ${created.asset.sha256.slice(0, 16)}）。`,
      moleculeIds: [],
      snapshotRef: created.asset.assetId,
      actor,
      role,
      traceId,
      signatureMeaning: '企业级跨管线平台资产入库存证',
    });

    res.status(201).json({ ok: true, asset: created.asset });
  });

  app.post('/api/nexpharma/platform-assets/:assetId/adopt', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const assetId = String(req.params.assetId || '').trim();
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/platform-assets/${assetId}/adopt`,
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
        action: `POST /api/nexpharma/platform-assets/${assetId}/adopt`,
        targetId: assetId,
        message: '职责分离 (SoD) 拦截：QA 合规官禁止执行跨管线平台资产复用写入。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!projectId) {
      res.status(400).json({ error: 'PROJECT_ID_REQUIRED', message: '缺少目标管线 projectId。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: assetId,
        traceId,
        channel: 'NexPharma-PlatformAsset-Adopt',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: assetId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const adopted = platformAssetStore.adoptAssetIntoProject({
      assetId,
      projectId,
      adoptedBy: `${actor} (${role})`,
      note: typeof req.body?.note === 'string' ? req.body.note : '',
    });

    if (!adopted.ok) {
      res.status(adopted.status).json({ error: adopted.error, message: adopted.message });
      return;
    }

    if (!adopted.alreadyAdopted) {
      knowledgeGateway.ingestAsset({
        spaceId: projectId,
        category: 'DMTA 决策快照',
        title: `跨管线复用平台资产 · ${adopted.asset.assetId} (${adopted.asset.name})`,
        content: `已将平台资产 ${adopted.asset.assetId}（${adopted.asset.categoryLabel}）复用到管线 ${projectId}，核心参数：${adopted.asset.keySpec}。`,
        moleculeIds: [],
        snapshotRef: `${adopted.asset.assetId}:${projectId}`,
        actor,
        role,
        traceId,
        signatureMeaning: '企业级平台资产跨管线复用留痕存证',
      });
    }

    res.json({ ok: true, asset: adopted.asset, alreadyAdopted: adopted.alreadyAdopted });
  });

  // =========================================================================
  // Phase 3B: Population Coverage & Personalized Fast-Track Endpoints
  // =========================================================================

  app.get('/api/nexpharma/personalized-tracks', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : 'PRJ-KRAS-G12D';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId,
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/personalized-tracks',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-PersonalizedTrack-List',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const project = workbenchStore.getState().projects.find((p) => p.id === projectId);
    const modality = project?.modalities[0] ?? 'small_molecule';
    res.json({
      ok: true,
      cases: platformAssetStore.listPersonalizedCases(projectId),
      defaultMarkers: getDefaultPopulationMarkers(modality),
    });
  });

  app.post('/api/nexpharma/personalized-tracks', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/personalized-tracks',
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
        action: 'POST /api/nexpharma/personalized-tracks',
        targetId: projectId || 'personalized-tracks',
        message: '职责分离 (SoD) 拦截：QA 合规官禁止新建个体化快轨案例。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-PersonalizedTrack-Create',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const created = platformAssetStore.createPersonalizedCase({
      projectId,
      patientCohortCode:
        typeof req.body?.patientCohortCode === 'string' ? req.body.patientCohortCode : '',
      indication: typeof req.body?.indication === 'string' ? req.body.indication : '',
      hlaProfile: typeof req.body?.hlaProfile === 'string' ? req.body.hlaProfile : '',
      neoantigenCount: Number(req.body?.neoantigenCount ?? 12),
      targetTurnaroundDays:
        req.body?.targetTurnaroundDays !== undefined
          ? Number(req.body.targetTurnaroundDays)
          : undefined,
      createdBy: `${actor} (${role})`,
    });

    if (!created.ok) {
      res.status(created.status).json({ error: created.error, message: created.message });
      return;
    }

    knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `个体化快轨立档 · ${created.trackCase.caseId} (${created.trackCase.patientCohortCode})`,
      content: `适应症：${created.trackCase.indication}，HLA/分型：${created.trackCase.hlaProfile}，目标交付周期 ${created.trackCase.targetTurnaroundDays} 天。`,
      moleculeIds: [],
      snapshotRef: created.trackCase.caseId,
      actor,
      role,
      traceId,
      signatureMeaning: '个体化快轨档案建立与 SLA 启动存证',
    });

    res.status(201).json({ ok: true, trackCase: created.trackCase });
  });

  app.post('/api/nexpharma/personalized-tracks/:caseId/advance', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const caseId = String(req.params.caseId || '').trim();
    const existing = platformAssetStore.getPersonalizedCase(caseId);

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/personalized-tracks/${caseId}/advance`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: existing?.projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/nexpharma/personalized-tracks/${caseId}/advance`,
        targetId: caseId,
        message: '职责分离 (SoD) 拦截：QA 合规官禁止变更个体化快轨执行状态。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!existing) {
      res.status(404).json({ error: 'CASE_NOT_FOUND', message: '未找到对应的个体化快轨案例。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: existing.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: caseId,
        traceId,
        channel: 'NexPharma-PersonalizedTrack-Advance',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(existing.projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: existing.projectId,
        actor,
        role,
        targetId: caseId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const advanced = platformAssetStore.advancePersonalizedCase({
      caseId,
      actor: `${actor} (${role})`,
      note: typeof req.body?.note === 'string' ? req.body.note : '',
      daysDelta: typeof req.body?.daysDelta === 'number' ? req.body.daysDelta : undefined,
    });

    if (!advanced.ok) {
      res.status(advanced.status).json({ error: advanced.error, message: advanced.message });
      return;
    }

    knowledgeGateway.ingestAsset({
      spaceId: existing.projectId,
      category: 'DMTA 决策快照',
      title: `个体化快轨阶段推进 · ${advanced.trackCase.caseId} → ${advanced.trackCase.currentStage}`,
      content: `累计耗时 ${advanced.trackCase.elapsedDays}/${advanced.trackCase.targetTurnaroundDays} 天，状态：${advanced.trackCase.releaseStatus}。`,
      moleculeIds: [],
      snapshotRef: `${advanced.trackCase.caseId}:${advanced.trackCase.currentStage}`,
      actor,
      role,
      traceId,
      signatureMeaning: '个体化快轨里程碑放行存证',
    });

    res.json({ ok: true, trackCase: advanced.trackCase });
  });

  // =========================================================================
  // Phase 4: CMC COGS, DMF & Inline IPC/PAT QC, Multi-Track Regulatory Board
  // =========================================================================

  app.get('/api/nexpharma/phase4/overview', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : 'PRJ-KRAS-G12D';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId,
        actor,
        croPartner: getCroPartner(req),
        action: 'GET /api/nexpharma/phase4/overview',
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-Phase4-Overview',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const project = workbenchStore.getState().projects.find((p) => p.id === projectId);
    const modality = project?.modalities[0] ?? 'small_molecule';
    res.json({
      ok: true,
      cogs: phase4CmcRegStore.getCogsModel(projectId, modality),
      dmfRecords: phase4CmcRegStore.listDmfRecords(projectId),
      ipcQcChecks: phase4CmcRegStore.listIpcQcChecks(projectId),
      regulatoryTracks: phase4CmcRegStore.listRegulatoryTracks(projectId),
    });
  });

  app.post('/api/nexpharma/phase4/cogs', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/phase4/cogs',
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
        action: 'POST /api/nexpharma/phase4/cogs',
        targetId: projectId || 'cogs',
        message: '职责分离 (SoD) 拦截：QA 合规官禁止修改 CMC COGS 成本核算基线。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!projectId) {
      res.status(400).json({ error: 'PROJECT_ID_REQUIRED', message: '缺少 projectId 参数。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-Phase4-COGS',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const project = workbenchStore.getState().projects.find((p) => p.id === projectId);
    const modality = project?.modalities[0] ?? 'small_molecule';
    const cogs = phase4CmcRegStore.saveCogsModel({
      projectId,
      modality,
      labBatchDoses:
        req.body?.labBatchDoses !== undefined ? Number(req.body.labBatchDoses) : undefined,
      pilotBatchDoses:
        req.body?.pilotBatchDoses !== undefined ? Number(req.body.pilotBatchDoses) : undefined,
      commercialBatchDoses:
        req.body?.commercialBatchDoses !== undefined
          ? Number(req.body.commercialBatchDoses)
          : undefined,
      labYieldPct: req.body?.labYieldPct !== undefined ? Number(req.body.labYieldPct) : undefined,
      pilotYieldPct:
        req.body?.pilotYieldPct !== undefined ? Number(req.body.pilotYieldPct) : undefined,
      commercialYieldPct:
        req.body?.commercialYieldPct !== undefined
          ? Number(req.body.commercialYieldPct)
          : undefined,
      targetCommercialPriceUsd:
        req.body?.targetCommercialPriceUsd !== undefined
          ? Number(req.body.targetCommercialPriceUsd)
          : undefined,
      updatedBy: `${actor} (${role})`,
    });

    const comm = cogs.tiers.find((t) => t.scale === 'commercial_scale');
    knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `CMC 全周期 COGS 工程成本基线锁定 · ${projectId}`,
      content: `商业化规模 ${comm?.batchDoses ?? '-'} 剂/批，收率 ${comm?.overallYieldPct ?? '-'}%，单剂 COGS $${comm?.unitCogsUsd ?? '-'}（较克级降本 ${comm?.reductionVsLabPct ?? '-'}%，SHA-256: ${cogs.sha256.slice(0, 16)}）。`,
      moleculeIds: [],
      snapshotRef: `COGS-${projectId}`,
      actor,
      role,
      traceId,
      signatureMeaning: 'CMC 商业化放大 COGS 工程成本模型基线存证',
    });

    res.json({ ok: true, cogs });
  });

  app.post('/api/nexpharma/phase4/dmf', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/phase4/dmf',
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
        action: 'POST /api/nexpharma/phase4/dmf',
        targetId: projectId || 'dmf',
        message: '职责分离 (SoD) 拦截：QA 合规官禁止写入 DMF 备案台账。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-Phase4-DMF',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const added = phase4CmcRegStore.addDmfRecord({
      projectId,
      materialName: typeof req.body?.materialName === 'string' ? req.body.materialName : '',
      materialRole: req.body?.materialRole || 'api',
      authority: req.body?.authority || 'NMPA_CDE',
      filingNumber: typeof req.body?.filingNumber === 'string' ? req.body.filingNumber : '',
      supplier: typeof req.body?.supplier === 'string' ? req.body.supplier : '',
      status: req.body?.status || 'submitted',
      loaReady: Boolean(req.body?.loaReady),
      updatedBy: `${actor} (${role})`,
    });

    if (!added.ok) {
      res.status(added.status).json({ error: added.error, message: added.message });
      return;
    }

    knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `DMF 备案登记 · ${added.record.filingNumber} (${added.record.materialName})`,
      content: `机构 ${added.record.authority}，供应商 ${added.record.supplier}，状态 ${added.record.status}，LOA 授权函：${added.record.loaReady ? '已就绪' : '待签发'}。`,
      moleculeIds: [],
      snapshotRef: added.record.dmfId,
      actor,
      role,
      traceId,
      signatureMeaning: '核心物料 DMF 备案登记留痕存证',
    });

    res.status(201).json({ ok: true, record: added.record });
  });

  app.post('/api/nexpharma/phase4/ipc-qc', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: 'POST /api/nexpharma/phase4/ipc-qc',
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
        action: 'POST /api/nexpharma/phase4/ipc-qc',
        targetId: projectId || 'ipc-qc',
        message: '职责分离 (SoD) 拦截：QA 合规官禁止代录生产在线 QC 数据。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines && projectId) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId,
        channel: 'NexPharma-Phase4-IPC-QC',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const added = phase4CmcRegStore.addIpcQcCheck({
      projectId,
      batchRef: typeof req.body?.batchRef === 'string' ? req.body.batchRef : '',
      stepName: typeof req.body?.stepName === 'string' ? req.body.stepName : '',
      cqaParameter: typeof req.body?.cqaParameter === 'string' ? req.body.cqaParameter : '',
      specLimit: typeof req.body?.specLimit === 'string' ? req.body.specLimit : '',
      recordedValue: typeof req.body?.recordedValue === 'string' ? req.body.recordedValue : '',
      patSensorMode: req.body?.patSensorMode || 'inline_pat',
      status: req.body?.status || 'pass',
      recordedBy: `${actor} (${role})`,
    });

    if (!added.ok) {
      res.status(added.status).json({ error: added.error, message: added.message });
      return;
    }

    knowledgeGateway.ingestAsset({
      spaceId: projectId,
      category: 'DMTA 决策快照',
      title: `在线 QC (IPC/PAT) 质控录入 · ${added.check.batchRef} (${added.check.cqaParameter})`,
      content: `工艺步骤 ${added.check.stepName}，标准 ${added.check.specLimit}，实测 ${added.check.recordedValue}，判定 ${added.check.status}。`,
      moleculeIds: [],
      snapshotRef: added.check.qcId,
      actor,
      role,
      traceId,
      signatureMeaning: 'CMC 在线过程质控 IPC/PAT 放行留痕存证',
    });

    res.status(201).json({ ok: true, check: added.check });
  });

  app.post('/api/nexpharma/phase4/regulatory/:trackId/items/:itemId', (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    const trackId = String(req.params.trackId || '').trim();
    const itemId = String(req.params.itemId || '').trim();
    const existingTrack = phase4CmcRegStore.getRegulatoryTrackById(trackId);
    const bodyProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    const resolvedProjectId = existingTrack?.projectId || bodyProjectId;

    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: resolvedProjectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/nexpharma/phase4/regulatory/${trackId}/items/${itemId}`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }

    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: resolvedProjectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/nexpharma/phase4/regulatory/${trackId}/items/${itemId}`,
        targetId: `${trackId}:${itemId}`,
        message: '职责分离 (SoD) 拦截：QA 合规官禁止直接勾选修改注册核查项。',
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    if (!existingTrack) {
      res.status(404).json({ error: 'TRACK_NOT_FOUND', message: '未找到对应的多轨注册看板。' });
      return;
    }

    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: existingTrack.projectId,
        allowedPipelines,
        actor,
        role,
        targetId: trackId,
        traceId,
        channel: 'NexPharma-Phase4-Regulatory',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }

    const frozenCheck = knowledgeGateway.isSpaceFrozen(existingTrack.projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: existingTrack.projectId,
        actor,
        role,
        targetId: trackId,
        traceId,
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }

    const statusRaw = req.body?.status;
    if (statusRaw !== 'pending' && statusRaw !== 'in_progress' && statusRaw !== 'verified') {
      res.status(400).json({ error: 'INVALID_STATUS', message: '注册核查项状态无效。' });
      return;
    }

    const updated = phase4CmcRegStore.updateRegulatoryItem({
      trackId,
      itemId,
      status: statusRaw,
      evidenceRef: typeof req.body?.evidenceRef === 'string' ? req.body.evidenceRef : undefined,
      actor: `${actor} (${role})`,
    });

    if (!updated.ok) {
      res.status(updated.status).json({ error: updated.error, message: updated.message });
      return;
    }

    knowledgeGateway.ingestAsset({
      spaceId: updated.track.projectId,
      category: 'DMTA 决策快照',
      title: `多轨注册核查更新 · ${updated.track.trackType} (${itemId} → ${statusRaw})`,
      content: `${updated.track.trackLabel} 当前综合就绪度 ${updated.track.readinessPct}%（SHA-256: ${updated.track.sha256.slice(0, 16)}）。`,
      moleculeIds: [],
      snapshotRef: `${updated.track.trackId}:${itemId}`,
      actor,
      role,
      traceId,
      signatureMeaning: 'IIT / 818 / IND 多轨注册核查进度存证',
    });

    res.json({ ok: true, track: updated.track });
  });

  const handleGetProjects: express.RequestHandler = (req, res) => {
    const role = getRole(req);
    const actor = getActor(req);
    const traceId = getTraceId(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `GET ${req.path}`,
        traceId,
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    const fullState = workbenchStore.getState();
    const allowedPipelines = getAllowedPipelines(req);
    const projects = allowedPipelines
      ? filterStateByAllowedPipelines(fullState, allowedPipelines).projects
      : fullState.projects;
    res.json({ projects });
  };

  for (const prefix of ['/api/nexpharma', '/api/bionexus']) {
    app.get(`${prefix}/state`, handleGetWorkbenchState);
    app.get(`${prefix}/projects`, handleGetProjects);
    app.put(`${prefix}/state`, handlePutWorkbenchState);
    app.post(`${prefix}/signatures`, handleCreatePrimarySignature);
    app.post(`${prefix}/signatures/:sigId/cosign`, handleCoSignSignature);
    app.post(`${prefix}/state/reset`, handleResetWorkbenchState);
  }
  app.get('/api/workbench/projects', handleGetProjects);

  app.post('/api/workbench/projects/:projectId/kickoff-round1', async (req, res) => {
    const auth = verifyMcpCallerAuth(req, { allowSameOriginUi: true });
    if (!auth.ok) {
      res.status(401).json({ error: auth.error, message: auth.message });
      return;
    }
    const projectId = String(req.params.projectId || '').trim();
    const actor = getActor(req);
    const role = getRole(req);
    if (role === '外部 CRO') {
      const denied = knowledgeGateway.recordCroAccessDenied({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        croPartner: getCroPartner(req),
        action: `POST /api/workbench/projects/${projectId}/kickoff-round1`,
        traceId: getTraceId(req),
      });
      res.status(denied.status).json(denied.body);
      return;
    }
    if (role === 'QA 合规官') {
      const blocked = knowledgeGateway.recordSodWriteBlocked({
        spaceIdOrProjectId: projectId || 'PRJ-KRAS-G12D',
        actor,
        role,
        action: `POST /api/workbench/projects/${projectId}/kickoff-round1`,
        message: 'QA 合规官为只读职责分离角色，禁止触发首轮冷启动分子生成与派单。',
        traceId: getTraceId(req),
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
    const state = workbenchStore.getState();
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) {
      res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: `未找到管线 ${projectId}` });
      return;
    }
    const allowedPipelines = getAllowedPipelines(req);
    if (allowedPipelines) {
      const acl = knowledgeGateway.checkPipelineAccess({
        spaceIdOrProjectId: projectId,
        allowedPipelines,
        actor,
        role,
        targetId: projectId,
        traceId: getTraceId(req),
        channel: 'NexPharma-Workbench-Kickoff',
      });
      if (!acl.allowed) {
        res.status(acl.status).json(acl.body);
        return;
      }
    }
    const frozenCheck = knowledgeGateway.isSpaceFrozen(projectId);
    if (frozenCheck.frozen) {
      const blocked = knowledgeGateway.recordFrozenWorkbenchMutationBlock({
        spaceIdOrProjectId: projectId,
        actor,
        role,
        targetId: projectId,
        traceId: getTraceId(req),
      });
      res.status(blocked.status).json(blocked.body);
      return;
    }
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
      if (proxied.proxied && proxied.status && proxied.status >= 200 && proxied.status < 300) {
        const normalized = normalizeSpacesPayload(proxied.data);
        knowledgeGateway.syncSpacesFromUpstream(normalized.spaces);
        res.status(proxied.status).json(normalized);
        return;
      }
    } catch {
      // The configured knowledge service is unreachable. Keep the local records.
    }
    res.json({ spaces: knowledgeGateway.listSpaces() });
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
      if (proxied.proxied && proxied.status && proxied.status >= 200 && proxied.status < 300) {
        res.status(proxied.status).json(normalizeAssetsPayload(proxied.data, spaceId || ''));
        return;
      }
    } catch {
      // The configured knowledge service is unreachable. Keep the local records.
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
      if (proxied.proxied && proxied.status && proxied.status >= 200 && proxied.status < 300) {
        res.status(proxied.status).json(normalizeAuditEventsPayload(proxied.data));
        return;
      }
    } catch {
      // The configured knowledge service is unreachable. Keep the local audit log.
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

  app.post('/api/mcp/invoke', async (req, res) => {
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
    if (
      toolName === 'review_agent_proposal' &&
      result.status === 200 &&
      args.decision === 'approve'
    ) {
      const bodyObj = result.body as {
        result?: { proposal?: import('./src/server/knowledgeGateway.ts').AgentProposalRecord };
      };
      const approvedProp = bodyObj.result?.proposal;
      if (approvedProp && approvedProp.proposalType === 'project_initiation') {
        const provisioned = await provisionApprovedProjectInitiation({
          proposal: approvedProp,
          actor,
          role,
          traceId: approvedProp.traceId || traceId || `trc_mcp_init_${Date.now().toString(36)}`,
        });
        res.status(200).json({
          ...result.body,
          result: {
            ...(bodyObj.result ?? {}),
            ...provisioned,
          },
        });
        return;
      }
    }
    res.status(result.status).json(result.body);
  });

  // OpenBot Standard MCP JSON-RPC 2.0 Endpoint (initialize / ping / tools/list / tools/call)
  app.post('/api/mcp/rpc', async (req, res) => {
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

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: { acknowledged: true, ok: true, method },
      });
      return;
    }

    if (method === 'ping') {
      res.json({ jsonrpc: '2.0', id: rpcId, result: { ok: true, pong: true } });
      return;
    }

    if (method === 'resources/list') {
      res.json({ jsonrpc: '2.0', id: rpcId, result: { resources: [] } });
      return;
    }

    if (method === 'prompts/list') {
      res.json({ jsonrpc: '2.0', id: rpcId, result: { prompts: [] } });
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
      const toolName =
        typeof params.name === 'string' && params.name.trim()
          ? params.name.trim()
          : typeof params.toolName === 'string'
            ? params.toolName.trim()
            : '';
      let toolArgs: Record<string, unknown> = {};
      if (typeof params.arguments === 'string' && params.arguments.trim()) {
        try {
          const parsed = JSON.parse(params.arguments);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            toolArgs = parsed as Record<string, unknown>;
          }
        } catch {
          res.status(400).json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: 'tools/call arguments string is not valid JSON' },
          });
          return;
        }
      } else if (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)) {
        toolArgs = params.arguments as Record<string, unknown>;
      }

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

      let finalBody = invokeRes.body as Record<string, unknown>;
      if (toolName === 'review_agent_proposal' && toolArgs.decision === 'approve') {
        const bodyObj = invokeRes.body as {
          result?: { proposal?: import('./src/server/knowledgeGateway.ts').AgentProposalRecord };
        };
        const approvedProp = bodyObj.result?.proposal;
        if (approvedProp && approvedProp.proposalType === 'project_initiation') {
          const provisioned = await provisionApprovedProjectInitiation({
            proposal: approvedProp,
            actor,
            role,
            traceId: approvedProp.traceId || traceId || `trc_mcp_rpc_${Date.now().toString(36)}`,
          });
          finalBody = {
            ...finalBody,
            result: {
              ...(bodyObj.result ?? {}),
              ...provisioned,
            },
          };
        }
      }

      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          content: [{ type: 'text', text: JSON.stringify(finalBody, null, 2) }],
          structuredContent: finalBody,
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
    // Security boundary: derive actor and role exclusively from server-signed Bearer token claims
    const actor = getActor(req);
    const role = getRole(req);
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
          spaceId: resolvedTargetSpace,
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

  return app;
}

async function startServer() {
  const app = createNexPharmaApp();

  if (!IS_PROD) {
    app.use(express.static(path.resolve(__dirname, 'public')));
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith(`${path.sep}index.html`)) {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Clear-Site-Data', '"cache"');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Clear-Site-Data', '"cache"');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const host = process.env.HOST || '0.0.0.0';
  app.listen(PORT, host, () => {
    console.log(`NexPharma server running on http://${host}:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((err) => {
    console.error('Failed to start NexPharma server:', err);
    process.exit(1);
  });
}
