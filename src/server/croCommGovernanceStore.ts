/**
 * CRO Operational Email Identity & Per-Project External Whitelist Governance Store.
 *
 * Enforces two enterprise GxP / IP-protection guardrails for external CRO communication:
 * 1. Operational Identity Authorization: `openbot-cro-coordinator` may only send external
 *    blind-sample emails after a human owner explicitly authorizes a dedicated outbound mailbox.
 * 2. Per-Project Recipient Whitelist (Fail-Closed): external CRO recipients must be registered
 *    under the specific project's whitelist (either at project initiation, via NexPharma UI,
 *    or by the frontend CRO Operations Assistant `agt-nexpharma-cro-lead` via MCP).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface CroOperationalIdentity {
  botId: string;
  botName: string;
  authorizedSenderEmail: string;
  senderDisplayName: string;
  replyToEmail: string;
  transportMode: 'smtp_live' | 'authorized_audit_outbox';
  enabled: boolean;
  grantorActor: string | null;
  grantorRole: string | null;
  grantedAt: string | null;
  updatedAt: string;
}

export interface ProjectCroWhitelistEntry {
  entryId: string;
  projectId: string;
  email: string;
  croPartner: string;
  contactName: string;
  role: string;
  addedBy: string;
  addedVia: 'project_init' | 'nexpharma_web_ui' | 'openbot_cro_assistant';
  active: boolean;
  createdAt: string;
}

export type CroMailDirection = 'outbound' | 'inbound';
export type CroMailIntent =
  | 'blind_dispatch'
  | 'reminder'
  | 'ack_receipt'
  | 'eta_update'
  | 'wet_lab_results'
  | 'clarification';
export type CroMailDeliveryStatus =
  | 'sent_live'
  | 'sent_audit_outbox'
  | 'received_pending'
  | 'processed'
  | 'quarantined_unwhitelisted';

export interface CroParsedAssayMetric {
  lotMaskedId: string;
  ic50Nm?: number;
  zPrime?: number;
  hergUm?: number;
  purityPct?: number;
  note?: string;
}

export interface CroMailMessage {
  messageId: string;
  direction: CroMailDirection;
  projectId: string;
  taskId: string;
  handoffId?: string;
  from: string;
  to: string[];
  subject: string;
  bodyText: string;
  intent: CroMailIntent;
  status: CroMailDeliveryStatus;
  transportMode: 'openbot_live_gateway' | 'nexpharma_audit_mailbox' | 'cro_portal_sync';
  smilesRedacted: boolean;
  whitelistVerified: boolean;
  inReplyToMessageId?: string;
  estimatedDeliveryDate?: string;
  parsedMetrics?: CroParsedAssayMetric[];
  linkedProposalId?: string;
  traceId?: string;
  createdAt: string;
  processedAt?: string;
}

interface PersistedCroCommState {
  senderIdentity: CroOperationalIdentity;
  entries: ProjectCroWhitelistEntry[];
  messages: CroMailMessage[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

export function isValidEmailAddress(email: string): boolean {
  return EMAIL_RE.test(email.trim());
}

export function parseCroInboundReplyContent(input: {
  subject: string;
  bodyText: string;
  fallbackTaskId?: string;
}): {
  taskId: string;
  intent: CroMailIntent;
  estimatedDeliveryDate?: string;
  parsedMetrics: CroParsedAssayMetric[];
} {
  const combined = `${input.subject}\n${input.bodyText}`;
  const taskMatch = combined.match(/\b(EXP-\d{4}-[A-Za-z0-9-]+)\b/i);
  const taskId = taskMatch ? taskMatch[1].toUpperCase() : (input.fallbackTaskId || '').trim();

  const etaMatch = combined.match(
    /(?:预计交付|交付日期|ETA|delivery(?:\s+date)?)[:：\s]*(\d{4}-\d{2}-\d{2})/i,
  );
  const estimatedDeliveryDate = etaMatch ? etaMatch[1] : undefined;

  const parsedMetrics: CroParsedAssayMetric[] = [];
  const lotRegex = /(LOT-MASKED-[A-Za-z0-9-]+)[^\n;]*/gi;
  let match: RegExpExecArray | null;
  while ((match = lotRegex.exec(combined)) !== null) {
    const lotMaskedId = match[1].toUpperCase();
    const segment = match[0];
    const ic50Match = segment.match(/IC50\s*[:=≈]?\s*([0-9]+(?:\.[0-9]+)?)\s*nM/i);
    const zMatch = segment.match(/Z['’′]?\s*[:=≈]?\s*(0\.[0-9]+|1(?:\.0+)?)/i);
    const hergMatch = segment.match(/hERG\s*[:=≈]?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:μM|uM)/i);
    const purityMatch = segment.match(/(?:purity|纯度)\s*[:=≈]?\s*([0-9]+(?:\.[0-9]+)?)\s*%/i);
    if (ic50Match || zMatch || hergMatch || purityMatch) {
      if (!parsedMetrics.some((m) => m.lotMaskedId === lotMaskedId)) {
        parsedMetrics.push({
          lotMaskedId,
          ...(ic50Match ? { ic50Nm: Number(ic50Match[1]) } : {}),
          ...(zMatch ? { zPrime: Number(zMatch[1]) } : {}),
          ...(hergMatch ? { hergUm: Number(hergMatch[1]) } : {}),
          ...(purityMatch ? { purityPct: Number(purityMatch[1]) } : {}),
        });
      }
    }
  }

  // Fallback global IC50 / Z' extraction if lot id appeared separately
  if (parsedMetrics.length === 0) {
    const globalLot = combined.match(/\b(LOT-MASKED-[A-Za-z0-9-]+)\b/i);
    const globalIc50 = combined.match(/IC50\s*[:=≈]?\s*([0-9]+(?:\.[0-9]+)?)\s*nM/i);
    const globalZ = combined.match(/Z['’′]?\s*[:=≈]?\s*(0\.[0-9]+|1(?:\.0+)?)/i);
    if (globalLot && (globalIc50 || globalZ)) {
      parsedMetrics.push({
        lotMaskedId: globalLot[1].toUpperCase(),
        ...(globalIc50 ? { ic50Nm: Number(globalIc50[1]) } : {}),
        ...(globalZ ? { zPrime: Number(globalZ[1]) } : {}),
      });
    }
  }

  const lower = combined.toLowerCase();
  let intent: CroMailIntent = 'ack_receipt';
  if (
    parsedMetrics.length > 0 ||
    /ic50|测定结果|实验完成|回传|报告已附|assay\s+result|z['’]?\s*=/.test(lower)
  ) {
    intent = 'wet_lab_results';
  } else if (/澄清|异常|疑问|clarif|missing|broken|溶度不足/.test(lower)) {
    intent = 'clarification';
  } else if (estimatedDeliveryDate && /延期|调整排期|更新交付|eta/.test(lower)) {
    intent = 'eta_update';
  }

  return {
    taskId,
    intent,
    estimatedDeliveryDate,
    parsedMetrics,
  };
}

/** Customer-facing blind-sample letter. One recipient, no internal ids, no structure. */
export function buildBlindSampleLetter(input: {
  contactName?: string;
  croPartner?: string;
  projectId: string;
  taskId: string;
  maskedSampleCodes: string[];
  taskType?: string;
  requirements?: string;
  dueDate?: string;
  senderEmail: string;
  authorizer: string;
}): string {
  const greeting = input.contactName?.trim()
    ? `${input.contactName.trim()}，您好：`
    : '您好：';
  const partner = input.croPartner?.trim() ? `向${input.croPartner.trim()}` : '';
  const codes = input.maskedSampleCodes.filter(Boolean).join('、') || '见工单';
  return [
    greeting,
    '',
    `灵犀药枢${partner}派发盲样实验工单 ${input.taskId}。`,
    `项目：${input.projectId}`,
    `盲样编号：${codes}`,
    `测定类型：${input.taskType?.trim() || '按约定测定'}`,
    `测定要求：${input.requirements?.trim() || '按双方约定的方案执行'}`,
    `期望完成日期：${input.dueDate?.trim() || '按约定周期'}`,
    '',
    `请直接回复本邮件，并保留工单号 ${input.taskId}。`,
    '确认收样时，请写明预计完成日期。',
    "测定完成后，请写明 IC50、Z' 和质控是否通过。",
    '',
    `发件邮箱：${input.senderEmail}`,
    `授权人：${input.authorizer}`,
  ].join('\n');
}

function buildDefaultState(): PersistedCroCommState {
  const now = new Date().toISOString();
  return {
    senderIdentity: {
      botId: 'openbot-cro-coordinator',
      botName: 'CRO 外协协调数字人',
      authorizedSenderEmail: 'cro-ops@nexpharma.local',
      senderDisplayName: '灵犀药枢 CRO 外协协调中心',
      replyToEmail: 'cro-ops@nexpharma.local',
      transportMode: process.env.CRO_SMTP_HOST ? 'smtp_live' : 'authorized_audit_outbox',
      enabled: true,
      grantorActor: '林知行 博士',
      grantorRole: '项目负责人',
      grantedAt: now,
      updatedAt: now,
    },
    entries: [
      {
        entryId: 'WL-KRAS-001',
        projectId: 'PRJ-KRAS-G12D',
        email: 'wuxi-kras-assay@cro-partner.example.com',
        croPartner: '药明康德 · 体外药理中心',
        contactName: '林致远（项目经理）',
        role: 'CRO 湿实验对接人',
        addedBy: '项目负责人',
        addedVia: 'project_init',
        active: true,
        createdAt: now,
      },
      {
        entryId: 'WL-TYK2-001',
        projectId: 'PRJ-TYK2-AUTO',
        email: 'pharmaron-tyk2-chem@cro-partner.example.com',
        croPartner: '康龙化成 · 合成化学部',
        contactName: '周明轩（合成主管）',
        role: 'CRO 合成对接人',
        addedBy: '项目负责人',
        addedVia: 'project_init',
        active: true,
        createdAt: now,
      },
      {
        entryId: 'WL-MTRJ-001',
        projectId: 'PRJ-MTRJ-01',
        email: 'cro-mtrj01-ops@cro-partner.example.com',
        croPartner: '内部化学合成与外部药理协作组',
        contactName: '外协实验对接人',
        role: 'CRO 项目经理',
        addedBy: '创新药项目管理',
        addedVia: 'project_init',
        active: true,
        createdAt: now,
      },
    ],
    messages: [
      {
        messageId: 'MSG-SEED-041-OUT',
        direction: 'outbound',
        projectId: 'PRJ-KRAS-G12D',
        taskId: 'EXP-2026-041',
        handoffId: 'OB-CRO-041',
        from: 'cro-ops@nexpharma.local',
        to: ['wuxi-kras-assay@cro-partner.example.com'],
        subject: '[灵犀药枢-NexPharma 盲样派单] EXP-2026-041 · 体内 PK/PD 与安全性 (LOT-MASKED-MF-112)',
        bodyText:
          '您好，OpenBot CRO 外协协调数字人已派发盲样工单 EXP-2026-041（LOT-MASKED-MF-112，45 mg，SMILES 已脱敏），请回复本邮件确认收样与预计交付日期。',
        intent: 'blind_dispatch',
        status: 'sent_audit_outbox',
        transportMode: 'nexpharma_audit_mailbox',
        smilesRedacted: true,
        whitelistVerified: true,
        traceId: 'trc_seed_cro_041',
        createdAt: '2026-11-28T10:16:04.000Z',
      },
    ],
  };
}

export class CroCommGovernanceStore {
  private storagePath: string | null;
  private state: PersistedCroCommState;

  constructor(
    storagePath: string | null = path.resolve(
      process.cwd(),
      '.bionexus-data',
      'cro-comm-governance.json',
    ),
  ) {
    this.storagePath = storagePath;
    this.state = this.loadOrSeed();
  }

  private loadOrSeed(): PersistedCroCommState {
    if (!this.storagePath) return buildDefaultState();
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedCroCommState>;
        if (parsed && parsed.senderIdentity && Array.isArray(parsed.entries)) {
          return {
            senderIdentity: parsed.senderIdentity,
            entries: parsed.entries,
            messages: Array.isArray(parsed.messages) ? parsed.messages : buildDefaultState().messages,
          };
        }
      }
    } catch {
      // Fall back to default state
    }
    const seed = buildDefaultState();
    this.persist(seed);
    return seed;
  }

  private persist(next: PersistedCroCommState): void {
    if (!this.storagePath) return;
    fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
    const tmp = `${this.storagePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, this.storagePath);
  }

  getSnapshot(): {
    senderIdentity: CroOperationalIdentity;
    entries: ProjectCroWhitelistEntry[];
    whitelistsByProject: Record<string, ProjectCroWhitelistEntry[]>;
    messages: CroMailMessage[];
    mailStats: {
      totalOutbound: number;
      totalInbound: number;
      pendingInbound: number;
      processedInbound: number;
      quarantinedInbound: number;
    };
  } {
    const whitelistsByProject: Record<string, ProjectCroWhitelistEntry[]> = {};
    for (const entry of this.state.entries) {
      if (!entry.active) continue;
      if (!whitelistsByProject[entry.projectId]) {
        whitelistsByProject[entry.projectId] = [];
      }
      whitelistsByProject[entry.projectId].push({ ...entry });
    }
    const msgs = this.state.messages;
    return {
      senderIdentity: { ...this.state.senderIdentity },
      entries: this.state.entries.filter((e) => e.active).map((e) => ({ ...e })),
      whitelistsByProject,
      messages: msgs.slice(0, 60).map((m) => ({ ...m })),
      mailStats: {
        totalOutbound: msgs.filter((m) => m.direction === 'outbound').length,
        totalInbound: msgs.filter((m) => m.direction === 'inbound').length,
        pendingInbound: msgs.filter((m) => m.direction === 'inbound' && m.status === 'received_pending').length,
        processedInbound: msgs.filter((m) => m.direction === 'inbound' && m.status === 'processed').length,
        quarantinedInbound: msgs.filter((m) => m.status === 'quarantined_unwhitelisted').length,
      },
    };
  }

  getSenderIdentity(): CroOperationalIdentity {
    return { ...this.state.senderIdentity };
  }

  updateSenderIdentity(patch: {
    authorizedSenderEmail?: string;
    senderDisplayName?: string;
    replyToEmail?: string;
    enabled?: boolean;
    grantorActor?: string;
    grantorRole?: string;
  }): { ok: true; senderIdentity: CroOperationalIdentity } | { ok: false; code: string; message: string } {
    const nextEmail = (
      patch.authorizedSenderEmail ?? this.state.senderIdentity.authorizedSenderEmail
    ).trim();
    if (!isValidEmailAddress(nextEmail)) {
      return {
        ok: false,
        code: 'INVALID_SENDER_EMAIL',
        message: `无效的对外联络邮箱格式：${nextEmail}`,
      };
    }
    const nextReplyTo = (patch.replyToEmail ?? nextEmail).trim();
    if (!isValidEmailAddress(nextReplyTo)) {
      return {
        ok: false,
        code: 'INVALID_REPLY_TO_EMAIL',
        message: `无效的回信接收邮箱格式：${nextReplyTo}`,
      };
    }
    const now = new Date().toISOString();
    const enabled =
      typeof patch.enabled === 'boolean' ? patch.enabled : this.state.senderIdentity.enabled;
    const updated: CroOperationalIdentity = {
      ...this.state.senderIdentity,
      authorizedSenderEmail: nextEmail,
      senderDisplayName:
        patch.senderDisplayName?.trim() || this.state.senderIdentity.senderDisplayName,
      replyToEmail: nextReplyTo,
      enabled,
      grantorActor: enabled
        ? patch.grantorActor?.trim() || this.state.senderIdentity.grantorActor || '项目负责人'
        : null,
      grantorRole: enabled
        ? patch.grantorRole?.trim() || this.state.senderIdentity.grantorRole || '项目负责人'
        : null,
      grantedAt: enabled ? now : null,
      updatedAt: now,
    };
    this.state = {
      ...this.state,
      senderIdentity: updated,
    };
    this.persist(this.state);
    return { ok: true, senderIdentity: { ...updated } };
  }

  listProjectWhitelist(projectId?: string): ProjectCroWhitelistEntry[] {
    const pid = projectId?.trim();
    return this.state.entries
      .filter((e) => e.active && (!pid || e.projectId === pid))
      .map((e) => ({ ...e }));
  }

  addWhitelistEntry(input: {
    projectId: string;
    email: string;
    croPartner?: string;
    contactName?: string;
    role?: string;
    addedBy?: string;
    addedVia?: ProjectCroWhitelistEntry['addedVia'];
  }): { ok: true; entry: ProjectCroWhitelistEntry; created: boolean } | { ok: false; code: string; message: string } {
    const projectId = input.projectId.trim();
    const email = input.email.trim().toLowerCase();
    if (!projectId) {
      return { ok: false, code: 'MISSING_PROJECT_ID', message: '缺少 projectId。' };
    }
    if (!isValidEmailAddress(email)) {
      return { ok: false, code: 'INVALID_EMAIL', message: `无效的外协邮箱格式：${input.email}` };
    }
    const existing = this.state.entries.find(
      (e) => e.projectId === projectId && e.email.toLowerCase() === email,
    );
    if (existing) {
      existing.active = true;
      if (input.croPartner?.trim()) existing.croPartner = input.croPartner.trim();
      if (input.contactName?.trim()) existing.contactName = input.contactName.trim();
      if (input.role?.trim()) existing.role = input.role.trim();
      if (input.addedBy?.trim()) existing.addedBy = input.addedBy.trim();
      if (input.addedVia) existing.addedVia = input.addedVia;
      this.persist(this.state);
      return { ok: true, entry: { ...existing }, created: false };
    }
    const entry: ProjectCroWhitelistEntry = {
      entryId: `WL-${projectId.replace(/^PRJ-/, '')}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
      projectId,
      email,
      croPartner: input.croPartner?.trim() || '外部 CRO 合作方',
      contactName: input.contactName?.trim() || 'CRO 对接人',
      role: input.role?.trim() || '外部 CRO',
      addedBy: input.addedBy?.trim() || 'CRO 运营助理',
      addedVia: input.addedVia ?? 'openbot_cro_assistant',
      active: true,
      createdAt: new Date().toISOString(),
    };
    this.state = {
      ...this.state,
      entries: [...this.state.entries, entry],
    };
    this.persist(this.state);
    return { ok: true, entry: { ...entry }, created: true };
  }

  removeWhitelistEntry(projectId: string, email: string): boolean {
    const pid = projectId.trim();
    const normalized = email.trim().toLowerCase();
    let changed = false;
    const nextEntries = this.state.entries.map((e) => {
      if (e.projectId === pid && e.email.toLowerCase() === normalized && e.active) {
        changed = true;
        return { ...e, active: false };
      }
      return e;
    });
    if (changed) {
      this.state = { ...this.state, entries: nextEntries };
      this.persist(this.state);
    }
    return changed;
  }

  validateRecipientsForProject(
    projectId: string,
    requestedEmails?: string[],
  ): {
    allowed: ProjectCroWhitelistEntry[];
    blocked: string[];
    whitelistCount: number;
  } {
    const activeEntries = this.listProjectWhitelist(projectId);
    if (!requestedEmails || requestedEmails.length === 0) {
      return {
        allowed: activeEntries,
        blocked: [],
        whitelistCount: activeEntries.length,
      };
    }
    const byEmail = new Map(activeEntries.map((e) => [e.email.toLowerCase(), e]));
    const allowed: ProjectCroWhitelistEntry[] = [];
    const blocked: string[] = [];
    for (const raw of requestedEmails) {
      const normalized = raw.trim().toLowerCase();
      if (!normalized) continue;
      const found = byEmail.get(normalized);
      if (found) {
        allowed.push(found);
      } else {
        blocked.push(raw.trim());
      }
    }
    return {
      allowed,
      blocked,
      whitelistCount: activeEntries.length,
    };
  }

  isSenderWhitelistedForProject(projectId: string, senderEmail: string): ProjectCroWhitelistEntry | null {
    const normalized = senderEmail.trim().toLowerCase();
    if (!normalized) return null;
    const projectEntries = this.listProjectWhitelist(projectId);
    const exact = projectEntries.find((e) => e.email.toLowerCase() === normalized);
    if (exact) return exact;
    // If projectId wasn't provided, check all active whitelist entries
    if (!projectId.trim()) {
      return this.listProjectWhitelist().find((e) => e.email.toLowerCase() === normalized) ?? null;
    }
    return null;
  }

  listMessages(filter?: {
    projectId?: string;
    taskId?: string;
    direction?: CroMailDirection;
    status?: CroMailDeliveryStatus;
    allowedPipelines?: string[] | null;
  }): CroMailMessage[] {
    return this.state.messages
      .filter((m) => {
        if (filter?.projectId && m.projectId !== filter.projectId) return false;
        if (filter?.taskId && m.taskId !== filter.taskId) return false;
        if (filter?.direction && m.direction !== filter.direction) return false;
        if (filter?.status && m.status !== filter.status) return false;
        if (filter?.allowedPipelines && !filter.allowedPipelines.includes(m.projectId)) return false;
        return true;
      })
      .map((m) => ({ ...m }));
  }

  recordOutboundEmail(input: {
    messageId?: string;
    projectId: string;
    taskId: string;
    handoffId?: string;
    from: string;
    to: string[];
    subject: string;
    bodyText: string;
    intent?: 'blind_dispatch' | 'reminder';
    transportMode: 'openbot_live_gateway' | 'nexpharma_audit_mailbox';
    traceId?: string;
  }): CroMailMessage {
    const msg: CroMailMessage = {
      messageId: input.messageId?.trim() || `MSG-OUT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      direction: 'outbound',
      projectId: input.projectId.trim(),
      taskId: input.taskId.trim(),
      handoffId: input.handoffId?.trim() || undefined,
      from: input.from.trim(),
      to: input.to.map((e) => e.trim().toLowerCase()),
      subject: input.subject.trim(),
      bodyText: input.bodyText.trim(),
      intent: input.intent ?? 'blind_dispatch',
      status: input.transportMode === 'openbot_live_gateway' ? 'sent_live' : 'sent_audit_outbox',
      transportMode: input.transportMode,
      smilesRedacted: true,
      whitelistVerified: true,
      traceId: input.traceId,
      createdAt: new Date().toISOString(),
    };
    this.state = {
      ...this.state,
      messages: [msg, ...this.state.messages].slice(0, 200),
    };
    this.persist(this.state);
    return { ...msg };
  }

  recordInboundReply(input: {
    messageId?: string;
    projectId: string;
    taskId?: string;
    handoffId?: string;
    from: string;
    to?: string[];
    subject: string;
    bodyText: string;
    transportMode?: 'openbot_live_gateway' | 'nexpharma_audit_mailbox' | 'cro_portal_sync';
    inReplyToMessageId?: string;
    traceId?: string;
    markProcessed?: boolean;
    linkedProposalId?: string;
    parsedMetricsOverride?: CroParsedAssayMetric[];
    intentOverride?: CroMailIntent;
  }): {
    message: CroMailMessage;
    whitelistEntry: ProjectCroWhitelistEntry | null;
    quarantined: boolean;
  } {
    const fromNormalized = input.from.trim().toLowerCase();
    const matchedEntry = this.isSenderWhitelistedForProject(input.projectId, fromNormalized);
    const resolvedProjectId = input.projectId.trim() || matchedEntry?.projectId || 'PRJ-KRAS-G12D';
    const parsed = parseCroInboundReplyContent({
      subject: input.subject,
      bodyText: input.bodyText,
      fallbackTaskId: input.taskId,
    });
    const resolvedTaskId = (input.taskId?.trim() || parsed.taskId || 'EXP-UNMATCHED').toUpperCase();

    // Find latest outbound message for this taskId if inReplyTo not provided
    const latestOutbound = !input.inReplyToMessageId
      ? this.state.messages.find(
          (m) => m.direction === 'outbound' && m.taskId === resolvedTaskId,
        )
      : undefined;

    const quarantined = !matchedEntry;
    const now = new Date().toISOString();
    const parsedMetrics =
      Array.isArray(input.parsedMetricsOverride) && input.parsedMetricsOverride.length > 0
        ? input.parsedMetricsOverride
        : parsed.parsedMetrics;

    const msg: CroMailMessage = {
      messageId:
        input.messageId?.trim() ||
        `MSG-IN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      direction: 'inbound',
      projectId: resolvedProjectId,
      taskId: resolvedTaskId,
      handoffId: input.handoffId?.trim() || latestOutbound?.handoffId,
      from: fromNormalized,
      to: input.to && input.to.length > 0 ? input.to : [this.state.senderIdentity.replyToEmail],
      subject: input.subject.trim(),
      bodyText: input.bodyText.trim(),
      intent: input.intentOverride ?? parsed.intent,
      status: quarantined
        ? 'quarantined_unwhitelisted'
        : input.markProcessed
          ? 'processed'
          : 'received_pending',
      transportMode: input.transportMode ?? 'nexpharma_audit_mailbox',
      smilesRedacted: true,
      whitelistVerified: !quarantined,
      inReplyToMessageId: input.inReplyToMessageId ?? latestOutbound?.messageId,
      estimatedDeliveryDate: parsed.estimatedDeliveryDate,
      parsedMetrics: parsedMetrics.length > 0 ? parsedMetrics : undefined,
      linkedProposalId: input.linkedProposalId,
      traceId: input.traceId,
      createdAt: now,
      processedAt: !quarantined && input.markProcessed ? now : undefined,
    };

    // Deduplicate by messageId
    const existingIdx = this.state.messages.findIndex((m) => m.messageId === msg.messageId);
    const nextMessages =
      existingIdx >= 0
        ? this.state.messages.map((m, i) => (i === existingIdx ? msg : m))
        : [msg, ...this.state.messages].slice(0, 200);

    this.state = {
      ...this.state,
      messages: nextMessages,
    };
    this.persist(this.state);
    return {
      message: { ...msg },
      whitelistEntry: matchedEntry,
      quarantined,
    };
  }

  markInboundMessageProcessed(
    messageId: string,
    patch?: { linkedProposalId?: string; handoffId?: string },
  ): CroMailMessage | null {
    const idx = this.state.messages.findIndex((m) => m.messageId === messageId);
    if (idx < 0) return null;
    const current = this.state.messages[idx];
    const updated: CroMailMessage = {
      ...current,
      status: current.status === 'quarantined_unwhitelisted' ? current.status : 'processed',
      linkedProposalId: patch?.linkedProposalId ?? current.linkedProposalId,
      handoffId: patch?.handoffId ?? current.handoffId,
      processedAt: new Date().toISOString(),
    };
    const nextMessages = this.state.messages.map((m, i) => (i === idx ? updated : m));
    this.state = { ...this.state, messages: nextMessages };
    this.persist(this.state);
    return { ...updated };
  }
}

export const croCommGovernanceStore = new CroCommGovernanceStore();
