import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FlaskConical,
  Lock,
  Mail,
  Package,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { CompoundBatch, ExperimentTask, MoleculeCandidate } from '../types/discovery';
import type { OpenBotCroHandoff } from '../services/knowledgeClient';
import { getMoleculeInventorySummary, validateDispatchForm } from '../utils/discoveryLogic';

export interface DispatchDraftPayload {
  moleculeIds: string[];
  taskType: ExperimentTask['taskType'];
  croPartner: string;
  sampleAmountMg: number;
  concentrationGradient: string;
  controlGroup: string;
  priority: ExperimentTask['priority'];
  rationale?: string;
  sourceLabel?: string;
}

interface DispatchDrawerProps {
  isOpen: boolean;
  projectId: string;
  molecules: MoleculeCandidate[];
  compoundBatches?: CompoundBatch[];
  initialMoleculeIds: string[];
  initialDraft?: DispatchDraftPayload | null;
  initialTab?: 'create' | 'queue';
  highlightedTaskId?: string | null;
  isFrozen?: boolean;
  freezeReason?: string | null;
  isQaReadOnly?: boolean;
  tasks: ExperimentTask[];
  croHandoffs?: OpenBotCroHandoff[];
  onClose: () => void;
  onInspectMolecule?: (moleculeId: string) => void;
  onOpenAssayImport?: () => void;
  onCreateTask: (task: Omit<ExperimentTask, 'id' | 'createdAt' | 'status'>) => Promise<boolean> | boolean | void;
  onSimulateTaskReturn: (taskId: string) => void;
  onCroBotFollowUp?: (
    handoffId: string,
    action: 'send_email' | 'send_reminder' | 'cro_ack' | 'retry_webhook',
  ) => Promise<void> | void;
}

const CRO_PARTNERS = [
  '内部化学合成与工艺平台',
  '内部肿瘤细胞学平台',
  '药明康德 · 体外生化与 ADME 中心',
  '药明康德 · 体内药代中心',
  '康龙化成 · 安全药理与膜片钳平台',
];

const TASK_TYPE_PRESETS: Record<
  ExperimentTask['taskType'],
  {
    croPartner: string;
    sampleAmountMg: string;
    concentrationGradient: string;
    controlGroup: string;
  }
> = {
  化学合成: {
    croPartner: '内部化学合成与工艺平台',
    sampleAmountMg: '50',
    concentrationGradient: '工艺交付要求：纯度 ≥ 98% (HPLC)，手性 ee ≥ 99%，附 LC-MS/HNMR 谱图',
    controlGroup: '对照参比批次及保留标准品 5 mg 归档',
  },
  '体外生化/细胞测定': {
    croPartner: '内部肿瘤细胞学平台',
    sampleAmountMg: '25',
    concentrationGradient: '10 点 3 倍稀释 (10 μM → 0.5 nM)',
    controlGroup: 'DMSO 阴性对照 + 已知阳性参比物',
  },
  '体内 PK/PD 与安全性': {
    croPartner: '药明康德 · 体内药代中心',
    sampleAmountMg: '120',
    concentrationGradient: '小鼠 IV 2 mg/kg + PO 10 mg/kg（8 时间点采样，0.083h → 24h）',
    controlGroup: '空白溶媒对照组 + 口服生物利用度参比化合物',
  },
};

