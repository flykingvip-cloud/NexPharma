import type { MoleculeCandidate, ProjectInfo } from '../types/discovery.ts';
import type {
  AgentProposalRecord,
  OpenBotCroHandoff,
  PipelineSpaceState,
} from '../services/knowledgeClient.ts';
import { computeDryWetDeviation } from './discoveryLogic.ts';

export type ManagerMilestoneStatus = 'completed' | 'current' | 'upcoming';

export interface ManagerMilestoneStep {
  id: string;
  order: number;
  label: string;
  shortDesc: string;
  status: ManagerMilestoneStatus;
  countHint?: string;
}

export interface ManagerBlockerItem {
  id: string;
  severity: 'high' | 'medium';
  category: 'pending_approval' | 'cro_in_flight' | 'wet_deviation' | 'compliance_frozen';
  title: string;
  detail: string;
  ctaLabel: string;
  targetAction:
    | { kind: 'evidence'; moleculeId: string }
    | { kind: 'command' }
    | { kind: 'candidates' }
    | { kind: 'pcc_modal'; moleculeId: string };
}

export interface ManagerNextAction {
  id: string;
  priority: 'P0' | 'P1' | 'P2';
  title: string;
  rationale: string;
  ctaLabel: string;
  targetAction:
    | { kind: 'evidence'; moleculeId: string }
    | { kind: 'command' }
    | { kind: 'candidates' }
    | { kind: 'pcc_modal'; moleculeId: string };
}

export interface ManagerCockpitSnapshot {
  projectId: string;
  projectName: string;
  milestones: ManagerMilestoneStep[];
  currentStageOrder: number;
  currentStageLabel: string;
  progressPct: number;
  blockers: ManagerBlockerItem[];
  nextActions: ManagerNextAction[];
  pendingProposals: AgentProposalRecord[];
  recentDeliverables: AgentProposalRecord[];
  stats: {
    totalMolecules: number;
    pccCandidatesCount: number;
    pendingApprovalCount: number;
    openCroCount: number;
    approvedDeliverablesCount: number;
  };
}

/**
 * Strictly determines whether the authenticated user role is an R&D Manager
 * eligible to view the Manager Cockpit & Milestone Review Hub.
 */
export function isRdManagerRole(role: string | null | undefined): boolean {
  const normalized = (role ?? '').trim();
  return normalized === '项目负责人';
}

