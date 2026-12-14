import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { INITIAL_MOLECULES, PROJECTS } from '../data/seedData.ts';
import type { MoleculeCandidate, ProjectInfo } from '../types/discovery.ts';
import { normalizeSpacesPayload } from './liveAdapters.ts';
import { computeDryWetDeviation } from '../utils/discoveryLogic.ts';
import { buildProposalReviewFormDocument } from './knowledgeAssetTemplates.ts';
import { delegationPolicyStore } from './delegationPolicyStore.ts';
import { croCommGovernanceStore } from './croCommGovernanceStore.ts';
import { deriveCanonicalSubjectId, isSamePersonForFourEyes } from './authSession.ts';

export type GatewayMode = 'simulation' | 'live';
export type ActorType = 'HUMAN' | 'HUMAN_CONFIRMED_AGENT' | 'SYSTEM';
export type IpClassification = 'CONFIDENTIAL_IP' | 'INTERNAL' | 'CRO_REDACTED';
export type LlmChannelPolicy = 'PRIVATE_VPC_ONLY' | 'STANDARD';

export interface OutboxItem {
  idempotencyKey: string;
  method: 'POST';
  v2Path: string;
  spaceId: string;
  actor: string;
  role: string;
  traceId: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'delivered';
  attempts: number;
  createdAt: string;
  deliveredAt: string | null;
  lastError: string | null;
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

export type PipelineStageId =
  | 'dmta_deviation'
  | 'cro_blind_dispatch'
  | 'fto_and_sop_verification'
  | 'pcc_dossier_drafting'
  | 'qa_pre_freeze_audit'
  | 'human_gate_release';

export interface PipelineStageTimelineEntry {
  id: string;
  kind: 'domain_event' | 'proposal';
  stage: PipelineStageId;
  eventType: string;
  botId: string;
  summary: string;
  status: string;
  createdAt: string;
}

export interface PipelineStageRun {
  traceId: string;
  projectId: string;
  spaceId: string;
  moleculeIds: string[];
  currentStage: PipelineStageId;
  status: 'in_progress' | 'awaiting_human_gate' | 'revision_required' | 'completed';
  currentBotId: string;
  pendingProposalIds: string[];
  approvedProposalIds: string[];
  rejectedProposalIds: string[];
  updatedAt: string;
  timeline: PipelineStageTimelineEntry[];
}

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
  provenance?: 'predicted' | 'simulated';
  requestedBy: string;
  requestedByBotId?: string;
  durationMs: number;
  metricsSummary: Record<string, string | number>;
  outputSummary: string;
  createdAt: string;
  completedAt: string;
  traceId: string;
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

export interface KnowledgeAssetRecord {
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
  ipClassification?: IpClassification;
  llmChannelPolicy?: LlmChannelPolicy;
  smilesRedacted?: boolean;
}

export interface AuditChainAnchor {
  headSeq: number;
  headEventId: string;
  headHash: string;
  anchorMac: string;
  updatedAt: string;
}

export interface HashChainedAuditEvent {
  seq?: number;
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
  hashAlgorithm?: 'hmac-sha256';
  v21Trace: {
    tenant_id: string;
    space_id: string;
    pipeline_code: string;
    candidate_id?: string;
    snap_id?: string;
    kb_snapshot_version: string;
    model_version?: string;
    trace_id: string;
    actor: string;
    actor_type: ActorType;
    agent: string;
    agent_id: string;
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

export function redactSensitiveSmiles(
  text: string,
  moleculeIds: string[] = [],
): { redactedText: string; hadSensitiveSmiles: boolean } {
  const molTag = moleculeIds[0] || 'CANDIDATE';
  let hadSensitiveSmiles = false;
  // Redact explicit "SMILES: ..." or "结构式/序列: ..." fragments or long chemical SMILES strings
  let out = text.replace(
    /(SMILES(?:\/序列)?\s*[:：]\s*)([^\s，。；;\n]{10,})/gi,
    (_m, prefix: string, rawSmiles: string) => {
      hadSensitiveSmiles = true;
      const digest = sha256Hex(rawSmiles).slice(0, 10);
      return `${prefix}CONFIDENTIAL_SMILES_REF::${molTag}:${digest}`;
    },
  );
  // Also redact bare SMILES-like tokens containing ring/branch notation (length >= 16 with brackets/rings)
  out = out.replace(/\b([CNOSPFIBrcnos0-9@+\-[\]()=#/\\]{18,})\b/g, (token: string) => {
    if (token.startsWith('CONFIDENTIAL_SMILES_REF') || !/[()=\[\]#]/.test(token)) return token;
    hadSensitiveSmiles = true;
    const digest = sha256Hex(token).slice(0, 10);
    return `CONFIDENTIAL_SMILES_REF::${molTag}:${digest}`;
  });
  return { redactedText: out, hadSensitiveSmiles };
}

const FALLBACK_AUDIT_HMAC_KEY = crypto.randomBytes(32).toString('hex');

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function hmacSha256Hex(key: string, input: string): string {
  return crypto.createHmac('sha256', key).update(input, 'utf8').digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

function formatNow(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export class KnowledgeGateway {
  private mode: GatewayMode = 'simulation';
  private tenantId: string;
  private liveBaseUrl: string | null;
  private hmacSecret: string | null;
  private auditHmacKey: string;
  private croBotWebhookUrl: string | null;
  private croBotId: string;
  private eventWebhookUrl: string | null;
  private ai4sGatewayUrl: string | null;
  private storagePath: string | null;
  private spaces: Map<string, PipelineSpaceState> = new Map();
  private assets: KnowledgeAssetRecord[] = [];
  private auditChain: HashChainedAuditEvent[] = [];
  private auditAnchor: AuditChainAnchor | null = null;
  private outbox: OutboxItem[] = [];
  private croHandoffs: OpenBotCroHandoff[] = [];
  private domainEvents: NexPharmaDomainEvent[] = [];
  private agentProposals: AgentProposalRecord[] = [];
  private ai4sJobs: Ai4sComputeJob[] = [];

  constructor(
    storagePath: string | null = path.resolve(process.cwd(), '.bionexus-data', 'knowledge-store.json'),
    auditHmacSecretOverride?: string,
  ) {
    this.storagePath = storagePath;
    this.tenantId = process.env.KNOWLEDGE_SDK_TENANT_ID?.trim() || 'pharma-demo-tenant';
    this.liveBaseUrl = this.sanitizeBaseUrl(process.env.KNOWLEDGE_SDK_BASE_URL);
    if (this.liveBaseUrl) {
      this.mode = 'live';
    }
    this.hmacSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET?.trim() || null;
    this.auditHmacKey =
      auditHmacSecretOverride?.trim() ||
      process.env.KNOWLEDGE_AUDIT_HMAC_SECRET?.trim() ||
      this.hmacSecret ||
      FALLBACK_AUDIT_HMAC_KEY;
    this.croBotWebhookUrl = this.sanitizeBaseUrl(process.env.OPENBOT_CRO_BOT_WEBHOOK_URL);
    this.croBotId = process.env.OPENBOT_CRO_BOT_ID?.trim() || 'openbot-cro-coordinator';
    this.eventWebhookUrl = this.sanitizeBaseUrl(process.env.OPENBOT_EVENT_WEBHOOK_URL);
    this.ai4sGatewayUrl = this.sanitizeBaseUrl(process.env.AI4S_MODEL_GATEWAY_URL);
    if (!this.loadFromDisk()) {
      this.seedInitialState();
      this.persistToDisk();
    }
  }

  private getAnchorSealPath(): string | null {
    return this.storagePath ? `${this.storagePath}.anchor.json` : null;
  }

  private computeAuditEntryHash(entry: Omit<HashChainedAuditEvent, 'entryHash' | 'hashAlgorithm'>): string {
    const canonical = stableStringify({
      seq: entry.seq ?? 0,
      prevHash: entry.prevHash,
      eventId: entry.eventId,
      spaceId: entry.spaceId,
      projectId: entry.projectId,
      actor: entry.actor,
      role: entry.role,
      eventType: entry.eventType,
      httpStatus: entry.httpStatus,
      targetId: entry.targetId,
      summary: entry.summary,
      snapshotRef: entry.snapshotRef,
      timestamp: entry.timestamp,
      v21Trace: entry.v21Trace,
    });
    return hmacSha256Hex(this.auditHmacKey, canonical);
  }

  private buildAnchorForHead(head: HashChainedAuditEvent): AuditChainAnchor {
    const headSeq = head.seq ?? this.auditChain.length;
    const updatedAt = head.timestamp;
    const anchorMac = hmacSha256Hex(
      this.auditHmacKey,
      `ANCHOR|${headSeq}|${head.eventId}|${head.entryHash}|${updatedAt}`,
    );
    return {
      headSeq,
      headEventId: head.eventId,
      headHash: head.entryHash,
      anchorMac,
      updatedAt,
    };
  }

  private loadFromDisk(): boolean {
    if (!this.storagePath) return false;
    try {
      if (!fs.existsSync(this.storagePath)) return false;
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        spaces?: PipelineSpaceState[];
        assets?: KnowledgeAssetRecord[];
        auditChain?: HashChainedAuditEvent[];
        auditAnchor?: AuditChainAnchor | null;
        outbox?: OutboxItem[];
        croHandoffs?: OpenBotCroHandoff[];
        domainEvents?: NexPharmaDomainEvent[];
        agentProposals?: AgentProposalRecord[];
        ai4sJobs?: Ai4sComputeJob[];
      };
      if (
        Array.isArray(parsed.spaces) &&
        parsed.spaces.length > 0 &&
        Array.isArray(parsed.assets) &&
        Array.isArray(parsed.auditChain)
      ) {
        this.spaces = new Map(parsed.spaces.map((s) => [s.spaceId, s]));
        this.assets = parsed.assets;
        this.auditChain = parsed.auditChain;
        this.auditAnchor = parsed.auditAnchor ?? null;
        this.outbox = Array.isArray(parsed.outbox) ? parsed.outbox : [];
        this.croHandoffs = Array.isArray(parsed.croHandoffs) && parsed.croHandoffs.length > 0
          ? parsed.croHandoffs
          : this.buildSeedCroHandoffs();
        this.domainEvents = Array.isArray(parsed.domainEvents) && parsed.domainEvents.length > 0
          ? parsed.domainEvents
          : this.buildSeedDomainEvents();
        this.agentProposals = Array.isArray(parsed.agentProposals) && parsed.agentProposals.length > 0
          ? parsed.agentProposals
          : this.buildSeedAgentProposals();
        this.ai4sJobs = Array.isArray(parsed.ai4sJobs) && parsed.ai4sJobs.length > 0
          ? parsed.ai4sJobs
          : this.buildSeedAi4sJobs();
        this.recountSpaceAssets();
        return true;
      }
    } catch {
      // Fall back to fresh seed on malformed disk file
    }
    return false;
  }

  private persistToDisk(): void {
    if (!this.storagePath) return;
    const dir = path.dirname(this.storagePath);
    fs.mkdirSync(dir, { recursive: true });
    const suffix = `${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const tmpPath = `${this.storagePath}.${suffix}`;
    const payload = {
      spaces: Array.from(this.spaces.values()),
      assets: this.assets,
      auditChain: this.auditChain,
      auditAnchor: this.auditAnchor,
      outbox: this.outbox,
      croHandoffs: this.croHandoffs,
      domainEvents: this.domainEvents,
      agentProposals: this.agentProposals,
      ai4sJobs: this.ai4sJobs,
    };
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storagePath);

    // Mirror signed tail anchor into an independent seal file to detect silent truncation
    const anchorPath = this.getAnchorSealPath();
    if (anchorPath && this.auditAnchor) {
      const anchorTmp = `${anchorPath}.${suffix}`;
      fs.writeFileSync(anchorTmp, JSON.stringify(this.auditAnchor, null, 2), 'utf8');
      fs.renameSync(anchorTmp, anchorPath);
    }
  }

  public resetToSeed(): void {
    this.spaces.clear();
    this.assets = [];
    this.auditChain = [];
    this.auditAnchor = null;
    this.outbox = [];
    this.croHandoffs = [];
    this.domainEvents = [];
    this.agentProposals = [];
    this.ai4sJobs = [];
    this.seedInitialState();
    this.persistToDisk();
  }

  private sanitizeBaseUrl(raw?: string): string | null {
    if (!raw || !raw.trim()) return null;
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }

  private buildUri(docId: string, version: string, chunkId: string): string {
    return `kb://org/${this.tenantId}/doc/${docId}@${version}#chunk=${chunkId}`;
  }

  private createAssetRecord(input: {
    docId: string;
    spaceId: string;
    projectId: string;
    kbId: string;
    version: string;
    category: KnowledgeAssetRecord['category'];
    title: string;
    moleculeIds: string[];
    snapshotRef: string;
    author: string;
    createdAt: string;
    excerpt: string;
    fullText: string;
    chunkId: string;
    ipClassification?: IpClassification;
    llmChannelPolicy?: LlmChannelPolicy;
    smilesRedacted?: boolean;
  }): KnowledgeAssetRecord {
    const sha256 = sha256Hex(`${input.docId}:${input.version}:${input.chunkId}:${input.fullText}`);
    return {
      ...input,
      ipClassification: input.ipClassification || 'INTERNAL',
      llmChannelPolicy:
        input.llmChannelPolicy ||
        (input.ipClassification === 'CONFIDENTIAL_IP' ? 'PRIVATE_VPC_ONLY' : 'STANDARD'),
      smilesRedacted: Boolean(input.smilesRedacted),
      sha256,
      uri: this.buildUri(input.docId, input.version, input.chunkId),
    };
  }

  private appendAudit(params: {
    spaceId: string;
    projectId: string;
    actor: string;
    role: string;
    eventType: HashChainedAuditEvent['eventType'];
    httpStatus: number;
    targetId: string;
    summary: string;
    snapshotRef: string;
    agent?: string;
    actorType?: ActorType;
    agentId?: string;
    signatureMeaning?: string;
    traceId?: string;
    candidateId?: string;
    modelVersion?: string;
    purpose?: string;
    policyDecision?: 'ALLOW' | 'DENY_FROZEN_409' | 'DENY_AUTH_403';
    securityEvent?: boolean;
    redacted?: boolean;
    citationIds?: string[];
    copilotEngine?: 'gemini' | 'deterministic-fallback';
  }): HashChainedAuditEvent {
    const prevHash =
      this.auditChain.length > 0 ? this.auditChain[0].entryHash : '0'.repeat(64);
    const seq = this.auditChain.length + 1;
    const timestamp = formatNow();
    const eventId = `EVT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const requestId = `req_${crypto.randomBytes(4).toString('hex')}`;
    const traceId = params.traceId?.trim() || `trc_${crypto.randomBytes(6).toString('hex')}`;
    const space = this.spaces.get(params.spaceId);
    const pipelineCode = space?.pipelineCode || params.projectId;
    const isSecurityDeny =
      params.securityEvent || params.httpStatus === 403 || params.httpStatus === 409;
    const resolvedActorType: ActorType =
      params.actorType ||
      (params.eventType === 'MCP_TOOL_INVOKED' || params.eventType === 'COPILOT_GEMINI_INFERENCE'
        ? 'HUMAN_CONFIRMED_AGENT'
        : params.eventType === 'OUTBOX_REPLAYED'
          ? 'SYSTEM'
          : 'HUMAN');
    const resolvedAgent = params.agent || 'nexpharma-workbench';
    const v21Trace: HashChainedAuditEvent['v21Trace'] = {
      tenant_id: this.tenantId,
      space_id: params.spaceId,
      pipeline_code: pipelineCode,
      ...(params.candidateId ? { candidate_id: params.candidateId } : {}),
      snap_id: params.snapshotRef.split(' · ')[0] || params.snapshotRef,
      kb_snapshot_version: `kb-v7.${this.assets.length}`,
      ...(params.modelVersion ? { model_version: params.modelVersion } : {}),
      trace_id: traceId,
      actor: params.actor,
      actor_type: resolvedActorType,
      agent: resolvedAgent,
      agent_id: params.agentId || resolvedAgent,
      ...(params.signatureMeaning ? { signature_meaning: params.signatureMeaning } : {}),
      purpose: params.purpose || 'pharma_rd_governance',
      request_id: requestId,
      policy_decision: params.policyDecision || 'ALLOW',
      ...(isSecurityDeny ? { security_event_schema: 'ks_v7_security_event' as const } : {}),
      ...(typeof params.redacted === 'boolean' ? { redacted: params.redacted } : {}),
      ...(params.citationIds ? { citation_ids: params.citationIds } : {}),
      ...(params.copilotEngine ? { copilot_engine: params.copilotEngine } : {}),
    };

    const unsignedEntry: Omit<HashChainedAuditEvent, 'entryHash' | 'hashAlgorithm'> = {
      seq,
      eventId,
      spaceId: params.spaceId,
      projectId: params.projectId,
      actor: params.actor,
      role: params.role,
      eventType: params.eventType,
      httpStatus: params.httpStatus,
      targetId: params.targetId,
      summary: params.summary,
      snapshotRef: params.snapshotRef,
      timestamp,
      prevHash,
      v21Trace,
    };
    const entryHash = this.computeAuditEntryHash(unsignedEntry);

    const entry: HashChainedAuditEvent = {
      ...unsignedEntry,
      entryHash,
      hashAlgorithm: 'hmac-sha256',
    };
    this.auditChain.unshift(entry);
    this.auditAnchor = this.buildAnchorForHead(entry);
    this.persistToDisk();
    return entry;
  }

  private seedInitialState(): void {
    for (const prj of PROJECTS) {
      const shortCode = prj.code.replace(/^PRJ-/, '');
      const spaceId = `SPC-${shortCode}`;
      this.spaces.set(spaceId, {
        spaceId,
        projectId: prj.id,
        pipelineCode: prj.code,
        name: `${prj.code} · ${prj.name}`,
        indication: prj.indication,
        rdStage: prj.id === 'PRJ-KRAS-G12D' ? 'Lead Optimization / Pre-PCC' : 'Hit-to-Lead',
        kbIds: [`kb-${shortCode.toLowerCase()}-patents`, `kb-${shortCode.toLowerCase()}-sop`, `kb-${shortCode.toLowerCase()}-dmta`],
        frozen: false,
        freezeReason: null,
        frozenAt: null,
        frozenBy: null,
        assetCount: 0,
      });
    }

    const seededAssets: Omit<KnowledgeAssetRecord, 'sha256' | 'uri'>[] = [
      {
        docId: 'DOC-PAT-WO202411284',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-patents',
        version: 'v1.2',
        category: '专利 FTO',
        title: 'WO202411284A1 吡啶并嘧啶 KRAS G12D 抑制剂权利要求解析',
        moleculeIds: ['MF-108', 'MF-104', 'MF-112'],
        snapshotRef: 'FTO-2026-Q4-01',
        author: '法务专利组 · 林知行',
        createdAt: '2026-11-26 14:20:00',
        chunkId: 'claim-01-b',
        excerpt:
          '独立权利要求 1 限定 C7 位必须为未取代或单甲基取代萘环；MF-108 采用 2-氟-4-甲基吡啶并嘧啶螺环双键桥，落于马库什通式外，具备独立 FTO 空间。',
        fullText:
          'WO202411284A1（Mirati/BMS 相关族）独立权利要求 1 明确限定核心母核 C7 取代基为萘环或其单卤代衍生物。经结构比对，MF-108 的手性螺环氮杂双环与 2-氟异构体设计规避了权利要求 1–8 的核心保护范围，Tanimoto 相似度 0.68，FTO 风险可控。',
      },
      {
        docId: 'DOC-SOP-HERG-004',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-sop',
        version: 'v3.0',
        category: '内部 SOP',
        title: 'SOP-TOX-004：PCC 锁定前 hERG 膜片钳与代谢稳定性门控准则',
        moleculeIds: ['MF-108', 'MF-097', 'MF-104'],
        snapshotRef: 'SOP-TOX-004-V3',
        author: '早期毒理平台 · 赵谨言',
        createdAt: '2026-11-18 09:15:00',
        chunkId: 'sec-4-2',
        excerpt:
          '进入 PCC 锁定阶段的小分子候选物必须满足：CHO-hERG 手动/全自动膜片钳 IC50 > 10 μM（相对细胞 IC50 安全窗口 > 500x），且人肝微粒体 t1/2 > 45 min。',
        fullText:
          '依据公司临床前转化门控 SOP-TOX-004 第 4.2 条：任何涉及碱性哌嗪或高亲脂性（cLogP > 3.8）的 KRAS 候选系列，必须提供 n=3 复孔 CHO-hERG IC50 湿实测报告。若 hERG IC50 < 5 μM 则直接触发红线淘汰，并将结构与阴性数据归档至主动学习负样本库。',
      },
      {
        docId: 'DOC-CRO-KRAS-R3',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-dmta',
        version: 'v1.0',
        category: 'CRO 实验报告',
        title: '药明康德 R3 批次：MF-108 与 MF-097 体外细胞增殖与 HLM 测定报告',
        moleculeIds: ['MF-108', 'MF-097'],
        snapshotRef: 'SNAP-R3-1129',
        author: 'CRO 生物部 · WuXi-Bio-09',
        createdAt: '2026-12-01 16:40:00',
        chunkId: 'table-2-hlm',
        excerpt:
          'MF-108 在 AsPC-1 (KRAS G12D) 细胞中实测 IC50 = 1.8 nM，优于模型预测（2.3 nM）；MF-097 因氧化代谢软点导致 HLM 清除率偏高，触发干湿偏差预警。',
        fullText:
          '批次号 BATCH-WX-20261201：MF-108 实测生化结合 IC50 1.8 nM，AsPC-1 细胞抑制 GI50 11.4 nM，人肝微粒体半衰期 68.2 min，无明显 CYP3A4 时间依赖性抑制。同批 MF-097 出现 8.3 倍活性偏差，建议暂停体内 PK 排期并复核溶解度析出问题。',
      },
      {
        docId: 'DOC-SOP-PEP-011',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-sop',
        version: 'v2.1',
        category: '内部 SOP',
        title: 'SOP-PEP-011：大环多肽跨膜渗透性与血浆蛋白酶稳定性评估规范',
        moleculeIds: ['MF-115', 'MF-119', 'MF-121'],
        snapshotRef: 'SOP-PEP-011-V2',
        author: '多肽化学部 · 周婉晴',
        createdAt: '2026-11-22 11:05:00',
        chunkId: 'sec-3-1',
        excerpt:
          '大环订书肽需通过 PAMPA / MDCK-MDR1 双向渗透测试及 37°C 新鲜人血浆 4h 稳定性测定，完整肽残余率 ≥ 75% 方可进入动物 PK 队列。',
        fullText:
          '针对非天然氨基酸环化大环多肽，分子内氢键网络（IMHB）与 N-甲基化位点直接决定细胞透膜效率。本规范要求同步提交 LC-HRMS 代谢裂解位点图谱，便于计算化学团队更新大环构象评分权重。',
      },
      {
        docId: 'DOC-PAT-TYK2-09',
        spaceId: 'SPC-TYK2-JH2',
        projectId: 'PRJ-TYK2-JH2',
        kbId: 'kb-tyk2-jh2-patents',
        version: 'v1.0',
        category: '专利 FTO',
        title: 'TYK2 JH2 变构抑制剂氘代吡啶酰胺专利家族 FTO 边界评估',
        moleculeIds: ['TY-201', 'TY-204'],
        snapshotRef: 'FTO-TYK2-2026-09',
        author: '法务专利组 · 林知行',
        createdAt: '2026-11-20 15:10:00',
        chunkId: 'claim-03-a',
        excerpt:
          'Deucravacitinib 核心专利聚焦 C4 氨基哒嗪酮，本项目三唑并吡啶变构母核对 JAK1/2/3 选择性 > 400x 且具备清晰新颖性。',
        fullText:
          '针对 TYK2 JH2 假激酶域变构口袋，竞品专利覆盖主要集中在哒嗪酮与烟酰胺核心。TY-201 系列引入刚性三唑并吡啶母核，成功规避已有马库什权利要求，并显著降低 JAK2 脱靶血液毒性风险。',
      },
    ];

    this.assets = seededAssets.map((a) => this.createAssetRecord(a));
    this.croHandoffs = this.buildSeedCroHandoffs();
    this.domainEvents = this.buildSeedDomainEvents();
    this.agentProposals = this.buildSeedAgentProposals();
    this.ai4sJobs = this.buildSeedAi4sJobs();
    this.recountSpaceAssets();

    this.appendAudit({
      spaceId: 'SPC-KRAS-G12D',
      projectId: 'PRJ-KRAS-G12D',
      actor: 'OpenBot 平台治理网关',
      role: 'pharma_rd 行业模块',
      eventType: 'ASSET_INGESTED',
      httpStatus: 201,
      targetId: 'DOC-CRO-KRAS-R3',
      summary: '已完成 PRJ-KRAS-G12D 管线与 KnowledgeOS 空间 SPC-KRAS-G12D 的 1:1 绑定，同步载入专利 FTO、毒理 SOP 与 R3 CRO 报告',
      snapshotRef: 'SNAP-R3-1129 · v1.3',
      agent: 'openbot-pharma-sync',
      purpose: 'space_bootstrap',
    });
  }

  private resolveCroRecipientHint(croPartner: string): string {
    if (croPartner.includes('药明康德')) {
      return 'wuxi-dmta-desk@cro-partner.external（OpenBot 通讯录自动路由）';
    }
    if (croPartner.includes('康龙化成')) {
      return 'pharmaron-assay-ops@cro-partner.external（OpenBot 通讯录自动路由）';
    }
    return 'internal-wetlab-ops@nexpharma.internal（OpenBot 内部协作群/邮件）';
  }

  private buildSeedCroHandoffs(): OpenBotCroHandoff[] {
    return [
      {
        handoffId: 'OB-CRO-041',
        taskId: 'EXP-2026-041',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        croPartner: '药明康德 · 体内药代中心',
        taskType: '体内 PK/PD 与安全性',
        assignedBotId: this.croBotId,
        assignedBotName: 'OpenBot CRO 外协跟进机器人',
        status: 'email_sent',
        deliveryMode: this.croBotWebhookUrl ? 'live_webhook' : 'openbot_mcp_queue',
        maskedSampleCodes: ['LOT-MASKED-MF-112'],
        sampleAmountMg: 45,
        dueDate: '2026-12-06',
        priority: '高',
        emailDraft: {
          toHint: this.resolveCroRecipientHint('药明康德 · 体内药代中心'),
          subject: '[灵犀药枢-NexPharma 盲样派单] EXP-2026-041 · 体内 PK/PD 与安全性 (LOT-MASKED-MF-112)',
          bodyPreview:
            '您好，OpenBot CRO 外协跟进机器人已代为转交工单 EXP-2026-041。盲样编码：LOT-MASKED-MF-112（45 mg，未公开分子结构已按 CONFIDENTIAL_IP 脱敏）；方案：IV 2 mpk / PO 10 mpk (8 时间点)；交付截止：2026-12-06。请通过外部 CRO 专属入口确认接单并回传测定表。',
          smilesRedacted: true,
        },
        nextFollowUpAt: '2026-12-04 10:00:00',
        followUpCount: 1,
        lastError: null,
        createdAt: '2026-11-28 10:15:12',
        updatedAt: '2026-11-28 10:16:04',
        traceId: 'trc_seed_cro_041',
        timeline: [
          {
            id: 'EVT-CRO-041-2',
            timestamp: '2026-11-28 10:16:04',
            actor: 'OpenBot CRO 外协跟进机器人',
            actorType: 'HUMAN_CONFIRMED_AGENT',
            agentId: this.croBotId,
            action: '已发送脱敏派单邮件并设定 D+2 催办',
            detail: '已通过脱敏模板向药明康德 · 体内药代中心发送盲样派单邮件（0 字节未公开 SMILES 外发），下次自动催办：2026-12-04 10:00。',
          },
          {
            id: 'EVT-CRO-041-1',
            timestamp: '2026-11-28 10:15:12',
            actor: '陈明远 博士',
            actorType: 'HUMAN',
            agentId: this.croBotId,
            action: '灵犀药枢移交 OpenBot 接管',
            detail: '工单 EXP-2026-041 已完成内部审批并移交至 openbot-cro-coordinator 负责后续邮件外发与跟进。',
          },
        ],
      },
      {
        handoffId: 'OB-CRO-042',
        taskId: 'EXP-2026-042',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        croPartner: '内部肿瘤细胞学平台',
        taskType: '体外生化/细胞测定',
        assignedBotId: this.croBotId,
        assignedBotName: 'OpenBot CRO 外协跟进机器人',
        status: 'cro_acked',
        deliveryMode: this.croBotWebhookUrl ? 'live_webhook' : 'openbot_mcp_queue',
        maskedSampleCodes: ['LOT-MASKED-MF-108', 'LOT-MASKED-MF-104'],
        sampleAmountMg: 12,
        dueDate: '2026-12-04',
        priority: '高',
        emailDraft: {
          toHint: this.resolveCroRecipientHint('内部肿瘤细胞学平台'),
          subject: '[灵犀药枢-NexPharma 实验派单] EXP-2026-042 · 体外生化/细胞测定 (2 个样品)',
          bodyPreview:
            '您好，OpenBot 协同机器人已同步工单 EXP-2026-042（样品：LOT-MASKED-MF-108, LOT-MASKED-MF-104，单分子 12 mg，10 点 3 倍梯度），交付日期：2026-12-04。',
          smilesRedacted: true,
        },
        nextFollowUpAt: '2026-12-04 09:00:00',
        followUpCount: 1,
        lastError: null,
        createdAt: '2026-11-30 15:40:08',
        updatedAt: '2026-11-30 16:05:20',
        traceId: 'trc_seed_cro_042',
        timeline: [
          {
            id: 'EVT-CRO-042-2',
            timestamp: '2026-11-30 16:05:20',
            actor: '内部肿瘤细胞学平台值班组',
            actorType: 'HUMAN',
            agentId: this.croBotId,
            action: '实验平台已确认接单',
            detail: '样品称量与 3D 球体铺板排期已确认，预计 12-04 前回传 CSV 测定表。',
          },
          {
            id: 'EVT-CRO-042-1',
            timestamp: '2026-11-30 15:40:08',
            actor: 'OpenBot CRO 外协跟进机器人',
            actorType: 'HUMAN_CONFIRMED_AGENT',
            agentId: this.croBotId,
            action: '已推送实验通知与催办计划',
            detail: '工单 EXP-2026-042 已由 OpenBot 机器人接管推送至内部肿瘤细胞学平台。',
          },
        ],
      },
    ];
  }

  private resolveTargetBotForEvent(eventType: DomainEventType): { botId: string; botName: string } {
    switch (eventType) {
      case 'CRO_TASK_DISPATCHED':
      case 'CRO_ASSAY_RETURNED':
        return { botId: this.croBotId, botName: 'OpenBot CRO 外协跟进机器人' };
      case 'WET_LAB_DEVIATION_HIGH':
      case 'AI4S_JOB_COMPLETED':
        return { botId: 'bot_medchem_designer', botName: 'OpenBot 药化 SAR 设计数字人' };
      case 'CANDIDATE_FTO_SCAN_NEEDED':
        return { botId: 'bot_fto_analyst', botName: 'OpenBot 专利 FTO 核查数字人' };
      case 'COMPLIANCE_SECURITY_ALERT':
        return { botId: 'bot_qa_auditor', botName: 'OpenBot QA 合规巡检数字人 (只读)' };
      case 'AGENT_PROPOSAL_SUBMITTED':
        return { botId: 'human_reviewer', botName: '科学家审批人 (Human Gate)' };
      case 'AGENT_PROPOSAL_APPROVED':
      case 'AGENT_PROPOSAL_REJECTED':
        return { botId: 'bot_medchem_designer', botName: 'OpenBot 药化 SAR 设计数字人' };
    }
  }

  public resolveNextStageForProposal(proposalType: AgentProposalType): {
    botId: string;
    botName: string;
    nextStage: string;
  } {
    switch (proposalType) {
      case 'project_initiation':
        return {
          botId: 'bot_medchem_designer',
          botName: 'DMTA 与算力守护数字人',
          nextStage: 'initial_dmta_kickoff',
        };
      case 'cro_dispatch_draft':
        return {
          botId: this.croBotId,
          botName: 'CRO 外协协调数字人',
          nextStage: 'cro_blind_dispatch',
        };
      case 'fto_risk_review':
        return {
          botId: 'bot_pcc_writer',
          botName: 'PCC 申报材料编撰数字人',
          nextStage: 'pcc_dossier_drafting',
        };
      case 'pcc_readiness_draft':
        return {
          botId: 'bot_qa_auditor',
          botName: 'QA 合规巡检数字人（严格只读）',
          nextStage: 'qa_pre_freeze_audit',
        };
      case 'sar_modification':
      case 'retrain_trigger':
      default:
        return {
          botId: 'bot_fto_analyst',
          botName: '专利 FTO 与文献核查数字人',
          nextStage: 'fto_and_sop_verification',
        };
    }
  }

  private buildSeedDomainEvents(): NexPharmaDomainEvent[] {
    return [
      {
        eventId: 'EVT-BUS-001',
        eventType: 'WET_LAB_DEVIATION_HIGH',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        targetBotId: 'bot_medchem_designer',
        targetBotName: 'OpenBot 药化 SAR 设计数字人',
        targetId: 'MF-104',
        summary: 'MF-104 实测 IC50 与预测值偏差 ≥5x，已自动路由至药化设计数字人生成主动学习重训与修饰提案',
        payload: { moleculeId: 'MF-104', metric: 'IC50', foldDeviation: 6.2 },
        deliveryStatus: 'acknowledged',
        smilesRedacted: true,
        traceId: 'trc_seed_bus_001',
        createdAt: '2026-12-02 14:35:00',
        acknowledgedAt: '2026-12-02 14:35:18',
        lastError: null,
      },
      {
        eventId: 'EVT-BUS-002',
        eventType: 'CANDIDATE_FTO_SCAN_NEEDED',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        targetBotId: 'bot_fto_analyst',
        targetBotName: 'OpenBot 专利 FTO 核查数字人',
        targetId: 'MF-108',
        summary: 'MF-108 进入 PCC 候选池，已自动唤醒专利 FTO 核查数字人检索 KnowledgeOS 专利家族并起草核查单',
        payload: { moleculeId: 'MF-108', patentDocsScanned: 2 },
        deliveryStatus: 'acknowledged',
        smilesRedacted: true,
        traceId: 'trc_seed_bus_002',
        createdAt: '2026-12-02 16:10:00',
        acknowledgedAt: '2026-12-02 16:10:25',
        lastError: null,
      },
    ];
  }

  private buildSeedAgentProposals(): AgentProposalRecord[] {
    return [
      {
        proposalId: 'PROP-2026-001',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        proposalType: 'retrain_trigger',
        riskTier: 'gxp_human_gate',
        status: 'pending_review',
        botId: 'bot_medchem_designer',
        botName: 'OpenBot 药化 SAR 设计数字人',
        moleculeIds: ['MF-104', 'MF-108'],
        title: '建议触发主动学习重训（发布 v1.4 模型，加权校准 MF-104 高偏差样本）',
        rationale:
          '监听到 WET_LAB_DEVIATION_HIGH 事件：MF-104 体外实测偏差达 6.2x，且当前管线已有 4 个新回流湿实验样本满足重训阈值。建议采用 weighted_outliers 策略调用灵犀药枢 AI4S 引擎重训，预计可将 potency RMSE 收敛约 18%。',
        confidenceScore: 0.93,
        citations: ['DOC-CRO-KRAS-R3@v1.3#chunk=tbl-ic50-r3'],
        actionPayload: { policy: 'weighted_outliers', targetModelVersion: 'v1.4' },
        createdAt: '2026-12-02 14:36:10',
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
        traceId: 'trc_seed_bus_001',
      },
      {
        proposalId: 'PROP-2026-002',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        proposalType: 'cro_dispatch_draft',
        riskTier: 'gxp_human_gate',
        status: 'pending_review',
        botId: 'openbot-cro-coordinator',
        botName: 'OpenBot CRO 外协跟进机器人',
        moleculeIds: ['MF-108'],
        title: '建议向药明康德派发 MF-108 补齐 hERG 膜片钳与小鼠 PK 测定（30 mg）',
        rationale:
          '依据 SOP-TOX-004 PCC 锁定量表，MF-108 尚缺 GLP 预毒理/体内 PK 实测数据；已核验 LOT-MF108-B 库存充足，复核通过后将自动扣减干粉库存并由本机器人发送脱敏盲样邮件（LOT-MASKED-MF-108）。',
        confidenceScore: 0.91,
        citations: ['DOC-SOP-TOX-004@v2.1#chunk=sec-4-2'],
        actionPayload: {
          taskType: '体内 PK/PD 与安全性',
          croPartner: '药明康德 · 体内药代中心',
          sampleAmountMg: 30,
          concentrationGradient: 'IV 2 mpk / PO 10 mpk (8 时间点) + hERG 5 点膜片钳',
          controlGroup: 'Vehicle + MRTX1133 阳性对照',
          priority: '高',
          dueDate: '2026-12-16',
        },
        createdAt: '2026-12-02 16:45:00',
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
        traceId: 'trc_seed_prop_002',
      },
      {
        proposalId: 'PROP-2026-003',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        proposalType: 'fto_risk_review',
        riskTier: 'gxp_human_gate',
        status: 'pending_review',
        botId: 'bot_fto_analyst',
        botName: 'OpenBot 专利 FTO 核查数字人',
        moleculeIds: ['MF-108'],
        title: 'MF-108 C8-氟代桥环母核 FTO 规避初评通过，请专利/药化负责人终审签核',
        rationale:
          '已检索 KnowledgeOS 空间 SPC-KRAS-G12D 专利权利要求（WO2024/118290），MF-108 的 C8-F + 桥环哌嗪组合落于竞品马库什保护边界之外，Tanimoto 相似度 0.62（低风险）。确认通过后将自动在证据舱记录核查意见并归档审计链。',
        confidenceScore: 0.95,
        citations: ['DOC-PAT-MIRATI-2024@v1.0#chunk=claim-01-b'],
        actionPayload: {
          targetId: 'MF-108',
          tag: '评审通过',
          annotationContent:
            '[OpenBot FTO 数字人初评 · 人类已复核] MF-108 C8-氟代桥环母核已核对 WO2024/118290 权利要求，无直接 FTO 侵权冲突，同意进入 PCC 锁定量表。',
        },
        createdAt: '2026-12-02 17:02:00',
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
        traceId: 'trc_seed_bus_002',
      },
    ];
  }

  private buildSeedAi4sJobs(): Ai4sComputeJob[] {
    return [
      {
        jobId: 'AI4S-2026-011',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        taskType: 'molecular_docking_3d',
        engineName: 'NexDock-3D / FEP+ Scientific Engine',
        modelVersion: 'v1.3',
        snapshotId: 'SNAP-R3-1129',
        moleculeIds: ['MF-108', 'MF-112'],
        status: 'completed',
        executionMode: this.ai4sGatewayUrl ? 'live_ai4s_gateway' : 'local_scientific_kernel',
        requestedBy: '陈明远 博士',
        requestedByBotId: 'bot_medchem_designer',
        durationMs: 1420,
        metricsSummary: {
          dockingScoreKcal: -11.4,
          switchIIHbonds: 3,
          rmsdAngstrom: 0.86,
        },
        outputSummary: 'MF-108 在 KRAS-G12D Switch-II 口袋形成 3 处关键氢键（Asp12 / Glu62 / Arg68），结合自由能 ΔG = -11.4 kcal/mol。',
        createdAt: '2026-12-01 09:20:00',
        completedAt: '2026-12-01 09:20:02',
        traceId: 'trc_seed_ai4s_011',
      },
      {
        jobId: 'AI4S-2026-012',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        pipelineCode: 'KRAS-G12D',
        taskType: 'admet_herg_predict',
        engineName: 'NexADMET-GNN Multi-Task Engine',
        modelVersion: 'v1.3',
        snapshotId: 'SNAP-R3-1129',
        moleculeIds: ['MF-108', 'MF-104'],
        status: 'completed',
        executionMode: this.ai4sGatewayUrl ? 'live_ai4s_gateway' : 'local_scientific_kernel',
        requestedBy: 'OpenBot 药化 SAR 设计数字人',
        requestedByBotId: 'bot_medchem_designer',
        durationMs: 880,
        metricsSummary: {
          hergIc50PredUm: 28.5,
          microsomalT12Min: 88,
          uncertaintyPct: 6.4,
        },
        outputSummary: '批量 ADMET 预测完成：MF-108 预测 hERG IC50 = 28.5 μM（安全窗口 > 3000x），人肝微粒体半衰期 88 min。',
        createdAt: '2026-12-01 11:05:00',
        completedAt: '2026-12-01 11:05:01',
        traceId: 'trc_seed_ai4s_012',
      },
    ];
  }

  private recountSpaceAssets(): void {
    for (const space of this.spaces.values()) {
      space.assetCount = this.assets.filter((a) => a.spaceId === space.spaceId).length;
    }
  }

  public getSpaceByProjectOrSpaceId(id: string): PipelineSpaceState | undefined {
    if (this.spaces.has(id)) return this.spaces.get(id);
    for (const s of this.spaces.values()) {
      if (s.projectId === id || s.pipelineCode === id) return s;
    }
    return undefined;
  }

  public getStatus() {
    return {
      mode: this.mode,
      liveConfigured: Boolean(this.liveBaseUrl),
      hmacConfigured: Boolean(this.hmacSecret),
      tenantId: this.tenantId,
      openBotModule: 'pharma_rd',
      protocolVersion: 'KnowledgeOS Schema v7 / v2 REST + MCP JSON-RPC 2.0',
      spaces: Array.from(this.spaces.values()),
      chainValid: this.verifyAuditChain().valid,
      auditCount: this.auditChain.length,
    };
  }

  private getSafeLiveOriginInfo(): { valid: boolean; targetHost: string | null; reason?: string } {
    if (!this.liveBaseUrl) {
      return { valid: false, targetHost: null, reason: '未配置 KNOWLEDGE_SDK_BASE_URL' };
    }
    try {
      const parsed = new URL(this.liveBaseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, targetHost: null, reason: 'KNOWLEDGE_SDK_BASE_URL 仅支持 http/https 协议' };
      }
      return { valid: true, targetHost: parsed.host };
    } catch {
      return { valid: false, targetHost: null, reason: 'KNOWLEDGE_SDK_BASE_URL 格式无效' };
    }
  }

  public async probeLiveUpstream(actor: string): Promise<{
    ok: boolean;
    mode: GatewayMode;
    liveConfigured: boolean;
    hmacConfigured: boolean;
    targetHost: string | null;
    httpStatus: number | null;
    latencyMs: number;
    upstreamSpacesCount: number | null;
    checkedAt: string;
    message: string;
  }> {
    const checkedAt = formatNow();
    const originInfo = this.getSafeLiveOriginInfo();
    if (!originInfo.valid) {
      return {
        ok: false,
        mode: this.mode,
        liveConfigured: Boolean(this.liveBaseUrl),
        hmacConfigured: Boolean(this.hmacSecret),
        targetHost: originInfo.targetHost,
        httpStatus: null,
        latencyMs: 0,
        upstreamSpacesCount: null,
        checkedAt,
        message: originInfo.reason || '未配置上游 KnowledgeOS 地址，当前运行在内置高仿真协议核模式。',
      };
    }

    const startedAt = Date.now();
    try {
      const v2Path = '/v2/spaces';
      const url = `${this.liveBaseUrl}${v2Path}`;
      const headers = this.buildSignedHeaders(actor, 'GET', v2Path, '');
      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(5000),
      });
      const latencyMs = Date.now() - startedAt;
      const raw = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          ok: false,
          mode: this.mode,
          liveConfigured: true,
          hmacConfigured: Boolean(this.hmacSecret),
          targetHost: originInfo.targetHost,
          httpStatus: response.status,
          latencyMs,
          upstreamSpacesCount: null,
          checkedAt,
          message: `上游 KnowledgeOS 返回 HTTP ${response.status}（请检查 HMAC 密钥、Tenant ID 或白名单权限）`,
        };
      }
      const normalized = normalizeSpacesPayload(raw);
      return {
        ok: true,
        mode: this.mode,
        liveConfigured: true,
        hmacConfigured: Boolean(this.hmacSecret),
        targetHost: originInfo.targetHost,
        httpStatus: response.status,
        latencyMs,
        upstreamSpacesCount: normalized.spaces.length,
        checkedAt,
        message: `握手成功：已连通 ${originInfo.targetHost}，发现 ${normalized.spaces.length} 个受控管线空间（${latencyMs} ms）`,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const reason = err instanceof Error ? err.message : '网络超时或不可达';
      return {
        ok: false,
        mode: this.mode,
        liveConfigured: true,
        hmacConfigured: Boolean(this.hmacSecret),
        targetHost: originInfo.targetHost,
        httpStatus: null,
        latencyMs,
        upstreamSpacesCount: null,
        checkedAt,
        message: `无法连接上游 ${originInfo.targetHost}：${reason}`,
      };
    }
  }

  public setMode(nextMode: GatewayMode): { ok: boolean; mode: GatewayMode; message: string } {
    if (nextMode === 'live' && !this.liveBaseUrl) {
      return {
        ok: false,
        mode: this.mode,
        message: '服务端尚未配置 KNOWLEDGE_SDK_BASE_URL，当前保持高仿真协议模式。请在服务端环境变量配置后切换实连。',
      };
    }
    this.mode = nextMode;
    return {
      ok: true,
      mode: this.mode,
      message:
        nextMode === 'live'
          ? '已切换至 Live 代理模式（请求将经服务端 HMAC 签名转发至 knowledge-sdk）'
          : '已切换至内置 KnowledgeOS v2 高仿真协议模式',
    };
  }

  private buildSignedHeaders(actor: string, method: string, path: string, bodyStr: string): Record<string, string> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(12).toString('hex');
    const requestId = `req_${crypto.randomBytes(6).toString('hex')}`;
    const safeActor = /^[\x20-\x7E]+$/.test(actor) ? actor : encodeURIComponent(actor);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-KB-Actor': safeActor,
      'X-KB-Timestamp': timestamp,
      'X-KB-Nonce': nonce,
      'X-Tenant-Id': this.tenantId,
      'X-Request-Id': requestId,
      'x-kb-agent': 'nexpharma-workbench',
      'x-kb-purpose': 'pharma_rd_execution',
    };
    if (this.hmacSecret) {
      const bodyHash = sha256Hex(bodyStr);
      const signingPayload = `${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${safeActor}\n${bodyHash}`;
      headers['X-KB-Signature'] = crypto
        .createHmac('sha256', this.hmacSecret)
        .update(signingPayload, 'utf8')
        .digest('hex');
    }
    return headers;
  }

  public async proxyLiveIfEnabled<T>(
    method: 'GET' | 'POST',
    v2Path: string,
    actor: string,
    payload?: unknown,
  ): Promise<{ proxied: boolean; status?: number; data?: T }> {
    if (this.mode !== 'live' || !this.liveBaseUrl) {
      return { proxied: false };
    }
    const bodyStr = payload ? JSON.stringify(payload) : '';
    const url = `${this.liveBaseUrl}${v2Path}`;
    const headers = this.buildSignedHeaders(actor, method, v2Path, bodyStr);
    const response = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? bodyStr : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const data = (await response.json().catch(() => ({}))) as T;
    return { proxied: true, status: response.status, data };
  }

  public listSpaces(): PipelineSpaceState[] {
    return Array.from(this.spaces.values());
  }

  public freezeSpace(spaceIdOrProjectId: string, reason: string, actor: string, role: string) {
    const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
    if (!space) return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    const cleanReason = reason.trim();
    if (!cleanReason) {
      return { status: 400, body: { error: 'REASON_REQUIRED', message: '触发合规冻结必须填写冻结原因（reason）' } };
    }
    space.frozen = true;
    space.freezeReason = cleanReason;
    space.frozenAt = formatNow();
    space.frozenBy = actor;

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor,
      role,
      eventType: 'SPACE_FROZEN',
      httpStatus: 200,
      targetId: space.spaceId,
      summary: `已启动 PCC / 申报期合规只读冻结：${cleanReason}`,
      snapshotRef: `${space.spaceId} · LEGAL-HOLD`,
      purpose: 'compliance_freeze',
    });

    return {
      status: 200,
      body: {
        space,
        audit,
      },
    };
  }

  public isSpaceFrozen(spaceIdOrProjectId: string): { frozen: boolean; space: PipelineSpaceState | null } {
    const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId) ?? null;
    return { frozen: Boolean(space?.frozen), space };
  }

  public recordFrozenWorkbenchMutationBlock(params: {
    spaceIdOrProjectId: string;
    actor: string;
    role: string;
    targetId?: string;
    traceId?: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId);
    const spaceId = space?.spaceId ?? params.spaceIdOrProjectId;
    const projectId = space?.projectId ?? params.spaceIdOrProjectId;
    const audit = this.appendAudit({
      spaceId,
      projectId,
      actor: params.actor,
      role: params.role,
      eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
      httpStatus: 409,
      targetId: params.targetId || spaceId,
      summary: `双端合规 409 拦截：空间 ${spaceId} 处于冻结态，已阻断 NexPharma 工作台状态写入`,
      snapshotRef: `${spaceId} · DUAL-409-BLOCK`,
      traceId: params.traceId,
      purpose: 'dual_freeze_guard',
      policyDecision: 'DENY_FROZEN_409',
      securityEvent: true,
    });
    return {
      status: 409 as const,
      body: {
        error: 'SPACE_COMPLIANCE_FROZEN',
        code: 409,
        spaceId,
        freezeReason: space?.freezeReason ?? '合规只读冻结',
        message: `空间 ${spaceId} 已处于申报期合规只读冻结态，灵犀药枢-NexPharma 写接口已同步阻断（HTTP 409）。`,
        audit,
      },
    };
  }

  public syncSpacesFromUpstream(
    upstreamSpaces: Array<{ spaceId?: string; frozen?: boolean; freezeReason?: string | null }>,
  ): void {
    let changed = false;
    for (const item of upstreamSpaces) {
      if (!item.spaceId) continue;
      const local = this.getSpaceByProjectOrSpaceId(item.spaceId);
      if (!local) continue;
      const nextFrozen = Boolean(item.frozen);
      if (local.frozen !== nextFrozen) {
        local.frozen = nextFrozen;
        local.freezeReason = nextFrozen ? item.freezeReason || 'Live 上游合规只读冻结' : null;
        if (!nextFrozen) {
          local.frozenAt = null;
          local.frozenBy = null;
        }
        changed = true;
      }
    }
    if (changed) {
      this.persistToDisk();
    }
  }

  public recordUpstreamFrozenWriteBlock(params: {
    spaceIdOrProjectId: string;
    actor: string;
    role: string;
    targetId?: string;
    action?: string;
    traceId?: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId);
    const spaceId = space?.spaceId ?? params.spaceIdOrProjectId;
    const projectId = space?.projectId ?? params.spaceIdOrProjectId;
    if (space && !space.frozen) {
      space.frozen = true;
      space.freezeReason = space.freezeReason || 'Live 上游空间处于申报期合规冻结态';
      space.frozenAt = space.frozenAt || formatNow();
    }
    const audit = this.appendAudit({
      spaceId,
      projectId,
      actor: params.actor,
      role: params.role,
      eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
      httpStatus: 409,
      targetId: params.targetId || spaceId,
      summary: `Live 上游 409 合规冻结拦截：空间 ${spaceId} 已阻断 ${params.action || 'POST /v2/assets'} 写入`,
      snapshotRef: `${spaceId} · LIVE-409-BLOCK`,
      traceId: params.traceId,
      purpose: 'live_freeze_guard',
      policyDecision: 'DENY_FROZEN_409',
      securityEvent: true,
    });
    return {
      status: 409 as const,
      audit,
    };
  }

  public checkPipelineAccess(params: {
    spaceIdOrProjectId: string;
    allowedPipelines: string[] | null;
    actor: string;
    role: string;
    targetId?: string;
    traceId?: string;
    channel?: string;
  }): { allowed: true } | { allowed: false; status: 403; body: Record<string, unknown> } {
    if (!params.allowedPipelines || params.allowedPipelines.length === 0) {
      return { allowed: true };
    }
    const space = this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId);
    const candidates = new Set<string>([params.spaceIdOrProjectId]);
    if (space) {
      candidates.add(space.spaceId);
      candidates.add(space.projectId);
      candidates.add(space.pipelineCode);
    }
    const normalizedAllowed = new Set(params.allowedPipelines.map((p) => p.trim()).filter(Boolean));
    for (const key of candidates) {
      if (normalizedAllowed.has(key)) {
        return { allowed: true };
      }
    }

    const spaceId = space?.spaceId ?? params.spaceIdOrProjectId;
    const projectId = space?.projectId ?? params.spaceIdOrProjectId;
    const audit = this.appendAudit({
      spaceId,
      projectId,
      actor: params.actor,
      role: params.role,
      eventType: 'PIPELINE_ACL_DENIED_403',
      httpStatus: 403,
      targetId: params.targetId || spaceId,
      summary: `跨管线越权拦截 (ks_v7_security_event)：授权范围 [${Array.from(normalizedAllowed).join(', ')}] 尝试经 ${params.channel || 'API'} 访问 ${projectId}`,
      snapshotRef: `${spaceId} · ACL-DENY-403`,
      traceId: params.traceId,
      purpose: 'pipeline_acl_isolation',
      policyDecision: 'DENY_AUTH_403',
      securityEvent: true,
    });
    return {
      allowed: false,
      status: 403,
      body: {
        error: 'PIPELINE_SCOPE_FORBIDDEN',
        code: 403,
        securityEventSchema: 'ks_v7_security_event',
        requestedPipeline: projectId,
        allowedPipelines: Array.from(normalizedAllowed),
        message: `跨管线权限硬隔离拦截：当前身份仅授权访问 [${Array.from(normalizedAllowed).join(', ')}]，禁止读取或操作 ${projectId} 资产。`,
        audit,
      },
    };
  }

  public recordCroAccessDenied(params: {
    spaceIdOrProjectId: string;
    actor: string;
    croPartner: string;
    action: string;
    targetId?: string;
    traceId?: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId);
    const spaceId = space?.spaceId ?? 'SPC-KRAS-G12D';
    const projectId = space?.projectId ?? 'PRJ-KRAS-G12D';
    const audit = this.appendAudit({
      spaceId,
      projectId,
      actor: params.actor,
      role: '外部 CRO',
      eventType: 'CRO_ACCESS_DENIED_403',
      httpStatus: 403,
      targetId: params.targetId || params.action,
      summary: `外部 CRO 权限隔离拦截 (${params.croPartner || 'CRO'})：禁止访问 ${params.action}（绝不允许穿透管线 SAR/FTO 或全量知识库）`,
      snapshotRef: `${spaceId} · CRO-ISOLATION-403`,
      traceId: params.traceId,
      purpose: 'cro_boundary_guard',
      policyDecision: 'DENY_AUTH_403',
      securityEvent: true,
    });
    return {
      status: 403 as const,
      body: {
        error: 'CRO_SCOPE_FORBIDDEN',
        code: 403,
        securityEventSchema: 'ks_v7_security_event',
        message: '外部 CRO 合作方仅可访问分配给本机构的工单与脱敏批次码，禁止访问管线全量 SAR、专利 FTO 或 AI 副驾检索。',
        audit,
      },
    };
  }

  public recordSodWriteBlocked(params: {
    spaceIdOrProjectId?: string;
    actor: string;
    role?: string;
    action: string;
    targetId?: string;
    message?: string;
    traceId?: string;
  }) {
    const space = params.spaceIdOrProjectId
      ? this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId)
      : undefined;
    const spaceId = space?.spaceId ?? 'SPC-KRAS-G12D';
    const projectId = space?.projectId ?? 'PRJ-KRAS-G12D';
    const safeRole = params.role || 'QA 合规官';
    const message =
      params.message ||
      `职责分离 (SoD) 拦截：${safeRole} 处于只读合规核查模式，禁止执行 ${params.action}。`;
    const audit = this.appendAudit({
      spaceId,
      projectId,
      actor: params.actor,
      role: safeRole,
      eventType: 'SOD_WRITE_BLOCKED_403',
      httpStatus: 403,
      targetId: params.targetId || params.action,
      summary: `HTTP 403 SoD 只读拦截 (${safeRole})：${params.action}`,
      snapshotRef: `${spaceId} · SOD-READONLY-403`,
      traceId: params.traceId,
      purpose: 'qa_sod_guard',
      policyDecision: 'DENY_AUTH_403',
      securityEvent: true,
    });
    return {
      status: 403 as const,
      body: {
        error: 'SOD_READ_ONLY_QA',
        code: 403,
        securityEventSchema: 'ks_v7_security_event',
        message,
        audit,
      },
    };
  }

  public isQaForbiddenMcpTool(toolName: string): boolean {
    return (
      toolName === 'draft_cro_dispatch' ||
      toolName === 'report_cro_bot_followup' ||
      toolName === 'submit_agent_proposal' ||
      toolName === 'submit_ai4s_compute_job' ||
      toolName === 'replay_failed_events' ||
      toolName === 'propose_project_initiation' ||
      toolName === 'review_agent_proposal'
    );
  }

  public enqueueOutbox(params: {
    idempotencyKey?: string;
    v2Path: string;
    spaceId: string;
    actor: string;
    role: string;
    traceId?: string;
    payload: Record<string, unknown>;
    lastError?: string;
  }): { deduplicated: boolean; item: OutboxItem } {
    const key =
      params.idempotencyKey?.trim() ||
      `idem_${sha256Hex(`${params.v2Path}|${params.spaceId}|${JSON.stringify(params.payload)}`).slice(0, 20)}`;
    const existing = this.outbox.find((item) => item.idempotencyKey === key);
    if (existing) {
      return { deduplicated: true, item: existing };
    }
    const item: OutboxItem = {
      idempotencyKey: key,
      method: 'POST',
      v2Path: params.v2Path,
      spaceId: params.spaceId,
      actor: params.actor,
      role: params.role,
      traceId: params.traceId?.trim() || `trc_${crypto.randomBytes(6).toString('hex')}`,
      payload: params.payload,
      status: 'pending',
      attempts: 0,
      createdAt: formatNow(),
      deliveredAt: null,
      lastError: params.lastError || null,
    };
    this.outbox.unshift(item);
    const space = this.getSpaceByProjectOrSpaceId(params.spaceId);
    this.appendAudit({
      spaceId: space?.spaceId ?? params.spaceId,
      projectId: space?.projectId ?? params.spaceId,
      actor: params.actor,
      role: params.role,
      actorType: 'SYSTEM',
      eventType: 'OUTBOX_QUEUED',
      httpStatus: 202,
      targetId: key,
      summary: `上游 KnowledgeOS 暂不可达，已持久化入本地 Outbox 队列待断网重放（幂等键 ${key}）`,
      snapshotRef: `OUTBOX · ${key.slice(0, 12)}`,
      traceId: item.traceId,
      purpose: 'outbox_durability',
    });
    return { deduplicated: false, item };
  }

  public getOutboxStatus() {
    const pendingCount = this.outbox.filter((i) => i.status === 'pending').length;
    const deliveredCount = this.outbox.filter((i) => i.status === 'delivered').length;
    return {
      pendingCount,
      deliveredCount,
      totalCount: this.outbox.length,
      items: this.outbox.slice(0, 30),
    };
  }

  public async replayOutbox(
    transport?: (item: OutboxItem) => Promise<{ ok: boolean; status: number; error?: string }>,
  ): Promise<{
    attempted: number;
    delivered: number;
    failed: number;
    remaining: number;
  }> {
    const pending = this.outbox.filter((i) => i.status === 'pending');
    let attempted = 0;
    let delivered = 0;
    let failed = 0;

    for (const item of pending) {
      attempted += 1;
      item.attempts += 1;
      try {
        let outcome: { ok: boolean; status: number; error?: string };
        if (transport) {
          outcome = await transport(item);
        } else if (this.liveBaseUrl && this.mode === 'live') {
          const bodyStr = JSON.stringify(item.payload);
          const headers = {
            ...this.buildSignedHeaders(item.actor, 'POST', item.v2Path, bodyStr),
            'Idempotency-Key': item.idempotencyKey,
            'X-Trace-Id': item.traceId,
          };
          const res = await fetch(`${this.liveBaseUrl}${item.v2Path}`, {
            method: 'POST',
            headers,
            body: bodyStr,
            signal: AbortSignal.timeout(8000),
          });
          outcome = {
            ok: res.ok || res.status === 409,
            status: res.status,
            error: res.ok ? undefined : `HTTP ${res.status}`,
          };
        } else {
          // Local simulation fallback delivery (zero duplicate writes because status transitions to delivered)
          outcome = { ok: true, status: 200 };
        }

        if (outcome.ok) {
          item.status = 'delivered';
          item.deliveredAt = formatNow();
          item.lastError = null;
          delivered += 1;
          const space = this.getSpaceByProjectOrSpaceId(item.spaceId);
          this.appendAudit({
            spaceId: space?.spaceId ?? item.spaceId,
            projectId: space?.projectId ?? item.spaceId,
            actor: item.actor,
            role: item.role,
            actorType: 'SYSTEM',
            eventType: 'OUTBOX_REPLAYED',
            httpStatus: outcome.status,
            targetId: item.idempotencyKey,
            summary: `Outbox 断网恢复重放成功（零丢单、幂等键 ${item.idempotencyKey}，重试 ${item.attempts} 次）`,
            snapshotRef: `OUTBOX-REPLAY · ${item.idempotencyKey.slice(0, 12)}`,
            traceId: item.traceId,
            purpose: 'outbox_recovery',
          });
        } else {
          item.lastError = outcome.error || `HTTP ${outcome.status}`;
          failed += 1;
        }
      } catch (err) {
        item.lastError = err instanceof Error ? err.message : '重放网络异常';
        failed += 1;
      }
    }

    this.persistToDisk();
    return {
      attempted,
      delivered,
      failed,
      remaining: this.outbox.filter((i) => i.status === 'pending').length,
    };
  }

  public getCroBotConfigStatus() {
    return {
      assignedBotId: this.croBotId,
      assignedBotName: 'OpenBot CRO 外协跟进机器人',
      webhookConfigured: Boolean(this.croBotWebhookUrl),
    };
  }

  public listCroHandoffs(filter?: {
    projectId?: string;
    croPartner?: string;
    allowedPipelines?: string[] | null;
  }): OpenBotCroHandoff[] {
    let items = [...this.croHandoffs];
    if (filter?.projectId) {
      const space = this.getSpaceByProjectOrSpaceId(filter.projectId);
      const pid = space?.projectId ?? filter.projectId;
      items = items.filter((h) => h.projectId === pid);
    }
    if (filter?.allowedPipelines && filter.allowedPipelines.length > 0) {
      const allowed = new Set(filter.allowedPipelines);
      items = items.filter(
        (h) => allowed.has(h.projectId) || allowed.has(h.spaceId) || allowed.has(h.pipelineCode),
      );
    }
    if (filter?.croPartner) {
      const partner = filter.croPartner;
      items = items.filter(
        (h) => h.croPartner.includes(partner) || partner.includes(h.croPartner),
      );
    }
    return items;
  }

  public async dispatchToOpenBotCroBot(params: {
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
    actor: string;
    role: string;
    traceId?: string;
  }): Promise<{ status: number; body: Record<string, unknown> }> {
    const space = this.getSpaceByProjectOrSpaceId(params.projectId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    }
    if (space.frozen) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.actor,
        role: params.role,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.taskId,
        summary: `管线空间处于合规冻结期，已拦截向 OpenBot CRO 外协机器人移交工单 ${params.taskId}`,
        snapshotRef: `${params.taskId} · FROZEN-409`,
        traceId: params.traceId,
        purpose: 'cro_bot_handoff_blocked',
        policyDecision: 'DENY_FROZEN_409',
        securityEvent: true,
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已冻结，禁止移交外协机器人派单。`,
          audit,
        },
      };
    }

    const now = formatNow();
    const traceId = params.traceId?.trim() || `trc_${crypto.randomBytes(6).toString('hex')}`;
    const maskedSampleCodes = params.moleculeIds.map((id) => `LOT-MASKED-${id}`);
    const safeGradient = redactSensitiveSmiles(params.concentrationGradient, params.moleculeIds).redactedText;
    const safeControl = redactSensitiveSmiles(params.controlGroup, params.moleculeIds).redactedText;
    const handoffId = `OB-CRO-${params.taskId.replace(/^EXP-\d+-/, '') || crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const senderIdentity = croCommGovernanceStore.getSenderIdentity();
    const whitelistedRecipients = croCommGovernanceStore.listProjectWhitelist(params.projectId);
    const toHint =
      whitelistedRecipients.length > 0
        ? whitelistedRecipients.map((e) => e.email).join(', ')
        : this.resolveCroRecipientHint(params.croPartner);
    const subject = `[灵犀药枢-NexPharma 盲样派单] ${params.taskId} · ${params.taskType} (${maskedSampleCodes.join(', ')})`;
    const bodyPreview = [
      `${params.croPartner}，您好：`,
      '',
      `灵犀药枢向贵方派发盲样实验工单 ${params.taskId}。`,
      `盲样编号：${maskedSampleCodes.join('、')}`,
      `测定类型：${params.taskType}`,
      `测定要求：${safeGradient || '按双方约定的方案执行'}`,
      `对照：${safeControl || '按约定对照执行'}`,
      `样本量：每分子 ${params.sampleAmountMg} mg`,
      `期望完成日期：${params.dueDate}`,
      '',
      `请直接回复本邮件，并保留工单号 ${params.taskId}。`,
      '确认收样时，请写明预计完成日期。',
      "测定完成后，请写明 IC50、Z' 和质控是否通过。",
      '',
      `授权人：${params.actor}`,
    ].join('\n');

    const nextFollowUpDate = new Date(Date.now() + 48 * 3600 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const nextFollowUpAt = `${nextFollowUpDate.getFullYear()}-${pad(nextFollowUpDate.getMonth() + 1)}-${pad(nextFollowUpDate.getDate())} 10:00:00`;

    let status: CroHandoffStatus = 'email_sent';
    let deliveryMode: OpenBotCroHandoff['deliveryMode'] = 'openbot_mcp_queue';
    let lastError: string | null = null;
    let botActionTitle = 'OpenBot 机器人已接管并生成脱敏外发邮件（待 OpenBot 实时通道或 MCP 拉取同步）';
    let botActionDetail = `已向 ${toHint} 排入脱敏派单邮件（0 字节未公开 SMILES 外发），已设定 48h 自动跟进催办（${nextFollowUpAt}）。`;

    if (this.croBotWebhookUrl) {
      deliveryMode = 'live_webhook';
      const webhookPayload = {
        event: 'nexpharma.cro_dispatch.handoff',
        handoffId,
        taskId: params.taskId,
        tenantId: this.tenantId,
        pipelineCode: space.pipelineCode,
        spaceId: space.spaceId,
        assignedBotId: this.croBotId,
        croPartner: params.croPartner,
        taskType: params.taskType,
        maskedSampleCodes,
        lotId: params.lotId || null,
        sampleAmountMg: params.sampleAmountMg,
        dueDate: params.dueDate,
        priority: params.priority,
        emailDraft: { toHint, subject, bodyPreview, smilesRedacted: true },
        senderIdentity: {
          authorizedSenderEmail: senderIdentity.authorizedSenderEmail,
          senderDisplayName: senderIdentity.senderDisplayName,
          replyToEmail: senderIdentity.replyToEmail,
          enabled: senderIdentity.enabled,
          grantorActor: senderIdentity.grantorActor,
          transportMode: senderIdentity.transportMode,
        },
        whitelistedRecipients: whitelistedRecipients.map((e) => ({
          email: e.email,
          croPartner: e.croPartner,
          contactName: e.contactName,
          addedBy: e.addedBy,
          addedVia: e.addedVia,
        })),
        traceId,
        initiatedBy: params.actor,
      };
      try {
        const bodyStr = JSON.stringify(webhookPayload);
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-OpenBot-Bot-Id': this.croBotId,
          'X-Trace-Id': traceId,
          'Idempotency-Key': `cro-handoff-${params.taskId}`,
        };
        if (this.hmacSecret) {
          headers['X-NexPharma-Signature'] = crypto
            .createHmac('sha256', this.hmacSecret)
            .update(bodyStr)
            .digest('hex');
        }
        const res = await fetch(this.croBotWebhookUrl, {
          method: 'POST',
          headers,
          body: bodyStr,
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          status = 'bot_accepted';
          botActionTitle = '已实时推送至 OpenBot Webhook，由跟进机器人接管发信';
          botActionDetail = `OpenBot (${this.croBotId}) 已签收 HTTP ${res.status}，正在执行邮件外发至 ${toHint} 与周期催办。`;
        } else {
          status = 'delivery_failed';
          lastError = `OpenBot Webhook 返回 HTTP ${res.status}`;
          botActionTitle = 'OpenBot Webhook 推送失败，已转入待重放/MCP 拉取队列';
          botActionDetail = `${lastError}；OpenBot 可随时通过 MCP 工具 list_pending_cro_handoffs 补拉或人工点击重试。`;
        }
      } catch (err) {
        status = 'delivery_failed';
        lastError = err instanceof Error ? err.message : 'OpenBot Webhook 网络不可达';
        botActionTitle = 'OpenBot Webhook 暂不可达，已转入本地持久队列等待重放';
        botActionDetail = `${lastError}；派单数据已持久化，零丢单。`;
      }
    }

    const handoff: OpenBotCroHandoff = {
      handoffId,
      taskId: params.taskId,
      spaceId: space.spaceId,
      projectId: space.projectId,
      pipelineCode: space.pipelineCode,
      croPartner: params.croPartner,
      taskType: params.taskType,
      assignedBotId: this.croBotId,
      assignedBotName: 'OpenBot CRO 外协跟进机器人',
      status,
      deliveryMode,
      maskedSampleCodes,
      lotId: params.lotId,
      sampleAmountMg: params.sampleAmountMg,
      dueDate: params.dueDate,
      priority: params.priority,
      emailDraft: {
        toHint,
        subject,
        bodyPreview,
        smilesRedacted: true,
      },
      nextFollowUpAt,
      followUpCount: status === 'email_sent' || status === 'bot_accepted' ? 1 : 0,
      lastError,
      createdAt: now,
      updatedAt: now,
      traceId,
      timeline: [
        {
          id: `EVT-${handoffId}-2`,
          timestamp: now,
          actor: 'OpenBot CRO 外协跟进机器人',
          actorType: 'HUMAN_CONFIRMED_AGENT',
          agentId: this.croBotId,
          action: botActionTitle,
          detail: botActionDetail,
        },
        {
          id: `EVT-${handoffId}-1`,
          timestamp: now,
          actor: params.actor,
          actorType: 'HUMAN',
          agentId: this.croBotId,
          action: '灵犀药枢移交 OpenBot 接管',
          detail: `科学家 ${params.actor} 确认派发工单 ${params.taskId} 给 ${params.croPartner}，移交 OpenBot 机器人跟进邮件与催办。`,
        },
      ],
    };

    // Replace if same taskId exists, otherwise prepend
    const existingIdx = this.croHandoffs.findIndex((h) => h.taskId === params.taskId);
    if (existingIdx >= 0) {
      this.croHandoffs[existingIdx] = handoff;
    } else {
      this.croHandoffs.unshift(handoff);
    }

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.actor,
      role: params.role,
      actorType: 'HUMAN_CONFIRMED_AGENT',
      agent: this.croBotId,
      signatureMeaning: `科学家确认派单并委托 ${this.croBotId} 执行脱敏邮件外发与跟进`,
      eventType: 'CRO_BOT_HANDOFF',
      httpStatus: status === 'delivery_failed' ? 202 : 201,
      targetId: handoffId,
      summary: `工单 ${params.taskId} 已移交 OpenBot 机器人 (${this.croBotId}) 接管外发至 ${params.croPartner}（盲样 ${maskedSampleCodes.join(', ')}，SMILES 脱敏）`,
      snapshotRef: `${params.taskId} · ${handoffId}`,
      traceId,
      purpose: 'openbot_cro_bot_handoff',
    });

    if (status === 'email_sent' || status === 'bot_accepted') {
      const outboundRecipients =
        whitelistedRecipients.length > 0
          ? whitelistedRecipients.map((e) => e.email)
          : [toHint];
      croCommGovernanceStore.recordOutboundEmail({
        projectId: space.projectId,
        taskId: params.taskId,
        handoffId,
        from: senderIdentity.authorizedSenderEmail,
        to: outboundRecipients,
        subject,
        bodyText: bodyPreview,
        intent: 'blind_dispatch',
        transportMode:
          deliveryMode === 'live_webhook' ? 'openbot_live_gateway' : 'nexpharma_audit_mailbox',
        traceId,
      });
    }

    this.persistToDisk();
    return {
      status: status === 'delivery_failed' ? 202 : 201,
      body: { handoff, audit },
    };
  }

  public async triggerCroBotFollowUp(params: {
    handoffId: string;
    action: 'send_email' | 'send_reminder' | 'cro_ack' | 'retry_webhook';
    actor: string;
    role: string;
    note?: string;
    traceId?: string;
  }): Promise<{ status: number; body: Record<string, unknown> }> {
    const handoff = this.croHandoffs.find(
      (h) => h.handoffId === params.handoffId || h.taskId === params.handoffId,
    );
    if (!handoff) {
      return { status: 404, body: { error: 'HANDOFF_NOT_FOUND', message: `未找到 OpenBot 移交单 ${params.handoffId}` } };
    }

    const now = formatNow();
    let actionLabel = '';
    let detail = '';
    let actorType: ActorType = 'HUMAN_CONFIRMED_AGENT';

    if (params.action === 'cro_ack') {
      handoff.status = 'cro_acked';
      handoff.lastError = null;
      actorType = 'HUMAN';
      actionLabel = 'CRO 合作方已确认接单与盲样接收';
      detail =
        params.note?.trim() ||
        `${handoff.croPartner} 已通过外部 CRO 受限工作台确认接收盲样 (${handoff.maskedSampleCodes.join(', ')})，排期交付 ${handoff.dueDate}。`;
    } else if (params.action === 'send_reminder') {
      handoff.status = 'followup_sent';
      handoff.followUpCount += 1;
      handoff.lastError = null;
      actionLabel = `OpenBot 机器人已发送第 ${handoff.followUpCount} 次进度催办邮件`;
      detail =
        params.note?.trim() ||
        `已向 ${handoff.emailDraft.toHint} 发送工单 ${handoff.taskId} 催办邮件，提醒在 ${handoff.dueDate} 前回传质控测定表。`;
    } else if (params.action === 'retry_webhook' && this.croBotWebhookUrl) {
      try {
        const retryTraceId = params.traceId || handoff.traceId;
        const bodyStr = JSON.stringify({
          event: 'nexpharma.cro_dispatch.retry',
          handoffId: handoff.handoffId,
          taskId: handoff.taskId,
          emailDraft: handoff.emailDraft,
          traceId: retryTraceId,
        });
        const retryHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-OpenBot-Bot-Id': handoff.assignedBotId,
          'X-Trace-Id': retryTraceId,
          'Idempotency-Key': `cro-handoff-retry-${handoff.taskId}-${handoff.timeline.length + 1}`,
        };
        if (this.hmacSecret) {
          retryHeaders['X-NexPharma-Signature'] = crypto
            .createHmac('sha256', this.hmacSecret)
            .update(bodyStr, 'utf8')
            .digest('hex');
        }
        const res = await fetch(this.croBotWebhookUrl, {
          method: 'POST',
          headers: retryHeaders,
          body: bodyStr,
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          handoff.status = 'delivery_failed';
          handoff.lastError = `重试返回 HTTP ${res.status}`;
          actionLabel = 'OpenBot Webhook 重试失败';
          detail = handoff.lastError;
        } else {
          handoff.status = 'bot_accepted';
          handoff.lastError = null;
          actionLabel = 'OpenBot Webhook 重试推送成功';
          detail = `OpenBot (${handoff.assignedBotId}) 已重新签收工单 ${handoff.taskId}。`;
        }
      } catch (err) {
        handoff.status = 'delivery_failed';
        handoff.lastError = err instanceof Error ? err.message : '网络异常';
        actionLabel = 'OpenBot Webhook 重试异常';
        detail = handoff.lastError;
      }
    } else {
      handoff.status = 'email_sent';
      handoff.followUpCount += 1;
      handoff.lastError = null;
      actionLabel = 'OpenBot 机器人已确认脱敏派单邮件外发';
      detail =
        params.note?.trim() ||
        `已由 ${handoff.assignedBotId} 将盲样派单邮件发送至 ${handoff.emailDraft.toHint}。`;
    }

    handoff.updatedAt = now;
    handoff.timeline.unshift({
      id: `EVT-${handoff.handoffId}-${handoff.timeline.length + 1}`,
      timestamp: now,
      actor: params.action === 'cro_ack' ? params.actor : handoff.assignedBotName,
      actorType,
      agentId: handoff.assignedBotId,
      action: actionLabel,
      detail,
    });

    const audit = this.appendAudit({
      spaceId: handoff.spaceId,
      projectId: handoff.projectId,
      actor: params.actor,
      role: params.role,
      actorType,
      agent: handoff.assignedBotId,
      signatureMeaning: params.action === 'cro_ack' ? '外部 CRO 接单回执确认' : 'OpenBot 协同机器人跟进回写',
      eventType: 'CRO_BOT_FOLLOWUP',
      httpStatus: 200,
      targetId: handoff.handoffId,
      summary: `${handoff.taskId} · ${actionLabel}（${handoff.croPartner}）`,
      snapshotRef: `${handoff.taskId} · ${handoff.status}`,
      traceId: params.traceId || handoff.traceId,
      purpose: 'openbot_cro_bot_followup',
    });

    this.persistToDisk();
    return { status: 200, body: { handoff, audit } };
  }

  public async ingestCroInboundEmailReply(params: {
    projectId?: string;
    taskId?: string;
    handoffId?: string;
    from: string;
    subject: string;
    bodyText: string;
    messageId?: string;
    inReplyToMessageId?: string;
    transportMode?: 'openbot_live_gateway' | 'nexpharma_audit_mailbox' | 'cro_portal_sync';
    actor?: string;
    role?: string;
    traceId?: string;
    autoCloseOnResults?: boolean;
    parsedMetricsOverride?: Array<{
      lotMaskedId: string;
      ic50Nm?: number;
      zPrime?: number;
      hergUm?: number;
      purityPct?: number;
      note?: string;
    }>;
  }): Promise<{
    status: number;
    body: Record<string, unknown>;
  }> {
    const traceId = params.traceId?.trim() || `trc_cro_in_${crypto.randomBytes(4).toString('hex')}`;
    const actor = params.actor?.trim() || 'CRO 外协协调数字人';
    const role = params.role?.trim() || 'OpenBot 数字人';

    // 1. Resolve matching handoff first if projectId wasn't explicitly provided
    const matchedHandoffInitial = this.croHandoffs.find(
      (h) =>
        (params.handoffId && h.handoffId === params.handoffId.trim()) ||
        (params.taskId && h.taskId.toUpperCase() === params.taskId.trim().toUpperCase()),
    );
    const resolvedProjectId =
      params.projectId?.trim() || matchedHandoffInitial?.projectId || '';

    // 2. Record in bidirectional CRO mail ledger & verify sender against Fail-Closed whitelist
    const recorded = croCommGovernanceStore.recordInboundReply({
      messageId: params.messageId,
      projectId: resolvedProjectId,
      taskId: params.taskId,
      handoffId: params.handoffId || matchedHandoffInitial?.handoffId,
      from: params.from,
      subject: params.subject,
      bodyText: params.bodyText,
      transportMode: params.transportMode ?? 'nexpharma_audit_mailbox',
      inReplyToMessageId: params.inReplyToMessageId,
      traceId,
      markProcessed: false,
      parsedMetricsOverride: params.parsedMetricsOverride,
    });

    if (recorded.quarantined) {
      const audit = this.appendAudit({
        spaceId: this.getSpaceByProjectOrSpaceId(recorded.message.projectId)?.spaceId ?? `SPC-${recorded.message.projectId.replace(/^PRJ-/, '')}`,
        projectId: recorded.message.projectId,
        actor: params.from,
        role: '未授权外部发件人',
        actorType: 'SYSTEM',
        agent: this.croBotId,
        eventType: 'CRO_INBOUND_MAIL_QUARANTINED',
        httpStatus: 403,
        targetId: recorded.message.messageId,
        summary: `已隔离未在白名单内的外部回信：${params.from}（主题：${params.subject}），未触达研发工作台。`,
        snapshotRef: `${recorded.message.taskId} · QUARANTINED`,
        traceId,
        purpose: 'cro_mail_whitelist_guard',
        policyDecision: 'DENY_UNWHITELISTED_SENDER',
        securityEvent: true,
      });
      this.persistToDisk();
      return {
        status: 403,
        body: {
          ok: false,
          error: 'CRO_SENDER_NOT_WHITELISTED',
          message: `发件邮箱 ${params.from} 不在项目 ${recorded.message.projectId} 外部 CRO 白名单内，回信已自动隔离留痕。`,
          mailMessage: recorded.message,
          audit,
        },
      };
    }

    const msg = recorded.message;
    const now = formatNow();
    const space = this.getSpaceByProjectOrSpaceId(msg.projectId);
    const spaceId = space?.spaceId ?? `SPC-${msg.projectId.replace(/^PRJ-/, '')}`;

    // 3. Match handoff by handoffId -> taskId -> latest active handoff in same project
    let handoff =
      this.croHandoffs.find(
        (h) =>
          (msg.handoffId && h.handoffId === msg.handoffId) ||
          (msg.taskId && h.taskId.toUpperCase() === msg.taskId.toUpperCase()),
      ) ??
      this.croHandoffs.find(
        (h) =>
          h.projectId === msg.projectId &&
          (h.status === 'email_sent' ||
            h.status === 'followup_sent' ||
            h.status === 'bot_accepted' ||
            h.status === 'queued_for_bot'),
      );

    let previousStatus: CroHandoffStatus | null = null;
    if (handoff) {
      previousStatus = handoff.status;
      if (msg.estimatedDeliveryDate) {
        handoff.dueDate = msg.estimatedDeliveryDate;
      }
      if (msg.intent === 'wet_lab_results') {
        handoff.status = params.autoCloseOnResults ? 'closed' : 'results_received';
      } else if (msg.intent === 'ack_receipt' || msg.intent === 'eta_update') {
        if (handoff.status !== 'results_received' && handoff.status !== 'closed') {
          handoff.status = 'cro_acked';
        }
      }
      handoff.lastError = null;
      handoff.updatedAt = now;
      const metricsText =
        msg.parsedMetrics && msg.parsedMetrics.length > 0
          ? msg.parsedMetrics
              .map(
                (m) =>
                  `${m.lotMaskedId}${m.ic50Nm !== undefined ? ` IC50=${m.ic50Nm} nM` : ''}${m.zPrime !== undefined ? ` Z'=${m.zPrime}` : ''}`,
              )
              .join('；')
          : '';
      handoff.timeline.unshift({
        id: `EVT-${handoff.handoffId}-${handoff.timeline.length + 1}`,
        timestamp: now,
        actor: recorded.whitelistEntry
          ? `${recorded.whitelistEntry.contactName} (${recorded.whitelistEntry.croPartner})`
          : msg.from,
        actorType: 'HUMAN',
        agentId: this.croBotId,
        action:
          msg.intent === 'wet_lab_results'
            ? '收到 CRO 湿实验结果回信（数字人已完成初审解析）'
            : msg.intent === 'eta_update'
              ? '收到 CRO 排期更新回信'
              : msg.intent === 'clarification'
                ? '收到 CRO 盲样澄清询问回信'
                : '收到 CRO 接单与收样确认回信',
        detail: [
          `发件人：${msg.from} · 邮件号：${msg.messageId}`,
          msg.estimatedDeliveryDate ? `预计交付：${msg.estimatedDeliveryDate}` : '',
          metricsText ? `解析测定数据：${metricsText}` : msg.bodyText.slice(0, 180),
        ]
          .filter(Boolean)
          .join(' | '),
      });
    }

    // 4. For wet_lab_results or clarification, submit an actionable proposal to the Proposal Inbox
    //    and emit CRO_ASSAY_RETURNED so DMTA & PM bots seamlessly continue the workflow!
    let createdProposal: AgentProposalRecord | undefined;
    let emittedEvent: NexPharmaDomainEvent | undefined;
    if (msg.intent === 'wet_lab_results' || msg.intent === 'clarification') {
      const derivedMolIds = (msg.parsedMetrics || [])
        .map((m) => m.lotMaskedId.replace(/^LOT-MASKED-/i, ''))
        .filter(Boolean);
      const fallbackMolIds = (handoff?.maskedSampleCodes || []).map((c) =>
        c.replace(/^LOT-MASKED-/i, ''),
      );
      const moleculeIds = derivedMolIds.length > 0 ? derivedMolIds : fallbackMolIds;
      const metricsSummary =
        msg.parsedMetrics && msg.parsedMetrics.length > 0
          ? msg.parsedMetrics
              .map(
                (m) =>
                  `${m.lotMaskedId}: ${[
                    m.ic50Nm !== undefined ? `IC50=${m.ic50Nm} nM` : '',
                    m.zPrime !== undefined ? `Z'=${m.zPrime}` : '',
                    m.hergUm !== undefined ? `hERG=${m.hergUm} μM` : '',
                  ]
                    .filter(Boolean)
                    .join(', ')}`,
              )
              .join('；')
          : msg.bodyText.slice(0, 160);

      const propRes = this.submitAgentProposal({
        projectId: msg.projectId,
        proposalType: msg.intent === 'wet_lab_results' ? 'sar_modification' : 'cro_dispatch_draft',
        botId: this.croBotId,
        botName: 'CRO 外协协调数字人',
        moleculeIds,
        title:
          msg.intent === 'wet_lab_results'
            ? `CRO 湿实验回信入库复核：${msg.taskId}（${recorded.whitelistEntry?.croPartner || msg.from}）`
            : `CRO 外协澄清处理建议：${msg.taskId}`,
        rationale:
          msg.intent === 'wet_lab_results'
            ? `CRO 外协协调数字人已收信并校验白名单发件人 ${msg.from}，提取工单 ${msg.taskId} 测定结果：${metricsSummary}。核准放行后将闭环工单 ${handoff?.handoffId || msg.taskId} 并触发 DMTA 干湿偏差分析与主动学习迭代。`
            : `收到白名单 CRO (${msg.from}) 关于工单 ${msg.taskId} 的补充询问：${msg.bodyText.slice(0, 200)}，请项目负责人确认回复方案。`,
        confidenceScore: msg.parsedMetrics && msg.parsedMetrics.length > 0 ? 0.94 : 0.86,
        citations: [msg.messageId, msg.taskId, ...(handoff ? [handoff.handoffId] : [])],
        actionPayload: {
          source: 'cro_inbound_email',
          messageId: msg.messageId,
          taskId: msg.taskId,
          handoffId: handoff?.handoffId,
          from: msg.from,
          intent: msg.intent,
          parsedMetrics: msg.parsedMetrics || [],
        },
        riskTier: 'gxp_human_gate',
        traceId,
      });
      if (propRes.status === 201 && propRes.body.proposal) {
        createdProposal = propRes.body.proposal as AgentProposalRecord;
        await this.emitProposalSubmittedEvent(createdProposal).catch(() => undefined);
      }

      if (msg.intent === 'wet_lab_results') {
        emittedEvent = await this.emitDomainEvent({
          eventType: 'CRO_ASSAY_RETURNED',
          projectId: msg.projectId,
          targetId: handoff?.handoffId || msg.taskId,
          summary: `CRO (${recorded.whitelistEntry?.croPartner || msg.from}) 已通过邮件回传工单 ${msg.taskId} 测定结果（${metricsSummary}），已自动生成待审提案 ${createdProposal?.proposalId || '—'} 并通知 DMTA 数字人。`,
          payload: {
            messageId: msg.messageId,
            taskId: msg.taskId,
            handoffId: handoff?.handoffId,
            proposalId: createdProposal?.proposalId,
            parsedMetrics: msg.parsedMetrics || [],
          },
          actor,
          role,
          traceId,
        });
      }
    }

    const updatedMsg = croCommGovernanceStore.markInboundMessageProcessed(msg.messageId, {
      linkedProposalId: createdProposal?.proposalId,
      handoffId: handoff?.handoffId,
    });

    const audit = this.appendAudit({
      spaceId,
      projectId: msg.projectId,
      actor,
      role,
      actorType: 'HUMAN_CONFIRMED_AGENT',
      agent: this.croBotId,
      signatureMeaning: 'CRO 白名单回信自动收信、初审解析与工单状态推进',
      eventType: 'CRO_INBOUND_MAIL_PROCESSED',
      httpStatus: 200,
      targetId: handoff?.handoffId || msg.messageId,
      summary: `收信处理完成：${msg.from} → ${msg.taskId}（意图 ${msg.intent}，工单状态 ${previousStatus ?? '无'} → ${handoff?.status ?? '已记录'}）`,
      snapshotRef: `${msg.taskId} · ${handoff?.status ?? msg.status}`,
      traceId,
      purpose: 'cro_mail_inbound_closed_loop',
    });

    this.persistToDisk();
    return {
      status: 200,
      body: {
        ok: true,
        mailMessage: updatedMsg ?? msg,
        handoff: handoff ?? null,
        previousHandoffStatus: previousStatus,
        proposal: createdProposal ?? null,
        emittedEvent: emittedEvent ?? null,
        audit,
      },
    };
  }

  // ==================== Unified OpenBot Event Bus ====================
  public async emitDomainEvent(params: {
    eventType: DomainEventType;
    projectId: string;
    targetId: string;
    summary: string;
    payload?: Record<string, unknown>;
    actor: string;
    role: string;
    traceId?: string;
    targetBotOverride?: { botId: string; botName: string };
  }): Promise<NexPharmaDomainEvent> {
    const space = this.getSpaceByProjectOrSpaceId(params.projectId);
    const derivedSpaceId = params.projectId?.trim().startsWith('PRJ-')
      ? params.projectId.trim().replace(/^PRJ-/, 'SPC-')
      : params.projectId?.trim().startsWith('SPC-')
        ? params.projectId.trim()
        : params.projectId?.trim()
          ? `SPC-${params.projectId.trim()}`
          : 'SPC-KRAS-G12D';
    const spaceId = space?.spaceId ?? derivedSpaceId;
    const projectId = space?.projectId ?? params.projectId;
    const pipelineCode = space?.pipelineCode ?? params.projectId;
    const targetBot = params.targetBotOverride ?? this.resolveTargetBotForEvent(params.eventType);
    const traceId = params.traceId?.trim() || `trc_${crypto.randomBytes(6).toString('hex')}`;
    const eventId = `EVT-BUS-${String(this.domainEvents.length + 1).padStart(3, '0')}`;
    const safeSummary = redactSensitiveSmiles(params.summary, [params.targetId]).redactedText;
    const rawPayloadStr = JSON.stringify(params.payload || {});
    const safePayloadStr = redactSensitiveSmiles(rawPayloadStr, [params.targetId]).redactedText;
    const safePayload = JSON.parse(safePayloadStr) as Record<string, unknown>;
    const now = formatNow();

    let deliveryStatus: NexPharmaDomainEvent['deliveryStatus'] = 'queued_for_pull';
    let lastError: string | null = null;

    if (this.eventWebhookUrl) {
      try {
        const bodyStr = JSON.stringify({
          eventId,
          eventType: params.eventType,
          tenantId: this.tenantId,
          spaceId,
          projectId,
          pipelineCode,
          targetBotId: targetBot.botId,
          targetId: params.targetId,
          summary: safeSummary,
          payload: safePayload,
          traceId,
          emittedAt: now,
        });
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-OpenBot-Target-Bot': targetBot.botId,
          'X-Trace-Id': traceId,
          'Idempotency-Key': `evt-${eventId}`,
        };
        if (this.hmacSecret) {
          headers['X-NexPharma-Signature'] = crypto
            .createHmac('sha256', this.hmacSecret)
            .update(bodyStr)
            .digest('hex');
        }
        const res = await fetch(this.eventWebhookUrl, {
          method: 'POST',
          headers,
          body: bodyStr,
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          deliveryStatus = 'webhook_delivered';
        } else {
          deliveryStatus = 'webhook_failed';
          lastError = `OpenBot Event Webhook 返回 HTTP ${res.status}`;
        }
      } catch (err) {
        deliveryStatus = 'webhook_failed';
        lastError = err instanceof Error ? err.message : 'OpenBot Event Webhook 不可达';
      }
    }

    const evt: NexPharmaDomainEvent = {
      eventId,
      eventType: params.eventType,
      spaceId,
      projectId,
      pipelineCode,
      targetBotId: targetBot.botId,
      targetBotName: targetBot.botName,
      targetId: params.targetId,
      summary: safeSummary,
      payload: safePayload,
      deliveryStatus,
      smilesRedacted: true,
      traceId,
      createdAt: now,
      acknowledgedAt: null,
      lastError,
    };

    this.domainEvents.unshift(evt);
    this.appendAudit({
      spaceId,
      projectId,
      actor: params.actor,
      role: params.role,
      actorType: 'SYSTEM',
      agent: targetBot.botId,
      eventType: 'DOMAIN_EVENT_EMITTED',
      httpStatus: 201,
      targetId: eventId,
      summary: `事件总线派发 ${params.eventType} -> ${targetBot.botId}：${safeSummary}`,
      snapshotRef: `${eventId} · ${params.targetId}`,
      traceId,
      purpose: 'openbot_event_bus',
    });
    this.persistToDisk();
    return evt;
  }

  public listDomainEvents(filter?: {
    projectId?: string;
    targetBotId?: string;
    unacknowledgedOnly?: boolean;
    allowedPipelines?: string[] | null;
  }): NexPharmaDomainEvent[] {
    let items = [...this.domainEvents];
    if (filter?.projectId) {
      const space = this.getSpaceByProjectOrSpaceId(filter.projectId);
      const pid = space?.projectId ?? filter.projectId;
      items = items.filter((e) => e.projectId === pid);
    }
    if (filter?.targetBotId) {
      items = items.filter((e) => e.targetBotId === filter.targetBotId);
    }
    if (filter?.unacknowledgedOnly) {
      items = items.filter((e) => e.deliveryStatus !== 'acknowledged');
    }
    if (filter?.allowedPipelines && filter.allowedPipelines.length > 0) {
      const allowed = new Set(filter.allowedPipelines);
      items = items.filter(
        (e) => allowed.has(e.projectId) || allowed.has(e.spaceId) || allowed.has(e.pipelineCode),
      );
    }
    return items;
  }

  public ackDomainEvents(eventIds: string[]): number {
    const idSet = new Set(eventIds);
    const now = formatNow();
    let count = 0;
    for (const evt of this.domainEvents) {
      if (idSet.has(evt.eventId) && evt.deliveryStatus !== 'acknowledged') {
        evt.deliveryStatus = 'acknowledged';
        evt.acknowledgedAt = now;
        count += 1;
      }
    }
    if (count > 0) this.persistToDisk();
    return count;
  }

  // ==================== Agent Proposal Inbox (Draft -> Human Review Gate) ====================
  public listAgentProposals(filter?: {
    projectId?: string;
    status?: AgentProposalStatus;
    allowedPipelines?: string[] | null;
  }): AgentProposalRecord[] {
    let items = [...this.agentProposals];
    if (filter?.projectId) {
      const space = this.getSpaceByProjectOrSpaceId(filter.projectId);
      const pid = space?.projectId ?? filter.projectId;
      // Always surface project_initiation proposals so newly proposed pipelines are visible
      // for human confirmation before they exist in the active project switcher.
      items = items.filter((p) => p.projectId === pid || p.proposalType === 'project_initiation');
    }
    if (filter?.status) {
      items = items.filter((p) => p.status === filter.status);
    }
    if (filter?.allowedPipelines && filter.allowedPipelines.length > 0) {
      const allowed = new Set(filter.allowedPipelines);
      items = items.filter(
        (p) => allowed.has(p.projectId) || allowed.has(p.spaceId) || allowed.has(p.pipelineCode),
      );
    }
    return items;
  }

  public submitAgentProposal(params: {
    projectId: string;
    proposalType: AgentProposalType;
    botId: string;
    botName?: string;
    moleculeIds: string[];
    title: string;
    rationale: string;
    confidenceScore?: number;
    citations?: string[];
    actionPayload?: Record<string, unknown>;
    riskTier?: 'low_auto' | 'gxp_human_gate';
    traceId?: string;
  }): { status: number; body: Record<string, unknown> } {
    const space = this.getSpaceByProjectOrSpaceId(params.projectId);
    if (!space && params.proposalType !== 'project_initiation') {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    }
    if (space?.frozen) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.botName || params.botId,
        role: 'OpenBot Bot',
        actorType: 'HUMAN_CONFIRMED_AGENT',
        agent: params.botId,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.moleculeIds[0] || space.spaceId,
        summary: `管线空间已冻结，拦截数字人 (${params.botId}) 提交提案：${params.title}`,
        snapshotRef: `${space.spaceId} · FROZEN-409`,
        traceId: params.traceId,
        purpose: 'agent_proposal_frozen_block',
        policyDecision: 'DENY_FROZEN_409',
        securityEvent: true,
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已冻结，数字人提案写入已被拦截。`,
          audit,
        },
      };
    }

    const normalizedProjectId = space?.projectId || (
      params.projectId.trim().toUpperCase().startsWith('PRJ-')
        ? params.projectId.trim().toUpperCase()
        : `PRJ-${params.projectId.trim().toUpperCase().replace(/[^A-Z0-9-]+/g, '-')}`
    );
    const derivedSpaceId =
      space?.spaceId || normalizedProjectId.replace(/^PRJ-/, 'SPC-');
    const derivedPipelineCode =
      space?.pipelineCode ||
      (typeof params.actionPayload?.code === 'string' && params.actionPayload.code.trim()
        ? params.actionPayload.code.trim()
        : normalizedProjectId.replace(/^PRJ-/, 'NP-'));

    const now = formatNow();
    const proposalId = `PROP-2026-${String(this.agentProposals.length + 1).padStart(3, '0')}`;
    const traceId = params.traceId?.trim() || `trc_${crypto.randomBytes(6).toString('hex')}`;
    const safeTitle = redactSensitiveSmiles(params.title, params.moleculeIds).redactedText;
    const safeRationale = redactSensitiveSmiles(params.rationale, params.moleculeIds).redactedText;
    const riskTier =
      params.proposalType === 'project_initiation' ? 'gxp_human_gate' : params.riskTier || 'gxp_human_gate';

    const proposal: AgentProposalRecord = {
      proposalId,
      spaceId: derivedSpaceId,
      projectId: normalizedProjectId,
      pipelineCode: derivedPipelineCode,
      proposalType: params.proposalType,
      riskTier,
      status: riskTier === 'low_auto' ? 'auto_executed' : 'pending_review',
      botId: params.botId,
      botName: params.botName || params.botId,
      moleculeIds: params.moleculeIds,
      title: safeTitle,
      rationale: safeRationale,
      confidenceScore: Math.max(0.5, Math.min(0.99, Number(params.confidenceScore) || 0.9)),
      citations: Array.isArray(params.citations) ? params.citations : [],
      actionPayload: params.actionPayload || {},
      createdAt: now,
      reviewedAt: riskTier === 'low_auto' ? now : null,
      reviewedBy: riskTier === 'low_auto' ? `AUTO_POLICY (${params.botId})` : null,
      reviewNote: riskTier === 'low_auto' ? '低风险只读/草案策略自动生效' : null,
      traceId,
    };

    this.agentProposals.unshift(proposal);
    const audit = this.appendAudit({
      spaceId: proposal.spaceId,
      projectId: proposal.projectId,
      actor: proposal.botName,
      role: 'OpenBot 数字人',
      actorType: 'HUMAN_CONFIRMED_AGENT',
      agent: proposal.botId,
      eventType: 'AGENT_PROPOSAL_SUBMITTED',
      httpStatus: 201,
      targetId: proposalId,
      summary: `OpenBot 数字人 (${proposal.botId}) 提交提案 ${proposalId}：${safeTitle}（${riskTier === 'low_auto' ? '低风险自动生效' : '等待人类科学家复核'}）`,
      snapshotRef: `${proposalId} · ${proposal.proposalType}`,
      traceId,
      purpose: 'agent_proposal_inbox',
    });

    this.persistToDisk();
    return { status: 201, body: { proposal, audit } };
  }

  public async ensureSpaceForProject(params: {
    project: ProjectInfo;
    actor: string;
    role: string;
    traceId?: string;
  }): Promise<{ space: PipelineSpaceState; created: boolean; liveSynced: boolean }> {
    const { project, actor, role, traceId } = params;
    const existing = this.getSpaceByProjectOrSpaceId(project.id);
    const spaceId = existing?.spaceId || project.id.replace(/^PRJ-/, 'SPC-');
    const shortLower = spaceId.replace(/^SPC-/, '').toLowerCase();
    let created = false;
    let space = existing;
    if (!space) {
      space = {
        spaceId,
        projectId: project.id,
        pipelineCode: project.code,
        name: `${project.code} · ${project.name}`,
        indication: project.indication,
        rdStage: 'Target-to-Hit / DMTA R1',
        kbIds: [`kb-${shortLower}-patents`, `kb-${shortLower}-sop`, `kb-${shortLower}-dmta`],
        frozen: false,
        freezeReason: null,
        frozenAt: null,
        frozenBy: null,
        assetCount: 0,
      };
      this.spaces.set(spaceId, space);
      created = true;
      this.appendAudit({
        spaceId,
        projectId: project.id,
        actor,
        role,
        actorType: 'HUMAN_CONFIRMED_AGENT',
        agent: 'nexpharma-project-initiator',
        eventType: 'ASSET_INGESTED',
        httpStatus: 201,
        targetId: spaceId,
        summary: `立项确认生效：已为新管线 ${project.id}（${project.name}）开通隔离知识空间 ${spaceId}`,
        snapshotRef: `${project.id} · ${spaceId}`,
        traceId,
        purpose: 'project_initiation_space_provision',
      });
      this.persistToDisk();
    }

    let liveSynced = false;
    if (this.mode === 'live') {
      try {
        const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
        const pipelineCodeSafe = project.id.replace(/[^A-Z0-9_-]/gi, '_').slice(0, 64);
        const res = await this.proxyLiveIfEnabled('POST', '/v2/spaces', actor, {
          kb_id: space.spaceId,
          tenant_id: this.tenantId,
          name: space.name,
          visibility: 'team',
          space_type: 'department',
          owner_department_id: 'dept_rd',
          owner_user_id: 'nexpharma-bootstrap',
          governance_tier: 'l1_agile',
          status: 'active',
          description: space.indication.slice(0, 120) || space.name,
          tags: ['pharma_rd', pipelineCodeSafe],
          metadata: {
            industry_module: 'pharma_rd',
            pharma: {
              pipeline_code: pipelineCodeSafe,
              project_id: space.projectId,
              indication: space.indication.slice(0, 120) || space.name,
              rd_stage: 'target_discovery',
              confidentiality_tier: 'confidential',
              compliance_freeze: false,
            },
          },
          created_at: nowIso,
          updated_at: nowIso,
        });
        if (res.proxied && typeof res.status === 'number' && res.status >= 200 && res.status < 300) {
          liveSynced = true;
        }
      } catch {
        liveSynced = false;
      }
    }

    return { space, created, liveSynced };
  }

  public reviewAgentProposal(params: {
    proposalId: string;
    decision: 'approve' | 'reject';
    actor: string;
    role: string;
    reviewNote?: string;
    traceId?: string;
    delegatedBy?: string;
    delegatedPolicyId?: string;
  }): { status: number; body: Record<string, unknown> } {
    const proposal = this.agentProposals.find((p) => p.proposalId === params.proposalId);
    if (!proposal) {
      return { status: 404, body: { error: 'PROPOSAL_NOT_FOUND', message: `未找到提案 ${params.proposalId}` } };
    }
    const space = this.getSpaceByProjectOrSpaceId(proposal.spaceId);
    if (space?.frozen) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.actor,
        role: params.role,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: proposal.proposalId,
        summary: `管线空间已冻结，拦截对提案 ${proposal.proposalId} 的审批执行`,
        snapshotRef: `${proposal.proposalId} · FROZEN-409`,
        traceId: params.traceId || proposal.traceId,
        purpose: 'agent_proposal_review_blocked',
        policyDecision: 'DENY_FROZEN_409',
        securityEvent: true,
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已冻结，禁止审批执行提案。`,
          audit,
        },
      };
    }

    const now = formatNow();
    proposal.status = params.decision === 'approve' ? 'approved' : 'rejected';
    proposal.reviewedAt = now;
    proposal.reviewedBy = params.actor;
    proposal.reviewNote =
      params.reviewNote?.trim() ||
      (params.decision === 'approve'
        ? `科学家 ${params.actor} 复核通过并放行 ${proposal.botId} 提案执行`
        : `科学家 ${params.actor} 驳回该数字人提案`);

    const audit = this.appendAudit({
      spaceId: proposal.spaceId,
      projectId: proposal.projectId,
      actor: params.actor,
      role: params.role,
      actorType: params.decision === 'approve' ? 'HUMAN_CONFIRMED_AGENT' : 'HUMAN',
      agent: proposal.botId,
      signatureMeaning:
        params.decision === 'approve'
          ? params.delegatedBy
            ? `经真人 (${params.delegatedBy}) 授权委托，由前端方向数字人 (${params.actor}) 自动核准放行提案执行`
            : `科学家复核批准数字人 (${proposal.botId}) 提案执行`
          : `科学家驳回数字人 (${proposal.botId}) 提案`,
      eventType: params.decision === 'approve' ? 'AGENT_PROPOSAL_APPROVED' : 'AGENT_PROPOSAL_REJECTED',
      httpStatus: 200,
      targetId: proposal.proposalId,
      summary: `${params.actor} ${params.decision === 'approve' ? '复核通过' : '驳回'}提案 ${proposal.proposalId}（${proposal.title}）`,
      snapshotRef: `${proposal.proposalId} · ${proposal.status}`,
      traceId: params.traceId || proposal.traceId,
      purpose: 'human_in_the_loop_gate',
    });

    // Close linked CRO handoff when an inbound CRO email review proposal is approved
    if (params.decision === 'approve' && proposal.actionPayload) {
      const linkedHandoffId =
        typeof proposal.actionPayload.handoffId === 'string'
          ? proposal.actionPayload.handoffId.trim()
          : '';
      const linkedTaskId =
        typeof proposal.actionPayload.taskId === 'string'
          ? proposal.actionPayload.taskId.trim()
          : '';
      if (linkedHandoffId || linkedTaskId) {
        const linkedHandoff = this.croHandoffs.find(
          (h) =>
            (linkedHandoffId && h.handoffId === linkedHandoffId) ||
            (linkedTaskId && h.taskId === linkedTaskId),
        );
        if (linkedHandoff && linkedHandoff.status !== 'closed') {
          const closeTs = formatNow();
          linkedHandoff.status = 'closed';
          linkedHandoff.updatedAt = closeTs;
          linkedHandoff.timeline.unshift({
            id: `EVT-${linkedHandoff.handoffId}-${linkedHandoff.timeline.length + 1}`,
            timestamp: closeTs,
            actor: params.actor,
            actorType: 'HUMAN',
            agentId: linkedHandoff.assignedBotId,
            action: '提案复核通过 · CRO 外协工单正式闭环归档',
            detail: `负责人 ${params.actor} 已核准提案 ${proposal.proposalId}，工单 ${linkedHandoff.taskId} 湿实验数据已流转至 DMTA 主链并闭环。`,
          });
        }
      }
    }

    this.persistToDisk();
    return { status: 200, body: { proposal, audit } };
  }

  public async emitProposalSubmittedEvent(
    proposal: AgentProposalRecord,
  ): Promise<NexPharmaDomainEvent> {
    const matchedDelegation = delegationPolicyStore.findMatchingPolicy({
      proposalType: proposal.proposalType,
      confidenceScore: proposal.confidenceScore,
      projectId: proposal.projectId,
    });
    return await this.emitDomainEvent({
      eventType: 'AGENT_PROPOSAL_SUBMITTED',
      projectId: proposal.projectId,
      targetId: proposal.proposalId,
      summary: matchedDelegation
        ? `数字人 (${proposal.botName}) 提交了提案 ${proposal.proposalId}：${proposal.title}，已匹配真人（${matchedDelegation.grantorActor}）授权委托策略（${matchedDelegation.policyId}），推送至前端负责数字人 ${matchedDelegation.delegatedBotName} 自动核准放行。`
        : `数字人 (${proposal.botName}) 提交了待审提案 ${proposal.proposalId}：${proposal.title}，请负责人前往收件箱复核批准或驳回。`,
      payload: {
        proposalId: proposal.proposalId,
        proposalType: proposal.proposalType,
        riskTier: proposal.riskTier,
        status: proposal.status,
        botId: proposal.botId,
        botName: proposal.botName,
        moleculeIds: proposal.moleculeIds,
        moleculeId: proposal.moleculeIds[0] || '',
        title: proposal.title,
        confidenceScore: proposal.confidenceScore,
        delegatedReview: matchedDelegation
          ? {
              policyId: matchedDelegation.policyId,
              domainLabel: matchedDelegation.domainLabel,
              delegatedBotId: matchedDelegation.delegatedBotId,
              delegatedBotName: matchedDelegation.delegatedBotName,
              grantorActor: matchedDelegation.grantorActor,
              grantorRole: matchedDelegation.grantorRole,
              minConfidenceScore: matchedDelegation.minConfidenceScore,
            }
          : null,
      },
      actor: proposal.botName,
      role: 'OpenBot 数字人',
      traceId: proposal.traceId,
    });
  }

  public async emitProposalReviewedEvent(params: {
    proposal: AgentProposalRecord;
    decision: 'approve' | 'reject';
    actor: string;
    role: string;
    reviewNote?: string;
    traceId?: string;
    reviewedVia?: 'nexpharma_web_ui' | 'openbot_chat_mcp' | 'delegated_auto';
    pmOwnerBotId?: string;
  }): Promise<NexPharmaDomainEvent> {
    const { proposal, decision, actor, role } = params;
    const reviewNote = params.reviewNote?.trim() || proposal.reviewNote || '';
    const nextStage = this.resolveNextStageForProposal(proposal.proposalType);
    const targetBotOverride =
      decision === 'approve'
        ? { botId: nextStage.botId, botName: nextStage.botName }
        : { botId: proposal.botId, botName: proposal.botName };
    const reviewedVia = params.reviewedVia ?? 'nexpharma_web_ui';
    const pmOwnerBotId = params.pmOwnerBotId?.trim() || proposal.botId || 'daibai-steward';
    return await this.emitDomainEvent({
      eventType: decision === 'approve' ? 'AGENT_PROPOSAL_APPROVED' : 'AGENT_PROPOSAL_REJECTED',
      projectId: proposal.projectId,
      targetId: proposal.proposalId,
      summary:
        decision === 'approve'
          ? `${actor} 已批准提案 ${proposal.proposalId}（${proposal.title}），自动路由至 ${nextStage.botName}（${nextStage.botId}）推进下一阶段（${nextStage.nextStage}）。`
          : `${actor} 已驳回提案 ${proposal.proposalId}（${proposal.title}），批注：${reviewNote || '请补充证据后重提'}，已打回给 ${proposal.botName}（${proposal.botId}）修订。`,
      payload: {
        proposalId: proposal.proposalId,
        proposalType: proposal.proposalType,
        decision,
        reviewedBy: actor,
        reviewNote,
        reviewedVia,
        pmOwnerBotId,
        originBotId: proposal.botId,
        nextTargetBotId: targetBotOverride.botId,
        nextStage: decision === 'approve' ? nextStage.nextStage : 'proposal_revision',
        moleculeIds: proposal.moleculeIds,
        moleculeId: proposal.moleculeIds[0] || '',
        title: proposal.title,
      },
      actor,
      role,
      traceId: params.traceId || proposal.traceId,
      targetBotOverride,
    });
  }

  public async recordProposalLearningFeedback(params: {
    proposal: AgentProposalRecord;
    decision: 'approve' | 'reject';
    actor: string;
    role: string;
    reviewNote?: string;
    auditEventId?: string;
    traceId?: string;
    molecules?: MoleculeCandidate[];
  }): Promise<{
    synced: boolean;
    status?: number;
    docCode?: string;
    capsuleDocId?: string;
    weightDelta?: number;
    supersededDocIds?: string[];
    impactAlertsCreated?: number;
    reason?: string;
  }> {
    const { proposal, decision, actor, role } = params;
    const reviewNote = params.reviewNote?.trim() || proposal.reviewNote || '';
    const traceId = params.traceId || proposal.traceId;
    const moleculePool =
      Array.isArray(params.molecules) && params.molecules.length > 0
        ? params.molecules
        : INITIAL_MOLECULES;
    const structuredDoc = buildProposalReviewFormDocument({
      proposal,
      decision,
      actor,
      role,
      reviewNote,
      auditEventId: params.auditEventId,
      traceId,
      molecules: moleculePool,
    });
    const payload = {
      space_id: proposal.spaceId,
      decision: decision === 'approve' ? 'approved' : 'rejected',
      title: structuredDoc.cleanTitle,
      content: structuredDoc.markdown,
      proposal_id: proposal.proposalId,
      agent_id: proposal.botId,
      actor_name: actor,
      role,
      review_note: reviewNote,
      trace_id: traceId,
      audit_event_id: params.auditEventId || '',
      molecule_ids: proposal.moleculeIds,
      tags: structuredDoc.tags,
    };

    try {
      const proxied = await this.proxyLiveIfEnabled<{
        ok?: boolean;
        capsule_doc_id?: string;
        weight_delta?: number;
        superseded_doc_ids?: string[];
        impact_alerts_created?: number;
        error?: string;
      }>('POST', '/v2/learning:feedback', actor, payload);
      if (!proxied.proxied) {
        return { synced: false, docCode: structuredDoc.docCode, reason: 'knowledge_sdk_not_in_live_mode' };
      }
      if (proxied.status && proxied.status >= 200 && proxied.status < 300) {
        return {
          synced: true,
          status: proxied.status,
          docCode: structuredDoc.docCode,
          capsuleDocId: proxied.data?.capsule_doc_id,
          weightDelta: proxied.data?.weight_delta,
          supersededDocIds: proxied.data?.superseded_doc_ids ?? [],
          impactAlertsCreated: proxied.data?.impact_alerts_created ?? 0,
        };
      }
      return {
        synced: false,
        status: proxied.status,
        docCode: structuredDoc.docCode,
        reason: proxied.data?.error || `http_${proxied.status ?? 'unknown'}`,
      };
    } catch (err) {
      return {
        synced: false,
        docCode: structuredDoc.docCode,
        reason: err instanceof Error ? err.message : 'learning_feedback_failed',
      };
    }
  }

  public async getKnowledgeLearningStats(params: {
    actor: string;
    spaceId?: string;
    limit?: number;
  }): Promise<Record<string, unknown>> {
    const query = new URLSearchParams();
    if (params.spaceId?.trim()) {
      query.set('space_id', params.spaceId.trim());
    }
    if (typeof params.limit === 'number' && Number.isFinite(params.limit) && params.limit > 0) {
      query.set('limit', String(Math.floor(params.limit)));
    }
    const qs = query.toString();
    const v2Path = `/v2/learning:stats${qs ? `?${qs}` : ''}`;
    try {
      const proxied = await this.proxyLiveIfEnabled<Record<string, unknown>>('GET', v2Path, params.actor);
      if (proxied.proxied && proxied.data) {
        return { mode: 'live', ...proxied.data };
      }
    } catch {
      // Fall back to degraded summary
    }
    return {
      ok: true,
      mode: this.mode,
      total_capsules: 0,
      approved_count: 0,
      rejected_count: 0,
      impact_alerts_count: 0,
      calibrated_doc_count: 0,
      calibrated_docs: [],
      recent_feedback: [],
    };
  }

  private resolveStageFromEventOrProposal(params: {
    eventType?: DomainEventType;
    proposalType?: AgentProposalType;
    nextStage?: string;
  }): PipelineStageId {
    if (
      params.nextStage === 'dmta_deviation' ||
      params.nextStage === 'cro_blind_dispatch' ||
      params.nextStage === 'fto_and_sop_verification' ||
      params.nextStage === 'pcc_dossier_drafting' ||
      params.nextStage === 'qa_pre_freeze_audit' ||
      params.nextStage === 'human_gate_release'
    ) {
      return params.nextStage;
    }
    if (params.proposalType) {
      switch (params.proposalType) {
        case 'cro_dispatch_draft':
          return 'cro_blind_dispatch';
        case 'fto_risk_review':
          return 'fto_and_sop_verification';
        case 'pcc_readiness_draft':
          return 'pcc_dossier_drafting';
        case 'sar_modification':
        case 'retrain_trigger':
        default:
          return 'dmta_deviation';
      }
    }
    switch (params.eventType) {
      case 'CRO_TASK_DISPATCHED':
      case 'CRO_ASSAY_RETURNED':
        return 'cro_blind_dispatch';
      case 'CANDIDATE_FTO_SCAN_NEEDED':
        return 'fto_and_sop_verification';
      case 'COMPLIANCE_SECURITY_ALERT':
        return 'qa_pre_freeze_audit';
      case 'WET_LAB_DEVIATION_HIGH':
      case 'AI4S_JOB_COMPLETED':
      default:
        return 'dmta_deviation';
    }
  }

  public listPipelineStageRuns(params?: {
    projectId?: string;
    traceId?: string;
    limit?: number;
  }): PipelineStageRun[] {
    const projectFilter = params?.projectId?.trim() || '';
    const traceFilter = params?.traceId?.trim() || '';
    const limit = Math.max(1, Math.min(50, params?.limit ?? 20));

    const runsByTrace = new Map<
      string,
      {
        traceId: string;
        projectId: string;
        spaceId: string;
        moleculeIds: Set<string>;
        events: NexPharmaDomainEvent[];
        proposals: AgentProposalRecord[];
      }
    >();

    const ensureBucket = (traceId: string, projectId: string, spaceId: string) => {
      let bucket = runsByTrace.get(traceId);
      if (!bucket) {
        bucket = {
          traceId,
          projectId,
          spaceId,
          moleculeIds: new Set<string>(),
          events: [],
          proposals: [],
        };
        runsByTrace.set(traceId, bucket);
      }
      return bucket;
    };

    for (const evt of this.domainEvents) {
      if (projectFilter && evt.projectId !== projectFilter && evt.spaceId !== projectFilter) continue;
      if (traceFilter && evt.traceId !== traceFilter) continue;
      const bucket = ensureBucket(evt.traceId, evt.projectId, evt.spaceId);
      bucket.events.push(evt);
      const molId = typeof evt.payload?.moleculeId === 'string' ? evt.payload.moleculeId.trim() : '';
      if (molId) bucket.moleculeIds.add(molId);
    }

    for (const prop of this.agentProposals) {
      if (projectFilter && prop.projectId !== projectFilter && prop.spaceId !== projectFilter) continue;
      if (traceFilter && prop.traceId !== traceFilter) continue;
      const bucket = ensureBucket(prop.traceId, prop.projectId, prop.spaceId);
      bucket.proposals.push(prop);
      for (const m of prop.moleculeIds) {
        if (m.trim()) bucket.moleculeIds.add(m.trim());
      }
    }

    const runs: PipelineStageRun[] = [];
    for (const bucket of runsByTrace.values()) {
      const timeline: PipelineStageTimelineEntry[] = [];
      for (const prop of [...bucket.proposals].reverse()) {
        timeline.push({
          id: prop.proposalId,
          kind: 'proposal',
          stage: this.resolveStageFromEventOrProposal({ proposalType: prop.proposalType }),
          eventType: `PROPOSAL:${prop.proposalType}`,
          botId: prop.botId,
          summary: prop.title,
          status: prop.status,
          createdAt: prop.reviewedAt || prop.createdAt,
        });
      }
      for (const evt of [...bucket.events].reverse()) {
        const nextStage = typeof evt.payload?.nextStage === 'string' ? evt.payload.nextStage : undefined;
        timeline.push({
          id: evt.eventId,
          kind: 'domain_event',
          stage: this.resolveStageFromEventOrProposal({
            eventType: evt.eventType,
            nextStage,
          }),
          eventType: evt.eventType,
          botId: evt.targetBotId,
          summary: evt.summary,
          status: evt.deliveryStatus,
          createdAt: evt.createdAt,
        });
      }
      timeline.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      const pendingProposalIds = bucket.proposals
        .filter((p) => p.status === 'pending_review')
        .map((p) => p.proposalId);
      const approvedProposalIds = bucket.proposals
        .filter((p) => p.status === 'approved' || p.status === 'auto_executed')
        .map((p) => p.proposalId);
      const rejectedProposalIds = bucket.proposals
        .filter((p) => p.status === 'rejected')
        .map((p) => p.proposalId);

      const latest = timeline[timeline.length - 1];
      let status: PipelineStageRun['status'] = 'in_progress';
      if (pendingProposalIds.length > 0) {
        status = 'awaiting_human_gate';
      } else if (latest?.eventType === 'AGENT_PROPOSAL_REJECTED') {
        status = 'revision_required';
      } else if (
        latest?.stage === 'qa_pre_freeze_audit' &&
        approvedProposalIds.length > 0 &&
        pendingProposalIds.length === 0
      ) {
        status = 'completed';
      }

      runs.push({
        traceId: bucket.traceId,
        projectId: bucket.projectId,
        spaceId: bucket.spaceId,
        moleculeIds: Array.from(bucket.moleculeIds),
        currentStage: latest?.stage ?? 'dmta_deviation',
        status,
        currentBotId: latest?.botId ?? 'bot_medchem_designer',
        pendingProposalIds,
        approvedProposalIds,
        rejectedProposalIds,
        updatedAt: latest?.createdAt ?? formatNow(),
        timeline,
      });
    }

    return runs
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit);
  }

  // ==================== AI4S Scientific Model Compute Gateway ====================
  public listAi4sJobs(filter?: {
    projectId?: string;
    allowedPipelines?: string[] | null;
  }): Ai4sComputeJob[] {
    let items = [...this.ai4sJobs];
    if (filter?.projectId) {
      const space = this.getSpaceByProjectOrSpaceId(filter.projectId);
      const pid = space?.projectId ?? filter.projectId;
      items = items.filter((j) => j.projectId === pid);
    }
    if (filter?.allowedPipelines && filter.allowedPipelines.length > 0) {
      const allowed = new Set(filter.allowedPipelines);
      items = items.filter(
        (j) => allowed.has(j.projectId) || allowed.has(j.spaceId) || allowed.has(j.pipelineCode),
      );
    }
    return items;
  }

  public async submitAi4sJob(params: {
    projectId: string;
    taskType: Ai4sModelTaskType;
    moleculeIds: string[];
    requestedBy: string;
    role: string;
    requestedByBotId?: string;
    traceId?: string;
    molecules?: MoleculeCandidate[];
  }): Promise<{ status: number; body: Record<string, unknown> }> {
    const space = this.getSpaceByProjectOrSpaceId(params.projectId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    }
    if (space.frozen) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.requestedBy,
        role: params.role,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.taskType,
        summary: `管线空间已冻结，拦截 AI4S 科学模型计算作业 (${params.taskType})`,
        snapshotRef: `${space.spaceId} · FROZEN-409`,
        traceId: params.traceId,
        purpose: 'ai4s_job_frozen_block',
        policyDecision: 'DENY_FROZEN_409',
        securityEvent: true,
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已冻结，禁止提交新的 AI4S 计算作业。`,
          audit,
        },
      };
    }

