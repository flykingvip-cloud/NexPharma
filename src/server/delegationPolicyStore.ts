/**
 * Human-Authorized Delegated Auto-Review Policy Store.
 *
 * Allows a real human owner (e.g. Project Lead / MedChem Lead) to explicitly
 * delegate proposal review authority to the frontend domain digital worker
 * responsible for that R&D direction, subject to confidence thresholds,
 * pipeline scope, GxP SoD guardrails (QA & CRO strictly forbidden), and
 * instant one-click revocation.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { AgentProposalType } from './knowledgeGateway.ts';

export interface DelegatedReviewPolicy {
  policyId: string;
  domainLabel: string;
  delegatedBotId: string;
  delegatedBotName: string;
  proposalTypes: AgentProposalType[];
  projectScope: 'ALL' | string;
  minConfidenceScore: number;
  enabled: boolean;
  grantorActor: string | null;
  grantorRole: string | null;
  grantedAt: string | null;
  autoApprovedCount: number;
  lastAutoApprovedAt: string | null;
  description: string;
}

const FORBIDDEN_DELEGATE_BOTS = new Set(['bot_qa_auditor', 'openbot-cro-coordinator']);

function buildDefaultPolicies(): DelegatedReviewPolicy[] {
  return [
    {
      policyId: 'POL-SAR-DMTA',
      domainLabel: 'SAR 优化与模型重训方向',
      delegatedBotId: 'agt-nexpharma-medchem-lead',
      delegatedBotName: '药化研发助理（OpenBot 前端）',
      proposalTypes: ['sar_modification', 'retrain_trigger'],
      projectScope: 'ALL',
      minConfidenceScore: 0.85,
      enabled: false,
      grantorActor: null,
      grantorRole: null,
      grantedAt: null,
      autoApprovedCount: 0,
      lastAutoApprovedAt: null,
      description:
        '经药化/项目负责人授权后，置信度 ≥ 85% 的 SAR 结构优化与主动学习重训提案可由 OpenBot 前端「药化研发助理」自动核准放行至 FTO 专利核查阶段。',
    },
    {
      policyId: 'POL-CRO-DISPATCH',
      domainLabel: 'CRO 湿实验盲样派单方向',
      delegatedBotId: 'agt-nexpharma-cro-lead',
      delegatedBotName: 'CRO 运营助理（OpenBot 前端）',
      proposalTypes: ['cro_dispatch_draft'],
      projectScope: 'ALL',
      minConfidenceScore: 0.85,
      enabled: false,
      grantorActor: null,
      grantorRole: null,
      grantedAt: null,
      autoApprovedCount: 0,
      lastAutoApprovedAt: null,
      description:
        '经项目负责人授权后，符合 TPP 与 SOP 门槛的 CRO 湿实验派单提案可由 OpenBot 前端「CRO 运营助理」核准并移交后台 CRO 外协协调数字人脱敏发单。',
    },
    {
      policyId: 'POL-FTO-IP',
      domainLabel: '专利 FTO 与 SOP 核查方向',
      delegatedBotId: 'agt-nexpharma-ip-lead',
      delegatedBotName: 'IP/专利与注册助理（OpenBot 前端）',
      proposalTypes: ['fto_risk_review'],
      projectScope: 'ALL',
      minConfidenceScore: 0.85,
      enabled: false,
      grantorActor: null,
      grantorRole: null,
      grantedAt: null,
      autoApprovedCount: 0,
      lastAutoApprovedAt: null,
      description:
        '经 IP/项目负责人授权后，低风险且句级引用核验通过的 FTO 提案可由 OpenBot 前端「IP/专利与注册助理」自动核准并推进至 PCC 申报材料编撰阶段。',
    },
    {
      policyId: 'POL-PCC-DOSSIER',
      domainLabel: 'PCC 申报证据包方向',
      delegatedBotId: 'agt-nexpharma-ip-lead',
      delegatedBotName: 'IP/专利与注册助理（OpenBot 前端）',
      proposalTypes: ['pcc_readiness_draft'],
      projectScope: 'ALL',
      minConfidenceScore: 0.9,
      enabled: false,
      grantorActor: null,
      grantorRole: null,
      grantedAt: null,
      autoApprovedCount: 0,
      lastAutoApprovedAt: null,
      description:
        '经项目负责人授权后，置信度 ≥ 90% 的 PCC 证据包草案可由 OpenBot 前端「IP/专利与注册助理」自动核准并送交 QA 合规巡检数字人执行冻结前只读核查。',
    },
    {
      policyId: 'POL-PROJECT-INIT',
      domainLabel: '新管线对话立项方向（高风险）',
      delegatedBotId: 'agt-daniel-hhd-gmail-com-n1q8ve8f',
      delegatedBotName: '创新药项目管理（OpenBot 前端总控）',
      proposalTypes: ['project_initiation'],
      projectScope: 'ALL',
      minConfidenceScore: 0.92,
      enabled: false,
      grantorActor: null,
      grantorRole: null,
      grantedAt: null,
      autoApprovedCount: 0,
      lastAutoApprovedAt: null,
      description:
        '默认保持真人逐条核准；若负责人显式授权，对话确认完备的新管线立项草案可由 OpenBot 前端总控「创新药项目管理」自动建项、建库并点火 Round 1 AI4S。',
    },
  ];
}

export class DelegationPolicyStore {
  private storagePath: string | null;
  private policies: DelegatedReviewPolicy[];

  constructor(
    storagePath: string | null = path.resolve(
      process.cwd(),
      '.bionexus-data',
      'delegation-policies.json',
    ),
  ) {
    this.storagePath = storagePath;
    this.policies = this.loadOrSeed();
  }

  private loadOrSeed(): DelegatedReviewPolicy[] {
    if (!this.storagePath) return buildDefaultPolicies();
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const defaultsById = new Map(buildDefaultPolicies().map((p) => [p.policyId, p]));
          const legacyBotIds = new Set([
            'bot_medchem_designer',
            'daibai-steward',
            'bot_fto_analyst',
            'bot_pcc_writer',
          ]);
          let migrated = false;
          const normalized = (parsed as DelegatedReviewPolicy[]).map((item) => {
            const def = defaultsById.get(item.policyId);
            if (def && legacyBotIds.has(item.delegatedBotId)) {
              migrated = true;
              return {
                ...item,
                delegatedBotId: def.delegatedBotId,
                delegatedBotName: def.delegatedBotName,
                description: def.description,
              };
            }
            return item;
          });
          if (migrated) {
            this.persist(normalized);
          }
          return normalized;
        }
      }
    } catch {
      // fall back to default policies
    }
    const seed = buildDefaultPolicies();
    this.persist(seed);
    return seed;
  }

  private persist(next: DelegatedReviewPolicy[]): void {
    if (!this.storagePath) return;
    fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
    const tmpPath = `${this.storagePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storagePath);
  }

  public listPolicies(): DelegatedReviewPolicy[] {
    return this.policies.map((p) => ({ ...p }));
  }

  public updatePolicy(params: {
    policyId: string;
    enabled: boolean;
    minConfidenceScore?: number;
    projectScope?: string;
    delegatedBotId?: string;
    delegatedBotName?: string;
    actor: string;
    role: string;
  }): { status: number; body: Record<string, unknown> } {
    if (params.role === 'QA 合规官' || params.role === '外部 CRO') {
      return {
        status: 403,
        body: {
          error: 'SOD_DELEGATION_FORBIDDEN',
          message: `职责分离 (SoD) 拦截：${params.role} 不可授予或变更数字人自动核准委托权限。`,
        },
      };
    }
    const target = this.policies.find((p) => p.policyId === params.policyId);
    if (!target) {
      return {
        status: 404,
        body: { error: 'POLICY_NOT_FOUND', message: `未找到授权委托策略 ${params.policyId}` },
      };
    }
    const nextBotId = params.delegatedBotId?.trim() || target.delegatedBotId;
    if (FORBIDDEN_DELEGATE_BOTS.has(nextBotId)) {
      return {
        status: 403,
        body: {
          error: 'FORBIDDEN_DELEGATE_BOT',
          message: `合规红线拦截：${nextBotId} 不可作为自动核准受托数字人。`,
        },
      };
    }
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    target.enabled = Boolean(params.enabled);
    target.delegatedBotId = nextBotId;
    if (params.delegatedBotName?.trim()) {
      target.delegatedBotName = params.delegatedBotName.trim();
    }
    if (
      typeof params.minConfidenceScore === 'number' &&
      Number.isFinite(params.minConfidenceScore)
    ) {
      target.minConfidenceScore = Math.max(0.5, Math.min(0.99, params.minConfidenceScore));
    }
    if (typeof params.projectScope === 'string' && params.projectScope.trim()) {
      target.projectScope = params.projectScope.trim();
    }
    if (target.enabled) {
      target.grantorActor = params.actor;
      target.grantorRole = params.role;
      target.grantedAt = now;
    } else {
      target.grantorActor = null;
      target.grantorRole = null;
      target.grantedAt = null;
    }
    this.persist(this.policies);
    return { status: 200, body: { ok: true, policy: { ...target } } };
  }

  public findMatchingPolicy(params: {
    proposalType: AgentProposalType;
    confidenceScore: number;
    projectId: string;
  }): DelegatedReviewPolicy | null {
    return (
      this.policies.find(
        (p) =>
          p.enabled &&
          p.proposalTypes.includes(params.proposalType) &&
          params.confidenceScore >= p.minConfidenceScore &&
          (p.projectScope === 'ALL' || p.projectScope === params.projectId),
      ) ?? null
    );
  }

  public recordAutoApproval(policyId: string): void {
    const target = this.policies.find((p) => p.policyId === policyId);
    if (!target) return;
    target.autoApprovedCount += 1;
    target.lastAutoApprovedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
    this.persist(this.policies);
  }
}

export const delegationPolicyStore = new DelegationPolicyStore();