export function buildManagerCockpitSnapshot(params: {
  project: ProjectInfo;
  molecules: MoleculeCandidate[];
  proposals: AgentProposalRecord[];
  croHandoffs: OpenBotCroHandoff[];
  spaceState?: PipelineSpaceState | null;
}): ManagerCockpitSnapshot {
  const { project, spaceState } = params;
  const projectMolecules = params.molecules.filter((m) => m.projectId === project.id);
  const projectProposals = params.proposals.filter((p) => p.projectId === project.id);
  const projectHandoffs = params.croHandoffs.filter((h) => h.projectId === project.id);

  const pendingProposals = projectProposals.filter((p) => p.status === 'pending_review');
  const approvedProposals = projectProposals.filter((p) => p.status === 'approved');
  const openHandoffs = projectHandoffs.filter((h) => h.status !== 'cro_acked');

  const pccMolecules = projectMolecules
    .filter((m) => m.stage === 'pcc_lock')
    .sort((a, b) => b.compositeScore - a.compositeScore);
  const wetLabMolecules = projectMolecules.filter((m) => m.stage === 'wet_lab');
  const ftoApproved = approvedProposals.some((p) => p.proposalType === 'fto_risk_review');
  const pccApproved = approvedProposals.some((p) => p.proposalType === 'pcc_readiness_draft');
  const isSpaceFrozen = spaceState?.complianceStatus === 'frozen';

  // Determine current 6-stage R&D milestone (1..6)
  let currentStageOrder = 2;
  if (isSpaceFrozen) {
    currentStageOrder = 6;
  } else if (pccMolecules.length > 0 || pccApproved) {
    currentStageOrder = 5;
  } else if (ftoApproved) {
    currentStageOrder = 4;
  } else if (wetLabMolecules.length > 0 || projectHandoffs.length > 0) {
    currentStageOrder = 3;
  } else if (projectMolecules.length > 0) {
    currentStageOrder = 2;
  } else {
    currentStageOrder = 1;
  }

  const rawSteps: Array<{ id: string; order: number; label: string; shortDesc: string; countHint?: string }> = [
    {
      id: 'init',
      order: 1,
      label: '立项与靶点',
      shortDesc: project.target,
    },
    {
      id: 'discovery',
      order: 2,
      label: '苗头与先导设计',
      shortDesc: 'AI4S 生成与 SAR 迭代',
      countHint: `${projectMolecules.length} 分子`,
    },
    {
      id: 'wet_lab',
      order: 3,
      label: '湿实验与 CRO 验证',
      shortDesc: '盲样外协与活性/ADMET 实测',
      countHint: openHandoffs.length > 0 ? `${openHandoffs.length} 在途` : `${projectHandoffs.length} 工单`,
    },
    {
      id: 'fto',
      order: 4,
      label: 'FTO 专利核查',
      shortDesc: '专利自由实施与 SOP 溯源',
      countHint: ftoApproved ? '已核查' : '待推进',
    },
    {
      id: 'pcc',
      order: 5,
      label: 'PCC 候选锁定',
      shortDesc: '证据包审阅与 21 CFR 联签',
      countHint: pccMolecules.length > 0 ? `${pccMolecules.length} 候选` : pccApproved ? '已提名' : '待提名',
    },
    {
      id: 'qa',
      order: 6,
      label: 'QA 合规归档',
      shortDesc: '冻结归档与 IND-enabling',
      countHint: isSpaceFrozen ? '已冻结归档' : '待锁库',
    },
  ];

  const milestones: ManagerMilestoneStep[] = rawSteps.map((step) => ({
    ...step,
    status:
      step.order < currentStageOrder
        ? 'completed'
        : step.order === currentStageOrder
          ? 'current'
          : 'upcoming',
  }));

  const currentStageLabel =
    milestones.find((m) => m.order === currentStageOrder)?.label ?? '苗头与先导设计';
  const progressPct = Math.round(((currentStageOrder - (isSpaceFrozen ? 0 : 0.35)) / 6) * 100);

  // Detect live blockers
  const blockers: ManagerBlockerItem[] = [];

  if (isSpaceFrozen) {
    blockers.push({
      id: 'blocker-frozen',
      severity: 'medium',
      category: 'compliance_frozen',
      title: '管线知识空间已处于 GxP 合规冻结状态',
      detail: '所有写操作已受保护拦截，如需继续新增实验或修订提案，需由 QA 合规官执行解冻。',
      ctaLabel: '前往数字人指挥台',
      targetAction: { kind: 'command' },
    });
  }

  if (pendingProposals.length > 0) {
    const firstPending = pendingProposals[0];
    blockers.push({
      id: `blocker-pending-${firstPending.proposalId}`,
      severity: 'high',
      category: 'pending_approval',
      title: `${pendingProposals.length} 条研发提案等待人工拍板`,
      detail: `最新待审：${firstPending.proposalId} · ${firstPending.title}`,
      ctaLabel: '立即审阅',
      targetAction:
        firstPending.moleculeIds[0]
          ? { kind: 'evidence', moleculeId: firstPending.moleculeIds[0] }
          : { kind: 'command' },
    });
  }

  for (const h of openHandoffs.slice(0, 2)) {
    blockers.push({
      id: `blocker-cro-${h.handoffId}`,
      severity: 'high',
      category: 'cro_in_flight',
      title: `CRO 盲样工单 ${h.taskId} 尚未回传测定表`,
      detail: `外协方：${h.croPartner} · 盲样：${h.maskedSampleCodes.join('、')} · 状态：${h.status}`,
      ctaLabel: '查看外协进度',
      targetAction: { kind: 'command' },
    });
  }

  const highDeviationMols = projectMolecules.filter((m) => {
    const dev = computeDryWetDeviation(m);
    return dev.isHighDeviation;
  });
  for (const m of highDeviationMols.slice(0, 2)) {
    const dev = computeDryWetDeviation(m);
    blockers.push({
      id: `blocker-dev-${m.id}`,
      severity: 'medium',
      category: 'wet_deviation',
      title: `${m.id} 干湿实验偏差偏高（${dev.foldText}）`,
      detail: `建议由药化负责人复核预测与实测体系差异，决定是否补测或降级。`,
      ctaLabel: `查看 ${m.id} 证据`,
      targetAction: { kind: 'evidence', moleculeId: m.id },
    });
  }

  // Derive prioritized Next Management Actions
  const nextActions: ManagerNextAction[] = [];

  if (pendingProposals.length > 0) {
    const top = pendingProposals[0];
    nextActions.push({
      id: `action-review-${top.proposalId}`,
      priority: 'P0',
      title: `审批待决提案 ${top.proposalId}（共 ${pendingProposals.length} 条）`,
      rationale: `${top.botName} 提交了「${top.title}」，请在下方成果审核台直接批准或驳回以推动流程继续。`,
      ctaLabel: top.moleculeIds[0] ? `查 ${top.moleculeIds[0]} 证据` : '前往指挥台',
      targetAction: top.moleculeIds[0]
        ? { kind: 'evidence', moleculeId: top.moleculeIds[0] }
        : { kind: 'command' },
    });
  }

  if (pccMolecules.length > 0 && !isSpaceFrozen) {
    const lead = pccMolecules[0];
    nextActions.push({
      id: `action-pcc-lock-${lead.id}`,
      priority: 'P0',
      title: `审阅 ${lead.id}（${lead.compositeScore.toFixed(1)} 分）并决策 PCC 正式锁库`,
      rationale: `${lead.id} 已进入 PCC 候选锁定阶段，请核对干湿实验、FTO 与毒理指标，确认后导出 PCC 申报包并送交 QA 双人联签。`,
      ctaLabel: `审核 ${lead.id} 证据舱`,
      targetAction: { kind: 'evidence', moleculeId: lead.id },
    });
  }

  if (openHandoffs.length > 0) {
    const first = openHandoffs[0];
    nextActions.push({
      id: `action-cro-${first.handoffId}`,
      priority: 'P1',
      title: `跟进在途 CRO 工单 ${first.taskId}（${first.maskedSampleCodes[0] ?? '盲样'}）`,
      rationale: `当前仍有 ${openHandoffs.length} 张外协工单未回传测定表，请确认外协排期或由「CRO 外协仿真代办」完成闭环。`,
      ctaLabel: '打开外协与指挥台',
      targetAction: { kind: 'command' },
    });
  }

  if (highDeviationMols.length > 0) {
    const firstDev = highDeviationMols[0];
    nextActions.push({
      id: `action-dev-${firstDev.id}`,
      priority: 'P1',
      title: `拍板异常偏差分子 ${firstDev.id} 的处理口径`,
      rationale: `${firstDev.id} 出现干湿实验高偏差，建议决策「补测复核」或「降级暂停投入」，避免算力与外协预算浪费。`,
      ctaLabel: `评估 ${firstDev.id}`,
      targetAction: { kind: 'evidence', moleculeId: firstDev.id },
    });
  }

  if (nextActions.length === 0) {
    const topMol = [...projectMolecules].sort((a, b) => b.compositeScore - a.compositeScore)[0];
    nextActions.push({
      id: 'action-steady-review',
      priority: 'P2',
      title: topMol
        ? `抽检首选分子 ${topMol.id} 的阶段成果与研发轨迹`
        : `审阅管线 ${project.code} 的候选池与阶段推进计划`,
      rationale: '当前无阻塞项，全自动研发链路通畅，可定期抽检数字人自动放行的核心成果。',
      ctaLabel: topMol ? `查看 ${topMol.id}` : '进入候选分子池',
      targetAction: topMol ? { kind: 'evidence', moleculeId: topMol.id } : { kind: 'candidates' },
    });
  }

  // Recent approved deliverables for manager spot-check & milestone audit
  const recentDeliverables = approvedProposals.slice(0, 6);

  return {
    projectId: project.id,
    projectName: project.name,
    milestones,
    currentStageOrder,
    currentStageLabel,
    progressPct,
    blockers,
    nextActions: nextActions.slice(0, 4),
    pendingProposals,
    recentDeliverables,
    stats: {
      totalMolecules: projectMolecules.length,
      pccCandidatesCount: pccMolecules.length,
      pendingApprovalCount: pendingProposals.length,
      openCroCount: openHandoffs.length,
      approvedDeliverablesCount: approvedProposals.length,
    },
  };
}

