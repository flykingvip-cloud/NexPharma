import type {
  HashChainedAuditEvent,
  KnowledgeAssetRecord,
  PipelineSpaceState,
} from './knowledgeGateway.ts';

type UnknownRecord = Record<string, unknown>;

function asRecord(val: unknown): UnknownRecord {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as UnknownRecord) : {};
}

function pickStr(obj: UnknownRecord, keys: string[], fallback = ''): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string') return v;
  }
  return fallback;
}

function pickNullableStr(obj: UnknownRecord, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string') return v;
    if (v === null) return null;
  }
  return null;
}

function pickNum(obj: UnknownRecord, keys: string[], fallback = 0): number {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return fallback;
}

function pickBool(obj: UnknownRecord, keys: string[], fallback = false): boolean {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'boolean') return v;
  }
  return fallback;
}

function pickStrArray(obj: UnknownRecord, keys: string[]): string[] {
  for (const k of keys) {
    const v = obj[k];
    if (Array.isArray(v)) {
      return v.filter((item): item is string => typeof item === 'string');
    }
  }
  return [];
}

export function normalizeSpaceRecord(raw: unknown): PipelineSpaceState {
  const obj = asRecord(raw);
  const spaceId = pickStr(obj, ['spaceId', 'space_id', 'id'], 'SPC-UNKNOWN');
  const pipelineCode = pickStr(
    obj,
    ['pipelineCode', 'pipeline_code', 'projectId', 'project_id'],
    spaceId.replace(/^SPC-/, 'PRJ-'),
  );
  return {
    spaceId,
    projectId: pickStr(obj, ['projectId', 'project_id'], pipelineCode),
    pipelineCode,
    name: pickStr(obj, ['name', 'title'], spaceId),
    indication: pickStr(obj, ['indication', 'therapeutic_area'], '未标注适应症'),
    rdStage: pickStr(obj, ['rdStage', 'rd_stage', 'stage'], 'Lead Optimization'),
    kbIds: pickStrArray(obj, ['kbIds', 'kb_ids']),
    frozen: pickBool(obj, ['frozen', 'is_frozen', 'compliance_frozen'], false),
    freezeReason: pickNullableStr(obj, ['freezeReason', 'freeze_reason']),
    frozenAt: pickNullableStr(obj, ['frozenAt', 'frozen_at']),
    frozenBy: pickNullableStr(obj, ['frozenBy', 'frozen_by']),
    assetCount: pickNum(obj, ['assetCount', 'asset_count'], 0),
  };
}

export function normalizeSpacesPayload(raw: unknown): { spaces: PipelineSpaceState[] } {
  if (Array.isArray(raw)) {
    return { spaces: raw.map(normalizeSpaceRecord) };
  }
  const obj = asRecord(raw);
  const list = Array.isArray(obj.spaces)
    ? obj.spaces
    : Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.data)
        ? obj.data
        : [];
  return { spaces: list.map(normalizeSpaceRecord) };
}

export function normalizeAssetHit(
  raw: unknown,
  fallbackSpaceId = '',
): KnowledgeAssetRecord & { relevanceScore?: number } {
  const obj = asRecord(raw);
  const meta = asRecord(obj.metadata);
  const fullText = pickStr(obj, ['fullText', 'full_text', 'content', 'text', 'snippet'], '');
  const excerpt = pickStr(
    obj,
    ['excerpt', 'snippet', 'summary'],
    fullText.length > 160 ? `${fullText.slice(0, 160)}…` : fullText,
  );
  const spaceId = pickStr(obj, ['spaceId', 'space_id'], fallbackSpaceId);
  const docId = pickStr(obj, ['docId', 'doc_id', 'asset_id', 'id'], 'DOC-LIVE');
  const version = pickStr(obj, ['version', 'doc_version'], 'v1.0');
  const chunkId = pickStr(obj, ['chunkId', 'chunk_id'], 'chunk-01');
  const rawCategory = pickStr(
    obj,
    ['category'],
    pickStr(meta, ['category'], 'DMTA 决策快照'),
  ) as KnowledgeAssetRecord['category'];

  const relevance =
    typeof obj.relevanceScore === 'number'
      ? obj.relevanceScore
      : typeof obj.relevance_score === 'number'
        ? obj.relevance_score
        : typeof obj.score === 'number'
          ? obj.score
          : undefined;

  return {
    docId,
    spaceId,
    projectId: pickStr(obj, ['projectId', 'project_id'], spaceId.replace(/^SPC-/, 'PRJ-')),
    kbId: pickStr(obj, ['kbId', 'kb_id'], 'KB-LIVE'),
    version,
    category: rawCategory,
    title: pickStr(obj, ['title', 'name'], docId),
    moleculeIds:
      pickStrArray(obj, ['moleculeIds', 'molecule_ids']).length > 0
        ? pickStrArray(obj, ['moleculeIds', 'molecule_ids'])
        : pickStrArray(meta, ['moleculeIds', 'molecule_ids']),
    snapshotRef: pickStr(obj, ['snapshotRef', 'snapshot_ref'], pickStr(meta, ['snapshotRef', 'snapshot_ref'], 'SNAP-LIVE')),
    author: pickStr(obj, ['author', 'actor', 'created_by'], 'KnowledgeOS'),
    createdAt: pickStr(obj, ['createdAt', 'created_at', 'updated_at'], ''),
    excerpt,
    fullText: fullText || excerpt,
    chunkId,
    sha256: pickStr(obj, ['sha256', 'content_sha256', 'checksum'], ''),
    uri: pickStr(
      obj,
      ['uri', 'canonical_uri'],
      `kb://live/${spaceId}/${docId}@${version}#${chunkId}`,
    ),
    ...(relevance !== undefined ? { relevanceScore: relevance } : {}),
  };
}

