import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_MOLECULES, PROJECTS } from '../data/seedData.ts';
import type { AgentProposalRecord, OpenBotCroHandoff } from '../services/knowledgeClient.ts';
import { buildManagerCockpitSnapshot, isRdManagerRole } from './managerCockpitLogic.ts';

test('isRdManagerRole strictly allows only 项目负责人 (R&D Manager)', () => {
  assert.equal(isRdManagerRole('项目负责人'), true);
  assert.equal(isRdManagerRole('药物化学'), false);
  assert.equal(isRdManagerRole('IP 法务'), false);
  assert.equal(isRdManagerRole('QA 合规官'), false);
  assert.equal(isRdManagerRole('外部 CRO'), false);
  assert.equal(isRdManagerRole(''), false);
  assert.equal(isRdManagerRole(null), false);
});

test('buildManagerCockpitSnapshot derives PCC stage, blockers, and P0 next actions for KRAS G12D', () => {
  const kras = PROJECTS.find((p) => p.id === 'PRJ-KRAS-G12D')!;
  const mockProposals: AgentProposalRecord[] = [
    {
      proposalId: 'PROP-TEST-1',
      projectId: 'PRJ-KRAS-G12D',
      spaceId: 'SPC-KRAS-G12D',
      botId: 'bot_pcc_writer',
      botName: 'PCC 申报材料编撰数字人',
      proposalType: 'pcc_readiness_draft',
      title: 'MF-108 PCC 证据包终审',
      rationale: '指标全面达标',
      moleculeIds: ['MF-108'],
      confidenceScore: 0.94,
      riskTier: 'medium',
      status: 'pending_review',
      createdAt: '2026-12-07 08:30:00',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      traceId: 'trc_test_1',
      actionPayload: {},
    },
    {
      proposalId: 'PROP-TEST-2',
      projectId: 'PRJ-KRAS-G12D',
      spaceId: 'SPC-KRAS-G12D',
      botId: 'bot_fto_analyst',
      botName: '专利 FTO 与文献核查数字人',
      proposalType: 'fto_risk_review',
      title: 'MF-108 FTO 低风险核查通过',
      rationale: '权利要求规避完成',
      moleculeIds: ['MF-108'],
      confidenceScore: 0.92,
      riskTier: 'low',
      status: 'approved',
      createdAt: '2026-12-07 08:00:00',
      reviewedBy: 'IP/专利与注册助理（OpenBot 前端）',
      reviewedAt: '2026-12-07 08:00:05',
      reviewNote: '自动核准',
      traceId: 'trc_test_2',
      actionPayload: {},
    },
  ];
  const mockHandoffs: OpenBotCroHandoff[] = [
    {
      handoffId: 'OB-CRO-046',
      taskId: 'EXP-2026-046',
      spaceId: 'SPC-KRAS-G12D',
      projectId: 'PRJ-KRAS-G12D',
      pipelineCode: 'NP-KRAS-G12D',
      croPartner: '药明康德 · 体外药理中心',
      taskType: '体外生化/细胞测定',
      assignedBotId: 'openbot-cro-coordinator',
      assignedBotName: 'CRO 外协协调数字人',
      status: 'followup_sent',
      deliveryMode: 'live_webhook',
      maskedSampleCodes: ['LOT-MASKED-MF-112'],
      sampleAmountMg: 10,
      dueDate: '2026-12-20',
      priority: '高',
      emailDraft: { toHint: '', subject: '', bodyPreview: '', smilesRedacted: true },
      nextFollowUpAt: '2026-12-08 10:00:00',
      followUpCount: 1,
      lastError: null,
      createdAt: '2026-12-07 08:00:00',
      updatedAt: '2026-12-07 08:10:00',
      traceId: 'trc_cro_46',
      timeline: [],
    },
  ];

  const snap = buildManagerCockpitSnapshot({
    project: kras,
    molecules: INITIAL_MOLECULES,
    proposals: mockProposals,
    croHandoffs: mockHandoffs,
  });

  assert.equal(snap.currentStageOrder, 5);
  assert.equal(snap.currentStageLabel, 'PCC 候选锁定');
  assert.equal(snap.pendingProposals.length, 1);
  assert.equal(snap.recentDeliverables.length, 1);
  assert.equal(snap.stats.openCroCount, 1);
  assert.ok(snap.blockers.some((b) => b.category === 'pending_approval'));
  assert.ok(snap.blockers.some((b) => b.category === 'cro_in_flight'));
  assert.equal(snap.nextActions[0]?.priority, 'P0');
  assert.ok(snap.nextActions.some((a) => a.title.includes('MF-108')));
});