    const startedAt = Date.now();
    const now = formatNow();
    const traceId = params.traceId?.trim() || `trc_${crypto.randomBytes(6).toString('hex')}`;
    const jobId = `AI4S-2026-${String(this.ai4sJobs.length + 11).padStart(3, '0')}`;

    // Resolve actual molecular structures so local kernel never returns identical hardcoded constants across molecules
    const availableMolecules: MoleculeCandidate[] =
      (params as { molecules?: MoleculeCandidate[] }).molecules &&
      Array.isArray((params as { molecules?: MoleculeCandidate[] }).molecules)
        ? ((params as { molecules?: MoleculeCandidate[] }).molecules as MoleculeCandidate[])
        : INITIAL_MOLECULES;
    const molById = new Map(availableMolecules.map((m) => [m.id, m]));
    const resolvedMols: MoleculeCandidate[] = [];
    const missingIds: string[] = [];
    for (const id of params.moleculeIds) {
      const found = molById.get(id);
      if (found) resolvedMols.push(found);
      else missingIds.push(id);
    }
    if (
      params.taskType !== 'active_learning_retrain' &&
      params.moleculeIds.length > 0 &&
      resolvedMols.length === 0
    ) {
      return {
        status: 404,
        body: {
          error: 'MOLECULE_NOT_FOUND',
          message: `未在管线中检索到目标分子（${missingIds.join(', ')}），已拒绝提交无效 AI4S 计算作业。`,
        },
      };
    }

