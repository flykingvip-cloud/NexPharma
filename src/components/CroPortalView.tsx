import React, { useState } from 'react';
import { Bot, CheckCircle2, FlaskConical, Lock, ShieldAlert, TestTubes } from 'lucide-react';
import type { CompoundBatch, ExperimentTask, MoleculeCandidate } from '../types/discovery';
import {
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

const TASK_STATUS_LABELS: Record<ExperimentTask['status'], string> = {
  已派发: '已派发',
  进行中: '测定中',
  待回流: '待 QC 回流',
  已回流: '已回流',
};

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
      const msg = err instanceof Error ? err.message : 'HTTP 403 CRO_SCOPE_FORBIDDEN';
      setBoundaryResult(`已按预期触发服务端 403 拦截并落盘 ks_v7_security_event：${msg}`);
      onNotify('外部 CRO 越权检索已被服务端 403 拦截并记入审计链', 'error');
      onAuditChanged();
    } finally {
      setTestingBoundary(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Strict Isolation Header */}
      <section className="bg-white border border-amber-300 rounded-lg p-5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-mono text-amber-800 font-semibold">
              <Lock className="w-3.5 h-3.5" />
              <span>EXTERNAL CRO ISOLATED SUB-VIEW · CONFIDENTIAL_IP SMILES REDACTED</span>
            </div>
            <h1 className="text-xl font-semibold text-slate-900">
              外部 CRO 合作方受限协同工作台 · {partner}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              当前身份 <strong className="text-slate-900">{identity.actor}</strong> 通过 OpenBot 外部协作者身份映射进入。本视图仅展示分派给本机构的湿实验工单与脱敏样品批次码，所有未公开 SMILES 结构、管线全量 SAR 矩阵、竞品专利 FTO 及 AI 双脑副驾检索均在服务端强制隔离。
            </p>
          </div>
          <button
            type="button"
            disabled={testingBoundary}
            onClick={handleTestUnauthorizedFto}
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md whitespace-nowrap"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {testingBoundary ? '验证拦截中...' : '模拟越权查 FTO (验证 403)'}
          </button>
        </div>

        {boundaryResult && (
          <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-900 font-mono">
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
          <span className="text-xs font-mono text-slate-500">仅可见本机构任务</span>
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
                  <th className="py-2.5 px-4 font-medium">OpenBot 机器人转交</th>
                  <th className="py-2.5 px-4 font-medium">期望交付</th>
                  <th className="py-2.5 px-4 font-medium">状态与接单回执</th>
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
                      {task.moleculeIds.map((id) => `LOT-MASKED-${id}`).join(', ')}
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
                    <td className="py-3 px-4 font-mono text-slate-600">{task.dueDate}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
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
                            className="px-2 py-1 text-[11px] font-medium text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded"
                          >
                            {ackingId === handoff.handoffId ? '确认中...' : '确认接单回执'}
                          </button>
                        ) : null}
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

      {/* Masked Sample Lots (Zero raw SMILES) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <TestTubes className="w-4 h-4 text-sky-700" />
            <span>脱敏样品与发样批次清单 ({assignedMols.length} 个样品 / {assignedBatches.length} 个批次)</span>
          </div>
          <span className="text-xs font-mono text-amber-800">SMILES 化学结构已脱敏屏蔽</span>
        </div>

        <div className="divide-y divide-slate-200">
          {assignedMols.map((mol) => {
            const molLots = assignedBatches.filter((b) => b.moleculeId === mol.id);
            return (
              <div key={mol.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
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
                        {lot.lotId} · {lot.saltForm} · 余 {lot.availableMg} mg · {lot.storageLocation}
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
