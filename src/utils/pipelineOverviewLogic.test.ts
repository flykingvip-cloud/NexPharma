import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_MOLECULES, PIPELINE_STAGES, PROJECTS } from '../data/seedData.ts';
import type { AgentProposalRecord, OpenBotCroHandoff } from '../services/knowledgeClient.ts';
import { buildLivePipelineOverviewState } from './pipelineOverviewLogic.ts';

test('buildLivePipelineOverviewState clears stale wet_lab blocker when all CRO handoffs are acked and prioritizes PCC review', () => {
  const kras = PROJECTS.find((p) => p.id === 'PRJ-KRAS-G12D')!;
  const cleanMols = INITIAL_MOLECULES.filter((m) => m.projectId === kras.id).map((m) => ({
    ...m,
    anomalyFlags: [],
  }));
  const ackedHandoffs: OpenBotCroHandoff[] = [
    {
      handoffId: 'OB-CRO-046',
      taskId: 'EXP-2026-046',
      spaceId: 'SPC-KRAS-G12D',
      projectId: kras.id,
      pipelineCode: kras.code,
      croPartner: '内部肿瘤细胞学平台',
      taskType: '体外生化/细胞测定',
      assignedBotId: 'openbot-cro-coordinator',
      assignedBotName: 'CRO 外协协调数字人',
      status: 'cro_acked',
      deliveryMode: 'live_webhook',
      maskedSampleCodes: ['LOT-MASKED-MF-112'],
      sampleAmountMg: 10,
      dueDate: '2026-12-20',
      priority: '高',
      emailDraft: { toHint: '', subject: '', bodyPreview: '', smilesRedacted: true },
      nextFollowUpAt: '',
      followUpCount: 2,
      lastError: null,
      createdAt: '2026-12-07 08:41:53',
      updatedAt: '2026-12-07 09:48:13',
      traceId: 'trc_46',
      timeline: [],
    },
  ];

  const state = buildLivePipelineOverviewState({
    project: kras,
    stages: PIPELINE_STAGES,
    projectMolecules: cleanMols,
    proposals: [],
    croHandoffs: ackedHandoffs,
    spaceState: null,
  });

  const wetStage = state.liveStages.find((s) => s.id === 'wet_lab')!;
  const pccStage = state.liveStages.find((s) => s.id === 'pcc_lock')!;
  assert.equal(wetStage.health, 'nominal');
  assert.equal(wetStage.blockerNote, undefined);
  assert.equal(pccStage.health, 'pending_review');
  assert.equal(state.recommendedStageId, 'pcc_lock');
  assert.equal(state.primaryAction.tone, 'ready');
  assert.ok(state.primaryAction.title.includes('PCC 候选'));
});

test('buildLivePipelineOverviewState elevates pending proposal to urgent primary action and focuses blocked CRO stage', () => {
  const kras = PROJECTS.find((p) => p.id === 'PRJ-KRAS-G12D')!;
  const mols = INITIAL_MOLECULES.filter((m) => m.projectId === kras.id);
  const proposals: AgentProposalRecord[] = [
    {
      proposalId: 'PROP-2026-099',
      projectId: kras.id,
      spaceId: 'SPC-KRAS-G12D',
      pipelineCode: kras.code,
      botId: 'bot_fto_analyst',
      botName: 'FTO 专利核查数字人',
      proposalType: 'fto_risk_review',
      title: 'MF-108 FTO 专利规避方案待拍板',
      rationale: '需负责人确认权利要求边界',
      moleculeIds: ['MF-108'],
      confidenceScore: 0.93,
      citations: [],
      riskTier: 'gxp_human_gate',
      status: 'pending_review',
      createdAt: '2026-12-07 10:00:00',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      traceId: 'trc_99',
      actionPayload: {},
    },
  ];
  const stalledHandoffs: OpenBotCroHandoff[] = [
    {
      handoffId: 'OB-CRO-099',
      taskId: 'EXP-2026-099',
      spaceId: 'SPC-KRAS-G12D',
      projectId: kras.id,
      pipelineCode: kras.code,
      croPartner: '药明康德',
      taskType: '体外生化/细胞测定',
      assignedBotId: 'openbot-cro-coordinator',
      assignedBotName: 'CRO 外协协调数字人',
      status: 'followup_sent',
      deliveryMode: 'live_webhook',
      maskedSampleCodes: ['LOT-MASKED-MF-108'],
      sampleAmountMg: 10,
      dueDate: '2026-12-20',
      priority: '高',
      emailDraft: { toHint: '', subject: '', bodyPreview: '', smilesRedacted: true },
      nextFollowUpAt: '2026-12-08 10:00:00',
      followUpCount: 1,
      lastError: null,
      createdAt: '2026-12-07 09:00:00',
      updatedAt: '2026-12-07 09:30:00',
      traceId: 'trc_cro_99',
      timeline: [],
    },
  ];

  const state = buildLivePipelineOverviewState({
    project: kras,
    stages: PIPELINE_STAGES,
    projectMolecules: mols,
    proposals,
    croHandoffs: stalledHandoffs,
  });

  assert.equal(state.primaryAction.tone, 'urgent');
  assert.ok(state.primaryAction.title.includes('PROP-2026-099'));
  assert.equal(state.recommendedStageId, 'wet_lab');
  assert.equal(state.liveStages.find((s) => s.id === 'wet_lab')?.health, 'blocked');
  assert.equal(state.pendingProposals.length, 1);
});