export function normalizeSearchPayload(raw: unknown, fallbackSpaceId: string) {
  const obj = asRecord(raw);
  const list = Array.isArray(obj.hits)
    ? obj.hits
    : Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.results)
        ? obj.results
        : [];
  const spaceId = pickStr(obj, ['spaceId', 'space_id'], fallbackSpaceId);
  const hits = list.map((item) => normalizeAssetHit(item, spaceId));
  return {
    spaceId,
    pipelineCode: pickStr(obj, ['pipelineCode', 'pipeline_code'], spaceId.replace(/^SPC-/, 'PRJ-')),
    total: pickNum(obj, ['total', 'total_count'], hits.length),
    hits,
  };
}

export function normalizeAssetsPayload(raw: unknown, fallbackSpaceId = '') {
  const obj = asRecord(raw);
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.assets)
      ? obj.assets
      : Array.isArray(obj.items)
        ? obj.items
        : [];
  return {
    assets: list.map((item) => normalizeAssetHit(item, fallbackSpaceId)),
  };
}

export function normalizeCitationVerifyPayload(raw: unknown) {
  const obj = asRecord(raw);
  const verified = pickBool(obj, ['verified', 'valid', 'ok'], false);
  const statusRaw = pickStr(obj, ['status'], verified ? 'verified' : 'mismatch');
  const status: 'verified' | 'mismatch' | 'not_found' =
    statusRaw === 'verified' || statusRaw === 'mismatch' || statusRaw === 'not_found'
      ? statusRaw
      : verified
        ? 'verified'
        : 'mismatch';

  return {
    verified,
    status,
    canonicalUri: pickStr(obj, ['canonicalUri', 'canonical_uri', 'uri']) || undefined,
    sha256: pickStr(obj, ['sha256', 'content_sha256']) || undefined,
    sha256Match:
      typeof obj.sha256Match === 'boolean'
        ? obj.sha256Match
        : typeof obj.sha256_match === 'boolean'
          ? obj.sha256_match
          : verified,
    title: pickStr(obj, ['title']) || undefined,
    category: pickStr(obj, ['category']) || undefined,
    excerpt: pickStr(obj, ['excerpt', 'snippet']) || undefined,
    fullText: pickStr(obj, ['fullText', 'full_text', 'content']) || undefined,
    verifiedAt: pickStr(obj, ['verifiedAt', 'verified_at'], new Date().toISOString()),
    auditEventId: pickStr(obj, ['auditEventId', 'audit_event_id']) || undefined,
    message: pickStr(obj, ['message', 'detail']) || undefined,
  };
}

