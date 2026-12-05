import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { INITIAL_MOLECULES, PROJECTS } from '../data/seedData';
import type { MoleculeCandidate } from '../types/discovery';
import {
  type IpClassification,
  type KnowledgeAssetRecord,
  type KnowledgeGateway,
  type LlmChannelPolicy,
} from './knowledgeGateway';

export type CopilotWorkflowMode =
  | 'full_cro_plan'
  | 'dmta_deviation'
  | 'fto_sop_verify'
  | 'custom';

export interface CopilotChatRequest {
  projectId?: string;
  moleculeId?: string;
  peerMoleculeId?: string;
  prompt?: string;
  role: string;
  actor: string;
  mode?: CopilotWorkflowMode;
  traceId?: string;
}

export interface CopilotVerifiedCitation {
  docId: string;
  title: string;
  category: string;
  uri: string;
  sha256Prefix: string;
  excerpt: string;
  verified: boolean;
}

export interface CopilotDispatchDraft {
  moleculeIds: string[];
  taskType: '化学合成' | '体外生化/细胞测定' | '体内 PK/PD 与安全性';
  croPartner: string;
  sampleAmountMg: number;
  concentrationGradient: string;
  controlGroup: string;
  priority: '高' | '中';
  rationale: string;
  sourceLabel?: string;
}

export interface CopilotChatResponse {
  ok: true;
  engine: 'gemini' | 'deterministic-fallback';
  model: string;
  redacted: true;
  fallbackReason?: string;
  spaceId: string;
  projectId: string;
  moleculeIds: string[];
  summaryLines: string[];
  citations: CopilotVerifiedCitation[];
  toolTraces: { toolName: string; auditEventId: string }[];
  dispatchDraft?: CopilotDispatchDraft;
  auditEventId: string;
  traceId: string;
  complianceStatus: {
    frozen: boolean;
    freezeReason: string | null;
    ipClassification: IpClassification;
    llmChannelPolicy: LlmChannelPolicy;
  };
}

export type GeminiGenerateContentFn = (params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
}) => Promise<string>;

const DEFAULT_COPILOT_MODEL = 'gemini-4-hydrogen';
const DEFAULT_FALLBACK_COPILOT_MODEL = 'gemini-flash-latest';

