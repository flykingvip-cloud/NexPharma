/**
 * Enterprise Pharmaceutical R&D Knowledge Asset Template Engine (v1.0).
 *
 * Standardizes every R&D knowledge asset into a 6-part reusable document:
 *  1. Classification Code & Intelligence Metadata Table (PH-SAR / PH-EXP / PH-MDL / PH-SOP)
 *  2. Executive Summary (high-density RAG & human-scannable digest)
 *  3. Source-of-Truth Business Form & Quantitative Data Snapshot Tables
 *  4. Anchored Human-in-the-Loop Review & Annotation Block
 *  5. Reusable R&D Takeaways & Retrieval Tags
 *  6. Provenance & GxP Integrity Footer (traceId, auditEventId, source)
 */

import type { MoleculeCandidate } from '../types/discovery.ts';
import { computeDryWetDeviation } from '../utils/discoveryLogic.ts';
import type { AgentProposalRecord } from './knowledgeGateway.ts';

export type KnowledgeAssetClassCode = 'PH-INI' | 'PH-SAR' | 'PH-EXP' | 'PH-MDL' | 'PH-SOP' | 'PH-CAP';

export interface StructuredKnowledgeDocument {
  docCode: string;
  classCode: KnowledgeAssetClassCode;
  cleanTitle: string;
  executiveSummary: string;
  markdown: string;
  tags: string[];
}

function sanitizeDraftTitle(rawTitle: string): string {
  return rawTitle
    .replace(/^P\d+\s*实测[:：]\s*/i, '')
    .replace(/[（(]\s*(待批准|待驳回|待审|草稿)\s*[）)]\s*$/g, '')
    .trim();
}

function formatDocCode(prefix: KnowledgeAssetClassCode, refId?: string): string {
  const cleanRef = (refId || '').replace(/[^A-Za-z0-9-]/g, '');
  const tail = cleanRef.replace(/^PROP-/i, '').replace(/^EXP-/i, '') || `${new Date().getFullYear()}-001`;
  return `${prefix}-${tail}`;
}

