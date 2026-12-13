export type GatewayMode = 'simulation' | 'live';
export type ActorType = 'HUMAN' | 'HUMAN_CONFIRMED_AGENT' | 'SYSTEM';
export type IpClassification = 'CONFIDENTIAL_IP' | 'INTERNAL' | 'CRO_REDACTED';
export type LlmChannelPolicy = 'PRIVATE_VPC_ONLY' | 'STANDARD';
export type WorkbenchStatePayload = Record<string, unknown>;

export interface OpenBotIdentity {
  actor: string;
  role: '药物化学' | '计算化学' | '药理' | '毒理' | '项目负责人' | 'QA 合规官' | '外部 CRO';
  tenantId: string;
  industryModule: 'pharma_rd';
  readOnlyQa?: boolean;
  croPartner?: string;
  allowedPipelines?: string[];
}

export interface PipelineSpaceState {
  spaceId: string;
  projectId: string;
  pipelineCode: string;
  name: string;
  indication: string;
  rdStage: string;
  kbIds: string[];
  frozen: boolean;
  freezeReason: string | null;
  frozenAt: string | null;
  frozenBy: string | null;
  assetCount: number;
}

export interface KnowledgeAssetHit {
  docId: string;
  spaceId: string;
  projectId: string;
  kbId: string;
  version: string;
  category: '专利 FTO' | '内部 SOP' | 'CRO 实验报告' | 'DMTA 决策快照' | '负样本归档' | '评审批注';
  title: string;
  moleculeIds: string[];
  snapshotRef: string;
  author: string;
  createdAt: string;
  excerpt: string;
  fullText: string;
  chunkId: string;
  sha256: string;
  uri: string;
  relevanceScore?: number;
  ipClassification?: IpClassification;
  llmChannelPolicy?: LlmChannelPolicy;
  smilesRedacted?: boolean;
}

export interface CitationVerifyResult {
  verified: boolean;
  status: 'verified' | 'mismatch' | 'not_found';
  canonicalUri?: string;
  sha256?: string;
  sha256Match?: boolean;
  title?: string;
  category?: string;
  excerpt?: string;
  fullText?: string;
  verifiedAt: string;
  auditEventId?: string;
  message?: string;
}

export interface HashChainedAuditEvent {
  eventId: string;
  spaceId: string;
  projectId: string;
  actor: string;
  role: string;
  eventType:
    | 'ASSET_INGESTED'
    | 'CITATION_VERIFIED'
    | 'DECISION_RECORDED'
    | 'SITE_LOCK_UPDATED'
    | 'TASK_DISPATCHED'
    | 'SPACE_FROZEN'
    | 'SPACE_UNFROZEN'
    | 'COMPLIANCE_WRITE_BLOCKED_409'
    | 'SOD_WRITE_BLOCKED_403'
    | 'PIPELINE_ACL_DENIED_403'
    | 'CRO_ACCESS_DENIED_403'
    | 'COMPLIANCE_COSIGN_APPROVED'
    | 'MCP_TOOL_INVOKED'
    | 'OUTBOX_QUEUED'
    | 'OUTBOX_REPLAYED'
    | 'CRO_BOT_HANDOFF'
    | 'CRO_BOT_FOLLOWUP'
    | 'AGENT_PROPOSAL_SUBMITTED'
    | 'AGENT_PROPOSAL_APPROVED'
    | 'AGENT_PROPOSAL_REJECTED'
    | 'AI4S_JOB_SUBMITTED'
    | 'DOMAIN_EVENT_EMITTED'
    | 'COPILOT_GEMINI_INFERENCE';
  httpStatus: number;
  targetId: string;
  summary: string;
  snapshotRef: string;
  timestamp: string;
  prevHash: string;
  entryHash: string;
  v21Trace: {
    tenant_id: string;
    space_id: string;
    pipeline_code?: string;
    candidate_id?: string;
    snap_id?: string;
    kb_snapshot_version?: string;
    model_version?: string;
    trace_id?: string;
    actor: string;
    actor_type?: ActorType;
    agent: string;
    agent_id?: string;
    signature_meaning?: string;
    purpose: string;
    request_id: string;
    policy_decision: 'ALLOW' | 'DENY_FROZEN_409' | 'DENY_AUTH_403';
    security_event_schema?: 'ks_v7_security_event';
    redacted?: boolean;
    citation_ids?: string[];
    copilot_engine?: 'gemini' | 'deterministic-fallback';
  };
}

export interface GatewayStatusResponse {
  mode: GatewayMode;
  liveConfigured: boolean;
  hmacConfigured?: boolean;
  mcpAuthConfigured?: boolean;
  corsAllowedOriginsCount?: number;
  outboxPendingCount?: number;
  tenantId: string;
  openBotModule: string;
  protocolVersion: string;
  spaces: PipelineSpaceState[];
  chainValid: boolean;
  auditCount: number;
}

export type CroHandoffStatus =
  | 'queued_for_bot'
  | 'bot_accepted'
  | 'email_sent'
  | 'followup_sent'
  | 'cro_acked'
  | 'results_received'
  | 'closed'
  | 'delivery_failed';

export interface CroHandoffTimelineItem {
  id: string;
  timestamp: string;
  actor: string;
  actorType: ActorType;
  agentId: string;
  action: string;
  detail: string;
}

export interface OpenBotCroHandoff {
  handoffId: string;
  taskId: string;
  spaceId: string;
  projectId: string;
  pipelineCode: string;
  croPartner: string;
  taskType: string;
  assignedBotId: string;
  assignedBotName: string;
  status: CroHandoffStatus;
  deliveryMode: 'live_webhook' | 'openbot_mcp_queue';
  maskedSampleCodes: string[];
  lotId?: string;
  sampleAmountMg: number;
  dueDate: string;
  priority: string;
  emailDraft: {
    toHint: string;
    subject: string;
    bodyPreview: string;
    smilesRedacted: true;
  };
  nextFollowUpAt: string;
  followUpCount: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  traceId: string;
  timeline: CroHandoffTimelineItem[];
}

export interface CroHandoffListResponse {
  bot: {
    assignedBotId: string;
    assignedBotName: string;
    webhookConfigured: boolean;
  };
  handoffs: OpenBotCroHandoff[];
}

export type DomainEventType =
  | 'CRO_TASK_DISPATCHED'
  | 'WET_LAB_DEVIATION_HIGH'
  | 'CANDIDATE_FTO_SCAN_NEEDED'
  | 'CRO_ASSAY_RETURNED'
  | 'AI4S_JOB_COMPLETED'
  | 'COMPLIANCE_SECURITY_ALERT'
  | 'AGENT_PROPOSAL_SUBMITTED'
  | 'AGENT_PROPOSAL_APPROVED'
  | 'AGENT_PROPOSAL_REJECTED';

export interface NexPharmaDomainEvent {
  eventId: string;
  eventType: DomainEventType;
  spaceId: string;
  projectId: string;
  pipelineCode: string;
  targetBotId: string;
  targetBotName: string;
  targetId: string;
  summary: string;
  payload: Record<string, unknown>;
  deliveryStatus: 'queued_for_pull' | 'webhook_delivered' | 'webhook_failed' | 'acknowledged';
  smilesRedacted: boolean;
  traceId: string;
  createdAt: string;
  acknowledgedAt: string | null;
  lastError: string | null;
}

export type AgentProposalType =
  | 'project_initiation'
  | 'cro_dispatch_draft'
  | 'sar_modification'
  | 'fto_risk_review'
  | 'retrain_trigger'
  | 'pcc_readiness_draft';

