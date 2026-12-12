import type { OpenBotIdentity } from '../services/knowledgeClient';
import type { ViewId } from '../types/discovery';

export const VALID_OPENBOT_ROLES: readonly OpenBotIdentity['role'][] = [
  '药物化学',
  '计算化学',
  '药理',
  '毒理',
  '项目负责人',
  'QA 合规官',
  '外部 CRO',
];

export const VALID_NEXPHARMA_VIEWS: readonly ViewId[] = [
  'overview',
  'candidates',
  'evidence',
  'dmta',
  'command',
  'architecture',
];

export interface OpenBotNavigatePayload {
  view?: ViewId;
  projectId?: string;
  moleculeId?: string;
  traceId?: string;
  botId?: string;
  tool?: string;
}

export interface NexPharmaContextChangedPayload {
  projectId?: string;
  moleculeId?: string;
  view?: ViewId;
}

export interface NexPharmaEventPayload {
  eventType: string;
  summary: string;
  projectId?: string;
  moleculeId?: string;
  traceId?: string;
  payload?: Record<string, unknown>;
}

export interface OpenBotTaskDispatchPayload {
  requestId?: string;
  botId: string;
  action: string;
  projectId?: string;
  payload?: Record<string, unknown>;
  traceId?: string;
}

export interface NexPharmaTaskResultPayload {
  requestId?: string;
  botId: string;
  action: string;
  projectId?: string;
  ok: boolean;
  summary: string;
  traceId?: string;
  data?: Record<string, unknown>;
}

export type InboundOpenBotMessage =
  | {
      type: 'OPENBOT_IDENTITY_SYNC';
      origin: string;
      identity: OpenBotIdentity;
      projectId?: string;
      moleculeId?: string;
      view?: ViewId;
    }
  | {
      type: 'OPENBOT_NAVIGATE';
      origin: string;
      payload: OpenBotNavigatePayload;
    }
  | {
      type: 'OPENBOT_TASK_DISPATCH';
      origin: string;
      payload: OpenBotTaskDispatchPayload;
    };

export type OutboundNexPharmaMessage =
  | {
      type: 'NEXPHARMA_CONTEXT_CHANGED';
      payload: NexPharmaContextChangedPayload;
    }
  | {
      type: 'NEXPHARMA_EVENT';
      payload: NexPharmaEventPayload;
    }
  | {
      type: 'NEXPHARMA_TASK_RESULT';
      payload: NexPharmaTaskResultPayload;
    };

