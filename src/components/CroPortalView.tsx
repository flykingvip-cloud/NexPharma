import React, { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FlaskConical,
  Lock,
  ShieldAlert,
  TestTubes,
  Upload,
} from 'lucide-react';
import type { CompoundBatch, ExperimentTask, MoleculeCandidate } from '../types/discovery';
import {
  buildAuthHeaders,
  knowledgeClient,
  type OpenBotCroHandoff,
  type OpenBotIdentity,
} from '../services/knowledgeClient';

interface CroPortalViewProps {
  identity: OpenBotIdentity;
  tasks: ExperimentTask[];
  molecules: MoleculeCandidate[];
  batches: CompoundBatch[];
  croHandoffs?: OpenBotCroHandoff[];
  onAcknowledgeHandoff?: (handoffId: string) => Promise<void> | void;
  onAuditChanged: () => void;
  onNotify: (msg: string, tone?: 'default' | 'error') => void;
}

interface CsvValidationIssue {
  level: 'error' | 'warning';
  row?: number;
  message: string;
}

interface CsvValidationResult {
  fileName: string;
  rowCount: number;
  validRowCount: number;
  meanZPrime: number | null;
  readyForSubmission: boolean;
  issues: CsvValidationIssue[];
  previewRows: Array<{
    lotMaskedId: string;
    taskId: string;
    ic50Nm: string;
    zPrime: string;
    status: 'ok' | 'warn' | 'error';
  }>;
}

const TASK_STATUS_LABELS: Record<ExperimentTask['status'], string> = {
  已派发: '已派发',
  进行中: '测定中',
  待回流: '待 QC 回流',
  已回流: '已回流',
};

const REQUIRED_CSV_COLUMNS = ['lot_masked_id', 'task_id', 'ic50_nm', 'z_prime'] as const;
const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_CSV_ROWS = 2000;