export function normalizeAuditEvent(raw: unknown): HashChainedAuditEvent {
  const obj = asRecord(raw);
  const trace = asRecord(obj.v21Trace ?? obj.v21_trace ?? obj.trace);
  const spaceId = pickStr(obj, ['spaceId', 'space_id'], pickStr(trace, ['space_id'], ''));
  const actor = pickStr(obj, ['actor'], pickStr(trace, ['actor'], 'unknown'));
  const rawDecision = pickStr(trace, ['policy_decision', 'policyDecision'], 'ALLOW');
  const policyDecision: 'ALLOW' | 'DENY_FROZEN_409' | 'DENY_AUTH_403' =
    rawDecision === 'DENY_FROZEN_409' || rawDecision === 'DENY_AUTH_403' ? rawDecision : 'ALLOW';

  return {
    eventId: pickStr(obj, ['eventId', 'event_id', 'id'], 'EVT-LIVE'),
    spaceId,
    projectId: pickStr(obj, ['projectId', 'project_id'], spaceId.replace(/^SPC-/, 'PRJ-')),
    actor,
    role: pickStr(obj, ['role', 'actor_role'], 'OpenBot SSO'),
    eventType: pickStr(obj, ['eventType', 'event_type'], 'ASSET_INGESTED') as HashChainedAuditEvent['eventType'],
    httpStatus: pickNum(obj, ['httpStatus', 'http_status', 'status_code'], 200),
    targetId: pickStr(obj, ['targetId', 'target_id', 'resource_id'], spaceId || 'SYSTEM'),
    summary: pickStr(obj, ['summary', 'message', 'detail'], ''),
    snapshotRef: pickStr(obj, ['snapshotRef', 'snapshot_ref'], ''),
    timestamp: pickStr(obj, ['timestamp', 'created_at'], ''),
    prevHash: pickStr(obj, ['prevHash', 'prev_hash'], ''),
    entryHash: pickStr(obj, ['entryHash', 'entry_hash', 'hash'], ''),
    v21Trace: {
      tenant_id: pickStr(trace, ['tenant_id', 'tenantId'], ''),
      space_id: pickStr(trace, ['space_id', 'spaceId'], spaceId),
      pipeline_code: pickStr(trace, ['pipeline_code', 'pipelineCode'], spaceId.replace(/^SPC-/, 'PRJ-')),
      ...(pickStr(trace, ['candidate_id', 'candidateId']) ? { candidate_id: pickStr(trace, ['candidate_id', 'candidateId']) } : {}),
      snap_id: pickStr(trace, ['snap_id', 'snapId'], pickStr(obj, ['snapshotRef', 'snapshot_ref'], '')),
      kb_snapshot_version: pickStr(trace, ['kb_snapshot_version', 'kbSnapshotVersion'], 'kb-v7.live'),
      ...(pickStr(trace, ['model_version', 'modelVersion']) ? { model_version: pickStr(trace, ['model_version', 'modelVersion']) } : {}),
      trace_id: pickStr(trace, ['trace_id', 'traceId'], pickStr(trace, ['request_id', 'requestId'], 'trc_live')),
      actor: pickStr(trace, ['actor'], actor),
      actor_type: (pickStr(trace, ['actor_type', 'actorType'], 'HUMAN') as HashChainedAuditEvent['v21Trace']['actor_type']),
      agent: pickStr(trace, ['agent'], 'nexpharma-workbench'),
      agent_id: pickStr(trace, ['agent_id', 'agentId'], pickStr(trace, ['agent'], 'nexpharma-workbench')),
      ...(pickStr(trace, ['signature_meaning', 'signatureMeaning'])
        ? { signature_meaning: pickStr(trace, ['signature_meaning', 'signatureMeaning']) }
        : {}),
      purpose: pickStr(trace, ['purpose'], 'pharma_rd_governance'),
      request_id: pickStr(trace, ['request_id', 'requestId'], ''),
      policy_decision: policyDecision,
      ...(pickStr(trace, ['security_event_schema', 'securityEventSchema']) === 'ks_v7_security_event'
        ? { security_event_schema: 'ks_v7_security_event' as const }
        : {}),
    },
  };
}

export function normalizeAuditEventsPayload(raw: unknown) {
  const obj = asRecord(raw);
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.events)
      ? obj.events
      : Array.isArray(obj.items)
        ? obj.items
        : [];
  const events = list.map(normalizeAuditEvent);
  return {
    chainValid: pickBool(obj, ['chainValid', 'chain_valid'], true),
    totalCount: pickNum(obj, ['totalCount', 'total_count'], events.length),
    events,
  };
}

export function normalizeSpaceMutationPayload(raw: unknown) {
  const obj = asRecord(raw);
  return {
    ...obj,
    ...(obj.space ? { space: normalizeSpaceRecord(obj.space) } : {}),
    ...(obj.audit ? { audit: normalizeAuditEvent(obj.audit) } : {}),
  };
}

export function normalizeAssetIngestPayload(raw: unknown, fallbackSpaceId: string) {
  const obj = asRecord(raw);
  return {
    ...obj,
    ...(obj.asset ? { asset: normalizeAssetHit(obj.asset, fallbackSpaceId) } : {}),
    ...(obj.audit ? { audit: normalizeAuditEvent(obj.audit) } : {}),
    ...(obj.space ? { space: normalizeSpaceRecord(obj.space) } : {}),
  };
}