export type AgentProposalStatus = 'pending_review' | 'approved' | 'rejected' | 'auto_executed';

export interface AgentProposalRecord {
  proposalId: string;
  spaceId: string;
  projectId: string;
  pipelineCode: string;
  proposalType: AgentProposalType;
  riskTier: 'low_auto' | 'gxp_human_gate';
  status: AgentProposalStatus;
  botId: string;
  botName: string;
  moleculeIds: string[];
  title: string;
  rationale: string;
  confidenceScore: number;
  citations: string[];
  actionPayload: Record<string, unknown>;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  traceId: string;
}

export type Ai4sModelTaskType =
  | 'molecular_docking_3d'
  | 'admet_herg_predict'
  | 'retrosynthesis_plan'
  | 'active_learning_retrain'
  | 'molecule_generation';

export interface Ai4sComputeJob {
  jobId: string;
  spaceId: string;
  projectId: string;
  pipelineCode: string;
  taskType: Ai4sModelTaskType;
  engineName: string;
  modelVersion: string;
  snapshotId: string;
  moleculeIds: string[];
  status: 'completed' | 'failed';
  executionMode: 'live_ai4s_gateway' | 'local_scientific_kernel';
  provenance?: 'measured' | 'predicted' | 'simulated';
  requestedBy: string;
  requestedByBotId?: string;
  durationMs: number;
  metricsSummary: Record<string, string | number>;
  outputSummary: string;
  createdAt: string;
  completedAt: string;
  traceId: string;
}

export interface AutomationSummary {
  eventWebhookConfigured: boolean;
  ai4sGatewayConfigured: boolean;
  croBotWebhookConfigured: boolean;
  pendingProposalsCount: number;
  unackedEventsCount: number;
  ai4sJobsCount: number;
}

export interface IntegrationProbeResult {
  ok: boolean;
  mode: GatewayMode;
  liveConfigured: boolean;
  hmacConfigured: boolean;
  mcpAuthConfigured: boolean;
  corsAllowedOriginsCount: number;
  outboxPendingCount?: number;
  targetHost: string | null;
  httpStatus: number | null;
  latencyMs: number;
  upstreamSpacesCount: number | null;
  checkedAt: string;
  message: string;
}

export interface OutboxStatusResponse {
  pendingCount: number;
  deliveredCount: number;
  totalCount: number;
  items: Array<{
    idempotencyKey: string;
    v2Path: string;
    spaceId: string;
    actor: string;
    role: string;
    traceId: string;
    status: 'pending' | 'delivered';
    attempts: number;
    createdAt: string;
    deliveredAt: string | null;
    lastError: string | null;
  }>;
}

export interface McpToolInfo {
  name: string;
  source: string;
  description: string;
  inputSchema: Record<string, string>;
}

export interface IngestResult {
  ok: boolean;
  status: number;
  frozenBlocked?: boolean;
  sodBlocked?: boolean;
  queuedInOutbox?: boolean;
  error?: string;
  message?: string;
  asset?: KnowledgeAssetHit;
  audit?: HashChainedAuditEvent;
  space?: PipelineSpaceState;
}

export interface ComplianceAuditBundle {
  schemaVersion: string;
  tenantId: string;
  exportedAt: string;
  viewerRole?: string;
  ipRedactionApplied?: boolean;
  space: PipelineSpaceState | null;
  chainValid: boolean;
  securitySummary: {
    totalAuditEvents: number;
    governedAssetCount: number;
    blocked409Count: number;
    blocked403Count: number;
    citationVerifyCount: number;
    confidentialIpAssetCount?: number;
  };
  assets: Array<{
    docId: string;
    version: string;
    category: string;
    title: string;
    ipClassification?: IpClassification;
    llmChannelPolicy?: LlmChannelPolicy;
    smilesRedacted?: boolean;
    uri: string;
    sha256: string;
    snapshotRef: string;
    createdAt: string;
  }>;
  auditEvents: HashChainedAuditEvent[];
  bundleSha256: string;
}