export const DispatchDrawer: React.FC<DispatchDrawerProps> = ({
  isOpen,
  projectId,
  molecules,
  compoundBatches = [],
  initialMoleculeIds,
  initialDraft = null,
  initialTab = 'create',
  highlightedTaskId = null,
  isFrozen = false,
  freezeReason = null,
  isQaReadOnly = false,
  tasks,
  croHandoffs = [],
  onClose,
  onInspectMolecule,
  onOpenAssayImport,
  onCreateTask,
  onSimulateTaskReturn,
  onCroBotFollowUp,
}) => {
  const projectMols = molecules.filter((m) => m.projectId === projectId);
  const projectTasks = tasks.filter((t) => t.projectId === projectId);
  const [expandedEmailTaskId, setExpandedEmailTaskId] = useState<string | null>(null);
  const [busyHandoffId, setBusyHandoffId] = useState<string | null>(null);

  const [selectedMolIds, setSelectedMolIds] = useState<string[]>(initialMoleculeIds);
  const [taskType, setTaskType] = useState<ExperimentTask['taskType']>('体外生化/细胞测定');
  const [croPartner, setCroPartner] = useState<string>(CRO_PARTNERS[1]);
  const [sampleAmountMg, setSampleAmountMg] = useState<string>('25');
  const [selectedLotId, setSelectedLotId] = useState<string>('');
  const [concentrationGradient, setConcentrationGradient] = useState<string>(
    '10 点 3 倍稀释 (10 μM → 0.5 nM)',
  );
  const [controlGroup, setControlGroup] = useState<string>('DMSO 阴性对照 + 已知阳性参比物');
  const [priority, setPriority] = useState<ExperimentTask['priority']>('高');
  const [dueDate, setDueDate] = useState<string>('2026-12-12');
  const [notes, setNotes] = useState<string>('');
  const [prefillBanner, setPrefillBanner] = useState<{ label: string; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<'create' | 'queue'>(initialTab);

  const singleMolLots = useMemo(() => {
    if (selectedMolIds.length !== 1) return [];
    return compoundBatches.filter((b) => b.moleculeId === selectedMolIds[0]);
  }, [compoundBatches, selectedMolIds]);

  const inventoryChecks = useMemo(() => {
    const requested = Number(sampleAmountMg) || 0;
    return selectedMolIds.map((id) => {
      const summary = getMoleculeInventorySummary(id, compoundBatches);
      return {
        moleculeId: id,
        totalMg: summary.totalMg,
        primaryLot: summary.primaryLot,
        shortage: taskType !== '化学合成' && requested > summary.totalMg,
      };
    });
  }, [selectedMolIds, compoundBatches, sampleAmountMg, taskType]);

  const hasInventoryShortage = inventoryChecks.some((c) => c.shortage);

  useEffect(() => {
    if (singleMolLots.length > 0 && !singleMolLots.some((l) => l.lotId === selectedLotId)) {
      setSelectedLotId(singleMolLots[0].lotId);
    } else if (singleMolLots.length === 0) {
      setSelectedLotId('');
    }
  }, [singleMolLots, selectedLotId]);

  useEffect(() => {
    if (isOpen) {
      const sourceIds = initialDraft?.moleculeIds?.length ? initialDraft.moleculeIds : initialMoleculeIds;
      const validInit = sourceIds.filter((id) =>
        projectMols.some((m) => m.id === id),
      );
      setSelectedMolIds(validInit.length > 0 ? validInit : projectMols.slice(0, 1).map((m) => m.id));
      if (initialDraft) {
        setTaskType(initialDraft.taskType);
        setCroPartner(initialDraft.croPartner);
        setSampleAmountMg(String(initialDraft.sampleAmountMg));
        setConcentrationGradient(initialDraft.concentrationGradient);
        setControlGroup(initialDraft.controlGroup);
        setPriority(initialDraft.priority);
        setNotes(initialDraft.rationale || '');
        setPrefillBanner({
          label: initialDraft.sourceLabel || 'OpenBot 副驾已预填',
          text:
            initialDraft.rationale ||
            '已根据干湿缺口与 SOP 自动预填参数，请人工复核后派发。',
        });
      } else {
        setPrefillBanner(null);
      }
      setErrors({});
      setActiveTab(initialTab);
    }
  }, [isOpen, initialMoleculeIds, initialDraft, initialTab, projectId]);

  if (!isOpen) return null;

  const partnerOptions = CRO_PARTNERS.includes(croPartner)
    ? CRO_PARTNERS
    : [croPartner, ...CRO_PARTNERS];

  const toggleMol = (id: string) => {
    setSelectedMolIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleTaskTypeChange = (nextType: ExperimentTask['taskType']) => {
    setTaskType(nextType);
    const preset = TASK_TYPE_PRESETS[nextType];
    if (preset) {
      setCroPartner(preset.croPartner);
      setSampleAmountMg(preset.sampleAmountMg);
      setConcentrationGradient(preset.concentrationGradient);
      setControlGroup(preset.controlGroup);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(sampleAmountMg);
    const result = validateDispatchForm({
      moleculeIds: selectedMolIds,
      taskType,
      croPartner,
      sampleAmountMg: numericAmount,
      concentrationGradient,
      controlGroup,
      priority,
      dueDate,
    });

    if (!result.valid) {
      setErrors(result.errors);
      return;
    }

    setErrors({});
    const created = await onCreateTask({
      projectId,
      moleculeIds: selectedMolIds,
      taskType,
      croPartner,
      sampleAmountMg: numericAmount,
      lotId: taskType !== '化学合成' && selectedLotId ? selectedLotId : undefined,
      concentrationGradient: concentrationGradient.trim(),
      controlGroup: controlGroup.trim(),
      priority,
      dueDate,
      notes: notes.trim() || '由前端工作台打包下发，回流后自动同步至 DMTA 闭环与干湿对照表。',
    });
    if (created === false) return;
    setNotes('');
    setPrefillBanner(null);
    setActiveTab('queue');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35"
      role="dialog"
      aria-modal="true"
      aria-label="湿实验与 CRO 任务派发抽屉"
    >
      <div className="w-full max-w-lg bg-white h-full border-l border-slate-200 flex flex-col">
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">湿实验 / CRO 任务工单中心</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              打包选中分子下发合成、体外测定或体内 PK/PD 任务，追踪回流闭环
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭任务派发抽屉"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isFrozen && (
          <div className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-900 flex items-start gap-2">
            <Lock className="w-3.5 h-3.5 text-rose-700 shrink-0 mt-0.5" />
            <span>
              当前管线已处于合规冻结态（{freezeReason || '申报期只读保护'}）。提交派发单将触发服务端 HTTP 409 拦截并记入审计链。
            </span>
          </div>
        )}

        {isQaReadOnly && (
          <div className="px-6 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 flex items-start gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
            <span>
              当前为 QA 合规官只读核查模式（SoD）：可审阅在途工单与回流状态；提交派发或模拟回流将触发服务端 HTTP 403 拦截留痕。
            </span>
          </div>
        )}

        {prefillBanner && (
          <div className="px-6 py-2.5 bg-sky-50 border-b border-sky-200 text-xs text-sky-900">
            <span className="font-semibold">{prefillBanner.label}：</span>
            {prefillBanner.text}
          </div>
        )}

        {/* Tab switch */}
        <div className="px-6 pt-3 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setActiveTab('create')}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                activeTab === 'create'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              新建派发工单
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                activeTab === 'queue'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              在途与历史工单 ({projectTasks.length})
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {activeTab === 'create' ? (
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {/* Molecule multi-select */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800">
                    选择打包分子 ({selectedMolIds.length})
                  </span>
                  {errors.moleculeIds && (
                    <span className="text-rose-700 font-medium">{errors.moleculeIds}</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 max-h-36 overflow-y-auto p-2.5 border border-slate-200 rounded-md bg-slate-50">
                  {projectMols.map((mol) => {
                    const checked = selectedMolIds.includes(mol.id);
                    return (
                      <label
                        key={mol.id}
                        title={`${mol.id} · ${mol.name}`}
                        className={`flex items-center gap-2 px-2 py-1.5 rounded text-xs cursor-pointer border min-w-0 ${
                          checked
                            ? 'bg-sky-50 border-sky-400 text-slate-900'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMol(mol.id)}
                          className="rounded border-slate-300 text-sky-700 shrink-0"
                        />
                        <span className="font-mono font-medium shrink-0">{mol.id}</span>
                        <span className="text-[11px] text-slate-500 truncate">{mol.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Task Type & Priority */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="dispatch-type" className="block text-xs font-medium text-slate-700">
                    实验任务类型
                  </label>
                  <select
                    id="dispatch-type"
                    value={taskType}
                    onChange={(e) =>
                      handleTaskTypeChange(e.target.value as ExperimentTask['taskType'])
                    }
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    <option value="化学合成">化学合成 (CRO / 内部)</option>
                    <option value="体外生化/细胞测定">体外生化/细胞测定</option>
                    <option value="体内 PK/PD 与安全性">体内 PK/PD 与安全性</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="dispatch-priority"
                    className="block text-xs font-medium text-slate-700"
                  >
                    任务优先级
                  </label>
                  <select
                    id="dispatch-priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as ExperimentTask['priority'])}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    <option value="高">高优先级 (加急通道)</option>
                    <option value="中">中优先级</option>
                    <option value="常规">常规批次排期</option>
                  </select>
                </div>
              </div>

              {/* CRO Partner */}
              <div className="space-y-1">
                <label htmlFor="dispatch-cro" className="block text-xs font-medium text-slate-700">
                  执行平台 / CRO 合作方
                </label>
                <select
                  id="dispatch-cro"
                  value={croPartner}
                  onChange={(e) => setCroPartner(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                >
                  {partnerOptions.map((partner) => (
                    <option key={partner} value={partner}>
                      {partner}
                    </option>
                  ))}
                </select>
                {errors.croPartner && (
                  <p className="text-xs text-rose-700">{errors.croPartner}</p>
                )}
              </div>

              {/* Sample Amount & Due Date */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="dispatch-amount"
                    className="block text-xs font-medium text-slate-700"
                  >
                    单分子样本量 (mg)
                  </label>
                  <input
                    id="dispatch-amount"
                    type="number"
                    min={1}
                    max={5000}
                    value={sampleAmountMg}
                    onChange={(e) => setSampleAmountMg(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono tabular-nums border border-slate-200 rounded-md"
                  />
                  {errors.sampleAmountMg && (
                    <p className="text-xs text-rose-700">{errors.sampleAmountMg}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <label htmlFor="dispatch-due" className="block text-xs font-medium text-slate-700">
                    期望回传日期
                  </label>
                  <input
                    id="dispatch-due"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-200 rounded-md"
                  />
                  {errors.dueDate && <p className="text-xs text-rose-700">{errors.dueDate}</p>}
                </div>
              </div>

              {/* Compound Batch / Sample Inventory Check & Lot Binding */}
              {taskType !== '化学合成' && selectedMolIds.length > 0 && (
                <div className="p-3 rounded-md border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-800 inline-flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-sky-700" />
                      实体批次库存核验（派发自动扣减干粉库存）
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      需用 {sampleAmountMg || 0} mg/分子
                    </span>
                  </div>

                  {singleMolLots.length > 0 && (
                    <div className="space-y-1">
                      <label htmlFor="dispatch-lot" className="block text-[11px] text-slate-600">
                        指定出库批次（Lot ID）
                      </label>
                      <select
                        id="dispatch-lot"
                        value={selectedLotId}
                        onChange={(e) => setSelectedLotId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                      >
                        {singleMolLots.map((lot) => (
                          <option key={lot.lotId} value={lot.lotId}>
                            {lot.lotId} · {lot.saltForm} · 余 {lot.availableMg} mg · HPLC {lot.purityPct}%
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
                    {inventoryChecks.map((chk) => (
                      <span
                        key={chk.moleculeId}
                        className={chk.shortage ? 'text-rose-700 font-semibold' : 'text-emerald-700'}
                      >
                        {chk.moleculeId}: 余 {chk.totalMg} mg
                        {chk.shortage ? ' (不足)' : ''}
                      </span>
                    ))}
                  </div>

                  {hasInventoryShortage && (
                    <div className="pt-1.5 border-t border-amber-200 flex items-center justify-between gap-2 text-[11px] text-amber-900">
                      <span className="inline-flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        部分分子可用干粉不足，建议先下发化学合成补库
                      </span>
                      <button
                        type="button"
                        onClick={() => handleTaskTypeChange('化学合成')}
                        className="text-sky-800 hover:underline font-medium whitespace-nowrap"
                      >
                        切至合成补库 →
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Gradient */}
              <div className="space-y-1">
                <label
                  htmlFor="dispatch-gradient"
                  className="block text-xs font-medium text-slate-700"
                >
                  浓度梯度 / 给药剂量方案
                </label>
                <input
                  id="dispatch-gradient"
                  type="text"
                  value={concentrationGradient}
                  onChange={(e) => setConcentrationGradient(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-md"
                />
                {errors.concentrationGradient && (
                  <p className="text-xs text-rose-700">{errors.concentrationGradient}</p>
                )}
              </div>

              {/* Control group */}
              <div className="space-y-1">
                <label
                  htmlFor="dispatch-control"
                  className="block text-xs font-medium text-slate-700"
                >
                  阳性 / 阴性对照组配置
                </label>
                <input
                  id="dispatch-control"
                  type="text"
                  value={controlGroup}
                  onChange={(e) => setControlGroup(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-md"
                />
                {errors.controlGroup && (
                  <p className="text-xs text-rose-700">{errors.controlGroup}</p>
                )}
              </div>

              {/* Notes */}
              <div className="space-y-1">
                <label htmlFor="dispatch-notes" className="block text-xs font-medium text-slate-700">
                  实验方案备注（可选）
                </label>
                <textarea
                  id="dispatch-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="补充测定细胞系、缓冲体系或质控要求..."
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-md"
                />
              </div>

              <div className="p-3 rounded-md border border-sky-200 bg-sky-50/70 text-xs text-sky-950 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5 text-sky-900">
                  <Bot className="w-3.5 h-3.5 text-sky-700" />
                  OpenBot 外协跟进机器人自动接管（openbot-cro-coordinator）
                </div>
                <p className="text-[11px] text-sky-900/90 leading-relaxed">
                  确认派发后，系统自动将脱敏盲样工单（零未公开 SMILES 外发）移交 OpenBot 负责该职责的机器人接管，由其向 {croPartner} 发送派单邮件并按 D+2 周期持续催办跟进。
                </p>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  确认派发并移交 OpenBot 机器人
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              {onOpenAssayImport && (
                <div className="p-3 rounded-lg bg-sky-50/70 border border-sky-200 flex items-center justify-between gap-2 text-xs">
                  <span className="text-sky-950">
                    批量导入 CRO 实测表并进行 Z&apos;-factor / Hill 曲线板间质控
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAssayImport();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white font-medium whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    CSV 批量质控导入
                  </button>
                </div>
              )}
              {projectTasks.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">当前项目暂无工单记录。</p>
              ) : (
                projectTasks.map((task) => {
                  const isHighlighted = highlightedTaskId === task.id;
                  const handoff = croHandoffs.find((h) => h.taskId === task.id);
                  const isEmailOpen = expandedEmailTaskId === task.id;
                  const statusLabel = handoff
                    ? handoff.status === 'cro_acked'
                      ? '● CRO 已确认接单'
                      : handoff.status === 'followup_sent'
                        ? `◐ 机器人催办跟进中 (已跟进 ${handoff.followUpCount} 次)`
                        : handoff.status === 'email_sent'
                          ? '◐ 机器人已外发脱敏邮件'
                          : handoff.status === 'bot_accepted'
                            ? '◐ OpenBot Webhook 已签收发信中'
                            : handoff.status === 'delivery_failed'
                              ? '▲ 推送异常（待重试/MCP 拉取）'
                              : '○ 等待机器人接管'
                    : null;

                  return (
                  <div
                    key={task.id}
                    className={`p-4 rounded-lg border space-y-2.5 text-xs transition-colors ${
                      isHighlighted
                        ? 'border-sky-600 bg-sky-50/40 ring-1 ring-sky-600/20'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-slate-900">{task.id}</span>
                      <span
                        className={`font-medium ${
                          task.status === '已回流' ? 'text-emerald-700' : 'text-sky-700'
                        }`}
                      >
                        {task.status === '已回流' ? '● 已回流' : `◐ ${task.status}`}
                      </span>
                    </div>
                    <div className="font-medium text-slate-800 flex flex-wrap items-center gap-1.5">
                      <span>{task.taskType} · 分子</span>
                      {task.moleculeIds.map((molId) =>
                        onInspectMolecule ? (
                          <button
                            key={molId}
                            type="button"
                            onClick={() => {
                              onInspectMolecule(molId);
                              onClose();
                            }}
                            className="font-mono text-sky-700 hover:text-sky-900 hover:underline underline-offset-2"
                          >
                            {molId}
                          </button>
                        ) : (
                          <span key={molId} className="font-mono">
                            {molId}
                          </span>
                        ),
                      )}
                    </div>
                    <div className="text-slate-600 space-y-0.5">
                      <div>执行方：{task.croPartner}</div>
                      <div className="font-mono tabular-nums">
                        样本量 {task.sampleAmountMg} mg{task.lotId ? ` · 出库 ${task.lotId}` : ''} · 优先级：
                        {task.priority} · 交付 {task.dueDate}
                      </div>
                      <div>方案：{task.concentrationGradient}</div>
                      <div>对照：{task.controlGroup}</div>
                    </div>

                    {/* OpenBot CRO Coordinator Bot Takeover Panel */}
                    {handoff && (
                      <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                            <Bot className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                            <span>{handoff.assignedBotName}</span>
                            <span className="font-mono text-[10px] text-slate-500">
                              ({handoff.assignedBotId})
                            </span>
                          </span>
                          <span
                            className={`text-[11px] font-medium ${
                              handoff.status === 'cro_acked'
                                ? 'text-emerald-700'
                                : handoff.status === 'delivery_failed'
                                  ? 'text-rose-700'
                                  : 'text-sky-800'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-600 space-y-0.5">
                          <div className="truncate">
                            收件通道：<span className="font-mono text-slate-800">{handoff.emailDraft.toHint}</span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-slate-500">
                            <span>盲样：{handoff.maskedSampleCodes.join(', ')} · SMILES 已脱敏</span>
                            <span>下次催办：{handoff.nextFollowUpAt}</span>
                          </div>
                          {handoff.lastError && (
                            <div className="text-rose-700 font-mono text-[11px]">
                              异常：{handoff.lastError}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                          <button
                            type="button"
                            onClick={() => setExpandedEmailTaskId(isEmailOpen ? null : task.id)}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-700 hover:text-sky-800 font-medium"
                          >
                            <Mail className="w-3 h-3" />
                            {isEmailOpen ? '收起脱敏邮件与跟进记录' : `查看脱敏邮件与跟进记录 (${handoff.timeline.length})`}
                          </button>

                          {onCroBotFollowUp && task.status !== '已回流' && (
                            <div className="flex items-center gap-2">
                              {handoff.status === 'delivery_failed' && (
                                <button
                                  type="button"
                                  disabled={busyHandoffId === handoff.handoffId}
                                  onClick={async () => {
                                    setBusyHandoffId(handoff.handoffId);
                                    try {
                                      await onCroBotFollowUp(handoff.handoffId, 'retry_webhook');
                                    } finally {
                                      setBusyHandoffId(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 hover:text-amber-950"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  重试推送
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyHandoffId === handoff.handoffId}
                                onClick={async () => {
                                  setBusyHandoffId(handoff.handoffId);
                                  try {
                                    await onCroBotFollowUp(handoff.handoffId, 'send_reminder');
                                  } finally {
                                    setBusyHandoffId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-800 hover:text-sky-950"
                              >
                                <Send className="w-3 h-3" />
                                {busyHandoffId === handoff.handoffId ? '催办中...' : '触发机器人催办邮件'}
                              </button>
                            </div>
                          )}
                        </div>

                        {isEmailOpen && (
                          <div className="mt-2 pt-2 border-t border-slate-200 space-y-2 text-[11px]">
                            <div className="p-2 rounded bg-white border border-slate-200 space-y-1">
                              <div className="font-semibold text-slate-800">
                                邮件主题：{handoff.emailDraft.subject}
                              </div>
                              <p className="text-slate-600 leading-relaxed">
                                {handoff.emailDraft.bodyPreview}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <div className="font-medium text-slate-700">OpenBot 机器人跟进时间线</div>
                              {handoff.timeline.map((evt) => (
                                <div
                                  key={evt.id}
                                  className="pl-2.5 border-l-2 border-sky-300 space-y-0.5 py-0.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium text-slate-800">{evt.action}</span>
                                    <span className="font-mono text-[10px] text-slate-400">
                                      {evt.timestamp}
                                    </span>
                                  </div>
                                  <p className="text-slate-600 leading-snug">{evt.detail}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-[11px] text-slate-400 font-mono inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {task.createdAt}
                      </span>
                      {task.status !== '已回流' ? (
                        <button
                          type="button"
                          onClick={() => onSimulateTaskReturn(task.id)}
                          className="text-xs font-medium text-emerald-700 hover:text-emerald-900"
                        >
                          回传实测结果并更新闭环 →
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 text-[11px] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          已写入真值库
                        </span>
                      )}
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
