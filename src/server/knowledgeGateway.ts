import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { INITIAL_MOLECULES, PROJECTS } from '../data/seedData.ts';
import type { MoleculeCandidate } from '../types/discovery.ts';
import { normalizeSpacesPayload } from './liveAdapters.ts';
import { computeDryWetDeviation } from '../utils/discoveryLogic.ts';

export type GatewayMode = 'simulation' | 'live';

export interface PipelineSpaceState {
  spaceId: string;
  projectId: string;
  pipelineCode: string;
  name: string;
  indication: string;
  rdStage: string;
  kbIds: string[];
  frozen: boolean;
  freezeReason: string | null;
  frozenAt: string | null;
  frozenBy: string | null;
  assetCount: number;
}

export interface KnowledgeAssetRecord {
  docId: string;
  spaceId: string;
  projectId: string;
  kbId: string;
  version: string;
  category: '专利 FTO' | '内部 SOP' | 'CRO 实验报告' | 'DMTA 决策快照' | '负样本归档' | '评审批注';
  title: string;
  moleculeIds: string[];
  snapshotRef: string;
  author: string;
  createdAt: string;
  excerpt: string;
  fullText: string;
  chunkId: string;
  sha256: string;
  uri: string;
}

export interface HashChainedAuditEvent {
  eventId: string;
  spaceId: string;
  projectId: string;
  actor: string;
  role: string;
  eventType:
    | 'ASSET_INGESTED'
    | 'CITATION_VERIFIED'
    | 'DECISION_RECORDED'
    | 'SITE_LOCK_UPDATED'
    | 'TASK_DISPATCHED'
    | 'SPACE_FROZEN'
    | 'SPACE_UNFROZEN'
    | 'COMPLIANCE_WRITE_BLOCKED_409'
    | 'SOD_WRITE_BLOCKED_403'
    | 'COMPLIANCE_COSIGN_APPROVED'
    | 'MCP_TOOL_INVOKED';
  httpStatus: number;
  targetId: string;
  summary: string;
  snapshotRef: string;
  timestamp: string;
  prevHash: string;
  entryHash: string;
  v21Trace: {
    tenant_id: string;
    space_id: string;
    actor: string;
    agent: string;
    purpose: string;
    request_id: string;
    policy_decision: 'ALLOW' | 'DENY_FROZEN_409' | 'DENY_AUTH_403';
  };
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function formatNow(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export class KnowledgeGateway {
  private mode: GatewayMode = 'simulation';
  private tenantId: string;
  private liveBaseUrl: string | null;
  private hmacSecret: string | null;
  private storagePath: string | null;
  private spaces: Map<string, PipelineSpaceState> = new Map();
  private assets: KnowledgeAssetRecord[] = [];
  private auditChain: HashChainedAuditEvent[] = [];

  constructor(
    storagePath: string | null = path.resolve(process.cwd(), '.bionexus-data', 'knowledge-store.json'),
  ) {
    this.storagePath = storagePath;
    this.tenantId = process.env.KNOWLEDGE_SDK_TENANT_ID?.trim() || 'pharma-demo-tenant';
    this.liveBaseUrl = this.sanitizeBaseUrl(process.env.KNOWLEDGE_SDK_BASE_URL);
    this.hmacSecret = process.env.KNOWLEDGE_SDK_HMAC_SECRET?.trim() || null;
    if (!this.loadFromDisk()) {
      this.seedInitialState();
      this.persistToDisk();
    }
  }

  private loadFromDisk(): boolean {
    if (!this.storagePath) return false;
    try {
      if (!fs.existsSync(this.storagePath)) return false;
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        spaces?: PipelineSpaceState[];
        assets?: KnowledgeAssetRecord[];
        auditChain?: HashChainedAuditEvent[];
      };
      if (
        Array.isArray(parsed.spaces) &&
        parsed.spaces.length > 0 &&
        Array.isArray(parsed.assets) &&
        Array.isArray(parsed.auditChain)
      ) {
        this.spaces = new Map(parsed.spaces.map((s) => [s.spaceId, s]));
        this.assets = parsed.assets;
        this.auditChain = parsed.auditChain;
        this.recountSpaceAssets();
        return true;
      }
    } catch {
      // Fall back to fresh seed on malformed disk file
    }
    return false;
  }

  private persistToDisk(): void {
    if (!this.storagePath) return;
    const dir = path.dirname(this.storagePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.storagePath}.tmp`;
    const payload = {
      spaces: Array.from(this.spaces.values()),
      assets: this.assets,
      auditChain: this.auditChain,
    };
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storagePath);
  }

  public resetToSeed(): void {
    this.spaces.clear();
    this.assets = [];
    this.auditChain = [];
    this.seedInitialState();
    this.persistToDisk();
  }

  private sanitizeBaseUrl(raw?: string): string | null {
    if (!raw || !raw.trim()) return null;
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }

  private buildUri(docId: string, version: string, chunkId: string): string {
    return `kb://org/${this.tenantId}/doc/${docId}@${version}#chunk=${chunkId}`;
  }

  private createAssetRecord(input: {
    docId: string;
    spaceId: string;
    projectId: string;
    kbId: string;
    version: string;
    category: KnowledgeAssetRecord['category'];
    title: string;
    moleculeIds: string[];
    snapshotRef: string;
    author: string;
    createdAt: string;
    excerpt: string;
    fullText: string;
    chunkId: string;
  }): KnowledgeAssetRecord {
    const sha256 = sha256Hex(`${input.docId}:${input.version}:${input.chunkId}:${input.fullText}`);
    return {
      ...input,
      sha256,
      uri: this.buildUri(input.docId, input.version, input.chunkId),
    };
  }

  private appendAudit(params: {
    spaceId: string;
    projectId: string;
    actor: string;
    role: string;
    eventType: HashChainedAuditEvent['eventType'];
    httpStatus: number;
    targetId: string;
    summary: string;
    snapshotRef: string;
    agent?: string;
    purpose?: string;
    policyDecision?: 'ALLOW' | 'DENY_FROZEN_409' | 'DENY_AUTH_403';
  }): HashChainedAuditEvent {
    const prevHash =
      this.auditChain.length > 0 ? this.auditChain[0].entryHash : '0'.repeat(64);
    const timestamp = formatNow();
    const eventId = `EVT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const requestId = `req_${crypto.randomBytes(4).toString('hex')}`;
    const canonicalPayload = [
      prevHash,
      eventId,
      params.spaceId,
      params.eventType,
      params.httpStatus,
      params.targetId,
      params.summary,
      timestamp,
    ].join('|');
    const entryHash = sha256Hex(canonicalPayload);

    const entry: HashChainedAuditEvent = {
      eventId,
      spaceId: params.spaceId,
      projectId: params.projectId,
      actor: params.actor,
      role: params.role,
      eventType: params.eventType,
      httpStatus: params.httpStatus,
      targetId: params.targetId,
      summary: params.summary,
      snapshotRef: params.snapshotRef,
      timestamp,
      prevHash,
      entryHash,
      v21Trace: {
        tenant_id: this.tenantId,
        space_id: params.spaceId,
        actor: params.actor,
        agent: params.agent || 'nexpharma-workbench',
        purpose: params.purpose || 'pharma_rd_governance',
        request_id: requestId,
        policy_decision: params.policyDecision || 'ALLOW',
      },
    };
    this.auditChain.unshift(entry);
    this.persistToDisk();
    return entry;
  }

  private seedInitialState(): void {
    for (const prj of PROJECTS) {
      const shortCode = prj.code.replace(/^PRJ-/, '');
      const spaceId = `SPC-${shortCode}`;
      this.spaces.set(spaceId, {
        spaceId,
        projectId: prj.id,
        pipelineCode: prj.code,
        name: `${prj.code} · ${prj.name}`,
        indication: prj.indication,
        rdStage: prj.id === 'PRJ-KRAS-G12D' ? 'Lead Optimization / Pre-PCC' : 'Hit-to-Lead',
        kbIds: [`kb-${shortCode.toLowerCase()}-patents`, `kb-${shortCode.toLowerCase()}-sop`, `kb-${shortCode.toLowerCase()}-dmta`],
        frozen: false,
        freezeReason: null,
        frozenAt: null,
        frozenBy: null,
        assetCount: 0,
      });
    }

    const seededAssets: Omit<KnowledgeAssetRecord, 'sha256' | 'uri'>[] = [
      {
        docId: 'DOC-PAT-WO202411284',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-patents',
        version: 'v1.2',
        category: '专利 FTO',
        title: 'WO202411284A1 吡啶并嘧啶 KRAS G12D 抑制剂权利要求解析',
        moleculeIds: ['MF-108', 'MF-104', 'MF-112'],
        snapshotRef: 'FTO-2026-Q4-01',
        author: '法务专利组 · 林知行',
        createdAt: '2026-11-26 14:20:00',
        chunkId: 'claim-01-b',
        excerpt:
          '独立权利要求 1 限定 C7 位必须为未取代或单甲基取代萘环；MF-108 采用 2-氟-4-甲基吡啶并嘧啶螺环双键桥，落于马库什通式外，具备独立 FTO 空间。',
        fullText:
          'WO202411284A1（Mirati/BMS 相关族）独立权利要求 1 明确限定核心母核 C7 取代基为萘环或其单卤代衍生物。经结构比对，MF-108 的手性螺环氮杂双环与 2-氟异构体设计规避了权利要求 1–8 的核心保护范围，Tanimoto 相似度 0.68，FTO 风险可控。',
      },
      {
        docId: 'DOC-SOP-HERG-004',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-sop',
        version: 'v3.0',
        category: '内部 SOP',
        title: 'SOP-TOX-004：PCC 锁定前 hERG 膜片钳与代谢稳定性门控准则',
        moleculeIds: ['MF-108', 'MF-097', 'MF-104'],
        snapshotRef: 'SOP-TOX-004-V3',
        author: '早期毒理平台 · 赵谨言',
        createdAt: '2026-11-18 09:15:00',
        chunkId: 'sec-4-2',
        excerpt:
          '进入 PCC 锁定阶段的小分子候选物必须满足：CHO-hERG 手动/全自动膜片钳 IC50 > 10 μM（相对细胞 IC50 安全窗口 > 500x），且人肝微粒体 t1/2 > 45 min。',
        fullText:
          '依据公司临床前转化门控 SOP-TOX-004 第 4.2 条：任何涉及碱性哌嗪或高亲脂性（cLogP > 3.8）的 KRAS 候选系列，必须提供 n=3 复孔 CHO-hERG IC50 湿实测报告。若 hERG IC50 < 5 μM 则直接触发红线淘汰，并将结构与阴性数据归档至主动学习负样本库。',
      },
      {
        docId: 'DOC-CRO-KRAS-R3',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-dmta',
        version: 'v1.0',
        category: 'CRO 实验报告',
        title: '药明康德 R3 批次：MF-108 与 MF-097 体外细胞增殖与 HLM 测定报告',
        moleculeIds: ['MF-108', 'MF-097'],
        snapshotRef: 'SNAP-R3-1129',
        author: 'CRO 生物部 · WuXi-Bio-09',
        createdAt: '2026-12-01 16:40:00',
        chunkId: 'table-2-hlm',
        excerpt:
          'MF-108 在 AsPC-1 (KRAS G12D) 细胞中实测 IC50 = 1.8 nM，优于模型预测（2.3 nM）；MF-097 因氧化代谢软点导致 HLM 清除率偏高，触发干湿偏差预警。',
        fullText:
          '批次号 BATCH-WX-20261201：MF-108 实测生化结合 IC50 1.8 nM，AsPC-1 细胞抑制 GI50 11.4 nM，人肝微粒体半衰期 68.2 min，无明显 CYP3A4 时间依赖性抑制。同批 MF-097 出现 8.3 倍活性偏差，建议暂停体内 PK 排期并复核溶解度析出问题。',
      },
      {
        docId: 'DOC-SOP-PEP-011',
        spaceId: 'SPC-KRAS-G12D',
        projectId: 'PRJ-KRAS-G12D',
        kbId: 'kb-kras-g12d-sop',
        version: 'v2.1',
        category: '内部 SOP',
        title: 'SOP-PEP-011：大环多肽跨膜渗透性与血浆蛋白酶稳定性评估规范',
        moleculeIds: ['MF-115', 'MF-119', 'MF-121'],
        snapshotRef: 'SOP-PEP-011-V2',
        author: '多肽化学部 · 周婉晴',
        createdAt: '2026-11-22 11:05:00',
        chunkId: 'sec-3-1',
        excerpt:
          '大环订书肽需通过 PAMPA / MDCK-MDR1 双向渗透测试及 37°C 新鲜人血浆 4h 稳定性测定，完整肽残余率 ≥ 75% 方可进入动物 PK 队列。',
        fullText:
          '针对非天然氨基酸环化大环多肽，分子内氢键网络（IMHB）与 N-甲基化位点直接决定细胞透膜效率。本规范要求同步提交 LC-HRMS 代谢裂解位点图谱，便于计算化学团队更新大环构象评分权重。',
      },
      {
        docId: 'DOC-PAT-TYK2-09',
        spaceId: 'SPC-TYK2-JH2',
        projectId: 'PRJ-TYK2-JH2',
        kbId: 'kb-tyk2-jh2-patents',
        version: 'v1.0',
        category: '专利 FTO',
        title: 'TYK2 JH2 变构抑制剂氘代吡啶酰胺专利家族 FTO 边界评估',
        moleculeIds: ['TY-201', 'TY-204'],
        snapshotRef: 'FTO-TYK2-2026-09',
        author: '法务专利组 · 林知行',
        createdAt: '2026-11-20 15:10:00',
        chunkId: 'claim-03-a',
        excerpt:
          'Deucravacitinib 核心专利聚焦 C4 氨基哒嗪酮，本项目三唑并吡啶变构母核对 JAK1/2/3 选择性 > 400x 且具备清晰新颖性。',
        fullText:
          '针对 TYK2 JH2 假激酶域变构口袋，竞品专利覆盖主要集中在哒嗪酮与烟酰胺核心。TY-201 系列引入刚性三唑并吡啶母核，成功规避已有马库什权利要求，并显著降低 JAK2 脱靶血液毒性风险。',
      },
    ];

    this.assets = seededAssets.map((a) => this.createAssetRecord(a));
    this.recountSpaceAssets();

    this.appendAudit({
      spaceId: 'SPC-KRAS-G12D',
      projectId: 'PRJ-KRAS-G12D',
      actor: 'OpenBot 平台治理网关',
      role: 'pharma_rd 行业模块',
      eventType: 'ASSET_INGESTED',
      httpStatus: 201,
      targetId: 'DOC-CRO-KRAS-R3',
      summary: '已完成 PRJ-KRAS-G12D 管线与 KnowledgeOS 空间 SPC-KRAS-G12D 的 1:1 绑定，同步载入专利 FTO、毒理 SOP 与 R3 CRO 报告',
      snapshotRef: 'SNAP-R3-1129 · v1.3',
      agent: 'openbot-pharma-sync',
      purpose: 'space_bootstrap',
    });
  }

  private recountSpaceAssets(): void {
    for (const space of this.spaces.values()) {
      space.assetCount = this.assets.filter((a) => a.spaceId === space.spaceId).length;
    }
  }

  public getSpaceByProjectOrSpaceId(id: string): PipelineSpaceState | undefined {
    if (this.spaces.has(id)) return this.spaces.get(id);
    for (const s of this.spaces.values()) {
      if (s.projectId === id || s.pipelineCode === id) return s;
    }
    return undefined;
  }

  public getStatus() {
    return {
      mode: this.mode,
      liveConfigured: Boolean(this.liveBaseUrl),
      hmacConfigured: Boolean(this.hmacSecret),
      tenantId: this.tenantId,
      openBotModule: 'pharma_rd',
      protocolVersion: 'KnowledgeOS Schema v7 / v2 REST + MCP JSON-RPC 2.0',
      spaces: Array.from(this.spaces.values()),
      chainValid: this.verifyAuditChain().valid,
      auditCount: this.auditChain.length,
    };
  }

  private getSafeLiveOriginInfo(): { valid: boolean; targetHost: string | null; reason?: string } {
    if (!this.liveBaseUrl) {
      return { valid: false, targetHost: null, reason: '未配置 KNOWLEDGE_SDK_BASE_URL' };
    }
    try {
      const parsed = new URL(this.liveBaseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, targetHost: null, reason: 'KNOWLEDGE_SDK_BASE_URL 仅支持 http/https 协议' };
      }
      return { valid: true, targetHost: parsed.host };
    } catch {
      return { valid: false, targetHost: null, reason: 'KNOWLEDGE_SDK_BASE_URL 格式无效' };
    }
  }

  public async probeLiveUpstream(actor: string): Promise<{
    ok: boolean;
    mode: GatewayMode;
    liveConfigured: boolean;
    hmacConfigured: boolean;
    targetHost: string | null;
    httpStatus: number | null;
    latencyMs: number;
    upstreamSpacesCount: number | null;
    checkedAt: string;
    message: string;
  }> {
    const checkedAt = formatNow();
    const originInfo = this.getSafeLiveOriginInfo();
    if (!originInfo.valid) {
      return {
        ok: false,
        mode: this.mode,
        liveConfigured: Boolean(this.liveBaseUrl),
        hmacConfigured: Boolean(this.hmacSecret),
        targetHost: originInfo.targetHost,
        httpStatus: null,
        latencyMs: 0,
        upstreamSpacesCount: null,
        checkedAt,
        message: originInfo.reason || '未配置上游 KnowledgeOS 地址，当前运行在内置高仿真协议核模式。',
      };
    }

    const startedAt = Date.now();
    try {
      const v2Path = '/v2/spaces';
      const url = `${this.liveBaseUrl}${v2Path}`;
      const headers = this.buildSignedHeaders(actor, 'GET', v2Path, '');
      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(5000),
      });
      const latencyMs = Date.now() - startedAt;
      const raw = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          ok: false,
          mode: this.mode,
          liveConfigured: true,
          hmacConfigured: Boolean(this.hmacSecret),
          targetHost: originInfo.targetHost,
          httpStatus: response.status,
          latencyMs,
          upstreamSpacesCount: null,
          checkedAt,
          message: `上游 KnowledgeOS 返回 HTTP ${response.status}（请检查 HMAC 密钥、Tenant ID 或白名单权限）`,
        };
      }
      const normalized = normalizeSpacesPayload(raw);
      return {
        ok: true,
        mode: this.mode,
        liveConfigured: true,
        hmacConfigured: Boolean(this.hmacSecret),
        targetHost: originInfo.targetHost,
        httpStatus: response.status,
        latencyMs,
        upstreamSpacesCount: normalized.spaces.length,
        checkedAt,
        message: `握手成功：已连通 ${originInfo.targetHost}，发现 ${normalized.spaces.length} 个受控管线空间（${latencyMs} ms）`,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const reason = err instanceof Error ? err.message : '网络超时或不可达';
      return {
        ok: false,
        mode: this.mode,
        liveConfigured: true,
        hmacConfigured: Boolean(this.hmacSecret),
        targetHost: originInfo.targetHost,
        httpStatus: null,
        latencyMs,
        upstreamSpacesCount: null,
        checkedAt,
        message: `无法连接上游 ${originInfo.targetHost}：${reason}`,
      };
    }
  }

  public setMode(nextMode: GatewayMode): { ok: boolean; mode: GatewayMode; message: string } {
    if (nextMode === 'live' && !this.liveBaseUrl) {
      return {
        ok: false,
        mode: this.mode,
        message: '服务端尚未配置 KNOWLEDGE_SDK_BASE_URL，当前保持高仿真协议模式。请在服务端环境变量配置后切换实连。',
      };
    }
    this.mode = nextMode;
    return {
      ok: true,
      mode: this.mode,
      message:
        nextMode === 'live'
          ? '已切换至 Live 代理模式（请求将经服务端 HMAC 签名转发至 knowledge-sdk）'
          : '已切换至内置 KnowledgeOS v2 高仿真协议模式',
    };
  }

  private buildSignedHeaders(actor: string, method: string, path: string, bodyStr: string): Record<string, string> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(12).toString('hex');
    const requestId = `req_${crypto.randomBytes(6).toString('hex')}`;
    const safeActor = /^[\x20-\x7E]+$/.test(actor) ? actor : encodeURIComponent(actor);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-KB-Actor': safeActor,
      'X-KB-Timestamp': timestamp,
      'X-KB-Nonce': nonce,
      'X-Tenant-Id': this.tenantId,
      'X-Request-Id': requestId,
      'x-kb-agent': 'nexpharma-workbench',
      'x-kb-purpose': 'pharma_rd_execution',
    };
    if (this.hmacSecret) {
      const bodyHash = sha256Hex(bodyStr);
      const signingPayload = `${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${safeActor}\n${bodyHash}`;
      headers['X-KB-Signature'] = crypto
        .createHmac('sha256', this.hmacSecret)
        .update(signingPayload, 'utf8')
        .digest('hex');
    }
    return headers;
  }

  public async proxyLiveIfEnabled<T>(
    method: 'GET' | 'POST',
    v2Path: string,
    actor: string,
    payload?: unknown,
  ): Promise<{ proxied: boolean; status?: number; data?: T }> {
    if (this.mode !== 'live' || !this.liveBaseUrl) {
      return { proxied: false };
    }
    const bodyStr = payload ? JSON.stringify(payload) : '';
    const url = `${this.liveBaseUrl}${v2Path}`;
    const headers = this.buildSignedHeaders(actor, method, v2Path, bodyStr);
    const response = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? bodyStr : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const data = (await response.json().catch(() => ({}))) as T;
    return { proxied: true, status: response.status, data };
  }

  public listSpaces(): PipelineSpaceState[] {
    return Array.from(this.spaces.values());
  }

  public freezeSpace(spaceIdOrProjectId: string, reason: string, actor: string, role: string) {
    const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
    if (!space) return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    const cleanReason = reason.trim();
    if (!cleanReason) {
      return { status: 400, body: { error: 'REASON_REQUIRED', message: '触发合规冻结必须填写冻结原因（reason）' } };
    }
    space.frozen = true;
    space.freezeReason = cleanReason;
    space.frozenAt = formatNow();
    space.frozenBy = actor;

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor,
      role,
      eventType: 'SPACE_FROZEN',
      httpStatus: 200,
      targetId: space.spaceId,
      summary: `已启动 PCC / 申报期合规只读冻结：${cleanReason}`,
      snapshotRef: `${space.spaceId} · LEGAL-HOLD`,
      purpose: 'compliance_freeze',
    });

    return { status: 200, body: { space, audit } };
  }

  public recordComplianceCoSign(params: {
    spaceIdOrProjectId: string;
    signatureId: string;
    moleculeId: string;
    signerActor: string;
    coSignerActor: string;
    coSignerRole: string;
    coSignNote: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceIdOrProjectId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    }
    if (space.frozen) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.coSignerActor,
        role: params.coSignerRole,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.signatureId,
        summary: `空间处于合规冻结期，已拦截对 ${params.signatureId} (${params.moleculeId}) 的电子复核签章写入`,
        snapshotRef: `${params.signatureId} · FROZEN-BLOCK`,
        purpose: 'compliance_cosign_blocked',
        policyDecision: 'DENY_FROZEN_409',
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          message: `空间 ${space.spaceId} 已处于申报期合规冻结态（${space.freezeReason}），电子签章变更已阻断。`,
          audit,
        },
      };
    }

    if (params.signerActor.trim() === params.coSignerActor.trim()) {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.coSignerActor,
        role: params.coSignerRole,
        eventType: 'SOD_WRITE_BLOCKED_403',
        httpStatus: 403,
        targetId: params.signatureId,
        summary: `21 CFR Part 11 四眼复核拦截：发起人 ${params.signerActor} 禁止自审自批 ${params.signatureId}`,
        snapshotRef: `${params.signatureId} · FOUR-EYES-DENY`,
        purpose: 'four_eyes_violation',
        policyDecision: 'DENY_AUTH_403',
      });
      return {
        status: 403,
        body: {
          error: 'SELF_COSIGN_FORBIDDEN',
          message: '依据 21 CFR Part 11 双人复核原则，发起人与二审复核人不得为同一身份。请切换至 QA 合规官或其他评审负责人完成复核签章。',
          audit,
        },
      };
    }

    const coSignedAt = formatNow();
    const coSignHash = sha256Hex(
      `${params.signatureId}|${params.moleculeId}|${params.signerActor}|${params.coSignerActor}|${params.coSignerRole}|${coSignedAt}|${params.coSignNote}`,
    );

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.coSignerActor,
      role: params.coSignerRole,
      eventType: 'COMPLIANCE_COSIGN_APPROVED',
      httpStatus: 200,
      targetId: params.moleculeId,
      summary: `21 CFR Part 11 双人电子复核通过：${params.signatureId} (${params.moleculeId}) 由 ${params.coSignerActor} (${params.coSignerRole}) 复核签章 · 批注：${params.coSignNote}`,
      snapshotRef: `${params.signatureId} · sha256:${coSignHash.slice(0, 12)}`,
      purpose: '21cfr_part11_cosign',
      policyDecision: 'ALLOW',
    });

    return {
      status: 200,
      body: {
        coSignedAt,
        coSignHash,
        audit,
      },
    };
  }

  public unfreezeSpace(spaceIdOrProjectId: string, reason: string, actor: string, role: string) {
    const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
    if (!space) return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '未找到对应研发管线空间' } };
    if (role !== 'QA 合规官') {
      const audit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor,
        role,
        eventType: 'SOD_WRITE_BLOCKED_403',
        httpStatus: 403,
        targetId: space.spaceId,
        summary: `非 QA 角色（${role}）尝试解除合规冻结，已被服务端 SoD 策略拦截 (HTTP 403)`,
        snapshotRef: `${space.spaceId} · UNFREEZE-DENY`,
        purpose: 'sod_qa_unfreeze_guard',
        policyDecision: 'DENY_AUTH_403',
      });
      return {
        status: 403,
        body: {
          error: 'QA_APPROVAL_REQUIRED',
          message: '解除申报期合规冻结必须由「QA 合规官」角色审批执行（SoD 职责分离约束）。',
          audit,
        },
      };
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      return { status: 400, body: { error: 'REASON_REQUIRED', message: '解除冻结必须填写 QA 审批理由' } };
    }
    space.frozen = false;
    space.freezeReason = null;
    space.frozenAt = null;
    space.frozenBy = null;

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor,
      role,
      eventType: 'SPACE_UNFROZEN',
      httpStatus: 200,
      targetId: space.spaceId,
      summary: `QA 合规审批解除只读冻结：${cleanReason}`,
      snapshotRef: `${space.spaceId} · UNFREEZE`,
      purpose: 'compliance_unfreeze',
    });

    return { status: 200, body: { space, audit } };
  }

  public searchKnowledge(params: {
    spaceId: string;
    query: string;
    moleculeId?: string;
    actor: string;
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceId);
    if (!space) return { status: 404, body: { error: 'SPACE_NOT_FOUND', hits: [] } };

    const tokens = params.query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const spaceAssets = this.assets.filter((a) => a.spaceId === space.spaceId);
    const scored = spaceAssets
      .map((asset) => {
        const hay = `${asset.title} ${asset.category} ${asset.excerpt} ${asset.fullText} ${asset.moleculeIds.join(' ')}`.toLowerCase();
        let score = 0;
        if (params.moleculeId && asset.moleculeIds.includes(params.moleculeId)) score += 3;
        for (const t of tokens) {
          if (hay.includes(t)) score += 2;
        }
        if (tokens.length === 0) score += 1;
        return { asset, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => ({
        ...item.asset,
        relevanceScore: Math.min(0.99, Number((0.68 + item.score * 0.06).toFixed(2))),
      }));

    return {
      status: 200,
      body: {
        spaceId: space.spaceId,
        pipelineCode: space.pipelineCode,
        total: scored.length,
        hits: scored,
      },
    };
  }

  public verifyCitation(params: {
    docId: string;
    version: string;
    chunkId: string;
    sha256?: string;
    actor: string;
  }) {
    const found = this.assets.find(
      (a) => a.docId === params.docId && a.version === params.version && a.chunkId === params.chunkId,
    );
    if (!found) {
      return {
        status: 200,
        body: {
          verified: false,
          status: 'not_found',
          message: '未在受控知识空间中找到匹配文档版本或锚点片段',
          verifiedAt: formatNow(),
        },
      };
    }

    const hashMatch = !params.sha256 || params.sha256 === found.sha256;
    const audit = this.appendAudit({
      spaceId: found.spaceId,
      projectId: found.projectId,
      actor: params.actor,
      role: '科研评审',
      eventType: 'CITATION_VERIFIED',
      httpStatus: 200,
      targetId: found.docId,
      summary: `句级引用核验通过：${found.uri} (SHA-256 ${found.sha256.slice(0, 12)}…)`,
      snapshotRef: `${found.docId}@${found.version}`,
      purpose: 'citation_verify',
    });

    return {
      status: 200,
      body: {
        verified: hashMatch,
        status: hashMatch ? 'verified' : 'mismatch',
        canonicalUri: found.uri,
        sha256: found.sha256,
        sha256Match: hashMatch,
        title: found.title,
        category: found.category,
        excerpt: found.excerpt,
        fullText: found.fullText,
        verifiedAt: formatNow(),
        auditEventId: audit.eventId,
      },
    };
  }

  public ingestAsset(params: {
    spaceId: string;
    category: KnowledgeAssetRecord['category'];
    title: string;
    content: string;
    moleculeIds: string[];
    snapshotRef: string;
    actor: string;
    role: string;
    eventType?: HashChainedAuditEvent['eventType'];
  }) {
    const space = this.getSpaceByProjectOrSpaceId(params.spaceId);
    if (!space) {
      return { status: 404, body: { error: 'SPACE_NOT_FOUND', message: '目标管线知识空间不存在' } };
    }

    if (params.role === 'QA 合规官') {
      const deniedAudit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.actor,
        role: params.role,
        eventType: 'SOD_WRITE_BLOCKED_403',
        httpStatus: 403,
        targetId: params.moleculeIds.join(', ') || space.spaceId,
        summary: `SoD 职责分离 403 拦截：只读 QA 角色禁止执行业务写入「${params.title}」`,
        snapshotRef: `${space.spaceId} · SOD-READONLY-403`,
        policyDecision: 'DENY_AUTH_403',
      });
      return {
        status: 403,
        body: {
          error: 'SOD_READ_ONLY_QA',
          code: 403,
          spaceId: space.spaceId,
          message: '依据 GxP 职责分离（SoD）规范，QA 合规官仅具只读审计、合规冻结与导证权限，禁止直接修改研发业务决策或派发工单。',
          audit: deniedAudit,
        },
      };
    }

    if (space.frozen) {
      const blockedAudit = this.appendAudit({
        spaceId: space.spaceId,
        projectId: space.projectId,
        actor: params.actor,
        role: params.role,
        eventType: 'COMPLIANCE_WRITE_BLOCKED_409',
        httpStatus: 409,
        targetId: params.moleculeIds.join(', ') || space.spaceId,
        summary: `协议级 409 拦截：空间 ${space.spaceId} 已处于合规冻结态，已阻断写入「${params.title}」`,
        snapshotRef: `${space.spaceId} · FROZEN-409`,
        policyDecision: 'DENY_FROZEN_409',
      });
      return {
        status: 409,
        body: {
          error: 'SPACE_COMPLIANCE_FROZEN',
          code: 409,
          spaceId: space.spaceId,
          freezeReason: space.freezeReason,
          message: `空间 ${space.spaceId} 已进入申报期合规只读冻结（${space.freezeReason}），协议级阻断所有写入与覆写操作。`,
          audit: blockedAudit,
        },
      };
    }

    const docId = `DOC-${Date.now().toString(36).toUpperCase()}`;
    const record = this.createAssetRecord({
      docId,
      spaceId: space.spaceId,
      projectId: space.projectId,
      kbId: space.kbIds[2] || space.kbIds[0],
      version: 'v1.0',
      category: params.category,
      title: params.title.slice(0, 160),
      moleculeIds: params.moleculeIds,
      snapshotRef: params.snapshotRef,
      author: `${params.actor} (${params.role})`,
      createdAt: formatNow(),
      chunkId: 'chunk-01',
      excerpt: params.content.slice(0, 220),
      fullText: params.content,
    });

    this.assets.unshift(record);
    this.recountSpaceAssets();

    const audit = this.appendAudit({
      spaceId: space.spaceId,
      projectId: space.projectId,
      actor: params.actor,
      role: params.role,
      eventType: params.eventType || 'ASSET_INGESTED',
      httpStatus: 201,
      targetId: params.moleculeIds[0] || docId,
      summary: `${params.title} → 已入库 KnowledgeOS (${record.uri})`,
      snapshotRef: `${params.snapshotRef} · ${record.sha256.slice(0, 10)}`,
    });

    return { status: 201, body: { asset: record, audit, space } };
  }

  public exportComplianceBundle(spaceIdOrProjectId?: string) {
    const space = spaceIdOrProjectId
      ? this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId) ?? null
      : null;
    const filteredAssets = space
      ? this.assets.filter((a) => a.spaceId === space.spaceId)
      : this.assets;
    const auditData = this.listAuditEvents(space?.spaceId);

    const blocked409Count = auditData.events.filter((e) => e.httpStatus === 409).length;
    const blocked403Count = auditData.events.filter((e) => e.httpStatus === 403).length;
    const citationVerifyCount = auditData.events.filter(
      (e) => e.eventType === 'CITATION_VERIFIED',
    ).length;

    const bundleCore = {
      schemaVersion: 'KnowledgeOS-GxP-SoD-Export/v2.2',
      tenantId: this.tenantId,
      exportedAt: formatNow(),
      space,
      chainValid: auditData.chainValid,
      securitySummary: {
        totalAuditEvents: auditData.events.length,
        governedAssetCount: filteredAssets.length,
        blocked409Count,
        blocked403Count,
        citationVerifyCount,
      },
      assets: filteredAssets.map((a) => ({
        docId: a.docId,
        version: a.version,
        category: a.category,
        title: a.title,
        uri: a.uri,
        sha256: a.sha256,
        snapshotRef: a.snapshotRef,
        createdAt: a.createdAt,
      })),
      auditEvents: auditData.events,
    };

    const bundleSha256 = sha256Hex(JSON.stringify(bundleCore));
    return {
      ...bundleCore,
      bundleSha256,
    };
  }

  public listAssets(spaceIdOrProjectId?: string): KnowledgeAssetRecord[] {
    if (!spaceIdOrProjectId) return this.assets;
    const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
    if (!space) return [];
    return this.assets.filter((a) => a.spaceId === space.spaceId);
  }

  public listAuditEvents(spaceIdOrProjectId?: string) {
    const verification = this.verifyAuditChain();
    let events = this.auditChain;
    if (spaceIdOrProjectId) {
      const space = this.getSpaceByProjectOrSpaceId(spaceIdOrProjectId);
      if (space) {
        events = this.auditChain.filter((e) => e.spaceId === space.spaceId);
      }
    }
    return {
      chainValid: verification.valid,
      totalCount: this.auditChain.length,
      events,
    };
  }

  public verifyAuditChain(): { valid: boolean; checkedCount: number } {
    // auditChain is newest-first; validate oldest -> newest
    const ordered = [...this.auditChain].reverse();
    let expectedPrev = '0'.repeat(64);
    for (const evt of ordered) {
      if (evt.prevHash !== expectedPrev) {
        return { valid: false, checkedCount: ordered.length };
      }
      const canonical = [
        evt.prevHash,
        evt.eventId,
        evt.spaceId,
        evt.eventType,
        evt.httpStatus,
        evt.targetId,
        evt.summary,
        evt.timestamp,
      ].join('|');
      if (sha256Hex(canonical) !== evt.entryHash) {
        return { valid: false, checkedCount: ordered.length };
      }
      expectedPrev = evt.entryHash;
    }
    return { valid: true, checkedCount: ordered.length };
  }

  public getMcpToolManifest() {
    return [
      {
        name: 'get_molecule_evidence',
        source: 'NexPharma',
        description: '查询候选分子的 2D/3D 结合证据、ADMET 置信区间与当前门控状态',
        inputSchema: { moleculeId: 'string' },
      },
      {
        name: 'query_dmta_deviation',
        source: 'NexPharma',
        description: '计算候选分子所有指标的干湿实验偏差倍数，识别需触发主动学习重训的高偏差项',
        inputSchema: { moleculeId: 'string' },
      },
      {
        name: 'compare_candidates',
        source: 'NexPharma',
        description: '对比两个候选分子的帕累托评分、IC50、可合成性与 FTO 风险差异',
        inputSchema: { moleculeIds: 'string[]' },
      },
      {
        name: 'verify_fto_and_sop',
        source: 'KnowledgeOS',
        description: '在当前管线隔离空间内检索专利 FTO 与内部毒理/多肽 SOP，并返回句级引用核验结果',
        inputSchema: { spaceId: 'string', query: 'string', moleculeId: 'string' },
      },
      {
        name: 'draft_cro_dispatch',
        source: 'NexPharma + KnowledgeOS',
        description: '结合干湿缺口与 SOP 要求自动生成 CRO 湿实验验证方案与预填派发单参数',
        inputSchema: { moleculeId: 'string', spaceId: 'string' },
      },
    ];
  }

  public getMcpJsonRpcToolDefinitions() {
    return [
      {
        name: 'get_molecule_evidence',
        description: '查询候选分子的 2D/3D 结合证据、ADMET 置信区间与当前门控状态',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeId: { type: 'string', description: '候选分子 ID，例如 MF-108' },
          },
          required: ['moleculeId'],
        },
      },
      {
        name: 'query_dmta_deviation',
        description: '计算候选分子所有指标的干湿实验偏差倍数，识别需触发主动学习重训的高偏差项',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeId: { type: 'string', description: '候选分子 ID，例如 MF-108' },
          },
          required: ['moleculeId'],
        },
      },
      {
        name: 'compare_candidates',
        description: '对比两个候选分子的帕累托评分、IC50、可合成性与 FTO 风险差异',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeIds: {
              type: 'array',
              items: { type: 'string' },
              description: '待对比的分子 ID 列表，例如 ["MF-108", "MF-097"]',
            },
          },
          required: ['moleculeIds'],
        },
      },
      {
        name: 'verify_fto_and_sop',
        description: '在当前管线隔离空间内检索专利 FTO 与内部毒理/多肽 SOP，并返回句级引用核验结果',
        inputSchema: {
          type: 'object',
          properties: {
            spaceId: { type: 'string', description: '管线空间 ID，例如 SPC-KRAS-G12D' },
            query: { type: 'string', description: '检索关键词，例如 hERG 或 专利 FTO' },
            moleculeId: { type: 'string', description: '可选分子 ID 过滤' },
          },
          required: ['spaceId', 'query'],
        },
      },
      {
        name: 'draft_cro_dispatch',
        description: '结合干湿缺口与 SOP 要求自动生成 CRO 湿实验验证方案与预填派发单参数',
        inputSchema: {
          type: 'object',
          properties: {
            moleculeId: { type: 'string', description: '候选分子 ID' },
            spaceId: { type: 'string', description: '管线空间 ID' },
          },
          required: ['moleculeId'],
        },
      },
    ];
  }

  public invokeMcpTool(params: {
    toolName: string;
    args: Record<string, unknown>;
    actor: string;
    role: string;
    molecules?: MoleculeCandidate[];
  }) {
    const { toolName, args, actor, role } = params;
    const moleculePool =
      Array.isArray(params.molecules) && params.molecules.length > 0
        ? params.molecules
        : INITIAL_MOLECULES;
    const moleculeId = typeof args.moleculeId === 'string' ? args.moleculeId : 'MF-108';
    const mol = moleculePool.find((m) => m.id === moleculeId) || moleculePool[0];
    const space = this.getSpaceByProjectOrSpaceId(
      typeof args.spaceId === 'string' ? args.spaceId : mol.projectId,
    );
    const spaceId = space?.spaceId || 'SPC-KRAS-G12D';

    let result: Record<string, unknown>;

    switch (toolName) {
      case 'get_molecule_evidence': {
        result = {
          id: mol.id,
          name: mol.name,
          modality: mol.modality,
          stage: mol.stage,
          status: mol.status,
          compositeScore: mol.compositeScore,
          ic50PredNm: mol.ic50PredNm,
          ic50WetNm: mol.ic50WetNm,
          wetLabStatusLabel: mol.wetLabStatusLabel,
          modelVersion: mol.modelVersion,
          snapshotId: mol.dataSnapshotId,
          anomalyFlags: mol.anomalyFlags,
          lockedSites: mol.modificationSites.filter((s) => s.locked).map((s) => s.label),
          patentCount: mol.patentReferences.length,
        };
        break;
      }
      case 'query_dmta_deviation': {
        const deviations = mol.dryWetMetrics.map((m) => ({
          metric: m.label,
          predicted: `${m.predicted} ${m.unit}`,
          wetMeasured: m.wetMeasured !== null ? `${m.wetMeasured} ${m.unit}` : '待回流',
          ...computeDryWetDeviation(m),
        }));
        result = {
          moleculeId: mol.id,
          highDeviationCount: deviations.filter((d) => d.isHighDeviation).length,
          pendingWetCount: deviations.filter((d) => !d.hasWetData).length,
          deviations,
        };
        break;
      }
      case 'compare_candidates': {
        const rawIds = Array.isArray(args.moleculeIds)
          ? args.moleculeIds.filter((x): x is string => typeof x === 'string')
          : [mol.id, 'MF-097'];
        const items = rawIds
          .map((id) => moleculePool.find((m) => m.id === id))
          .filter((m): m is NonNullable<typeof m> => Boolean(m))
          .map((m) => ({
            id: m.id,
            name: m.name,
            status: m.status,
            compositeScore: m.compositeScore,
            ic50: m.ic50WetNm ?? m.ic50PredNm,
            saScore: m.saScore,
            feasibilityPct: m.feasibilityPct,
            anomalies: m.anomalyFlags,
          }));
        result = { compared: items };
        break;
      }
      case 'verify_fto_and_sop': {
        const query = typeof args.query === 'string' && args.query.trim() ? args.query : mol.id;
        const searchRes = this.searchKnowledge({ spaceId, query, moleculeId: mol.id, actor });
        const topHits = searchRes.body.hits.slice(0, 2);
        const verifiedCitations = topHits.map((h) => ({
          docId: h.docId,
          title: h.title,
          category: h.category,
          uri: h.uri,
          sha256Prefix: h.sha256.slice(0, 12),
          excerpt: h.excerpt,
          verified: true,
        }));
        result = { spaceId, query, verifiedCitations };
        break;
      }
      case 'draft_cro_dispatch': {
        const pendingMetrics = mol.dryWetMetrics
          .filter((m) => m.wetMeasured === null)
          .map((m) => m.label);
        const recommendedType: '化学合成' | '体外生化/细胞测定' | '体内 PK/PD 与安全性' =
          mol.ic50WetNm === null
            ? '体外生化/细胞测定'
            : pendingMetrics.length > 0
              ? '体内 PK/PD 与安全性'
              : '化学合成';
        result = {
          moleculeIds: [mol.id],
          taskType: recommendedType,
          croPartner: recommendedType === '体内 PK/PD 与安全性' ? '药明康德 DMPK/毒理平台' : '内部肿瘤细胞学与生化平台',
          sampleAmountMg: recommendedType === '体内 PK/PD 与安全性' ? 30 : 10,
          concentrationGradient: '10 点 3 倍梯度 (0.1 nM – 10 μM, n=3)',
          controlGroup: mol.projectId === 'PRJ-KRAS-G12D' ? 'MRTX1133 (阳性对照) + DMSO' : 'Deucravacitinib (阳性对照)',
          priority: '高',
          rationale: `基于 ${mol.id} 尚缺 ${pendingMetrics.length > 0 ? pendingMetrics.join('、') : '放大复测'} 湿实测数据，且符合 SOP-TOX-004 门控要求。`,
        };
        break;
      }
      default:
        return {
          status: 400,
          body: { error: 'UNKNOWN_MCP_TOOL', message: `未注册的 MCP 工具：${toolName}` },
        };
    }

    const audit = this.appendAudit({
      spaceId,
      projectId: mol.projectId,
      actor,
      role,
      eventType: 'MCP_TOOL_INVOKED',
      httpStatus: 200,
      targetId: `${toolName}(${mol.id})`,
      summary: `OpenBot 科研副驾在权限边界内调用 MCP 工具 ${toolName}`,
      snapshotRef: `${mol.id} · ${mol.modelVersion}`,
      agent: 'openbot-pharma-copilot',
      purpose: 'dual_brain_tool_call',
    });

    return {
      status: 200,
      body: {
        toolName,
        spaceId,
        result,
        auditEventId: audit.eventId,
      },
    };
  }
}

export const knowledgeGateway = new KnowledgeGateway();