const SAFE_PREFIXES = [
  '[REDACTED_SMILES',
  'CONFIDENTIAL_SMILES_REF',
  'kb://',
  'http://',
  'https://',
  'DOC-',
  'SOP-',
  'PRJ-',
  'SPC-',
  'MF-',
  'TYK-',
  'EXP-',
  'LOT-',
  'EVT-',
  'PROP-',
  'RUN-',
  'ESIG-',
  'QC-',
  'AI4S-',
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isLikelyBareSmilesToken(token: string): boolean {
  if (token.length < 12) return false;
  const unwrapped = token.replace(/^[\[(]+/, '').replace(/[\]),.;:]+$/, '');
  if (
    SAFE_PREFIXES.some(
      (prefix) => token.startsWith(prefix) || unwrapped.startsWith(prefix),
    )
  ) {
    return false;
  }
  if (/^(?:DOC|SOP|PAT|CRO|PRJ|SPC)-[A-Z0-9-]+$/i.test(unwrapped)) return false;
  // Require chemical syntax markers (rings/bonds/branches/brackets) and element symbols
  const hasStructuralSyntax = /[=()#\[\]]/.test(token);
  const hasRingOrBondPattern = /(?:[CNOSPFIBrcnos][0-9]|=[CNOS]|[CNOS]\(|\[[0-9A-Za-z@+\-]+\])/.test(
    token,
  );
  // Reject pure numbers, hex hashes, or normal hyphenated words/dates
  if (/^[0-9a-f]{12,}$/i.test(unwrapped)) return false;
  if (/^[A-Za-z]+(?:-[A-Za-z0-9]+)+$/.test(unwrapped)) return false;
  return hasStructuralSyntax && hasRingOrBondPattern;
}

/**
 * Redacts raw chemical SMILES and cyclic peptide sequences before sending any
 * prompt or scientific context to an external LLM. Preserves molecule IDs,
 * IC50 values, ADMET metrics, targets, and SOP summaries.
 */
export function redactSmilesForLlm(
  text: string,
  knownMolecules: Array<{ id: string; smilesOrSeq?: string }> = [],
  defaultMoleculeId = 'CANDIDATE',
): { redactedText: string; redactedCount: number; redacted: boolean } {
  if (!text) {
    return { redactedText: '', redactedCount: 0, redacted: true };
  }

  let out = text;
  let redactedCount = 0;

  // 1. Exact replacement of known molecule SMILES/sequences (longest first)
  const sortedMols = [...knownMolecules]
    .filter((m) => typeof m.smilesOrSeq === 'string' && m.smilesOrSeq.trim().length >= 8)
    .sort((a, b) => (b.smilesOrSeq?.length ?? 0) - (a.smilesOrSeq?.length ?? 0));

  for (const mol of sortedMols) {
    const raw = mol.smilesOrSeq!.trim();
    const re = new RegExp(escapeRegExp(raw), 'g');
    out = out.replace(re, () => {
      redactedCount += 1;
      return `[REDACTED_SMILES:${mol.id}]`;
    });
  }

  // 2. Explicit labeled SMILES / 结构式 / 序列 fragments
  out = out.replace(
    /((?:SMILES(?:\/序列)?|结构式|化学结构)\s*[:：]\s*)([^\s，。；;\n]{10,})/gi,
    (_m, prefix: string, candidate: string) => {
      if (candidate.startsWith('[REDACTED_SMILES:')) return `${prefix}${candidate}`;
      redactedCount += 1;
      return `${prefix}[REDACTED_SMILES:${defaultMoleculeId}]`;
    },
  );

  // 3. Cyclic / bicyclic peptide sequence notations (e.g., cyclo[...]-NH2)
  out = out.replace(
    /\b(?:bi)?cyclo\[[^\]]+\](?:-[A-Za-z0-9]+)?/gi,
    () => {
      redactedCount += 1;
      return `[REDACTED_SMILES:${defaultMoleculeId}]`;
    },
  );

  // 4. Bare chemical SMILES strings embedded in free text
  out = out.replace(/([^\s，。；;、"'<>]{12,})/g, (token: string) => {
    // Strip trailing punctuation if attached
    const trailingMatch = token.match(/([,.;:!?）)]+)$/);
    let core = token;
    let suffix = '';
    if (trailingMatch) {
      // Only strip trailing ')' when parentheses are unbalanced
      const candidateSuffix = trailingMatch[1];
      if (!candidateSuffix.includes(')')) {
        core = token.slice(0, -candidateSuffix.length);
        suffix = candidateSuffix;
      }
    }
    if (!isLikelyBareSmilesToken(core)) return token;
    redactedCount += 1;
    return `[REDACTED_SMILES:${defaultMoleculeId}]${suffix}`;
  });

  return { redactedText: out, redactedCount, redacted: true };
}

export function buildRedactedMoleculeSummary(
  mol: MoleculeCandidate,
  knownMolecules: Array<{ id: string; smilesOrSeq?: string }>,
) {
  const scrub = (s: string) => redactSmilesForLlm(s, knownMolecules, mol.id).redactedText;
  return {
    id: mol.id,
    name: mol.name,
    projectId: mol.projectId,
    modality: mol.modality,
    stage: mol.stage,
    status: mol.status,
    smilesOrSeq: `[REDACTED_SMILES:${mol.id}]`,
    compositeScore: mol.compositeScore,
    ic50PredNm: mol.ic50PredNm,
    ic50WetNm: mol.ic50WetNm,
    scoreUncertainty: mol.scoreUncertainty,
    saScore: mol.saScore,
    feasibilityPct: mol.feasibilityPct,
    wetLabStatusLabel: mol.wetLabStatusLabel,
    modelVersion: mol.modelVersion,
    dataSnapshotId: mol.dataSnapshotId,
    scaffoldSummary: scrub(mol.scaffoldSummary),
    sarDeltaSummary: scrub(mol.sarDeltaSummary),
    anomalyFlags: mol.anomalyFlags.map(scrub),
    lockedSites: mol.modificationSites.filter((s) => s.locked).map((s) => s.label),
    admetHighlights: mol.admetTable.slice(0, 8).map((row) => ({
      endpoint: row.name,
      category: row.category,
      predicted: row.predictedValue,
      wetMeasured: row.wetValue,
      threshold: row.threshold,
      status: row.status,
    })),
    dryWetMetrics: mol.dryWetMetrics.map((m) => ({
      label: m.label,
      predicted: `${m.predicted} ${m.unit}`,
      wetMeasured: m.wetMeasured !== null ? `${m.wetMeasured} ${m.unit}` : '待回流',
    })),
  };
}

function toVerifiedCitation(doc: KnowledgeAssetRecord): CopilotVerifiedCitation {
  return {
    docId: doc.docId,
    title: doc.title,
    category: doc.category,
    uri: doc.uri,
    sha256Prefix: doc.sha256.slice(0, 12),
    excerpt: doc.excerpt,
    verified: true,
  };
}

export function validateGroundedCitations(
  rawCitedDocIds: unknown,
  summaryLines: string[],
  retrievedDocs: KnowledgeAssetRecord[],
): CopilotVerifiedCitation[] {
  const retrievedMap = new Map(retrievedDocs.map((doc) => [doc.docId, doc]));
  const orderedIds: string[] = [];
  const seen = new Set<string>();

  const registerIfRetrieved = (docId: string) => {
    const clean = docId.trim();
    if (!clean || seen.has(clean) || !retrievedMap.has(clean)) return;
    seen.add(clean);
    orderedIds.push(clean);
  };

  if (Array.isArray(rawCitedDocIds)) {
    for (const id of rawCitedDocIds) {
      if (typeof id === 'string') registerIfRetrieved(id);
    }
  }

  for (const line of summaryLines) {
    const matches = line.match(/DOC-[A-Z0-9-]+/g);
    if (matches) {
      for (const m of matches) registerIfRetrieved(m);
    }
  }

  // Ensure grounded citations always reflect verified retrieved evidence if model omitted explicit tags
  if (orderedIds.length === 0 && retrievedDocs.length > 0) {
    for (const doc of retrievedDocs.slice(0, 2)) {
      registerIfRetrieved(doc.docId);
    }
  }

  return orderedIds.map((id) => toVerifiedCitation(retrievedMap.get(id)!));
}

function normalizeTaskType(
  raw: unknown,
  fallback: CopilotDispatchDraft['taskType'],
): CopilotDispatchDraft['taskType'] {
  if (raw === '化学合成' || raw === '体外生化/细胞测定' || raw === '体内 PK/PD 与安全性') {
    return raw;
  }
  return fallback;
}

function normalizePriority(raw: unknown, fallback: '高' | '中'): '高' | '中' {
  return raw === '高' || raw === '中' ? raw : fallback;
}

export function buildGeminiGenerateConfig(model: string, systemInstruction: string) {
  const isGemini4 = /^gemini-4(?:-|$)/i.test(model.trim());
  return {
    systemInstruction,
    ...(isGemini4
      ? {
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        }
      : {
          temperature: 0.2,
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingBudget: 0 },
        }),
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summaryLines: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            '3 到 5 条简洁专业的中文科研研判结论，凡引用知识库依据必须在句尾标注真实存在的 [DOC-xxx] 编号。',
        },
        citedDocIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '本次结论引用的 KnowledgeOS 检索文档 docId 列表（仅限输入上下文中提供的 docId）。',
        },
        dispatchDraft: {
          type: Type.OBJECT,
          description: '仅当建议执行湿实验或 CRO 验证且当前角色非 QA 时返回。',
          properties: {
            recommended: { type: Type.BOOLEAN },
            taskType: { type: Type.STRING },
            croPartner: { type: Type.STRING },
            sampleAmountMg: { type: Type.NUMBER },
            concentrationGradient: { type: Type.STRING },
            controlGroup: { type: Type.STRING },
            priority: { type: Type.STRING },
            rationale: { type: Type.STRING },
          },
        },
      },
      required: ['summaryLines', 'citedDocIds'],
    },
  };
}

