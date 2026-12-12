export type ViewId = 'overview' | 'candidates' | 'evidence' | 'dmta' | 'command' | 'architecture';

export type Modality = 'small_molecule' | 'peptide' | 'adc' | 'antibody' | 'mrna_lnp';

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

export type DataProvenance = 'measured' | 'predicted' | 'simulated';

export interface MetricWithCI {
  label: string;
  key: string;
  unit: string;
  predicted: number;
  ciLow: number;
  ciHigh: number;
  wetMeasured: number | null;
  wetProvenance?: DataProvenance;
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
  ic50WetProvenance?: DataProvenance;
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
  biologicsProfile?: BiologicsProfile;
  nucleicAcidLnpProfile?: NucleicAcidLnpProfile;
}

export interface BiologicsProfile {
  dar?: number; // Drug-to-Antibody Ratio for ADC
  linkerType?: string; // e.g. 可裂解 Val-Cit / GGFG / 非裂解 SMCC
  payloadClass?: string; // e.g. Topo1 抑制剂 DXd / MMAE / PBD
  conjugationSite?: string; // e.g. 糖基化定点偶联 / 工程化半胱氨酸
  internalizationPct: number; // 肿瘤细胞内化率 %
  plasmaStabilityDays: number; // 血浆半衰期 / 稳定性（天）
  secAggregationPct: number; // SEC 聚体率 %
  immunogenicityRisk: RiskLevel;
  epitopeSummary: string;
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
  signerSubjectId?: string;
  signerActor: string;
  signerRole: string;
  rationale: string;
  timestamp: string;
  signatureHash: string;
  digestType?: 'hmac_sha256' | 'sha256' | 'client_preview';
  reauthenticated?: boolean;
  status: 'pending_cosign' | 'dual_approved';
  coSignerSubjectId?: string;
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

export type DataSourceTier = 'wet_gold' | 'physics_synthetic' | 'external_curated';

export interface DatasetSourceBreakdown {
  wetGoldCount: number;
  physicsSyntheticCount: number;
  externalCuratedCount: number;
  rejectedNegativeCount: number;
}

export interface DataBiasIssue {
  id: string;
  severity: 'high' | 'warn' | 'info';
  category: 'scaffold_concentration' | 'class_imbalance' | 'activity_blind_spot' | 'uncertainty_gap';
  title: string;
  detail: string;
  recommendedAction: string;
}

export interface DataBiasDiagnostic {
  projectId: string;
  datasetId: string;
  evaluatedAt: string;
  overallHealth: 'balanced' | 'watch' | 'biased';
  scaffoldDiversityPct: number;
  positiveNegativeRatio: string;
  wetCoveragePct: number;
  highUncertaintyCount: number;
  blindSpotRanges: string[];
  issues: DataBiasIssue[];
}

export interface ModelBenchmarkReport {
  splitStrategy: 'scaffold_split_80_20' | 'temporal_round_split';
  trainSize: number;
  valSize: number;
  benchmarkSize: number;
  potencyRmse: number;
  prevPotencyRmse: number;
  admetMae: number;
  prevAdmetMae: number;
  rSquared: number;
  passedGate: boolean;
  gateNote: string;
}

export interface DatasetEvidenceRow {
  rowId: string;
  moleculeOrCompoundId: string;
  structure: string;
  label: string;
  source: 'measured' | 'computed' | 'curated';
  sourceRef: string;
}

export interface ScientificDatasetSnapshot {
  datasetId: string;
  projectId: string;
  version: string;
  label: string;
  modelVersion: string;
  createdAt: string;
  createdBy: string;
  status: 'active_baseline' | 'frozen_release' | 'draft';
  totalSamples: number;
  sourceBreakdown: DatasetSourceBreakdown;
  sha256: string;
  notes: string;
  benchmark: ModelBenchmarkReport;
  biasDiagnostic: DataBiasDiagnostic;
  rows?: DatasetEvidenceRow[];
}

export interface PipelineRoiSummary {
  projectId: string;
  pipelineCode: string;
  projectName: string;
  currentRound: number;
  modelVersion: string;
  moleculeCount: number;
  wetAssayedCount: number;
  earlyRejectedCount: number;
  estimatedSavingsUsd: number;
  rmseReductionPct: number;
  cycleDaysSaved: number;
  pendingProposals: number;
}

export interface ExecutiveRoiSnapshot {
  generatedAt: string;
  projectScope: string;
  kpis: {
    cycleDaysCompressed: number;
    cycleCompressionPct: number;
    preSynthesisSavingsUsd: number;
    earlyRejectedCount: number;
    rmseConvergencePct: number;
    latestPotencyRmse: number;
    baselinePotencyRmse: number;
    digitalWorkerHoursSaved: number;
    automatedActionsCount: number;
    compliancePrepHoursSaved: number;
    auditVerifiedEvents: number;
  };
  assumptionsNote: string;
  pipelineBreakdown: PipelineRoiSummary[];
}

export interface InformationGainAssessment {
  moleculeId: string;
  score: number; // 0-100
  tier: 'high' | 'medium' | 'low';
  isRecommendedExploration: boolean;
  primaryGapLabel: string;
  rationale: string;
  expectedErrorDropPct: number;
}

export interface TargetScoutCandidate {
  targetId: string;
  geneSymbol: string;
  proteinName: string;
  recommendedModality: Modality;
  indications: string[];
  primaryIndication: string;
  mechanismSummary: string;
  unmetNeedScore: number; // 0-100
  geneticEvidenceScore: number; // 0-100
  druggabilityScore: number; // 0-100
  noveltyTier: 'First-in-Class' | 'Best-in-Class' | 'Fast-Follow';
  clinicalLandscapeSummary: string;
  pocketOrEpitopeNote: string;
  biomarkerStrategy: string;
  recommendedMaxIc50Nm: number;
  initiatedProjectId: string | null;
  updatedAt: string;
}

export type PhysicsSimulationMethod =
  | 'fep_ddg'
  | 'md_ensemble'
  | 'docking_pose'
  | 'conformational_sampling';

export interface PhysicsSyntheticBatch {
  batchId: string;
  projectId: string;
  method: PhysicsSimulationMethod;
  methodLabel: string;
  targetBiasGap: string;
  requestedCount: number;
  generatedCount: number;
  passedQcCount: number;
  passRatePct: number;
  confidenceThreshold: number; // 0-1
  meanRmsdAngstrom: number | null;
  meanDeltaG: number | null; // kcal/mol
  status: 'queued' | 'running' | 'ingested' | 'completed' | 'failed';
  provenance?: 'computed';
  linkedDatasetId: string | null;
  createdAt: string;
  createdBy: string;
  notes: string;
}

export type ExternalDataSource = 'chembl' | 'pubmed' | 'patsnap' | 'bindingdb';

export interface ExternalDataIngestionJob {
  jobId: string;
  projectId: string;
  source: ExternalDataSource;
  sourceLabel: string;
  queryTopic: string;
  rawFetchedCount: number;
  deduplicatedCount: number;
  unitStandardizedCount: number;
  qualityPassedCount: number;
  avgQualityScore: number; // 0-100
  status: 'queued' | 'running' | 'ingested' | 'failed';
  provenance?: 'curated';
  linkedDatasetId: string | null;
  createdAt: string;
  createdBy: string;
  highlights: string[];
}

export type AutoLabWorkcell =
  | 'flow_chem_synth'
  | 'ht_spr_binding'
  | 'microplate_cell_assay'
  | 'lcms_purification';

export type AutoLabRunStatus = 'qc_passed' | 'ingested';

export interface AutoLabWellResult {
  wellPosition: string;
  moleculeId: string;
  synthesisYieldPct: number;
  purityPct: number;
  measuredIc50Nm: number;
  zPrime: number;
  qcPassed: boolean;
  note: string;
}

export interface AutoLabRun {
  runId: string;
  projectId: string;
  workcell: AutoLabWorkcell;
  workcellLabel: string;
  protocolCode: string;
  plateBarcode: string;
  moleculeIds: string[];
  wellCount: number;
  status: AutoLabRunStatus;
  qcPassRatePct: number;
  meanYieldPct: number;
  meanPurityPct: number;
  plateZPrime: number;
  wellResults: AutoLabWellResult[];
  ingestedToDatasetId: string | null;
  ingestedAt: string | null;
  executionMode?: 'live_lims_workcell' | 'local_sandbox_sim';
  provenance?: DataProvenance;
  createdAt: string;
  createdBy: string;
  summary: string;
}

export type IndCtdModuleCode =
  | 'M2.4_Nonclinical_Overview'
  | 'M2.6_Pharmacology_PK_Tox'
  | 'M3.2.S_CMC_Drug_Substance'
  | 'M4.2_GLP_Study_Reports';

export type IndModuleReadinessStatus = 'ready' | 'in_review' | 'gap_detected';

export interface IndCtdModuleItem {
  moduleCode: IndCtdModuleCode;
  title: string;
  regulatoryRef: string;
  readinessPct: number;
  status: IndModuleReadinessStatus;
  evidenceCount: number;
  ownerRole: string;
  keyFindings: string[];
  openGaps: string[];
  latestSignoff: IndDossierSignoff | null;
}

export interface IndDossierSignoff {
  signoffId: string;
  projectId: string;
  moleculeId: string;
  moduleCode: IndCtdModuleCode;
  decision: 'approved' | 'revision_requested';
  comment: string;
  signedBy: string;
  signedRole: string;
  signedAt: string;
  sha256: string;
}

export interface TranslationalIndDossier {
  projectId: string;
  moleculeId: string;
  moleculeName: string;
  modality: Modality;
  predictedHumanHalfLifeHr: number;
  predictedOralBioavailabilityPct: number | null;
  projectedFihStartDoseMg: number;
  projectedEfficaciousDoseMg: number;
  therapeuticIndexFold: number;
  dosingRegimenSummary: string;
  biomarkerEnrichmentNote: string;
  cmcScalabilityGrade: 'A (可放大)' | 'B (需工艺微调)' | 'C (存在放大瓶颈)';
  indReadinessScore: number; // 0-100
  pkProvenance?: DataProvenance;
  indSubmissionBlocked?: boolean;
  indBlockReasons?: string[];
  simulatedDataCount?: number;
  modules: IndCtdModuleItem[];
  signoffs: IndDossierSignoff[];
  updatedAt: string;
}

export interface NucleicAcidLnpProfile {
  constructType: '线性修饰 mRNA (N1-mΨ)' | '环状 RNA (circRNA)' | '自扩增 saRNA';
  utrOptimizationScore: number; // 0-100
  caiIndex: number; // 0-1 codon adaptation index
  mfeKcalMol: number; // negative secondary structure stability kcal/mol
  lnpLipidId: string;
  particleSizeNm: number;
  pdi: number; // polydispersity index < 0.15 preferred
  encapsulationPct: number; // % EE
  organTropism: string;
  innateImmuneRisk: RiskLevel;
}

export type ModelTaskDomain =
  | 'potency_selectivity'
  | 'admet_uq_calibration'
  | 'biologics_developability'
  | 'mrna_lnp_expression';

export type ModelStage = 'champion_prod' | 'challenger_shadow' | 'archived';

export interface ModelEvalMetrics {
  scaffoldSplitR2: number;
  temporalSplitRmse: number;
  eceCalibrationError: number;
  top10EnrichmentFold: number;
  inferenceLatencyMs: number;
}

export interface ModelRegistryRecord {
  modelId: string;
  projectId: string;
  name: string;
  version: string;
  taskDomain: ModelTaskDomain;
  taskDomainLabel: string;
  modalityScope: Modality | 'multi_modal';
  stage: ModelStage;
  trainingDatasetId: string;
  trainingDatasetSha256: string;
  sampleCount: number;
  evalMetrics: ModelEvalMetrics;
  driftStatus: 'nominal' | 'drifting' | 'retrain_required';
  gatePassed: boolean;
  gateSummary: string;
  promotedBy: string | null;
  promotedAt: string | null;
  createdAt: string;
  createdBy: string;
  sha256: string;
}

export type FtoRiskLevel = 'clear' | 'design_around_needed' | 'blocking_risk';

export interface PatentFtoRecord {
  patentId: string;
  projectId: string;
  patentNumber: string;
  title: string;
  assignee: string;
  jurisdiction: 'WO / PCT' | 'US / EP / CN' | 'CN / WO' | 'US / EP';
  expiryYear: number;
  modalityScope: Modality;
  claimFocus: string;
  overlapScorePct: number;
  riskLevel: FtoRiskLevel;
  designAroundStrategy: string;
  mitigated: boolean;
  mitigatedNote: string | null;
  mitigatedBy: string | null;
  mitigatedAt: string | null;
  screenedMoleculeId: string | null;
  provenance?: DataProvenance;
  requiresHumanLegalSignoff?: boolean;
  updatedAt: string;
  sha256: string;
}

export interface CompetitorPipelineEntry {
  entryId: string;
  projectId: string;
  sponsor: string;
  drugCode: string;
  target: string;
  modality: Modality;
  clinicalPhase: 'Preclinical' | 'Phase I' | 'Phase I/II' | 'Phase II' | 'Phase III';
  primaryBenchmark: string;
  differentiationAdvantage: string;
}

export type EscalationDesign = 'boin' | 'mtpi2' | 'three_plus_three';

export type BiomarkerStrategy =
  | 'all_comers'
  | 'biomarker_enriched'
  | 'companion_dx_strict';

export interface ClinicalCohortPoint {
  cohortLevel: string;
  doseLabel: string;
  doseValue: number;
  expectedDltRatePct: number;
  projectedResponsePct: number;
  plannedPatients: number;
}

export interface ClinicalProtocolSimulation {
  protocolId: string;
  projectId: string;
  moleculeId: string;
  moleculeName: string;
  modality: Modality;
  doseUnit: 'mg' | 'mg/kg';
  escalationDesign: EscalationDesign;
  biomarkerStrategy: BiomarkerStrategy;
  biomarkerLabel: string;
  targetSampleSize: number;
  projectedPowerPct: number;
  projectedOrrPct: number;
  socBaselineOrrPct: number;
  enrollmentMonths: number;
  estimatedCostSavingsWan: number;
  recommendedRp2dLabel: string;
  cohorts: ClinicalCohortPoint[];
  keyInclusionCriteria: string[];
  frozen: boolean;
  frozenBy: string | null;
  frozenAt: string | null;
  provenance?: DataProvenance;
  methodologyNote?: string;
  sha256: string;
}

// --- Phase 2: BYOM (Bring Your Own Model) Private Model Onboarding ---

export type ByomProtocol = 'rest_json' | 'triton_v2' | 'kserve_v2';

export type ByomAuthScheme = 'none' | 'bearer_env' | 'api_key_header_env';

export type ByomHealthStatus = 'registered' | 'healthy' | 'unreachable';

export interface ByomPrivateModel {
  byomId: string;
  projectId: string;
  name: string;
  vendorOrTeam: string;
  modalityScope: Modality | 'multi_modal';
  taskDomain: ModelTaskDomain;
  endpointUrl: string;
  protocol: ByomProtocol;
  authScheme: ByomAuthScheme;
  authEnvKey: string | null;
  authHeaderName: string | null;
  authEnvConfigured: boolean;
  inputFieldMap: {
    smilesOrSeqField: string;
    targetField: string;
  };
  outputFieldMap: {
    predictionField: string;
    uncertaintyField: string;
  };
  timeoutMs: number;
  enabled: boolean;
  healthStatus: ByomHealthStatus;
  lastProbeAt: string | null;
  lastProbeLatencyMs: number | null;
  lastProbeSummary: string;
  linkedChallengerModelId: string | null;
  registeredBy: string;
  createdAt: string;
  updatedAt: string;
  sha256: string;
}

// --- Phase 3: Enterprise Platform Asset Library & Population Coverage / Personalized Fast-Track ---

export type PlatformAssetCategory =
  | 'lnp_lipid'
  | 'utr_element'
  | 'linker_payload'
  | 'privileged_scaffold'
  | 'assay_sop'
  | 'toxicophore_rule';

export type PlatformAssetMaturity =
  | 'validated_platform'
  | 'pilot_verified'
  | 'exploratory';

export interface PlatformAssetAdoption {
  projectId: string;
  adoptedBy: string;
  adoptedAt: string;
  note: string;
}

export interface PlatformAssetRecord {
  assetId: string;
  name: string;
  category: PlatformAssetCategory;
  categoryLabel: string;
  modalityScope: Modality | 'multi_modal';
  maturityTier: PlatformAssetMaturity;
  keySpec: string;
  ipStatus: 'proprietary_filed' | 'fto_cleared' | 'open_reference';
  sourceProjectId: string;
  summary: string;
  adoptions: PlatformAssetAdoption[];
  owner: string;
  createdAt: string;
  updatedAt: string;
  sha256: string;
}

export type PersonalizedTrackStage =
  | 'ngs_sequencing'
  | 'neoantigen_design'
  | 'gmp_micro_batch'
  | 'rapid_release_qc'
  | 'patient_dosing';

export interface PopulationSubgroupMarker {
  markerId: string;
  label: string;
  region: 'CN' | 'Global';
  prevalencePct: number;
  included: boolean;
}

export interface PersonalizedStageLog {
  stage: PersonalizedTrackStage;
  completedAt: string;
  actor: string;
  note: string;
}

export interface PersonalizedTrackCase {
  caseId: string;
  projectId: string;
  patientCohortCode: string;
  indication: string;
  hlaProfile: string;
  neoantigenCount: number;
  currentStage: PersonalizedTrackStage;
  targetTurnaroundDays: number;
  elapsedDays: number;
  releaseStatus: 'in_progress' | 'qc_passed' | 'dosed';
  stageHistory: PersonalizedStageLog[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  sha256: string;
}

// --- Phase 4: CMC Full-Lifecycle COGS, DMF & Inline IPC/PAT QC, Multi-Track Regulatory (IIT / 818 / IND) ---

export type CmcScaleStage = 'lab_gram' | 'pilot_gmp' | 'commercial_scale';

export interface CmcCostBreakdown {
  rawMaterialUsd: number;
  consumableEnzymeLipidUsd: number;
  gmpFacilityLaborUsd: number;
  qcReleaseTestingUsd: number;
  fillFinishColdChainUsd: number;
}

export interface CmcScaleTierEstimate {
  scale: CmcScaleStage;
  scaleLabel: string;
  batchDoses: number;
  overallYieldPct: number;
  batchTotalCostUsd: number;
  unitCogsUsd: number;
  reductionVsLabPct: number;
  breakdown: CmcCostBreakdown;
}

export interface CmcCogsModelSnapshot {
  projectId: string;
  modality: Modality;
  modelType: 'engineering_cost_model';
  assumptionsNote: string;
  targetCommercialPriceUsd: number;
  tiers: CmcScaleTierEstimate[];
  updatedBy: string;
  updatedAt: string;
  sha256: string;
}

export interface DmfFilingRecord {
  dmfId: string;
  projectId: string;
  materialName: string;
  materialRole: 'api' | 'lnp_lipid' | 'excipient' | 'linker_payload' | 'container_closure';
  authority: 'NMPA_CDE' | 'FDA_DMF' | 'EMA_CEP';
  filingNumber: string;
  supplier: string;
  status: 'drafting' | 'submitted' | 'under_review' | 'active_A';
  loaReady: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface InProcessQcCheck {
  qcId: string;
  projectId: string;
  batchRef: string;
  stepName: string;
  cqaParameter: string;
  specLimit: string;
  recordedValue: string;
  patSensorMode: 'inline_pat' | 'atline_ipc' | 'offline_release';
  provenance: 'measured' | 'pending';
  status: 'pass' | 'deviation' | 'pending';
  recordedBy: string;
  recordedAt: string;
}

export type RegulatoryTrackType = 'IIT' | 'REG_818' | 'IND';

export interface RegulatoryChecklistItem {
  itemId: string;
  title: string;
  ownerRole: string;
  required: boolean;
  status: 'pending' | 'in_progress' | 'verified';
  evidenceRef: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface RegulatoryTrackBoard {
  trackId: string;
  projectId: string;
  trackType: RegulatoryTrackType;
  trackLabel: string;
  authorityScope: string;
  targetTimelineWeeks: number;
  strategicGoal: string;
  readinessPct: number;
  items: RegulatoryChecklistItem[];
  updatedAt: string;
  sha256: string;
}



