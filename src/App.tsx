/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Cpu, Lock, MessageSquareText, Settings2, ShieldCheck, X } from 'lucide-react';
import {
  ARCHITECTURE_MODULES,
  DMTA_ROUNDS,
  INITIAL_ANNOTATIONS,
  INITIAL_ASSAY_BATCHES,
  INITIAL_COMPOUND_BATCHES,
  INITIAL_ELECTRONIC_SIGNATURES,
  INITIAL_EXPERIMENT_TASKS,
  INITIAL_MOLECULES,
  INITIAL_TPP_PROFILES,
  PIPELINE_STAGES,
  PROJECTS,
} from './data/seedData';
import type {
  ActiveLearningPolicy,
  AssayImportBatch,
  CandidateStatus,
  CompoundBatch,
  DmtaRoundStat,
  ElectronicSignatureRecord,
  ExperimentTask,
  Modality,
  MoleculeCandidate,
  PipelineStageId,
  ProjectInfo,
  ReviewAnnotation,
  RiskVerificationRecord,
  TppProfile,
  ViewId,
} from './types/discovery';
import {
  ACTIVE_LEARNING_POLICY_LABELS,
  applyCroAssayBatch,
  reserveBatchInventory,
  STATUS_LABELS,
  syncMoleculeWetLabData,
  type CandidateSortKey,
  type CroAssayPreviewRow,
} from './utils/discoveryLogic';
import {
  buildContextChangedMessage,
  buildNexPharmaEventMessage,
  buildNexPharmaTaskResultMessage,
  parseAllowedPostMessageOrigins,
  parseOpenBotInboundMessage,
  postToVerifiedOpenBotParent,
  resolveParentTargetOrigin,
  sanitizeOpenBotIdentity,
  VALID_NEXPHARMA_VIEWS,
} from './utils/openBotBridge';
import {
  buildAuthHeaders,
  clearInMemorySessionTokens,
  clearStoredLogin,
  knowledgeClient,
  loginWithOpenBotBridge,
  readStoredLogin,
  rememberSessionToken,
  type AgentProposalRecord,
  type Ai4sComputeJob,
  type Ai4sModelTaskType,
  type AutomationSummary,
  type GatewayMode,
  type HashChainedAuditEvent,
  type KnowledgeAssetHit,
  type NexPharmaDomainEvent,
  type OpenBotCroHandoff,
  type OpenBotIdentity,
  type PipelineSpaceState,
  type WorkbenchStatePayload,
} from './services/knowledgeClient';
import { LoginGate } from './components/LoginGate';
import { PlatformDirectory } from './components/PlatformDirectory';
import { PipelineOverview } from './components/PipelineOverview';
import { CandidateWorkbench } from './components/CandidateWorkbench';
import { MoleculeEvidence } from './components/MoleculeEvidence';
import { DmtaLineage } from './components/DmtaLineage';
import { ArchitectureBlueprint } from './components/ArchitectureBlueprint';
import { DispatchDrawer, type DispatchDraftPayload } from './components/DispatchDrawer';
import { AuditDrawer } from './components/AuditDrawer';
import { ResearchCopilotDrawer } from './components/ResearchCopilotDrawer';
import { AgentAutomationDrawer } from './components/AgentAutomationDrawer';
import { AssayImportModal } from './components/AssayImportModal';
import { PccReportModal } from './components/PccReportModal';
import { CroPortalView } from './components/CroPortalView';
import { DigitalWorkerCommandCenter } from './components/DigitalWorkerCommandCenter';
import { QaReviewDesk } from './components/QaReviewDesk';

const NAV_ITEMS: { id: ViewId; label: string }[] = [
  { id: 'overview', label: '管线全景' },
  { id: 'candidates', label: '候选分子池' },
  { id: 'evidence', label: '分子证据舱' },
  { id: 'dmta', label: 'DMTA 演化' },
  { id: 'command', label: '数字人指挥台' },
];

function getDefaultViewForRole(role: OpenBotIdentity['role']): ViewId {
  switch (role) {
    case '项目负责人':
      return 'overview';
    case '计算化学':
      return 'dmta';
    case '药物化学':
    case '药理':
    case '毒理':
      return 'candidates';
    case 'QA 合规官':
    default:
      return 'overview';
  }
}

const OPENBOT_PROFILES: OpenBotIdentity[] = [
  {
    actor: '陈明远 博士',
    role: '药物化学',
    tenantId: 'pharma-demo-tenant',
    industryModule: 'pharma_rd',
  },
  {
    actor: '林知行 博士',
    role: '项目负责人',
    tenantId: 'pharma-demo-tenant',
    industryModule: 'pharma_rd',
  },
  {
    actor: '赵谨言 (QA)',
    role: 'QA 合规官',
    tenantId: 'pharma-demo-tenant',
    industryModule: 'pharma_rd',
    readOnlyQa: true,
  },
  {
    actor: '周明哲 (TYK2 专项)',
    role: '计算化学',
    tenantId: 'pharma-demo-tenant',
    industryModule: 'pharma_rd',
    allowedPipelines: ['PRJ-TYK2-JH2'],
  },
  {
    actor: '药明康德 CRO 协作者',
    role: '外部 CRO',
    tenantId: 'pharma-demo-tenant',
    industryModule: 'pharma_rd',
    croPartner: '药明康德',
  },
];

function nowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const VALID_VIEWS: readonly ViewId[] = VALID_NEXPHARMA_VIEWS;

function getOpenBotAllowedOriginsEnv(): string {
  return (
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_OPENBOT_ALLOWED_ORIGINS || ''
  );
}

function getAllowedPostMessageOrigins(): Set<string> {
  return parseAllowedPostMessageOrigins(
    getOpenBotAllowedOriginsEnv(),
    typeof window !== 'undefined' ? window.location.origin : undefined,
  );
}

function readInitialUrlContext(): {
  view: ViewId;
  projectId: string;
  moleculeId: string;
  ssoIdentity: OpenBotIdentity | null;
  embedded: boolean;
} {
  const defaultRoleView = getDefaultViewForRole(OPENBOT_PROFILES[0].role);
  const fallback = {
    view: defaultRoleView,
    projectId: PROJECTS[0].id,
    moleculeId: 'MF-108',
    ssoIdentity: null as OpenBotIdentity | null,
    embedded: false,
  };
  if (typeof window === 'undefined') return fallback;
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const pick = (key: string) => searchParams.get(key) ?? hashParams.get(key);

  const viewParam = pick('view') as ViewId | null;
  const projParam = pick('project');
  const molParam = pick('mol');

  const ssoIdentity = sanitizeOpenBotIdentity({
    actor: pick('actor'),
    role: pick('role'),
    tenantId: pick('tenantId'),
  });
  const roleDefaultView = ssoIdentity ? getDefaultViewForRole(ssoIdentity.role) : fallback.view;
  const view = viewParam && VALID_VIEWS.includes(viewParam) ? viewParam : roleDefaultView;
  const projectId =
    projParam && PROJECTS.some((p) => p.id === projParam) ? projParam : fallback.projectId;
  const firstProjectMol =
    INITIAL_MOLECULES.find((m) => m.projectId === projectId)?.id ?? fallback.moleculeId;
  const moleculeId =
    molParam && INITIAL_MOLECULES.some((m) => m.id === molParam && m.projectId === projectId)
      ? molParam
      : firstProjectMol;
  const embedded = pick('embedded') === '1' || pick('embedded') === 'true';
  return { view, projectId, moleculeId, ssoIdentity, embedded };
}

