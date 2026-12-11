import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  GitBranch,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  ActiveLearningPolicy,
  CandidateStatus,
  CompoundBatch,
  ElectronicSignatureRecord,
  ModificationSite,
  MoleculeCandidate,
  PocketInteraction,
  ReviewAnnotation,
  RiskLevel,
  RiskVerificationRecord,
} from '../types/discovery';
import {
  computeDryWetDeviation,
  MODALITY_LABELS,
  STAGE_LABELS,
  STATUS_LABELS,
} from '../utils/discoveryLogic';
import {
  knowledgeClient,
  type CitationVerifyResult,
  type KnowledgeAssetHit,
  type OpenBotIdentity,
  type PipelineSpaceState,
} from '../services/knowledgeClient';
import { Molecule2DSvg } from './Molecule2DSvg';
import { Pocket3DCanvas } from './Pocket3DCanvas';
import { RadarCompareChart } from './RadarCompareChart';
import { BatchInventoryTab } from './BatchInventoryTab';
import type { DispatchDraftPayload } from './DispatchDrawer';

interface MoleculeEvidenceProps {
  molecule: MoleculeCandidate;
  allProjectMolecules: MoleculeCandidate[];
  annotations: ReviewAnnotation[];
  verifiedRisks: Record<string, RiskVerificationRecord>;
  compoundBatches: CompoundBatch[];
  electronicSignatures: ElectronicSignatureRecord[];
  spaceState: PipelineSpaceState | null;
  identity: OpenBotIdentity;
  onSelectMolecule: (moleculeId: string) => void;
  onDecision: (
    moleculeId: string,
    status: CandidateStatus,
    note: string,
    rejectionReason?: string,
    reauthPasscode?: string,
  ) => Promise<boolean | void> | void;
  onToggleSiteLock: (moleculeId: string, siteId: string) => Promise<void> | void;
  onToggleRiskCheck: (moleculeId: string, riskId: string, riskTitle: string) => Promise<void> | void;
  onQuickSyncWetLab: (moleculeId: string) => Promise<void> | void;
  onAddAnnotation: (ann: Omit<ReviewAnnotation, 'id' | 'timestamp'>) => Promise<void> | void;
  onRegisterBatch: (
    payload: Omit<CompoundBatch, 'lotId' | 'registeredAt'>,
  ) => Promise<boolean> | boolean;
  onCoSignSignature: (
    sigId: string,
    coSignNote: string,
    reauthPasscode?: string,
  ) => Promise<boolean> | boolean;
  onOpenDispatch: (moleculeIds: string[], draft?: DispatchDraftPayload) => void;
  onOpenAuditDrawer: () => void;
  onOpenDmta: (moleculeId: string) => void;
  onTriggerRetrain?: (policy: ActiveLearningPolicy) => Promise<boolean>;
  onEscalateDeviation?: (
    moleculeId: string,
    summary: string,
    metricLabels: string[],
  ) => Promise<boolean>;
  onEscalateFto?: (moleculeId: string, summary: string) => Promise<boolean>;
  onOpenCommandCenter?: () => void;
  onTriggerFreezeModal: () => void;
  onOpenPccReport?: () => void;
  onOpenAssayImport?: () => void;
  onAuditChanged: () => void;
}

type StructureView = '2d' | '3d';
type CenterTab = 'dry_wet' | 'radar' | 'admet' | 'retro' | 'inventory';

const RISK_LABEL: Record<RiskLevel, { text: string; cls: string }> = {
  pass: { text: '● 达标', cls: 'text-emerald-700' },
  warn: { text: '△ 关注', cls: 'text-amber-700' },
  fail: { text: '× 高风险', cls: 'text-rose-700' },
};

const REJECTION_PRESETS = [
  'hERG / 心脏毒性风险过高',
  '溶解度或肝微粒体稳定性不达标',
  '逆合成路线复杂 / 原料不可得',
  '专利 FTO 冲突（落入竞品权利要求）',
  '湿实验验证活性远劣于预测',
];