function escapeCsvCell(raw: string): string {
  const str = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

function parseSimpleCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function validateCroCsvContent(fileName: string, content: string): CsvValidationResult {
  const lines = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const issues: CsvValidationIssue[] = [];
  if (lines.length < 2) {
    return {
      fileName,
      rowCount: 0,
      validRowCount: 0,
      meanZPrime: null,
      readyForSubmission: false,
      issues: [{ level: 'error', message: 'CSV 文件至少需要包含表头与 1 行测定记录' }],
      previewRows: [],
    };
  }

  const headers = parseSimpleCsvLine(lines[0]).map((h) => h.toLowerCase());
  if (headers.some((h) => h.includes('smiles') || h.includes('structure'))) {
    issues.push({
      level: 'error',
      message: '检测到禁止包含的化学结构列（SMILES/Structure），盲样回传表仅允许使用脱敏条码 LOT-MASKED-*',
    });
  }
  for (const col of REQUIRED_CSV_COLUMNS) {
    if (!headers.includes(col)) {
      issues.push({ level: 'error', message: `缺少必填列：${col}` });
    }
  }

  const idxLot = headers.indexOf('lot_masked_id');
  const idxTask = headers.indexOf('task_id');
  const idxIc50 = headers.indexOf('ic50_nm');
  const idxZ = headers.indexOf('z_prime');

  const dataLines = lines.slice(1, MAX_CSV_ROWS + 1);
  if (lines.length - 1 > MAX_CSV_ROWS) {
    issues.push({
      level: 'warning',
      message: `记录超过 ${MAX_CSV_ROWS} 行，仅预检前 ${MAX_CSV_ROWS} 行`,
    });
  }

  let validRowCount = 0;
  const zPrimes: number[] = [];
  const previewRows: CsvValidationResult['previewRows'] = [];

  dataLines.forEach((line, idx) => {
    const rowNo = idx + 2;
    const cols = parseSimpleCsvLine(line);
    const lot = idxLot >= 0 ? cols[idxLot] ?? '' : '';
    const taskId = idxTask >= 0 ? cols[idxTask] ?? '' : '';
    const ic50Raw = idxIc50 >= 0 ? cols[idxIc50] ?? '' : '';
    const zRaw = idxZ >= 0 ? cols[idxZ] ?? '' : '';

    let rowStatus: 'ok' | 'warn' | 'error' = 'ok';
    if (!/^LOT-MASKED-[A-Za-z0-9-]+$/.test(lot)) {
      rowStatus = 'error';
      issues.push({
        level: 'error',
        row: rowNo,
        message: `第 ${rowNo} 行盲样编码「${lot || '空'}」不符合 LOT-MASKED-* 标准规范`,
      });
    }
    if (!taskId) {
      rowStatus = 'error';
      issues.push({ level: 'error', row: rowNo, message: `第 ${rowNo} 行缺少工单编号 task_id` });
    }
    const ic50Val = Number(ic50Raw);
    if (!ic50Raw || !Number.isFinite(ic50Val) || ic50Val <= 0) {
      rowStatus = 'error';
      issues.push({
        level: 'error',
        row: rowNo,
        message: `第 ${rowNo} 行 ic50_nm 数值缺失或非法（当前值：${ic50Raw || '空'}）`,
      });
    }
    const zVal = Number(zRaw);
    if (!zRaw || !Number.isFinite(zVal) || zVal > 1) {
      rowStatus = 'error';
      issues.push({
        level: 'error',
        row: rowNo,
        message: `第 ${rowNo} 行 z_prime 数值非法（应在 0~1 之间）`,
      });
    } else {
      zPrimes.push(zVal);
      if (zVal < 0.5) {
        if (rowStatus === 'ok') rowStatus = 'warn';
        issues.push({
          level: 'warning',
          row: rowNo,
          message: `第 ${rowNo} 行板内质控 Z'=${zVal.toFixed(2)} 低于 0.50 放行基线，建议复测`,
        });
      }
    }

    if (rowStatus !== 'error') validRowCount += 1;
    if (previewRows.length < 8) {
      previewRows.push({
        lotMaskedId: lot || '—',
        taskId: taskId || '—',
        ic50Nm: ic50Raw || '—',
        zPrime: zRaw || '—',
        status: rowStatus,
      });
    }
  });

  const hasError = issues.some((i) => i.level === 'error');
  const meanZPrime =
    zPrimes.length > 0
      ? Number((zPrimes.reduce((acc, v) => acc + v, 0) / zPrimes.length).toFixed(2))
      : null;

  return {
    fileName,
    rowCount: dataLines.length,
    validRowCount,
    meanZPrime,
    readyForSubmission: !hasError && validRowCount > 0,
    issues,
    previewRows,
  };
}

export const CroPortalView: React.FC<CroPortalViewProps> = ({
  identity,
  tasks,
  molecules,
  batches,
  croHandoffs = [],
  onAcknowledgeHandoff,
  onAuditChanged,
  onNotify,
}) => {
  const [testingBoundary, setTestingBoundary] = useState(false);
  const [boundaryResult, setBoundaryResult] = useState<string | null>(null);
  const [ackingId, setAckingId] = useState<string | null>(null);
  const [csvValidation, setCsvValidation] = useState<CsvValidationResult | null>(null);
  const [croSenderEmail, setCroSenderEmail] = useState('pm-assay@wuxiapptec.com');
  const [submittingCsv, setSubmittingCsv] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  const partner = identity.croPartner || '药明康德';
  const assignedTasks = tasks.filter(
    (t) => t.croPartner.includes(partner) || partner.includes(t.croPartner),
  );
  const assignedMolIds = new Set(assignedTasks.flatMap((t) => t.moleculeIds));
  const assignedMols = molecules.filter((m) => assignedMolIds.has(m.id));
  const assignedBatches = batches.filter((b) => assignedMolIds.has(b.moleculeId));

  const handleTestUnauthorizedFto = async () => {
    setTestingBoundary(true);
    try {
      await knowledgeClient.searchKnowledge(identity, {
        spaceId: 'SPC-KRAS-G12D',
        query: '专利 FTO',
      });
      setBoundaryResult('异常：请求未被拦截');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '服务端已拦截越权检索';
      setBoundaryResult(`已按安全策略拦截外部 CRO 越权检索并记入合规审计链（${msg}）`);
      onNotify('外部 CRO 越权检索已被服务端拦截并记入审计链', 'error');
      onAuditChanged();
    } finally {
      setTestingBoundary(false);
    }
  };

  const handleDownloadTemplate = (task: ExperimentTask) => {
    const headerRow = [
      'lot_masked_id',
      'task_id',
      'assay_type',
      'concentration_gradient_nm',
      'ic50_nm',
      'cell_perk_nm',
      'herg_um',
      'z_prime',
      'sb_ratio',
      'operator_note',
    ];
    const dataRows = task.moleculeIds.map((molId) => [
      `LOT-MASKED-${molId}`,
      task.id,
      task.taskType,
      '0.5;1.5;5;15;50;150;500',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
    const csvBody = [headerRow, ...dataRows]
      .map((row) => row.map(escapeCsvCell).join(','))
      .join('\r\n');

    const blob = new Blob([`\uFEFF${csvBody}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CRO-Masked-Template-${task.id}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`已下载工单 ${task.id} 的脱敏盲样回传 CSV 模板（含 ${task.moleculeIds.length} 个样品）`);
  };

  const handleCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      onNotify('CSV 文件体积超出 2MB 限制，请分批预校验', 'error');
      return;
    }
    const text = await file.text();
    const result = validateCroCsvContent(file.name, text);
    setCsvValidation(result);
    if (result.readyForSubmission) {
      onNotify(`本地预校验通过：${result.validRowCount} 条盲样数据满足 QC 放行基线`);
    } else {
      onNotify(`预校验发现 ${result.issues.length} 项格式或质控提醒，请核对后回传`, 'error');
    }
  };

  const handleRunSampleCsvCheck = () => {
    const sampleTask = assignedTasks[0];
    const sampleMols = sampleTask?.moleculeIds.slice(0, 3) ?? ['MF-108', 'MF-112'];
    const sampleLines = [
      'lot_masked_id,task_id,assay_type,ic50_nm,cell_perk_nm,herg_um,z_prime,sb_ratio,operator_note',
      ...sampleMols.map((id, idx) =>
        [
          `LOT-MASKED-${id}`,
          sampleTask?.id ?? 'TSK-DEMO-01',
          sampleTask?.taskType ?? 'KRAS G12D 酶学 IC50',
          String((2.4 + idx * 1.9).toFixed(1)),
          String((9.6 + idx * 4.2).toFixed(1)),
          String((18.5 + idx * 3.1).toFixed(1)),
          idx === sampleMols.length - 1 ? '0.47' : '0.78',
          '14.2',
          '双复孔测定完成',
        ].join(','),
      ),
    ].join('\n');
    const result = validateCroCsvContent('demo-cro-masked-return.csv', sampleLines);
    setCsvValidation(result);
    setSubmittedNotice(null);
    onNotify('已运行示例盲样回传表本地 QC 预校验');
  };

  const handleSubmitValidatedResults = async () => {
    if (!csvValidation || !csvValidation.readyForSubmission || !croSenderEmail.trim()) return;
    setSubmittingCsv(true);
    setSubmittedNotice(null);
    try {
      const firstTaskId = csvValidation.previewRows[0]?.taskId || assignedTasks[0]?.id || 'EXP-2026-041';
      const matchedHandoff = croHandoffs.find((h) => h.taskId === firstTaskId) || croHandoffs[0];
      const projectId = matchedHandoff?.projectId || 'PRJ-KRAS-G12D';
      const parsedMetrics = csvValidation.previewRows
        .filter((r) => r.status !== 'error')
        .map((r) => ({
          lotMaskedId: r.lotMaskedId,
          ic50Nm: Number(r.ic50Nm),
          zPrime: Number(r.zPrime),
        }))
        .filter((m) => Number.isFinite(m.ic50Nm));
      const bodyLines = parsedMetrics.map(
        (m) => `${m.lotMaskedId}: IC50 = ${m.ic50Nm} nM, Z' = ${m.zPrime}`,
      );
      const res = await fetch('/api/integration/openbot/cro-comm/inbound-reply', {
        method: 'POST',
        headers: await buildAuthHeaders(identity),
        body: JSON.stringify({
          projectId,
          taskId: firstTaskId,
          handoffId: matchedHandoff?.handoffId,
          from: croSenderEmail.trim(),
          subject: `Re: [${projectId}] CRO 盲样工单 ${firstTaskId} QC 测定结果回传`,
          bodyText: `外部 CRO 门户回传已通过本地 QC 预检（平均 Z'=${csvValidation.meanZPrime ?? '-'}）：\n${bodyLines.join('\n')}`,
          parsedMetrics,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        handoff?: { taskId?: string; status?: string } | null;
        proposal?: { proposalId?: string } | null;
      };
      if (!res.ok) {
        onNotify(data.message || `结果回传被拦截 (HTTP ${res.status})`, 'error');
        return;
      }
      const summary = `已通过白名单核验回传工单 ${data.handoff?.taskId || firstTaskId}（状态：${data.handoff?.status || 'results_received'}${data.proposal?.proposalId ? `，自动生成待审提案 ${data.proposal.proposalId}` : ''}）`;
      setSubmittedNotice(summary);
      onNotify(summary);
      onAuditChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '回传 QC 测定结果失败', 'error');
    } finally {
      setSubmittingCsv(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Strict Isolation Header */}
      <section className="bg-white border border-amber-300 rounded-lg p-5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div
              className="inline-flex items-center gap-1.5 text-xs text-amber-800 font-semibold"
              title="EXTERNAL CRO ISOLATED SUB-VIEW · CONFIDENTIAL_IP SMILES REDACTED"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>外部 CRO 受限盲样协同区 · 未公开化学结构已脱敏屏蔽</span>
            </div>
            <h1 className="text-xl font-semibold text-slate-900">
              外部 CRO 合作方协同工作台 · {partner}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              当前身份 <strong className="text-slate-900">{identity.actor}</strong> 仅可查看分派给本机构的湿实验工单与脱敏样品条码，下载标准盲样回传模板并做本地 QC 预校验；未公开 SMILES 结构、管线全量 SAR 与专利 FTO 均在服务端强制隔离。
            </p>
          </div>
          <button
            type="button"
            disabled={testingBoundary}
            onClick={handleTestUnauthorizedFto}
            title="验证外部 CRO 越权访问内部专利 FTO 时服务端返回 HTTP 403"
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md whitespace-nowrap"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {testingBoundary ? '验证隔离边界中...' : '验证跨边界访问隔离'}
          </button>
        </div>

        {boundaryResult && (
          <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-900">
            {boundaryResult}
          </div>
        )}
      </section>

      {/* Assigned CRO Tasks */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FlaskConical className="w-4 h-4 text-sky-700" />
            <span>分派给本机构的湿实验工单 ({assignedTasks.length})</span>
          </div>
          <span className="text-xs text-slate-500">支持按工单下载预填脱敏条码的 CSV 回传模板</span>
        </div>

        {assignedTasks.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">
            当前暂无分派给 {partner} 的在途实验工单。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4 font-medium">工单编号</th>
                  <th className="py-2.5 px-4 font-medium">测定类型</th>
                  <th className="py-2.5 px-4 font-medium">脱敏样品编码</th>
                  <th className="py-2.5 px-4 font-medium">协同机器人</th>
                  <th className="py-2.5 px-4 font-medium">期望交付</th>
                  <th className="py-2.5 px-4 font-medium">接单状态与标准模板</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {assignedTasks.map((task) => {
                  const handoff = croHandoffs.find((h) => h.taskId === task.id);
                  return (
                    <tr key={task.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono font-medium text-slate-900">{task.id}</td>
                      <td className="py-3 px-4 text-slate-800">{task.taskType}</td>
                      <td className="py-3 px-4 font-mono text-sky-800">
                        {(task.moleculeIds ?? []).map((id) => `LOT-MASKED-${id}`).join('、') || '未标注'}
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {handoff ? (
                          <div className="inline-flex items-center gap-1 text-[11px]">
                            <Bot className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                            <span className="font-mono">{handoff.assignedBotId}</span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                        {task.dueDate}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">
                            {TASK_STATUS_LABELS[task.status]}
                          </span>
                          {handoff && handoff.status === 'cro_acked' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              已确认接单
                            </span>
                          ) : handoff && onAcknowledgeHandoff ? (
                            <button
                              type="button"
                              disabled={ackingId === handoff.handoffId}
                              onClick={async () => {
                                setAckingId(handoff.handoffId);
                                try {
                                  await onAcknowledgeHandoff(handoff.handoffId);
                                } finally {
                                  setAckingId(null);
                                }
                              }}
                              className="px-2 py-1 text-[11px] font-medium text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded whitespace-nowrap"
                            >
                              {ackingId === handoff.handoffId ? '确认中...' : '确认接单回执'}
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => handleDownloadTemplate(task)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded whitespace-nowrap"
                          >
                            <Download className="w-3 h-3 text-sky-700" />
                            下载盲样 CSV 模板
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Client-Side CSV Pre-Validation Panel */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FileSpreadsheet className="w-4 h-4 text-sky-700" />
            <span>盲样数据回传前本地 QC 预校验</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRunSampleCsvCheck}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap"
            >
              载入示例表预检
            </button>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              选择本地 CSV 预校验
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void handleCsvFileChange(e)}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {!csvValidation ? (
            <p className="text-slate-600 leading-relaxed">
              在正式回传湿实验 CSV 前，可在浏览器本地先行校验：必填字段完整性（<span className="font-mono">lot_masked_id / task_id / ic50_nm / z_prime</span>）、盲样条码脱敏格式、是否误含 SMILES 结构列，以及板内质控 <span className="font-mono">Z&apos; ≥ 0.50</span> 放行基线。本地预检不会上传原始文件至外部服务器。
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-md bg-slate-50 border border-slate-200">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono font-semibold text-slate-900">
                    {csvValidation.fileName}
                  </span>
                  <span className="text-slate-600 font-mono tabular-nums">
                    共 {csvValidation.rowCount} 行 · 合规 {csvValidation.validRowCount} 行
                  </span>
                  {csvValidation.meanZPrime !== null && (
                    <span className="text-slate-600 font-mono tabular-nums">
                      平均 Z&apos; = {csvValidation.meanZPrime.toFixed(2)}
                    </span>
                  )}
                </div>
                <span
                  className={`font-semibold ${
                    csvValidation.readyForSubmission ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {csvValidation.readyForSubmission
                    ? '● 校验通过，可交付内部 QC 入库'
                    : '▲ 存在待修正阻断项'}
                </span>
              </div>

              {csvValidation.issues.length > 0 && (
                <div className="space-y-1.5">
                  {csvValidation.issues.map((issue, idx) => (
                    <div
                      key={`${issue.message}-${idx}`}
                      className={`px-3 py-2 rounded border flex items-start gap-2 ${
                        issue.level === 'error'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{issue.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {csvValidation.previewRows.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <th className="py-2 px-3 font-medium">盲样条码</th>
                        <th className="py-2 px-3 font-medium">工单编号</th>
                        <th className="py-2 px-3 font-medium">IC50 (nM)</th>
                        <th className="py-2 px-3 font-medium">板内 Z&apos;</th>
                        <th className="py-2 px-3 font-medium">预检结论</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {csvValidation.previewRows.map((r, i) => (
                        <tr key={`${r.lotMaskedId}-${i}`}>
                          <td className="py-2 px-3 font-mono text-slate-900">{r.lotMaskedId}</td>
                          <td className="py-2 px-3 font-mono text-slate-700">{r.taskId}</td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-800">
                            {r.ic50Nm}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-800">
                            {r.zPrime}
                          </td>
                          <td className="py-2 px-3 font-medium">
                            {r.status === 'ok' ? (
                              <span className="text-emerald-700">● 合格</span>
                            ) : r.status === 'warn' ? (
                              <span className="text-amber-700">△ Z&apos; 偏低复核</span>
                            ) : (
                              <span className="text-rose-700">▲ 阻断</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {csvValidation.readyForSubmission && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-md bg-emerald-50/70 border border-emerald-200">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium text-slate-700">白名单回传邮箱：</span>
                    <input
                      type="email"
                      value={croSenderEmail}
                      onChange={(e) => setCroSenderEmail(e.target.value)}
                      placeholder="pm-assay@wuxiapptec.com"
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={submittingCsv || !croSenderEmail.trim()}
                    onClick={() => void handleSubmitValidatedResults()}
                    className="px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                  >
                    {submittingCsv
                      ? '回传并触发数字人初审中...'
                      : '提交合规 QC 结果至灵犀药枢（自动闭环）'}
                  </button>
                </div>
              )}
              {submittedNotice && (
                <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                  ● {submittedNotice}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Masked Sample Lots (Zero raw SMILES) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <TestTubes className="w-4 h-4 text-sky-700" />
            <span>
              脱敏样品与发样批次清单 ({assignedMols.length} 个样品 / {assignedBatches.length} 个批次)
            </span>
          </div>
          <span className="text-xs font-mono text-amber-800">SMILES 化学结构已脱敏屏蔽</span>
        </div>

        <div className="divide-y divide-slate-200">
          {assignedMols.map((mol) => {
            const molLots = assignedBatches.filter((b) => b.moleculeId === mol.id);
            return (
              <div
                key={mol.id}
                className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="font-mono font-semibold text-slate-900">
                    样品编码：{mol.id} · 盲样代号 LOT-MASKED-{mol.id}
                  </div>
                  <div className="font-mono text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 inline-block">
                    结构式：REDACTED-IP-LOT::{mol.id}（未公开专利 IP，仅凭条码称量测定）
                  </div>
                </div>
                <div className="font-mono text-[11px] text-slate-600 space-y-0.5 text-right">
                  {molLots.length > 0 ? (
                    molLots.map((lot) => (
                      <div key={lot.lotId}>
                        {lot.lotId} · {lot.saltForm} · 余 {lot.availableMg} mg ·{' '}
                        {lot.storageLocation}
                      </div>
                    ))
                  ) : (
                    <div>待 CMC 备样分配批次</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

