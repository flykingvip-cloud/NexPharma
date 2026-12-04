export type GatewayMode = 'simulation' | 'live';

export interface OpenBotIdentity {
  actor: string;
  role: '药物化学' | '计算化学' | '药理' | '毒理' | '项目负责人' | 'QA 合规官';
  tenantId: string;
  industryModule: 'pharma_rd';
  readOnlyQa?: boolean;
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
    | 'COMPLIANCE_COSIGN_APPROVED'
    | 'MCP_TOOL_INVOKED';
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
    actor: string;
    agent: string;
    purpose: string;
    request_id: string;
    policy_decision: 'ALLOW' | 'DENY_FROZEN_409' | 'DENY_AUTH_403';
  };
}

export interface GatewayStatusResponse {
  mode: GatewayMode;
  liveConfigured: boolean;
  hmacConfigured?: boolean;
  mcpAuthConfigured?: boolean;
  corsAllowedOriginsCount?: number;
  tenantId: string;
  openBotModule: string;
  protocolVersion: string;
  spaces: PipelineSpaceState[];
  chainValid: boolean;
  auditCount: number;
}

export interface IntegrationProbeResult {
  ok: boolean;
  mode: GatewayMode;
  liveConfigured: boolean;
  hmacConfigured: boolean;
  mcpAuthConfigured: boolean;
  corsAllowedOriginsCount: number;
  targetHost: string | null;
  httpStatus: number | null;
  latencyMs: number;
  upstreamSpacesCount: number | null;
  checkedAt: string;
  message: string;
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
  space: PipelineSpaceState | null;
  chainValid: boolean;
  securitySummary: {
    totalAuditEvents: number;
    governedAssetCount: number;
    blocked409Count: number;
    blocked403Count: number;
    citationVerifyCount: number;
  };
  assets: Array<{
    docId: string;
    version: string;
    category: string;
    title: string;
    uri: string;
    sha256: string;
    snapshotRef: string;
    createdAt: string;
  }>;
  auditEvents: HashChainedAuditEvent[];
  bundleSha256: string;
}

function buildIdentityHeaders(identity: OpenBotIdentity): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Requested-With': 'NexPharma-UI',
    'X-KB-Actor': encodeURIComponent(identity.actor),
    'X-OpenBot-Role': encodeURIComponent(identity.role),
  };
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

  async searchKnowledge(
    identity: OpenBotIdentity,
    params: { spaceId: string; query: string; moleculeId?: string },
  ): Promise<{ spaceId: string; pipelineCode: string; total: number; hits: KnowledgeAssetHit[] }> {
    const res = await fetch('/api/knowledge/v2/retrieval/search', {
      method: 'POST',
      headers: buildIdentityHeaders(identity),
      body: JSON.stringify(params),
    });
    if (!res.ok) throw new Error('知识检索失败');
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
    if (!res.ok) throw new Error('引用核验失败');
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
    },
  ): Promise<IngestResult> {
    const res = await fetch('/api/knowledge/v2/assets', {
      method: 'POST',
      headers: buildIdentityHeaders(identity),
      body: JSON.stringify(params),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 403) {
      return {
        ok: false,
        status: 403,
        sodBlocked: true,
        error: body.error || 'SOD_READ_ONLY_QA',
        message: body.message || '只读 QA 角色禁止执行业务写入操作。',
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

  async listAssets(spaceId: string): Promise<{ assets: KnowledgeAssetHit[] }> {
    const res = await fetch(`/api/knowledge/v2/assets?spaceId=${encodeURIComponent(spaceId)}`);
    if (!res.ok) throw new Error('加载受控知识资产失败');
    return res.json();
  },

  async freezeSpace(
    identity: OpenBotIdentity,
    spaceId: string,
    reason: string,
  ): Promise<{ ok: boolean; space?: PipelineSpaceState; audit?: HashChainedAuditEvent; message?: string }> {
    const res = await fetch(`/api/knowledge/v2/spaces/${encodeURIComponent(spaceId)}/freeze`, {
      method: 'POST',
      headers: buildIdentityHeaders(identity),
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
      headers: buildIdentityHeaders(identity),
      body: JSON.stringify({ reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, message: body.message || '解除冻结失败' };
    return { ok: true, space: body.space, audit: body.audit };
  },

  async listAuditEvents(
    spaceId?: string,
  ): Promise<{ chainValid: boolean; totalCount: number; events: HashChainedAuditEvent[] }> {
    const q = spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : '';
    const res = await fetch(`/api/knowledge/v2/audit/events${q}`);
    if (!res.ok) throw new Error('加载审计链失败');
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
      headers: buildIdentityHeaders(identity),
      body: JSON.stringify({ toolName, args }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'MCP 工具调用失败');
    }
    return res.json();
  },

  async exportComplianceBundle(spaceId?: string): Promise<ComplianceAuditBundle> {
    const q = spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : '';
    const res = await fetch(`/api/knowledge/v2/audit/export${q}`);
    if (!res.ok) throw new Error('导出 GxP 合规核查包失败');
    return res.json();
  },

  async getWorkbenchState<T>(): Promise<T> {
    const res = await fetch('/api/nexpharma/state');
    if (!res.ok) throw new Error('加载持久化工作台状态失败');
    return res.json();
  },

  async saveWorkbenchState<T>(identity: OpenBotIdentity, patch: T): Promise<void> {
    await fetch('/api/nexpharma/state', {
      method: 'PUT',
      headers: buildIdentityHeaders(identity),
      body: JSON.stringify(patch),
    });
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
      headers: buildIdentityHeaders(identity),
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