function cleanToken(val: unknown, maxLen = 96): string | undefined {
  if (typeof val !== 'string') return undefined;
  const cleaned = val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function sanitizeOpenBotIdentity(raw: {
  actor?: unknown;
  role?: unknown;
  tenantId?: unknown;
  allowedPipelines?: unknown;
  croPartner?: unknown;
}): OpenBotIdentity | null {
  const actor = cleanToken(raw.actor, 80);
  if (!actor) return null;
  const role: OpenBotIdentity['role'] =
    typeof raw.role === 'string' && VALID_OPENBOT_ROLES.includes(raw.role as OpenBotIdentity['role'])
      ? (raw.role as OpenBotIdentity['role'])
      : '药物化学';
  const tenantRaw = typeof raw.tenantId === 'string' ? raw.tenantId.trim() : '';
  const tenantId = /^[A-Za-z0-9._-]{2,64}$/.test(tenantRaw) ? tenantRaw : 'pharma-demo-tenant';

  const identity: OpenBotIdentity = {
    actor,
    role,
    tenantId,
    industryModule: 'pharma_rd',
    readOnlyQa: role === 'QA 合规官',
  };

  if (Array.isArray(raw.allowedPipelines)) {
    const pipelines = raw.allowedPipelines
      .map((item) => cleanToken(item, 64))
      .filter((item): item is string => Boolean(item));
    if (pipelines.length > 0) {
      identity.allowedPipelines = pipelines;
    }
  }

  const croPartner = cleanToken(raw.croPartner, 80);
  if (croPartner) {
    identity.croPartner = croPartner;
  }

  return identity;
}

export function parseConfiguredOrigins(envRaw: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of envRaw.split(',')) {
    const trimmed = item.trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const u = new URL(trimmed);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !seen.has(u.origin)) {
        seen.add(u.origin);
        result.push(u.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return result;
}

export function parseAllowedPostMessageOrigins(
  envRaw: string,
  currentOrigin?: string,
): Set<string> {
  const allowed = new Set<string>();
  if (currentOrigin) {
    try {
      const u = new URL(currentOrigin);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        allowed.add(u.origin);
      }
    } catch {
      // ignore
    }
  }
  for (const origin of parseConfiguredOrigins(envRaw)) {
    allowed.add(origin);
  }
  return allowed;
}

export function resolveParentTargetOrigin(opts: {
  allowedOrigins: Set<string>;
  verifiedParentOrigin?: string | null;
  referrer?: string;
  envRaw?: string;
}): string | null {
  if (opts.verifiedParentOrigin && opts.allowedOrigins.has(opts.verifiedParentOrigin)) {
    return opts.verifiedParentOrigin;
  }

  if (opts.referrer) {
    try {
      const refOrigin = new URL(opts.referrer).origin;
      if (opts.allowedOrigins.has(refOrigin)) {
        return refOrigin;
      }
    } catch {
      // ignore invalid referrer
    }
  }

  const configured = parseConfiguredOrigins(opts.envRaw ?? '');
  if (configured.length === 1 && opts.allowedOrigins.has(configured[0])) {
    return configured[0];
  }

  return null;
}

export function parseOpenBotInboundMessage(
  eventOrigin: string,
  data: unknown,
  allowedOrigins: Set<string>,
  validViews: readonly ViewId[] = VALID_NEXPHARMA_VIEWS,
): InboundOpenBotMessage | null {
  if (!eventOrigin || !allowedOrigins.has(eventOrigin)) {
    return null;
  }
  if (!data || typeof data !== 'object') {
    return null;
  }
  const msg = data as Record<string, unknown>;
  const rawPayload =
    msg.payload && typeof msg.payload === 'object'
      ? (msg.payload as Record<string, unknown>)
      : msg;

  if (msg.type === 'OPENBOT_IDENTITY_SYNC') {
    const identity = sanitizeOpenBotIdentity({
      actor: rawPayload.actor ?? msg.actor,
      role: rawPayload.role ?? msg.role,
      tenantId: rawPayload.tenantId ?? msg.tenantId,
      allowedPipelines: rawPayload.allowedPipelines ?? msg.allowedPipelines,
      croPartner: rawPayload.croPartner ?? msg.croPartner,
    });
    if (!identity) return null;

    const rawView = rawPayload.view ?? msg.view;
    const view =
      typeof rawView === 'string' && validViews.includes(rawView as ViewId)
        ? (rawView as ViewId)
        : undefined;

    return {
      type: 'OPENBOT_IDENTITY_SYNC',
      origin: eventOrigin,
      identity,
      projectId: cleanToken(rawPayload.projectId ?? msg.projectId, 64),
      moleculeId: cleanToken(rawPayload.moleculeId ?? msg.moleculeId, 64),
      view,
    };
  }

  if (msg.type === 'OPENBOT_NAVIGATE') {
    const rawView = rawPayload.view ?? msg.view;
    const view =
      typeof rawView === 'string' && validViews.includes(rawView as ViewId)
        ? (rawView as ViewId)
        : undefined;
    const projectId = cleanToken(rawPayload.projectId ?? msg.projectId, 64);
    const moleculeId = cleanToken(rawPayload.moleculeId ?? msg.moleculeId, 64);
    const traceId = cleanToken(rawPayload.traceId ?? msg.traceId, 128);
    const botId = cleanToken(rawPayload.botId ?? msg.botId, 80);
    const tool = cleanToken(rawPayload.tool ?? msg.tool, 80);

    if (!view && !projectId && !moleculeId && !traceId && !botId && !tool) {
      return null;
    }

    return {
      type: 'OPENBOT_NAVIGATE',
      origin: eventOrigin,
      payload: {
        ...(view ? { view } : {}),
        ...(projectId ? { projectId } : {}),
        ...(moleculeId ? { moleculeId } : {}),
        ...(traceId ? { traceId } : {}),
        ...(botId ? { botId } : {}),
        ...(tool ? { tool } : {}),
      },
    };
  }

  if (msg.type === 'OPENBOT_TASK_DISPATCH') {
    const botId = cleanToken(rawPayload.botId ?? msg.botId, 80);
    const action = cleanToken(rawPayload.action ?? msg.action, 80);
    if (!botId || !action) return null;
    const requestId = cleanToken(rawPayload.requestId ?? msg.requestId, 96);
    const projectId = cleanToken(rawPayload.projectId ?? msg.projectId, 64);
    const traceId = cleanToken(rawPayload.traceId ?? msg.traceId, 128);
    const taskPayload =
      rawPayload.payload && typeof rawPayload.payload === 'object' && !Array.isArray(rawPayload.payload)
        ? (rawPayload.payload as Record<string, unknown>)
        : undefined;
    return {
      type: 'OPENBOT_TASK_DISPATCH',
      origin: eventOrigin,
      payload: {
        ...(requestId ? { requestId } : {}),
        botId,
        action,
        ...(projectId ? { projectId } : {}),
        ...(traceId ? { traceId } : {}),
        ...(taskPayload ? { payload: taskPayload } : {}),
      },
    };
  }

  return null;
}

export function buildContextChangedMessage(
  payload: NexPharmaContextChangedPayload,
): OutboundNexPharmaMessage {
  return {
    type: 'NEXPHARMA_CONTEXT_CHANGED',
    payload: {
      ...(payload.projectId ? { projectId: payload.projectId } : {}),
      ...(payload.moleculeId ? { moleculeId: payload.moleculeId } : {}),
      ...(payload.view ? { view: payload.view } : {}),
    },
  };
}

export function buildNexPharmaEventMessage(
  payload: NexPharmaEventPayload,
): OutboundNexPharmaMessage {
  return {
    type: 'NEXPHARMA_EVENT',
    payload: {
      eventType: cleanToken(payload.eventType, 80) ?? 'WORKBENCH_EVENT',
      summary: cleanToken(payload.summary, 300) ?? '',
      ...(payload.projectId ? { projectId: cleanToken(payload.projectId, 64) } : {}),
      ...(payload.moleculeId ? { moleculeId: cleanToken(payload.moleculeId, 64) } : {}),
      ...(payload.traceId ? { traceId: cleanToken(payload.traceId, 128) } : {}),
      ...(payload.payload ? { payload: payload.payload } : {}),
    },
  };
}

export function buildNexPharmaTaskResultMessage(
  payload: NexPharmaTaskResultPayload,
): OutboundNexPharmaMessage {
  return {
    type: 'NEXPHARMA_TASK_RESULT',
    payload: {
      ...(payload.requestId ? { requestId: cleanToken(payload.requestId, 96) } : {}),
      botId: cleanToken(payload.botId, 80) ?? 'openbot-agent',
      action: cleanToken(payload.action, 80) ?? 'unknown',
      ...(payload.projectId ? { projectId: cleanToken(payload.projectId, 64) } : {}),
      ok: Boolean(payload.ok),
      summary: cleanToken(payload.summary, 300) ?? '',
      ...(payload.traceId ? { traceId: cleanToken(payload.traceId, 128) } : {}),
      ...(payload.data ? { data: payload.data } : {}),
    },
  };
}

export function postToVerifiedOpenBotParent(opts: {
  message: OutboundNexPharmaMessage;
  allowedOrigins: Set<string>;
  verifiedParentOrigin?: string | null;
  referrer?: string;
  envRaw?: string;
  currentWindow?: Pick<Window, 'parent'> | null;
}): { sent: boolean; targetOrigin: string | null } {
  const win = opts.currentWindow ?? (typeof window !== 'undefined' ? window : null);
  if (!win || !win.parent || win.parent === win) {
    return { sent: false, targetOrigin: null };
  }

  const targetOrigin = resolveParentTargetOrigin({
    allowedOrigins: opts.allowedOrigins,
    verifiedParentOrigin: opts.verifiedParentOrigin,
    referrer: opts.referrer ?? (typeof document !== 'undefined' ? document.referrer : ''),
    envRaw: opts.envRaw,
  });

  if (!targetOrigin || !opts.allowedOrigins.has(targetOrigin)) {
    return { sent: false, targetOrigin: null };
  }

  try {
    win.parent.postMessage(opts.message, targetOrigin);
    return { sent: true, targetOrigin };
  } catch {
    return { sent: false, targetOrigin };
  }
}
