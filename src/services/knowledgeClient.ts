export type GatewayMode = 'simulation' | 'live';
export type ActorType = 'HUMAN' | 'HUMAN_CONFIRMED_AGENT' | 'SYSTEM';
export type IpClassification = 'CONFIDENTIAL_IP' | 'INTERNAL' | 'CRO_REDACTED';
export type LlmChannelPolicy = 'PRIVATE_VPC_ONLY' | 'STANDARD';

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

function buildIdentityHeaders(
  identity: OpenBotIdentity,
  extra?: {
    actorType?: ActorType;
    signatureMeaning?: string;
    idempotencyKey?: string;
    pipelineId?: string;
  },
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'NexPharma-UI',
    'X-KB-Actor': encodeURIComponent(identity.actor),
    'X-OpenBot-Role': encodeURIComponent(identity.role),
    'X-Trace-Id': generateTraceId(),
  };
  if (identity.allowedPipelines && identity.allowedPipelines.length > 0) {
    headers['X-OpenBot-Allowed-Pipelines'] = encodeURIComponent(identity.allowedPipelines.join(','));
  }
  if (identity.croPartner) {
    headers['X-OpenBot-Cro-Partner'] = encodeURIComponent(identity.croPartner);
  }
  if (extra?.actorType) headers['X-Actor-Type'] = extra.actorType;
  if (extra?.signatureMeaning) {
    headers['X-Signature-Meaning'] = encodeURIComponent(extra.signatureMeaning);
  }
  if (extra?.idempotencyKey) headers['Idempotency-Key'] = extra.idempotencyKey;
  if (extra?.pipelineId) headers['X-Pipeline-Id'] = encodeURIComponent(extra.pipelineId);
  return headers;
}

export const knowledgeClient = {
  async getStatus(): Promise<GatewayStatusResponse> {
    const res = await fetch('/api/knowledge/status');
    if (!res.ok) throw new Error('无法获取 KnowledgeOS 网关状态');
    return res.json();
  },

  async setMode(mode: GatewayMode): Promise<{ ok: boolean; mode: GatewayMode; message: string }> {
    const res = await fetch('/api/knowledge/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'NexPharma-UI' },
      body: JSON.stringify({ mode }),
    });
    return res.json();
  },

  async probeIntegration(identity: OpenBotIdentity): Promise<IntegrationProbeResult> {
    const res = await fetch('/api/integration/probe', {
      method: 'POST',
      headers: buildIdentityHeaders(identity),
    });
    if (!res.ok) throw new Error('执行联调探针失败');
    return res.json();
  },

  async getOutboxStatus(): Promise<OutboxStatusResponse> {
    const res = await fetch('/api/integration/outbox');
    if (!res.ok) throw new Error('加载 Outbox 状态失败');
    return res.json();
  },

  async replayOutbox(): Promise<{
    attempted: number;
    delivered: number;
    failed: number;
    remaining: number;
    outbox: OutboxStatusResponse;
  }> {
    const res = await fetch('/api/integration/outbox/replay', {
      method: 'POST',
      headers: { 'X-Requested-With': 'NexPharma-UI' },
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
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity, {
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
        headers: buildIdentityHeaders(identity, {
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
      headers: buildIdentityHeaders(identity),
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
        headers: buildIdentityHeaders(identity, {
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
      headers: buildIdentityHeaders(identity),
    });
    if (!res.ok) throw new Error('加载 AI4S 科学模型作业失败');
    return res.json();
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
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity, {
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
      headers: identity ? buildIdentityHeaders(identity) : undefined,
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
      headers: buildIdentityHeaders(identity, {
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
      headers: buildIdentityHeaders(identity, {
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
      headers: identity ? buildIdentityHeaders(identity) : undefined,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || '加载审计链失败');
    }
    return res.json();
  },

  async getMcpTools(): Promise<{ tools: McpToolInfo[] }> {
    const res = await fetch('/api/mcp/tools', {
      headers: { 'X-Requested-With': 'NexPharma-UI' },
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
      headers: buildIdentityHeaders(identity, { actorType: 'HUMAN_CONFIRMED_AGENT' }),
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
      headers: buildIdentityHeaders(identity, {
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
      headers: identity ? buildIdentityHeaders(identity) : undefined,
    });
    if (!res.ok) throw new Error('导出 GxP 合规核查包失败');
    return res.json();
  },

  async getWorkbenchState<T>(identity?: OpenBotIdentity): Promise<T> {
    const res = await fetch('/api/nexpharma/state', {
      headers: identity ? buildIdentityHeaders(identity) : undefined,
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
      headers: buildIdentityHeaders(identity, { pipelineId }),
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, status: res.status, message: body.message || '保存工作台状态失败' };
    }
    return { ok: true, status: res.status };
  },

  async coSignElectronicSignature<T>(
    identity: OpenBotIdentity,
    sigId: string,
    coSignNote: string,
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
      headers: buildIdentityHeaders(identity, {
        actorType: 'HUMAN',
        signatureMeaning: '21 CFR Part 11 质量复核批准',
      }),
      body: JSON.stringify({ coSignNote }),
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

  async resetDemoBaseline<T>(): Promise<{ state: T; gateway: GatewayStatusResponse }> {
    const res = await fetch('/api/nexpharma/state/reset', {
      method: 'POST',
      headers: { 'X-Requested-With': 'NexPharma-UI' },
    });
    if (!res.ok) throw new Error('重置基线数据失败');
    return res.json();
  },
};