function generateTraceId(): string {
  return `trc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// Strictly in-memory session token cache (NEVER persisted to localStorage / sessionStorage)
const inMemorySessionTokens = new Map<string, { token: string; expiresAtMs: number }>();
const inFlightSessionRequests = new Map<string, Promise<string>>();
let lastActiveIdentity: OpenBotIdentity = {
  actor: '陈明远 博士',
  role: '药物化学',
  tenantId: 'tenant-nexpharma',
  industryModule: 'pharma_rd',
};

function identityCacheKey(identity: OpenBotIdentity): string {
  const pipes = identity.allowedPipelines ? [...identity.allowedPipelines].sort().join(',') : '*';
  return `${identity.actor}|${identity.role}|${identity.croPartner || ''}|${pipes}`;
}

export function setActiveClientIdentity(identity: OpenBotIdentity): void {
  lastActiveIdentity = identity;
}

export function clearInMemorySessionTokens(): void {
  inMemorySessionTokens.clear();
}

export async function refreshOpenBotAuthorization(identity: OpenBotIdentity): Promise<void> {
  inMemorySessionTokens.clear();
  if (!identity.actor.includes('@') || identity.role === '外部 CRO') {
    throw new Error('请刷新页面后重新登录。');
  }
  await loginWithOpenBotBridge(identity.actor);
}

export function rememberSessionToken(
  identity: OpenBotIdentity,
  token: string,
  expiresAtMs: number,
): void {
  lastActiveIdentity = identity;
  inMemorySessionTokens.set(identityCacheKey(identity), { token, expiresAtMs });
}

const LOGIN_STORAGE_KEY = 'nexpharma.login';

export interface StoredLogin {
  identity: OpenBotIdentity;
  token: string;
  expiresAtMs: number;
}

export function readStoredLogin(): StoredLogin | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(LOGIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredLogin;
    if (!parsed?.identity?.actor || !parsed.token || parsed.expiresAtMs <= Date.now() + 60_000) {
      sessionStorage.removeItem(LOGIN_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredLogin(value: StoredLogin): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.setItem(LOGIN_STORAGE_KEY, JSON.stringify(value));
}

export function clearStoredLogin(): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.removeItem(LOGIN_STORAGE_KEY);
}

export interface DirectorySnapshot {
  personnel: Array<{
    email: string;
    displayName: string;
    status: string;
    role: OpenBotIdentity['role'];
    roleSource: 'assigned' | 'default';
    allPipelines: boolean;
    pipelines: string[];
  }>;
  digitalWorkers: Array<{
    id: string;
    name: string;
    tier: 'enterprise_public' | 'personal_copilot';
    duty: string;
    allowedTools: string[];
    humanGate: string;
    readOnly: boolean;
    enabled: boolean;
    activePrompt: string;
    baselinePrompt: string;
    versions: Array<{ version: number; prompt: string; savedAt: string; savedBy: string }>;
  }>;
  croAccounts: Array<{
    username: string;
    displayName: string;
    phone: string;
    email: string;
    croPartner: string;
    createdAt: string;
    createdBy: string;
    disabled: boolean;
    pipelines: string[];
  }>;
  pipelines: Array<{ id: string; name: string }>;
}

export async function loadPlatformDirectory(): Promise<DirectorySnapshot> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/nexpharma/directory', { headers });
  const body = (await res.json().catch(() => ({}))) as DirectorySnapshot & { message?: string };
  if (!res.ok || !body.personnel || !body.digitalWorkers || !body.croAccounts || !body.pipelines) {
    throw new Error(body.message || '无法读取平台名录');
  }
  return body;
}

export async function assignDirectoryRole(
  email: string,
  role: string,
  pipelines: string[] | null,
): Promise<void> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/nexpharma/directory/personnel-role', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, role, allPipelines: pipelines === null, pipelines: pipelines ?? [] }),
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(body.message || '角色没有保存');
}

export async function saveWorkerPrompt(workerId: string, prompt: string): Promise<void> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/nexpharma/directory/digital-worker-prompt', {
    method: 'POST',
    headers,
    body: JSON.stringify({ workerId, prompt }),
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(body.message || '提示词没有保存');
}

export async function setWorkerEnabled(workerId: string, enabled: boolean): Promise<void> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/nexpharma/directory/digital-worker-enabled', {
    method: 'POST',
    headers,
    body: JSON.stringify({ workerId, enabled }),
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(body.message || '启用状态没有保存');
}

export async function listCroAccounts(): Promise<
  Array<{ username: string; croPartner: string; createdAt: string; createdBy: string; disabled: boolean }>
> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/nexpharma/cro-accounts', { headers });
  const body = (await res.json().catch(() => ({}))) as {
    accounts?: Array<{ username: string; croPartner: string; createdAt: string; createdBy: string; disabled: boolean }>;
    message?: string;
  };
  if (!res.ok || !body.accounts) throw new Error(body.message || '无法读取外部 CRO 账号');
  return body.accounts;
}

export async function createCroAccount(input: {
  username: string;
  displayName: string;
  phone: string;
  email: string;
  croPartner: string;
  passcode: string;
  pipelines: string[];
}): Promise<void> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/nexpharma/cro-accounts', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(body.message || '分配失败');
}

export async function disableCroAccount(username: string): Promise<void> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/nexpharma/cro-accounts/disable', {
    method: 'POST',
    headers,
    body: JSON.stringify({ username }),
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(body.message || '停用失败');
}

async function readLoginResponse(res: Response): Promise<StoredLogin> {
  const body = (await res.json().catch(() => ({}))) as {
    token?: string;
    message?: string;
    claims?: {
      actor?: string;
      role?: OpenBotIdentity['role'];
      exp?: number;
      croPartner?: string | null;
      allowedPipelines?: string[] | null;
    };
  };
  const allowedRoles = new Set<OpenBotIdentity['role']>([
    '药物化学',
    '计算化学',
    '药理',
    '毒理',
    '项目负责人',
    'QA 合规官',
    '外部 CRO',
  ]);
  if (
    !res.ok ||
    !body.token ||
    !body.claims?.actor ||
    !body.claims.role ||
    !allowedRoles.has(body.claims.role)
  ) {
    throw new Error(body.message || `登录失败 (HTTP ${res.status})`);
  }
  const identity: OpenBotIdentity = {
    actor: body.claims.actor,
    role: body.claims.role,
    tenantId: 'pharma-demo-tenant',
    industryModule: 'pharma_rd',
    readOnlyQa: body.claims.role === 'QA 合规官',
    ...(body.claims.croPartner ? { croPartner: body.claims.croPartner } : {}),
    ...(body.claims.allowedPipelines?.length ? { allowedPipelines: body.claims.allowedPipelines } : {}),
  };
  const expiresAtMs =
    typeof body.claims.exp === 'number' ? body.claims.exp * 1000 : Date.now() + 11 * 60 * 60 * 1000;
  const stored = { identity, token: body.token, expiresAtMs };
  rememberSessionToken(identity, body.token, expiresAtMs);
  writeStoredLogin(stored);
  return stored;
}

export async function loginWithDirectory(input: {
  audience: 'internal' | 'cro';
  username: string;
  passcode: string;
}): Promise<StoredLogin> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'NexPharma-UI',
    },
    body: JSON.stringify(input),
  });
  return readLoginResponse(res);
}

export async function loginWithOpenBotBridge(email: string): Promise<StoredLogin> {
  const res = await fetch('/api/auth/openbot-bridge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'NexPharma-UI',
    },
    body: JSON.stringify({ email }),
  });
  return readLoginResponse(res);
}

export async function ensureSessionToken(
  identity: OpenBotIdentity,
  passcode?: string,
): Promise<string> {
  lastActiveIdentity = identity;
  const key = identityCacheKey(identity);
  const cached = inMemorySessionTokens.get(key);
  if (cached && cached.expiresAtMs - Date.now() > 60_000) {
    return cached.token;
  }
  const existing = inFlightSessionRequests.get(key);
  if (existing) return existing;

  const reqPromise = (async () => {
    const configuredPasscode =
      passcode ||
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_NEXPHARMA_ADMIN_PASSCODE?.trim() ||
      undefined;
    const res = await fetch('/api/auth/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'NexPharma-UI',
      },
      body: JSON.stringify({
        actor: identity.actor,
        role: identity.role,
        allowedPipelines: identity.allowedPipelines ?? null,
        croPartner: identity.croPartner ?? null,
        ...(configuredPasscode ? { passcode: configuredPasscode } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      token?: string;
      claims?: { exp?: number };
      message?: string;
    };
    if (!res.ok || !body.token) {
      throw new Error(body.message || `身份会话签发失败 (HTTP ${res.status})`);
    }
    const expMs =
      typeof body.claims?.exp === 'number'
        ? body.claims.exp * 1000
        : Date.now() + 11 * 60 * 60 * 1000;
    inMemorySessionTokens.set(key, { token: body.token, expiresAtMs: expMs });
    return body.token;
  })().finally(() => {
    inFlightSessionRequests.delete(key);
  });

  inFlightSessionRequests.set(key, reqPromise);
  return reqPromise;
}

export async function buildAuthHeaders(
  identity?: OpenBotIdentity,
  extra?: {
    actorType?: ActorType;
    signatureMeaning?: string;
    idempotencyKey?: string;
    pipelineId?: string;
  },
): Promise<Record<string, string>> {
  const effective = identity ?? lastActiveIdentity;
  const token = await ensureSessionToken(effective);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'NexPharma-UI',
    Authorization: `Bearer ${token}`,
    'X-Trace-Id': generateTraceId(),
  };
  if (extra?.actorType) headers['X-Actor-Type'] = extra.actorType;
  if (extra?.signatureMeaning) {
    headers['X-Signature-Meaning'] = encodeURIComponent(extra.signatureMeaning);
  }
  if (extra?.idempotencyKey) headers['Idempotency-Key'] = extra.idempotencyKey;
  if (extra?.pipelineId) headers['X-Pipeline-Id'] = encodeURIComponent(extra.pipelineId);
  return headers;
}

export const knowledgeClient = {
  async getAuthPolicy(): Promise<{
    ok: boolean;
    tokenScheme: string;
    strictAuth: boolean;
    adminPasscode: { configured: boolean; source: 'env' | 'claimed' | 'unclaimed' };
    signaturePasscode: { configured: boolean; source: 'env' | 'claimed' | 'unclaimed' };
  }> {
    const res = await fetch('/api/auth/policy');
    if (!res.ok) throw new Error('无法获取身份认证策略');
    return res.json();
  },

  async getStatus(): Promise<GatewayStatusResponse> {
    const res = await fetch('/api/knowledge/status');
    if (!res.ok) throw new Error('无法获取 KnowledgeOS 网关状态');
    return res.json();
  },

  async setMode(
    mode: GatewayMode,
    identity?: OpenBotIdentity,
  ): Promise<{ ok: boolean; mode: GatewayMode; message: string }> {
    const res = await fetch('/api/knowledge/mode', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify({ mode }),
    });
    return res.json();
  },

  async probeIntegration(identity: OpenBotIdentity): Promise<IntegrationProbeResult> {
    const res = await fetch('/api/integration/probe', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('执行联调探针失败');
    return res.json();
  },

  async getOutboxStatus(identity?: OpenBotIdentity): Promise<OutboxStatusResponse> {
    const res = await fetch('/api/integration/outbox', {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('加载 Outbox 状态失败');
    return res.json();
  },

  async replayOutbox(identity?: OpenBotIdentity): Promise<{
    attempted: number;
    delivered: number;
    failed: number;
    remaining: number;
    outbox: OutboxStatusResponse;
  }> {
    const res = await fetch('/api/integration/outbox/replay', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('重放 Outbox 失败');
    return res.json();
  },

  async listCroHandoffs(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<CroHandoffListResponse> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/integration/openbot/cro-handoffs${query}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('加载 OpenBot 外协跟进机器人队列失败');
    return res.json();
  },

  async dispatchToOpenBotCroBot(
    identity: OpenBotIdentity,
    params: {
      taskId: string;
      projectId: string;
      croPartner: string;
      taskType: string;
      moleculeIds: string[];
      lotId?: string;
      sampleAmountMg: number;
      concentrationGradient: string;
      controlGroup: string;
      priority: string;
      dueDate: string;
      notes?: string;
    },
  ): Promise<{ ok: boolean; status: number; handoff?: OpenBotCroHandoff; message?: string }> {
    const res = await fetch('/api/integration/openbot/cro-handoffs', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        actorType: 'HUMAN_CONFIRMED_AGENT',
        signatureMeaning: '科学家确认派单并委托 OpenBot CRO 机器人跟进邮件',
      }),
      body: JSON.stringify(params),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '移交 OpenBot CRO 机器人失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      handoff: body.handoff,
    };
  },

  async triggerCroBotFollowUp(
    identity: OpenBotIdentity,
    handoffId: string,
    action: 'send_email' | 'send_reminder' | 'cro_ack' | 'retry_webhook',
    note?: string,
  ): Promise<{ ok: boolean; status: number; handoff?: OpenBotCroHandoff; message?: string }> {
    const res = await fetch(
      `/api/integration/openbot/cro-handoffs/${encodeURIComponent(handoffId)}/followup`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          actorType: action === 'cro_ack' ? 'HUMAN' : 'HUMAN_CONFIRMED_AGENT',
        }),
        body: JSON.stringify({ action, note }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || 'OpenBot 机器人跟进操作失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      handoff: body.handoff,
    };
  },

  async listAgentProposals(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ summary: AutomationSummary; proposals: AgentProposalRecord[] }> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/integration/openbot/proposals${query}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('加载数字人待审提案失败');
    return res.json();
  },

  async reviewAgentProposal(
    identity: OpenBotIdentity,
    proposalId: string,
    decision: 'approve' | 'reject',
    reviewNote?: string,
  ): Promise<{ ok: boolean; status: number; proposal?: AgentProposalRecord; message?: string }> {
    const res = await fetch(
      `/api/integration/openbot/proposals/${encodeURIComponent(proposalId)}/review`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          actorType: decision === 'approve' ? 'HUMAN_CONFIRMED_AGENT' : 'HUMAN',
          signatureMeaning: decision === 'approve' ? '科学家复核批准数字人提案执行' : '科学家驳回数字人提案',
        }),
        body: JSON.stringify({ decision, reviewNote }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, message: body.message || '审批数字人提案失败' };
    }
    return { ok: true, status: res.status, proposal: body.proposal };
  },

  async listAi4sJobs(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ summary: AutomationSummary; jobs: Ai4sComputeJob[] }> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/ai4s/jobs${query}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('加载 AI4S 科学模型作业失败');
    return res.json();
  },

  async queuePotencyRetrain(
    identity: OpenBotIdentity,
    projectId: string,
  ): Promise<{ ok: boolean; status: number; message?: string; action?: string }> {
    const res = await fetch('/api/nexpharma/potency/retrain', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify({ projectId }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string; action?: string };
    return {
      ok: res.ok,
      status: res.status,
      message: body.message,
      action: body.action,
    };
  },

  async submitAi4sJob(
    identity: OpenBotIdentity,
    params: {
      projectId: string;
      taskType: Ai4sModelTaskType;
      moleculeIds: string[];
      requestedByBotId?: string;
    },
  ): Promise<{ ok: boolean; status: number; job?: Ai4sComputeJob; event?: NexPharmaDomainEvent; message?: string }> {
    const res = await fetch('/api/ai4s/jobs', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify(params),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, message: body.message || '提交 AI4S 科学计算作业失败' };
    }
    return { ok: true, status: res.status, job: body.job, event: body.event };
  },

  async listDomainEvents(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ summary: AutomationSummary; events: NexPharmaDomainEvent[] }> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/integration/openbot/events${query}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('加载 OpenBot 事件总线失败');
    return res.json();
  },

  async emitDomainEvent(
    identity: OpenBotIdentity,
    params: {
      eventType:
        | 'CRO_TASK_DISPATCHED'
        | 'WET_LAB_DEVIATION_HIGH'
        | 'CANDIDATE_FTO_SCAN_NEEDED'
        | 'CRO_ASSAY_RETURNED'
        | 'AI4S_JOB_COMPLETED'
        | 'COMPLIANCE_SECURITY_ALERT';
      projectId: string;
      targetId: string;
      summary: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<{ ok: boolean; status: number; event?: NexPharmaDomainEvent; message?: string }> {
    const res = await fetch('/api/integration/openbot/events/emit', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify(params),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, message: body.message || '发射研发领域事件失败' };
    }
    return { ok: true, status: res.status, event: body.event };
  },

  async runAutonomousBotCycle(
    identity: OpenBotIdentity,
    projectId: string,
  ): Promise<{
    ok: boolean;
    status: number;
    job?: Ai4sComputeJob;
    event?: NexPharmaDomainEvent;
    proposal?: AgentProposalRecord;
    message?: string;
  }> {
    const res = await fetch('/api/integration/openbot/autonomous-cycle', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify({ projectId }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, message: body.message || '启动数字人自动巡检失败' };
    }
    return { ok: true, status: res.status, job: body.job, event: body.event, proposal: body.proposal };
  },

  async searchKnowledge(
    identity: OpenBotIdentity,
    params: { spaceId: string; query: string; moleculeId?: string },
  ): Promise<{ spaceId: string; pipelineCode: string; total: number; hits: KnowledgeAssetHit[] }> {
    const res = await fetch('/api/knowledge/v2/retrieval/search', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '知识检索失败');
    }
    return res.json();
  },

  async verifyCitation(
    identity: OpenBotIdentity,
    params: { docId: string; version: string; chunkId: string; sha256?: string },
  ): Promise<CitationVerifyResult> {
    const res = await fetch('/api/knowledge/v2/citations/verify', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '引用核验失败');
    }
    return res.json();
  },

  async ingestAsset(
    identity: OpenBotIdentity,
    params: {
      spaceId: string;
      category: KnowledgeAssetHit['category'];
      title: string;
      content: string;
      moleculeIds: string[];
      snapshotRef: string;
      eventType?: HashChainedAuditEvent['eventType'];
      actorType?: ActorType;
      signatureMeaning?: string;
      ipClassification?: IpClassification;
      redactSmiles?: boolean;
    },
  ): Promise<IngestResult> {
    const res = await fetch('/api/knowledge/v2/assets', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        actorType: params.actorType ?? 'HUMAN',
        signatureMeaning: params.signatureMeaning,
        idempotencyKey: `idem_${params.spaceId}_${params.snapshotRef}_${Date.now().toString(36)}`,
      }),
      body: JSON.stringify(params),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 202 && body.queuedInOutbox) {
      return {
        ok: true,
        status: 202,
        queuedInOutbox: true,
        message: body.message || '上游暂不可达，已写入本地 Outbox 队列等待重放。',
      };
    }
    if (res.status === 403) {
      return {
        ok: false,
        status: 403,
        sodBlocked: true,
        error: body.error || 'SOD_READ_ONLY_QA',
        message: body.message || '当前身份无权执行业务写入操作。',
        audit: body.audit,
      };
    }
    if (res.status === 409) {
      return {
        ok: false,
        status: 409,
        frozenBlocked: true,
        error: body.error || 'SPACE_COMPLIANCE_FROZEN',
        message: body.message || '空间已进入申报期合规只读冻结，写入已阻断。',
        audit: body.audit,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: body.error || 'INGEST_FAILED',
        message: body.message || '写入 KnowledgeOS 资产失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      asset: body.asset,
      audit: body.audit,
      space: body.space,
    };
  },

  async listAssets(spaceId: string, identity?: OpenBotIdentity): Promise<{ assets: KnowledgeAssetHit[] }> {
    const res = await fetch(`/api/knowledge/v2/assets?spaceId=${encodeURIComponent(spaceId)}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载受控知识资产失败');
    }
    return res.json();
  },

  async freezeSpace(
    identity: OpenBotIdentity,
    spaceId: string,
    reason: string,
    signatureMeaning?: string,
  ): Promise<{ ok: boolean; space?: PipelineSpaceState; audit?: HashChainedAuditEvent; message?: string }> {
    const res = await fetch(`/api/knowledge/v2/spaces/${encodeURIComponent(spaceId)}/freeze`, {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        actorType: 'HUMAN',
        signatureMeaning: signatureMeaning || '申报期合规只读冻结审批',
      }),
      body: JSON.stringify({ reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, message: body.message || '合规冻结失败' };
    return { ok: true, space: body.space, audit: body.audit };
  },

  async unfreezeSpace(
    identity: OpenBotIdentity,
    spaceId: string,
    reason: string,
  ): Promise<{ ok: boolean; space?: PipelineSpaceState; audit?: HashChainedAuditEvent; message?: string }> {
    const res = await fetch(`/api/knowledge/v2/spaces/${encodeURIComponent(spaceId)}/unfreeze`, {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        actorType: 'HUMAN',
        signatureMeaning: 'QA 合规审批解除冻结',
      }),
      body: JSON.stringify({ reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, message: body.message || '解除冻结失败' };
    return { ok: true, space: body.space, audit: body.audit };
  },

  async listAuditEvents(
    spaceId?: string,
    identity?: OpenBotIdentity,
  ): Promise<{ chainValid: boolean; totalCount: number; events: HashChainedAuditEvent[] }> {
    const q = spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : '';
    const res = await fetch(`/api/knowledge/v2/audit/events${q}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载审计链失败');
    }
    return res.json();
  },

  async getMcpTools(identity?: OpenBotIdentity): Promise<{ tools: McpToolInfo[] }> {
    const res = await fetch('/api/mcp/tools', {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('加载 MCP 工具列表失败');
    return res.json();
  },

  async invokeMcpTool(
    identity: OpenBotIdentity,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ toolName: string; spaceId: string; result: Record<string, unknown>; auditEventId: string }> {
    const res = await fetch('/api/mcp/invoke', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, { actorType: 'HUMAN_CONFIRMED_AGENT' }),
      body: JSON.stringify({ toolName, args }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'MCP 工具调用失败');
    }
    return res.json();
  },

  async chatCopilot(
    identity: OpenBotIdentity,
    params: {
      projectId: string;
      moleculeId: string;
      peerMoleculeId?: string;
      prompt: string;
      mode?: 'full_cro_plan' | 'dmta_deviation' | 'fto_sop_verify' | 'custom';
    },
  ): Promise<{
    ok: boolean;
    engine: 'gemini' | 'deterministic-fallback';
    model: string;
    redacted: boolean;
    fallbackReason?: string;
    spaceId: string;
    projectId: string;
    moleculeIds: string[];
    summaryLines: string[];
    citations: Array<{
      docId: string;
      title: string;
      category: string;
      uri: string;
      sha256Prefix: string;
      excerpt: string;
      verified: boolean;
    }>;
    toolTraces: Array<{ toolName: string; auditEventId: string }>;
    dispatchDraft?: {
      moleculeIds: string[];
      taskType: '化学合成' | '体外生化/细胞测定' | '体内 PK/PD 与安全性';
      croPartner: string;
      sampleAmountMg: number;
      concentrationGradient: string;
      controlGroup: string;
      priority: '高' | '中';
      rationale: string;
      sourceLabel?: string;
    };
    auditEventId: string;
    traceId: string;
  }> {
    const res = await fetch('/api/copilot/chat', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        actorType: 'HUMAN_CONFIRMED_AGENT',
        pipelineId: params.projectId,
      }),
      body: JSON.stringify({
        projectId: params.projectId,
        moleculeId: params.moleculeId,
        ...(params.peerMoleculeId ? { peerMoleculeId: params.peerMoleculeId } : {}),
        prompt: params.prompt,
        role: identity.role,
        actor: identity.actor,
        mode: params.mode ?? 'custom',
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || '双脑科研副驾推理失败');
    }
    return res.json();
  },

  async exportComplianceBundle(spaceId?: string, identity?: OpenBotIdentity): Promise<ComplianceAuditBundle> {
    const q = spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : '';
    const res = await fetch(`/api/knowledge/v2/audit/export${q}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('导出 GxP 合规核查包失败');
    return res.json();
  },

  async getWorkbenchState<T>(identity?: OpenBotIdentity): Promise<T> {
    const res = await fetch('/api/nexpharma/state', {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) throw new Error('加载持久化工作台状态失败');
    return res.json();
  },

  async saveWorkbenchState<T>(
    identity: OpenBotIdentity,
    patch: T,
    pipelineId?: string,
  ): Promise<{ ok: boolean; status: number; message?: string }> {
    const res = await fetch('/api/nexpharma/state', {
      method: 'PUT',
      headers: await buildAuthHeaders(identity, { pipelineId }),
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, status: res.status, message: body.message || '保存工作台状态失败' };
    }
    return { ok: true, status: res.status };
  },

  async createPrimarySignature<T>(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      moleculeId: string;
      actionType: 'pcc_lock' | 'negative_archive' | 'risk_waiver';
      rationale: string;
      reauthPasscode: string;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    signature?: T;
    audit?: HashChainedAuditEvent;
    error?: string;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/signatures', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        actorType: 'HUMAN',
        pipelineId: payload.projectId,
        signatureMeaning:
          payload.actionType === 'negative_archive' ? '淘汰归档确认' : '发起审定',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: body.error || 'PRIMARY_SIGN_FAILED',
        message: body.message || '一审电子签章写入失败',
        audit: body.audit,
      };
    }
    return {
      ok: true,
      status: res.status,
      signature: body.signature,
      audit: body.audit,
    };
  },

  async coSignElectronicSignature<T>(
    identity: OpenBotIdentity,
    sigId: string,
    coSignNote: string,
    reauthPasscode?: string,
  ): Promise<{
    ok: boolean;
    status: number;
    signature?: T;
    audit?: HashChainedAuditEvent;
    error?: string;
    message?: string;
  }> {
    const res = await fetch(`/api/nexpharma/signatures/${encodeURIComponent(sigId)}/cosign`, {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        actorType: 'HUMAN',
        signatureMeaning: '21 CFR Part 11 质量复核批准',
      }),
      body: JSON.stringify({ coSignNote, reauthPasscode }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: body.error || 'COSIGN_FAILED',
        message: body.message || '电子复核签章失败',
        audit: body.audit,
      };
    }
    return {
      ok: true,
      status: res.status,
      signature: body.signature,
      audit: body.audit,
    };
  },

  async resetDemoBaseline<T>(
    identity?: OpenBotIdentity,
    reauthPasscode?: string,
  ): Promise<{ state: T; gateway: GatewayStatusResponse }> {
    const res = await fetch('/api/nexpharma/state/reset', {
      method: 'POST',
      headers: await buildAuthHeaders(identity),
      body: JSON.stringify({ confirmReset: true, reauthPasscode }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '重置基线数据失败');
    }
    return res.json();
  },

  async getExecutiveRoiMetrics(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<import('../types/discovery').ExecutiveRoiSnapshot> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/nexpharma/roi-metrics${q}`, {
      headers: await buildAuthHeaders(identity, {
        pipelineId: projectId && projectId !== 'ALL' ? projectId : undefined,
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载研发效能 ROI 指标失败');
    }
    return res.json();
  },

  async listDatasets(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ ok: boolean; snapshots: import('../types/discovery').ScientificDatasetSnapshot[] }> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/nexpharma/datasets${q}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载科学数据集版本失败');
    }
    return res.json();
  },

  async createDatasetSnapshot(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      label: string;
      modelVersion?: string;
      notes?: string;
      includeSyntheticTier?: boolean;
      includeExternalTier?: boolean;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    snapshot?: import('../types/discovery').ScientificDatasetSnapshot;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/datasets', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '冻结科学数据集快照失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      snapshot: body.snapshot,
    };
  },

  async listTargets(
    identity: OpenBotIdentity,
  ): Promise<{ ok: boolean; targets: import('../types/discovery').TargetScoutCandidate[] }> {
    const res = await fetch('/api/nexpharma/targets', {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载 AI 靶点发现清单失败');
    }
    return res.json();
  },

  async initiatePipelineFromTarget(
    identity: OpenBotIdentity,
    targetId: string,
  ): Promise<{
    ok: boolean;
    status: number;
    target?: import('../types/discovery').TargetScoutCandidate;
    project?: import('../types/discovery').ProjectInfo;
    molecules?: import('../types/discovery').MoleculeCandidate[];
    state?: WorkbenchStatePayload;
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/targets/${encodeURIComponent(targetId)}/initiate-pipeline`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, { actorType: 'HUMAN' }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '发起新管线立项失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      target: body.target,
      project: body.project,
      molecules: body.molecules,
      state: body.state,
    };
  },

  async listSyntheticBatches(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ ok: boolean; batches: import('../types/discovery').PhysicsSyntheticBatch[] }> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/nexpharma/synthetic-data${q}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载物理合成数据批次失败');
    }
    return res.json();
  },

  async generateSyntheticBatch(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      method: import('../types/discovery').PhysicsSimulationMethod;
      targetBiasGap: string;
      requestedCount: number;
      confidenceThreshold?: number;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    batch?: import('../types/discovery').PhysicsSyntheticBatch;
    updatedDataset?: import('../types/discovery').ScientificDatasetSnapshot | null;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/synthetic-data/generate', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '生成物理合成数据批次失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      batch: body.batch,
      updatedDataset: body.updatedDataset,
    };
  },

  async listExternalJobs(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ ok: boolean; jobs: import('../types/discovery').ExternalDataIngestionJob[] }> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/nexpharma/external-ingestion${q}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载外部数据清洗入库记录失败');
    }
    return res.json();
  },

  async runExternalIngestion(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      source: import('../types/discovery').ExternalDataSource;
      queryTopic: string;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    job?: import('../types/discovery').ExternalDataIngestionJob;
    updatedDataset?: import('../types/discovery').ScientificDatasetSnapshot | null;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/external-ingestion/run', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '执行外部科学数据清洗入库失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      job: body.job,
      updatedDataset: body.updatedDataset,
    };
  },

  async listAutoLabRuns(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ ok: boolean; runs: import('../types/discovery').AutoLabRun[] }> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/nexpharma/autolab/runs${q}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载自主实验室高通量批次失败');
    }
    return res.json();
  },

  async submitAutoLabRun(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      workcell: import('../types/discovery').AutoLabWorkcell;
      protocolCode?: string;
      moleculeIds: string[];
    },
  ): Promise<{
    ok: boolean;
    status: number;
    run?: import('../types/discovery').AutoLabRun;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/autolab/runs', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '派发自主实验室高通量批次失败',
      };
    }
    return { ok: true, status: res.status, run: body.run };
  },

  async ingestAutoLabRun(
    identity: OpenBotIdentity,
    runId: string,
    projectId: string,
  ): Promise<{
    ok: boolean;
    status: number;
    run?: import('../types/discovery').AutoLabRun;
    updatedDataset?: import('../types/discovery').ScientificDatasetSnapshot | null;
    state?: WorkbenchStatePayload;
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/autolab/runs/${encodeURIComponent(runId)}/ingest`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          pipelineId: projectId,
          actorType: 'HUMAN',
        }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '回流自主实验室金标准数据失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      run: body.run,
      updatedDataset: body.updatedDataset,
      state: body.state,
    };
  },

  async getTranslationalIndDossier(
    identity: OpenBotIdentity,
    projectId: string,
    moleculeId: string,
  ): Promise<{
    ok: boolean;
    dossier: import('../types/discovery').TranslationalIndDossier;
  }> {
    const q = `?projectId=${encodeURIComponent(projectId)}&moleculeId=${encodeURIComponent(moleculeId)}`;
    const res = await fetch(`/api/nexpharma/translational/ind-dossier${q}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载临床前转化与 IND CTD 核查包失败');
    }
    return res.json();
  },

  async signoffIndModule(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      moleculeId: string;
      moduleCode: import('../types/discovery').IndCtdModuleCode;
      decision: 'approved' | 'revision_requested';
      comment: string;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    signoff?: import('../types/discovery').IndDossierSignoff;
    dossier?: import('../types/discovery').TranslationalIndDossier;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/translational/ind-dossier/signoff', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '提交 CTD 模块审核签核失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      signoff: body.signoff,
      dossier: body.dossier,
    };
  },

  async listModels(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ ok: boolean; models: import('../types/discovery').ModelRegistryRecord[] }> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/nexpharma/models${q}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载 AI4S 模型注册与评测台账失败');
    }
    return res.json();
  },

  async evaluateModel(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      taskDomain: import('../types/discovery').ModelTaskDomain;
      name?: string;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    model?: import('../types/discovery').ModelRegistryRecord;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/models/evaluate', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '触发 AI4S 候选模型盲测评测失败',
      };
    }
    return { ok: true, status: res.status, model: body.model };
  },

  async promoteModel(
    identity: OpenBotIdentity,
    modelId: string,
    projectId: string,
  ): Promise<{
    ok: boolean;
    status: number;
    model?: import('../types/discovery').ModelRegistryRecord;
    models?: import('../types/discovery').ModelRegistryRecord[];
    message?: string;
  }> {
    const res = await fetch(`/api/nexpharma/models/${encodeURIComponent(modelId)}/promote`, {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: projectId,
        actorType: 'HUMAN',
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '晋升生产模型失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      model: body.model,
      models: body.models,
    };
  },

  async getIpLandscape(
    identity: OpenBotIdentity,
    projectId: string,
  ): Promise<{
    ok: boolean;
    projectId: string;
    patents: import('../types/discovery').PatentFtoRecord[];
    competitors: import('../types/discovery').CompetitorPipelineEntry[];
    summary: {
      totalPatents: number;
      blockingCount: number;
      designAroundCount: number;
      clearCount: number;
      ftoReadinessPct: number;
    };
  }> {
    const res = await fetch(`/api/nexpharma/fto?projectId=${encodeURIComponent(projectId)}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载全球竞争格局与专利 FTO 数据失败');
    }
    return res.json();
  },

  async screenCandidateFto(
    identity: OpenBotIdentity,
    payload: { projectId: string; moleculeId: string },
  ): Promise<{
    ok: boolean;
    status: number;
    record?: import('../types/discovery').PatentFtoRecord;
    patents?: import('../types/discovery').PatentFtoRecord[];
    competitors?: import('../types/discovery').CompetitorPipelineEntry[];
    summary?: {
      totalPatents: number;
      blockingCount: number;
      designAroundCount: number;
      clearCount: number;
      ftoReadinessPct: number;
    };
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/fto/screen', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '执行候选实体专利 FTO 实时检索失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      record: body.record,
      patents: body.patents,
      competitors: body.competitors,
      summary: body.summary,
    };
  },

  async mitigatePatentRisk(
    identity: OpenBotIdentity,
    payload: { patentId: string; projectId: string; note: string },
  ): Promise<{
    ok: boolean;
    status: number;
    patent?: import('../types/discovery').PatentFtoRecord;
    patents?: import('../types/discovery').PatentFtoRecord[];
    competitors?: import('../types/discovery').CompetitorPipelineEntry[];
    summary?: {
      totalPatents: number;
      blockingCount: number;
      designAroundCount: number;
      clearCount: number;
      ftoReadinessPct: number;
    };
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/fto/${encodeURIComponent(payload.patentId)}/mitigate`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          pipelineId: payload.projectId,
          actorType: 'HUMAN',
        }),
        body: JSON.stringify({ note: payload.note }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '提交专利规避设计确认失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      patent: body.patent,
      patents: body.patents,
      competitors: body.competitors,
      summary: body.summary,
    };
  },

  async getClinicalProtocolSimulation(
    identity: OpenBotIdentity,
    params: {
      projectId: string;
      moleculeId: string;
      escalationDesign?: import('../types/discovery').EscalationDesign;
      biomarkerStrategy?: import('../types/discovery').BiomarkerStrategy;
      targetSampleSize?: number;
    },
  ): Promise<{ ok: boolean; protocol: import('../types/discovery').ClinicalProtocolSimulation }> {
    const qs = new URLSearchParams({
      projectId: params.projectId,
      moleculeId: params.moleculeId,
    });
    if (params.escalationDesign) qs.set('escalationDesign', params.escalationDesign);
    if (params.biomarkerStrategy) qs.set('biomarkerStrategy', params.biomarkerStrategy);
    if (params.targetSampleSize !== undefined) {
      qs.set('targetSampleSize', String(params.targetSampleSize));
    }
    const res = await fetch(`/api/nexpharma/clinical/protocol?${qs.toString()}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: params.projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载临床 I/II 期方案模拟结果失败');
    }
    return res.json();
  },

  async freezeClinicalProtocol(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      moleculeId: string;
      escalationDesign: import('../types/discovery').EscalationDesign;
      biomarkerStrategy: import('../types/discovery').BiomarkerStrategy;
      targetSampleSize: number;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    protocol?: import('../types/discovery').ClinicalProtocolSimulation;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/clinical/protocol/freeze', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '定稿锁定临床 I/II 期方案草案失败',
      };
    }
    return { ok: true, status: res.status, protocol: body.protocol };
  },

  async getProductionConnectors(identity: OpenBotIdentity): Promise<{
    ok: boolean;
    liveCount: number;
    totalCount: number;
    connectors: Array<{
      id: string;
      name: string;
      domain: string;
      mode: 'live_connected' | 'builtin_closed_loop';
      endpointConfigured: boolean;
      credentialConfigured: boolean;
      sanitizedHost: string | null;
      urlValid: boolean;
      envVars: string[];
      notes: string;
    }>;
  }> {
    const res = await fetch('/api/nexpharma/connectors/status', {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载企业生产连接器状态失败');
    }
    return res.json();
  },

  // --- Phase 2: BYOM Private Model Onboarding ---

  async listByomModels(
    identity: OpenBotIdentity,
    projectId?: string,
  ): Promise<{ ok: boolean; models: import('../types/discovery').ByomPrivateModel[] }> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await fetch(`/api/nexpharma/byom/models${q}`, {
      headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载 BYOM 私有模型台账失败');
    }
    return res.json();
  },

  async registerByomModel(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      name: string;
      vendorOrTeam?: string;
      modalityScope?: import('../types/discovery').Modality | 'multi_modal';
      taskDomain: import('../types/discovery').ModelTaskDomain;
      endpointUrl: string;
      protocol: import('../types/discovery').ByomProtocol;
      authScheme: import('../types/discovery').ByomAuthScheme;
      authEnvKey?: string;
      authHeaderName?: string;
      smilesOrSeqField?: string;
      targetField?: string;
      predictionField?: string;
      uncertaintyField?: string;
      timeoutMs?: number;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    model?: import('../types/discovery').ByomPrivateModel;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/byom/models', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '登记私有模型端点失败',
      };
    }
    return { ok: true, status: res.status, model: body.model };
  },

  async toggleByomModel(
    identity: OpenBotIdentity,
    payload: { byomId: string; projectId: string; enabled: boolean },
  ): Promise<{
    ok: boolean;
    status: number;
    model?: import('../types/discovery').ByomPrivateModel;
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/byom/models/${encodeURIComponent(payload.byomId)}/toggle`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          pipelineId: payload.projectId,
          actorType: 'HUMAN',
        }),
        body: JSON.stringify({ enabled: payload.enabled }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '切换 BYOM 私有模型状态失败',
      };
    }
    return { ok: true, status: res.status, model: body.model };
  },

  async probeByomModel(
    identity: OpenBotIdentity,
    payload: { byomId: string; projectId: string },
  ): Promise<{
    ok: boolean;
    status: number;
    reachable?: boolean;
    model?: import('../types/discovery').ByomPrivateModel;
    linkedChallenger?: import('../types/discovery').ModelRegistryRecord | null;
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/byom/models/${encodeURIComponent(payload.byomId)}/probe`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          pipelineId: payload.projectId,
          actorType: 'HUMAN',
        }),
        body: JSON.stringify({ projectId: payload.projectId }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '探测私有模型连通性与契约失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      reachable: body.reachable,
      model: body.model,
      linkedChallenger: body.linkedChallenger ?? null,
    };
  },

  // --- Phase 3A: Enterprise Platform Asset Library ---

  async listPlatformAssets(
    identity: OpenBotIdentity,
    filter?: { category?: string; modality?: string; query?: string },
  ): Promise<{ ok: boolean; assets: import('../types/discovery').PlatformAssetRecord[] }> {
    const qs = new URLSearchParams();
    if (filter?.category) qs.set('category', filter.category);
    if (filter?.modality) qs.set('modality', filter.modality);
    if (filter?.query) qs.set('query', filter.query);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetch(`/api/nexpharma/platform-assets${suffix}`, {
      headers: await buildAuthHeaders(identity),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载企业级平台资产库失败');
    }
    return res.json();
  },

  async createPlatformAsset(
    identity: OpenBotIdentity,
    payload: {
      name: string;
      category: import('../types/discovery').PlatformAssetCategory;
      modalityScope: import('../types/discovery').Modality | 'multi_modal';
      maturityTier?: import('../types/discovery').PlatformAssetMaturity;
      keySpec: string;
      ipStatus?: import('../types/discovery').PlatformAssetRecord['ipStatus'];
      sourceProjectId: string;
      summary: string;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    asset?: import('../types/discovery').PlatformAssetRecord;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/platform-assets', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.sourceProjectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '沉淀企业级平台资产失败',
      };
    }
    return { ok: true, status: res.status, asset: body.asset };
  },

  async adoptPlatformAsset(
    identity: OpenBotIdentity,
    payload: { assetId: string; projectId: string; note: string },
  ): Promise<{
    ok: boolean;
    status: number;
    asset?: import('../types/discovery').PlatformAssetRecord;
    alreadyAdopted?: boolean;
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/platform-assets/${encodeURIComponent(payload.assetId)}/adopt`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          pipelineId: payload.projectId,
          actorType: 'HUMAN',
        }),
        body: JSON.stringify({ projectId: payload.projectId, note: payload.note }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '跨管线复用平台资产失败',
      };
    }
    return {
      ok: true,
      status: res.status,
      asset: body.asset,
      alreadyAdopted: body.alreadyAdopted,
    };
  },

  // --- Phase 3B: Population Coverage & Personalized Fast-Track ---

  async listPersonalizedTracks(
    identity: OpenBotIdentity,
    projectId: string,
  ): Promise<{
    ok: boolean;
    cases: import('../types/discovery').PersonalizedTrackCase[];
    defaultMarkers: import('../types/discovery').PopulationSubgroupMarker[];
  }> {
    const res = await fetch(
      `/api/nexpharma/personalized-tracks?projectId=${encodeURIComponent(projectId)}`,
      {
        headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
      },
    );
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载人群覆盖率与个体化快轨数据失败');
    }
    return res.json();
  },

  async createPersonalizedTrackCase(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      patientCohortCode: string;
      indication: string;
      hlaProfile: string;
      neoantigenCount: number;
      targetTurnaroundDays?: number;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    trackCase?: import('../types/discovery').PersonalizedTrackCase;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/personalized-tracks', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '新建个体化快轨案例失败',
      };
    }
    return { ok: true, status: res.status, trackCase: body.trackCase };
  },

  async advancePersonalizedTrackCase(
    identity: OpenBotIdentity,
    payload: { caseId: string; projectId: string; note: string; daysDelta?: number },
  ): Promise<{
    ok: boolean;
    status: number;
    trackCase?: import('../types/discovery').PersonalizedTrackCase;
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/personalized-tracks/${encodeURIComponent(payload.caseId)}/advance`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          pipelineId: payload.projectId,
          actorType: 'HUMAN',
        }),
        body: JSON.stringify({
          projectId: payload.projectId,
          note: payload.note,
          daysDelta: payload.daysDelta,
        }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '推进个体化快轨里程碑失败',
      };
    }
    return { ok: true, status: res.status, trackCase: body.trackCase };
  },

  // --- Phase 4: CMC COGS, DMF & Inline IPC/PAT QC, Multi-Track Regulatory (IIT / 818 / IND) ---

  async getPhase4CmcRegOverview(
    identity: OpenBotIdentity,
    projectId: string,
  ): Promise<{
    ok: boolean;
    cogs: import('../types/discovery').CmcCogsModelSnapshot;
    dmfRecords: import('../types/discovery').DmfFilingRecord[];
    ipcQcChecks: import('../types/discovery').InProcessQcCheck[];
    regulatoryTracks: import('../types/discovery').RegulatoryTrackBoard[];
  }> {
    const res = await fetch(
      `/api/nexpharma/phase4/overview?projectId=${encodeURIComponent(projectId)}`,
      {
        headers: await buildAuthHeaders(identity, { pipelineId: projectId }),
      },
    );
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载 CMC 全周期 COGS 与多轨注册看板失败');
    }
    return res.json();
  },

  async recalculateCmcCogs(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      labBatchDoses?: number;
      pilotBatchDoses?: number;
      commercialBatchDoses?: number;
      labYieldPct?: number;
      pilotYieldPct?: number;
      commercialYieldPct?: number;
      targetCommercialPriceUsd?: number;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    cogs?: import('../types/discovery').CmcCogsModelSnapshot;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/phase4/cogs', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '保存 CMC COGS 成本基线失败',
      };
    }
    return { ok: true, status: res.status, cogs: body.cogs };
  },

  async addDmfFiling(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      materialName: string;
      materialRole: import('../types/discovery').DmfFilingRecord['materialRole'];
      authority: import('../types/discovery').DmfFilingRecord['authority'];
      filingNumber: string;
      supplier: string;
      status: import('../types/discovery').DmfFilingRecord['status'];
      loaReady: boolean;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    record?: import('../types/discovery').DmfFilingRecord;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/phase4/dmf', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '登记 DMF 备案失败',
      };
    }
    return { ok: true, status: res.status, record: body.record };
  },

  async addIpcQcCheck(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      batchRef: string;
      stepName: string;
      cqaParameter: string;
      specLimit: string;
      recordedValue: string;
      patSensorMode: import('../types/discovery').InProcessQcCheck['patSensorMode'];
      status: import('../types/discovery').InProcessQcCheck['status'];
    },
  ): Promise<{
    ok: boolean;
    status: number;
    check?: import('../types/discovery').InProcessQcCheck;
    message?: string;
  }> {
    const res = await fetch('/api/nexpharma/phase4/ipc-qc', {
      method: 'POST',
      headers: await buildAuthHeaders(identity, {
        pipelineId: payload.projectId,
        actorType: 'HUMAN',
      }),
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '录入在线 QC (IPC/PAT) 记录失败',
      };
    }
    return { ok: true, status: res.status, check: body.check };
  },

  async updateRegulatoryTrackItem(
    identity: OpenBotIdentity,
    payload: {
      projectId: string;
      trackId: string;
      itemId: string;
      status: import('../types/discovery').RegulatoryChecklistItem['status'];
      evidenceRef?: string;
    },
  ): Promise<{
    ok: boolean;
    status: number;
    track?: import('../types/discovery').RegulatoryTrackBoard;
    message?: string;
  }> {
    const res = await fetch(
      `/api/nexpharma/phase4/regulatory/${encodeURIComponent(payload.trackId)}/items/${encodeURIComponent(payload.itemId)}`,
      {
        method: 'POST',
        headers: await buildAuthHeaders(identity, {
          pipelineId: payload.projectId,
          actorType: 'HUMAN',
        }),
        body: JSON.stringify({
          projectId: payload.projectId,
          status: payload.status,
          evidenceRef: payload.evidenceRef,
        }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        message: body.message || '更新多轨注册核查项失败',
      };
    }
    return { ok: true, status: res.status, track: body.track };
  },
};