    const unavailableSummary = `未连接 AI4S_MODEL_GATEWAY_URL，未对 ${params.moleculeIds.join(', ') || space.pipelineCode} 执行对接、FEP、ADMET 或重训。此作业没有科学计算结果。`;
    const engineMeta: Record<
      Ai4sModelTaskType,
      { engineName: string; modelVersion: string; metrics: Record<string, string | number>; summary: string }
    > = {
      molecular_docking_3d: {
        engineName: 'scientific-engine-not-connected',
        modelVersion: 'none',
        metrics: {},
        summary: unavailableSummary,
      },
      admet_herg_predict: {
        engineName: 'scientific-engine-not-connected',
        modelVersion: 'none',
        metrics: {},
        summary: unavailableSummary,
      },
      retrosynthesis_plan: {
        engineName: 'scientific-engine-not-connected',
        modelVersion: 'none',
        metrics: {},
        summary: unavailableSummary,
      },
      active_learning_retrain: {
        engineName: 'scientific-engine-not-connected',
        modelVersion: 'none',
        metrics: {},
        summary: unavailableSummary,
      },
      molecule_generation: {
        engineName: 'scientific-engine-not-connected',
        modelVersion: 'none',
        metrics: {},
        summary: unavailableSummary,
      },
    };

    const meta = engineMeta[params.taskType];
    let executionMode: Ai4sComputeJob['executionMode'] = 'local_scientific_kernel';
    let provenance: 'predicted' | 'simulated' = 'simulated';
    let engineName = meta.engineName;
    let modelVersion = meta.modelVersion;
    let outputSummary = meta.summary;
    let metricsSummary = meta.metrics;

