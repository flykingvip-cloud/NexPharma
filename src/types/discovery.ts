export type ViewId = 'overview' | 'candidates' | 'evidence' | 'dmta' | 'command' | 'architecture';

export type Modality = 'small_molecule' | 'peptide';

export type PipelineStageId =
  | 'target_pocket'
  | 'generation_vs'
  | 'admet_eval'
  | 'retrosynthesis'
  | 'wet_lab'
  | 'pcc_lock';

export type CandidateStatus =
  | 'computing'
  | 'pending_review'
  | 'locked'
  | 'in_experiment'
  | 'returned'
  | 'rejected';

export type StageHealth = 'nominal' | 'pending_review' | 'queueing' | 'blocked';

export type RiskLevel = 'pass' | 'warn' | 'fail';

export interface ProjectInfo {
  id: string;
  code: string;
  name: string;
  target: string;
  mechanism: string;
  pocketId: string;
  indication: string;
  currentRound: number;
  modelVersion: string;
  leadScientist: string;
  modalities: Modality[];
  pmOwnerBotId?: string;
  pmOwnerBotName?: string;
}

export interface StageConfig {
  id: PipelineStageId;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
  baseInputCount: number;
  basePassCount: number;
  avgCycleDays: number;
  health: StageHealth;
  blockerNote?: string;
}

export interface MetricWithCI {
  label: string;
  key: string;
  unit: string;
  predicted: number;
  ciLow: number;
  ciHigh: number;
  wetMeasured: number | null;
  targetThreshold: string;
  higherIsBetter: boolean;
  scale: 'log' | 'linear';
  deviationAlertPct: number;
  assaySource?: string;
}

export interface RadarScores {
  potency: number; // 0-100
  selectivity: number;
  solubility: number;
  metabolicStability: number;
  permeability: number;
  safety: number;
  synthesizability: number;
}

export interface AdmetProperty {
  name: string;
  category: '理化性质' | '吸收与分布' | '代谢与排泄' | '安全性毒理';
  predictedValue: string;
  uncertainty: string;
  wetValue: string | null;
  status: RiskLevel;
  threshold: string;
}

export interface ModificationSite {
  id: string;
  label: string;
  groupName: string;
  role: string;
  sarImpact: string;
  x: number;
  y: number;
  locked?: boolean;
}

export interface PocketInteraction {
  id: string;
  residue: string;
  chain: string;
  type: 'hbond' | 'hydrophobic' | 'electrostatic' | 'pi_stack';
  distanceAngstrom: number;
  strength: '强' | '中' | '弱';
  description: string;
  ligandAtomIndex: number;
  residueCoord: [number, number, number];
}

export interface SynthesisStep {
  stepNumber: number;
  reactionName: string;
  reactants: string[];
  product: string;
  reagents: string;
  yieldPct: number;
  confidence: number;
  buildingBlockStatus: '现货' | '需定制' | '受限';
  unitCostUsd: number;
}

export interface RetrosynthesisRoute {
  id: string;
  name: string;
  totalSteps: number;
  feasibilityScore: number; // 0-100
  estimatedCostUsd: number;
  estimatedLeadDays: number;
  feasible: boolean;
  warningNote?: string;
  steps: SynthesisStep[];
}

export interface PatentReference {
  id: string;
  patentNo: string;
  assignee: string;
  title: string;
  similarity: number; // Tanimoto 0-1
  ftoRisk: RiskLevel;
  claimNote: string;
  year: number;
}

export interface MoleculeCandidate {
  id: string;
  projectId: string;
  name: string;
  modality: Modality;
  scaffoldSummary: string;
  smilesOrSeq: string;
  hypothesisBranch: string;
  stage: PipelineStageId;
  status: CandidateStatus;
  priority: 'P0' | 'P1' | 'P2';
  compositeScore: number; // 0-100
  scoreUncertainty: number; // ± points
  ic50PredNm: number;
  ic50WetNm: number | null;
  saScore: number; // 1 (easy) - 10 (hard)
  feasibilityPct: number;
  admetLights: {
    potency: RiskLevel;
    adme: RiskLevel;
    toxicity: RiskLevel;
    synthesis: RiskLevel;
    patent: RiskLevel;
  };
  radar: RadarScores;
  radarUncertainty: number;
  wetLabStatusLabel: string;
  modelVersion: string;
  dataSnapshotId: string;
  dmtaRound: number;
  parentId: string | null;
  lineageEditLabel: string;
  lineageOutcome: 'above_expected' | 'as_expected' | 'high_deviation' | 'rejected';
  sarDeltaSummary: string;
  updatedAt: string;
  decisionNote?: string;
  rejectionReason?: string;
  anomalyFlags: string[];
  structureVariant:
    | 'quinazoline'
    | 'pyridopyrimidine'
    | 'indazole'
    | 'macrocycle_pep'
    | 'bicyclic_pep'
    | 'triazole_amide';
  modificationSites: ModificationSite[];
  pocketInteractions: PocketInteraction[];
  dryWetMetrics: MetricWithCI[];
  admetTable: AdmetProperty[];
  retrosynthesisRoutes: RetrosynthesisRoute[];
  patentReferences: PatentReference[];
  rGroupDecomp?: RGroupDecomposition;
}