export const MoleculeEvidence: React.FC<MoleculeEvidenceProps> = ({
  molecule,
  allProjectMolecules,
  annotations,
  verifiedRisks,
  compoundBatches,
  electronicSignatures,
  spaceState,
  identity,
  onSelectMolecule,
  onDecision,
  onToggleSiteLock,
  onToggleRiskCheck,
  onQuickSyncWetLab,
  onAddAnnotation,
  onRegisterBatch,
  onCoSignSignature,
  onOpenDispatch,
  onOpenAuditDrawer,
  onOpenDmta,
  onTriggerRetrain,
  onEscalateDeviation,
  onEscalateFto,
  onOpenCommandCenter,
  onTriggerFreezeModal,
  onOpenPccReport,
  onOpenAssayImport,
  onAuditChanged,
}) => {
  const [structureView, setStructureView] = useState<StructureView>('2d');
  const [centerTab, setCenterTab] = useState<CenterTab>('dry_wet');
  const [rightOpen, setRightOpen] = useState<boolean>(true);

  const [activeSiteId, setActiveSiteId] = useState<string | null>(
    molecule.modificationSites[0]?.id ?? null,
  );
  const [retrainBusy, setRetrainBusy] = useState<boolean>(false);
  const [deviationEscalating, setDeviationEscalating] = useState<boolean>(false);
  const [deviationEscalated, setDeviationEscalated] = useState<boolean>(false);
  const [ftoEscalating, setFtoEscalating] = useState<boolean>(false);
  const [ftoEscalated, setFtoEscalated] = useState<boolean>(false);

  useEffect(() => {
    setDeviationEscalated(false);
    setFtoEscalated(false);
  }, [molecule.id]);
  const [selectedInteractionId, setSelectedInteractionId] = useState<string | null>(
    molecule.pocketInteractions[0]?.id ?? null,
  );
  const [expandedMetricKeys, setExpandedMetricKeys] = useState<string[]>([
    molecule.dryWetMetrics[0]?.key ?? 'ic50',
  ]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState<number>(0);
  const [compareMolId, setCompareMolId] = useState<string>(
    allProjectMolecules.find((m) => m.id !== molecule.id)?.id ?? '',
  );

  // KnowledgeOS live search & citation verification
  const [kbQuery, setKbQuery] = useState<string>(molecule.id);
  const [kbHits, setKbHits] = useState<KnowledgeAssetHit[]>([]);
  const [kbLoading, setKbLoading] = useState<boolean>(false);
  const [verifiedMap, setVerifiedMap] = useState<Record<string, CitationVerifyResult>>({});
  const [verifyingDocId, setVerifyingDocId] = useState<string | null>(null);

  // Inline review comment
  const [commentText, setCommentText] = useState<string>('');
  const [commentRole, setCommentRole] = useState<ReviewAnnotation['role']>(
    identity.role === 'QA 合规官' || identity.role === '外部 CRO' ? '药物化学' : identity.role,
  );

  // Structured Elimination & Lock Gatekeeping Modals + 21 CFR Part 11 Co-Sign
  const [showEliminateModal, setShowEliminateModal] = useState<boolean>(false);
  const [rejectPreset, setRejectPreset] = useState<string>(REJECTION_PRESETS[0]);
  const [rejectNote, setRejectNote] = useState<string>('');
  const [rejectPasscode, setRejectPasscode] = useState<string>('');
  const [showLockModal, setShowLockModal] = useState<boolean>(false);
  const [lockNote, setLockNote] = useState<string>('多维干湿证据达标，锁定母核推进至下阶段验证');
  const [lockPasscode, setLockPasscode] = useState<string>('');
  const [lockAttested, setLockAttested] = useState<boolean>(true);
  const [coSignNotes, setCoSignNotes] = useState<Record<string, string>>({});
  const [coSignPasscodes, setCoSignPasscodes] = useState<Record<string, string>>({});
  const [coSigningId, setCoSigningId] = useState<string | null>(null);
  const [copiedSmiles, setCopiedSmiles] = useState<boolean>(false);

  const molBatches = useMemo(
    () => compoundBatches.filter((b) => b.moleculeId === molecule.id),
    [compoundBatches, molecule.id],
  );
  const molSignatures = useMemo(
    () => electronicSignatures.filter((s) => s.moleculeId === molecule.id),
    [electronicSignatures, molecule.id],
  );

  const spaceId = spaceState?.spaceId ?? `SPC-${molecule.projectId.replace(/^PRJ-/, '')}`;
  const isFrozen = Boolean(spaceState?.frozen);
  const isQaReadOnly = Boolean(identity.readOnlyQa || identity.role === 'QA 合规官');

  useEffect(() => {
    if (identity.role !== 'QA 合规官' && identity.role !== '外部 CRO') {
      setCommentRole(identity.role);
    }
  }, [identity.role]);

  useEffect(() => {
    setActiveSiteId(molecule.modificationSites[0]?.id ?? null);
    setSelectedInteractionId(molecule.pocketInteractions[0]?.id ?? null);
    setSelectedRouteIndex(0);
    setExpandedMetricKeys(molecule.dryWetMetrics[0] ? [molecule.dryWetMetrics[0].key] : []);
    setKbQuery(molecule.id);
    setShowEliminateModal(false);
    setShowLockModal(false);
    setRejectNote('');
    setLockNote('多维干湿证据达标，锁定母核推进至下阶段验证');
    const peer = allProjectMolecules.find((m) => m.id !== molecule.id);
    setCompareMolId(peer?.id ?? '');
  }, [molecule.id, allProjectMolecules]);

  // Fetch relevant KnowledgeOS patent / SOP hits whenever molecule or space changes
  useEffect(() => {
    let active = true;
    const loadHits = async () => {
      setKbLoading(true);
      try {
        const res = await knowledgeClient.searchKnowledge(identity, {
          spaceId,
          query: '',
          moleculeId: molecule.id,
        });
        if (active) setKbHits(res.hits);
      } catch {
        if (active) setKbHits([]);
      } finally {
        if (active) setKbLoading(false);
      }
    };
    loadHits();
    return () => {
      active = false;
    };
  }, [spaceId, molecule.id, identity]);

  const currentIdx = allProjectMolecules.findIndex((m) => m.id === molecule.id);
  const handlePrev = () => {
    if (allProjectMolecules.length <= 1) return;
    const prev = (currentIdx - 1 + allProjectMolecules.length) % allProjectMolecules.length;
    onSelectMolecule(allProjectMolecules[prev].id);
  };
  const handleNext = () => {
    if (allProjectMolecules.length <= 1) return;
    const next = (currentIdx + 1) % allProjectMolecules.length;
    onSelectMolecule(allProjectMolecules[next].id);
  };

  // Keyboard shortcuts: Escape closes modals; [ and ] switch molecules when not typing inside form fields
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showLockModal) {
          setShowLockModal(false);
          return;
        }
        if (showEliminateModal) {
          setShowEliminateModal(false);
          return;
        }
      }
      if (showEliminateModal || showLockModal) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (e.key === '[' || (e.altKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        if (allProjectMolecules.length > 1) {
          const prev = (currentIdx - 1 + allProjectMolecules.length) % allProjectMolecules.length;
          onSelectMolecule(allProjectMolecules[prev].id);
        }
      } else if (e.key === ']' || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        if (allProjectMolecules.length > 1) {
          const next = (currentIdx + 1) % allProjectMolecules.length;
          onSelectMolecule(allProjectMolecules[next].id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [allProjectMolecules, currentIdx, onSelectMolecule, showEliminateModal, showLockModal]);

  const handleCopySmiles = async () => {
    try {
      await navigator.clipboard.writeText(molecule.smilesOrSeq);
      setCopiedSmiles(true);
      window.setTimeout(() => setCopiedSmiles(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted iframes
    }
  };

  const activeSite: ModificationSite | null =
    molecule.modificationSites.find((s) => s.id === activeSiteId) ??
    molecule.modificationSites[0] ??
    null;

  const pendingWetMetrics = useMemo(
    () => molecule.dryWetMetrics.filter((m) => m.wetMeasured === null),
    [molecule.dryWetMetrics],
  );

  const highDeviationMetrics = useMemo(
    () => molecule.dryWetMetrics.filter((m) => computeDryWetDeviation(m).isHighDeviation),
    [molecule.dryWetMetrics],
  );

  const molAnnotations = useMemo(
    () =>
      annotations.filter(
        (a) => a.projectId === molecule.projectId && a.targetId === molecule.id,
      ),
    [annotations, molecule.projectId, molecule.id],
  );

  const comparePeer = allProjectMolecules.find((m) => m.id === compareMolId);
  const radarList = comparePeer ? [molecule, comparePeer] : [molecule];
  const activeRoute = molecule.retrosynthesisRoutes[selectedRouteIndex] ?? null;

  const toggleMetricExpand = (key: string) => {
    setExpandedMetricKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleKbSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setKbLoading(true);
    try {
      const res = await knowledgeClient.searchKnowledge(identity, {
        spaceId,
        query: kbQuery,
        moleculeId: molecule.id,
      });
      setKbHits(res.hits);
    } finally {
      setKbLoading(false);
    }
  };

  const handleVerifyCitation = async (hit: KnowledgeAssetHit) => {
    setVerifyingDocId(hit.docId);
    try {
      const result = await knowledgeClient.verifyCitation(identity, {
        docId: hit.docId,
        version: hit.version,
        chunkId: hit.chunkId,
        sha256: hit.sha256,
      });
      setVerifiedMap((prev) => ({ ...prev, [hit.docId]: result }));
      onAuditChanged();
    } finally {
      setVerifyingDocId(null);
    }
  };

  const handleInlineCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    await onAddAnnotation({
      projectId: molecule.projectId,
      targetType: 'molecule',
      targetId: molecule.id,
      author: identity.actor,
      role: commentRole,
      tag: '结论',
      content: commentText.trim(),
    });
    setCommentText('');
  };

  const handleInteractionClick = (inter: PocketInteraction) => {
    setSelectedInteractionId(inter.id);
    setStructureView('3d');
  };

  const riskChecklist = useMemo(() => {
    const items: { id: string; title: string; level: RiskLevel; detail: string }[] = [];
    molecule.patentReferences.forEach((p) => {
      items.push({
        id: `pat-${p.id}`,
        title: `FTO 核查 · ${p.patentNo} (${p.assignee})`,
        level: p.ftoRisk,
        detail: `Tanimoto ${(p.similarity * 100).toFixed(0)}% · ${p.claimNote}`,
      });
    });
    molecule.anomalyFlags.forEach((flag, idx) => {
      items.push({
        id: `anom-${idx}`,
        title: `异常偏差预警 #${idx + 1}`,
        level: 'fail',
        detail: flag,
      });
    });
    if (items.length === 0) {
      items.push({
        id: 'baseline-ok',
        title: 'PAINS / 反应性警示子结构扫描',
        level: 'pass',
        detail: '未检出警示子结构，可进入下一轮药理或工艺评估。',
      });
    }
    return items;
  }, [molecule.patentReferences, molecule.anomalyFlags]);

  return (
    <div className="flex flex-col lg:h-[calc(100vh-120px)] bg-white border border-slate-200 rounded-lg overflow-hidden">
      {/* ================================================================
          Top Cockpit Context Ribbon (Molecule Switcher + Live Sync + Freeze)
      ================================================================ */}
      <div className="shrink-0 px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="inline-flex items-center border border-slate-200 bg-white rounded-md">
            <button
              type="button"
              onClick={handlePrev}
              aria-label="上一个候选分子 (快捷键 [)"
              title="上一个候选分子 (快捷键 [)"
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 border-r border-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <select
              aria-label="选择分子证据舱对象"
              value={molecule.id}
              onChange={(e) => onSelectMolecule(e.target.value)}
              className="font-mono font-semibold text-xs text-slate-900 bg-transparent px-2.5 py-1.5 focus:outline-none max-w-[230px] truncate"
            >
              {allProjectMolecules.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} · {m.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleNext}
              aria-label="下一个候选分子 (快捷键 ] 或 Alt+↓)"
              title="下一个候选分子 (快捷键 ] 或 Alt+↓)"
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 border-l border-slate-200"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {allProjectMolecules.length > 0 && currentIdx >= 0 && (
            <span
              className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap"
              title="使用快捷键 [ / ] 或 Alt+↑ / Alt+↓ 快速连续审阅同批次候选分子"
            >
              {currentIdx + 1} / {allProjectMolecules.length}
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>{MODALITY_LABELS[molecule.modality]}</span>
            <span aria-hidden="true">·</span>
            <span>{STAGE_LABELS[molecule.stage]}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold ${
                molecule.status === 'locked'
                  ? 'text-emerald-700'
                  : molecule.status === 'rejected'
                    ? 'text-rose-700'
                    : 'text-sky-700'
              }`}
            >
              {STATUS_LABELS[molecule.status]}
            </span>
            <span aria-hidden="true" className="hidden xl:inline">·</span>
            <span className="hidden xl:inline font-mono tabular-nums text-slate-500">
              {molecule.dataSnapshotId} / {molecule.modelVersion} / 空间 {spaceId}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pendingWetMetrics.length > 0 && (
            <button
              type="button"
              onClick={() => onQuickSyncWetLab(molecule.id)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-md whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-700" />
              同步湿实验回流 (+{pendingWetMetrics.length})
            </button>
          )}

          {onOpenAssayImport && (
            <button
              type="button"
              onClick={onOpenAssayImport}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-sky-700" />
              CRO CSV/QC
            </button>
          )}

          {onOpenPccReport && (
            <button
              type="button"
              onClick={onOpenPccReport}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-sky-700" />
              PCC 评审报告
            </button>
          )}

          <button
            type="button"
            onClick={onTriggerFreezeModal}
            title={isFrozen ? '服务端写拦截策略：HTTP 409 SPACE_COMPLIANCE_FROZEN' : '发起 PCC 申报期只读锁库'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
              isFrozen
                ? 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {isFrozen ? <Lock className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5 text-sky-700" />}
            {isFrozen ? '申报期只读锁库中' : 'PCC 合规锁库'}
          </button>

          <button
            type="button"
            onClick={() => onOpenDmta(molecule.id)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap"
          >
            <GitBranch className="w-3.5 h-3.5" />
            演化血缘
          </button>

          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            aria-label={rightOpen ? '收起右侧证据与决策栏' : '展开右侧证据与决策栏'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap"
          >
            {rightOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
            {rightOpen ? '收起右栏' : '展开右栏'}
          </button>
        </div>
      </div>

      {/* Compliance Freeze Alert Strip (when space is frozen via KnowledgeOS :freeze) */}
      {isFrozen && (
        <div
          role="alert"
          className="shrink-0 px-4 py-2 bg-rose-50 border-b border-rose-200 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-rose-700 shrink-0" />
            <span>
              <strong>已进入申报期只读锁库：</strong>
              原因「{spaceState?.freezeReason}」· 操作人 {spaceState?.frozenBy} ({spaceState?.frozenAt})。当前仅支持查阅与迎检核验，任何修改将被系统合规拦截并留痕。
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenAuditDrawer}
            className="text-rose-800 font-semibold underline underline-offset-2 whitespace-nowrap"
          >
            查看审计拦截流
          </button>
        </div>
      )}

      {/* ================================================================
          Main 3-Column Independent-Scroll Scientific Cockpit
      ================================================================ */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
        {/* --------------------------------------------------------------
            LEFT COLUMN (~32%): 2D/3D Structure + Site Locking + Residues
        -------------------------------------------------------------- */}
        <section className="lg:w-[32%] lg:min-w-[340px] lg:max-w-[440px] lg:h-full flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200 bg-white lg:overflow-hidden">
          <div className="shrink-0 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
            <h2 className="text-xs font-semibold text-slate-900">
              {molecule.modality === 'peptide'
                ? '大环序列与 3D 结合口袋'
                : molecule.modality === 'adc'
                  ? 'ADC 偶联结构与表位可开发性'
                  : molecule.modality === 'antibody'
                    ? '抗体表位与序列构象特征'
                    : molecule.modality === 'mrna_lnp'
                      ? 'mRNA 序列折叠与 LNP 制剂特征'
                      : '分子结构与 3D 口袋构象'}
            </h2>
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/80 rounded-md text-[11px]">
              <button
                type="button"
                onClick={() => setStructureView('2d')}
                className={`px-2 py-0.5 rounded font-medium whitespace-nowrap ${
                  structureView === '2d' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                }`}
              >
                2D 结构/位点
              </button>
              <button
                type="button"
                onClick={() => setStructureView('3d')}
                className={`px-2 py-0.5 rounded font-medium whitespace-nowrap ${
                  structureView === '3d' ? 'bg-white text-sky-800 shadow-2xs' : 'text-slate-600'
                }`}
              >
                3D 口袋构象
              </button>
            </div>
          </div>

          <div className="flex-1 lg:overflow-y-auto p-4 space-y-4">
            {/* Structure Canvas */}
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
              {structureView === '2d' ? (
                <Molecule2DSvg
                  variant={molecule.structureVariant}
                  sites={molecule.modificationSites}
                  activeSiteId={activeSite?.id ?? null}
                  onSelectSite={(site) => setActiveSiteId(site.id)}
                />
              ) : (
                <Pocket3DCanvas
                  molecule={molecule}
                  selectedInteractionId={selectedInteractionId}
                  onSelectInteraction={handleInteractionClick}
                />
              )}

              {/* Active Site Lock Control Bar */}
              {activeSite && (
                <div className="px-3.5 py-2.5 bg-slate-900 text-slate-100 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold truncate">
                        {activeSite.label} · {activeSite.groupName}
                      </span>
                      <span className="text-[11px] font-mono text-sky-300 whitespace-nowrap">
                        {activeSite.locked ? '已锁定约束' : activeSite.role}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 truncate mt-0.5" title={activeSite.sarImpact}>
                      {activeSite.sarImpact}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleSiteLock(molecule.id, activeSite.id)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                      activeSite.locked
                        ? 'bg-slate-700 hover:bg-slate-600 text-slate-100'
                        : 'bg-sky-600 hover:bg-sky-500 text-white'
                    }`}
                  >
                    {activeSite.locked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                    {activeSite.locked ? '解锁位点' : '锁定母核'}
                  </button>
                </div>
              )}
            </div>

            {/* SMILES / Sequence copy-ready reference */}
            <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
              <div className="flex items-center justify-between gap-2 text-slate-500 mb-1">
                <span>
                  {molecule.modality === 'peptide'
                    ? '序列 / 环化拓扑'
                    : molecule.modality === 'adc'
                      ? 'ADC 偶联拓扑 / Linker-Payload 标识'
                      : molecule.modality === 'antibody'
                        ? '抗体 CDR 序列与工程化标识'
                        : molecule.modality === 'mrna_lnp'
                          ? 'mRNA 序列结构 / LNP 配方标识'
                          : 'SMILES 结构式'}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono truncate max-w-[150px]">{molecule.scaffoldSummary}</span>
                  <button
                    type="button"
                    onClick={handleCopySmiles}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-700 hover:text-sky-700 hover:border-sky-300 transition-colors whitespace-nowrap"
                  >
                    {copiedSmiles ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-700" />
                        <span className="text-emerald-700">已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>复制</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              <div className="font-mono text-slate-800 break-all leading-relaxed">
                {molecule.smilesOrSeq}
              </div>
            </div>

            {/* Biologics / ADC Developability & Conjugation Profile */}
            {molecule.biologicsProfile && (
              <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">
                    大分子 / ADC 关键可开发性与偶联参数
                  </span>
                  <span
                    className={`font-mono text-[11px] font-medium ${
                      molecule.biologicsProfile.immunogenicityRisk === 'pass'
                        ? 'text-emerald-700'
                        : molecule.biologicsProfile.immunogenicityRisk === 'warn'
                          ? 'text-amber-700'
                          : 'text-rose-700'
                    }`}
                  >
                    免疫原性：
                    {molecule.biologicsProfile.immunogenicityRisk === 'pass'
                      ? '低风险'
                      : molecule.biologicsProfile.immunogenicityRisk === 'warn'
                        ? '中风险'
                        : '高风险'}
                  </span>
                </div>
                <div className="p-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                  {molecule.biologicsProfile.dar !== undefined && (
                    <div>
                      <div className="text-slate-500">药抗比 (DAR)</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900">
                        {molecule.biologicsProfile.dar.toFixed(1)}
                      </div>
                    </div>
                  )}
                  {molecule.biologicsProfile.linkerType && (
                    <div>
                      <div className="text-slate-500">连接子 (Linker)</div>
                      <div className="font-medium text-slate-900 truncate" title={molecule.biologicsProfile.linkerType}>
                        {molecule.biologicsProfile.linkerType}
                      </div>
                    </div>
                  )}
                  {molecule.biologicsProfile.payloadClass && (
                    <div>
                      <div className="text-slate-500">载荷 (Payload)</div>
                      <div className="font-medium text-slate-900 truncate" title={molecule.biologicsProfile.payloadClass}>
                        {molecule.biologicsProfile.payloadClass}
                      </div>
                    </div>
                  )}
                  {molecule.biologicsProfile.conjugationSite && (
                    <div>
                      <div className="text-slate-500">偶联位点</div>
                      <div className="font-mono text-slate-900 truncate" title={molecule.biologicsProfile.conjugationSite}>
                        {molecule.biologicsProfile.conjugationSite}
                      </div>
                    </div>
                  )}
                  {molecule.biologicsProfile.internalizationPct !== undefined && (
                    <div>
                      <div className="text-slate-500">肿瘤细胞内化率</div>
                      <div className="font-mono tabular-nums font-semibold text-sky-800">
                        {molecule.biologicsProfile.internalizationPct}%
                      </div>
                    </div>
                  )}
                  {molecule.biologicsProfile.plasmaStabilityDays !== undefined && (
                    <div>
                      <div className="text-slate-500">血浆稳定性</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900">
                        {molecule.biologicsProfile.plasmaStabilityDays} days
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="text-slate-500">SEC-HPLC 聚体率</div>
                    <div
                      className={`font-mono tabular-nums font-semibold ${
                        molecule.biologicsProfile.secAggregationPct <= 2.5
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {molecule.biologicsProfile.secAggregationPct}%
                    </div>
                  </div>
                  <div className="col-span-2 pt-1.5 border-t border-slate-100">
                    <div className="text-slate-500">结合表位与分子机制</div>
                    <div className="text-slate-800 mt-0.5 leading-relaxed">
                      {molecule.biologicsProfile.epitopeSummary}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* mRNA Sequence Optimization & LNP Delivery Formulation Profile */}
            {molecule.nucleicAcidLnpProfile && (
              <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">
                    mRNA 序列优化与 LNP 递送制剂参数
                  </span>
                  <span
                    className={`font-mono text-[11px] font-medium ${
                      molecule.nucleicAcidLnpProfile.innateImmuneRisk === 'pass'
                        ? 'text-emerald-700'
                        : molecule.nucleicAcidLnpProfile.innateImmuneRisk === 'warn'
                          ? 'text-amber-700'
                          : 'text-rose-700'
                    }`}
                  >
                    天然免疫风险：
                    {molecule.nucleicAcidLnpProfile.innateImmuneRisk === 'pass'
                      ? '低风险'
                      : molecule.nucleicAcidLnpProfile.innateImmuneRisk === 'warn'
                        ? '中风险'
                        : '高风险'}
                  </span>
                </div>
                <div className="p-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                  <div className="col-span-2">
                    <div className="text-slate-500">核酸构型</div>
                    <div className="font-medium text-slate-900">
                      {molecule.nucleicAcidLnpProfile.constructType}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">UTR 翻译优化评分</div>
                    <div className="font-mono tabular-nums font-semibold text-sky-800">
                      {molecule.nucleicAcidLnpProfile.utrOptimizationScore} / 100
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">密码子适应指数 (CAI)</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900">
                      {molecule.nucleicAcidLnpProfile.caiIndex.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">二级结构自由能 (MFE)</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900">
                      {molecule.nucleicAcidLnpProfile.mfeKcalMol} kcal/mol
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">可电离脂质编号</div>
                    <div className="font-mono text-slate-900 truncate" title={molecule.nucleicAcidLnpProfile.lnpLipidId}>
                      {molecule.nucleicAcidLnpProfile.lnpLipidId}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">DLS 水合粒径 / PDI</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900">
                      {molecule.nucleicAcidLnpProfile.particleSizeNm} nm ·{' '}
                      <span
                        className={
                          molecule.nucleicAcidLnpProfile.pdi <= 0.15
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        PDI {molecule.nucleicAcidLnpProfile.pdi.toFixed(2)}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">RiboGreen 包封率 (EE%)</div>
                    <div
                      className={`font-mono tabular-nums font-semibold ${
                        molecule.nucleicAcidLnpProfile.encapsulationPct >= 90
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {molecule.nucleicAcidLnpProfile.encapsulationPct}%
                    </div>
                  </div>
                  <div className="col-span-2 pt-1.5 border-t border-slate-100">
                    <div className="text-slate-500">靶向器官趋向性与递送特征</div>
                    <div className="text-slate-800 mt-0.5 leading-relaxed">
                      {molecule.nucleicAcidLnpProfile.organTropism}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Interactive Modification Sites List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">
                  结构修饰位点与生成约束 ({molecule.modificationSites.length})
                </span>
                <span className="text-[11px] text-slate-500">点击定位并锁定</span>
              </div>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                {molecule.modificationSites.map((site) => {
                  const selected = site.id === activeSite?.id;
                  return (
                    <button
                      key={site.id}
                      type="button"
                      onClick={() => {
                        setActiveSiteId(site.id);
                        setStructureView('2d');
                      }}
                      className={`w-full text-left px-3 py-2.5 text-xs transition-colors ${
                        selected ? 'bg-sky-50/80' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {site.label} · {site.groupName}
                        </span>
                        <span
                          className={`text-[11px] font-medium whitespace-nowrap ${
                            site.locked ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {site.locked ? '● 已锁定母核' : site.role}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                        {site.sarImpact}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Pocket Residue Interactions List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">
                  关键口袋残基相互作用 ({molecule.pocketInteractions.length})
                </span>
                <span className="text-[11px] text-sky-700">点击联动 3D 口袋</span>
              </div>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                {molecule.pocketInteractions.map((inter) => {
                  const active = inter.id === selectedInteractionId;
                  return (
                    <button
                      key={inter.id}
                      type="button"
                      onClick={() => handleInteractionClick(inter)}
                      className={`w-full text-left px-3 py-2.5 text-xs transition-colors ${
                        active ? 'bg-sky-50/80' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {inter.residue} ({inter.chain})
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-sky-800 font-semibold">
                          {inter.distanceAngstrom.toFixed(1)} Å · {inter.strength}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                        {inter.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------------------
            CENTER COLUMN (Flex-1): Calibrated KPIs + Dry/Wet + Radar + ADMET + Retro
        -------------------------------------------------------------- */}
        <section className="flex-1 min-w-0 lg:h-full flex flex-col bg-slate-50/60 lg:overflow-hidden">
          {/* 4 Calibrated Scientific KPI Cells */}
          <div className="shrink-0 grid grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-white border-b border-slate-200">
            <div className="px-4 py-3">
              <div className="text-[11px] text-slate-500">综合帕累托评分</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {molecule.compositeScore.toFixed(1)}
                </span>
                <span className="text-xs font-mono text-slate-500">
                  ±{molecule.scoreUncertainty}
                </span>
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-slate-500">靶点活性 IC50 (实测 / 预测)</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {molecule.ic50WetNm !== null ? molecule.ic50WetNm : molecule.ic50PredNm}
                </span>
                <span className="text-xs font-mono text-slate-500">
                  nM ({molecule.ic50WetNm !== null ? `预测 ${molecule.ic50PredNm}` : '待湿测'})
                </span>
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-slate-500">可合成性 SA / 综合可行度</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {molecule.saScore.toFixed(1)}
                </span>
                <span className="text-xs font-mono text-slate-500">
                  / 10 · {molecule.feasibilityPct}%
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setCenterTab('dry_wet');
                if (highDeviationMetrics.length > 0) {
                  setExpandedMetricKeys(highDeviationMetrics.map((m) => m.key));
                }
              }}
              className={`px-4 py-3 text-left transition-colors ${
                highDeviationMetrics.length > 0 || molecule.anomalyFlags.length > 0
                  ? 'hover:bg-rose-50/70 cursor-pointer'
                  : 'hover:bg-slate-50 cursor-pointer'
              }`}
              title="点击定位干湿对照并展开全部超阈值偏差项"
            >
              <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
                <span>干湿偏差与异常监控</span>
                {(highDeviationMetrics.length > 0 || molecule.anomalyFlags.length > 0) && (
                  <span className="text-[10px] font-medium text-rose-700 underline underline-offset-2">
                    去处置
                  </span>
                )}
              </div>
              <div className="mt-1 text-xs font-semibold">
                {highDeviationMetrics.length > 0 || molecule.anomalyFlags.length > 0 ? (
                  <span className="text-rose-700">
                    × {Math.max(highDeviationMetrics.length, molecule.anomalyFlags.length)} 项偏差预警
                  </span>
                ) : (
                  <span className="text-emerald-700">● 干湿口径一致</span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                {molecule.wetLabStatusLabel}
              </div>
            </button>
          </div>

          {/* Center Tab Bar */}
          <div className="shrink-0 px-4 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  { id: 'dry_wet', label: '干湿对照' },
                  { id: 'radar', label: '帕累托雷达' },
                  { id: 'admet', label: 'ADMET 全谱' },
                  { id: 'retro', label: `逆合成 (${molecule.retrosynthesisRoutes.length})` },
                  { id: 'inventory', label: `批次库存 (${molBatches.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCenterTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    centerTab === tab.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onOpenDispatch([molecule.id])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              派发合成/湿实验
            </button>
          </div>

          {/* Center Scrollable Stage */}
          <div className="flex-1 lg:overflow-y-auto p-4 space-y-4">
            {/* TAB 1: Dry vs Wet Comparison with Expandable LIMS Batch Drawers */}
            {centerTab === 'dry_wet' && (
              <div className="space-y-3">
                {(highDeviationMetrics.length > 0 || molecule.anomalyFlags.length > 0) && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div className="text-xs text-rose-950 min-w-0">
                          <div className="font-semibold">
                            检测到 {Math.max(highDeviationMetrics.length, molecule.anomalyFlags.length)} 项干湿偏差/异常预警，请选择执行闭环动作：
                          </div>
                          <div className="text-[11px] text-rose-800 mt-0.5">
                            {highDeviationMetrics.length > 0
                              ? highDeviationMetrics
                                  .map((m) => {
                                    const d = computeDryWetDeviation(m);
                                    return `${m.label}（${d.summaryLabel}）`;
                                  })
                                  .join(' · ')
                              : molecule.anomalyFlags.join(' · ')}
                          </div>
                        </div>
                      </div>
                      {deviationEscalated && onOpenCommandCenter && (
                        <button
                          type="button"
                          onClick={onOpenCommandCenter}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-medium whitespace-nowrap"
                        >
                          前往指挥台追踪
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {onTriggerRetrain && (
                        <button
                          type="button"
                          disabled={retrainBusy || isQaReadOnly || isFrozen}
                          onClick={async () => {
                            setRetrainBusy(true);
                            try {
                              const ok = await onTriggerRetrain('weighted_outliers');
                              if (ok) onOpenDmta(molecule.id);
                            } finally {
                              setRetrainBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${retrainBusy ? 'animate-spin' : ''}`} />
                          {retrainBusy ? '重训中...' : '加权重训 → DMTA'}
                        </button>
                      )}

                      {onEscalateDeviation && (
                        <button
                          type="button"
                          disabled={deviationEscalating || isQaReadOnly || isFrozen}
                          onClick={async () => {
                            setDeviationEscalating(true);
                            try {
                              const labels = highDeviationMetrics.map((m) => m.label);
                              const summary = `${molecule.id} 触发高偏差预警（${
                                labels.length > 0
                                  ? highDeviationMetrics
                                      .map((m) => `${m.label} ${computeDryWetDeviation(m).summaryLabel}`)
                                      .join('；')
                                  : molecule.anomalyFlags.join('；')
                              }），已交办 OpenBot 前端药化研发助理开展 SAR 纠偏优化与重训评估。`;
                              const ok = await onEscalateDeviation(molecule.id, summary, labels);
                              if (ok) setDeviationEscalated(true);
                            } finally {
                              setDeviationEscalating(false);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {deviationEscalating
                            ? '派发中...'
                            : deviationEscalated
                              ? '已交办前端药化数字人 ✓'
                              : '交办前端药化数字人纠偏'}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isQaReadOnly || isFrozen}
                        onClick={() =>
                          onOpenDispatch([molecule.id], {
                            moleculeIds: [molecule.id],
                            taskType: '体外生化/细胞测定',
                            croPartner: '内部肿瘤细胞学与生化平台',
                            sampleAmountMg: 10,
                            concentrationGradient: '10 点 3 倍梯度 (0.1 nM – 10 μM, n=3)',
                            controlGroup:
                              molecule.projectId === 'PRJ-KRAS-G12D'
                                ? 'MRTX1133 (阳性对照) + DMSO'
                                : 'Deucravacitinib (阳性对照)',
                            priority: '高',
                            rationale: `[偏差预警复测] ${molecule.id} 干湿对照出现 ${
                              highDeviationMetrics
                                .map((m) => `${m.label}(${computeDryWetDeviation(m).summaryLabel})`)
                                .join('、') || molecule.anomalyFlags.join('、')
                            }，申请复测核验批次误差。`,
                            sourceLabel: '干湿偏差预警复测',
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-medium disabled:opacity-50"
                      >
                        <FlaskConical className="w-3.5 h-3.5 text-sky-700" />
                        派发偏差复测工单
                      </button>

                      <button
                        type="button"
                        disabled={isQaReadOnly || isFrozen}
                        onClick={() => setShowEliminateModal(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 text-xs font-medium disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        淘汰留因
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>点击任意指标行可展开 LIMS 批次、测定来源与偏差阈值说明</span>
                  <span className="font-mono">
                    数据快照：{molecule.dataSnapshotId} · DMTA R{molecule.dmtaRound}
                  </span>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200 overflow-hidden">
                  {molecule.dryWetMetrics.map((metric) => {
                    const dev = computeDryWetDeviation(metric);
                    const expanded = expandedMetricKeys.includes(metric.key);
                    return (
                      <div key={metric.key} className="bg-white">
                        <button
                          type="button"
                          onClick={() => toggleMetricExpand(metric.key)}
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {expanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {metric.label}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                                目标 {metric.targetThreshold}
                              </span>
                            </div>
                            <div className="pl-5 mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                              <span>
                                AI 预测：<strong className="text-sky-800">{metric.predicted} {metric.unit}</strong>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>95% CI [{metric.ciLow} – {metric.ciHigh}]</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-4 shrink-0 text-right font-mono tabular-nums">
                            <div>
                              <div className="text-[10px] text-slate-400">湿实验实测</div>
                              <div
                                className={`text-xs font-semibold ${
                                  !dev.hasWetData
                                    ? 'text-amber-700'
                                    : dev.isHighDeviation
                                      ? 'text-rose-700'
                                      : 'text-emerald-700'
                                }`}
                              >
                                {metric.wetMeasured !== null
                                  ? `${metric.wetMeasured} ${metric.unit}`
                                  : '待湿测回流'}
                              </div>
                            </div>
                            <div className="min-w-[84px] text-right">
                              <div className="text-[10px] text-slate-400">干湿口径</div>
                              <div
                                className={`text-xs font-semibold ${
                                  !dev.hasWetData
                                    ? 'text-slate-500'
                                    : dev.isHighDeviation
                                      ? 'text-rose-700'
                                      : dev.direction === 'better'
                                        ? 'text-emerald-700'
                                        : 'text-slate-700'
                                }`}
                              >
                                {dev.summaryLabel}
                              </div>
                            </div>
                          </div>
                        </button>

                        {expanded && (
                          <div className="px-9 pb-3 pt-2 bg-slate-50/80 border-t border-slate-100 text-xs text-slate-600 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                测定来源与批次：
                                <strong className="font-mono text-slate-800">
                                  {metric.assaySource || '待 LIMS/CRO 实验回流'}
                                </strong>
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                预警阈值：±{metric.deviationAlertPct}% ({metric.scale === 'log' ? '对数尺度' : '线性尺度'})
                              </span>
                            </div>
                            <div>
                              SAR 构效演变摘要：{molecule.sarDeltaSummary}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 2: Multi-Objective Pareto Radar Comparison */}
            {centerTab === 'radar' && (
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      多目标帕累托七维属性权衡（含不确定度包络）
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      将当前分子与同管线参照分子叠加对照，识别短板维度
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <label htmlFor="radar-peer-select" className="text-slate-500 whitespace-nowrap">
                      对照分子
                    </label>
                    <select
                      id="radar-peer-select"
                      value={compareMolId}
                      onChange={(e) => setCompareMolId(e.target.value)}
                      className="font-mono text-xs bg-slate-50 border border-slate-200 rounded px-2 py-1"
                    >
                      <option value="">仅显示当前分子</option>
                      {allProjectMolecules
                        .filter((m) => m.id !== molecule.id)
                        .map((peer) => (
                          <option key={peer.id} value={peer.id}>
                            {peer.id} · {peer.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="max-w-lg mx-auto">
                  <RadarCompareChart molecules={radarList} showUncertaintyBand />
                </div>
              </div>
            )}

            {/* TAB 3: Full ADMET Table */}
            {centerTab === 'admet' && (
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3.5 font-medium">分类 / 指标</th>
                      <th className="py-2.5 px-3.5 font-medium">AI 预测 (±UQ)</th>
                      <th className="py-2.5 px-3.5 font-medium">湿实验实测</th>
                      <th className="py-2.5 px-3.5 font-medium">门控标准</th>
                      <th className="py-2.5 px-3.5 font-medium text-right">判定</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {molecule.admetTable.map((row) => {
                      const risk = RISK_LABEL[row.status];
                      return (
                        <tr key={row.name} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3.5 font-sans">
                            <div className="font-medium text-slate-900">{row.name}</div>
                            <div className="text-[11px] text-slate-500">{row.category}</div>
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-800">
                            {row.predictedValue}{' '}
                            <span className="text-slate-400">{row.uncertainty}</span>
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-800">
                            {row.wetValue ?? <span className="text-slate-400">待回流</span>}
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-600">{row.threshold}</td>
                          <td className={`py-2.5 px-3.5 text-right font-sans font-semibold ${risk.cls}`}>
                            {risk.text}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* TAB 4: Retrosynthesis Routes */}
            {centerTab === 'retro' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
                  <div className="flex items-center gap-1.5">
                    {molecule.retrosynthesisRoutes.map((route, idx) => (
                      <button
                        key={route.id}
                        type="button"
                        onClick={() => setSelectedRouteIndex(idx)}
                        className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap ${
                          selectedRouteIndex === idx
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        路线 {idx + 1} · {route.totalSteps} 步
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!activeRoute}
                    onClick={() => {
                      if (!activeRoute) return;
                      onOpenDispatch([molecule.id], {
                        moleculeIds: [molecule.id],
                        taskType: '化学合成',
                        croPartner: '内部化学合成与工艺平台',
                        sampleAmountMg: 50,
                        concentrationGradient: `按路线 ${selectedRouteIndex + 1} (${activeRoute.totalSteps} 步) 合成目标样品，LC-MS / NMR 纯度 ≥ 95%`,
                        controlGroup: `标准中间体对照 · 预计周期 ${activeRoute.estimatedLeadDays} 天 · 成本 $${activeRoute.estimatedCostUsd}`,
                        priority: activeRoute.feasible ? '高' : '中',
                        sourceLabel: `逆合成路线 ${selectedRouteIndex + 1} 已预填`,
                        rationale: `依据「${activeRoute.name}」（${activeRoute.totalSteps} 步，可行度 ${activeRoute.feasibilityScore}/100，预计 ${activeRoute.estimatedLeadDays} 天，成本 $${activeRoute.estimatedCostUsd}${activeRoute.warningNote ? `；注意：${activeRoute.warningNote}` : ''}）直接转派合成。`,
                      });
                    }}
                    className="px-3 py-1 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded whitespace-nowrap"
                  >
                    按此路线派发合成
                  </button>
                </div>

                {activeRoute && (
                  <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-200">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{activeRoute.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          可行度 {activeRoute.feasibilityScore}/100 · 预计周期 {activeRoute.estimatedLeadDays} 天 · 预估成本 ${activeRoute.estimatedCostUsd}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          activeRoute.feasible ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {activeRoute.feasible ? '● 工艺可执行' : '× 存在受限原料'}
                      </span>
                    </div>

                    {activeRoute.warningNote && (
                      <div className="px-3 py-2 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        注意：{activeRoute.warningNote}
                      </div>
                    )}

                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                      {activeRoute.steps.map((st) => (
                        <div
                          key={st.stepNumber}
                          className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-slate-900">
                              <span className="font-mono text-sky-800 mr-1.5">Step {st.stepNumber}</span>
                              {st.reactionName}
                            </div>
                            <div className="text-[11px] text-slate-600 mt-0.5">
                              试剂与条件：{st.reagents}
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="text-emerald-700 font-semibold">收率 {st.yieldPct}%</div>
                            <div className="text-[11px] text-slate-500">
                              {st.buildingBlockStatus} · ${st.unitCostUsd}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 5: Compound Registry & Sample Batch Inventory */}
            {centerTab === 'inventory' && (
              <BatchInventoryTab
                molecule={molecule}
                batches={compoundBatches}
                isQaReadOnly={isQaReadOnly}
                isFrozen={isFrozen}
                onRegisterBatch={onRegisterBatch}
                onOpenDispatch={onOpenDispatch}
              />
            )}
          </div>
        </section>

        {/* --------------------------------------------------------------
            RIGHT COLUMN (~29%): KnowledgeOS Citations + Risk + Decision + Feed
        -------------------------------------------------------------- */}
        {rightOpen && (
          <aside className="lg:w-[30%] lg:min-w-[320px] lg:max-w-[420px] lg:h-full flex flex-col border-t lg:border-t-0 lg:border-l border-slate-200 bg-white lg:overflow-hidden">
            <div className="shrink-0 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <BookOpenCheck className="w-3.5 h-3.5 text-sky-700" />
                <span>KnowledgeOS 证据核验与门控决策</span>
              </div>
              <button
                type="button"
                onClick={onOpenAuditDrawer}
                className="text-[11px] font-medium text-sky-700 hover:underline whitespace-nowrap"
              >
                全量审计链
              </button>
            </div>

            <div className="flex-1 lg:overflow-y-auto p-4 space-y-5">
              {/* 1. KnowledgeOS Live Search & Sentence-level Citation Verify */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">专利 FTO 与内部 SOP 穿透检索</span>
                  <span className="font-mono text-[11px] text-slate-500">{spaceId}</span>
                </div>

                <form onSubmit={handleKbSearch} className="flex gap-1.5">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={kbQuery}
                      onChange={(e) => setKbQuery(e.target.value)}
                      placeholder="检索专利、hERG SOP 或 CRO 报告..."
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-sky-600"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                  >
                    检索
                  </button>
                </form>

                <div className="space-y-2">
                  {kbLoading ? (
                    <div className="p-3 text-xs text-slate-500 border border-slate-200 rounded-md">
                      正在检索 KnowledgeOS 隔离空间...
                    </div>
                  ) : kbHits.length === 0 ? (
                    <div className="p-3 text-xs text-slate-500 border border-slate-200 rounded-md">
                      当前管线隔离空间内无匹配记录。
                    </div>
                  ) : (
                    kbHits.slice(0, 4).map((hit) => {
                      const verifyRes = verifiedMap[hit.docId];
                      return (
                        <div
                          key={hit.docId}
                          className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] text-slate-500 font-mono">
                                {hit.category} · {hit.docId}@{hit.version}
                              </div>
                              <div className="font-semibold text-slate-900 mt-0.5 leading-snug">
                                {hit.title}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={verifyingDocId === hit.docId}
                              onClick={() => handleVerifyCitation(hit)}
                              className="shrink-0 px-2 py-1 text-[11px] font-medium text-sky-800 bg-white border border-sky-200 hover:bg-sky-50 rounded whitespace-nowrap"
                            >
                              {verifyingDocId === hit.docId
                                ? '核验中...'
                                : verifyRes?.verified
                                  ? '已核验 ✓'
                                  : '句级核验'}
                            </button>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">{hit.excerpt}</p>
                          {verifyRes && (
                            <div className="pt-1.5 mt-1 border-t border-slate-200 text-[11px] space-y-0.5">
                              <div className="flex items-center justify-between text-emerald-700 font-medium">
                                <span>● citations:verify 哈希校验通过</span>
                                <span className="font-mono">{verifyRes.auditEventId}</span>
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 break-all">
                                {verifyRes.canonicalUri}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* 2. FTO & Safety Risk Checklist (Persisted & Audited) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    专利 FTO 与安全风险核查项 ({riskChecklist.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-500">
                      已复核 {riskChecklist.filter((it) => Boolean(verifiedRisks[`${molecule.id}:${it.id}`]?.checked)).length}/{riskChecklist.length}
                    </span>
                    {onEscalateFto && !isQaReadOnly && !isFrozen && (
                      <button
                        type="button"
                        disabled={ftoEscalating}
                        onClick={async () => {
                          setFtoEscalating(true);
                          try {
                            const ftoSummary = `${molecule.id} 发起深度 FTO 专利与安全风险核查（含 ${riskChecklist.filter((r) => r.level !== 'pass').length} 项关注/高风险项），请前端 IP/专利与注册助理输出权利要求规避与风险评估提案。`;
                            const ok = await onEscalateFto(molecule.id, ftoSummary);
                            if (ok) setFtoEscalated(true);
                          } finally {
                            setFtoEscalating(false);
                          }
                        }}
                        className="px-2 py-0.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-[11px] font-medium whitespace-nowrap disabled:opacity-50"
                      >
                        {ftoEscalating
                          ? '交办中...'
                          : ftoEscalated
                            ? '已交办 IP 助理 ✓'
                            : '交办前端 IP/FTO 核查'}
                      </button>
                    )}
                  </div>
                </div>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                  {riskChecklist.map((item) => {
                    const record = verifiedRisks[`${molecule.id}:${item.id}`];
                    const checked = Boolean(record?.checked);
                    const risk = RISK_LABEL[item.level];
                    return (
                      <div
                        key={item.id}
                        className="p-2.5 flex items-start justify-between gap-2 text-xs bg-white"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`font-semibold text-[11px] shrink-0 ${risk.cls}`}>
                              {risk.text}
                            </span>
                            <span className="font-medium text-slate-900 truncate">
                              {item.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                            {item.detail}
                          </p>
                          {checked && record && (
                            <div className="text-[10px] font-mono text-emerald-700 mt-1">
                              复核签章：{record.actor} · {record.timestamp}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onToggleRiskCheck(molecule.id, item.id, item.title)}
                          className={`shrink-0 px-2 py-1 rounded text-[11px] font-medium border whitespace-nowrap ${
                            checked
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {checked ? '已复核 ✓' : '确认核查'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 3. Gatekeeping Decision Actions (Auto-ingests to KnowledgeOS /v2/assets) */}
              <div className="p-3.5 rounded-lg bg-slate-900 text-white space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">管线门控决策（自动沉淀至 KnowledgeOS）</span>
                  <ShieldAlert className="w-3.5 h-3.5 text-sky-400" />
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {isQaReadOnly
                    ? '当前为 QA 合规官只读核查模式，任何研发门控写入将被服务端以 HTTP 403 SoD 策略拦截并记入审计链。'
                    : '锁定、观察或淘汰留因均会携带 SNAP-ID 与模型版本写入受控资产库及哈希链审计流。'}
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowLockModal(true)}
                    className="py-2 px-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    锁定推进
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onDecision(
                        molecule.id,
                        'pending_review',
                        '保留观察，等待补充 DMPK/毒理复测数据',
                      )
                    }
                    className="py-2 px-2 rounded bg-slate-700 hover:bg-slate-600 text-slate-100 text-xs font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    保留观察
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowEliminateModal(true)}
                    className="py-2 px-2 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    淘汰留因
                  </button>
                </div>
              </div>

              {/* 3b. 21 CFR Part 11 Dual-Approval Electronic Signature Ledger */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">
                    21 CFR Part 11 电子签核与双人复核 ({molSignatures.length})
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">Four-Eyes</span>
                </div>
                {molSignatures.length === 0 ? (
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 text-[11px] text-slate-500">
                    执行「锁定推进」或「淘汰留因」后将自动生成带 SHA-256 指纹的 21 CFR Part 11 电子签核记录。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {molSignatures.map((sig) => {
                      const isPending = sig.status === 'pending_cosign';
                      const isSameActor = sig.signerActor.trim() === identity.actor.trim();
                      const draftNote =
                        coSignNotes[sig.id] ??
                        `已核查 ${molecule.id} 干湿实验证据、专利 FTO 及审计链，同意双人复核放行。`;
                      return (
                        <div
                          key={sig.id}
                          className="p-3 rounded-lg border border-slate-200 bg-white space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-slate-900">{sig.id}</span>
                            <span
                              className={`text-[11px] font-semibold ${
                                isPending ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {isPending ? '◐ 待二审电子复核' : '● 双人复核批准'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-700 leading-snug">
                            <span className="font-semibold text-slate-900">
                              一审 ({sig.meaning})：
                            </span>
                            {sig.signerActor} ({sig.signerRole}) ·{' '}
                            <span className="font-mono text-slate-500">{sig.timestamp}</span>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">{sig.rationale}</p>
                          <div className="font-mono text-[10px] text-slate-500 truncate">
                            sig:{' '}
                            {sig.signatureHash.startsWith('preview-id:')
                              ? sig.signatureHash
                              : `${sig.digestType === 'hmac_sha256' ? 'hmac-sha256:' : 'sha256:'}${sig.signatureHash.slice(0, 20)}…`}
                          </div>

                          {sig.status === 'dual_approved' && sig.coSignerActor ? (
                            <div className="pt-2 border-t border-slate-100 space-y-1 text-[11px]">
                              <div className="text-emerald-800 font-medium">
                                二审复核：{sig.coSignerActor} ({sig.coSignerRole}) ·{' '}
                                <span className="font-mono text-slate-500">{sig.coSignedAt}</span>
                              </div>
                              {sig.coSignNote && (
                                <p className="text-slate-600 leading-snug">{sig.coSignNote}</p>
                              )}
                              {sig.coSignHash && (
                                <div className="font-mono text-[10px] text-emerald-700 truncate">
                                  cosign:{' '}
                                  {sig.coSignHash.startsWith('preview-id:')
                                    ? sig.coSignHash
                                    : `${sig.digestType === 'hmac_sha256' ? 'hmac-sha256:' : 'sha256:'}${sig.coSignHash.slice(0, 20)}…`}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="pt-2 border-t border-slate-100 space-y-1.5">
                              <input
                                type="text"
                                aria-label="二审复核核查意见"
                                value={draftNote}
                                onChange={(e) =>
                                  setCoSignNotes((prev) => ({ ...prev, [sig.id]: e.target.value }))
                                }
                                placeholder="填写二审复核核查意见..."
                                className="w-full px-2.5 py-1.5 text-[11px] border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
                              />
                              <input
                                type="password"
                                autoComplete="off"
                                aria-label="21 CFR Part 11 二审二次认证口令"
                                value={coSignPasscodes[sig.id] ?? ''}
                                onChange={(e) =>
                                  setCoSignPasscodes((prev) => ({
                                    ...prev,
                                    [sig.id]: e.target.value,
                                  }))
                                }
                                placeholder="21 CFR Part 11 二次认证口令 (≥6位)..."
                                className="w-full px-2.5 py-1.5 text-[11px] border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-sky-600"
                              />
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] text-slate-500">
                                  {isSameActor
                                    ? '当前身份与一审相同（点击将验证 403 四眼拦截）'
                                    : `以 ${identity.actor} (${identity.role}) 执行二审`}
                                </span>
                                <button
                                  type="button"
                                  disabled={coSigningId === sig.id}
                                  onClick={async () => {
                                    setCoSigningId(sig.id);
                                    try {
                                      const ok = await onCoSignSignature(
                                        sig.id,
                                        draftNote,
                                        (coSignPasscodes[sig.id] ?? '').trim(),
                                      );
                                      if (ok) {
                                        setCoSignPasscodes((prev) => ({ ...prev, [sig.id]: '' }));
                                      }
                                    } finally {
                                      setCoSigningId(null);
                                    }
                                  }}
                                  className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                                    isSameActor
                                      ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                                      : 'bg-emerald-700 text-white hover:bg-emerald-800'
                                  }`}
                                >
                                  {coSigningId === sig.id ? '签章中...' : '二审电子复核'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 4. Interdisciplinary Review Notes */}
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-900">
                  跨学科评审批注 ({molAnnotations.length})
                </div>

                <form onSubmit={handleInlineCommentSubmit} className="space-y-2">
                  <div className="flex gap-1.5">
                    <select
                      aria-label="评审学科角色"
                      value={commentRole}
                      onChange={(e) => setCommentRole(e.target.value as ReviewAnnotation['role'])}
                      className="text-xs px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-md"
                    >
                      <option value="药物化学">药物化学</option>
                      <option value="计算化学">计算化学</option>
                      <option value="药理">药理</option>
                      <option value="毒理">毒理</option>
                      <option value="项目负责人">项目负责人</option>
                    </select>
                    <input
                      type="text"
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder="填写构效结论或 @协作者..."
                      className="flex-1 min-w-0 text-xs px-2.5 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                    />
                    <button
                      type="submit"
                      aria-label="提交评审批注"
                      className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </form>

                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {molAnnotations.length === 0 ? (
                    <div className="p-3 text-xs text-slate-500 text-center">
                      暂无针对 {molecule.id} 的专项批注。
                    </div>
                  ) : (
                    molAnnotations.slice(0, 4).map((ann) => (
                      <div key={ann.id} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span className="font-semibold text-slate-900">
                            {ann.author} · {ann.role}
                          </span>
                          <span className="font-mono">{ann.timestamp}</span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{ann.content}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* ================================================================
          Structured Elimination Modal (Archives Negative Sample to KnowledgeOS)
      ================================================================ */}
      {showEliminateModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="淘汰候选物并归档负样本"
        >
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <AlertTriangle className="w-4 h-4 text-rose-700" />
                <span>淘汰候选物并沉淀负样本 · {molecule.id}</span>
              </div>
              <button
                type="button"
                aria-label="关闭淘汰弹窗"
                onClick={() => setShowEliminateModal(false)}
                className="p-1 text-slate-400 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-700">
                选择核心淘汰归因（将结构化归档至 KnowledgeOS 负样本库与 DMTA 训练集）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {REJECTION_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectPreset(preset)}
                    className={`px-2.5 py-1.5 text-xs rounded border text-left transition-colors ${
                      rejectPreset === preset
                        ? 'bg-rose-700 text-white border-rose-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="reject-detail-note" className="block text-xs font-medium text-slate-700">
                补充构效复盘说明（可选）
              </label>
              <textarea
                id="reject-detail-note"
                rows={2}
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="例如：C7 侧链亲脂性过高导致 hERG 风险超标，下轮转向极性螺环替代..."
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-rose-600"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="reject-reauth-passcode" className="block text-xs font-medium text-slate-700">
                21 CFR Part 11 二次认证口令（必填，≥6位）
              </label>
              <input
                id="reject-reauth-passcode"
                type="password"
                autoComplete="off"
                value={rejectPasscode}
                onChange={(e) => setRejectPasscode(e.target.value)}
                placeholder="输入电子签章二次认证口令以生成不可篡改归档签章..."
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-rose-600"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowEliminateModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
              >
                取消
              </button>
              <button
                type="button"
                disabled={rejectPasscode.trim().length < 6}
                onClick={async () => {
                  const fullReason = rejectNote.trim()
                    ? `${rejectPreset}（${rejectNote.trim()}）`
                    : rejectPreset;
                  const ok = await onDecision(
                    molecule.id,
                    'rejected',
                    fullReason,
                    fullReason,
                    rejectPasscode.trim(),
                  );
                  if (ok !== false) {
                    setRejectPasscode('');
                    setShowEliminateModal(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-40 rounded-md"
              >
                确认淘汰并归档负样本
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          Gatekeeping Lock Confirmation Modal (Checks Unverified Risks)
      ================================================================ */}
      {showLockModal && (() => {
        const unverifiedRisks = riskChecklist.filter(
          (it) =>
            (it.level === 'fail' || it.level === 'warn') &&
            !verifiedRisks[`${molecule.id}:${it.id}`]?.checked,
        );
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="确认锁定候选物推进"
          >
            <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  <span>确认锁定母核并推进 · {molecule.id}</span>
                </div>
                <button
                  type="button"
                  aria-label="关闭锁定确认弹窗"
                  onClick={() => setShowLockModal(false)}
                  className="p-1 text-slate-400 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {unverifiedRisks.length > 0 ? (
                <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1.5">
                  <div className="font-semibold flex items-center gap-1.5 text-amber-900">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>检测到 {unverifiedRisks.length} 项中高风险核查项尚未人工签章复核：</span>
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-900">
                    {unverifiedRisks.map((u) => (
                      <li key={u.id}>{u.title}</li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-amber-800 pt-0.5">
                    建议返回右侧先逐项点击「确认核查」签章；若需例外放行，请在下栏写明科学依据。
                  </p>
                </div>
              ) : (
                <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>当前分子全部专利 FTO 与安全风险项均已核查通过，可正式锁定推进。</span>
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="lock-decision-note" className="block text-xs font-medium text-slate-700">
                  门控锁定依据（将写入 KnowledgeOS 受控快照并生成 21 CFR Part 11 电子签核记录）
                </label>
                <textarea
                  id="lock-decision-note"
                  rows={2}
                  value={lockNote}
                  onChange={(e) => setLockNote(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                />
              </div>

              <label className="flex items-start gap-2 p-2.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lockAttested}
                  onChange={(e) => setLockAttested(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-700"
                />
                <span>
                  <strong className="text-slate-900">21 CFR Part 11 电子签名声明：</strong>
                  本人（{identity.actor} · {identity.role}）确认所提交的干湿实验与风险复核记录真实可追溯，本次锁定将进入双人复核（Four-Eyes）流程。
                </span>
              </label>

              <div className="space-y-1">
                <label htmlFor="lock-reauth-passcode" className="block text-xs font-medium text-slate-700">
                  21 CFR Part 11 二次认证口令（必填，≥6位）
                </label>
                <input
                  id="lock-reauth-passcode"
                  type="password"
                  autoComplete="off"
                  value={lockPasscode}
                  onChange={(e) => setLockPasscode(e.target.value)}
                  placeholder="输入电子签章二次认证口令以完成服务端 HMAC 签章..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowLockModal(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                >
                  返回复核
                </button>
                <button
                  type="button"
                  disabled={!lockAttested || lockPasscode.trim().length < 6}
                  onClick={async () => {
                    const reason = lockNote.trim() || '多维干湿证据达标，锁定母核推进至下阶段验证';
                    const prefix =
                      unverifiedRisks.length > 0
                        ? `[含 ${unverifiedRisks.length} 项未复核风险例外放行] `
                        : '';
                    const ok = await onDecision(
                      molecule.id,
                      'locked',
                      `${prefix}${reason}`,
                      undefined,
                      lockPasscode.trim(),
                    );
                    if (ok !== false) {
                      setLockPasscode('');
                      setShowLockModal(false);
                    }
                  }}
                  className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-md"
                >
                  {unverifiedRisks.length > 0 ? '电子签名例外锁定' : '电子签名锁定并归档'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