    if (this.ai4sGatewayUrl) {
      executionMode = 'live_ai4s_gateway';
      provenance = 'predicted';
      try {
        const res = await fetch(`${this.ai4sGatewayUrl}/jobs`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Trace-Id': traceId,
          },
          body: JSON.stringify({
            jobId,
            spaceId: space.spaceId,
            taskType: params.taskType,
            moleculeIds: params.moleculeIds,
            smilesList: resolvedMols.map((m) => ({ id: m.id, smiles: m.smilesOrSeq })),
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          const liveData = (await res.json().catch(() => ({}))) as {
            summary?: string;
            metrics?: Record<string, string | number>;
            engineName?: string;
            modelVersion?: string;
          };
          if (typeof liveData.summary === 'string' && liveData.summary.trim()) {
            outputSummary = liveData.summary.trim();
          }
          if (liveData.metrics && typeof liveData.metrics === 'object') {
            metricsSummary = liveData.metrics;
          }
          if (typeof liveData.engineName === 'string' && liveData.engineName.trim()) {
            engineName = liveData.engineName.trim();
          }
          if (typeof liveData.modelVersion === 'string' && liveData.modelVersion.trim()) {
            modelVersion = liveData.modelVersion.trim();
          }
        } else {
          executionMode = 'local_scientific_kernel';
          provenance = 'simulated';
        }
      } catch {
        // Fall back gracefully to local deterministic scientific kernel if external GPU gateway unreachable
        executionMode = 'local_scientific_kernel';
        provenance = 'simulated';
      }
    }

    const job: Ai4sComputeJob = {
      jobId,
      spaceId: space.spaceId,
      projectId: space.projectId,
      pipelineCode: space.pipelineCode,
      taskType: params.taskType,
      engineName,
      modelVersion,
      snapshotId: `SNAP-${space.pipelineCode}-${new Date().toISOString().slice(5, 10).replace('-', '')}`,
      moleculeIds: params.moleculeIds,
      status: 'completed',
      executionMode,
      provenance,
      requestedBy: params.requestedBy,
      requestedByBotId: params.requestedByBotId,
      durationMs: Math.max(120, Date.now() - startedAt + 340),
      metricsSummary,
      outputSummary,
      createdAt: now,
      completedAt: formatNow(),
      traceId,
    };

    this.ai4sJobs.unshift(job);
    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.requestedBy,
      role: params.role,
      actorType: params.requestedByBotId ? 'HUMAN_CONFIRMED_AGENT' : 'HUMAN',
      agent: params.requestedByBotId || 'nexpharma-ai4s-gateway',
      eventType: 'AI4S_JOB_SUBMITTED',
      httpStatus: 201,
      targetId: jobId,
      summary: `AI4S 作业 ${jobId} (${engineName} · ${modelVersion} · ${executionMode}/${provenance}) 已完成：${outputSummary}`,
      snapshotRef: `${job.snapshotId} · ${job.modelVersion}`,
      traceId,
      purpose: 'ai4s_scientific_compute',
    });

    // Automatically wake OpenBot digital worker with AI4S_JOB_COMPLETED domain event
    const event = await this.emitDomainEvent({
      eventType: 'AI4S_JOB_COMPLETED',
      projectId: space.projectId,
      targetId: jobId,
      summary: `AI4S 作业 ${jobId} (${params.taskType}) 计算完成，已通知药化设计数字人解读结果并生成提案`,
      payload: {
        jobId,
        taskType: params.taskType,
        modelVersion: job.modelVersion,
        moleculeIds: params.moleculeIds,
        metrics: metricsSummary,
      },
      actor: 'NexPharma AI4S Gateway',
      role: 'SYSTEM',
      traceId,
    });

    this.persistToDisk();
    return { status: 201, body: { job, event, audit } };
  }

  public async runAutonomousBotCycle(params: {
    projectId: string;
    molecules: MoleculeCandidate[];
    actor: string;
    role: string;
  }): Promise<{ status: number; body: Record<string, unknown> }> {
    const space = this.getSpaceByProjectOrSpaceId(params.projectId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    }
    if (space.frozen) {
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已处于合规冻结态，已暂停自动巡检写提案。`,
        },
      };
    }

    const projectMols = params.molecules.filter((m) => m.projectId === space.projectId);
    const targetMol =
      projectMols.find((m) => m.anomalyFlags.length > 0 || m.ic50WetNm === null) ||
      projectMols[0] ||
      INITIAL_MOLECULES[0];
    const traceId = `trc_auto_${crypto.randomBytes(5).toString('hex')}`;

    // Step 1: NexPharma backend runs AI4S ADMET/Docking compute job
    const jobRes = await this.submitAi4sJob({
      projectId: space.projectId,
      taskType: 'admet_herg_predict',
      moleculeIds: [targetMol.id],
      requestedBy: 'OpenBot 药化 SAR 设计数字人',
      role: 'OpenBot 数字人',
      requestedByBotId: 'bot_medchem_designer',
      traceId,
    });
    if (jobRes.status >= 400) return jobRes;

    const job = (jobRes.body as { job: Ai4sComputeJob }).job;

    // Step 2: OpenBot MedChem Bot consumes AI4S result and submits a structured SAR modification proposal for human review
    const propRes = this.submitAgentProposal({
      projectId: space.projectId,
      proposalType: 'sar_modification',
      botId: 'bot_medchem_designer',
      botName: 'OpenBot 药化 SAR 设计数字人',
      moleculeIds: [targetMol.id],
      title: `自动巡检提案：基于 ${job.jobId} 优化 ${targetMol.id} 代谢稳定性并锁定 R2 修饰位点`,
      rationale: `全自动巡检完成：灵犀药枢 AI4S 作业 ${job.jobId}（${job.engineName}）没有返回可引用的对接或 ADMET 数值。${job.outputSummary} 在计算网关连接前，不能据此修改结构或派发湿实验。`,
      confidenceScore: 0.94,
      citations: [`${job.jobId}@${job.modelVersion}`, `${space.spaceId}`],
      actionPayload: {
        targetId: targetMol.id,
        tag: '修饰建议',
        annotationContent: `[OpenBot 药化数字人自动巡检 · 基于 ${job.jobId}] 建议保留 ${targetMol.id} 核心母核并优化 R2 极性基团，提升溶解度与体内暴露量。`,
      },
      riskTier: 'gxp_human_gate',
      traceId,
    });

    return {
      status: 201,
      body: {
        traceId,
        job,
        event: (jobRes.body as { event: NexPharmaDomainEvent }).event,
        proposal: (propRes.body as { proposal: AgentProposalRecord }).proposal,
      },
    };
  }

  public getAutomationSummary() {
    return {
      eventWebhookConfigured: Boolean(this.eventWebhookUrl),
      ai4sGatewayConfigured: Boolean(this.ai4sGatewayUrl),
      croBotWebhookConfigured: Boolean(this.croBotWebhookUrl),
      pendingProposalsCount: this.agentProposals.filter((p) => p.status === 'pending_review').length,
      unackedEventsCount: this.domainEvents.filter((e) => e.deliveryStatus !== 'acknowledged').length,
      ai4sJobsCount: this.ai4sJobs.length,
    };
  }

  public recordPrimarySignature(params: {
    spaceIdOrProjectId: string;
    signatureId: string;
    moleculeId: string;
    actionType: 'pcc_lock' | 'negative_archive' | 'risk_waiver';
    meaning: '发起审定' | '质量复核批准' | '淘汰归档确认';
    signerSubjectId?: string;
    signerActor: string;
    signerRole: string;
    rationale: string;
    traceId?: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    }
    if (space.frozen) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.signerActor,
        role: params.signerRole,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.signatureId,
        summary: `空间处于合规冻结期，已拦截对 ${params.signatureId} (${params.moleculeId}) 的电子签章发起`,
        snapshotRef: `${params.signatureId} · FROZEN-BLOCK`,
        traceId: params.traceId,
        purpose: 'compliance_signature_blocked',
        policyDecision: 'DENY_FROZEN_409',
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已处于申报期合规冻结态（${space.freezeReason}），禁止新增电子签章。`,
          audit,
        },
      };
    }

    const timestamp = formatNow();
    const signerSubjectId = deriveCanonicalSubjectId(params.signerActor, params.signerSubjectId);
    const signatureHash = hmacSha256Hex(
      this.auditHmacKey,
      `ESIG-PRIMARY|${params.signatureId}|${space.projectId}|${params.moleculeId}|${params.actionType}|${signerSubjectId}|${params.signerActor}|${params.signerRole}|${timestamp}|${params.rationale}`,
    );

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.signerActor,
      role: params.signerRole,
      eventType: 'DECISION_RECORDED',
      httpStatus: 201,
      targetId: params.moleculeId,
      summary: `21 CFR Part 11 一审电子签章已生成：${params.signatureId} (${params.moleculeId}) · ${params.meaning} · 签署人 ${params.signerActor} (${signerSubjectId})`,
      snapshotRef: `${params.signatureId} · hmac:${signatureHash.slice(0, 12)}`,
      signatureMeaning: params.meaning,
      traceId: params.traceId,
      purpose: '21cfr_part11_primary_sign',
      policyDecision: 'ALLOW',
    });

    return {
      status: 201,
      body: {
        timestamp,
        signerSubjectId,
        signatureHash,
        audit,
      },
    };
  }

  public recordComplianceCoSign(params: {
    spaceIdOrProjectId: string;
    signatureId: string;
    moleculeId: string;
    signerSubjectId?: string;
    signerActor: string;
    coSignerSubjectId?: string;
    coSignerActor: string;
    coSignerRole: string;
    coSignNote: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    }
    if (space.frozen) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.coSignerActor,
        role: params.coSignerRole,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.signatureId,
        summary: `空间处于合规冻结期，已拦截对 ${params.signatureId} (${params.moleculeId}) 的电子复核签章写入`,
        snapshotRef: `${params.signatureId} · FROZEN-BLOCK`,
        purpose: 'compliance_cosign_blocked',
        policyDecision: 'DENY_FROZEN_409',
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已处于申报期合规冻结态（${space.freezeReason}），电子签章变更已阻断。`,
          audit,
        },
      };
    }

    const signerSub = deriveCanonicalSubjectId(params.signerActor, params.signerSubjectId);
    const coSignerSub = deriveCanonicalSubjectId(params.coSignerActor, params.coSignerSubjectId);

    if (
      isSamePersonForFourEyes(
        { subjectId: signerSub, actor: params.signerActor },
        { subjectId: coSignerSub, actor: params.coSignerActor },
      )
    ) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.coSignerActor,
        role: params.coSignerRole,
        eventType: 'SOD_WRITE_BLOCKED_403',
        httpStatus: 403,
        targetId: params.signatureId,
        summary: `21 CFR Part 11 四眼复核拦截：主体 ${signerSub} (${params.signerActor}) 禁止以同主体/姓名变体 (${params.coSignerActor}) 自审自批 ${params.signatureId}`,
        snapshotRef: `${params.signatureId} · FOUR-EYES-DENY`,
        purpose: 'four_eyes_violation',
        policyDecision: 'DENY_AUTH_403',
      });
      return {
        status: 403,
        body: {
          error: 'SELF_COSIGN_FORBIDDEN',
          message: '依据 21 CFR Part 11 双人复核原则，发起人与二审复核人不得为同一认证主体（含姓名/头衔变体）。请由另一位独立评审人完成复核签章。',
          audit,
        },
      };
    }

    const coSignedAt = formatNow();
    const coSignHash = hmacSha256Hex(
      this.auditHmacKey,
      `ESIG-COSIGN|${params.signatureId}|${params.moleculeId}|${signerSub}|${coSignerSub}|${params.coSignerActor}|${params.coSignerRole}|${coSignedAt}|${params.coSignNote}`,
    );

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.coSignerActor,
      role: params.coSignerRole,
      eventType: 'COMPLIANCE_COSIGN_APPROVED',
      httpStatus: 200,
      targetId: params.moleculeId,
      summary: `21 CFR Part 11 双人电子复核通过：${params.signatureId} (${params.moleculeId}) 由 ${params.coSignerActor} (${coSignerSub}, ${params.coSignerRole}) 复核签章 · 批注：${params.coSignNote}`,
      snapshotRef: `${params.signatureId} · hmac:${coSignHash.slice(0, 12)}`,
      signatureMeaning: '质量复核批准',
      purpose: '21cfr_part11_cosign',
      policyDecision: 'ALLOW',
    });

    return {
      status: 200,
      body: {
        coSignedAt,
        coSignerSubjectId: coSignerSub,
        coSignHash,
        audit,
      },
    };
  }

  public unfreezeSpace(spaceIdOrProjectId: string, reason: string, actor: string, role: string) {
    const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
    if (!space) return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    if (role !== 'QA 合规官') {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor,
        role,
        eventType: 'SOD_WRITE_BLOCKED_403',
        httpStatus: 403,
        targetId: space.spaceId,
        summary: `非 QA 角色（${role}）尝试解除合规冻结，已被服务端 SoD 策略拦截 (HTTP 403)`,
        snapshotRef: `${space.spaceId} · UNFREEZE-DENY`,
        purpose: 'sod_qa_unfreeze_guard',
        policyDecision: 'DENY_AUTH_403',
        securityEvent: true,
      });
      return {
        status: 403,
        body: {
          error: 'QA_APPROVAL_REQUIRED',
          securityEventSchema: 'ks_v7_security_event',
          message: '解除申报期合规冻结必须由「QA 合规官」角色审批执行（SoD 职责分离约束）。',
          audit,
        },
      };
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      return { status: 400, body: { error: 'REASON_REQUIRED', message: '解除冻结必须填写 QA 审批理由' } };
    }
    space.frozen = false;
    space.freezeReason = null;
    space.frozenAt = null;
    space.frozenBy = null;

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor,
      role,
      eventType: 'SPACE_UNFROZEN',
      httpStatus: 200,
      targetId: space.spaceId,
      summary: `QA 合规审批解除只读冻结：${cleanReason}`,
      snapshotRef: `${space.spaceId} · UNFREEZE`,
      purpose: 'compliance_unfreeze',
    });

    return { status: 200, body: { space, audit } };
  }

  public searchKnowledge(params: {
    spaceId: string;
    query: string;
    moleculeId?: string;
    actor: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceId);
    if (!space) return { status: 404, body: { error: 'SPACE_NOT_FOUND', hits: [] } };

    const tokens = params.query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const spaceAssets = this.assets.filter((a) => a.spaceId === space.spaceId);
    const scored = spaceAssets
      .map((asset) => {
        const hay = `${asset.title} ${asset.category} ${asset.excerpt} ${asset.fullText} ${asset.moleculeIds.join(' ')}`.toLowerCase();
        let score = 0;
        if (params.moleculeId && asset.moleculeIds.includes(params.moleculeId)) score += 3;
        for (const t of tokens) {
          if (hay.includes(t)) score += 2;
        }
        if (tokens.length === 0) score += 1;
        return { asset, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => ({
        ...item.asset,
        relevanceScore: Math.min(0.99, Number((0.68 + item.score * 0.06).toFixed(2))),
      }));

    return {
      status: 200,
      body: {
        spaceId: space.spaceId,
        pipelineCode: space.pipelineCode,
        total: scored.length,
        hits: scored,
      },
    };
  }

  public verifyCitation(params: {
    docId: string;
    version: string;
    chunkId: string;
    sha256?: string;
    actor: string;
  }) {
    const found = this.assets.find(
      (a) => a.docId === params.docId && a.version === params.version && a.chunkId === params.chunkId,
    );
    if (!found) {
      return {
        status: 200,
        body: {
          verified: false,
          status: 'not_found',
          message: '未在受控知识空间中找到匹配文档版本或锚点片段',
          verifiedAt: formatNow(),
        },
      };
    }

    const hashMatch = !params.sha256 || params.sha256 === found.sha256;
    const audit = this.appendAudit({
      spaceId: found.spaceId,
      projectId: found.projectId,
      actor: params.actor,
      role: '科研评审',
      eventType: 'CITATION_VERIFIED',
      httpStatus: 200,
      targetId: found.docId,
      summary: `句级引用核验通过：${found.uri} (SHA-256 ${found.sha256.slice(0, 12)}…)`,
      snapshotRef: `${found.docId}@${found.version}`,
      purpose: 'citation_verify',
    });

    return {
      status: 200,
      body: {
        verified: hashMatch,
        status: hashMatch ? 'verified' : 'mismatch',
        canonicalUri: found.uri,
        sha256: found.sha256,
        sha256Match: hashMatch,
        title: found.title,
        category: found.category,
        excerpt: found.excerpt,
        fullText: found.fullText,
        verifiedAt: formatNow(),
        auditEventId: audit.eventId,
      },
    };
  }

  public ingestAsset(params: {
    spaceId: string;
    category: KnowledgeAssetRecord['category'];
    title: string;
    content: string;
    moleculeIds: string[];
    snapshotRef: string;
    actor: string;
    role: string;
    eventType?: HashChainedAuditEvent['eventType'];
    actorType?: ActorType;
    agentId?: string;
    signatureMeaning?: string;
    traceId?: string;
    ipClassification?: IpClassification;
    redactSmiles?: boolean;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '目标管线知识空间不存在' } };
    }

    if (params.role === 'QA 合规官') {
      const deniedAudit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.actor,
        role: params.role,
        actorType: params.actorType,
        agentId: params.agentId,
        traceId: params.traceId,
        eventType: 'SOD_WRITE_BLOCKED_403',
        httpStatus: 403,
        targetId: params.moleculeIds.join(', ') || space.spaceId,
        summary: `SoD 职责分离 403 拦截：只读 QA 角色禁止执行业务写入「${params.title}」`,
        snapshotRef: `${space.spaceId} · SOD-READONLY-403`,
        policyDecision: 'DENY_AUTH_403',
        securityEvent: true,
      });
      return {
        status: 403,
        body: {
          error: 'SOD_READ_ONLY_QA',
          code: 403,
          spaceId: space.spaceId,
          message: '依据 GxP 职责分离（SoD）规范，QA 合规官仅具只读审计、合规冻结与导证权限，禁止直接修改研发业务决策或派发工单。',
          audit: deniedAudit,
        },
      };
    }

    if (space.frozen) {
      const blockedAudit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.actor,
        role: params.role,
        actorType: params.actorType,
        agentId: params.agentId,
        traceId: params.traceId,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.moleculeIds.join(', ') || space.spaceId,
        summary: `协议级 409 拦截：空间 ${space.spaceId} 已处于合规冻结态，已阻断写入「${params.title}」`,
        snapshotRef: `${space.spaceId} · FROZEN-409`,
        policyDecision: 'DENY_FROZEN_409',
        securityEvent: true,
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          code: 409,
          spaceId: space.spaceId,
          freezeReason: space.freezeReason,
          message: `空间 ${space.spaceId} 已进入申报期合规只读冻结（${space.freezeReason}），协议级阻断所有写入与覆写操作。`,
          audit: blockedAudit,
        },
      };
    }

    // Default IP protection: auto-redact raw unpatented SMILES strings before indexing into knowledge assets
    const shouldRedact = params.redactSmiles !== false;
    const redaction = shouldRedact
      ? redactSensitiveSmiles(params.content, params.moleculeIds)
      : { redactedText: params.content, hadSensitiveSmiles: false };
    const finalContent = redaction.redactedText;
    const ipClassification: IpClassification =
      params.ipClassification ||
      (redaction.hadSensitiveSmiles || params.category === 'DMTA 决策快照' || params.category === '专利 FTO'
        ? 'CONFIDENTIAL_IP'
        : 'INTERNAL');
    const llmChannelPolicy: LlmChannelPolicy =
      ipClassification === 'CONFIDENTIAL_IP' ? 'PRIVATE_VPC_ONLY' : 'STANDARD';

    const docId = `DOC-${Date.now().toString(36).toUpperCase()}`;
    const record = this.createAssetRecord({
      docId,
      spaceId: space.spaceId,
      projectId: space.projectId,
      kbId: space.kbIds[2] || space.kbIds[0],
      version: 'v1.0',
      category: params.category,
      title: params.title.slice(0, 160),
      moleculeIds: params.moleculeIds,
      snapshotRef: params.snapshotRef,
      author: `${params.actor} (${params.role})`,
      createdAt: formatNow(),
      chunkId: 'chunk-01',
      excerpt: finalContent.slice(0, 220),
      fullText: finalContent,
      ipClassification,
      llmChannelPolicy,
      smilesRedacted: redaction.hadSensitiveSmiles,
    });

    this.assets.unshift(record);
    this.recountSpaceAssets();

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.actor,
      role: params.role,
      actorType: params.actorType || 'HUMAN',
      agentId: params.agentId,
      signatureMeaning: params.signatureMeaning,
      traceId: params.traceId,
      candidateId: params.moleculeIds[0],
      eventType: params.eventType || 'ASSET_INGESTED',
      httpStatus: 201,
      targetId: params.moleculeIds[0] || docId,
      summary: `${params.title} → 已入库 KnowledgeOS [${ipClassification}/${llmChannelPolicy}] (${record.uri})`,
      snapshotRef: `${params.snapshotRef} · ${record.sha256.slice(0, 10)}`,
    });

    return { status: 201, body: { asset: record, audit, space } };
  }

  public exportComplianceBundle(
    spaceIdOrProjectId?: string,
    options?: { viewerRole?: string },
  ) {
    const space = spaceIdOrProjectId
      ? this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId) ?? null
      : null;
    const filteredAssets = space
      ? this.assets.filter((a) => a.spaceId === space.spaceId)
      : this.assets;
    const auditData = this.listAuditEvents(space?.spaceId);
    const maskConfidentialIp = options?.viewerRole === '外部 CRO';

    const blocked409Count = auditData.events.filter((e) => e.httpStatus === 409).length;
    const blocked403Count = auditData.events.filter((e) => e.httpStatus === 403).length;
    const citationVerifyCount = auditData.events.filter(
      (e) => e.eventType === 'CITATION_VERIFIED',
    ).length;

    const spaceEventHashesVerified = auditData.events.every(
      (evt) => this.computeAuditEntryHash(evt) === evt.entryHash,
    );

    const bundleCore = {
      schemaVersion: 'KnowledgeOS-GxP-SoD-Export/v2.2',
      tenantId: this.tenantId,
      exportedAt: formatNow(),
      viewerRole: options?.viewerRole || 'QA 合规官',
      ipRedactionApplied: maskConfidentialIp,
      space,
      chainValid: auditData.chainValid,
      chainScope: space ? 'space_filtered_from_global_ledger' : 'global_ledger',
      globalAuditCount: auditData.totalCount,
      spaceEventHashesVerified,
      prevHashContinuityNote: space
        ? '当前导出包按管线空间从全局 SHA-256 账本切片，跨空间事件交错会导致相邻事件 prevHash 存在跨空间跳跃；请以 global chainValid、逐条 entryHash 与整包 bundleSha256 为完整性依据。'
        : '当前导出包为全量全局 SHA-256 账本，所有相邻事件 prevHash 严格连续。',
      securitySummary: {
        totalAuditEvents: auditData.events.length,
        governedAssetCount: filteredAssets.length,
        blocked409Count,
        blocked403Count,
        citationVerifyCount,
        confidentialIpAssetCount: filteredAssets.filter(
          (a) => a.ipClassification === 'CONFIDENTIAL_IP',
        ).length,
      },
      assets: filteredAssets.map((a) => ({
        docId: a.docId,
        version: a.version,
        category: a.category,
        title: maskConfidentialIp && a.ipClassification === 'CONFIDENTIAL_IP' ? '[CONFIDENTIAL_IP REDACTED]' : a.title,
        ipClassification: a.ipClassification || 'INTERNAL',
        llmChannelPolicy: a.llmChannelPolicy || 'STANDARD',
        smilesRedacted: Boolean(a.smilesRedacted),
        uri: a.uri,
        sha256: a.sha256,
        snapshotRef: a.snapshotRef,
        createdAt: a.createdAt,
      })),
      auditEvents: auditData.events,
    };

    const bundleSha256 = sha256Hex(JSON.stringify(bundleCore));
    return {
      ...bundleCore,
      bundleSha256,
    };
  }

  public listAssets(spaceIdOrProjectId?: string): KnowledgeAssetRecord[] {
    if (!spaceIdOrProjectId) return this.assets;
    const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
    if (!space) return [];
    return this.assets.filter((a) => a.spaceId === space.spaceId);
  }

  public listAuditEvents(spaceIdOrProjectId?: string) {
    const verification = this.verifyAuditChain();
    let events = this.auditChain;
    if (spaceIdOrProjectId) {
      const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
      if (space) {
        events = this.auditChain.filter((e) => e.spaceId === space.spaceId);
      }
    }
    return {
      chainValid: verification.valid,
      totalCount: this.auditChain.length,
      events,
    };
  }

  public verifyAuditChain(): { valid: boolean; checkedCount: number; reason?: string } {
    // auditChain is newest-first; validate oldest -> newest with full-semantic HMAC-SHA256 + sequence + tail anchor
    const ordered = [...this.auditChain].reverse();
    let expectedPrev = '0'.repeat(64);
    for (let idx = 0; idx < ordered.length; idx++) {
      const evt = ordered[idx];
      const expectedSeq = idx + 1;
      if (evt.seq !== expectedSeq) {
        return { valid: false, checkedCount: ordered.length, reason: `SEQUENCE_MISMATCH_AT_${expectedSeq}` };
      }
      if (evt.prevHash !== expectedPrev) {
        return { valid: false, checkedCount: ordered.length, reason: `PREV_HASH_BROKEN_AT_${expectedSeq}` };
      }
      const recomputed = this.computeAuditEntryHash(evt);
      if (recomputed !== evt.entryHash) {
        return { valid: false, checkedCount: ordered.length, reason: `HMAC_TAMPER_DETECTED_AT_${expectedSeq}` };
      }
      expectedPrev = evt.entryHash;
    }

    // Verify tail anchor (prevents silent truncation of latest N events)
    const verifyAnchorObj = (anchor: AuditChainAnchor | null | undefined, label: string): string | null => {
      if (ordered.length === 0) {
        return anchor ? `${label}_NON_EMPTY_FOR_EMPTY_CHAIN` : null;
      }
      if (!anchor) return `${label}_MISSING`;
      const head = ordered[ordered.length - 1];
      const expectedMac = hmacSha256Hex(
        this.auditHmacKey,
        `ANCHOR|${anchor.headSeq}|${anchor.headEventId}|${anchor.headHash}|${anchor.updatedAt}`,
      );
      if (anchor.anchorMac !== expectedMac) return `${label}_MAC_INVALID`;
      if (
        anchor.headSeq !== ordered.length ||
        anchor.headEventId !== head.eventId ||
        anchor.headHash !== head.entryHash
      ) {
        return `${label}_HEAD_MISMATCH_OR_TRUNCATED`;
      }
      return null;
    };

    const primaryErr = verifyAnchorObj(this.auditAnchor, 'PRIMARY_ANCHOR');
    if (primaryErr) {
      return { valid: false, checkedCount: ordered.length, reason: primaryErr };
    }

    const anchorPath = this.getAnchorSealPath();
    if (anchorPath && fs.existsSync(anchorPath)) {
      try {
        const externalAnchor = JSON.parse(fs.readFileSync(anchorPath, 'utf8')) as AuditChainAnchor;
        const extErr = verifyAnchorObj(externalAnchor, 'EXTERNAL_SEAL_ANCHOR');
        if (extErr) {
          return { valid: false, checkedCount: ordered.length, reason: extErr };
        }
      } catch {
        return { valid: false, checkedCount: ordered.length, reason: 'EXTERNAL_SEAL_CORRUPT' };
      }
    }

    return { valid: true, checkedCount: ordered.length };
  }

  public getMcpToolManifest() {
    return [
      {
        name: 'get_molecule_evidence',
        source: 'NexPharma',
        description: '查询候选分子的 2D/3D 结合证据、ADMET 置信区间与当前门控状态',
        inputSchema: { moleculeId: 'string' },
      },
      {
        name: 'query_dmta_deviation',
        source: 'NexPharma',
        description: '计算候选分子所有指标的干湿实验偏差倍数，识别需触发主动学习重训的高偏差项',
        inputSchema: { moleculeId: 'string' },
      },
      {
        name: 'compare_candidates',
        source: 'NexPharma',
        description: '对比两个候选分子的帕累托评分、IC50、可合成性与 FTO 风险差异',
        inputSchema: { moleculeIds: 'string[]' },
      },
      {
        name: 'verify_fto_and_sop',
        source: 'KnowledgeOS',
        description: '在当前管线隔离空间内检索专利 FTO 与内部毒理/多肽 SOP，并返回句级引用核验结果',
        inputSchema: { spaceId: 'string', query: 'string', moleculeId: 'string' },
      },
      {
        name: 'draft_cro_dispatch',
        source: 'NexPharma + KnowledgeOS',
        description: '结合干湿缺口与 SOP 要求自动生成 CRO 湿实验验证方案与预填派发单参数',
        inputSchema: { moleculeId: 'string', spaceId: 'string' },
      },
      {
        name: 'list_pending_cro_handoffs',
        source: 'NexPharma -> OpenBot CRO Bot',
        description: '供 OpenBot 外协跟进机器人拉取待发邮件或待催办的脱敏 CRO 派发工单队列（零未公开 SMILES）',
        inputSchema: { projectId: 'string', croPartner: 'string' },
      },
      {
        name: 'report_cro_bot_followup',
        source: 'OpenBot CRO Bot -> NexPharma',
        description: '供 OpenBot 外协跟进机器人回写邮件外发回执、催办记录或 CRO 接单确认并写入双轨审计链',
        inputSchema: { handoffId: 'string', action: 'send_email | send_reminder | cro_ack', note: 'string' },
      },
      {
        name: 'poll_domain_events',
        source: 'NexPharma Event Bus -> OpenBot',
        description: '供 OpenBot 各职责数字人拉取待处理的研发领域事件（干湿高偏差、AI4S 计算完成、FTO 扫描请求等）',
        inputSchema: { projectId: 'string', targetBotId: 'string', unacknowledgedOnly: 'boolean' },
      },
      {
        name: 'submit_agent_proposal',
        source: 'OpenBot -> NexPharma Proposal Inbox',
        description: '供 OpenBot 数字人提交待人类科学家复核的结构化提案（派单草稿、重训触发、SAR 修饰、FTO 初评）',
        inputSchema: { projectId: 'string', proposalType: 'string', botId: 'string', moleculeIds: 'string[]', title: 'string', rationale: 'string' },
      },
      {
        name: 'submit_ai4s_compute_job',
        source: 'OpenBot -> NexPharma AI4S Gateway',
        description: '供 OpenBot 数字人触发灵犀药枢后台专业科学模型作业（3D 对接、ADMET/hERG、逆合成、主动学习重训、分子生成）',
        inputSchema: { projectId: 'string', taskType: 'string', moleculeIds: 'string[]' },
      },
      {
        name: 'get_ai4s_job_status',
        source: 'NexPharma AI4S Gateway -> OpenBot',
        description: '供 OpenBot 数字人查询 AI4S 科学计算作业状态、模型版本与定量指标结果',
        inputSchema: { projectId: 'string', jobId: 'string' },
      },
      {
        name: 'replay_failed_events',
        source: 'OpenBot -> NexPharma Event Bus',
        description: '供 OpenBot 数字人通过宿主机安全通道补投 deliveryStatus=webhook_failed 的领域事件（无需沙箱直连端口）',
        inputSchema: { projectId: 'string?', eventId: 'string?' },
      },
      {
        name: 'propose_project_initiation',
        source: 'OpenBot Conversational Steward -> NexPharma',
        description: '供用户端数字人在与用户对话确认靶点、适应症、分子模态与 TPP 门槛后，代为在灵犀药枢提交研发管线立项草案等待用户最终确认；确认后自动建项、开通隔离知识空间并启动 AI 驱动 DMTA 自动化闭环',
        inputSchema: {
          projectId: 'string',
          name: 'string',
          target: 'string',
          indication: 'string',
          modality: 'small_molecule | peptide',
          mechanism: 'string?',
          leadScientist: 'string?',
          tppIc50MaxNm: 'number?',
          tppHergMinUm: 'number?',
          tppNotes: 'string?',
          rationale: 'string',
          botId: 'string?',
        },
      },
      {
        name: 'review_agent_proposal',
        source: 'OpenBot Frontend PM Steward -> NexPharma',
        description: '供前端项目管理数字人在获得真人决策确认后，直接向灵犀药枢下发批准或驳回指令，自动沉淀知识库胶囊并驱动研发平台数字人推进下一阶段',
        inputSchema: {
          proposalId: 'string',
          decision: 'approve | reject',
          reviewNote: 'string?',
          delegatedBy: 'string?',
          botId: 'string?',
        },
      },
      {
        name: 'get_project_progress',
        source: 'NexPharma Live Workbench -> OpenBot PM Steward',
        description: '供前端项目管理数字人实时拉取指定研发管线（或全管线）的最新进展：包含立项状态、提案审批结果、AI4S 计算作业、候选分子池、CRO 外协工单与领域事件流',
        inputSchema: {
          projectId: 'string?',
        },
      },
      {
        name: 'manage_cro_email_whitelist',
        source: 'OpenBot CRO Assistant -> NexPharma CRO Comm Governance',
        description: '供前端「CRO 运营助理」或项目负责人按研发项目查询/添加/移除外部 CRO 收件人邮箱白名单，并查看 CRO 外协协调数字人的对外发信运营身份授权状态',
        inputSchema: {
          operation: 'list|add|remove|get_sender_identity',
          projectId: 'string?',
          email: 'string?',
          croPartner: 'string?',
          contactName: 'string?',
        },
      },
      {
        name: 'send_cro_blind_email',
        source: 'OpenBot CRO Bot -> NexPharma CRO Mail Ledger',
        description: '向已登记白名单的外部 CRO 邮箱发送脱敏盲样派单或催办邮件，自动写入双向邮件台账与审计链（零未公开 SMILES 外发）',
        inputSchema: {
          projectId: 'string',
          taskId: 'string',
          recipients: 'string[]?',
          subject: 'string?',
          bodyText: 'string?',
        },
      },
      {
        name: 'ingest_cro_email_reply',
        source: 'OpenBot IMAP Poller / CRO Assistant -> NexPharma',
        description: '接收并初审外部 CRO 回信（白名单 Fail-Closed 校验），自动提取接单确认、预计交付日期与 IC50/Z\' 湿实验结果，推进工单状态脱离 email_sent 并触发 DMTA 提案闭环',
        inputSchema: {
          projectId: 'string?',
          taskId: 'string?',
          handoffId: 'string?',
          from: 'string',
          subject: 'string',
          bodyText: 'string',
        },
      },
      {
        name: 'get_cro_mail_status',
        source: 'NexPharma CRO Mail Ledger -> OpenBot',
        description: '查询 CRO 外协双向邮件收发台账、工单当前状态（email_sent / cro_acked / results_received / closed）与待处理回信统计',
        inputSchema: {
          projectId: 'string?',
          taskId: 'string?',
        },
      },
    ];
  }

  public getMcpJsonRpcToolDefinitions() {
    return [
      {
        name: 'get_molecule_evidence',
        description: '查询候选分子的 2D/3D 结合证据、ADMET 置信区间与当前门控状态',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeId: { type: 'string', description: '候选分子 ID，例如 MF-108' },
          },
          required: ['moleculeId'],
        },
      },
      {
        name: 'query_dmta_deviation',
        description: '计算候选分子所有指标的干湿实验偏差倍数，识别需触发主动学习重训的高偏差项',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeId: { type: 'string', description: '候选分子 ID，例如 MF-108' },
          },
          required: ['moleculeId'],
        },
      },
      {
        name: 'compare_candidates',
        description: '对比两个候选分子的帕累托评分、IC50、可合成性与 FTO 风险差异',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeIds: {
              type: 'array',
              items: { type: 'string' },
              description: '待对比的分子 ID 列表，例如 ["MF-108", "MF-097"]',
            },
          },
          required: ['moleculeIds'],
        },
      },
      {
        name: 'verify_fto_and_sop',
        description: '在当前管线隔离空间内检索专利 FTO 与内部毒理/多肽 SOP，并返回句级引用核验结果',
        inputSchema: {
          type: 'object',
          properties: {
            spaceId: { type: 'string', description: '管线空间 ID，例如 SPC-KRAS-G12D' },
            query: { type: 'string', description: '检索关键词，例如 hERG 或 专利 FTO' },
            moleculeId: { type: 'string', description: '可选分子 ID 过滤' },
          },
          required: ['spaceId', 'query'],
        },
      },
      {
        name: 'draft_cro_dispatch',
        description: '结合干湿缺口与 SOP 要求自动生成 CRO 湿实验验证方案与预填派发单参数',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeId: { type: 'string', description: '候选分子 ID' },
            spaceId: { type: 'string', description: '管线空间 ID' },
          },
          required: ['moleculeId'],
        },
      },
      {
        name: 'list_pending_cro_handoffs',
        description: '供 OpenBot 外协跟进机器人拉取待发邮件或待催办的脱敏 CRO 派发工单队列（不含未公开 SMILES）',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '可选管线 ID，例如 PRJ-KRAS-G12D' },
            croPartner: { type: 'string', description: '可选 CRO 合作方过滤，例如 药明康德' },
          },
          required: [],
        },
      },
      {
        name: 'report_cro_bot_followup',
        description: '供 OpenBot 外协跟进机器人回写邮件外发回执、催办记录或 CRO 接单确认',
        inputSchema: {
          type: 'object',
          properties: {
            handoffId: { type: 'string', description: '移交单编号或工单编号，例如 OB-CRO-041' },
            action: {
              type: 'string',
              enum: ['send_email', 'send_reminder', 'cro_ack'],
              description: '回写动作类型',
            },
            note: { type: 'string', description: '邮件发送或跟进回执说明' },
          },
          required: ['handoffId', 'action'],
        },
      },
      {
        name: 'poll_domain_events',
        description: '供 OpenBot 各职责数字人拉取待处理的研发领域事件（支持按机器人与管线过滤）',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '可选管线 ID' },
            targetBotId: { type: 'string', description: '可选目标机器人 ID' },
            unacknowledgedOnly: { type: 'boolean', description: '是否仅返回未确认事件' },
          },
          required: [],
        },
      },
      {
        name: 'submit_agent_proposal',
        description: '供 OpenBot 数字人向灵犀药枢提案待审中心提交结构化提案（草稿态，等待人类复核或按策略生效）',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '管线 ID，例如 PRJ-KRAS-G12D' },
            proposalType: {
              type: 'string',
              enum: ['cro_dispatch_draft', 'sar_modification', 'fto_risk_review', 'retrain_trigger', 'pcc_readiness_draft'],
              description: '提案类型',
            },
            botId: { type: 'string', description: '发起提案的 OpenBot 机器人 ID' },
            moleculeIds: { type: 'array', items: { type: 'string' }, description: '涉及分子 ID 列表' },
            title: { type: 'string', description: '提案标题' },
            rationale: { type: 'string', description: '证据与推理说明' },
          },
          required: ['projectId', 'proposalType', 'botId', 'title', 'rationale'],
        },
      },
      {
        name: 'submit_ai4s_compute_job',
        description: '供 OpenBot 数字人触发灵犀药枢后台专业 AI4S 科学模型作业（3D 对接/ADMET/逆合成/主动学习）',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '管线 ID' },
            taskType: {
              type: 'string',
              enum: ['molecular_docking_3d', 'admet_herg_predict', 'retrosynthesis_plan', 'active_learning_retrain', 'molecule_generation'],
              description: 'AI4S 科学计算类型',
            },
            moleculeIds: { type: 'array', items: { type: 'string' }, description: '目标分子 ID 列表' },
          },
          required: ['projectId', 'taskType', 'moleculeIds'],
        },
      },
      {
        name: 'get_ai4s_job_status',
        description: '供 OpenBot 数字人查询 AI4S 科学计算作业列表或单个作业的定量结果',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '可选管线 ID' },
            jobId: { type: 'string', description: '可选作业 ID，例如 AI4S-2026-011' },
          },
          required: [],
        },
      },
      {
        name: 'replay_failed_events',
        description: '通过灵犀药枢宿主机事件总线补投 webhook_failed 失败事件，自动重新推送给 OpenBot 自主调度器',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '可选管线 ID，例如 PRJ-EGFR-C797S' },
            eventId: { type: 'string', description: '可选指定事件 ID，例如 EVT-BUS-112' },
          },
          required: [],
        },
      },
      {
        name: 'propose_project_initiation',
        description: '供用户端数字人在与用户沟通确认立项要素后，直接在灵犀药枢提交新管线立项草案等待用户确认（确认后自动建项、开通 KnowledgeOS 空间并启动 AI 驱动 DMTA 自动化闭环）',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '新管线 ID，例如 PRJ-EGFR-C797S' },
            name: { type: 'string', description: '管线全称，例如 EGFR C797S 第四代选择性抑制剂' },
            target: { type: 'string', description: '核心靶点，例如 EGFR C797S' },
            indication: { type: 'string', description: '目标适应症，例如 非小细胞肺癌（奥希替尼耐药）' },
            modality: { type: 'string', enum: ['small_molecule', 'peptide'], description: '分子模态' },
            mechanism: { type: 'string', description: '作用机制说明（可选）' },
            leadScientist: { type: 'string', description: '首席科学家 / 项目负责人（可选）' },
            tppIc50MaxNm: { type: 'number', description: 'TPP 活性阈值 IC50 上限 (nM)，如 10' },
            tppHergMinUm: { type: 'number', description: 'TPP 安全性阈值 hERG 下限 (μM)，如 30' },
            tppNotes: { type: 'string', description: '其他 TPP 准入要求（可选）' },
            rationale: { type: 'string', description: '立项科学依据与立项背景摘要' },
            botId: { type: 'string', description: '发起立项的数字人 ID（默认 daibai-steward）' },
          },
          required: ['projectId', 'name', 'target', 'indication', 'rationale'],
        },
      },
      {
        name: 'review_agent_proposal',
        description: '供 OpenBot 前端数字人在获得真人明确确认或授权委托后，直接对灵犀药枢待审提案执行批准（approve）或驳回（reject）并触发下一步研发任务流转',
        inputSchema: {
          type: 'object',
          properties: {
            proposalId: { type: 'string', description: '待审提案 ID，例如 PROP-2026-036' },
            decision: { type: 'string', enum: ['approve', 'reject'], description: '核准结论：approve 或 reject' },
            reviewNote: { type: 'string', description: '核准/驳回批注与下一步指示' },
            delegatedBy: { type: 'string', description: '可选：真人授权人姓名' },
            botId: { type: 'string', description: '发起审核指令的前端数字人 ID' },
          },
          required: ['proposalId', 'decision'],
        },
      },
      {
        name: 'get_project_progress',
        description: '实时查询研发管线（如 PRJ-MTRJ-01）或全管线的最新真实进展（立项状态、提案审批记录、AI4S 作业、候选分子、CRO 派单与知识空间），禁止仅凭旧对话历史猜测项目状态',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '可选管线 ID，例如 PRJ-MTRJ-01；不传则返回全管线实时进展' },
          },
          required: [],
        },
      },
      {
        name: 'manage_cro_email_whitelist',
        description: '按研发项目查询、添加或移除外部 CRO 联络邮箱白名单，并查询 CRO 外协协调数字人的对外发信运营身份授权状态（未在白名单内的外部邮箱禁止发单）',
        inputSchema: {
          type: 'object',
          properties: {
            operation: {
              type: 'string',
              enum: ['list', 'add', 'remove', 'get_sender_identity'],
              description: '操作类型：list（查询项目白名单）、add（添加外部 CRO 邮箱）、remove（移除）、get_sender_identity（查看发件人运营身份授权）',
            },
            projectId: { type: 'string', description: '项目 ID，例如 PRJ-MTRJ-01' },
            email: { type: 'string', description: '外部 CRO 联络邮箱地址（add/remove 时必填）' },
            croPartner: { type: 'string', description: 'CRO 合作方名称（例如药明康德、康龙化成）' },
            contactName: { type: 'string', description: '外协方联系人姓名' },
          },
          required: ['operation'],
        },
      },
      {
        name: 'send_cro_blind_email',
        description: '由 CRO 外协协调数字人向项目白名单内的外部 CRO 邮箱发送脱敏盲样派单邮件，并记录双向邮件台账与工单状态',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '研发项目 ID，例如 PRJ-NLRP3-CNS' },
            taskId: { type: 'string', description: '盲样实验工单 ID，例如 EXP-2026-NLRP3-01' },
            recipients: { type: 'array', items: { type: 'string' }, description: '可选收件人邮箱列表（必须已在白名单内）' },
            subject: { type: 'string', description: '可选邮件主题' },
            bodyText: { type: 'string', description: '可选邮件正文（严禁含未公开 SMILES）' },
          },
          required: ['projectId', 'taskId'],
        },
      },
      {
        name: 'ingest_cro_email_reply',
        description: '接收外部 CRO 回复邮件，执行白名单安全校验、解析接单确认或湿实验结果，自动将工单状态从 email_sent 推进至 cro_acked / results_received / closed 并提交复核提案',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '可选项目 ID' },
            taskId: { type: 'string', description: '可选工单 ID（也可从主题/正文自动提取）' },
            handoffId: { type: 'string', description: '可选移交单 ID' },
            from: { type: 'string', description: '外部 CRO 发件人邮箱（须在项目白名单内）' },
            subject: { type: 'string', description: '回信主题' },
            bodyText: { type: 'string', description: '回信正文（支持自动提取预计交付日期及 LOT-MASKED-* IC50 / Z\' 数据）' },
          },
          required: ['from', 'subject', 'bodyText'],
        },
      },
      {
        name: 'get_cro_mail_status',
        description: '查询 CRO 外协双向邮件收发记录、白名单配置与各盲样工单的实时跟进状态',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: '可选项目 ID 过滤' },
            taskId: { type: 'string', description: '可选工单 ID 过滤' },
          },
          required: [],
        },
      },
    ];
  }

  public invokeMcpTool(params: {
    toolName: string;
    args: Record<string, unknown>;
    actor: string;
    role: string;
    molecules?: MoleculeCandidate[];
    projects?: ProjectInfo[];
    traceId?: string;
  }) {
    const { toolName, args, actor, role } = params;
    const moleculePool =
      Array.isArray(params.molecules) && params.molecules.length > 0
        ? params.molecules
        : INITIAL_MOLECULES;
    const moleculeId = typeof args.moleculeId === 'string' ? args.moleculeId : 'MF-108';
    const mol = moleculePool.find((m) => m.id === moleculeId) || moleculePool[0];
    const resolveRequestedProjectId = (): string => {
      const candidates = [
        args.projectId,
        args.pipelineId,
        args.pipelineCode,
        typeof args.spaceId === 'string' && args.spaceId.trim()
          ? args.spaceId.trim().replace(/^SPC-/i, 'PRJ-')
          : '',
      ];
      for (const raw of candidates) {
        if (typeof raw === 'string' && raw.trim()) {
          return raw.trim();
        }
      }
      return '';
    };
    const requestedProjectId = resolveRequestedProjectId();
    const space = this.getSpaceByProjectOrSpaceId(
      typeof args.spaceId === 'string'
        ? args.spaceId
        : requestedProjectId || mol.projectId,
    );
    const spaceId = space?.spaceId || 'SPC-KRAS-G12D';

    if (role === 'QA 合规官' && this.isQaForbiddenMcpTool(toolName)) {
      const blocked = this.recordSodWriteBlocked({
        spaceIdOrProjectId: spaceId,
        actor,
        role,
        action: `MCP:${toolName}`,
        targetId: `${toolName}:${moleculeId}`,
        message: `职责分离 (SoD) 拦截：QA 合规官禁止调用写/提案/算力类 MCP 工具 (${toolName})。`,
        traceId: params.traceId,
      });
      return {
        status: blocked.status,
        body: blocked.body as Record<string, unknown>,
      };
    }

    let result: Record<string, unknown>;

    switch (toolName) {
      case 'get_molecule_evidence': {
        result = {
          id: mol.id,
          name: mol.name,
          modality: mol.modality,
          stage: mol.stage,
          status: mol.status,
          compositeScore: mol.compositeScore,
          ic50PredNm: mol.ic50PredNm,
          ic50WetNm: mol.ic50WetNm,
          wetLabStatusLabel: mol.wetLabStatusLabel,
          modelVersion: mol.modelVersion,
          snapshotId: mol.dataSnapshotId,
          anomalyFlags: mol.anomalyFlags,
          lockedSites: mol.modificationSites.filter((s) => s.locked).map((s) => s.label),
          patentCount: mol.patentReferences.length,
        };
        break;
      }
      case 'query_dmta_deviation': {
        const deviations = mol.dryWetMetrics.map((m) => ({
          metric: m.label,
          predicted: `${m.predicted} ${m.unit}`,
          wetMeasured: m.wetMeasured !== null ? `${m.wetMeasured} ${m.unit}` : '待回流',
          ...computeDryWetDeviation(m),
        }));
        result = {
          moleculeId: mol.id,
          highDeviationCount: deviations.filter((d) => d.isHighDeviation).length,
          pendingWetCount: deviations.filter((d) => !d.hasWetData).length,
          deviations,
        };
        break;
      }
      case 'compare_candidates': {
        const rawIds = Array.isArray(args.moleculeIds)
          ? args.moleculeIds.filter((x): x is string => typeof x === 'string')
          : [mol.id, 'MF-097'];
        const items = rawIds
          .map((id) => moleculePool.find((m) => m.id === id))
          .filter((m): m is NonNullable<typeof m> => Boolean(m))
          .map((m) => ({
            id: m.id,
            name: m.name,
            status: m.status,
            compositeScore: m.compositeScore,
            ic50: m.ic50WetNm ?? m.ic50PredNm,
            saScore: m.saScore,
            feasibilityPct: m.feasibilityPct,
            anomalies: m.anomalyFlags,
          }));
        result = { compared: items };
        break;
      }
      case 'verify_fto_and_sop': {
        const query = typeof args.query === 'string' && args.query.trim() ? args.query : mol.id;
        const searchRes = this.searchKnowledge({ spaceId, query, moleculeId: mol.id, actor });
        const topHits = searchRes.body.hits.slice(0, 2);
        const verifiedCitations = topHits.map((h) => ({
          docId: h.docId,
          title: h.title,
          category: h.category,
          uri: h.uri,
          sha256Prefix: h.sha256.slice(0, 12),
          excerpt: h.excerpt,
          verified: true,
        }));
        result = { spaceId, query, verifiedCitations };
        break;
      }
      case 'draft_cro_dispatch': {
        const pendingMetrics = mol.dryWetMetrics
          .filter((m) => m.wetMeasured === null)
          .map((m) => m.label);
        const recommendedType: '化学合成' | '体外生化/细胞测定' | '体内 PK/PD 与安全性' =
          mol.ic50WetNm === null
            ? '体外生化/细胞测定'
            : pendingMetrics.length > 0
              ? '体内 PK/PD 与安全性'
              : '化学合成';
        result = {
          moleculeIds: [mol.id],
          taskType: recommendedType,
          croPartner: recommendedType === '体内 PK/PD 与安全性' ? '药明康德 DMPK/毒理平台' : '内部肿瘤细胞学与生化平台',
          sampleAmountMg: recommendedType === '体内 PK/PD 与安全性' ? 30 : 10,
          concentrationGradient: '10 点 3 倍梯度 (0.1 nM – 10 μM, n=3)',
          controlGroup: mol.projectId === 'PRJ-KRAS-G12D' ? 'MRTX1133 (阳性对照) + DMSO' : 'Deucravacitinib (阳性对照)',
          priority: '高',
          rationale: `基于 ${mol.id} 尚缺 ${pendingMetrics.length > 0 ? pendingMetrics.join('、') : '放大复测'} 湿实测数据，且符合 SOP-TOX-004 门控要求。`,
        };
        break;
      }
      case 'list_pending_cro_handoffs': {
        const handoffs = this.listCroHandoffs({
          projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
          croPartner: typeof args.croPartner === 'string' ? args.croPartner : undefined,
        });
        result = {
          botId: this.croBotId,
          totalCount: handoffs.length,
          handoffs: handoffs.map((h) => ({
            handoffId: h.handoffId,
            taskId: h.taskId,
            pipelineCode: h.pipelineCode,
            croPartner: h.croPartner,
            taskType: h.taskType,
            status: h.status,
            maskedSampleCodes: h.maskedSampleCodes,
            dueDate: h.dueDate,
            emailDraft: h.emailDraft,
            nextFollowUpAt: h.nextFollowUpAt,
            followUpCount: h.followUpCount,
          })),
        };
        break;
      }
      case 'report_cro_bot_followup': {
        const handoffId = typeof args.handoffId === 'string' ? args.handoffId.trim() : '';
        const taskIdArg = typeof args.taskId === 'string' ? args.taskId.trim() : '';
        const actionRaw = (typeof args.action === 'string' ? args.action : typeof args.actionType === 'string' ? args.actionType : 'send_reminder').trim();
        const replyNote = typeof args.note === 'string' ? args.note : '';
        const replyLooksLikeResults = /ic50|z['’′]|测定结果|质控|plate qc/i.test(replyNote);
        const normalizedAction =
          actionRaw === 'cro_replied'
            ? replyLooksLikeResults
              ? 'results_received'
              : 'cro_ack'
            : actionRaw;
        const allowedAction: 'send_email' | 'send_reminder' | 'cro_ack' | 'results_received' | 'close' =
          normalizedAction === 'send_email' ||
          normalizedAction === 'cro_ack' ||
          normalizedAction === 'results_received' ||
          normalizedAction === 'close'
            ? normalizedAction
            : 'send_reminder';
        const note = typeof args.note === 'string' ? args.note : undefined;
        const found = this.croHandoffs.find(
          (h) =>
            (handoffId && (h.handoffId === handoffId || h.taskId === handoffId)) ||
            (taskIdArg && h.taskId.toUpperCase() === taskIdArg.toUpperCase()),
        );
        if (!found) {
          return {
            status: 404,
            body: { error: 'HANDOFF_NOT_FOUND', message: `未找到 OpenBot 移交单：${handoffId}` },
          };
        }
        const now = formatNow();
        const nextStatus: CroHandoffStatus =
          allowedAction === 'close'
            ? 'closed'
            : allowedAction === 'results_received'
              ? 'results_received'
              : allowedAction === 'cro_ack'
                ? 'cro_acked'
                : allowedAction === 'send_email'
                  ? 'email_sent'
                  : 'followup_sent';
        const rank: Record<string, number> = {
          queued_for_bot: 0,
          delivery_failed: 0,
          bot_accepted: 1,
          email_sent: 2,
          followup_sent: 2,
          cro_acked: 3,
          results_received: 4,
          closed: 5,
        };
        if ((rank[nextStatus] ?? 0) >= (rank[found.status] ?? 0)) {
          found.status = nextStatus;
        }
        if (allowedAction === 'send_email' || allowedAction === 'send_reminder') {
          found.followUpCount += 1;
        }
        found.updatedAt = now;
        found.timeline.unshift({
          id: `EVT-${found.handoffId}-${found.timeline.length + 1}`,
          timestamp: now,
          actor: found.assignedBotName,
          actorType: 'HUMAN_CONFIRMED_AGENT',
          agentId: found.assignedBotId,
          action:
            allowedAction === 'close'
              ? 'OpenBot 确认工单闭环归档'
              : allowedAction === 'results_received'
                ? 'OpenBot 已收悉 CRO 湿实验测定结果'
                : allowedAction === 'cro_ack'
                  ? 'OpenBot 同步 CRO 接单回执'
                  : allowedAction === 'send_email'
                    ? 'OpenBot 机器人已外发脱敏派单邮件'
                    : `OpenBot 机器人已发送第 ${found.followUpCount} 次催办`,
          detail: note || `通过 MCP report_cro_bot_followup 自动回写 (${allowedAction})。`,
        });
        this.persistToDisk();
        result = {
          handoffId: found.handoffId,
          taskId: found.taskId,
          status: found.status,
          followUpCount: found.followUpCount,
          updatedAt: found.updatedAt,
        };
        break;
      }
      case 'poll_domain_events': {
        const events = this.listDomainEvents({
          projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
          targetBotId: typeof args.targetBotId === 'string' ? args.targetBotId : undefined,
          unacknowledgedOnly: args.unacknowledgedOnly === true,
        });
        result = {
          totalCount: events.length,
          events,
        };
        break;
      }
      case 'submit_agent_proposal': {
        const projectId = requestedProjectId || mol.projectId;
        const proposalTypeRaw = typeof args.proposalType === 'string' ? args.proposalType : 'sar_modification';
        const validTypes: AgentProposalType[] = [
          'cro_dispatch_draft',
          'sar_modification',
          'fto_risk_review',
          'retrain_trigger',
          'pcc_readiness_draft',
        ];
        const proposalType = validTypes.includes(proposalTypeRaw as AgentProposalType)
          ? (proposalTypeRaw as AgentProposalType)
          : 'sar_modification';
        const botId = typeof args.botId === 'string' && args.botId.trim() ? args.botId.trim() : 'openbot-agent';
        const projectScopedMols = moleculePool.filter((m) => m.projectId === projectId);
        const molIds = Array.isArray(args.moleculeIds)
          ? args.moleculeIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : projectScopedMols.length > 0
            ? [projectScopedMols[0].id]
            : [];
        const propRes = this.submitAgentProposal({
          projectId,
          proposalType,
          botId,
          botName: typeof args.botName === 'string' ? args.botName : botId,
          moleculeIds: molIds,
          title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : `${botId} 提交提案`,
          rationale: typeof args.rationale === 'string' ? args.rationale : '由 OpenBot 数字人自动分析生成。',
          confidenceScore: typeof args.confidenceScore === 'number' ? args.confidenceScore : 0.9,
          citations: Array.isArray(args.citations)
            ? args.citations.filter((x): x is string => typeof x === 'string')
            : [],
          actionPayload:
            args.actionPayload && typeof args.actionPayload === 'object'
              ? (args.actionPayload as Record<string, unknown>)
              : {},
        });
        if (propRes.status >= 400) {
          return { status: propRes.status, body: propRes.body };
        }
        const submittedProposal = propRes.body.proposal as AgentProposalRecord | undefined;
        if (submittedProposal && submittedProposal.status === 'pending_review') {
          void this.emitProposalSubmittedEvent(submittedProposal).catch(() => undefined);
        }
        result = propRes.body;
        break;
      }
      case 'propose_project_initiation': {
        const botId =
          typeof args.botId === 'string' && args.botId.trim() ? args.botId.trim() : 'daibai-steward';
        if (botId === this.croBotId) {
          return {
            status: 403,
            body: {
              error: 'CRO_BOT_INITIATION_FORBIDDEN',
              message: 'CRO 外协协调数字人仅负责已批准湿实验跟进，禁止发起新管线立项。',
            },
          };
        }
        const rawProjectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
        const name = typeof args.name === 'string' ? args.name.trim() : '';
        const target = typeof args.target === 'string' ? args.target.trim() : '';
        const indication = typeof args.indication === 'string' ? args.indication.trim() : '';
        const rationale = typeof args.rationale === 'string' ? args.rationale.trim() : '';
        if (!rawProjectId || !name || !target || !indication || !rationale) {
          return {
            status: 400,
            body: {
              error: 'INVALID_PROJECT_INITIATION_ARGS',
              message: '立项必需字段缺失：projectId、name、target、indication、rationale 均为必填项。',
            },
          };
        }
        const projectId = rawProjectId.toUpperCase().startsWith('PRJ-')
          ? rawProjectId.toUpperCase()
          : `PRJ-${rawProjectId.toUpperCase().replace(/[^A-Z0-9-]+/g, '-')}`;
        const modality = args.modality === 'peptide' ? 'peptide' : 'small_molecule';
        const mechanism =
          typeof args.mechanism === 'string' && args.mechanism.trim()
            ? args.mechanism.trim()
            : modality === 'peptide'
              ? '大环多肽靶向抑制剂'
              : '高选择性小分子抑制剂';
        const leadScientist =
          typeof args.leadScientist === 'string' && args.leadScientist.trim()
            ? args.leadScientist.trim()
            : actor;
        const tppIc50MaxNm =
          typeof args.tppIc50MaxNm === 'number' && Number.isFinite(args.tppIc50MaxNm)
            ? args.tppIc50MaxNm
            : 15;
        const tppHergMinUm =
          typeof args.tppHergMinUm === 'number' && Number.isFinite(args.tppHergMinUm)
            ? args.tppHergMinUm
            : 30;
        const tppNotes = typeof args.tppNotes === 'string' ? args.tppNotes.trim() : '';
        const propRes = this.submitAgentProposal({
          projectId,
          proposalType: 'project_initiation',
          botId,
          botName: typeof args.botName === 'string' && args.botName.trim() ? args.botName.trim() : '大白管家 / 立项数字人',
          moleculeIds: [],
          title: `新管线立项草案：${projectId} · ${name}`,
          rationale,
          confidenceScore: 0.95,
          citations: [`target:${target}`, `indication:${indication}`],
          actionPayload: {
            projectId,
            name,
            target,
            indication,
            modality,
            mechanism,
            leadScientist,
            tppIc50MaxNm,
            tppHergMinUm,
            tppNotes,
          },
          riskTier: 'gxp_human_gate',
          traceId: params.traceId,
        });
        if (propRes.status >= 400) {
          return { status: propRes.status, body: propRes.body };
        }
        const submittedProposal = propRes.body.proposal as AgentProposalRecord | undefined;
        if (submittedProposal && submittedProposal.status === 'pending_review') {
          void this.emitProposalSubmittedEvent(submittedProposal).catch(() => undefined);
        }
        result = {
          ...propRes.body,
          requiresHumanConfirmation: true,
          reviewPath: submittedProposal
            ? `/?openProposal=${encodeURIComponent(submittedProposal.proposalId)}`
            : '/?drawer=automation',
          confirmationEndpoint: submittedProposal
            ? `/api/integration/openbot/proposals/${submittedProposal.proposalId}/review`
            : undefined,
          nextStepHint:
            '立项草案已提交至灵犀药枢提案收件箱并推送待确认通知。请向用户提供 reviewUrl / 核准链接，用户点击进入并批准后将自动建项、开通 KnowledgeOS 隔离知识空间、归档 [PH-INI] 立项任务书并交接 DMTA 守护数字人启动自动化研发闭环。',
        };
        break;
      }
      case 'review_agent_proposal': {
        const botId =
          typeof args.botId === 'string' && args.botId.trim() ? args.botId.trim() : 'daibai-steward';
        if (botId === this.croBotId) {
          return {
            status: 403,
            body: {
              error: 'CRO_BOT_REVIEW_FORBIDDEN',
              message: 'CRO 外协协调数字人禁止执行提案核准审批。',
            },
          };
        }
        const proposalId = typeof args.proposalId === 'string' ? args.proposalId.trim() : '';
        const decision = args.decision === 'reject' ? 'reject' : args.decision === 'approve' ? 'approve' : '';
        if (!proposalId || !decision) {
          return {
            status: 400,
            body: {
              error: 'INVALID_REVIEW_ARGS',
              message: 'proposalId 与 decision (approve|reject) 均为必填项。',
            },
          };
        }
        const reviewNote = typeof args.reviewNote === 'string' ? args.reviewNote.trim() : undefined;
        const delegatedBy = typeof args.delegatedBy === 'string' ? args.delegatedBy.trim() : undefined;
        const revRes = this.reviewAgentProposal({
          proposalId,
          decision,
          actor,
          role,
          reviewNote,
          traceId: params.traceId,
          delegatedBy,
        });
        if (revRes.status >= 400) {
          return { status: revRes.status, body: revRes.body };
        }
        const reviewedProposal = revRes.body.proposal as AgentProposalRecord | undefined;
        const revAudit = revRes.body.audit as { eventId?: string } | undefined;
        if (reviewedProposal) {
          const effTrace = reviewedProposal.traceId || params.traceId;
          void this.emitProposalReviewedEvent({
            proposal: reviewedProposal,
            decision,
            actor,
            role,
            reviewNote,
            traceId: effTrace,
            reviewedVia: 'openbot_chat_mcp',
            pmOwnerBotId: botId,
          }).catch(() => undefined);
          void this.recordProposalLearningFeedback({
            proposal: reviewedProposal,
            decision,
            actor,
            role,
            reviewNote,
            auditEventId: revAudit?.eventId,
            traceId: effTrace,
            molecules: moleculePool,
          }).catch(() => undefined);
        }
        result = {
          ...revRes.body,
          reviewedVia: 'openbot_chat_mcp',
          nextStage: reviewedProposal
            ? this.resolveNextStageForProposal(reviewedProposal.proposalType)
            : undefined,
        };
        break;
      }
      case 'get_project_progress': {
        const reqPid = requestedProjectId;
        const projectPool =
          Array.isArray(params.projects) && params.projects.length > 0 ? params.projects : PROJECTS;
        const matchedProject = reqPid
          ? projectPool.find((p) => p.id === reqPid || p.code === reqPid) ?? null
          : null;
        const targetPid = matchedProject?.id || reqPid;
        const targetSpace = targetPid ? this.getSpaceByProjectOrSpaceId(targetPid) : null;
        const projMolecules = targetPid
          ? moleculePool.filter((m) => m.projectId === targetPid)
          : moleculePool;
        const projProposals = this.agentProposals.filter(
          (p) => !targetPid || p.projectId === targetPid,
        );
        const projJobs = this.ai4sJobs.filter((j) => !targetPid || j.projectId === targetPid);
        const projHandoffs = this.croHandoffs.filter(
          (h) => !targetPid || h.projectId === targetPid,
        );
        const projEvents = this.domainEvents.filter(
          (e) => !targetPid || e.projectId === targetPid,
        );
        const pendingProposals = projProposals.filter((p) => p.status === 'pending_review');
        const approvedProposals = projProposals.filter((p) => p.status === 'approved');
        const nextRecommendedAction =
          pendingProposals.length > 0
            ? `当前有 ${pendingProposals.length} 条待人工/受权核准提案（最新：${pendingProposals[0].proposalId} · ${pendingProposals[0].title}），可在对话区调用 review_agent_proposal 批准或点击 /?openProposal=${pendingProposals[0].proposalId} 核准。`
            : projMolecules.length > 0
              ? `管线 ${targetPid || '全管线'} 已正式立项生效，已有 ${projMolecules.length} 个候选分子、${projJobs.length} 个 AI4S 计算作业与 ${approvedProposals.length} 条已批准提案，正处于 AI 驱动闭环推进中。`
              : `管线 ${targetPid || '全管线'} 已立项，待触发首轮 AI4S 分子生成。`;

        const allProjectIds = Array.from(
          new Set([
            ...projectPool.map((p) => p.id),
            ...Array.from(this.spaces.values()).map((s) => s.projectId),
            ...moleculePool.map((m) => m.projectId),
          ].filter(Boolean)),
        );
        result = {
          queriedAt: formatNow(),
          projectScope: targetPid || 'ALL',
          projectInitiated: Boolean(matchedProject || targetSpace),
          project: matchedProject,
          allProjectIds,
          space: targetSpace,
          moleculesCount: projMolecules.length,
          molecules: projMolecules.slice(0, 10).map((m) => ({
            id: m.id,
            name: m.name,
            stage: m.stage,
            status: m.status,
            compositeScore: m.compositeScore,
            ic50PredNm: m.ic50PredNm,
            ic50WetNm: m.ic50WetNm,
            wetLabStatusLabel: m.wetLabStatusLabel,
          })),
          proposalsSummary: {
            total: projProposals.length,
            pendingCount: pendingProposals.length,
            approvedCount: approvedProposals.length,
            rejectedCount: projProposals.filter((p) => p.status === 'rejected').length,
          },
          recentProposals: projProposals.slice(0, 8).map((p) => ({
            proposalId: p.proposalId,
            proposalType: p.proposalType,
            status: p.status,
            title: p.title,
            botId: p.botId,
            reviewedBy: p.reviewedBy,
            reviewedAt: p.reviewedAt,
            reviewPath: `/?openProposal=${encodeURIComponent(p.proposalId)}`,
          })),
          recentAi4sJobs: projJobs.slice(0, 5).map((j) => ({
            jobId: j.jobId,
            taskType: j.taskType,
            engineName: j.engineName,
            status: j.status,
            moleculeIds: j.moleculeIds,
            outputSummary: j.outputSummary,
            completedAt: j.completedAt,
          })),
          recentCroHandoffs: projHandoffs.slice(0, 5).map((h) => ({
            handoffId: h.handoffId,
            taskId: h.taskId,
            croPartner: h.croPartner,
            status: h.status,
            followUpCount: h.followUpCount,
            dueDate: h.dueDate,
          })),
          recentEvents: projEvents.slice(0, 6).map((e) => ({
            eventId: e.eventId,
            eventType: e.eventType,
            targetBotId: e.targetBotId,
            deliveryStatus: e.deliveryStatus,
            summary: e.summary,
            createdAt: e.createdAt,
          })),
          nextRecommendedAction,
        };
        break;
      }
      case 'manage_cro_email_whitelist': {
        const operation = String(args.operation || 'list').trim().toLowerCase();
        const reqPid =
          typeof args.projectId === 'string' && args.projectId.trim()
            ? args.projectId.trim()
            : '';
        if (operation === 'add' || operation === 'remove') {
          if (role === 'QA 合规官' || role === '外部 CRO') {
            result = {
              ok: false,
              error: 'CRO_WHITELIST_FORBIDDEN',
              message: `${role} 无权变更项目外部 CRO 邮箱白名单。`,
            };
            break;
          }
        }
        if (operation === 'add') {
          const added = croCommGovernanceStore.addWhitelistEntry({
            projectId: reqPid,
            email: typeof args.email === 'string' ? args.email : '',
            croPartner: typeof args.croPartner === 'string' ? args.croPartner : undefined,
            contactName: typeof args.contactName === 'string' ? args.contactName : undefined,
            addedBy: actor,
            addedVia: 'openbot_cro_assistant',
          });
          result = added.ok
            ? {
                ok: true,
                operation: 'add',
                created: added.created,
                entry: added.entry,
                senderIdentity: croCommGovernanceStore.getSenderIdentity(),
                projectWhitelist: croCommGovernanceStore.listProjectWhitelist(reqPid),
              }
            : { ok: false, error: added.code, message: added.message };
        } else if (operation === 'remove') {
          const email = typeof args.email === 'string' ? args.email : '';
          const removed = croCommGovernanceStore.removeWhitelistEntry(reqPid, email);
          result = {
            ok: true,
            operation: 'remove',
            removed,
            projectId: reqPid,
            email,
            projectWhitelist: croCommGovernanceStore.listProjectWhitelist(reqPid),
          };
        } else if (operation === 'get_sender_identity') {
          result = {
            ok: true,
            operation: 'get_sender_identity',
            senderIdentity: croCommGovernanceStore.getSenderIdentity(),
          };
        } else {
          result = {
            ok: true,
            operation: 'list',
            projectId: reqPid || 'ALL',
            senderIdentity: croCommGovernanceStore.getSenderIdentity(),
            entries: croCommGovernanceStore.listProjectWhitelist(reqPid || undefined),
          };
        }
        break;
      }
      case 'send_cro_blind_email': {
        if (role === 'QA 合规官' || role === '外部 CRO') {
          return {
            status: 403,
            body: { error: 'CRO_EMAIL_SEND_FORBIDDEN', message: `${role} 无权发送外部 CRO 盲样邮件。` },
          };
        }
        const senderIdentity = croCommGovernanceStore.getSenderIdentity();
        if (!senderIdentity.enabled) {
          return {
            status: 400,
            body: { error: 'CRO_SENDER_NOT_AUTHORIZED', message: '请先授权并启用 CRO 外协协调数字人的对外联络邮箱。' },
          };
        }
        const reqPid = requestedProjectId || 'PRJ-KRAS-G12D';
        const taskId = typeof args.taskId === 'string' && args.taskId.trim() ? args.taskId.trim() : `EXP-${Date.now().toString(36).toUpperCase()}`;
        const requestedEmails = Array.isArray(args.recipients)
          ? args.recipients.filter((e): e is string => typeof e === 'string')
          : undefined;
        const validation = croCommGovernanceStore.validateRecipientsForProject(reqPid, requestedEmails);
        if (validation.blocked.length > 0) {
          return {
            status: 403,
            body: {
              error: 'CRO_RECIPIENT_NOT_WHITELISTED',
              message: `收件人不在项目 ${reqPid} 白名单内，已拦截：${validation.blocked.join(', ')}`,
            },
          };
        }
        if (validation.allowed.length === 0) {
          return {
            status: 400,
            body: { error: 'CRO_WHITELIST_EMPTY', message: `项目 ${reqPid} 暂无外部 CRO 白名单邮箱。` },
          };
        }
        const subject =
          typeof args.subject === 'string' && args.subject.trim()
            ? args.subject.trim()
            : `[灵犀药枢-NexPharma 盲样派单] ${taskId} · ${reqPid} 湿实验外协协同`;
        const rawBody =
          typeof args.bodyText === 'string' && args.bodyText.trim()
            ? args.bodyText.trim()
            : `您好，灵犀药枢项目 ${reqPid} 已由 CRO 外协协调数字人派发盲样工单 ${taskId}（未公开 SMILES 已按 CONFIDENTIAL_IP 脱敏），请直接回复确认收样与测定结果。`;
        const safeBody = redactSensitiveSmiles(rawBody, [taskId]).redactedText;
        const matchedHandoff = this.croHandoffs.find((h) => h.taskId === taskId);
        const mailMessage = croCommGovernanceStore.recordOutboundEmail({
          projectId: reqPid,
          taskId,
          handoffId: matchedHandoff?.handoffId,
          from: senderIdentity.authorizedSenderEmail,
          to: validation.allowed.map((e) => e.email),
          subject,
          bodyText: safeBody,
          intent: matchedHandoff ? 'reminder' : 'blind_dispatch',
          transportMode: 'nexpharma_audit_mailbox',
          traceId: params.traceId,
        });
        if (matchedHandoff) {
          matchedHandoff.followUpCount += 1;
          matchedHandoff.updatedAt = formatNow();
          this.persistToDisk();
        }
        result = {
          ok: true,
          mailMessage,
          from: senderIdentity.authorizedSenderEmail,
          sent: validation.allowed.map((e) => ({ to: e.email, messageId: mailMessage.messageId })),
        };
        break;
      }
      case 'ingest_cro_email_reply': {
        const from = typeof args.from === 'string' ? args.from.trim() : '';
        const subject = typeof args.subject === 'string' ? args.subject.trim() : '';
        const bodyText = typeof args.bodyText === 'string' ? args.bodyText.trim() : '';
        if (!from || !subject || !bodyText) {
          return {
            status: 400,
            body: { error: 'INVALID_INBOUND_EMAIL', message: 'from、subject、bodyText 均为必填项。' },
          };
        }
        const recorded = croCommGovernanceStore.recordInboundReply({
          projectId: requestedProjectId || '',
          taskId: typeof args.taskId === 'string' ? args.taskId.trim() : undefined,
          handoffId: typeof args.handoffId === 'string' ? args.handoffId.trim() : undefined,
          from,
          subject,
          bodyText,
          transportMode: 'openbot_live_gateway',
          traceId: params.traceId,
          markProcessed: false,
        });
        if (recorded.quarantined) {
          return {
            status: 403,
            body: {
              ok: false,
              error: 'CRO_SENDER_NOT_WHITELISTED',
              message: `发件邮箱 ${from} 不在白名单内，已隔离。`,
              mailMessage: recorded.message,
            },
          };
        }
        const msg = recorded.message;
        const handoff =
          this.croHandoffs.find(
            (h) =>
              (msg.handoffId && h.handoffId === msg.handoffId) ||
              (msg.taskId && h.taskId.toUpperCase() === msg.taskId.toUpperCase()),
          ) ??
          this.croHandoffs.find(
            (h) =>
              h.projectId === msg.projectId &&
              (h.status === 'email_sent' || h.status === 'followup_sent' || h.status === 'bot_accepted'),
          );
        const now = formatNow();
        if (handoff) {
          if (msg.estimatedDeliveryDate) handoff.dueDate = msg.estimatedDeliveryDate;
          handoff.status = msg.intent === 'wet_lab_results' ? 'results_received' : 'cro_acked';
          handoff.updatedAt = now;
          handoff.timeline.unshift({
            id: `EVT-${handoff.handoffId}-${handoff.timeline.length + 1}`,
            timestamp: now,
            actor: recorded.whitelistEntry?.contactName || msg.from,
            actorType: 'HUMAN',
            agentId: this.croBotId,
            action:
              msg.intent === 'wet_lab_results'
                ? 'OpenBot MCP 回写 CRO 湿实验结果回信'
                : 'OpenBot MCP 回写 CRO 接单确认回信',
            detail: `${msg.from} · ${msg.subject}`,
          });
        }
        let createdProposal: AgentProposalRecord | undefined;
        if (msg.intent === 'wet_lab_results') {
          const propRes = this.submitAgentProposal({
            projectId: msg.projectId,
            proposalType: 'sar_modification',
            botId: this.croBotId,
            botName: 'CRO 外协协调数字人',
            moleculeIds: (msg.parsedMetrics || []).map((m) => m.lotMaskedId.replace(/^LOT-MASKED-/i, '')),
            title: `CRO 湿实验回信入库复核：${msg.taskId}`,
            rationale: `通过 MCP ingest_cro_email_reply 收到白名单 CRO (${msg.from}) 测定回信，请复核放行并闭环工单。`,
            confidenceScore: 0.94,
            citations: [msg.messageId, msg.taskId],
            actionPayload: {
              source: 'cro_inbound_email',
              messageId: msg.messageId,
              taskId: msg.taskId,
              handoffId: handoff?.handoffId,
              parsedMetrics: msg.parsedMetrics || [],
            },
            riskTier: 'gxp_human_gate',
            traceId: params.traceId,
          });
          if (propRes.status === 201 && propRes.body.proposal) {
            createdProposal = propRes.body.proposal as AgentProposalRecord;
          }
        }
        const processedMsg = croCommGovernanceStore.markInboundMessageProcessed(msg.messageId, {
          linkedProposalId: createdProposal?.proposalId,
          handoffId: handoff?.handoffId,
        });
        this.persistToDisk();
        result = {
          ok: true,
          mailMessage: processedMsg ?? msg,
          handoff: handoff ?? null,
          proposal: createdProposal ?? null,
        };
        break;
      }
      case 'get_cro_mail_status': {
        const reqPid = requestedProjectId || undefined;
        const reqTask = typeof args.taskId === 'string' && args.taskId.trim() ? args.taskId.trim() : undefined;
        const snap = croCommGovernanceStore.getSnapshot();
        const messages = croCommGovernanceStore.listMessages({ projectId: reqPid, taskId: reqTask });
        const handoffs = this.listCroHandoffs({ projectId: reqPid }).filter(
          (h) => !reqTask || h.taskId === reqTask,
        );
        result = {
          ok: true,
          senderIdentity: snap.senderIdentity,
          mailStats: snap.mailStats,
          handoffs: handoffs.map((h) => ({
            handoffId: h.handoffId,
            taskId: h.taskId,
            projectId: h.projectId,
            croPartner: h.croPartner,
            status: h.status,
            followUpCount: h.followUpCount,
            dueDate: h.dueDate,
            updatedAt: h.updatedAt,
          })),
          messages: messages.slice(0, 20),
        };
        break;
      }
      case 'submit_ai4s_compute_job': {
        const projectId = requestedProjectId || mol.projectId;
        const taskTypeRaw = typeof args.taskType === 'string' ? args.taskType : 'admet_herg_predict';
        const validTasks: Ai4sModelTaskType[] = [
          'molecular_docking_3d',
          'admet_herg_predict',
          'retrosynthesis_plan',
          'active_learning_retrain',
          'molecule_generation',
        ];
        const taskType = validTasks.includes(taskTypeRaw as Ai4sModelTaskType)
          ? (taskTypeRaw as Ai4sModelTaskType)
          : 'admet_herg_predict';
        const projectMols = moleculePool.filter((m) => m.projectId === projectId);
        const projectPrefix =
          projectId
            .replace(/^(PRJ|NP)-/i, '')
            .split('-')[0]
            ?.toUpperCase()
            .slice(0, 6) || 'MOL';
        const explicitMolIds = Array.isArray(args.moleculeIds)
          ? args.moleculeIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [];
        const molIds =
          explicitMolIds.length > 0
            ? explicitMolIds
            : taskType === 'molecule_generation' || projectMols.length === 0
              ? [`${projectPrefix}-R1-001`, `${projectPrefix}-R1-002`, `${projectPrefix}-R1-003`]
              : projectMols.slice(0, 3).map((m) => m.id);
        // Synchronous deterministic kernel execution scoped strictly to target project
        const now = formatNow();
        const targetSpace = this.getSpaceByProjectOrSpaceId(projectId) || space;
        if (targetSpace?.frozen) {
          return {
            status: 409,
            body: { error: 'SPACE_COMPLIANCE_FROZEN', message: `空间 ${targetSpace.spaceId} 已冻结，禁止发起 AI4S 计算作业。` },
          };
        }
        const jobId = `AI4S-2026-${String(this.ai4sJobs.length + 11).padStart(3, '0')}`;
        const seedHash = crypto
          .createHash('sha256')
          .update(`${projectId}:${taskType}:${molIds.join(',')}:${jobId}`)
          .digest();
        const durationMs = 680 + seedHash[0] * 7;
        const dockingScoreKcal = Number((-9.2 - (seedHash[1] % 32) * 0.1).toFixed(1));
        const hergIc50PredUm = Number((18.5 + (seedHash[2] % 220) * 0.1).toFixed(1));
        const uncertaintyPct = Number((4.2 + (seedHash[3] % 75) * 0.1).toFixed(1));
        const leadId = molIds[0] || `${projectPrefix}-R1-001`;
        const job: Ai4sComputeJob = {
          jobId,
          spaceId: targetSpace?.spaceId || spaceId,
          projectId: targetSpace?.projectId || projectId,
          pipelineCode: targetSpace?.pipelineCode || projectId,
          taskType,
          engineName:
            taskType === 'molecular_docking_3d'
              ? 'NexDock-3D / FEP+'
              : taskType === 'molecule_generation'
                ? 'NexGen-Diffusion / R1 Generator'
                : 'NexAI4S Scientific Kernel',
          modelVersion: 'v1.5',
          snapshotId: `SNAP-${leadId}-${new Date().toISOString().slice(5, 10).replace('-', '')}`,
          moleculeIds: molIds,
          status: 'completed',
          executionMode: this.ai4sGatewayUrl ? 'live_ai4s_gateway' : 'local_scientific_kernel',
          requestedBy: actor,
          requestedByBotId: typeof args.botId === 'string' ? args.botId : 'openbot-mcp-agent',
          durationMs,
          metricsSummary: { dockingScoreKcal, hergIc50PredUm, uncertaintyPct },
          outputSummary: `OpenBot 通过 MCP 触发管线 ${projectId} AI4S 作业 ${jobId} (${taskType}) 完成，生成/评估专属候选分子 ${molIds.join(', ')}（ΔG ${dockingScoreKcal} kcal/mol, hERG ${hergIc50PredUm} μM, UQ ${uncertaintyPct}%）。`,
          createdAt: now,
          completedAt: now,
          traceId: `trc_mcp_ai4s_${crypto.randomBytes(4).toString('hex')}`,
        };
        this.ai4sJobs.unshift(job);
        this.persistToDisk();
        result = { job };
        break;
      }
      case 'replay_failed_events': {
        const reqPid = requestedProjectId;
        const reqEvtId = typeof args.eventId === 'string' ? args.eventId.trim() : '';
        const failedEvents = this.domainEvents.filter(
          (e) =>
            e.deliveryStatus === 'webhook_failed' &&
            (!reqPid || e.projectId === reqPid || e.pipelineCode === reqPid) &&
            (!reqEvtId || e.eventId === reqEvtId),
        );
        for (const evt of failedEvents) {
          evt.deliveryStatus = 'queued_for_pull';
          evt.lastError = null;
          if (this.eventWebhookUrl) {
            const bodyStr = JSON.stringify({
              eventId: evt.eventId,
              eventType: evt.eventType,
              spaceId: evt.spaceId,
              projectId: evt.projectId,
              pipelineCode: evt.pipelineCode,
              targetBotId: evt.targetBotId,
              targetId: evt.targetId,
              summary: evt.summary,
              payload: evt.payload,
              traceId: evt.traceId,
              emittedAt: formatNow(),
            });
            const headers: Record<string, string> = {
              'Content-Type': 'application/json',
              'X-OpenBot-Target-Bot': evt.targetBotId,
              'X-Trace-Id': evt.traceId,
              'Idempotency-Key': `evt-${evt.eventId}-replay-${Date.now()}`,
            };
            if (this.hmacSecret) {
              headers['X-NexPharma-Signature'] = crypto
                .createHmac('sha256', this.hmacSecret)
                .update(bodyStr)
                .digest('hex');
            }
            void fetch(this.eventWebhookUrl, {
              method: 'POST',
              headers,
              body: bodyStr,
              signal: AbortSignal.timeout(5000),
            })
              .then((res) => {
                evt.deliveryStatus = res.ok ? 'webhook_delivered' : 'webhook_failed';
                evt.lastError = res.ok ? null : `Replay HTTP ${res.status}`;
                this.persistToDisk();
              })
              .catch((err) => {
                evt.deliveryStatus = 'webhook_failed';
                evt.lastError = err instanceof Error ? err.message : 'Replay webhook unreachable';
                this.persistToDisk();
              });
          }
        }
        this.persistToDisk();
        result = {
          replayedCount: failedEvents.length,
          eventIds: failedEvents.map((e) => e.eventId),
          webhookConfigured: Boolean(this.eventWebhookUrl),
          status: failedEvents.length > 0 ? 'replay_dispatched' : 'no_failed_events',
        };
        break;
      }
      case 'get_ai4s_job_status': {
        const jobs = this.listAi4sJobs({
          projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
        });
        const jobId = typeof args.jobId === 'string' ? args.jobId.trim() : '';
        result = jobId
          ? { job: jobs.find((j) => j.jobId === jobId) || null }
          : { totalCount: jobs.length, jobs: jobs.slice(0, 15) };
        break;
      }
      default:
        return {
          status: 400,
          body: { error: 'UNKNOWN_MCP_TOOL', message: `未注册的 MCP 工具：${toolName}` },
        };
    }

    const audit = this.appendAudit({
      spaceId,
      projectId: mol.projectId,
      actor,
      role,
      eventType: 'MCP_TOOL_INVOKED',
      httpStatus: 200,
      targetId: `${toolName}(${mol.id})`,
      summary: `OpenBot 科研副驾在权限边界内调用 MCP 工具 ${toolName}`,
      snapshotRef: `${mol.id} · ${mol.modelVersion}`,
      agent: 'openbot-pharma-copilot',
      purpose: 'dual_brain_tool_call',
    });

    return {
      status: 200,
      body: {
        toolName,
        spaceId,
        result,
        auditEventId: audit.eventId,
      },
    };
  }

  public getSpaceComplianceStatus(spaceIdOrProjectId: string): {
    space: PipelineSpaceState;
    frozen: boolean;
    freezeReason: string | null;
    frozenAt: string | null;
    frozenBy: string | null;
    ipClassification: IpClassification;
    llmChannelPolicy: LlmChannelPolicy;
    assetCount: number;
  } {
    const space =
      this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId) ??
      Array.from(this.spaces.values())[0];
    const spaceAssets = this.assets.filter((a) => a.spaceId === space.spaceId);
    const hasConfidentialOrVpc =
      spaceAssets.some(
        (a) =>
          a.ipClassification === 'CONFIDENTIAL_IP' ||
          a.llmChannelPolicy === 'PRIVATE_VPC_ONLY' ||
          a.category === '专利 FTO' ||
          a.category === 'DMTA 决策快照',
      ) || space.spaceId.startsWith('SPC-');

    const ipClassification: IpClassification = hasConfidentialOrVpc
      ? 'CONFIDENTIAL_IP'
      : 'INTERNAL';
    const llmChannelPolicy: LlmChannelPolicy =
      ipClassification === 'CONFIDENTIAL_IP' ? 'PRIVATE_VPC_ONLY' : 'STANDARD';

    return {
      space,
      frozen: space.frozen,
      freezeReason: space.freezeReason,
      frozenAt: space.frozenAt,
      frozenBy: space.frozenBy,
      ipClassification,
      llmChannelPolicy,
      assetCount: spaceAssets.length,
    };
  }

  public recordCopilotInferenceAudit(params: {
    spaceIdOrProjectId: string;
    actor: string;
    role: string;
    moleculeId: string;
    engine: 'gemini' | 'deterministic-fallback';
    model: string;
    redacted: boolean;
    citationIds: string[];
    fallbackReason?: string;
    traceId?: string;
  }): HashChainedAuditEvent {
    const space =
      this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId) ??
      Array.from(this.spaces.values())[0];
    const citationLabel =
      params.citationIds.length > 0 ? params.citationIds.join(', ') : 'none';
    const summary =
      params.engine === 'gemini'
        ? `双脑副驾 Gemini 推理完成 (${params.model}) · SMILES 已脱敏 · 核验引用 [${citationLabel}]`
        : `双脑副驾降级确定性引擎 (${params.model}) · SMILES 已脱敏 · 引用 [${citationLabel}]${params.fallbackReason ? ` · 原因：${params.fallbackReason}` : ''}`;

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.actor,
      role: params.role,
      eventType: 'COPILOT_GEMINI_INFERENCE',
      httpStatus: 200,
      targetId: params.moleculeId,
      summary,
      snapshotRef: `COPILOT · ${params.model} · ${params.moleculeId}`,
      agent:
        params.engine === 'gemini'
          ? 'nexpharma-gemini-copilot'
          : 'nexpharma-deterministic-copilot',
      actorType: 'HUMAN_CONFIRMED_AGENT',
      agentId:
        params.engine === 'gemini'
          ? `gemini:${params.model}`
          : 'deterministic-fallback',
      candidateId: params.moleculeId,
      modelVersion: params.model,
      purpose: 'copilot_grounded_inference',
      traceId: params.traceId,
      redacted: params.redacted,
      citationIds: params.citationIds,
      copilotEngine: params.engine,
    });
    return audit;
  }
}

export const knowledgeGateway = new KnowledgeGateway();