export default function App() {
  const initNav = useMemo(() => readInitialUrlContext(), []);
  const [activeView, setActiveView] = useState<ViewId>(initNav.view);
  const [activeProjectId, setActiveProjectId] = useState<string>(initNav.projectId);
  const [modalityFilter, setModalityFilter] = useState<Modality | 'all'>('all');
  const [stageFilter, setStageFilter] = useState<PipelineStageId | 'all'>('all');
  const [candidateSortKey, setCandidateSortKey] = useState<CandidateSortKey>('score_desc');

  const [molecules, setMolecules] = useState<MoleculeCandidate[]>(INITIAL_MOLECULES);
  const [activeMoleculeId, setActiveMoleculeId] = useState<string>(initNav.moleculeId);
  const [tasks, setTasks] = useState<ExperimentTask[]>(INITIAL_EXPERIMENT_TASKS);
  const [annotations, setAnnotations] = useState<ReviewAnnotation[]>(INITIAL_ANNOTATIONS);
  const [verifiedRisks, setVerifiedRisks] = useState<Record<string, RiskVerificationRecord>>({});
  const [tppProfiles, setTppProfiles] =
    useState<Record<string, TppProfile>>(INITIAL_TPP_PROFILES);
  const [assayQcHistory, setAssayQcHistory] =
    useState<AssayImportBatch[]>(INITIAL_ASSAY_BATCHES);
  const [compoundBatches, setCompoundBatches] =
    useState<CompoundBatch[]>(INITIAL_COMPOUND_BATCHES);
  const [electronicSignatures, setElectronicSignatures] =
    useState<ElectronicSignatureRecord[]>(INITIAL_ELECTRONIC_SIGNATURES);
  const [dmtaRounds, setDmtaRounds] = useState<DmtaRoundStat[]>(DMTA_ROUNDS);

  // OpenBot SSO Identity & KnowledgeOS v2 Gateway State
  const [restoredLogin] = useState(() => {
    const saved = readStoredLogin();
    if (saved) rememberSessionToken(saved.identity, saved.token, saved.expiresAtMs);
    return saved;
  });
  const [signedIn, setSignedIn] = useState(Boolean(restoredLogin));
  const [bridgePending, setBridgePending] = useState(
    () => Boolean(!restoredLogin && initNav.embedded && initNav.ssoIdentity?.actor.includes('@')),
  );
  const bridgeStarted = useRef(false);
  const [croAdminOpen, setCroAdminOpen] = useState(false);
  const [loginPrefill, setLoginPrefill] = useState<{
    audience: 'internal' | 'cro';
    username: string;
  }>(() => ({
    audience: initNav.ssoIdentity?.role === '外部 CRO' ? 'cro' : 'internal',
    username: initNav.ssoIdentity?.actor ?? '',
  }));
  const [identity, setIdentity] = useState<OpenBotIdentity>(
    restoredLogin?.identity ?? initNav.ssoIdentity ?? OPENBOT_PROFILES[0],
  );
  const [qaDeskMode, setQaDeskMode] = useState<boolean>(() => {
    const startProfile = initNav.ssoIdentity ?? OPENBOT_PROFILES[0];
    return Boolean(startProfile.readOnlyQa || startProfile.role === 'QA 合规官');
  });
  const applyBridgeSession = useCallback(async (email: string) => {
    const session = await loginWithOpenBotBridge(email);
    setIdentity(session.identity);
    setQaDeskMode(Boolean(session.identity.readOnlyQa || session.identity.role === 'QA 合规官'));
    setSignedIn(true);
  }, []);
  const [isEmbeddedMode] = useState<boolean>(initNav.embedded);
  const [gatewayMode, setGatewayMode] = useState<GatewayMode>('simulation');
  const [liveConfigured, setLiveConfigured] = useState<boolean>(false);
  const [spaces, setSpaces] = useState<PipelineSpaceState[]>([]);
  const [auditEvents, setAuditEvents] = useState<HashChainedAuditEvent[]>([]);
  const [chainValid, setChainValid] = useState<boolean>(true);
  const [assets, setAssets] = useState<KnowledgeAssetHit[]>([]);
  const [croHandoffs, setCroHandoffs] = useState<OpenBotCroHandoff[]>([]);
  const [agentProposals, setAgentProposals] = useState<AgentProposalRecord[]>([]);
  const [ai4sJobs, setAi4sJobs] = useState<Ai4sComputeJob[]>([]);
  const [domainEvents, setDomainEvents] = useState<NexPharmaDomainEvent[]>([]);
  const [automationSummary, setAutomationSummary] = useState<AutomationSummary | null>(null);

  const [dispatchOpen, setDispatchOpen] = useState<boolean>(false);
  const [dispatchInitIds, setDispatchInitIds] = useState<string[]>(['MF-108']);
  const [dispatchDraft, setDispatchDraft] = useState<DispatchDraftPayload | null>(null);
  const [dispatchTab, setDispatchTab] = useState<'create' | 'queue'>('create');
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState<boolean>(false);
  const [copilotOpen, setCopilotOpen] = useState<boolean>(false);
  const [automationOpen, setAutomationOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('openProposal') || params.get('drawer') === 'automation');
  });
  const [highlightedProposalId, setHighlightedProposalId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('openProposal')?.trim() || null;
  });
  const [assayImportOpen, setAssayImportOpen] = useState<boolean>(false);
  const [pccReportOpen, setPccReportOpen] = useState<boolean>(false);
  const [freezeModalOpen, setFreezeModalOpen] = useState<boolean>(false);
  const [freezeReasonDraft, setFreezeReasonDraft] = useState<string>(
    'MF-108 进入 PCC 锁定与 IND 申报核查窗口，冻结管线空间核心证据',
  );
  const [stepUpConfirmed, setStepUpConfirmed] = useState<boolean>(false);
  const [stepUpMeaning, setStepUpMeaning] = useState<string>('药化/项目负责人合规冻结审批');
  const [pipelineAclBlocked, setPipelineAclBlocked] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectInfo[]>(PROJECTS);
  const [notice, setNotice] = useState<{ text: string; tone: 'default' | 'error' } | null>(null);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? PROJECTS[0];

  const activeSpace = useMemo(
    () => spaces.find((s) => s.projectId === activeProject.id) ?? null,
    [spaces, activeProject.id],
  );

  const activeSpaceId = activeSpace?.spaceId ?? `SPC-${activeProject.code.replace(/^PRJ-/, '')}`;

  const projectMolecules = useMemo(
    () => molecules.filter((m) => m.projectId === activeProject.id),
    [molecules, activeProject.id],
  );

  const activeMolecule =
    projectMolecules.find((m) => m.id === activeMoleculeId) ?? projectMolecules[0];

  const activeTppProfile: TppProfile =
    tppProfiles[activeProject.id] ??
    INITIAL_TPP_PROFILES[activeProject.id] ??
    INITIAL_TPP_PROFILES['PRJ-KRAS-G12D'];

  const showNotice = useCallback((text: string, tone: 'default' | 'error' = 'default') => {
    setNotice({ text, tone });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const allowedPostMessageOrigins = useMemo(() => getAllowedPostMessageOrigins(), []);
  const openBotOriginsEnv = useMemo(() => getOpenBotAllowedOriginsEnv(), []);
  const verifiedParentOriginRef = useRef<string | null>(
    resolveParentTargetOrigin({
      allowedOrigins: allowedPostMessageOrigins,
      referrer: typeof document !== 'undefined' ? document.referrer : '',
      envRaw: openBotOriginsEnv,
    }),
  );
  const lastSentContextKeyRef = useRef<string>('');
  const projectsRef = useRef<ProjectInfo[]>(projects);
  const moleculesRef = useRef<MoleculeCandidate[]>(molecules);
  const activeProjectIdRef = useRef<string>(activeProjectId);
  const activeMoleculeIdRef = useRef<string>(activeMolecule?.id ?? activeMoleculeId);
  const activeViewRef = useRef<ViewId>(activeView);
  const refreshKnowledgeStateRef = useRef<(targetSpaceId?: string) => Promise<void>>(async () => {});

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  useEffect(() => {
    moleculesRef.current = molecules;
  }, [molecules]);
  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);
  useEffect(() => {
    activeMoleculeIdRef.current = activeMolecule?.id ?? activeMoleculeId;
  }, [activeMolecule?.id, activeMoleculeId]);
  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);

  const emitContextChangedToOpenBot = useCallback(
    (
      nextContext: { projectId?: string; moleculeId?: string; view?: ViewId },
      forceOrigin?: string,
    ) => {
      const parentOrigin = forceOrigin ?? verifiedParentOriginRef.current;
      const key = `${parentOrigin ?? ''}|${nextContext.projectId ?? ''}|${nextContext.moleculeId ?? ''}|${nextContext.view ?? ''}`;
      if (lastSentContextKeyRef.current === key) return;
      const result = postToVerifiedOpenBotParent({
        message: buildContextChangedMessage(nextContext),
        allowedOrigins: allowedPostMessageOrigins,
        verifiedParentOrigin: parentOrigin,
        envRaw: openBotOriginsEnv,
      });
      if (result.sent) {
        if (result.targetOrigin) {
          verifiedParentOriginRef.current = result.targetOrigin;
        }
        lastSentContextKeyRef.current = `${result.targetOrigin ?? ''}|${nextContext.projectId ?? ''}|${nextContext.moleculeId ?? ''}|${nextContext.view ?? ''}`;
      }
    },
    [allowedPostMessageOrigins, openBotOriginsEnv],
  );

  const emitOpenBotEvent = useCallback(
    (payload: {
      eventType: string;
      summary: string;
      projectId?: string;
      moleculeId?: string;
      traceId?: string;
      payload?: Record<string, unknown>;
    }) => {
      const result = postToVerifiedOpenBotParent({
        message: buildNexPharmaEventMessage({
          ...payload,
          projectId: payload.projectId ?? activeProjectIdRef.current,
        }),
        allowedOrigins: allowedPostMessageOrigins,
        verifiedParentOrigin: verifiedParentOriginRef.current,
        envRaw: openBotOriginsEnv,
      });
      if (result.sent && result.targetOrigin) {
        verifiedParentOriginRef.current = result.targetOrigin;
      }
    },
    [allowedPostMessageOrigins, openBotOriginsEnv],
  );

  // Accept origin-validated OpenBot bidirectional postMessage (OPENBOT_IDENTITY_SYNC & OPENBOT_NAVIGATE)
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const parsedMsg = parseOpenBotInboundMessage(
        event.origin,
        event.data,
        allowedPostMessageOrigins,
        VALID_VIEWS,
      );
      if (!parsedMsg) return;

      verifiedParentOriginRef.current = parsedMsg.origin;

      if (parsedMsg.type === 'OPENBOT_IDENTITY_SYNC') {
        const synced = parsedMsg.identity;
        setLoginPrefill({
          audience: synced.role === '外部 CRO' ? 'cro' : 'internal',
          username: synced.actor,
        });
        if (!signedIn) {
          if (synced.actor.includes('@') && !bridgeStarted.current) {
            bridgeStarted.current = true;
            setBridgePending(true);
            void applyBridgeSession(synced.actor).catch(() => setBridgePending(false));
          }
          return;
        }
        if (synced.actor !== identity.actor) {
          showNotice(`OpenBot 当前用户是「${synced.actor}」。若要切换，请先退出后再登录。`);
        }

        let resolvedProjectId = activeProjectIdRef.current;
        const knownProjects = projectsRef.current;
        if (parsedMsg.projectId && knownProjects.some((p) => p.id === parsedMsg.projectId)) {
          resolvedProjectId = parsedMsg.projectId;
          setActiveProjectId(resolvedProjectId);
        }
        let resolvedMoleculeId = activeMoleculeIdRef.current;
        if (
          parsedMsg.moleculeId &&
          moleculesRef.current.some(
            (m) => m.id === parsedMsg.moleculeId && m.projectId === resolvedProjectId,
          )
        ) {
          resolvedMoleculeId = parsedMsg.moleculeId;
          setActiveMoleculeId(resolvedMoleculeId);
        }
        const resolvedView = parsedMsg.view ?? activeViewRef.current;
        if (parsedMsg.view) {
          setActiveView(parsedMsg.view);
        }

        emitContextChangedToOpenBot(
          {
            projectId: resolvedProjectId,
            moleculeId: resolvedMoleculeId,
            view: resolvedView,
          },
          parsedMsg.origin,
        );
        return;
      }

      if (parsedMsg.type === 'OPENBOT_NAVIGATE') {
        const nav = parsedMsg.payload;
        const allMols = moleculesRef.current;
        const knownProjects = projectsRef.current;
        const matchedMol = nav.moleculeId
          ? allMols.find((m) => m.id === nav.moleculeId)
          : undefined;

        let targetProjectId = activeProjectIdRef.current;
        if (nav.projectId && knownProjects.some((p) => p.id === nav.projectId)) {
          targetProjectId = nav.projectId;
        } else if (matchedMol && knownProjects.some((p) => p.id === matchedMol.projectId)) {
          targetProjectId = matchedMol.projectId;
        }

        const projectChanged = targetProjectId !== activeProjectIdRef.current;
        if (projectChanged) {
          setActiveProjectId(targetProjectId);
          setModalityFilter('all');
          setStageFilter('all');
        }

        let targetMoleculeId = activeMoleculeIdRef.current;
        if (matchedMol && matchedMol.projectId === targetProjectId) {
          targetMoleculeId = matchedMol.id;
          setActiveMoleculeId(targetMoleculeId);
        } else if (projectChanged) {
          const firstInProject = allMols.find((m) => m.projectId === targetProjectId);
          if (firstInProject) {
            targetMoleculeId = firstInProject.id;
            setActiveMoleculeId(targetMoleculeId);
          }
        }

        if (nav.view) {
          setActiveView(nav.view);
        }

        const targetProject = knownProjects.find((p) => p.id === targetProjectId) ?? knownProjects[0] ?? PROJECTS[0];
        const targetSpaceId = `SPC-${targetProject.code.replace(/^PRJ-/, '')}`;
        void refreshKnowledgeStateRef.current(targetSpaceId);

        const navTags = [
          nav.botId ? `数字人 ${nav.botId}` : null,
          nav.tool ? `工具 ${nav.tool}` : null,
          nav.traceId ? `Trace ${nav.traceId.slice(0, 12)}` : null,
        ]
          .filter(Boolean)
          .join(' · ');
        const viewLabel = nav.view
          ? (NAV_ITEMS.find((item) => item.id === nav.view)?.label ?? nav.view)
          : (NAV_ITEMS.find((item) => item.id === activeViewRef.current)?.label ?? '工作台');
        showNotice(
          `OpenBot 已协同切换至 ${targetProject.code}${targetMoleculeId ? ` / ${targetMoleculeId}` : ''}（${viewLabel}）${navTags ? ` · ${navTags}` : ''}`,
        );
        return;
      }

      if (parsedMsg.type === 'OPENBOT_TASK_DISPATCH') {
        const dispatch = parsedMsg.payload;
        const targetProjectId = dispatch.projectId || activeProjectIdRef.current;
        if (!signedIn) {
          postToVerifiedOpenBotParent({
            message: buildNexPharmaTaskResultMessage({
              requestId: dispatch.requestId,
              botId: dispatch.botId,
              action: dispatch.action,
              projectId: targetProjectId,
              ok: false,
              summary: '灵犀药枢当前尚未登录，请先完成身份认证。',
              traceId: dispatch.traceId,
            }),
            allowedOrigins: allowedPostMessageOrigins,
            verifiedParentOrigin: parsedMsg.origin,
            envRaw: openBotOriginsEnv,
          });
          return;
        }
        void (async () => {
          try {
            const headers = await buildAuthHeaders(identity);
            const res = await fetch('/api/integration/openbot/frontend-bot/participate', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                botId: dispatch.botId,
                action: dispatch.action,
                projectId: targetProjectId,
                payload: dispatch.payload ?? {},
              }),
            });
            const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
            const ok = res.ok && data.ok !== false;
            postToVerifiedOpenBotParent({
              message: buildNexPharmaTaskResultMessage({
                requestId: dispatch.requestId,
                botId: dispatch.botId,
                action: dispatch.action,
                projectId: targetProjectId,
                ok,
                summary: ok
                  ? `OpenBot 前端机器人 ${dispatch.botId} 已无缝完成 ${dispatch.action}`
                  : String(data.message || `HTTP ${res.status}`),
                traceId: typeof data.traceId === 'string' ? data.traceId : dispatch.traceId,
                data,
              }),
              allowedOrigins: allowedPostMessageOrigins,
              verifiedParentOrigin: parsedMsg.origin,
              envRaw: openBotOriginsEnv,
            });
            if (ok) {
              void refreshKnowledgeStateRef.current();
              showNotice(`OpenBot 前端机器人 (${dispatch.botId}) 已无缝执行：${dispatch.action}`);
            }
          } catch (err) {
            postToVerifiedOpenBotParent({
              message: buildNexPharmaTaskResultMessage({
                requestId: dispatch.requestId,
                botId: dispatch.botId,
                action: dispatch.action,
                projectId: targetProjectId,
                ok: false,
                summary: err instanceof Error ? err.message : '执行失败',
                traceId: dispatch.traceId,
              }),
              allowedOrigins: allowedPostMessageOrigins,
              verifiedParentOrigin: parsedMsg.origin,
              envRaw: openBotOriginsEnv,
            });
          }
        })();
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [allowedPostMessageOrigins, applyBridgeSession, emitContextChangedToOpenBot, identity, openBotOriginsEnv, showNotice, signedIn]);

  const refreshKnowledgeState = useCallback(
    async (targetSpaceId?: string) => {
      try {
        const sid = targetSpaceId ?? activeSpaceId;
        const statusRes = await knowledgeClient.getStatus();
        setGatewayMode(statusRes.mode);
        setLiveConfigured(statusRes.liveConfigured);
        setSpaces(statusRes.spaces);

        if (identity.role === '外部 CRO') {
          const croRes = await knowledgeClient.listCroHandoffs(identity);
          setCroHandoffs(croRes.handoffs);
          setPipelineAclBlocked(null);
          return;
        }

        const [auditRes, assetsRes, croRes, proposalsRes, ai4sRes, eventsRes] = await Promise.all([
          knowledgeClient.listAuditEvents(sid, identity),
          knowledgeClient.listAssets(sid, identity),
          knowledgeClient.listCroHandoffs(identity),
          knowledgeClient.listAgentProposals(
            identity,
            highlightedProposalId ? undefined : activeProjectId,
          ),
          knowledgeClient.listAi4sJobs(identity, activeProjectId),
          knowledgeClient.listDomainEvents(identity, activeProjectId),
        ]);
        if (highlightedProposalId) {
          const targetProp = proposalsRes.proposals.find(
            (p) => p.proposalId === highlightedProposalId,
          );
          if (targetProp && targetProp.projectId && targetProp.projectId !== activeProjectId) {
            setActiveProjectId(targetProp.projectId);
          }
        }
        setAuditEvents(auditRes.events);
        setChainValid(auditRes.chainValid);
        setAssets(assetsRes.assets);
        setCroHandoffs(croRes.handoffs);
        setAgentProposals(proposalsRes.proposals);
        setAi4sJobs(ai4sRes.jobs);
        setDomainEvents(eventsRes.events);
        setAutomationSummary(proposalsRes.summary);
        setPipelineAclBlocked(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('跨管线') || msg.includes('授权') || msg.includes('外部 CRO')) {
          setPipelineAclBlocked(msg);
          setAssets([]);
        }
      }
    },
    [activeSpaceId, activeProjectId, identity, highlightedProposalId],
  );

  useEffect(() => {
    refreshKnowledgeStateRef.current = refreshKnowledgeState;
  }, [refreshKnowledgeState]);

  useEffect(() => {
    if (!signedIn) return;
    refreshKnowledgeState(activeSpaceId);
  }, [signedIn, activeSpaceId, refreshKnowledgeState]);

  // Notify OpenBot parent window whenever scientist switches pipeline, molecule, or view
  useEffect(() => {
    emitContextChangedToOpenBot({
      projectId: activeProjectId,
      moleculeId: activeMolecule?.id ?? activeMoleculeId,
      view: activeView,
    });
  }, [activeProjectId, activeMolecule?.id, activeMoleculeId, activeView, emitContextChangedToOpenBot]);

  // Keep URL hash synchronized so browser refresh preserves exact view, pipeline, and molecule
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    params.set('view', activeView);
    params.set('project', activeProjectId);
    if (activeMoleculeId) params.set('mol', activeMoleculeId);
    const nextHash = `#${params.toString()}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [activeView, activeProjectId, activeMoleculeId]);

  // Global Escape key closes topmost open modal or slide-over drawer
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pccReportOpen) {
        setPccReportOpen(false);
      } else if (assayImportOpen) {
        setAssayImportOpen(false);
      } else if (freezeModalOpen) {
        setFreezeModalOpen(false);
      } else if (dispatchOpen) {
        setDispatchOpen(false);
      } else if (automationOpen) {
        setAutomationOpen(false);
      } else if (copilotOpen) {
        setCopilotOpen(false);
      } else if (auditOpen) {
        setAuditOpen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [
    pccReportOpen,
    assayImportOpen,
    freezeModalOpen,
    dispatchOpen,
    automationOpen,
    copilotOpen,
    auditOpen,
  ]);

  // Hydrate persisted workbench snapshot from server store on initial mount
  useEffect(() => {
    if (!signedIn) return;
    let mounted = true;
    knowledgeClient
      .getWorkbenchState<{
        molecules: MoleculeCandidate[];
        tasks: ExperimentTask[];
        annotations: ReviewAnnotation[];
        verifiedRisks?: Record<string, RiskVerificationRecord>;
        tppProfiles?: Record<string, TppProfile>;
        assayQcHistory?: AssayImportBatch[];
        compoundBatches?: CompoundBatch[];
        electronicSignatures?: ElectronicSignatureRecord[];
        dmtaRounds?: DmtaRoundStat[];
        projects?: ProjectInfo[];
      }>(identity)
      .then((snap) => {
        if (!mounted) return;
        if (Array.isArray(snap.projects) && snap.projects.length > 0) {
          setProjects(snap.projects);
        }
        if (Array.isArray(snap.molecules) && snap.molecules.length > 0) {
          setMolecules(snap.molecules);
        }
        if (Array.isArray(snap.tasks)) setTasks(snap.tasks);
        if (Array.isArray(snap.annotations)) setAnnotations(snap.annotations);
        if (snap.verifiedRisks && typeof snap.verifiedRisks === 'object') {
          setVerifiedRisks(snap.verifiedRisks);
        }
        if (snap.tppProfiles && typeof snap.tppProfiles === 'object') {
          setTppProfiles({ ...INITIAL_TPP_PROFILES, ...snap.tppProfiles });
        }
        if (Array.isArray(snap.assayQcHistory)) {
          setAssayQcHistory(snap.assayQcHistory);
        }
        if (Array.isArray(snap.compoundBatches)) {
          setCompoundBatches(snap.compoundBatches);
        }
        if (Array.isArray(snap.electronicSignatures)) {
          setElectronicSignatures(snap.electronicSignatures);
        }
        if (Array.isArray(snap.dmtaRounds) && snap.dmtaRounds.length > 0) {
          setDmtaRounds(snap.dmtaRounds);
        }
      })
      .catch(() => {
        // Keep initial seed state if offline
      });
    return () => {
      mounted = false;
    };
  }, [signedIn, identity]);

  const persistWorkbench = useCallback(
    (
      patch: Partial<{
        molecules: MoleculeCandidate[];
        tasks: ExperimentTask[];
        annotations: ReviewAnnotation[];
        verifiedRisks: Record<string, RiskVerificationRecord>;
        tppProfiles: Record<string, TppProfile>;
        assayQcHistory: AssayImportBatch[];
        compoundBatches: CompoundBatch[];
        dmtaRounds: DmtaRoundStat[];
      }>,
    ) => {
      knowledgeClient
        .saveWorkbenchState(identity, patch, activeProjectId)
        .then((res) => {
          if (!res.ok && (res.status === 409 || res.status === 403)) {
            showNotice(`HTTP ${res.status}：${res.message}`, 'error');
            refreshKnowledgeState();
          }
        })
        .catch(() => {});
    },
    [identity, activeProjectId, showNotice, refreshKnowledgeState],
  );

  const handleBlockedIngest = useCallback(
    async (res: {
      frozenBlocked?: boolean;
      sodBlocked?: boolean;
      message?: string;
      audit?: HashChainedAuditEvent;
    }): Promise<boolean> => {
      if (res.sodBlocked) {
        showNotice(`HTTP 403 权限隔离拦截：${res.message}`, 'error');
        emitOpenBotEvent({
          eventType: 'SOD_WRITE_BLOCKED_403',
          summary: res.message || '当前身份无权执行写操作，已被 SoD 门禁拦截',
          projectId: activeProjectIdRef.current,
          moleculeId: activeMoleculeIdRef.current,
          traceId: res.audit?.v21Trace?.trace_id,
        });
        await refreshKnowledgeState();
        return true;
      }
      if (res.frozenBlocked) {
        showNotice(`HTTP 409 SPACE_COMPLIANCE_FROZEN：${res.message}`, 'error');
        emitOpenBotEvent({
          eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
          summary: res.message || '管线空间处于申报期只读冻结状态，写入已拦截',
          projectId: activeProjectIdRef.current,
          moleculeId: activeMoleculeIdRef.current,
          traceId: res.audit?.v21Trace?.trace_id,
        });
        await refreshKnowledgeState();
        return true;
      }
      return false;
    },
    [showNotice, emitOpenBotEvent, refreshKnowledgeState],
  );

  const handleExportComplianceBundle = async () => {
    try {
      const bundle = await knowledgeClient.exportComplianceBundle(activeSpaceId, identity);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `NexPharma-GxP-Audit-${activeSpaceId}-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showNotice(
        `已导出 ${activeSpaceId} GxP 合规核查包（SHA-256: ${bundle.bundleSha256.slice(0, 12)}…，审计链完整）`,
      );
      emitOpenBotEvent({
        eventType: 'GXP_BUNDLE_EXPORTED',
        summary: `已导出 ${activeSpaceId} GxP 合规核查包（SHA-256: ${bundle.bundleSha256.slice(0, 12)}）`,
        projectId: activeProject.id,
      });
    } catch {
      showNotice('导出 GxP 合规核查包失败', 'error');
    }
  };

  const handleResetBaseline = async (reauthPasscode?: string) => {
    try {
      const res = await knowledgeClient.resetDemoBaseline<{
        molecules: MoleculeCandidate[];
        tasks: ExperimentTask[];
        annotations: ReviewAnnotation[];
        verifiedRisks?: Record<string, RiskVerificationRecord>;
        tppProfiles?: Record<string, TppProfile>;
        assayQcHistory?: AssayImportBatch[];
        compoundBatches?: CompoundBatch[];
        electronicSignatures?: ElectronicSignatureRecord[];
        dmtaRounds?: DmtaRoundStat[];
      }>(identity, reauthPasscode);
      setMolecules(res.state.molecules);
      setTasks(res.state.tasks);
      setAnnotations(res.state.annotations);
      setVerifiedRisks(res.state.verifiedRisks ?? {});
      setTppProfiles(res.state.tppProfiles ?? INITIAL_TPP_PROFILES);
      setAssayQcHistory(res.state.assayQcHistory ?? INITIAL_ASSAY_BATCHES);
      setCompoundBatches(res.state.compoundBatches ?? INITIAL_COMPOUND_BATCHES);
      setElectronicSignatures(res.state.electronicSignatures ?? INITIAL_ELECTRONIC_SIGNATURES);
      setDmtaRounds(res.state.dmtaRounds ?? DMTA_ROUNDS);
      await refreshKnowledgeState();
      showNotice('已恢复 灵犀药枢-NexPharma 工作台与 KnowledgeOS 审计链至初始演示基线');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '重置基线数据失败', 'error');
    }
  };

  const handleProjectChange = (newProjectId: string) => {
    setActiveProjectId(newProjectId);
    setModalityFilter('all');
    setStageFilter('all');
    const firstMol = molecules.find((m) => m.projectId === newProjectId);
    if (firstMol) setActiveMoleculeId(firstMol.id);
  };

  const handlePipelineInitiatedFromTarget = useCallback(
    (payload: { project: ProjectInfo; state?: WorkbenchStatePayload }) => {
      const snap = payload.state as
        | {
            projects?: ProjectInfo[];
            molecules?: MoleculeCandidate[];
            tppProfiles?: Record<string, TppProfile>;
            dmtaRounds?: DmtaRoundStat[];
          }
        | undefined;
      if (snap) {
        if (Array.isArray(snap.projects) && snap.projects.length > 0) {
          setProjects(snap.projects);
        }
        if (Array.isArray(snap.molecules) && snap.molecules.length > 0) {
          setMolecules(snap.molecules);
          const firstNewMol = snap.molecules.find((m) => m.projectId === payload.project.id);
          if (firstNewMol) setActiveMoleculeId(firstNewMol.id);
        }
        if (snap.tppProfiles && typeof snap.tppProfiles === 'object') {
          setTppProfiles({ ...INITIAL_TPP_PROFILES, ...snap.tppProfiles });
        }
        if (Array.isArray(snap.dmtaRounds) && snap.dmtaRounds.length > 0) {
          setDmtaRounds(snap.dmtaRounds);
        }
      } else {
        setProjects((prev) =>
          prev.some((p) => p.id === payload.project.id) ? prev : [...prev, payload.project],
        );
      }
      setActiveProjectId(payload.project.id);
      setModalityFilter('all');
      setStageFilter('all');
      setActiveView('candidates');
      void refreshKnowledgeState();
    },
    [refreshKnowledgeState],
  );

  const handleAutoLabIngested = useCallback(
    (payload: { state?: WorkbenchStatePayload }) => {
      const snap = payload.state as { molecules?: MoleculeCandidate[] } | undefined;
      if (snap && Array.isArray(snap.molecules) && snap.molecules.length > 0) {
        setMolecules(snap.molecules);
      }
      void refreshKnowledgeState();
    },
    [refreshKnowledgeState],
  );

  const handleModalityChange = (nextModality: Modality | 'all') => {
    setModalityFilter(nextModality);
    if (nextModality !== 'all') {
      const currentMatches = activeMolecule?.modality === nextModality;
      if (!currentMatches) {
        const firstMatching = projectMolecules.find((m) => m.modality === nextModality);
        if (firstMatching) {
          setActiveMoleculeId(firstMatching.id);
        }
      }
    }
  };

  const handleOpenStageInWorkbench = (stageId: PipelineStageId) => {
    setStageFilter(stageId);
    setActiveView('candidates');
  };

  const handleInspectMolecule = (moleculeId: string) => {
    const targetMol = molecules.find((m) => m.id === moleculeId);
    if (targetMol && targetMol.projectId !== activeProjectId) {
      setActiveProjectId(targetMol.projectId);
      setModalityFilter('all');
      setStageFilter('all');
    }
    setQaDeskMode(false);
    setActiveMoleculeId(moleculeId);
    setActiveView('evidence');
  };

  const handleOpenDispatch = (moleculeIds: string[], draft?: DispatchDraftPayload) => {
    setDispatchDraft(draft ?? null);
    setDispatchInitIds(draft?.moleculeIds?.length ? draft.moleculeIds : moleculeIds);
    setDispatchTab('create');
    setHighlightedTaskId(null);
    setDispatchOpen(true);
  };

  const handleOpenTaskQueue = (taskId?: string) => {
    setDispatchDraft(null);
    setDispatchTab('queue');
    setHighlightedTaskId(taskId ?? null);
    setDispatchOpen(true);
  };

  const handleApplyCopilotDispatch = (draft: DispatchDraftPayload) => {
    setCopilotOpen(false);
    setDispatchDraft({ ...draft, sourceLabel: draft.sourceLabel || 'OpenBot 双脑副驾已预填' });
    setDispatchInitIds(draft.moleculeIds);
    setDispatchTab('create');
    setHighlightedTaskId(null);
    setDispatchOpen(true);
  };

  const handleToggleMode = async (mode: GatewayMode) => {
    const res = await knowledgeClient.setMode(mode);
    showNotice(res.message, res.ok ? 'default' : 'error');
    await refreshKnowledgeState();
  };

  const handleFreezeSpace = async (reason: string, signatureMeaning?: string) => {
    const res = await knowledgeClient.freezeSpace(
      identity,
      activeSpaceId,
      reason,
      signatureMeaning || stepUpMeaning,
    );
    if (!res.ok) {
      showNotice(res.message || '触发合规冻结失败', 'error');
      return;
    }
    showNotice(`已对空间 ${activeSpaceId} 启动申报期只读冻结（双端写接口将同步返回 HTTP 409 拦截）`);
    emitOpenBotEvent({
      eventType: 'SPACE_FROZEN',
      summary: `${identity.actor} 已对 ${activeSpaceId} 启用申报期只读冻结：${reason}`,
      projectId: activeProject.id,
      traceId: res.audit?.v21Trace?.trace_id,
    });
    setFreezeModalOpen(false);
    setStepUpConfirmed(false);
    await refreshKnowledgeState();
  };

  const handleUnfreezeSpace = async (reason: string) => {
    const res = await knowledgeClient.unfreezeSpace(identity, activeSpaceId, reason);
    if (!res.ok) {
      showNotice(res.message || '解除冻结失败', 'error');
      return;
    }
    showNotice(`QA 审批已解除空间 ${activeSpaceId} 的只读冻结状态`);
    emitOpenBotEvent({
      eventType: 'SPACE_UNFROZEN',
      summary: `${identity.actor} 已解除 ${activeSpaceId} 只读冻结：${reason}`,
      projectId: activeProject.id,
      traceId: res.audit?.v21Trace?.trace_id,
    });
    setFreezeModalOpen(false);
    setStepUpConfirmed(false);
    await refreshKnowledgeState();
  };

  // Gatekeeping Decision -> Auto-ingest into KnowledgeOS /v2/assets (CONFIDENTIAL_IP + SMILES auto-redaction + dual 409)
  const handleDecision = async (
    moleculeId: string,
    status: CandidateStatus,
    note: string,
    rejectionReason?: string,
    reauthPasscode?: string,
  ): Promise<boolean> => {
    const ts = nowTimestamp();
    const target = molecules.find((m) => m.id === moleculeId);
    if (!target) return false;

    const sigMeaning =
      status === 'locked'
        ? `${identity.role}负责人 PCC 锁定审批`
        : status === 'rejected'
          ? `${identity.role}淘汰负样本归档确认`
          : `${identity.role}门控状态变更`;

    // 21 CFR Part 11 append-only server signature ceremony BEFORE mutating state
    if (status === 'locked' || status === 'rejected') {
      const rationaleText = rejectionReason ?? note;
      const sigRes = await knowledgeClient.createPrimarySignature<ElectronicSignatureRecord>(
        identity,
        {
          projectId: target.projectId,
          moleculeId,
          actionType: status === 'locked' ? 'pcc_lock' : 'negative_archive',
          rationale: rationaleText,
          reauthPasscode: reauthPasscode?.trim() || '',
        },
      );
      if (!sigRes.ok || !sigRes.signature) {
        showNotice(
          `HTTP ${sigRes.status} ${sigRes.error || 'PRIMARY_SIGN_BLOCKED'}：${sigRes.message || '电子签核二次认证失败'}`,
          'error',
        );
        return false;
      }
      setElectronicSignatures((prev) => [sigRes.signature!, ...prev]);
    }

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: status === 'rejected' ? '负样本归档' : 'DMTA 决策快照',
      title: `${moleculeId} 门控决策：${STATUS_LABELS[status]}`,
      content: `候选分子 ${moleculeId} (${target.name}) 决策变更为「${STATUS_LABELS[status]}」。归因/说明：${rejectionReason ?? note}。SMILES：${target.smilesOrSeq}，模型版本：${target.modelVersion}，快照：${target.dataSnapshotId}。`,
      moleculeIds: [moleculeId],
      snapshotRef: `${moleculeId} · ${target.dataSnapshotId} · ${target.modelVersion}`,
      eventType: 'DECISION_RECORDED',
      actorType: 'HUMAN',
      signatureMeaning: sigMeaning,
      ipClassification: 'CONFIDENTIAL_IP',
      redactSmiles: true,
    });

    if (await handleBlockedIngest(ingestRes)) return false;

    const nextMolecules = molecules.map((m) =>
      m.id === moleculeId
        ? {
            ...m,
            status,
            decisionNote: status !== 'rejected' ? note : m.decisionNote,
            rejectionReason: status === 'rejected' ? rejectionReason ?? note : undefined,
            lineageOutcome: status === 'rejected' ? ('rejected' as const) : m.lineageOutcome,
            updatedAt: ts,
          }
        : m,
    );
    setMolecules(nextMolecules);

    persistWorkbench({ molecules: nextMolecules });
    showNotice(
      `${moleculeId} 已更新为「${STATUS_LABELS[status]}」并由服务端生成 HMAC-SHA256 电子签核记录 (${ingestRes.asset?.docId ?? 'OK'})`,
    );
    emitOpenBotEvent({
      eventType: 'DECISION_RECORDED',
      summary: `${moleculeId} 门控状态更新为「${STATUS_LABELS[status]}」`,
      projectId: target.projectId,
      moleculeId,
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
    return true;
  };

  // Site lock / unlock -> Persisted to KnowledgeOS audit & enforces 403/409
  const handleToggleSiteLock = async (moleculeId: string, siteId: string) => {
    const target = molecules.find((m) => m.id === moleculeId);
    const site = target?.modificationSites.find((s) => s.id === siteId);
    if (!target || !site) return;

    const nextLocked = !site.locked;
    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'DMTA 决策快照',
      title: `${moleculeId} ${nextLocked ? '锁定核心位点' : '解锁位点'}：${site.label}`,
      content: `将 ${moleculeId} 的 ${site.label} (${site.groupName}) ${nextLocked ? '设为母核生成锁定约束' : '解除锁定约束'}。SAR 影响：${site.sarImpact}`,
      moleculeIds: [moleculeId],
      snapshotRef: `${moleculeId} · ${site.id} · ${target.modelVersion}`,
      eventType: 'SITE_LOCK_UPDATED',
    });

    if (await handleBlockedIngest(ingestRes)) return;

    const nextMolecules = molecules.map((m) =>
      m.id === moleculeId
        ? {
            ...m,
            modificationSites: m.modificationSites.map((s) =>
              s.id === siteId ? { ...s, locked: nextLocked } : s,
            ),
          }
        : m,
    );
    setMolecules(nextMolecules);
    persistWorkbench({ molecules: nextMolecules });
    showNotice(
      `已${nextLocked ? '锁定' : '解锁'} ${moleculeId} 位点「${site.label}」并写入哈希审计链`,
    );
    emitOpenBotEvent({
      eventType: 'SITE_LOCK_UPDATED',
      summary: `${moleculeId} ${nextLocked ? '锁定' : '解锁'}位点「${site.label}」`,
      projectId: target.projectId,
      moleculeId,
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
  };

  // Risk checklist verification -> Persisted & Audited (enforces 403/409)
  const handleToggleRiskCheck = async (moleculeId: string, riskId: string, riskTitle: string) => {
    const key = `${moleculeId}:${riskId}`;
    const nextChecked = !verifiedRisks[key]?.checked;
    const ts = nowTimestamp();

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'DMTA 决策快照',
      title: `${moleculeId} 风险核查${nextChecked ? '签章复核' : '撤销复核'}：${riskTitle}`,
      content: `${identity.actor} (${identity.role}) 对 ${moleculeId} 的风险核查项「${riskTitle}」执行了${nextChecked ? '人工复核确认' : '撤销复核状态'}。`,
      moleculeIds: [moleculeId],
      snapshotRef: `${moleculeId} · RISK-${riskId}`,
      eventType: 'DECISION_RECORDED',
    });

    if (await handleBlockedIngest(ingestRes)) return;

    const nextVerifiedRisks: Record<string, RiskVerificationRecord> = {
      ...verifiedRisks,
      [key]: {
        checked: nextChecked,
        actor: identity.actor,
        role: identity.role,
        timestamp: ts,
      },
    };
    setVerifiedRisks(nextVerifiedRisks);
    persistWorkbench({ verifiedRisks: nextVerifiedRisks });
    showNotice(
      `${moleculeId} 风险核查项「${riskTitle}」已${nextChecked ? '签章复核' : '撤销复核'}并写入审计链`,
    );
    emitOpenBotEvent({
      eventType: 'RISK_VERIFIED',
      summary: `${moleculeId} 风险核查项「${riskTitle}」已${nextChecked ? '签章复核' : '撤销复核'}`,
      projectId: activeProject.id,
      moleculeId,
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
  };

  // Live Wet-Lab Sync Trigger inside Molecule Evidence Cockpit (syncs BOTH dryWetMetrics and admetTable)
  const handleQuickSyncWetLab = async (moleculeId: string) => {
    const ts = nowTimestamp();
    const target = molecules.find((m) => m.id === moleculeId);
    if (!target) return;

    const pendingCount = target.dryWetMetrics.filter((m) => m.wetMeasured === null).length;
    if (pendingCount === 0) return;

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'CRO 实验报告',
      title: `LIMS 湿实验自动回流：${moleculeId} (+${pendingCount} 项指标)`,
      content: `已同步 ${moleculeId} 缺失的 ${pendingCount} 项湿实验测定批次并同步更新干湿对照表与 ADMET 全谱实测列。`,
      moleculeIds: [moleculeId],
      snapshotRef: `${moleculeId} · LIMS-SYNC-${Date.now().toString().slice(-4)}`,
      eventType: 'ASSET_INGESTED',
    });

    if (await handleBlockedIngest(ingestRes)) return;

    const nextMolecules = molecules.map((m) =>
      m.id === moleculeId
        ? syncMoleculeWetLabData(
            m,
            `LIMS-AUTO-SYNC · ${ts}`,
            `LIMS 实时回流完成 (${ts})`,
            ts,
            0.96,
          )
        : m,
    );
    setMolecules(nextMolecules);
    persistWorkbench({ molecules: nextMolecules });
    showNotice(`已同步 ${moleculeId} 的 ${pendingCount} 项最新湿实验数据（干湿表与 ADMET 全谱已同步更新）`);
    emitOpenBotEvent({
      eventType: 'WET_LAB_SYNCED',
      summary: `已同步 ${moleculeId} 的 ${pendingCount} 项最新湿实验实测指标`,
      projectId: target.projectId,
      moleculeId,
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
  };

  const handleBatchUpdateStatus = async (
    moleculeIds: string[],
    status: CandidateStatus,
    reason?: string,
  ) => {
    const ts = nowTimestamp();
    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: status === 'rejected' ? '负样本归档' : 'DMTA 决策快照',
      title: `批量状态变更：${moleculeIds.length} 个候选分子 → ${STATUS_LABELS[status]}`,
      content: `批量操作对象：${moleculeIds.join(', ')}。原因：${reason || '项目组评审批量更新'}。`,
      moleculeIds,
      snapshotRef: `BATCH-${moleculeIds.length} · ${activeProject.modelVersion}`,
      eventType: 'DECISION_RECORDED',
    });

    if (await handleBlockedIngest(ingestRes)) return;

    const nextMolecules = molecules.map((m) =>
      moleculeIds.includes(m.id)
        ? {
            ...m,
            status,
            rejectionReason: status === 'rejected' ? reason : m.rejectionReason,
            decisionNote: status === 'locked' ? reason : m.decisionNote,
            updatedAt: ts,
          }
        : m,
    );
    setMolecules(nextMolecules);
    persistWorkbench({ molecules: nextMolecules });
    showNotice(`已批量更新 ${moleculeIds.length} 个候选分子为「${STATUS_LABELS[status]}」并入库审计`);
    emitOpenBotEvent({
      eventType: 'BATCH_DECISION_RECORDED',
      summary: `批量更新 ${moleculeIds.length} 个候选分子状态为「${STATUS_LABELS[status]}」`,
      projectId: activeProject.id,
      moleculeId: moleculeIds[0],
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
  };

  const handleCreateTask = async (
    payload: Omit<ExperimentTask, 'id' | 'createdAt' | 'status'>,
  ): Promise<boolean> => {
    const ts = nowTimestamp();
    const id = `EXP-2026-${String(tasks.length + 41).padStart(3, '0')}`;

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'CRO 实验报告',
      title: `派发湿实验工单 ${id}：${payload.taskType}`,
      content: `向 ${payload.croPartner} 派发 ${payload.taskType}（样品量 ${payload.sampleAmountMg}mg，梯度 ${payload.concentrationGradient}，对照 ${payload.controlGroup}），包含分子：${payload.moleculeIds.join(', ')}。`,
      moleculeIds: payload.moleculeIds,
      snapshotRef: `${id} · ${payload.sampleAmountMg}mg`,
      eventType: 'TASK_DISPATCHED',
    });

    if (await handleBlockedIngest(ingestRes)) return false;

    const newTask: ExperimentTask = {
      ...payload,
      id,
      status: '已派发',
      createdAt: ts,
    };
    const nextTasks = [newTask, ...tasks];
    const nextMolecules = molecules.map((m) =>
      payload.moleculeIds.includes(m.id)
        ? {
            ...m,
            status: 'in_experiment' as const,
            stage: m.stage === 'generation_vs' || m.stage === 'admet_eval' ? ('wet_lab' as const) : m.stage,
            wetLabStatusLabel: `工单 ${id} 已派发 (${payload.taskType})`,
            updatedAt: ts,
          }
        : m,
    );

    let nextBatches = compoundBatches;
    let reserveNote = '';
    if (payload.taskType !== '化学合成') {
      const reserved = reserveBatchInventory(
        compoundBatches,
        payload.moleculeIds,
        payload.sampleAmountMg,
        payload.lotId,
      );
      if (reserved.deductedLots.length > 0) {
        nextBatches = reserved.nextBatches;
        setCompoundBatches(nextBatches);
        const totalDeducted = reserved.deductedLots.reduce((a, b) => a + b.deductedMg, 0);
        reserveNote = `（已从实体批次扣减 ${totalDeducted} mg 干粉）`;
      }
    }

    setTasks(nextTasks);
    setMolecules(nextMolecules);
    persistWorkbench({ tasks: nextTasks, molecules: nextMolecules, compoundBatches: nextBatches });

    const botHandoff = await knowledgeClient.dispatchToOpenBotCroBot(identity, {
      taskId: id,
      projectId: payload.projectId,
      croPartner: payload.croPartner,
      taskType: payload.taskType,
      moleculeIds: payload.moleculeIds,
      lotId: payload.lotId,
      sampleAmountMg: payload.sampleAmountMg,
      concentrationGradient: payload.concentrationGradient,
      controlGroup: payload.controlGroup,
      priority: payload.priority,
      dueDate: payload.dueDate,
      notes: payload.notes,
    });
    if (botHandoff.ok && botHandoff.handoff) {
      setCroHandoffs((prev) => [
        botHandoff.handoff!,
        ...prev.filter((h) => h.taskId !== botHandoff.handoff!.taskId),
      ]);
      showNotice(
        `工单 ${id} 已移交 OpenBot 机器人 (${botHandoff.handoff.assignedBotId}) 接管向 ${payload.croPartner} 外发脱敏邮件与催办${reserveNote}`,
      );
      emitOpenBotEvent({
        eventType: 'CRO_TASK_DISPATCHED',
        summary: `工单 ${id}（${payload.taskType}）已移交 ${botHandoff.handoff.assignedBotId} 外发至 ${payload.croPartner}`,
        projectId: payload.projectId,
        moleculeId: payload.moleculeIds[0],
        traceId: botHandoff.handoff.traceId || ingestRes.audit?.v21Trace?.trace_id,
      });
    } else {
      showNotice(`实验任务工单 ${id} 已派发至 ${payload.croPartner}${reserveNote}，并留痕于 KnowledgeOS`);
      emitOpenBotEvent({
        eventType: 'CRO_TASK_DISPATCHED',
        summary: `实验工单 ${id}（${payload.taskType}）已派发至 ${payload.croPartner}`,
        projectId: payload.projectId,
        moleculeId: payload.moleculeIds[0],
        traceId: ingestRes.audit?.v21Trace?.trace_id,
      });
    }
    await refreshKnowledgeState();
    return true;
  };

  const handleCroBotFollowUp = async (
    handoffId: string,
    action: 'send_email' | 'send_reminder' | 'cro_ack' | 'retry_webhook',
  ) => {
    const res = await knowledgeClient.triggerCroBotFollowUp(identity, handoffId, action);
    if (!res.ok || !res.handoff) {
      showNotice(res.message || 'OpenBot 机器人跟进操作被拦截或失败', 'error');
      await refreshKnowledgeState();
      return;
    }
    setCroHandoffs((prev) =>
      prev.map((h) => (h.handoffId === res.handoff!.handoffId ? res.handoff! : h)),
    );
    const label =
      action === 'cro_ack'
        ? `已提交 CRO 接单回执（${res.handoff.taskId}），同步回写至灵犀药枢与审计链`
        : action === 'retry_webhook'
          ? `已触发 OpenBot Webhook 重试推送（${res.handoff.taskId}）`
          : `OpenBot 机器人 (${res.handoff.assignedBotId}) 已向 ${res.handoff.croPartner} 发送第 ${res.handoff.followUpCount} 次催办邮件`;
    showNotice(label);
    emitOpenBotEvent({
      eventType: action === 'cro_ack' ? 'CRO_ACK_RECORDED' : 'CRO_BOT_FOLLOWUP',
      summary: label,
      projectId: res.handoff.projectId,
      traceId: res.handoff.traceId,
    });
    await refreshKnowledgeState();
  };

  const handleSimulateTaskReturn = async (taskId: string) => {
    const ts = nowTimestamp();
    const targetTask = tasks.find((t) => t.id === taskId);
    if (!targetTask) return;

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'CRO 实验报告',
      title: `CRO 工单回流报告：${taskId} (${targetTask.croPartner})`,
      content: `工单 ${taskId} 实测数据已清洗入库并同步更新 ${targetTask.moleculeIds.join(', ')} 的干湿对照表。`,
      moleculeIds: targetTask.moleculeIds,
      snapshotRef: `${taskId} · LIMS-SYNC`,
      eventType: 'ASSET_INGESTED',
    });

    if (await handleBlockedIngest(ingestRes)) return;

    const nextTasks = tasks.map((t) => (t.id === taskId ? { ...t, status: '已回流' as const } : t));
    const nextMolecules = molecules.map((m) => {
      if (!targetTask.moleculeIds.includes(m.id)) return m;
      const synced = syncMoleculeWetLabData(
        m,
        `${targetTask.croPartner} · ${taskId}`,
        `工单 ${taskId} 湿实验数据已回流校验`,
        ts,
        0.95,
      );
      return {
        ...synced,
        status: 'returned' as const,
      };
    });
    setTasks(nextTasks);
    setMolecules(nextMolecules);
    persistWorkbench({ tasks: nextTasks, molecules: nextMolecules });
    showNotice(`工单 ${taskId} 湿实验结果已回流（干湿对照与 ADMET 全谱同步更新），并归档至 KnowledgeOS`);
    emitOpenBotEvent({
      eventType: 'CRO_ASSAY_RETURNED',
      summary: `CRO 工单 ${taskId}（${targetTask.croPartner}）湿实验数据已回流`,
      projectId: targetTask.projectId,
      moleculeId: targetTask.moleculeIds[0],
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
  };

  const handleAddAnnotation = async (ann: Omit<ReviewAnnotation, 'id' | 'timestamp'>) => {
    const ts = nowTimestamp();
    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: '评审批注',
      title: `${ann.targetId} ${ann.role}评审批注 (${ann.tag})`,
      content: `${ann.author} (${ann.role})：${ann.content}`,
      moleculeIds: ann.targetType === 'molecule' ? [ann.targetId] : [],
      snapshotRef: `${ann.targetId} · ${ann.tag}`,
      eventType: 'ASSET_INGESTED',
    });

    if (await handleBlockedIngest(ingestRes)) return;

    const newAnn: ReviewAnnotation = {
      ...ann,
      id: `ANN-${Date.now().toString().slice(-4)}`,
      timestamp: ts,
    };
    const nextAnnotations = [newAnn, ...annotations];
    setAnnotations(nextAnnotations);
    persistWorkbench({ annotations: nextAnnotations });
    showNotice(`已发布 ${ann.targetId} 的${ann.role}评审意见并归档至 KnowledgeOS`);
    emitOpenBotEvent({
      eventType: 'REVIEW_ANNOTATION_ADDED',
      summary: `${ann.author} 发布 ${ann.targetId} 评审批注（${ann.tag}）`,
      projectId: ann.projectId,
      moleculeId: ann.targetType === 'molecule' ? ann.targetId : undefined,
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
  };

  // Pipeline-level TPP threshold & MPO weight update (audited, enforces 403/409)
  const handleSaveTppProfile = async (nextDraft: TppProfile): Promise<boolean> => {
    const ts = nowTimestamp();
    const updated: TppProfile = {
      ...nextDraft,
      projectId: activeProject.id,
      updatedAt: ts,
      updatedBy: identity.actor,
    };

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'DMTA 决策快照',
      title: `管线 TPP 与 MPO 权重更新：${activeProject.code}`,
      content: `更新 ${activeProject.code} 目标产品概况：IC50 ≤ ${updated.thresholds.maxIc50Nm} nM，安全性 ≥ ${updated.thresholds.minSafetyScore}，溶解度 ≥ ${updated.thresholds.minSolubilityScore}，合成可行性 ≥ ${updated.thresholds.minFeasibilityPct}%，不确定性 ≤ ±${updated.thresholds.maxUncertainty}；MPO 权重（活/选/代/安/合）=${updated.weights.potency}/${updated.weights.selectivity}/${updated.weights.adme}/${updated.weights.safety}/${updated.weights.synthesizability}。`,
      moleculeIds: [],
      snapshotRef: `TPP-${activeProject.code}`,
      eventType: 'DECISION_RECORDED',
    });

    if (await handleBlockedIngest(ingestRes)) return false;

    const nextProfiles = { ...tppProfiles, [activeProject.id]: updated };
    setTppProfiles(nextProfiles);
    persistWorkbench({ tppProfiles: nextProfiles });
    showNotice(`已更新 ${activeProject.code} 管线级 TPP 阈值与 MPO 权重并写入审计链`);
    emitOpenBotEvent({
      eventType: 'TPP_PROFILE_UPDATED',
      summary: `已更新 ${activeProject.code} 管线级 TPP 阈值与 MPO 权重`,
      projectId: activeProject.id,
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
    return true;
  };

  const handleResetTppProfile = async (): Promise<boolean> => {
    const base =
      INITIAL_TPP_PROFILES[activeProject.id] ?? INITIAL_TPP_PROFILES['PRJ-KRAS-G12D'];
    return handleSaveTppProfile(base);
  };

  // CRO Wet-Lab CSV Assay Batch Import + Plate QC commit (audited, enforces 403/409)
  const handleCommitAssayBatch = async (payload: {
    croPartner: string;
    protocolVersion: string;
    positiveCtrlIc50Nm: number;
    rows: CroAssayPreviewRow[];
    avgZPrime: number;
    avgSignalToBackground: number;
    qcStatus: 'pass' | 'warn' | 'fail';
    outlierCount: number;
  }): Promise<boolean> => {
    const ts = nowTimestamp();
    const validRows = payload.rows.filter((r) => r.valid);
    if (validRows.length === 0) return false;

    const batchId = `QC-2026-${String(assayQcHistory.length + 11).padStart(3, '0')}`;
    const molIds = validRows.map((r) => r.moleculeId);

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'CRO 实验报告',
      title: `CRO CSV 质控批次入库 ${batchId} (${payload.protocolVersion})`,
      content: `导入 ${payload.croPartner} 实测数据 ${validRows.length} 条（分子：${molIds.join(', ')}），板间均值 Z'=${payload.avgZPrime}，S/B=${payload.avgSignalToBackground}，阳性参比 IC50=${payload.positiveCtrlIc50Nm} nM，QC 判定=${payload.qcStatus.toUpperCase()}，离群 ${payload.outlierCount} 项。`,
      moleculeIds: molIds,
      snapshotRef: `${batchId} · ${payload.protocolVersion}`,
      eventType: 'ASSET_INGESTED',
    });

    if (await handleBlockedIngest(ingestRes)) return false;

    const batch: AssayImportBatch = {
      batchId,
      projectId: activeProject.id,
      croPartner: payload.croPartner,
      protocolVersion: payload.protocolVersion,
      importedAt: ts,
      importedBy: identity.actor,
      zPrime: payload.avgZPrime,
      signalToBackground: payload.avgSignalToBackground,
      positiveCtrlIc50Nm: payload.positiveCtrlIc50Nm,
      qcStatus: payload.qcStatus,
      rowCount: validRows.length,
      outlierCount: payload.outlierCount,
    };

    const nextMolecules = applyCroAssayBatch(molecules, validRows, batch);
    const nextHistory = [batch, ...assayQcHistory];
    setMolecules(nextMolecules);
    setAssayQcHistory(nextHistory);
    persistWorkbench({ molecules: nextMolecules, assayQcHistory: nextHistory });
    showNotice(
      `质控批次 ${batchId} 已入库（${validRows.length} 个分子同步更新干湿对照与 ADMET，Z'=${payload.avgZPrime}）`,
    );
    emitOpenBotEvent({
      eventType: 'ASSAY_BATCH_IMPORTED',
      summary: `CRO 质控批次 ${batchId} 入库（${validRows.length} 条，Z'=${payload.avgZPrime}）`,
      projectId: activeProject.id,
      moleculeId: molIds[0],
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
    return true;
  };

  // Compound Registry: Register new chemical batch / Lot (audited, enforces 403/409)
  const handleRegisterBatch = async (
    payload: Omit<CompoundBatch, 'lotId' | 'registeredAt'>,
  ): Promise<boolean> => {
    const ts = nowTimestamp();
    const existingForMol = compoundBatches.filter((b) => b.moleculeId === payload.moleculeId);
    const suffix = String.fromCharCode(65 + existingForMol.length);
    const lotId = `LOT-${payload.moleculeId.replace(/[^A-Z0-9]/gi, '')}-${suffix}`;

    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'CRO 实验报告',
      title: `化合物实体批次入库 ${lotId} (${payload.moleculeId})`,
      content: `登记 ${payload.moleculeId} 实体批次 ${lotId}（${payload.saltForm}），HPLC 纯度 ${payload.purityPct}%，可用干粉 ${payload.availableMg} mg，10 mM DMSO 母液 ${payload.dmsoStockUl} μL，库位：${payload.storageLocation}，合成方：${payload.synthesizedBy}。`,
      moleculeIds: [payload.moleculeId],
      snapshotRef: `${lotId} · HPLC-${payload.purityPct}%`,
      eventType: 'ASSET_INGESTED',
    });

    if (await handleBlockedIngest(ingestRes)) return false;

    const newLot: CompoundBatch = {
      ...payload,
      lotId,
      registeredAt: ts,
    };
    const nextBatches = [newLot, ...compoundBatches];
    setCompoundBatches(nextBatches);
    persistWorkbench({ compoundBatches: nextBatches });
    showNotice(`已登记实体批次 ${lotId}（${payload.availableMg} mg · HPLC ${payload.purityPct}%）并写入审计链`);
    emitOpenBotEvent({
      eventType: 'COMPOUND_BATCH_REGISTERED',
      summary: `已登记 ${payload.moleculeId} 实体批次 ${lotId}（${payload.availableMg} mg）`,
      projectId: activeProject.id,
      moleculeId: payload.moleculeId,
      traceId: ingestRes.audit?.v21Trace?.trace_id,
    });
    await refreshKnowledgeState();
    return true;
  };

  // 21 CFR Part 11 Four-Eyes Electronic Co-Sign (server-enforced Four-Eyes 403 & Frozen 409)
  const handleCoSignSignature = async (
    sigId: string,
    coSignNote: string,
    reauthPasscode?: string,
  ): Promise<boolean> => {
    const res = await knowledgeClient.coSignElectronicSignature<ElectronicSignatureRecord>(
      identity,
      sigId,
      coSignNote,
      reauthPasscode,
    );
    if (!res.ok || !res.signature) {
      showNotice(
        `HTTP ${res.status} ${res.error || 'COSIGN_BLOCKED'}：${res.message || '二审复核签章被拦截'}`,
        'error',
      );
      await refreshKnowledgeState();
      return false;
    }
    const updated = res.signature;
    setElectronicSignatures((prev) => prev.map((s) => (s.id === sigId ? updated : s)));
    showNotice(
      `21 CFR Part 11 双人复核通过：${sigId} 已由 ${updated.coSignerActor} 签章批准（HMAC-SHA256: ${updated.coSignHash?.slice(0, 10)}…）`,
    );
    emitOpenBotEvent({
      eventType: 'COMPLIANCE_COSIGN_APPROVED',
      summary: `21 CFR Part 11 双人复核通过：${sigId} 已由 ${updated.coSignerActor} 签章批准`,
      projectId: updated.projectId,
      moleculeId: updated.moleculeId,
    });
    await refreshKnowledgeState();
    return true;
  };

  // Queues a potency-model retrain. Does not publish a version or rewrite RMSE locally.
  const handleTriggerRetrain = async (_policy: ActiveLearningPolicy): Promise<boolean> => {
    const res = await knowledgeClient.queuePotencyRetrain(identity, activeProject.id);
    if (!res.ok) {
      showNotice(`HTTP ${res.status}：${res.message || '不能发布新模型'}`, 'error');
      return false;
    }
    showNotice(res.message || '重训作业已排队');
    emitOpenBotEvent({
      eventType: 'ACTIVE_LEARNING_RETRAINED',
      summary: res.message || `已提交 ${activeProject.code} 活性模型重训作业`,
      projectId: activeProject.id,
    });
    return true;
  };

  // Escalate high dry-wet deviation directly back into OpenBot frontend medchem execution loop
  const handleEscalateDeviationToOpenBot = async (
    moleculeId: string,
    summary: string,
    metricLabels: string[],
  ): Promise<boolean> => {
    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: 'DMTA 决策快照',
      title: `干湿高偏差交办前端药化数字人：${moleculeId}`,
      content: summary,
      moleculeIds: [moleculeId],
      snapshotRef: `${activeProject.code} · ${moleculeId}`,
      eventType: 'DECISION_RECORDED',
    });
    if (await handleBlockedIngest(ingestRes)) return false;

    const emitRes = await knowledgeClient.emitDomainEvent(identity, {
      eventType: 'WET_LAB_DEVIATION_HIGH',
      projectId: activeProject.id,
      targetId: moleculeId,
      summary,
      payload: {
        moleculeId,
        deviationSummary: summary,
        metricLabels,
      },
    });
    if (!emitRes.ok) {
      showNotice(`HTTP ${emitRes.status}：${emitRes.message || '推送偏差事件至 OpenBot 失败'}`, 'error');
      return false;
    }

    emitOpenBotEvent({
      eventType: 'WET_LAB_DEVIATION_HIGH',
      summary,
      projectId: activeProject.id,
      moleculeId,
      traceId: emitRes.event?.traceId ?? ingestRes.audit?.v21Trace?.trace_id,
      payload: {
        deviationSummary: summary,
        metricLabels,
      },
    });
    showNotice(`已将 ${moleculeId} 偏差预警交办至 OpenBot 前端「药化研发助理」执行纠偏（已写入审计链）`);
    await refreshKnowledgeState();
    return true;
  };

  // Escalate candidate FTO/patent risk check directly into OpenBot frontend IP/FTO execution loop
  const handleEscalateFtoToOpenBot = async (
    moleculeId: string,
    summary: string,
  ): Promise<boolean> => {
    const ingestRes = await knowledgeClient.ingestAsset(identity, {
      spaceId: activeSpaceId,
      category: '专利 FTO',
      title: `FTO 专利核查交办前端 IP 助理：${moleculeId}`,
      content: summary,
      moleculeIds: [moleculeId],
      snapshotRef: `${activeProject.code} · ${moleculeId}`,
      eventType: 'DECISION_RECORDED',
    });
    if (await handleBlockedIngest(ingestRes)) return false;

    const emitRes = await knowledgeClient.emitDomainEvent(identity, {
      eventType: 'CANDIDATE_FTO_SCAN_NEEDED',
      projectId: activeProject.id,
      targetId: moleculeId,
      summary,
      payload: {
        moleculeId,
        ftoSummary: summary,
      },
    });
    if (!emitRes.ok) {
      showNotice(`HTTP ${emitRes.status}：${emitRes.message || '推送 FTO 核查事件至 OpenBot 失败'}`, 'error');
      return false;
    }

    emitOpenBotEvent({
      eventType: 'CANDIDATE_FTO_SCAN_NEEDED',
      summary,
      projectId: activeProject.id,
      moleculeId,
      traceId: emitRes.event?.traceId ?? ingestRes.audit?.v21Trace?.trace_id,
      payload: {
        ftoSummary: summary,
      },
    });
    showNotice(`已将 ${moleculeId} 交办至 OpenBot 前端「IP/专利与注册助理」执行深度 FTO 核查（已写入审计链）`);
    await refreshKnowledgeState();
    return true;
  };

  // OpenBot Digital Worker Automation Handlers (Proposal Inbox + AI4S Gateway + Autonomous Cycle)
  const handleReviewAgentProposal = async (
    proposal: AgentProposalRecord,
    decision: 'approve' | 'reject',
    reviewNote?: string,
  ) => {
    const res = await knowledgeClient.reviewAgentProposal(
      identity,
      proposal.proposalId,
      decision,
      reviewNote,
    );
    if (!res.ok) {
      showNotice(`HTTP ${res.status}：${res.message || '审批数字人提案被拦截'}`, 'error');
      await refreshKnowledgeState();
      return;
    }

    // Immediately reflect the reviewed status in the proposal inbox UI so the user gets instant feedback
    if (res.proposal) {
      const updated = res.proposal;
      setAgentProposals((prev) =>
        prev.map((item) => (item.proposalId === updated.proposalId ? updated : item)),
      );
    }

    if (decision === 'reject') {
      showNotice(`已驳回数字人提案 ${proposal.proposalId}（已写入防篡改审计链）`);
      emitOpenBotEvent({
        eventType: 'AGENT_PROPOSAL_REJECTED',
        summary: `科学家已驳回数字人提案 ${proposal.proposalId}（${proposal.title}）`,
        projectId: proposal.projectId,
        moleculeId: proposal.moleculeIds[0],
        traceId: res.proposal?.traceId ?? proposal.traceId,
      });
      await refreshKnowledgeState();
      return;
    }

    emitOpenBotEvent({
      eventType: 'AGENT_PROPOSAL_APPROVED',
      summary: `科学家已批准执行数字人提案 ${proposal.proposalId}（${proposal.title}）`,
      projectId: proposal.projectId,
      moleculeId: proposal.moleculeIds[0],
      traceId: res.proposal?.traceId ?? proposal.traceId,
    });

    const payload = proposal.actionPayload ?? {};
    try {
      if (proposal.proposalType === 'retrain_trigger') {
        const policy = (payload.policy as ActiveLearningPolicy) || 'weighted_outliers';
        await handleTriggerRetrain(policy);
      } else if (proposal.proposalType === 'cro_dispatch_draft') {
        const targetMolIds =
          proposal.moleculeIds.length > 0
            ? proposal.moleculeIds
            : activeMolecule
              ? [activeMolecule.id]
              : [];
        const created = await handleCreateTask({
          projectId: proposal.projectId || activeProject.id,
          moleculeIds: targetMolIds,
          taskType:
            (payload.taskType as ExperimentTask['taskType']) || '体外生化/细胞测定',
          croPartner: String(payload.croPartner || '药明康德 · 体外毒理与药代中心'),
          priority: (payload.priority as ExperimentTask['priority']) || '高',
          sampleAmountMg: Number(payload.sampleAmountMg) || 25,
          concentrationGradient: String(
            payload.concentrationGradient || '0.03 - 30 μM (8-pt)',
          ),
          controlGroup: String(payload.controlGroup || '标准阳性参比 + DMSO 对照'),
          dueDate: String(payload.dueDate || '2026-12-22'),
          notes: String(
            payload.notes || `[OpenBot ${proposal.botId} 提案自动转派] ${proposal.rationale}`,
          ),
        });
        if (created) {
          showNotice(
            `已批准提案 ${proposal.proposalId} 并自动派发 CRO 工单，已同步交由 OpenBot 机器人外发邮件`,
          );
        }
      } else if (
        proposal.proposalType === 'fto_risk_review' ||
        proposal.proposalType === 'sar_modification'
      ) {
        const targetId = proposal.moleculeIds[0] || activeMolecule?.id || 'MF-108';
        const safeRole: ReviewAnnotation['role'] =
          identity.role === 'QA 合规官' || identity.role === '外部 CRO'
            ? '药物化学'
            : identity.role;
        await handleAddAnnotation({
          projectId: proposal.projectId || activeProject.id,
          targetType: 'molecule',
          targetId,
          author: `${identity.actor} (复核 ${proposal.botName})`,
          role: safeRole,
          tag: proposal.proposalType === 'fto_risk_review' ? '风险提示' : '修饰建议',
          content: String(payload.annotationContent || proposal.rationale),
        });
        showNotice(`已批准执行提案 ${proposal.proposalId}（已同步沉淀至分子批注与知识库经验胶囊）`);
      } else if (proposal.proposalType === 'project_initiation') {
        try {
          const snap = await knowledgeClient.getWorkbenchState<{
            projects?: ProjectInfo[];
            molecules?: MoleculeCandidate[];
            tppProfiles?: Record<string, TppProfile>;
            dmtaRounds?: DmtaRoundStat[];
          }>(identity);
          if (Array.isArray(snap.projects) && snap.projects.length > 0) {
            setProjects(snap.projects);
          }
          if (Array.isArray(snap.molecules) && snap.molecules.length > 0) {
            setMolecules(snap.molecules);
          }
          if (snap.tppProfiles && typeof snap.tppProfiles === 'object') {
            setTppProfiles({ ...INITIAL_TPP_PROFILES, ...snap.tppProfiles });
          }
          if (Array.isArray(snap.dmtaRounds) && snap.dmtaRounds.length > 0) {
            setDmtaRounds(snap.dmtaRounds);
          }
        } catch {
          // Non-blocking refresh
        }
        setActiveProjectId(proposal.projectId);
        setActiveView('overview');
        setHighlightedProposalId(null);
        setAutomationOpen(false);
        showNotice(
          `已批准立项 ${proposal.projectId}！已自动建项、生成 Round 1 首批 AI4S 候选分子、开通 KnowledgeOS 隔离空间 ${proposal.spaceId} 并交接 DMTA 守护数字人启动研发闭环`,
        );
      } else if (proposal.proposalType === 'pcc_readiness_draft') {
        setAutomationOpen(false);
        setPccReportOpen(true);
        showNotice(`已批准 ${proposal.proposalId}，已为您打开 PCC 申报证据包复核视图`);
      } else {
        showNotice(`已批准执行数字人提案 ${proposal.proposalId}`);
      }
    } catch {
      showNotice(`已批准提案 ${proposal.proposalId}（状态已同步写入审计链）`);
    } finally {
      await refreshKnowledgeState();
    }
  };

  const handleSubmitAi4sJob = async (
    taskType: Ai4sModelTaskType,
    moleculeIds: string[],
  ) => {
    const res = await knowledgeClient.submitAi4sJob(identity, {
      projectId: activeProject.id,
      taskType,
      moleculeIds,
    });
    if (!res.ok || !res.job) {
      showNotice(`HTTP ${res.status}：${res.message || '提交 AI4S 作业失败'}`, 'error');
      await refreshKnowledgeState();
      return;
    }
    showNotice(
      `AI4S 作业 ${res.job.jobId} (${res.job.engineName}) 已完成，并自动发布事件 ${res.event?.eventId ?? ''} 通知 OpenBot 数字人`,
    );
    emitOpenBotEvent({
      eventType: 'AI4S_JOB_COMPLETED',
      summary: `AI4S 作业 ${res.job.jobId}（${res.job.engineName}）已完成`,
      projectId: activeProject.id,
      moleculeId: moleculeIds[0],
      traceId: res.event?.traceId ?? res.job.traceId,
    });
    await refreshKnowledgeState();
  };

  const handleRunAutonomousCycle = async () => {
    const res = await knowledgeClient.runAutonomousBotCycle(identity, activeProject.id);
    if (!res.ok || !res.proposal || !res.job) {
      showNotice(`HTTP ${res.status}：${res.message || '执行数字人自动巡检失败'}`, 'error');
      await refreshKnowledgeState();
      return;
    }
    showNotice(
      `全自动巡检完成：${res.job.engineName} → 事件 ${res.event?.eventId ?? ''} → 数字人已提交待审提案 ${res.proposal.proposalId}`,
    );
    emitOpenBotEvent({
      eventType: 'AUTONOMOUS_CYCLE_COMPLETED',
      summary: `自动巡检完成：${res.job.engineName} → 生成待审提案 ${res.proposal.proposalId}`,
      projectId: activeProject.id,
      moleculeId: res.proposal.moleculeIds[0],
      traceId: res.event?.traceId ?? res.proposal.traceId,
    });
    await refreshKnowledgeState();
  };

  const pendingProposalCount = useMemo(
    () => agentProposals.filter((p) => p.status === 'pending_review').length,
    [agentProposals],
  );
  const pendingCoSignCount = useMemo(
    () => electronicSignatures.filter((s) => s.status === 'pending_cosign').length,
    [electronicSignatures],
  );

  const isQaRole = Boolean(identity.readOnlyQa || identity.role === 'QA 合规官');
  const isCroRole = identity.role === '外部 CRO';
  const isFrozen = Boolean(activeSpace?.frozen);

  const handleLogout = () => {
    clearStoredLogin();
    clearInMemorySessionTokens();
    setSignedIn(false);
  };

  useEffect(() => {
    if (signedIn || bridgeStarted.current || !initNav.embedded) return;
    const actor = initNav.ssoIdentity?.actor ?? '';
    if (!actor.includes('@')) return;
    bridgeStarted.current = true;
    setBridgePending(true);
    void applyBridgeSession(actor).catch(() => setBridgePending(false));
  }, [applyBridgeSession, initNav.embedded, initNav.ssoIdentity, signedIn]);

  if (!signedIn && bridgePending) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-600">
        正在使用已登录的 OpenBot 账号进入灵犀药枢
      </div>
    );
  }

  if (!signedIn) {
    return (
      <LoginGate
        key={`${loginPrefill.audience}:${loginPrefill.username}`}
        prefillAudience={loginPrefill.audience}
        prefillUsername={loginPrefill.username}
        onSuccess={(session) => {
          setIdentity(session.identity);
          setQaDeskMode(Boolean(session.identity.readOnlyQa || session.identity.role === 'QA 合规官'));
          setSignedIn(true);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {croAdminOpen && <PlatformDirectory onClose={() => setCroAdminOpen(false)} />}
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              if (isQaRole) {
                setQaDeskMode(true);
              } else {
                setActiveView('overview');
              }
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-sky-800 transition-colors"
          >
            灵犀药枢-NexPharma
          </button>

          {/* Zone 2: 5 concise single-line text nav links */}
          {!isCroRole && (
            <nav
              aria-label="主工作区导航"
              className="flex items-center gap-6 overflow-x-auto h-full"
            >
              {NAV_ITEMS.map((item) => {
                const isActive = !(isQaRole && qaDeskMode) && activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setQaDeskMode(false);
                      setActiveView(item.id);
                    }}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative h-full inline-flex items-center text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'text-slate-950'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                    {isActive && (
                      <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-sky-700" />
                    )}
                  </button>
                );
              })}
            </nav>
          )}

          {/* Zone 3: Single role-adaptive primary action */}
          <div className="shrink-0">
            {isQaRole ? (
              <button
                type="button"
                onClick={() => setQaDeskMode(true)}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                QA 核查待办台{pendingCoSignCount > 0 ? ` (${pendingCoSignCount})` : ''}
              </button>
            ) : isCroRole ? (
              <span className="text-xs font-medium text-amber-800 whitespace-nowrap shrink-0">
                外部盲样协同模式
              </span>
            ) : (
              <button
                type="button"
                onClick={() =>
                  handleOpenDispatch(activeMolecule ? [activeMolecule.id] : [])
                }
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                派发实验任务
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Contextual Pipeline / Identity / Governance Workspace Bar */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3.5">
            {!isCroRole && (
              <>
                <div className="flex items-center gap-2">
                  <label htmlFor="global-project-select" className="text-slate-500 whitespace-nowrap">
                    研发管线
                  </label>
                  <select
                    id="global-project-select"
                    value={activeProjectId}
                    onChange={(e) => handleProjectChange(e.target.value)}
                    className="font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded px-2.5 py-1 focus:outline-none focus:border-sky-600"
                  >
                    {projects.filter((prj) => !identity.allowedPipelines?.length || identity.allowedPipelines.includes(prj.id)).map((prj) => (
                      <option key={prj.id} value={prj.id}>
                        {prj.code} · {prj.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div
                  className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md"
                  role="group"
                  aria-label="分子模态过滤"
                >
                  {(
                    [
                      { id: 'all', label: '全模态' },
                      { id: 'small_molecule', label: '小分子' },
                      { id: 'peptide', label: '大环多肽' },
                      { id: 'adc', label: 'ADC 偶联' },
                      { id: 'antibody', label: '单抗/双抗' },
                      { id: 'mrna_lnp', label: 'mRNA/LNP' },
                    ] as const
                  ).map((mod) => (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => handleModalityChange(mod.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        modalityFilter === mod.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {mod.label}
                    </button>
                  ))}
                </div>

                <div
                  className="hidden xl:flex items-center gap-2 text-slate-500"
                  title={`OpenBot:pharma_rd · Space ${activeSpaceId}${isFrozen ? ' · HTTP 409 SPACE_COMPLIANCE_FROZEN' : ''}`}
                >
                  <span className="font-mono text-slate-600">{activeSpaceId}</span>
                  <span aria-hidden="true">·</span>
                  <span className={isFrozen ? 'text-rose-700 font-semibold' : 'text-emerald-700'}>
                    {isFrozen ? '▲ 申报期只读锁库' : `● 受控资产 ${assets.length} 份`}
                  </span>
                </div>
              </>
            )}
            {isCroRole && (
              <span className="text-slate-600">
                当前合作机构：<strong className="text-slate-900">{identity.croPartner || '药明康德'}</strong> · 仅展示本机构脱敏湿实验工单
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-700">
              {identity.actor}
              <span className="text-slate-400"> · {identity.role}</span>
            </span>
            {identity.role === '项目负责人' && (
              <button
                type="button"
                onClick={() => setCroAdminOpen(true)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md"
              >
                平台名录
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="text-xs text-slate-600 hover:text-slate-900"
            >
              退出
            </button>
            {isEmbeddedMode && (
              <span className="font-mono text-[11px] text-sky-800 px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200">
                OpenBot 嵌入模式
              </span>
            )}

            {!isCroRole && (
              <button
                type="button"
                onClick={() => setAutomationOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
              >
                <Bot className="w-3.5 h-3.5 text-sky-700" />
                数字人协作 ({pendingProposalCount})
              </button>
            )}

            {!isCroRole && (
              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md transition-colors whitespace-nowrap"
              >
                <Cpu className="w-3.5 h-3.5 text-sky-700" />
                双脑科研副驾
              </button>
            )}

            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              {isFrozen ? (
                <Lock className="w-3.5 h-3.5 text-rose-700" />
              ) : (
                <MessageSquareText className="w-3.5 h-3.5 text-sky-700" />
              )}
              治理与审计链 ({auditEvents.length})
            </button>

            {!isCroRole && (
              <button
                type="button"
                onClick={() => {
                  setQaDeskMode(false);
                  setActiveView('architecture');
                }}
                title="查看系统架构、OpenBot 集成蓝图与仿真校验控制台"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  !(isQaRole && qaDeskMode) && activeView === 'architecture'
                    ? 'text-sky-900 bg-sky-50 border-sky-300'
                    : 'text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border-slate-200'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                系统与集成
              </button>
            )}
          </div>
        </div>
      </div>

      {/* QA Read-Only Separation-of-Duties Context Banner */}
      {isQaRole && (
        <div
          role="status"
          className="bg-amber-50 border-b border-amber-200 text-xs text-amber-950"
        >
          <div className="max-w-[1440px] mx-auto px-6 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>QA 合规官只读核查模式（职责分离保护）：</strong>
                支持二审四眼联签、管线锁库解冻审批与迎检审计包导出；研发业务修改操作受服务端权限保护，防止误改记录。
              </span>
            </div>
            {qaDeskMode ? (
              <button
                type="button"
                onClick={() => setAuditOpen(true)}
                className="font-semibold text-amber-900 underline underline-offset-2 whitespace-nowrap"
              >
                查看完整审计流水 →
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setQaDeskMode(true)}
                className="font-semibold text-amber-900 underline underline-offset-2 whitespace-nowrap"
              >
                返回 QA 核查待办台{pendingCoSignCount > 0 ? ` (${pendingCoSignCount})` : ''} →
              </button>
            )}
          </div>
        </div>
      )}

      {/* Cross-Pipeline ACL Interception Banner */}
      {pipelineAclBlocked && !isCroRole && (
        <div
          role="alert"
          className="bg-rose-50 border-b border-rose-200 text-xs text-rose-950"
          title="HTTP 403 PIPELINE_SCOPE_FORBIDDEN · ks_v7_security_event"
        >
          <div className="max-w-[1440px] mx-auto px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-rose-700 shrink-0" />
              <span>
                <strong>跨管线权限保护已触发（拦截事件已自动记入合规审计链）：</strong>
                {pipelineAclBlocked}
              </span>
            </div>
            {identity.allowedPipelines && identity.allowedPipelines[0] && (
              <button
                type="button"
                onClick={() => handleProjectChange(identity.allowedPipelines![0])}
                className="px-2.5 py-1 rounded bg-rose-700 hover:bg-rose-800 text-white font-medium whitespace-nowrap"
              >
                切回授权管线 {identity.allowedPipelines[0]}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Transient confirmation / block toast */}
      {notice && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-[70] max-w-md px-4 py-3 rounded-lg text-xs font-medium shadow-lg border ${
            notice.tone === 'error'
              ? 'bg-rose-900 text-white border-rose-700'
              : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Main Content Stage */}
      <main
        className={`flex-1 max-w-[1440px] w-full mx-auto px-6 ${
          activeView === 'evidence' && !isCroRole && !(isQaRole && qaDeskMode) ? 'py-3' : 'py-6'
        }`}
      >
        {isCroRole ? (
          <CroPortalView
            identity={identity}
            tasks={tasks}
            molecules={molecules}
            batches={compoundBatches}
            croHandoffs={croHandoffs}
            onAcknowledgeHandoff={(handoffId) => handleCroBotFollowUp(handoffId, 'cro_ack')}
            onAuditChanged={() => refreshKnowledgeState()}
            onNotify={showNotice}
          />
        ) : isQaRole && qaDeskMode ? (
          <QaReviewDesk
            identity={identity}
            electronicSignatures={electronicSignatures}
            spaces={spaces}
            auditEvents={auditEvents}
            chainValid={chainValid}
            onCoSignSignature={handleCoSignSignature}
            onInspectMolecule={handleInspectMolecule}
            onOpenAuditDrawer={() => setAuditOpen(true)}
            onBrowseResearchViews={() => {
              setQaDeskMode(false);
              setActiveView('overview');
            }}
            onSpaceChanged={() => void refreshKnowledgeState()}
            onNotify={showNotice}
          />
        ) : pipelineAclBlocked ? (
          <div className="bg-white border border-rose-200 rounded-lg p-8 text-center space-y-3">
            <div
              className="inline-flex items-center gap-1.5 text-xs text-rose-700 font-semibold"
              title="HTTP 403 PIPELINE_SCOPE_FORBIDDEN · ks_v7_security_event"
            >
              <Lock className="w-4 h-4" />
              <span>跨管线权限边界保护 · 本次越权尝试已自动留痕</span>
            </div>
            <h2 className="text-base font-semibold text-slate-900">
              当前身份未授权访问管线 {activeProject.code}
            </h2>
            <p className="text-xs text-slate-600 max-w-lg mx-auto leading-relaxed">
              {pipelineAclBlocked}
            </p>
            {identity.allowedPipelines && identity.allowedPipelines[0] && (
              <button
                type="button"
                onClick={() => handleProjectChange(identity.allowedPipelines![0])}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
              >
                切换至已授权管线 ({identity.allowedPipelines[0]})
              </button>
            )}
          </div>
        ) : (
          <>
            {activeView === 'overview' && (
              <PipelineOverview
                project={activeProject}
                allProjects={projects}
                stages={PIPELINE_STAGES}
                molecules={molecules}
                tasks={tasks}
                croHandoffs={croHandoffs}
                proposals={agentProposals}
                spaceState={activeSpace}
                canApproveProposals={!isQaRole}
                actorName={identity.actor}
                identity={identity}
                modalityFilter={modalityFilter}
                onOpenStageInWorkbench={handleOpenStageInWorkbench}
                onInspectMolecule={handleInspectMolecule}
                onOpenDispatch={handleOpenDispatch}
                onOpenTaskQueue={handleOpenTaskQueue}
                onOpenAssayImport={() => setAssayImportOpen(true)}
                onOpenDmta={() => setActiveView('dmta')}
                onOpenCommandCenter={() => setActiveView('command')}
                onReviewProposal={handleReviewAgentProposal}
                onSwitchProject={handleProjectChange}
                onPipelineInitiated={handlePipelineInitiatedFromTarget}
                onNotify={showNotice}
              />
            )}

            {activeView === 'candidates' && (
              <CandidateWorkbench
                projectId={activeProject.id}
                molecules={molecules}
                tppProfile={activeTppProfile}
                stageFilter={stageFilter}
                modalityFilter={modalityFilter}
                initialSortKey={candidateSortKey}
                onChangeStageFilter={setStageFilter}
                onChangeModalityFilter={setModalityFilter}
                onInspectMolecule={handleInspectMolecule}
                onOpenDispatch={handleOpenDispatch}
                onBatchUpdateStatus={handleBatchUpdateStatus}
                onSaveTppProfile={handleSaveTppProfile}
                onResetTppProfile={handleResetTppProfile}
              />
            )}

            {activeView === 'evidence' && activeMolecule && (
              <MoleculeEvidence
                molecule={activeMolecule}
                allProjectMolecules={projectMolecules}
                annotations={annotations}
                verifiedRisks={verifiedRisks}
                compoundBatches={compoundBatches}
                electronicSignatures={electronicSignatures}
                spaceState={activeSpace}
                identity={identity}
                onSelectMolecule={(id) => setActiveMoleculeId(id)}
                onDecision={handleDecision}
                onToggleSiteLock={handleToggleSiteLock}
                onToggleRiskCheck={handleToggleRiskCheck}
                onQuickSyncWetLab={handleQuickSyncWetLab}
                onAddAnnotation={handleAddAnnotation}
                onRegisterBatch={handleRegisterBatch}
                onCoSignSignature={handleCoSignSignature}
                onOpenDispatch={handleOpenDispatch}
                onOpenAuditDrawer={() => setAuditOpen(true)}
                onOpenDmta={(molId) => {
                  setActiveMoleculeId(molId);
                  setActiveView('dmta');
                }}
                onTriggerRetrain={handleTriggerRetrain}
                onEscalateDeviation={handleEscalateDeviationToOpenBot}
                onEscalateFto={handleEscalateFtoToOpenBot}
                onOpenCommandCenter={() => setActiveView('command')}
                onTriggerFreezeModal={() => setFreezeModalOpen(true)}
                onOpenPccReport={() => setPccReportOpen(true)}
                onOpenAssayImport={() => setAssayImportOpen(true)}
                onAuditChanged={() => refreshKnowledgeState()}
              />
            )}

            {activeView === 'dmta' && (
              <DmtaLineage
                project={activeProject}
                molecules={molecules}
                rounds={dmtaRounds}
                assayBatches={assayQcHistory}
                isQaReadOnly={isQaRole}
                isFrozen={isFrozen}
                identity={identity}
                initialFocusedMoleculeId={activeMolecule?.id ?? null}
                onInspectMolecule={handleInspectMolecule}
                onTriggerRetrain={handleTriggerRetrain}
                onJumpToActiveExploration={() => {
                  setCandidateSortKey('info_gain_desc');
                  setActiveView('candidates');
                }}
                onAutoLabIngested={handleAutoLabIngested}
                onAuditChanged={() => void refreshKnowledgeState()}
                onNotify={showNotice}
              />
            )}

            {activeView === 'command' && (
              <DigitalWorkerCommandCenter
                activeProjectId={activeProject.id}
                activeProjectName={activeProject.name}
                identity={identity}
                onOpenProposal={(pid) => {
                  setHighlightedProposalId(pid);
                  setAutomationOpen(true);
                  void knowledgeClient
                    .listAgentProposals(identity)
                    .then((res) => {
                      setAgentProposals(res.proposals);
                      setAutomationSummary(res.summary);
                    })
                    .catch(() => undefined);
                }}
                onSwitchProject={(pid) => {
                  if (projects.some((p) => p.id === pid)) {
                    handleProjectChange(pid);
                  }
                }}
              />
            )}

            {activeView === 'architecture' && (
              <ArchitectureBlueprint
                modules={ARCHITECTURE_MODULES}
                activeMolecule={activeMolecule}
                spaceState={activeSpace}
                identity={identity}
                gatewayMode={gatewayMode}
                onNavigateView={(v) => setActiveView(v)}
                onOpenDispatchWithMolecule={handleOpenDispatch}
                onOpenAuditDrawer={() => setAuditOpen(true)}
                onOpenAutomationDrawer={() => setAutomationOpen(true)}
                onAuditChanged={() => refreshKnowledgeState()}
              />
            )}
          </>
        )}
      </main>

      {/* PCC Compliance Freeze Modal with Step-up Auth Re-confirmation */}
      {freezeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="管线空间合规冻结管理"
        >
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                {isFrozen ? (
                  <Lock className="w-4 h-4 text-rose-700" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-sky-700" />
                )}
                <span>
                  {isFrozen ? '解除合规冻结（QA 审批）' : '触发 PCC 申报期合规冻结'} · {activeSpaceId}
                </span>
              </div>
              <button
                type="button"
                aria-label="关闭合规冻结弹窗"
                onClick={() => setFreezeModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {isFrozen
                ? `当前空间处于只读冻结态（原因：${activeSpace?.freezeReason}）。QA 审批解冻后将恢复写入权限，全过程留痕于 SHA-256 哈希审计链。`
                : '调用 KnowledgeOS POST /v2/spaces/{space_id}:freeze 后，本管线空间将进入协议级只读保护，任何决策覆写、批注或资产入库均返回 HTTP 409 SPACE_COMPLIANCE_FROZEN。'}
            </p>

            {isFrozen && identity.role !== 'QA 合规官' && (
              <div className="px-3 py-2 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
                SoD 职责提示：当前身份为「{identity.actor} ({identity.role})」，解除合规冻结须由「QA 合规官」审批执行。非 QA 身份提交将被服务端以 HTTP 403 拦截留痕。
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="modal-freeze-reason" className="block text-xs font-medium text-slate-700">
                {isFrozen ? 'QA 解冻审批理由（必填）' : '冻结原因（必填）'}
              </label>
              <textarea
                id="modal-freeze-reason"
                rows={2}
                value={freezeReasonDraft}
                onChange={(e) => setFreezeReasonDraft(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-sky-600"
              />
            </div>

            {/* 21 CFR Part 11 Step-up Re-authentication Confirmation */}
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="font-semibold text-slate-900">
                21 CFR Part 11 · Step-up 二次重鉴权确认
              </div>
              <div className="space-y-1">
                <label htmlFor="stepup-meaning" className="block text-[11px] text-slate-600">
                  电子签核语义（写入 audit_events.signature_meaning）
                </label>
                <input
                  id="stepup-meaning"
                  type="text"
                  value={stepUpMeaning}
                  onChange={(e) => setStepUpMeaning(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                />
              </div>
              <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stepUpConfirmed}
                  onChange={(e) => setStepUpConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span>
                  我确认以本人 SSO 身份 <strong>{identity.actor} ({identity.role})</strong> 执行此不可逆合规门控操作（actor_type=HUMAN）。
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setFreezeModalOpen(false);
                  setStepUpConfirmed(false);
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!stepUpConfirmed}
                onClick={() =>
                  isFrozen
                    ? handleUnfreezeSpace(freezeReasonDraft)
                    : handleFreezeSpace(freezeReasonDraft, stepUpMeaning)
                }
                className={`px-4 py-2 text-xs font-medium text-white rounded-md disabled:opacity-45 ${
                  isFrozen
                    ? 'bg-slate-900 hover:bg-slate-800'
                    : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                {isFrozen ? '确认 QA 解冻' : '确认启动双端只读冻结'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Linked Slide-over Drawers */}
      <DispatchDrawer
        isOpen={dispatchOpen}
        projectId={activeProject.id}
        molecules={molecules}
        compoundBatches={compoundBatches}
        initialMoleculeIds={dispatchInitIds}
        initialDraft={dispatchDraft}
        initialTab={dispatchTab}
        highlightedTaskId={highlightedTaskId}
        isFrozen={isFrozen}
        freezeReason={activeSpace?.freezeReason}
        isQaReadOnly={Boolean(identity.readOnlyQa || identity.role === 'QA 合规官')}
        tasks={tasks}
        croHandoffs={croHandoffs}
        onClose={() => setDispatchOpen(false)}
        onInspectMolecule={handleInspectMolecule}
        onOpenAssayImport={() => setAssayImportOpen(true)}
        onCreateTask={handleCreateTask}
        onSimulateTaskReturn={handleSimulateTaskReturn}
        onCroBotFollowUp={handleCroBotFollowUp}
      />

      <AssayImportModal
        isOpen={assayImportOpen}
        projectId={activeProject.id}
        projectCode={activeProject.code}
        molecules={molecules}
        history={assayQcHistory}
        isFrozen={isFrozen}
        isQaReadOnly={Boolean(identity.readOnlyQa || identity.role === 'QA 合规官')}
        onClose={() => setAssayImportOpen(false)}
        onCommitBatch={handleCommitAssayBatch}
      />

      {activeMolecule && (
        <PccReportModal
          isOpen={pccReportOpen}
          project={activeProject}
          molecule={activeMolecule}
          tppProfile={activeTppProfile}
          verifiedRisks={verifiedRisks}
          annotations={annotations}
          assayBatches={assayQcHistory}
          compoundBatches={compoundBatches}
          electronicSignatures={electronicSignatures}
          assets={assets}
          auditEvents={auditEvents}
          chainValid={chainValid}
          spaceState={activeSpace}
          identity={identity}
          onAuditChanged={() => void refreshKnowledgeState()}
          onClose={() => setPccReportOpen(false)}
          onNotify={showNotice}
        />
      )}

      <ResearchCopilotDrawer
        isOpen={copilotOpen}
        activeMolecule={activeMolecule}
        projectMolecules={projectMolecules}
        spaceState={activeSpace}
        identity={identity}
        onClose={() => setCopilotOpen(false)}
        onInspectMolecule={handleInspectMolecule}
        onApplyDispatchDraft={handleApplyCopilotDispatch}
        onAuditChanged={() => refreshKnowledgeState()}
      />

      <AgentAutomationDrawer
        isOpen={automationOpen}
        projectId={activeProject.id}
        activeMoleculeId={activeMolecule?.id ?? ''}
        identity={identity}
        molecules={molecules}
        spaceState={activeSpace}
        proposals={agentProposals}
        ai4sJobs={ai4sJobs}
        domainEvents={domainEvents}
        summary={automationSummary}
        highlightedProposalId={highlightedProposalId}
        onClose={() => {
          setAutomationOpen(false);
          setHighlightedProposalId(null);
        }}
        onInspectMolecule={handleInspectMolecule}
        onReviewProposal={handleReviewAgentProposal}
        onSubmitAi4sJob={handleSubmitAi4sJob}
        onRunAutonomousCycle={handleRunAutonomousCycle}
        onOpenCatalog={() => {
          setAutomationOpen(false);
          setActiveView('architecture');
          window.setTimeout(() => {
            document
              .getElementById('openbot-digital-worker-catalog')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 80);
        }}
      />

      <AuditDrawer
        isOpen={auditOpen}
        projectId={activeProject.id}
        activeMoleculeId={activeMolecule?.id ?? ''}
        identity={identity}
        molecules={molecules}
        annotations={annotations}
        auditEvents={auditEvents}
        chainValid={chainValid}
        assets={assets}
        spaceState={activeSpace}
        gatewayMode={gatewayMode}
        liveConfigured={liveConfigured}
        onClose={() => setAuditOpen(false)}
        onInspectMolecule={handleInspectMolecule}
        onAddAnnotation={handleAddAnnotation}
        onToggleMode={handleToggleMode}
        onFreezeSpace={handleFreezeSpace}
        onUnfreezeSpace={handleUnfreezeSpace}
        onExportComplianceBundle={handleExportComplianceBundle}
        onResetBaseline={handleResetBaseline}
        onProbeIntegration={() => knowledgeClient.probeIntegration(identity)}
      />
    </div>
  );
}
