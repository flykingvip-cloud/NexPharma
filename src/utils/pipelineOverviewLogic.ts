import type {
  AgentProposalRecord,
  OpenBotCroHandoff,
  PipelineSpaceState,
} from '../services/knowledgeClient.ts';
import type {
  MoleculeCandidate,
  PipelineStageId,
  ProjectInfo,
  StageConfig,
  StageHealth,
} from '../types/discovery.ts';

export interface PrimaryNextAction {
  tone: 'urgent' | 'attention' | 'ready' | 'steady';
  badge: string;
  title: string;
  detail: string;
  ctaLabel: string;
  target:
    | { kind: 'evidence'; moleculeId: string }
    | { kind: 'task'; taskId?: string }
    | { kind: 'command' }
    | { kind: 'stage'; stageId: PipelineStageId };
}

export interface LivePipelineOverviewState {
  liveStages: StageConfig[];
  recommendedStageId: PipelineStageId;
  primaryAction: PrimaryNextAction;
  pendingProposals: AgentProposalRecord[];
  recentDeliverables: AgentProposalRecord[];
  openCroHandoffs: OpenBotCroHandoff[];
}

export function buildLivePipelineOverviewState(params: {
  project: ProjectInfo;
  stages: StageConfig[];
  projectMolecules: MoleculeCandidate[];
  proposals: AgentProposalRecord[];
  croHandoffs: OpenBotCroHandoff[];
  spaceState?: PipelineSpaceState | null;
}): LivePipelineOverviewState {
  const { project, stages, projectMolecules, spaceState } = params;
  const projectProposals = params.proposals.filter((p) => p.projectId === project.id);
  const pendingProposals = projectProposals.filter((p) => p.status === 'pending_review');
  const recentDeliverables = projectProposals
    .filter((p) => p.status === 'approved')
    .slice(0, 4);
  const projectHandoffs = params.croHandoffs.filter((h) => h.projectId === project.id);
  const openCroHandoffs = projectHandoffs.filter((h) => h.status !== 'cro_acked');
  const isFrozen = Boolean(spaceState?.frozen);

  const byStage = (stageId: PipelineStageId) =>
    projectMolecules.filter((m) => m.stage === stageId);
  const anomaliesIn = (stageId: PipelineStageId) =>
    byStage(stageId).filter((m) => m.anomalyFlags.length > 0);
  const pendingOfTypes = (...types: AgentProposalRecord['proposalType'][]) =>
    pendingProposals.filter((p) => types.includes(p.proposalType));

  const liveStages: StageConfig[] = stages.map((stage) => {
    const stageMols = byStage(stage.id);
    const stageAnomalies = anomaliesIn(stage.id);
    let health: StageHealth = 'nominal';
    let blockerNote: string | undefined;

    switch (stage.id) {
      case 'target_pocket': {
        const initPending = pendingOfTypes('project_initiation');
        if (initPending.length > 0) {
          health = 'pending_review';
          blockerNote = `${initPending.length} 条管线立项提案待审批（${initPending[0].proposalId}）`;
        } else if (projectMolecules.length === 0) {
          health = 'queueing';
          blockerNote = '管线已立项，等待首批 AI4S 苗头分子生成入池';
        }
        break;
      }
      case 'generation_vs': {
        const sarPending = pendingOfTypes('sar_modification', 'retrain_trigger');
        if (sarPending.length > 0) {
          health = 'pending_review';
          blockerNote = `${sarPending.length} 条 SAR 优化/模型重训提案待拍板（${sarPending[0].proposalId}）`;
        } else if (stageAnomalies.length > 0) {
          health = 'pending_review';
          blockerNote = `${stageAnomalies.length} 个初筛分子存在异常标记待复核`;
        } else if (stageMols.some((m) => m.status === 'computing' || m.status === 'in_experiment')) {
          health = 'queueing';
          blockerNote = `${stageMols.filter((m) => m.status === 'computing' || m.status === 'in_experiment').length} 个候选分子计算评估排队中`;
        }
        break;
      }
      case 'admet_eval': {
        if (stageAnomalies.length > 0) {
          health = 'pending_review';
          blockerNote = `${stageAnomalies.length} 个候选分子存在 ADMET/毒理风险标记（${stageAnomalies
            .slice(0, 2)
            .map((m) => m.id)
            .join('、')}）待复核`;
        } else if (stageMols.some((m) => m.status === 'pending_review')) {
          health = 'pending_review';
          blockerNote = `${stageMols.filter((m) => m.status === 'pending_review').length} 个分子待多属性评审放行`;
        }
        break;
      }
      case 'retrosynthesis': {
        const ftoPending = pendingOfTypes('fto_risk_review');
        if (ftoPending.length > 0) {
          health = 'pending_review';
          blockerNote = `${ftoPending.length} 条 FTO 专利核查提案待确认（${ftoPending[0].proposalId}）`;
        } else if (stageAnomalies.length > 0) {
          health = 'pending_review';
          blockerNote = `${stageAnomalies.length} 个分子存在合成路线或专利冲突风险待处置`;
        }
        break;
      }
      case 'wet_lab': {
        const croPending = pendingOfTypes('cro_dispatch_draft');
        const stalledCro = openCroHandoffs.filter(
          (h) => h.status === 'delivery_failed' || h.followUpCount > 0,
        );
        if (stalledCro.length > 0) {
          health = 'blocked';
          blockerNote = `${stalledCro.length} 笔 CRO 外协工单（${stalledCro[0].taskId}）已催办/待重试，尚未回传测定表`;
        } else if (croPending.length > 0) {
          health = 'pending_review';
          blockerNote = `${croPending.length} 条 CRO 派单/回传提案待确认（${croPending[0].proposalId}）`;
        } else if (stageAnomalies.length > 0) {
          health = 'pending_review';
          blockerNote = `${stageAnomalies.length} 个湿实验分子存在干湿偏差超阈值（${stageAnomalies
            .slice(0, 2)
            .map((m) => m.id)
            .join('、')}），待拍板补测或降级`;
        } else if (openCroHandoffs.length > 0) {
          health = 'queueing';
          blockerNote = `${openCroHandoffs.length} 笔 CRO 盲样测定在途（${openCroHandoffs[0].taskId}），等待结果回传`;
        }
        break;
      }
      case 'pcc_lock': {
        const pccPending = pendingOfTypes('pcc_readiness_draft');
        if (pccPending.length > 0) {
          health = 'pending_review';
          blockerNote = `${pccPending.length} 条 PCC 申报证据包提案待终审拍板（${pccPending[0].proposalId}）`;
        } else if (stageMols.length > 0 && !isFrozen) {
          health = 'pending_review';
          const lead = [...stageMols].sort((a, b) => b.compositeScore - a.compositeScore)[0];
          blockerNote = `${stageMols.length} 个 PCC 候选（首选 ${lead.id}）待核验申报包并推进合规锁库`;
        }
        break;
      }
    }

    return {
      ...stage,
      health,
      blockerNote,
    };
  });

  // Auto-focus the stage that most needs manager attention
  const blockedStages = liveStages.filter((s) => s.health === 'blocked');
  const reviewStages = liveStages.filter((s) => s.health === 'pending_review');
  const populatedStages = liveStages.filter((s) => byStage(s.id).length > 0);
  const recommendedStageId: PipelineStageId =
    blockedStages[blockedStages.length - 1]?.id ??
    reviewStages[reviewStages.length - 1]?.id ??
    populatedStages[populatedStages.length - 1]?.id ??
    liveStages[0]?.id ??
    'wet_lab';

  // Derive the single highest-priority next management action (for the compact 1-line action bar)
  const anomalyMolecules = projectMolecules.filter((m) => m.anomalyFlags.length > 0);
  const pccMolecules = byStage('pcc_lock').sort((a, b) => b.compositeScore - a.compositeScore);
  const topMol = [...projectMolecules].sort((a, b) => b.compositeScore - a.compositeScore)[0];

  let primaryAction: PrimaryNextAction;
  if (pendingProposals.length > 0) {
    const top = pendingProposals[0];
    primaryAction = {
      tone: 'urgent',
      badge: `待拍板 · ${pendingProposals.length} 条`,
      title: `审批提案 ${top.proposalId}：${top.title}`,
      detail: `由 ${top.botName} 提交，可在右侧「待我拍板」直接批准或驳回，或先进入证据舱复核。`,
      ctaLabel: top.moleculeIds[0] ? `复核 ${top.moleculeIds[0]} 证据` : '前往指挥台',
      target: top.moleculeIds[0]
        ? { kind: 'evidence', moleculeId: top.moleculeIds[0] }
        : { kind: 'command' },
    };
  } else if (openCroHandoffs.length > 0) {
    const first = openCroHandoffs[0];
    primaryAction = {
      tone: 'attention',
      badge: `在途外协 · ${openCroHandoffs.length} 单`,
      title: `跟进 CRO 盲样工单 ${first.taskId}（${first.maskedSampleCodes[0] ?? '盲样'}）`,
      detail: `外协方：${first.croPartner} · 当前状态：${first.status}，待回传湿实验测定表。`,
      ctaLabel: '查看外协进度',
      target: { kind: 'task', taskId: first.taskId },
    };
  } else if (anomalyMolecules.length > 0) {
    const firstAnomaly = anomalyMolecules[0];
    primaryAction = {
      tone: 'attention',
      badge: `高风险异常 · ${anomalyMolecules.length} 项`,
      title: `处置异常分子 ${firstAnomaly.id}（${firstAnomaly.anomalyFlags[0]}）`,
      detail: '建议核对干湿实验偏差或毒理风险标记，决定补测复核还是降级止损。',
      ctaLabel: `处置 ${firstAnomaly.id}`,
      target: { kind: 'evidence', moleculeId: firstAnomaly.id },
    };
  } else if (pccMolecules.length > 0 && !isFrozen) {
    const lead = pccMolecules[0];
    primaryAction = {
      tone: 'ready',
      badge: 'PCC 门控就绪',
      title: `终审 PCC 候选 ${lead.id}（综合 ${lead.compositeScore.toFixed(1)} 分）并推进锁库`,
      detail: '当前无阻塞项，可核验 PCC 证据包并安排 QA 双人联签与合规冻结归档。',
      ctaLabel: `审阅 ${lead.id} 证据舱`,
      target: { kind: 'evidence', moleculeId: lead.id },
    };
  } else {
    primaryAction = {
      tone: 'steady',
      badge: isFrozen ? '已合规冻结' : '运行顺畅',
      title: isFrozen
        ? `${project.code} 管线空间已处于 GxP 冻结归档状态`
        : topMol
          ? `当前无阻塞项 · 可抽检首选分子 ${topMol.id} 与右侧近期阶段成果`
          : `当前无阻塞项 · 管线 ${project.code} 自动研发链路运行正常`,
      detail: isFrozen
        ? '所有写操作受保护拦截，可随时核验审计链或由 QA 合规官执行解冻。'
        : '所有已触发的数字人提案与外协工单均已闭环。',
      ctaLabel: topMol ? `抽检 ${topMol.id}` : '查看数字人指挥台',
      target: topMol ? { kind: 'evidence', moleculeId: topMol.id } : { kind: 'command' },
    };
  }

  return {
    liveStages,
    recommendedStageId,
    primaryAction,
    pendingProposals,
    recentDeliverables,
    openCroHandoffs,
  };
}
