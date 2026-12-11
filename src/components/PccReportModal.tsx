import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileText, Lock, ShieldCheck, X } from 'lucide-react';
import type {
  AssayImportBatch,
  CompoundBatch,
  ElectronicSignatureRecord,
  MoleculeCandidate,
  ProjectInfo,
  ReviewAnnotation,
  RiskVerificationRecord,
  TppProfile,
  TranslationalIndDossier,
} from '../types/discovery';
import { IndTranslationalPanel } from './IndTranslationalPanel';
import type {
  HashChainedAuditEvent,
  KnowledgeAssetHit,
  OpenBotIdentity,
  PipelineSpaceState,
} from '../services/knowledgeClient';
import {
  computeDryWetDeviation,
  evaluateTppCompliance,
  getMoleculeInventorySummary,
  getMoleculeRGroup,
  MODALITY_LABELS,
  STAGE_LABELS,
  STATUS_LABELS,
} from '../utils/discoveryLogic';

interface PccReportModalProps {
  isOpen: boolean;
  project: ProjectInfo;
  molecule: MoleculeCandidate;
  tppProfile: TppProfile;
  verifiedRisks: Record<string, RiskVerificationRecord>;
  annotations: ReviewAnnotation[];
  assayBatches: AssayImportBatch[];
  compoundBatches?: CompoundBatch[];
  electronicSignatures?: ElectronicSignatureRecord[];
  assets: KnowledgeAssetHit[];
  auditEvents: HashChainedAuditEvent[];
  chainValid: boolean;
  spaceState: PipelineSpaceState | null;
  identity: OpenBotIdentity;
  onAuditChanged?: () => void;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'default' | 'error') => void;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const PccReportModal: React.FC<PccReportModalProps> = ({
  isOpen,
  project,
  molecule,
  tppProfile,
  verifiedRisks,
  annotations,
  assayBatches,
  compoundBatches = [],
  electronicSignatures = [],
  assets,
  auditEvents,
  chainValid,
  spaceState,
  identity,
  onAuditChanged,
  onClose,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'pcc' | 'ind'>('pcc');
  const [indDossier, setIndDossier] = useState<TranslationalIndDossier | null>(null);
  const tppEval = useMemo(
    () => evaluateTppCompliance(molecule, tppProfile),
    [molecule, tppProfile],
  );
  const rGroup = useMemo(() => getMoleculeRGroup(molecule), [molecule]);

  const molAnnotations = useMemo(
    () =>
      annotations.filter(
        (a) => a.projectId === project.id && a.targetId === molecule.id,
      ),
    [annotations, project.id, molecule.id],
  );

  const projectBatches = useMemo(
    () => assayBatches.filter((b) => b.projectId === project.id),
    [assayBatches, project.id],
  );

  const molCompoundBatches = useMemo(
    () => compoundBatches.filter((b) => b.moleculeId === molecule.id),
    [compoundBatches, molecule.id],
  );
  const inventorySummary = useMemo(
    () => getMoleculeInventorySummary(molecule.id, compoundBatches),
    [molecule.id, compoundBatches],
  );
  const molSignatures = useMemo(
    () => electronicSignatures.filter((s) => s.moleculeId === molecule.id),
    [electronicSignatures, molecule.id],
  );

  const molAssets = useMemo(
    () =>
      assets.filter(
        (a) =>
          a.moleculeIds.includes(molecule.id) ||
          a.category === '专利 FTO' ||
          a.category === '内部 SOP',
      ),
    [assets, molecule.id],
  );

  const molRiskSignoffs = useMemo(
    () =>
      Object.entries(verifiedRisks)
        .filter(([k, v]) => k.startsWith(`${molecule.id}:`) && v.checked)
        .map(([k, v]) => ({ key: k.replace(`${molecule.id}:`, ''), ...v })),
    [verifiedRisks, molecule.id],
  );

  if (!isOpen) return null;

  const generatedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const spaceId = spaceState?.spaceId ?? `SPC-${project.code.replace(/^PRJ-/, '')}`;

  const buildMarkdownReport = (): string => {
    const lines: string[] = [
      `# 灵犀药枢-NexPharma · PCC 候选化合物决策与 Pre-IND 证据评审报告`,
      ``,
      `- **候选分子**：\`${molecule.id}\` — ${molecule.name}`,
      `- **研发管线**：${project.code} · ${project.name}（${project.indication}）`,
      `- **当前阶段与状态**：${STAGE_LABELS[molecule.stage]} / ${STATUS_LABELS[molecule.status]}（模态：${MODALITY_LABELS[molecule.modality]}）`,
      `- **母核与 R-Group 分解**：${rGroup.coreScaffold} | R1: ${rGroup.r1} | R2: ${rGroup.r2}`,
      `- **结构式 / 序列**：\`${molecule.smilesOrSeq}\``,
      `- **模型与快照溯源**：${molecule.modelVersion} · ${molecule.dataSnapshotId} · 隔离空间 \`${spaceId}\``,
      `- **报告导出人 / 时间**：${identity.actor} (${identity.role}) · ${generatedAt}`,
      `- **合规冻结与审计链**：${spaceState?.frozen ? `已冻结（${spaceState.freezeReason}）` : '活跃研发态'} · SHA-256 哈希链${chainValid ? '校验完整无篡改' : '异常'}（共 ${auditEvents.length} 条事件）`,
      ``,
      `## 1. 管线 TPP 达标矩阵与 MPO 加权评分`,
      ``,
      `- **MPO 加权综合分**：**${tppEval.mpoScore}**（原始综合分 ${molecule.compositeScore} ± ${molecule.scoreUncertainty}）`,
      `- **TPP 达标情况**：**${tppEval.passedCount} / ${tppEval.totalCount}**（${tppEval.passRatePct}%）`,
      ``,
      `| 评估维度 | 当前值 | 管线目标阈值 | 判定 |`,
      `| --- | --- | --- | --- |`,
      ...tppEval.checks.map(
        (c) => `| ${c.label} | ${c.actual} | ${c.target} | ${c.passed ? '达标' : '未达标'} |`,
      ),
      ``,
      `## 2. 干湿实验对照与 Assay QC 溯源`,
      ``,
      `| 指标 | 预测值 (95% CI) | 湿实验实测 | 偏差判定 | 数据来源/协议 |`,
      `| --- | --- | --- | --- | --- |`,
      ...molecule.dryWetMetrics.map((m) => {
        const dev = computeDryWetDeviation(m);
        return `| ${m.label} | ${m.predicted} ${m.unit} (${m.ciLow}~${m.ciHigh}) | ${
          m.wetMeasured !== null ? `${m.wetMeasured} ${m.unit}` : '待回流'
        } | ${dev.summaryLabel} | ${m.assaySource || '—'} |`;
      }),
      ``,
      projectBatches.length > 0
        ? `**最近板间质控批次**：${projectBatches
            .slice(0, 3)
            .map(
              (b) =>
                `${b.batchId} (${b.protocolVersion}, Z'=${b.zPrime}, S/B=${b.signalToBackground}, ${b.qcStatus.toUpperCase()})`,
            )
            .join('；')}`
        : `**最近板间质控批次**：暂无导入记录`,
      ``,
      `## 3. ADMET 全谱与风险人工复核签章`,
      ``,
      `| 属性 | 类别 | 预测值 | 实测值 | 阈值 | 状态 |`,
      `| --- | --- | --- | --- | --- | --- |`,
      ...molecule.admetTable.map(
        (r) =>
          `| ${r.name} | ${r.category} | ${r.predictedValue} | ${r.wetValue ?? '待回流'} | ${r.threshold} | ${r.status.toUpperCase()} |`,
      ),
      ``,
      molRiskSignoffs.length > 0
        ? `**已持久化风险复核签章**：\n${molRiskSignoffs
            .map((s) => `- \`${s.key}\`：由 ${s.actor} (${s.role}) 于 ${s.timestamp} 签章确认`)
            .join('\n')}`
        : `**已持久化风险复核签章**：暂无签章记录`,
      ``,
      `## 4. KnowledgeOS 受控知识证据与专利 FTO 锚点`,
      ``,
      ...molAssets.slice(0, 6).map(
        (a) =>
          `- **${a.category}** · ${a.title}（\`${a.uri}\` · \`sha256:${a.sha256.slice(0, 14)}…\`）`,
      ),
      ``,
      `## 5. 跨学科评审意见、CMC 批次库存与 21 CFR Part 11 电子签核`,
      ``,
      `- **CMC 实体库存汇总**：共 ${inventorySummary.batchCount} 个批次，总可用干粉 ${inventorySummary.totalMg} mg，10 mM DMSO 母液 ${inventorySummary.totalDmsoUl} μL${inventorySummary.bestPurityPct !== null ? `，最高 HPLC 纯度 ${inventorySummary.bestPurityPct}%` : ''}`,
      ...molCompoundBatches.map(
        (lot) =>
          `  - \`${lot.lotId}\` (${lot.saltForm}) · HPLC ${lot.purityPct}% · 余 ${lot.availableMg} mg · 库位 ${lot.storageLocation}`,
      ),
      ``,
      molSignatures.length > 0
        ? `**21 CFR Part 11 双人电子签核记录**：\n${molSignatures
            .map(
              (s) =>
                `- \`${s.id}\` [${s.status === 'dual_approved' ? '双人复核批准' : '待二审复核'}] 一审：${s.signerActor} (${s.signerRole}, ${s.timestamp}, ${
                  s.signatureHash.startsWith('preview-id:')
                    ? s.signatureHash
                    : `${s.digestType === 'hmac_sha256' ? 'hmac-sha256:' : 'sha256:'}${s.signatureHash.slice(0, 12)}…`
                })${
                  s.coSignerActor
                    ? ` → 二审：${s.coSignerActor} (${s.coSignerRole}, ${s.coSignedAt}, ${
                        s.coSignHash?.startsWith('preview-id:')
                          ? s.coSignHash
                          : `${s.digestType === 'hmac_sha256' ? 'hmac-sha256:' : 'sha256:'}${s.coSignHash?.slice(0, 12)}…`
                      })`
                    : ''
                }`,
            )
            .join('\n')}`
        : `**21 CFR Part 11 双人电子签核记录**：暂无电子签核记录`,
      ``,
      molecule.decisionNote ? `- **决策备忘**：${molecule.decisionNote}` : `- **决策备忘**：待补充`,
      ...molAnnotations.map(
        (ann) => `- [${ann.tag}] ${ann.author} (${ann.role}, ${ann.timestamp})：${ann.content}`,
      ),
      ...(indDossier
        ? [
            ``,
            `## 6. 临床前转化 PK/PD 外推与 ICH M4 IND CTD 模块就绪度`,
            ``,
            `- **IND CTD 综合就绪度**：**${indDossier.indReadinessScore} / 100** · CMC 放大评级：${indDossier.cmcScalabilityGrade}`,
            `- **FIH 首次人体剂量推算**：起始剂量 ${indDossier.projectedFihStartDoseMg} → 有效剂量 ${indDossier.projectedEfficaciousDoseMg} · 治疗窗 TI=${indDossier.therapeuticIndexFold}x`,
            `- **给药与生物标志物策略**：${indDossier.dosingRegimenSummary}；${indDossier.biomarkerEnrichmentNote}`,
            ``,
            `| CTD 模块 | 规范引用 | 就绪度 | 状态 | 待补缺口数 |`,
            `| --- | --- | --- | --- | --- |`,
            ...indDossier.modules.map(
              (m) =>
                `| ${m.title} | ${m.regulatoryRef} | ${m.readinessPct}% | ${m.status} | ${m.openGaps.length} |`,
            ),
          ]
        : []),
    ];
    return lines.join('\n');
  };

  const buildPrintableHtml = (): string => {
    const tppRows = tppEval.checks
      .map(
        (c) =>
          `<tr><td>${escapeHtml(c.label)}</td><td>${escapeHtml(c.actual)}</td><td>${escapeHtml(
            c.target,
          )}</td><td style="color:${c.passed ? '#047857' : '#be123c'};font-weight:600">${
            c.passed ? '达标' : '未达标'
          }</td></tr>`,
      )
      .join('');
    const dryWetRows = molecule.dryWetMetrics
      .map((m) => {
        const dev = computeDryWetDeviation(m);
        return `<tr><td>${escapeHtml(m.label)}</td><td>${m.predicted} ${escapeHtml(m.unit)} (${m.ciLow}~${
          m.ciHigh
        })</td><td>${m.wetMeasured !== null ? `${m.wetMeasured} ${escapeHtml(m.unit)}` : '待回流'}</td><td>${escapeHtml(
          dev.summaryLabel,
        )}</td><td>${escapeHtml(m.assaySource || '—')}</td></tr>`;
      })
      .join('');
    const admetRows = molecule.admetTable
      .map(
        (r) =>
          `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.category)}</td><td>${escapeHtml(
            r.predictedValue,
          )}</td><td>${escapeHtml(r.wetValue ?? '待回流')}</td><td>${escapeHtml(r.threshold)}</td></tr>`,
      )
      .join('');
    const citationRows = molAssets
      .slice(0, 6)
      .map(
        (a) =>
          `<li><strong>${escapeHtml(a.category)} · ${escapeHtml(a.title)}</strong><br/><code>${escapeHtml(
            a.uri,
          )} · sha256:${escapeHtml(a.sha256.slice(0, 16))}…</code></li>`,
      )
      .join('');

    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>PCC 评审报告 - ${escapeHtml(molecule.id)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; max-width: 920px; margin: 32px auto; padding: 0 24px; line-height: 1.55; font-size: 13px; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  h2 { font-size: 15px; margin-top: 24px; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; }
  .meta { color: #475569; font-size: 12px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
  th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
  th { background: #f8fafc; font-weight: 600; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #0369a1; }
  .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; margin: 12px 0; }
</style>
</head>
<body>
  <h1>灵犀药枢-NexPharma · PCC 候选化合物决策与 Pre-IND 证据报告</h1>
  <div class="meta">${escapeHtml(project.code)} · ${escapeHtml(project.name)} · 空间 ${escapeHtml(
      spaceId,
    )} · 导出时间 ${escapeHtml(generatedAt)} · 导出人 ${escapeHtml(identity.actor)} (${escapeHtml(
      identity.role,
    )})</div>
  <div class="box">
    <strong>${escapeHtml(molecule.id)} · ${escapeHtml(molecule.name)}</strong><br/>
    阶段/状态：${escapeHtml(STAGE_LABELS[molecule.stage])} / ${escapeHtml(STATUS_LABELS[molecule.status])} · 母核：${escapeHtml(
      rGroup.coreScaffold,
    )} (R1: ${escapeHtml(rGroup.r1)} / R2: ${escapeHtml(rGroup.r2)})<br/>
    SMILES/序列：<code>${escapeHtml(molecule.smilesOrSeq)}</code><br/>
    TPP 达标：<strong>${tppEval.passedCount}/${tppEval.totalCount} (${tppEval.passRatePct}%)</strong> · MPO 加权分：<strong>${
      tppEval.mpoScore
    }</strong> · 审计链校验：<strong>${chainValid ? '完整无篡改' : '异常'}</strong>
  </div>
  <h2>1. 管线 TPP 达标评估</h2>
  <table><thead><tr><th>评估维度</th><th>当前实测/预测值</th><th>管线目标阈值</th><th>判定</th></tr></thead><tbody>${tppRows}</tbody></table>
  <h2>2. 干湿实验对照与 Assay 溯源</h2>
  <table><thead><tr><th>指标</th><th>预测值 (95% CI)</th><th>实测值</th><th>偏差判定</th><th>来源协议</th></tr></thead><tbody>${dryWetRows}</tbody></table>
  <h2>3. ADMET 全谱摘要</h2>
  <table><thead><tr><th>属性</th><th>分类</th><th>预测值</th><th>实测值</th><th>阈值</th></tr></thead><tbody>${admetRows}</tbody></table>
  <h2>4. KnowledgeOS 句级核验与受控资产引用</h2>
  <ul>${citationRows || '<li>暂无关联受控资产</li>'}</ul>
  <h2>5. CMC 实体批次库存与 21 CFR Part 11 电子签核</h2>
  <div class="box">
    可用干粉总计：<strong>${inventorySummary.totalMg} mg</strong>（${inventorySummary.batchCount} 个 Lot，10 mM DMSO ${inventorySummary.totalDmsoUl} μL）<br/>
    ${
      molSignatures.length > 0
        ? molSignatures
            .map(
              (s) =>
                `<div><strong>${escapeHtml(s.id)}</strong> [${
                  s.status === 'dual_approved' ? '双人复核批准' : '待二审复核'
                }] 一审 ${escapeHtml(s.signerActor)} (${escapeHtml(s.timestamp)}) ${
                  s.coSignerActor
                    ? `→ 二审 ${escapeHtml(s.coSignerActor)} (${escapeHtml(s.coSignedAt || '')})`
                    : ''
                }</div>`,
            )
            .join('')
        : '<div>暂无电子签核记录</div>'
    }
  </div>
</body>
</html>`;
  };

  const triggerDownload = (content: string, filename: string, mimeType: string, label: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(`已导出 ${molecule.id} ${label}`);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="PCC 候选化合物决策与 Pre-IND 证据评审报告"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-700" />
              <h2 className="text-base font-semibold text-slate-900">
                PCC 候选物立项与 Pre-IND 证据评审包 · {molecule.id}
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 font-mono">
              {project.code} · {molecule.modelVersion} · {molecule.dataSnapshotId} · 空间 {spaceId}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭 PCC 评审报告"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="px-6 py-2.5 border-b border-slate-200 bg-white flex items-center justify-between gap-3">
          <div
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md"
            role="tablist"
            aria-label="PCC 与 IND CTD 评审页签"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pcc'}
              onClick={() => setActiveTab('pcc')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                activeTab === 'pcc'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PCC 候选物核心证据与 TPP 评审
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ind'}
              onClick={() => setActiveTab('ind')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                activeTab === 'ind'
                  ? 'bg-white text-sky-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              临床前转化 PK/PD 与 IND CTD 模块核查
            </button>
          </div>
          {indDossier && (
            <span className="text-[11px] font-mono text-sky-800 whitespace-nowrap">
              IND 就绪度 {indDossier.indReadinessScore}/100 · TI {indDossier.therapeuticIndexFold}x
            </span>
          )}
        </div>

        {/* Report Preview Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs">
          {activeTab === 'ind' ? (
            <IndTranslationalPanel
              project={project}
              molecule={molecule}
              identity={identity}
              isQaReadOnly={Boolean(identity.readOnlyQa || identity.role === 'QA 合规官')}
              isFrozen={Boolean(spaceState?.frozen)}
              onDossierLoaded={setIndDossier}
              onSignedOff={() => onAuditChanged?.()}
              onNotify={onNotify}
            />
          ) : (
          <>
          {/* Executive Summary Strip */}
          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <div className="text-slate-500">MPO 加权分</div>
              <div className="text-lg font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {tppEval.mpoScore}
              </div>
            </div>
            <div>
              <div className="text-slate-500">TPP 达标项</div>
              <div
                className={`text-lg font-mono font-semibold tabular-nums mt-0.5 ${
                  tppEval.allPassed ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {tppEval.passedCount} / {tppEval.totalCount}
              </div>
            </div>
            <div>
              <div className="text-slate-500">风险复核签章</div>
              <div className="text-lg font-mono font-semibold tabular-nums text-sky-800 mt-0.5">
                {molRiskSignoffs.length} 项
              </div>
            </div>
            <div>
              <div className="text-slate-500">哈希审计链状态</div>
              <div className="text-sm font-semibold mt-1 flex items-center gap-1 text-emerald-700">
                {spaceState?.frozen ? (
                  <>
                    <Lock className="w-3.5 h-3.5 text-rose-700" />
                    <span className="text-rose-700">已冻结保护</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{chainValid ? '完整无篡改' : '校验异常'}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* 1. TPP Scorecard */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              1. 管线级 TPP（目标产品概况）达标矩阵
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-3">指标</th>
                    <th className="py-2 px-3 font-mono">当前值</th>
                    <th className="py-2 px-3 font-mono">管线目标阈值</th>
                    <th className="py-2 px-3 text-right">达标判定</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tppEval.checks.map((c) => (
                    <tr key={c.key}>
                      <td className="py-2 px-3 font-medium text-slate-800">{c.label}</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-900">{c.actual}</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-500">{c.target}</td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          c.passed ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {c.passed ? '● 达标' : '× 待优化'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 2. Dry/Wet & Assay QC */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              2. 干湿实验对照与 Assay Protocol 溯源
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-3">指标</th>
                    <th className="py-2 px-3">预测 (95% CI)</th>
                    <th className="py-2 px-3">湿实验实测</th>
                    <th className="py-2 px-3">偏差判定</th>
                    <th className="py-2 px-3">来源协议</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {molecule.dryWetMetrics.map((m) => {
                    const dev = computeDryWetDeviation(m);
                    return (
                      <tr key={m.key}>
                        <td className="py-2 px-3 font-sans font-medium text-slate-800">
                          {m.label}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {m.predicted} {m.unit} ({m.ciLow}~{m.ciHigh})
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-900">
                          {m.wetMeasured !== null ? `${m.wetMeasured} ${m.unit}` : '待回流'}
                        </td>
                        <td
                          className={`py-2 px-3 font-sans font-medium ${
                            dev.isHighDeviation
                              ? 'text-rose-700'
                              : dev.hasWetData
                                ? 'text-emerald-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {dev.summaryLabel}
                        </td>
                        <td className="py-2 px-3 font-sans text-slate-500">
                          {m.assaySource || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. Risk Signoffs & Citations */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="p-3.5 rounded-lg border border-slate-200 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">3. 风险复核签章记录</h3>
              {molRiskSignoffs.length === 0 ? (
                <p className="text-slate-500">当前分子暂无已签章风险核查记录。</p>
              ) : (
                <ul className="space-y-1.5">
                  {molRiskSignoffs.map((s) => (
                    <li key={s.key} className="flex items-start gap-1.5 text-slate-700">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                      <span>
                        <strong className="font-mono">{s.key}</strong> · {s.actor} ({s.role}) ·{' '}
                        <span className="font-mono text-slate-500">{s.timestamp}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="p-3.5 rounded-lg border border-slate-200 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                4. KnowledgeOS 受控证据锚点 ({molAssets.length})
              </h3>
              <ul className="space-y-1.5">
                {molAssets.slice(0, 4).map((a) => (
                  <li key={a.docId} className="text-slate-700">
                    <div className="font-medium text-slate-900">
                      {a.category} · {a.title}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 break-all">
                      {a.uri} · sha256:{a.sha256.slice(0, 12)}…
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {/* 5. CMC Inventory & 21 CFR Part 11 Signatures */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="p-3.5 rounded-lg border border-slate-200 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                5. CMC 实体批次库存 ({molCompoundBatches.length} 个 Lot)
              </h3>
              <div className="font-mono tabular-nums text-slate-800">
                总可用干粉 <strong>{inventorySummary.totalMg} mg</strong> · DMSO 母液{' '}
                <strong>{inventorySummary.totalDmsoUl} μL</strong>
                {inventorySummary.bestPurityPct !== null && (
                  <> · 最高 HPLC {inventorySummary.bestPurityPct.toFixed(1)}%</>
                )}
              </div>
              {molCompoundBatches.length > 0 && (
                <ul className="space-y-1 text-[11px] text-slate-600 font-mono">
                  {molCompoundBatches.slice(0, 3).map((lot) => (
                    <li key={lot.lotId}>
                      {lot.lotId} ({lot.saltForm}) · {lot.availableMg} mg · HPLC {lot.purityPct}%
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="p-3.5 rounded-lg border border-slate-200 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                6. 21 CFR Part 11 双人电子签核链 ({molSignatures.length})
              </h3>
              {molSignatures.length === 0 ? (
                <p className="text-slate-500">当前分子尚未发起电子签核。</p>
              ) : (
                <ul className="space-y-1.5 text-[11px]">
                  {molSignatures.map((s) => (
                    <li key={s.id} className="text-slate-700 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-slate-900">{s.id}</span>
                        <span
                          className={
                            s.status === 'dual_approved'
                              ? 'text-emerald-700 font-semibold'
                              : 'text-amber-700 font-semibold'
                          }
                        >
                          {s.status === 'dual_approved' ? '● 双人复核批准' : '◐ 待二审复核'}
                        </span>
                      </div>
                      <div>
                        一审：{s.signerActor} ({s.signerRole}) · <span className="font-mono">{s.timestamp}</span>
                      </div>
                      {s.coSignerActor && (
                        <div className="text-emerald-800">
                          二审：{s.coSignerActor} ({s.coSignerRole}) ·{' '}
                          <span className="font-mono">{s.coSignedAt}</span>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* 7. Annotations & Decision Note */}
          <section className="p-3.5 rounded-lg border border-slate-200 space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              7. 跨学科评审结论与 SAR 母核摘要
            </h3>
            <div className="text-slate-700">
              <span className="font-medium text-slate-900">结构分解：</span>
              {rGroup.coreScaffold} · R1={rGroup.r1} · R2={rGroup.r2}
            </div>
            {molecule.decisionNote && (
              <div className="text-slate-700">
                <span className="font-medium text-slate-900">门控决策备忘：</span>
                {molecule.decisionNote}
              </div>
            )}
            {molAnnotations.length > 0 && (
              <div className="pt-1.5 border-t border-slate-100 space-y-1">
                {molAnnotations.map((ann) => (
                  <div key={ann.id} className="text-slate-600">
                    <span className="font-semibold text-slate-800">
                      [{ann.tag}] {ann.author} ({ann.role})：
                    </span>
                    {ann.content}
                  </div>
                ))}
              </div>
            )}
          </section>
          </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-slate-500">
            导出报告已内嵌 SHA-256 资产指纹与 TPP 达标评分，可直接用于立项评审或归档
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  buildMarkdownReport(),
                  `NexPharma-PCC-Report-${molecule.id}.md`,
                  'text/markdown;charset=utf-8',
                  'Markdown 评审报告 (.md)',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
            >
              <Download className="w-3.5 h-3.5" />
              导出 Markdown (.md)
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  buildPrintableHtml(),
                  `NexPharma-PCC-Report-${molecule.id}.html`,
                  'text/html;charset=utf-8',
                  '可打印临床评审报告 (.html)',
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
            >
              <Download className="w-3.5 h-3.5" />
              导出可打印报告 (.html / PDF)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