export function buildProposalReviewFormDocument(params: {
  proposal: AgentProposalRecord;
  decision: 'approve' | 'reject';
  actor: string;
  role: string;
  reviewNote?: string;
  auditEventId?: string;
  traceId?: string;
  molecules: MoleculeCandidate[];
  reviewedAt?: string;
}): StructuredKnowledgeDocument {
  if (params.proposal.proposalType === 'project_initiation') {
    return buildProjectInitiationCharterDocument(params);
  }
  const { proposal, decision, actor, role, molecules } = params;
  const approved = decision === 'approve';
  const statusLabel = approved ? '已批准放行' : '已驳回修订';
  const classCode: KnowledgeAssetClassCode =
    proposal.proposalType === 'retrain_trigger'
      ? 'PH-MDL'
      : proposal.proposalType === 'cro_dispatch_draft'
        ? 'PH-EXP'
        : proposal.proposalType === 'fto_risk_review'
          ? 'PH-SOP'
          : 'PH-SAR';
  const docCode = formatDocCode(classCode, proposal.proposalId);
  const baseTitle = sanitizeDraftTitle(proposal.title) || proposal.proposalId;
  const cleanTitle = `[${docCode}] ${baseTitle}（${statusLabel}）`;
  const reviewNote = params.reviewNote?.trim() || proposal.reviewNote || '无补充批注';
  const traceId = params.traceId || proposal.traceId;
  const auditEventId = params.auditEventId || 'N/A';
  const reviewedAt = params.reviewedAt || proposal.reviewedAt || new Date().toISOString();

  const matchedMolecules = proposal.moleculeIds
    .map((id) => molecules.find((m) => m.id === id))
    .filter((m): m is MoleculeCandidate => Boolean(m));

  const executiveSummary = approved
    ? `针对 ${proposal.projectId} 管线候选分子 ${proposal.moleculeIds.join('、') || 'N/A'}，经 ${actor}（${role}）复核批准「${baseTitle}」。核心结论：${proposal.rationale} 人工批注：${reviewNote}`
    : `【负样本避坑经验】针对 ${proposal.projectId} 管线候选分子 ${proposal.moleculeIds.join('、') || 'N/A'}，经 ${actor}（${role}）驳回「${baseTitle}」。驳回原因与修订方向：${reviewNote}`;

  const moleculeSummaryRows =
    matchedMolecules.length > 0
      ? matchedMolecules.map((mol) => {
          const ic50Pred = typeof mol.ic50PredNm === 'number' ? `${mol.ic50PredNm} nM` : '-';
          const ic50Wet = typeof mol.ic50WetNm === 'number' ? `${mol.ic50WetNm} nM` : '待回流';
          return `| ${mol.id} | ${mol.name} | ${mol.stage} | ${mol.compositeScore} | ${ic50Pred} | ${ic50Wet} | ${mol.saScore} | ${mol.modelVersion} / ${mol.dataSnapshotId} |`;
        })
      : [`| ${proposal.moleculeIds.join(', ') || '-'} | - | - | - | - | - | - | - |`];

  const dryWetRows: string[] = [];
  for (const mol of matchedMolecules) {
    for (const metric of mol.dryWetMetrics ?? []) {
      const dev = computeDryWetDeviation(metric);
      const wetVal = metric.wetMeasured !== null ? `${metric.wetMeasured} ${metric.unit}` : '待回流';
      const foldText = dev.hasWetData && dev.foldChange !== null ? `${dev.foldChange.toFixed(1)}x` : '-';
      const flag = dev.isHighDeviation ? '高偏差预警' : dev.hasWetData ? '正常' : '待验证';
      dryWetRows.push(
        `| ${mol.id} | ${metric.label} | ${metric.predicted} ${metric.unit} | ${wetVal} | ${foldText} | ${flag} |`,
      );
    }
  }

  const riskLines: string[] = [];
  for (const mol of matchedMolecules) {
    if (mol.anomalyFlags?.length) {
      riskLines.push(`- **${mol.id} 异常预警**：${mol.anomalyFlags.join('；')}`);
    }
    const locked = mol.modificationSites?.filter((s) => s.locked).map((s) => s.label) ?? [];
    if (locked.length > 0) {
      riskLines.push(`- **${mol.id} 锁定修饰位点**：${locked.join('、')}`);
    }
    if (mol.patentReferences?.length) {
      const refs = mol.patentReferences
        .slice(0, 3)
        .map((p) => `${p.patentNo}（${p.assignee} · FTO 风险：${p.ftoRisk} · 相似度 ${(p.similarity * 100).toFixed(0)}%）`)
        .join('；');
      riskLines.push(`- **${mol.id} 关联专利 FTO**：${refs}`);
    }
  }

  const actionPayloadEntries = Object.entries(proposal.actionPayload ?? {});
  const actionPayloadTable =
    actionPayloadEntries.length > 0
      ? [
          '| 参数项 | 参数值 |',
          '|---|---|',
          ...actionPayloadEntries.map(([k, v]) => `| ${k} | ${typeof v === 'string' ? v : JSON.stringify(v)} |`),
        ].join('\n')
      : '（无额外结构化执行参数，按标准阶段门控推进）';

  const takeawayBullet = approved
    ? `- **可复用正向策略**：在 ${proposal.projectId} 管线针对 ${proposal.moleculeIds.join('、') || '目标骨架'}，优先采纳「${baseTitle}」（${proposal.rationale}）。`
    : `- **可复用避坑规则（负样本）**：在 ${proposal.projectId} 管线避免重复尝试「${baseTitle}」；复核风险点：${reviewNote}`;

  const tags = Array.from(
    new Set([
      `class:${classCode}`,
      `doc:${docCode}`,
      `pipeline:${proposal.projectId}`,
      `proposal:${proposal.proposalType}`,
      `outcome:${approved ? 'approved' : 'rejected'}`,
      `risk:${proposal.riskTier}`,
      `bot:${proposal.botId}`,
      ...proposal.moleculeIds.map((m) => `mol:${m}`),
    ]),
  );

  const markdown = [
    `# ${cleanTitle}`,
    '',
    '## 一、文档分类编码与情报元信息',
    '',
    '| 字段 | 内容 |',
    '|---|---|',
    `| 文档分类编码 | \`${docCode}\`（${classCode} · 业务表单与人工批注归档） |`,
    `| 所属管线 / 空间 | ${proposal.projectId} / \`${proposal.spaceId}\` |`,
    `| 资产状态 | **${statusLabel}**（${approved ? '已写入 L3 正向提权' : '已标记 L2/L3 负样本降权'}） |`,
    `| 保密等级 / 模型通道 | \`CONFIDENTIAL_IP\` / \`PRIVATE_VPC_ONLY\` |`,
    `| 发起数字人 / 责任人 | ${proposal.botName}（\`${proposal.botId}\`） / 复核负责人：${actor}（${role}） |`,
    `| 关联提案 / 关联分子 | \`${proposal.proposalId}\` / ${proposal.moleculeIds.join('、') || 'N/A'} |`,
    `| 复核时间 | ${reviewedAt} |`,
    '',
    '## 二、核心情报摘要（Executive Summary）',
    '',
    `> ${executiveSummary}`,
    '',
    '## 三、原始业务工作表单与实时量化数据快照',
    '',
    '### 3.1 候选分子实时综合属性快照',
    '',
    '| 分子 ID | 名称 | 阶段 | 综合评分 | AI 预测 IC50 | 湿实验实测 IC50 | 合成可达性 SA | 模型/快照版本 |',
    '|---|---|---|---|---|---|---|---|',
    ...moleculeSummaryRows,
    '',
    ...(dryWetRows.length > 0
      ? [
          '### 3.2 干湿实验指标与偏差核验表',
          '',
          '| 分子 ID | 关键指标 | AI 预测值 | 湿实验实测值 | 干湿偏差 | 状态 |',
          '|---|---|---|---|---|---|',
          ...dryWetRows,
          '',
        ]
      : []),
    ...(riskLines.length > 0
      ? ['### 3.3 风险警示、锁定修饰位点与专利 FTO 摘录', '', ...riskLines, '']
      : []),
    '### 3.4 数字人提案依据与拟执行参数',
    '',
    `- **提案类型**：${proposal.proposalType}（风险门控：\`${proposal.riskTier}\`）`,
    `- **科学依据**：${proposal.rationale}`,
    '',
    actionPayloadTable,
    '',
    '## 四、人工复核决策与批注区（Anchored Human Review）',
    '',
    '| 复核项 | 结论与记录 |',
    '|---|---|',
    `| 最终决策 | **${statusLabel}**（\`${approved ? 'APPROVED' : 'REJECTED'}\`） |`,
    `| 复核负责人 | ${actor}（${role}） |`,
    `| 人工批注意见 | ${reviewNote} |`,
    `| 电子签名含义 | ${approved ? `科学家复核批准数字人 (${proposal.botId}) 提案放行` : `科学家驳回数字人 (${proposal.botId}) 提案并要求修订`} |`,
    `| 合规追踪号 | \`traceId=${traceId}\` · \`auditEventId=${auditEventId}\` |`,
    '',
    '## 五、可复用经验提炼与检索情报标签',
    '',
    takeawayBullet,
    `- **检索标签**：${tags.map((t) => `\`${t}\``).join(' ')}`,
    '',
  ].join('\n');

  return {
    docCode,
    classCode,
    cleanTitle,
    executiveSummary,
    markdown,
    tags,
  };
}

export function buildWetLabOrderFormDocument(params: {
  orderId: string;
  projectId: string;
  spaceId: string;
  vendorName: string;
  assayType: string;
  sampleMg: string;
  dilutionSpec: string;
  controlSpec: string;
  actor: string;
  role: string;
  molecules: MoleculeCandidate[];
  moleculeIds: string[];
  traceId?: string;
}): StructuredKnowledgeDocument {
  const docCode = formatDocCode('PH-EXP', params.orderId);
  const cleanTitle = `[${docCode}] ${params.assayType} 湿实验派单工作表（${params.moleculeIds.join('、')}）`;
  const executiveSummary = `由 ${params.actor}（${params.role}）向「${params.vendorName}」派发 ${params.assayType} 工单 ${params.orderId}，覆盖候选分子 ${params.moleculeIds.join('、')}（单样 ${params.sampleMg}，${params.dilutionSpec}），用于湿实验验证与干湿偏差校准。`;

  const molRows = params.moleculeIds.map((id, idx) => {
    const mol = params.molecules.find((m) => m.id === id);
    const blindCode = `BLD-${params.projectId.replace(/^PRJ-/, '')}-${String(idx + 1).padStart(2, '0')}`;
    return `| ${blindCode} | ${id} | ${mol?.name ?? '-'} | ${params.sampleMg} | ${mol?.ic50PredNm ? `${mol.ic50PredNm} nM` : '-'} | 待回传 |`;
  });

  const tags = [
    'class:PH-EXP',
    `doc:${docCode}`,
    `pipeline:${params.projectId}`,
    `order:${params.orderId}`,
    ...params.moleculeIds.map((m) => `mol:${m}`),
  ];

  const markdown = [
    `# ${cleanTitle}`,
    '',
    '## 一、文档分类编码与情报元信息',
    '',
    '| 字段 | 内容 |',
    '|---|---|',
    `| 文档分类编码 | \`${docCode}\`（PH-EXP · 原始湿实验派单表单） |`,
    `| 所属管线 / 空间 | ${params.projectId} / \`${params.spaceId}\` |`,
    `| 派单负责人 | ${params.actor}（${params.role}） |`,
    `| 执行平台 / 外协单位 | ${params.vendorName} |`,
    `| 合规脱敏原则 | 对外仅传递脱敏盲样编号，严禁外泄内部未公开结构式（SMILES） |`,
    `| 追踪号 | \`${params.traceId || 'N/A'}\` |`,
    '',
    '## 二、核心情报摘要（Executive Summary）',
    '',
    `> ${executiveSummary}`,
    '',
    '## 三、原始实验派单参数表',
    '',
    '| 表单项 | 标准配置 |',
    '|---|---|',
    `| 工单编号 | \`${params.orderId}\` |`,
    `| 实验类型 | ${params.assayType} |`,
    `| 样品用量 | ${params.sampleMg} |`,
    `| 稀释梯度设计 | ${params.dilutionSpec} |`,
    `| 阴/阳性对照设计 | ${params.controlSpec} |`,
    '',
    '### 派单盲样与分子清单（含结果回流占位区）',
    '',
    '| 脱敏盲样编号 | 内部编号 | 分子名称 | 派发样量 | AI 预测 IC50 | 湿实验实测结果 |',
    '|---|---|---|---|---|---|',
    ...molRows,
    '',
    '## 四、后续结果回流与复核批注区',
    '',
    '- **当前状态**：已派发待回传（CRO 回传 CSV 并通过 Plate QC 校验后将追加实测数据与偏差复核批注）。',
    `- **检索标签**：${tags.map((t) => `\`${t}\``).join(' ')}`,
    '',
  ].join('\n');

  return {
    docCode,
    classCode: 'PH-EXP',
    cleanTitle,
    executiveSummary,
    markdown,
    tags,
  };
}

export function buildModelReleaseCardDocument(params: {
  projectId: string;
  spaceId: string;
  version: string;
  previousVersion: string;
  strategy: string;
  wetSampleCount: number;
  outlierCount: number;
  rmseBefore: number;
  rmseAfter: number;
  admetMae: number;
  hitRatePct: number;
  actor: string;
  role: string;
  traceId?: string;
}): StructuredKnowledgeDocument {
  const docCode = formatDocCode('PH-MDL', `${params.projectId.replace(/^PRJ-/, '')}-${params.version}`);
  const cleanTitle = `[${docCode}] 主动学习模型发布卡（${params.projectId} ${params.version}）`;
  const executiveSummary = `${params.projectId} 管线主动学习模型由 ${params.previousVersion} 升级至 ${params.version}（策略：${params.strategy}），纳入 ${params.wetSampleCount} 条湿实验真值与 ${params.outlierCount} 条高偏差案例，pIC50 RMSE 由 ${params.rmseBefore} 收敛至 ${params.rmseAfter} log，ADMET MAE ${params.admetMae}，命中率提升至 ${params.hitRatePct}%。`;
  const tags = [
    'class:PH-MDL',
    `doc:${docCode}`,
    `pipeline:${params.projectId}`,
    `model:${params.version}`,
    'active_learning',
  ];

  const markdown = [
    `# ${cleanTitle}`,
    '',
    '## 一、文档分类编码与情报元信息',
    '',
    '| 字段 | 内容 |',
    '|---|---|',
    `| 文档分类编码 | \`${docCode}\`（PH-MDL · AI4S 模型发布卡 Model Card） |`,
    `| 所属管线 / 空间 | ${params.projectId} / \`${params.spaceId}\` |`,
    `| 发布负责人 | ${params.actor}（${params.role}） |`,
    `| 模型版本演进 | \`${params.previousVersion}\` → **\`${params.version}\`** |`,
    `| 追踪号 | \`${params.traceId || 'N/A'}\` |`,
    '',
    '## 二、核心情报摘要（Executive Summary）',
    '',
    `> ${executiveSummary}`,
    '',
    '## 三、模型重训指标对比表（Model Card）',
    '',
    '| 评估维度 | 上一版本 (' + params.previousVersion + ') | 本次发布 (' + params.version + ') | 变化说明 |',
    '|---|---|---|---|',
    `| 活性预测 pIC50 RMSE | ${params.rmseBefore} log | **${params.rmseAfter} log** | 预测误差收敛 ${(params.rmseBefore - params.rmseAfter).toFixed(2)} log |`,
    `| ADMET MAE | - | **${params.admetMae}** | 多参数成药性校准完成 |`,
    `| 高活性候选命中率 | - | **${params.hitRatePct}%** | 满足下一轮 DMTA 筛选基线 |`,
    `| 新增湿实验真值 / 离群加权 | - | ${params.wetSampleCount} 条 / ${params.outlierCount} 条 | 策略：${params.strategy} |`,
    '',
    '## 四、可复用建模经验与检索标签',
    '',
    `- **校准策略经验**：在 ${params.projectId} 管线中，对干湿偏差 ≥ 5x 的离群样本采用「${params.strategy}」可有效降低 pIC50 预测方差。`,
    `- **检索标签**：${tags.map((t) => `\`${t}\``).join(' ')}`,
    '',
  ].join('\n');

  return {
    docCode,
    classCode: 'PH-MDL',
    cleanTitle,
    executiveSummary,
    markdown,
    tags,
  };
}

export function buildProjectInitiationCharterDocument(params: {
  proposal: AgentProposalRecord;
  decision: 'approve' | 'reject';
  actor: string;
  role: string;
  reviewNote?: string;
  auditEventId?: string;
  traceId?: string;
  reviewedAt?: string;
}): StructuredKnowledgeDocument {
  const { proposal, decision, actor, role } = params;
  const approved = decision === 'approve';
  const statusLabel = approved ? '已批准立项' : '立项驳回修订';
  const payload = proposal.actionPayload ?? {};
  const projectName = String(payload.name || proposal.title || proposal.projectId);
  const target = String(payload.target || '待补充靶点');
  const indication = String(payload.indication || '待补充适应症');
  const modality = String(payload.modality || 'small_molecule');
  const mechanism = String(payload.mechanism || '选择性靶向小分子抑制剂');
  const leadScientist = String(payload.leadScientist || actor);
  const tppIc50 = payload.tppIc50MaxNm !== undefined ? `≤ ${payload.tppIc50MaxNm} nM` : '≤ 15 nM';
  const tppHerg = payload.tppHergMinUm !== undefined ? `≥ ${payload.tppHergMinUm} μM` : '≥ 30 μM';
  const tppNotes = String(payload.tppNotes || '按企业标准小分子/多肽 PCC 准入基线执行');
  const docCode = formatDocCode('PH-INI', proposal.projectId.replace(/^PRJ-/, '') || proposal.proposalId);
  const cleanTitle = `[${docCode}] ${projectName} · 研发管线立项任务书（${statusLabel}）`;
  const reviewNote = params.reviewNote?.trim() || proposal.reviewNote || '确认立项参数无误，启动 AI 驱动项目管理自动化闭环。';
  const traceId = params.traceId || proposal.traceId;
  const auditEventId = params.auditEventId || 'N/A';
  const reviewedAt = params.reviewedAt || proposal.reviewedAt || new Date().toISOString();

  const executiveSummary = approved
    ? `经用户与数字人（${proposal.botName}）对话确认立项细节后，由 ${actor}（${role}）正式签核批准管线 ${proposal.projectId}（${projectName}，靶点 ${target}，适应症 ${indication}）立项。系统已自动在灵犀药枢建项、在 KnowledgeOS 开通隔离知识空间 ${proposal.spaceId}，并移交 DMTA 守护数字人进入 AI 驱动研发自动化闭环。`
    : `管线 ${proposal.projectId}（${projectName}）立项草案被 ${actor}（${role}）驳回修订。驳回原因：${reviewNote}`;

  const tags = [
    'class:PH-INI',
    `doc:${docCode}`,
    `pipeline:${proposal.projectId}`,
    `space:${proposal.spaceId}`,
    `target:${target}`,
    `decision:${decision}`,
    'project_initiation',
  ];

  const markdown = [
    `# ${cleanTitle}`,
    '',
    '## 一、文档分类编码与立项元信息',
    '',
    '| 字段 | 内容 |',
    '|---|---|',
    `| 文档分类编码 | \`${docCode}\`（PH-INI · 研发管线立项任务书） |`,
    `| 管线 ID / 隔离知识空间 | **${proposal.projectId}** / \`${proposal.spaceId}\` |`,
    `| 立项审批状态 | **${statusLabel}**（关联提案 \`${proposal.proposalId}\`） |`,
    `| 靶点 / 作用机制 | ${target} · ${mechanism} |`,
    `| 目标适应症 / 分子模态 | ${indication} · \`${modality}\` |`,
    `| 项目首席科学家 | ${leadScientist} |`,
    `| 对话起草数字人 | ${proposal.botName} (\`${proposal.botId}\`) |`,
    `| 人工确认签核人 | ${actor}（${role}） · ${reviewedAt} |`,
    `| 审计事件 / 追踪号 | \`${auditEventId}\` · \`${traceId}\` |`,
    '',
    '## 二、立项核心摘要（Executive Summary）',
    '',
    `> ${executiveSummary}`,
    '',
    '## 三、立项依据与目标产品特征（TPP）准入门槛表',
    '',
    `> **立项科学依据**：${proposal.rationale}`,
    '',
    '| 关键成药性维度 | 立项 TPP 准入门槛 | 管控方式 |',
    '|---|---|---|',
    `| 靶点活性 (IC50) | ${tppIc50} | DMTA 自动筛选 + 湿实验双盲校准 |`,
    `| 心脏安全性 (hERG IC50) | ${tppHerg} | ADMET 预测门控 + SOP-TOX-004 |`,
    `| 合成可行性与 CMC 备注 | ${tppNotes} | 逆合成路线评估 + CRO 盲样派发 |`,
    '',
    '## 四、人工立项确认与电子签核批注',
    '',
    `- **签核结论**：${approved ? '同意立项并移交 AI 驱动项目管理闭环' : '退回数字人修订立项参数'}`,
    `- **签核批注**：${reviewNote}`,
    `- **签核人 / 角色**：${actor}（${role}）`,
    '',
    '## 五、AI 驱动项目管理自动化交接清单',
    '',
    approved
      ? [
          `- **Step 1（建项落盘）**：灵犀药枢已自动创建管线 \`${proposal.projectId}\` 并写入初始 TPP 配置。`,
          `- **Step 2（隔离建库）**：KnowledgeOS 已开通专属知识空间 \`${proposal.spaceId}\` 并实时投影至 OpenBot 知识宇宙。`,
          `- **Step 3（自动启动 DMTA）**：已触发 \`AGENT_PROPOSAL_APPROVED\` 事件路由至 **DMTA 与算力守护数字人 (\`bot_medchem_designer\`)** 启动 Round 1 靶点评估与首轮分子生成，关键里程碑保持人类门控审批。`,
        ].join('\n')
      : `- **后续动作**：已退回起草数字人 \`${proposal.botId}\`，待用户与数字人重新确认立项参数后再次提交。`,
    '',
    `- **检索标签**：${tags.map((t) => `\`${t}\``).join(' ')}`,
    '',
  ].join('\n');

  return {
    docCode,
    classCode: 'PH-INI',
    cleanTitle,
    executiveSummary,
    markdown,
    tags,
  };
}
