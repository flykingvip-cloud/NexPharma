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

interface PersistedCroCommState {
  senderIdentity: CroOperationalIdentity;
  entries: ProjectCroWhitelistEntry[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

export function isValidEmailAddress(email: string): boolean {
  return EMAIL_RE.test(email.trim());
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
      enabled: false,
      grantorActor: null,
      grantorRole: null,
      grantedAt: null,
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
  } {
    const whitelistsByProject: Record<string, ProjectCroWhitelistEntry[]> = {};
    for (const entry of this.state.entries) {
      if (!entry.active) continue;
      if (!whitelistsByProject[entry.projectId]) {
        whitelistsByProject[entry.projectId] = [];
      }
      whitelistsByProject[entry.projectId].push({ ...entry });
    }
    return {
      senderIdentity: { ...this.state.senderIdentity },
      entries: this.state.entries.filter((e) => e.active).map((e) => ({ ...e })),
      whitelistsByProject,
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
}

export const croCommGovernanceStore = new CroCommGovernanceStore();