export interface RGroupDecomposition {
  coreScaffold: string;
  r1: string;
  r2: string;
}

export interface TppProfile {
  projectId: string;
  updatedAt: string;
  updatedBy: string;
  thresholds: {
    maxIc50Nm: number;
    minSafetyScore: number;
    minSolubilityScore: number;
    minFeasibilityPct: number;
    maxUncertainty: number;
  };
  weights: {
    potency: number;
    selectivity: number;
    adme: number;
    safety: number;
    synthesizability: number;
  };
}

export interface AssayImportBatch {
  batchId: string;
  projectId: string;
  croPartner: string;
  protocolVersion: string;
  importedAt: string;
  importedBy: string;
  zPrime: number;
  signalToBackground: number;
  positiveCtrlIc50Nm: number;
  qcStatus: 'pass' | 'warn' | 'fail';
  rowCount: number;
  outlierCount: number;
}

export interface DmtaRoundStat {
  projectId: string;
  round: number;
  label: string;
  modelVersion: string;
  designedCount: number;
  synthesizedCount: number;
  assayedCount: number;
  newSamplesIngested: number;
  potencyRmse: number;
  admetMae: number;
  hitRatePct: number;
  triggerReason: string;
  status: 'completed' | 'active';
  phaseProgress: {
    design: 'done' | 'active' | 'pending';
    synthesis: 'done' | 'active' | 'pending';
    assay: 'done' | 'active' | 'pending';
    analysis: 'done' | 'active' | 'pending';
  };
}

export interface RiskVerificationRecord {
  checked: boolean;
  actor: string;
  role: string;
  timestamp: string;
}

export interface CompoundBatch {
  lotId: string;
  moleculeId: string;
  projectId: string;
  saltForm: string;
  purityPct: number;
  lcmsStatus: 'pass' | 'warn' | 'pending';
  nmrStatus: 'pass' | 'warn' | 'pending';
  availableMg: number;
  dmsoStockUl: number;
  storageLocation: string;
  synthesizedBy: string;
  registeredAt: string;
  notes?: string;
}

export interface ElectronicSignatureRecord {
  id: string;
  projectId: string;
  moleculeId: string;
  actionType: 'pcc_lock' | 'negative_archive' | 'risk_waiver';
  meaning: '发起审定' | '质量复核批准' | '淘汰归档确认';
  signerActor: string;
  signerRole: string;
  rationale: string;
  timestamp: string;
  signatureHash: string;
  status: 'pending_cosign' | 'dual_approved';
  coSignerActor?: string;
  coSignerRole?: string;
  coSignedAt?: string;
  coSignNote?: string;
  coSignHash?: string;
}

export type ActiveLearningPolicy = 'all_wet' | 'weighted_outliers' | 'qc_passed_only';

export interface ExperimentTask {
  id: string;
  projectId: string;
  moleculeIds: string[];
  taskType: '化学合成' | '体外生化/细胞测定' | '体内 PK/PD 与安全性';
  croPartner: string;
  sampleAmountMg: number;
  lotId?: string;
  concentrationGradient: string;
  controlGroup: string;
  priority: '高' | '中' | '常规';
  status: '已派发' | '进行中' | '待回流' | '已回流';
  createdAt: string;
  dueDate: string;
  notes: string;
}

export interface ReviewAnnotation {
  id: string;
  projectId: string;
  targetType: 'molecule' | 'stage';
  targetId: string;
  author: string;
  role: '药物化学' | '计算化学' | '药理' | '毒理' | '项目负责人';
  tag: '结论' | '风险提示' | '修饰建议' | '评审通过';
  content: string;
  timestamp: string;
}

export interface AuditLogEntry {
  id: string;
  projectId: string;
  actor: string;
  role: string;
  actionType: '状态变更' | '人工覆写' | '任务派发' | '模型切换' | '阈值调整';
  targetId: string;
  summary: string;
  snapshotRef: string;
  timestamp: string;
}

export interface ArchitectureModule {
  id: string;
  layerId: 'data' | 'engine' | 'orchestration' | 'application' | 'governance';
  name: string;
  englishName: string;
  summary: string;
  inputs: string[];
  outputs: string[];
  dataContract: string;
  connectedIds: string[];
  linkedView?: ViewId;
}