export type PortfolioHealthLevel = 'red' | 'amber' | 'green';

export interface PortfolioPipelineHealthItem {
  projectId: string;
  projectCode: string;
  projectName: string;
  target: string;
  indication: string;
  health: PortfolioHealthLevel;
  healthLabel: string;
  healthReason: string;
  currentStageOrder: number;
  currentStageLabel: string;
  progressPct: number;
  pendingApprovalCount: number;
  openCroCount: number;
  pccCandidatesCount: number;
  totalMolecules: number;
  highBlockerCount: number;
  isFrozen: boolean;
  topActionTitle: string;
  snapshot: ManagerCockpitSnapshot;
}

export interface PortfolioHealthOverview {
  totalPipelines: number;
  redCount: number;
  amberCount: number;
  greenCount: number;
  totalPendingApprovals: number;
  totalOpenCro: number;
  totalPccCandidates: number;
  items: PortfolioPipelineHealthItem[];
}

const HEALTH_SORT_ORDER: Record<PortfolioHealthLevel, number> = {
  red: 0,
  amber: 1,
  green: 2,
};

/**
 * Aggregates cross-pipeline RAG (Red / Amber / Green) health across all active R&D projects
 * for the R&D Manager Portfolio View.
 */
export function buildPortfolioHealthOverview(params: {
  projects: ProjectInfo[];
  molecules: MoleculeCandidate[];
  proposals: AgentProposalRecord[];
  croHandoffs: OpenBotCroHandoff[];
  spaces: PipelineSpaceState[];
}): PortfolioHealthOverview {
  const { projects, molecules, proposals, croHandoffs, spaces } = params;

  const items: PortfolioPipelineHealthItem[] = projects.map((project) => {
    const spaceState = spaces.find((s) => s.projectId === project.id) ?? null;
    const snapshot = buildManagerCockpitSnapshot({
      project,
      molecules,
      proposals,
      croHandoffs,
      spaceState,
    });

    const isFrozen = spaceState?.complianceStatus === 'frozen';
    const highBlockerCount = snapshot.blockers.filter((b) => b.severity === 'high').length;
    const hasDeviationBlocker = snapshot.blockers.some((b) => b.category === 'wet_deviation');

    let health: PortfolioHealthLevel = 'green';
    let healthLabel = '绿灯 · 健康推进';
    let healthReason =
      snapshot.stats.pccCandidatesCount > 0
        ? `无阻塞卡点 · 已锁定 ${snapshot.stats.pccCandidatesCount} 个 PCC 候选`
        : `推进顺畅 · 当前处于${snapshot.currentStageLabel}`;

    if (snapshot.stats.pendingApprovalCount > 0 || highBlockerCount >= 2) {
      health = 'red';
      healthLabel = '红灯 · 需立即介入';
      if (snapshot.stats.pendingApprovalCount > 0 && snapshot.stats.openCroCount > 0) {
        healthReason = `${snapshot.stats.pendingApprovalCount} 条提案待拍板，且 ${snapshot.stats.openCroCount} 笔 CRO 外协在途`;
      } else if (snapshot.stats.pendingApprovalCount > 0) {
        healthReason = `${snapshot.stats.pendingApprovalCount} 条研发提案等待管理者拍板放行`;
      } else {
        healthReason = `${snapshot.stats.openCroCount} 笔 CRO 盲样工单滞留在途，需尽快催办闭环`;
      }
    } else if (
      snapshot.stats.openCroCount > 0 ||
      hasDeviationBlocker ||
      isFrozen ||
      snapshot.stats.totalMolecules === 0
    ) {
      health = 'amber';
      healthLabel = '黄灯 · 在途跟进';
      if (snapshot.stats.openCroCount > 0) {
        healthReason = `${snapshot.stats.openCroCount} 笔 CRO 盲样测定在途，等待数据回传`;
      } else if (hasDeviationBlocker) {
        healthReason = '存在干湿实验高偏差分子，需拍板补测或降级口径';
      } else if (isFrozen) {
        healthReason = '管线空间已处于 GxP 合规冻结状态（只读保护）';
      } else {
        healthReason = '已立项，待生成首批 AI4S 候选分子';
      }
    }

    return {
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      target: project.target,
      indication: project.indication,
      health,
      healthLabel,
      healthReason,
      currentStageOrder: snapshot.currentStageOrder,
      currentStageLabel: snapshot.currentStageLabel,
      progressPct: snapshot.progressPct,
      pendingApprovalCount: snapshot.stats.pendingApprovalCount,
      openCroCount: snapshot.stats.openCroCount,
      pccCandidatesCount: snapshot.stats.pccCandidatesCount,
      totalMolecules: snapshot.stats.totalMolecules,
      highBlockerCount,
      isFrozen,
      topActionTitle: snapshot.nextActions[0]?.title ?? '当前无阻塞项，可定期抽检成果',
      snapshot,
    };
  });

  // Sort: red -> amber -> green, then higher pending approvals / open CRO first
  items.sort((a, b) => {
    const hDiff = HEALTH_SORT_ORDER[a.health] - HEALTH_SORT_ORDER[b.health];
    if (hDiff !== 0) return hDiff;
    if (b.pendingApprovalCount !== a.pendingApprovalCount) {
      return b.pendingApprovalCount - a.pendingApprovalCount;
    }
    if (b.openCroCount !== a.openCroCount) {
      return b.openCroCount - a.openCroCount;
    }
    return a.projectCode.localeCompare(b.projectCode);
  });

  return {
    totalPipelines: items.length,
    redCount: items.filter((i) => i.health === 'red').length,
    amberCount: items.filter((i) => i.health === 'amber').length,
    greenCount: items.filter((i) => i.health === 'green').length,
    totalPendingApprovals: items.reduce((sum, i) => sum + i.pendingApprovalCount, 0),
    totalOpenCro: items.reduce((sum, i) => sum + i.openCroCount, 0),
    totalPccCandidates: items.reduce((sum, i) => sum + i.pccCandidatesCount, 0),
    items,
  };
}