async function defaultGeminiGenerateContent(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
}): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const response = await ai.models.generateContent({
    model: params.model,
    contents: params.prompt,
    config: buildGeminiGenerateConfig(params.model, params.systemInstruction),
  });

  const text = response.text?.trim() ?? '';
  if (!text) {
    throw new Error('Gemini 返回了空响应');
  }
  return text;
}

function buildDeterministicSummary(params: {
  mode: CopilotWorkflowMode;
  focusMol: MoleculeCandidate;
  peerMol?: MoleculeCandidate;
  compared: Array<{
    id: string;
    compositeScore: number;
    ic50: number;
    saScore: number;
    anomalies: string[];
  }>;
  deviationResult?: {
    highDeviationCount?: number;
    pendingWetCount?: number;
    deviations?: Array<{
      metric: string;
      predicted: string;
      wetMeasured: string;
      summaryLabel: string;
    }>;
  };
  citations: CopilotVerifiedCitation[];
  dispatchDraft?: CopilotDispatchDraft;
  complianceStatus: {
    spaceId: string;
    frozen: boolean;
    freezeReason: string | null;
  };
  role: string;
}): string[] {
  const lines: string[] = [];
  const docTag =
    params.citations.length > 0 ? ` [${params.citations[0].docId}]` : '';

  if (params.mode === 'dmta_deviation' && params.deviationResult) {
    const highCnt = Number(params.deviationResult.highDeviationCount || 0);
    const pendingCnt = Number(params.deviationResult.pendingWetCount || 0);
    lines.push(
      `${params.focusMol.id} 共检出 ${highCnt} 项高偏差预警指标、${pendingCnt} 项待湿实验回流指标。${docTag}`,
    );
    for (const row of (params.deviationResult.deviations ?? []).slice(0, 5)) {
      lines.push(
        `${row.metric}：预测 ${row.predicted} vs 实测 ${row.wetMeasured}（${row.summaryLabel}）`,
      );
    }
  } else if (params.mode === 'fto_sop_verify') {
    lines.push(
      params.citations.length > 0
        ? `已在隔离空间 ${params.complianceStatus.spaceId} 内完成 ${params.citations.length} 份受控知识资产（${params.citations.map((c) => c.docId).join(', ')}）的句级哈希核验。`
        : `当前隔离空间 ${params.complianceStatus.spaceId} 暂未命中与 ${params.focusMol.id} 直接关联的受控文档。`,
    );
    if (params.focusMol.anomalyFlags.length > 0) {
      lines.push(
        `${params.focusMol.id} 重点关注风险项：${params.focusMol.anomalyFlags.join('；')}。${docTag}`,
      );
    }
  } else {
    for (const item of params.compared) {
      lines.push(
        `${item.id}：综合分 ${item.compositeScore.toFixed(1)}，IC50 ${item.ic50} nM，SA ${item.saScore}${
          item.anomalies.length > 0 ? `（预警：${item.anomalies[0]}）` : '（指标达标）'
        }`,
      );
    }
    if (params.citations.length > 0) {
      lines.push(
        `KnowledgeOS 已核验 ${params.citations.length} 份管线内受控证据：${params.citations
          .map((c) => `[${c.docId}] ${c.title}`)
          .join('；')}。`,
      );
    }
    if (params.dispatchDraft) {
      lines.push(
        `建议派发：${params.dispatchDraft.taskType} → ${params.dispatchDraft.croPartner}（${params.dispatchDraft.sampleAmountMg} mg，优先级：${params.dispatchDraft.priority}）。${params.dispatchDraft.rationale}${docTag}`,
      );
    } else if (params.role === 'QA 合规官') {
      lines.push('当前身份为 QA 合规官（只读 SoD 隔离），已按合规策略跳过 CRO 派单起草动作。');
    }
  }

  if (params.complianceStatus.frozen) {
    lines.push(
      `合规状态提醒：空间 ${params.complianceStatus.spaceId} 处于申报期只读冻结状态（原因：${params.complianceStatus.freezeReason || 'PCC/IND 核查窗口'}），写操作将触发 HTTP 409 阻断。`,
    );
  }

  return lines;
}

export async function runCopilotChat(params: {
  request: CopilotChatRequest;
  knowledgeGateway: KnowledgeGateway;
  molecules?: MoleculeCandidate[];
  env?: Record<string, string | undefined>;
  generateContentFn?: GeminiGenerateContentFn;
}): Promise<CopilotChatResponse> {
  const { request, knowledgeGateway } = params;
  const env = params.env ?? process.env;
  const moleculePool =
    Array.isArray(params.molecules) && params.molecules.length > 0
      ? params.molecules
      : INITIAL_MOLECULES;

  const mode: CopilotWorkflowMode =
    request.mode === 'full_cro_plan' ||
    request.mode === 'dmta_deviation' ||
    request.mode === 'fto_sop_verify' ||
    request.mode === 'custom'
      ? request.mode
      : 'custom';

  const focusMol =
    (request.moleculeId
      ? moleculePool.find((m) => m.id === request.moleculeId)
      : undefined) ??
    (request.projectId
      ? moleculePool.find((m) => m.projectId === request.projectId)
      : undefined) ??
    moleculePool[0];

  const resolvedProjectId =
    request.projectId && PROJECTS.some((p) => p.id === request.projectId)
      ? request.projectId
      : focusMol.projectId;

  const peerMol =
    request.peerMoleculeId && request.peerMoleculeId !== focusMol.id
      ? moleculePool.find(
          (m) => m.id === request.peerMoleculeId && m.projectId === resolvedProjectId,
        )
      : undefined;

  const compliance = knowledgeGateway.getSpaceComplianceStatus(resolvedProjectId);
  const spaceId = compliance.space.spaceId;
  const traceId = request.traceId?.trim() || undefined;
  const toolTraces: { toolName: string; auditEventId: string }[] = [];

  // 1. Grounded RAG: molecule evidence
  const evidenceRes = knowledgeGateway.invokeMcpTool({
    toolName: 'get_molecule_evidence',
    args: { moleculeId: focusMol.id, spaceId },
    actor: request.actor,
    role: request.role,
    molecules: moleculePool,
    traceId,
  });
  if (evidenceRes.status === 200 && typeof evidenceRes.body.auditEventId === 'string') {
    toolTraces.push({
      toolName: 'get_molecule_evidence',
      auditEventId: evidenceRes.body.auditEventId,
    });
  }

  // 2. Grounded RAG: dry-wet deviation
  const deviationRes = knowledgeGateway.invokeMcpTool({
    toolName: 'query_dmta_deviation',
    args: { moleculeId: focusMol.id, spaceId },
    actor: request.actor,
    role: request.role,
    molecules: moleculePool,
    traceId,
  });
  if (deviationRes.status === 200 && typeof deviationRes.body.auditEventId === 'string') {
    toolTraces.push({
      toolName: 'query_dmta_deviation',
      auditEventId: deviationRes.body.auditEventId,
    });
  }

  // 3. Grounded RAG: candidate comparison (get_molecule_diff)
  const compareIds = peerMol ? [focusMol.id, peerMol.id] : [focusMol.id];
  const compareRes = knowledgeGateway.invokeMcpTool({
    toolName: 'compare_candidates',
    args: { moleculeIds: compareIds, spaceId },
    actor: request.actor,
    role: request.role,
    molecules: moleculePool,
    traceId,
  });
  if (compareRes.status === 200 && typeof compareRes.body.auditEventId === 'string') {
    toolTraces.push({
      toolName: 'compare_candidates',
      auditEventId: compareRes.body.auditEventId,
    });
  }

  // 4. Grounded RAG: search_knowledge_docs (SOP / FTO / literature in isolated space)
  const rawPrompt = (request.prompt || '').trim();
  const effectivePrompt =
    rawPrompt ||
    (mode === 'dmta_deviation'
      ? `核查 ${focusMol.id} 的干湿实验偏差倍数，识别待补测与需回流重训项。`
      : mode === 'fto_sop_verify'
        ? `检索隔离空间 ${spaceId} 中与 ${focusMol.id} 相关的专利 FTO 与内部门控 SOP。`
        : peerMol
          ? `对比 ${focusMol.id} 与 ${peerMol.id}，结合专利 FTO 与毒理 SOP 生成下一轮 CRO 验证方案。`
          : `分析 ${focusMol.id} 的活性、ADMET 风险与知识库依据，并提出下一步实验建议。`);

  const ftoQuery =
    rawPrompt.length > 0 ? `${focusMol.id} ${rawPrompt}` : `${focusMol.id} hERG FTO SOP`;
  const ftoRes = knowledgeGateway.invokeMcpTool({
    toolName: 'verify_fto_and_sop',
    args: { moleculeId: focusMol.id, spaceId, query: ftoQuery },
    actor: request.actor,
    role: request.role,
    molecules: moleculePool,
    traceId,
  });
  if (ftoRes.status === 200 && typeof ftoRes.body.auditEventId === 'string') {
    toolTraces.push({
      toolName: 'verify_fto_and_sop',
      auditEventId: ftoRes.body.auditEventId,
    });
  }

  let retrievedDocs: KnowledgeAssetRecord[] = knowledgeGateway.searchKnowledge({
    spaceId,
    query: ftoQuery,
    moleculeId: focusMol.id,
    actor: request.actor,
  }).body.hits;

  if (retrievedDocs.length === 0) {
    retrievedDocs = knowledgeGateway.searchKnowledge({
      spaceId,
      query: '',
      moleculeId: focusMol.id,
      actor: request.actor,
    }).body.hits;
  }
  retrievedDocs = retrievedDocs.slice(0, 4);

  // 5. Optional CRO dispatch baseline (respecting QA SoD read-only boundary)
  let baselineDraft: CopilotDispatchDraft | undefined;
  const shouldConsiderDispatch =
    request.role !== 'QA 合规官' &&
    (mode === 'full_cro_plan' ||
      mode === 'custom' ||
      /cro|派单|实验|验证|合成|方案|补测/i.test(effectivePrompt));

  if (shouldConsiderDispatch) {
    const draftRes = knowledgeGateway.invokeMcpTool({
      toolName: 'draft_cro_dispatch',
      args: { moleculeId: focusMol.id, spaceId },
      actor: request.actor,
      role: request.role,
      molecules: moleculePool,
      traceId,
    });
    if (draftRes.status === 200 && draftRes.body.result) {
      if (typeof draftRes.body.auditEventId === 'string') {
        toolTraces.push({
          toolName: 'draft_cro_dispatch',
          auditEventId: draftRes.body.auditEventId,
        });
      }
      const d = draftRes.body.result as Record<string, unknown>;
      baselineDraft = {
        moleculeIds: Array.isArray(d.moleculeIds)
          ? d.moleculeIds.filter((x): x is string => typeof x === 'string')
          : [focusMol.id],
        taskType: normalizeTaskType(d.taskType, '体内 PK/PD 与安全性'),
        croPartner: String(d.croPartner || '药明康德 DMPK/毒理平台'),
        sampleAmountMg: Number(d.sampleAmountMg) || 25,
        concentrationGradient: String(
          d.concentrationGradient || '10 点 3 倍梯度 (0.1 nM – 10 μM, n=3)',
        ),
        controlGroup: String(d.controlGroup || '标准阳性对照 + DMSO'),
        priority: normalizePriority(d.priority, '高'),
        rationale: String(d.rationale || ''),
      };
    }
  }

  // 6. Security Redaction: strip ALL raw SMILES from prompt & grounded context before LLM call
  const knownMolPairs = moleculePool.map((m) => ({ id: m.id, smilesOrSeq: m.smilesOrSeq }));
  const redactedPrompt = redactSmilesForLlm(effectivePrompt, knownMolPairs, focusMol.id).redactedText;
  const redactedFocus = buildRedactedMoleculeSummary(focusMol, knownMolPairs);
  const redactedPeer = peerMol ? buildRedactedMoleculeSummary(peerMol, knownMolPairs) : null;
  const redactedDocs = retrievedDocs.map((doc) => ({
    docId: doc.docId,
    title: doc.title,
    category: doc.category,
    uri: doc.uri,
    excerpt: redactSmilesForLlm(doc.excerpt, knownMolPairs, focusMol.id).redactedText,
    fullText: redactSmilesForLlm(doc.fullText, knownMolPairs, focusMol.id).redactedText.slice(0, 600),
  }));

  const targetModel = (env.GEMINI_COPILOT_MODEL || '').trim() || DEFAULT_COPILOT_MODEL;
  const rawApiKey = (env.GEMINI_API_KEY || '').trim();
  const hasUsableApiKey = Boolean(rawApiKey && rawApiKey !== 'MY_GEMINI_API_KEY');
  const isVpcOrConfidential =
    compliance.llmChannelPolicy === 'PRIVATE_VPC_ONLY' ||
    compliance.ipClassification === 'CONFIDENTIAL_IP';
  const allowGeminiDemo =
    String(env.COPILOT_ALLOW_GEMINI_DEMO || '').trim().toLowerCase() === 'true';

  const comparedItems =
    ((compareRes.body.result as { compared?: Array<{
      id: string;
      compositeScore: number;
      ic50: number;
      saScore: number;
      anomalies: string[];
    }> })?.compared) ?? [];
  const deviationResult = deviationRes.body.result as
    | {
        highDeviationCount?: number;
        pendingWetCount?: number;
        deviations?: Array<{
          metric: string;
          predicted: string;
          wetMeasured: string;
          summaryLabel: string;
        }>;
      }
    | undefined;

  let engine: 'gemini' | 'deterministic-fallback' = 'deterministic-fallback';
  let modelUsed = 'deterministic-local-v1';
  let fallbackReason: string | undefined;
  let summaryLines: string[] = [];
  let verifiedCitations: CopilotVerifiedCitation[] = [];
  let finalDispatchDraft: CopilotDispatchDraft | undefined = baselineDraft;

  if (isVpcOrConfidential && !allowGeminiDemo) {
    fallbackReason =
      '当前空间受 PRIVATE_VPC_ONLY / CONFIDENTIAL_IP 策略保护，未开启 COPILOT_ALLOW_GEMINI_DEMO=true，已自动降级为本地确定性副驾引擎。';
  } else if (!hasUsableApiKey) {
    fallbackReason = '服务端未配置 GEMINI_API_KEY，已自动降级为本地确定性副驾引擎。';
  } else {
    const systemInstruction = [
      '你是灵犀药枢-NexPharma 的双脑科研副驾，服务于创新药发现团队。',
      '所有原始 SMILES 化学结构已在服务端脱敏为 [REDACTED_SMILES:<moleculeId>]，你绝不可编造或反推 SMILES。',
      '必须严格基于输入的真实分子实验/计算证据、合规冻结状态与 KnowledgeOS 受控文档作答。',
      '每条关键科学结论中若引用知识库证据，必须在句尾标注输入中真实存在的 [DOC-xxx] 编号；绝不可虚构不存在的文档编号。',
      '如果当前角色为 QA 合规官，禁止生成派单建议（dispatchDraft.recommended 必须为 false）。',
      '如果空间已处于 frozen=true 申报期冻结状态，必须在结论中明确提醒只读冻结约束。',
      '请仅返回符合 responseSchema 的 JSON。',
      '严格输出紧凑 JSON，禁止多余空白或重复字符，单条 summaryLines 不超过 120 字。',
    ].join('\n');

    const groundedPayload = {
      userRequest: redactedPrompt,
      workflowMode: mode,
      scientist: { actor: request.actor, role: request.role },
      pipelineCompliance: {
        spaceId,
        pipelineCode: compliance.space.pipelineCode,
        indication: compliance.space.indication,
        rdStage: compliance.space.rdStage,
        frozen: compliance.frozen,
        freezeReason: compliance.freezeReason,
        ipClassification: compliance.ipClassification,
        llmChannelPolicy: compliance.llmChannelPolicy,
      },
      targetMolecule: redactedFocus,
      peerMolecule: redactedPeer,
      dryWetDeviation: deviationResult ?? null,
      knowledgeDocs: redactedDocs,
      baselineCroDraft: baselineDraft ?? null,
    };

    const llmPrompt = `请基于以下已完成 SMILES 脱敏的真实科研证据与受控知识文档，生成结构化中文科研研判 JSON：\n${JSON.stringify(groundedPayload, null, 2)}`;

    try {
      const invokeGemini = params.generateContentFn ?? defaultGeminiGenerateContent;
      const fallbackModel =
        (env.GEMINI_COPILOT_FALLBACK_MODEL || '').trim() ||
        (targetModel === DEFAULT_FALLBACK_COPILOT_MODEL
          ? DEFAULT_COPILOT_MODEL
          : DEFAULT_FALLBACK_COPILOT_MODEL);

      let activeModel = targetModel;
      let rawJson: string;
      try {
        rawJson = await invokeGemini({
          apiKey: rawApiKey,
          model: activeModel,
          systemInstruction,
          prompt: llmPrompt,
        });
      } catch (primaryErr) {
        const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const isNotFound = /\b404\b|NOT_FOUND|no longer available/i.test(primaryMsg);
        if (isNotFound && fallbackModel && fallbackModel !== activeModel) {
          activeModel = fallbackModel;
          rawJson = await invokeGemini({
            apiKey: rawApiKey,
            model: activeModel,
            systemInstruction,
            prompt: llmPrompt,
          });
        } else {
          throw primaryErr;
        }
      }

      const parsed = JSON.parse(rawJson) as {
        summaryLines?: unknown;
        citedDocIds?: unknown;
        dispatchDraft?: {
          recommended?: boolean;
          taskType?: unknown;
          croPartner?: unknown;
          sampleAmountMg?: unknown;
          concentrationGradient?: unknown;
          controlGroup?: unknown;
          priority?: unknown;
          rationale?: unknown;
        };
      };

      const rawLines = Array.isArray(parsed.summaryLines)
        ? parsed.summaryLines
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((line) => redactSmilesForLlm(line.trim(), knownMolPairs, focusMol.id).redactedText)
            .slice(0, 6)
        : [];

      if (rawLines.length === 0) {
        throw new Error('Gemini 响应缺少有效的 summaryLines');
      }

      engine = 'gemini';
      modelUsed = activeModel;
      summaryLines = rawLines;
      verifiedCitations = validateGroundedCitations(parsed.citedDocIds, rawLines, retrievedDocs);

      if (request.role === 'QA 合规官') {
        finalDispatchDraft = undefined;
      } else if (parsed.dispatchDraft?.recommended && baselineDraft) {
        const d = parsed.dispatchDraft;
        const mg = Number(d.sampleAmountMg);
        finalDispatchDraft = {
          moleculeIds: baselineDraft.moleculeIds,
          taskType: normalizeTaskType(d.taskType, baselineDraft.taskType),
          croPartner:
            typeof d.croPartner === 'string' && d.croPartner.trim()
              ? d.croPartner.trim().slice(0, 80)
              : baselineDraft.croPartner,
          sampleAmountMg: Number.isFinite(mg) && mg > 0 && mg <= 5000 ? Math.round(mg) : baselineDraft.sampleAmountMg,
          concentrationGradient:
            typeof d.concentrationGradient === 'string' && d.concentrationGradient.trim()
              ? d.concentrationGradient.trim().slice(0, 120)
              : baselineDraft.concentrationGradient,
          controlGroup:
            typeof d.controlGroup === 'string' && d.controlGroup.trim()
              ? d.controlGroup.trim().slice(0, 120)
              : baselineDraft.controlGroup,
          priority: normalizePriority(d.priority, baselineDraft.priority),
          rationale:
            typeof d.rationale === 'string' && d.rationale.trim()
              ? redactSmilesForLlm(d.rationale.trim(), knownMolPairs, focusMol.id).redactedText.slice(0, 240)
              : baselineDraft.rationale,
          sourceLabel: `Gemini (${activeModel}) 科研副驾已预填`,
        };
      } else if (mode === 'full_cro_plan' && baselineDraft) {
        finalDispatchDraft = {
          ...baselineDraft,
          sourceLabel: `Gemini (${activeModel}) 科研副驾已预填`,
        };
      } else if (!parsed.dispatchDraft?.recommended && mode !== 'full_cro_plan') {
        finalDispatchDraft = undefined;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '未知上游错误';
      fallbackReason = `Gemini (${targetModel}) 调用异常，已自动降级为确定性副驾引擎：${msg.slice(0, 120)}`;
    }
  }

  if (engine === 'deterministic-fallback') {
    verifiedCitations = retrievedDocs.slice(0, 2).map(toVerifiedCitation);
    summaryLines = buildDeterministicSummary({
      mode,
      focusMol,
      peerMol,
      compared: comparedItems,
      deviationResult,
      citations: verifiedCitations,
      dispatchDraft: finalDispatchDraft,
      complianceStatus: {
        spaceId,
        frozen: compliance.frozen,
        freezeReason: compliance.freezeReason,
      },
      role: request.role,
    });
    if (finalDispatchDraft) {
      finalDispatchDraft = {
        ...finalDispatchDraft,
        sourceLabel: '双脑副驾（确定性引擎）已预填',
      };
    }
  }

  const audit = knowledgeGateway.recordCopilotInferenceAudit({
    spaceIdOrProjectId: spaceId,
    actor: request.actor,
    role: request.role,
    moleculeId: focusMol.id,
    engine,
    model: modelUsed,
    redacted: true,
    citationIds: verifiedCitations.map((c) => c.docId),
    fallbackReason,
    traceId,
  });

  const moleculeIds = Array.from(
    new Set(peerMol ? [focusMol.id, peerMol.id] : [focusMol.id]),
  );

  return {
    ok: true,
    engine,
    model: modelUsed,
    redacted: true,
    ...(fallbackReason ? { fallbackReason } : {}),
    spaceId,
    projectId: resolvedProjectId,
    moleculeIds,
    summaryLines,
    citations: verifiedCitations,
    toolTraces,
    ...(finalDispatchDraft ? { dispatchDraft: finalDispatchDraft } : {}),
    auditEventId: audit.eventId,
    traceId: audit.v21Trace.trace_id,
    complianceStatus: {
      frozen: compliance.frozen,
      freezeReason: compliance.freezeReason,
      ipClassification: compliance.ipClassification,
      llmChannelPolicy: compliance.llmChannelPolicy,
    },
  };
}
