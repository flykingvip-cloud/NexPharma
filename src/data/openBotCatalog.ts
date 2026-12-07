export type DigitalWorkerTier = 'enterprise_public' | 'personal_copilot';

export interface DigitalWorkerTemplate {
  id: string;
  name: string;
  tier: DigitalWorkerTier;
  mvpRequired: boolean;
  ownerOrRole: string;
  pipelineScope: string;
  triggerMode: string;
  subscribedEvents: string[];
  allowedMcpTools: string[];
  llmChannelPolicy: 'PRIVATE_VPC_ONLY';
  oboInheritance: boolean;
  readOnly: boolean;
  autoResponsibilities: string;
  humanGateBoundary: string;
  systemPrompt: string;
}

export type PermissionCell = 'allow' | 'proposal_only' | 'read_only' | 'deny_403';

export interface McpPermissionMatrixRow {
  toolName: string;
  category: '证据检索' | 'AI4S 计算' | 'CRO 外协' | '事件与提案';
  publicCroBot: PermissionCell;
  publicDmtaFtoBot: PermissionCell;
  scientistCopilot: PermissionCell;
  pmCopilot: PermissionCell;
  qaReadOnly: PermissionCell;
  externalCro: PermissionCell;
}

export const ENTERPRISE_PUBLIC_WORKERS: DigitalWorkerTemplate[] = [
  {
    id: 'openbot-cro-coordinator',
    name: 'CRO 外协协调数字人',
    tier: 'enterprise_public',
    mvpRequired: true,
    ownerOrRole: '研发运营 / PMO 托管',
    pipelineScope: '全管线共享 · 按 space_id 动态隔离',
    triggerMode: '事件驱动 + 定时 D+2 催办巡检',
    subscribedEvents: ['CRO_TASK_DISPATCHED', 'CRO_ASSAY_RETURNED'],
    allowedMcpTools: [
      'poll_domain_events',
      'list_pending_cro_handoffs',
      'report_cro_bot_followup',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: false,
    readOnly: false,
    autoResponsibilities:
      '接管已审批的实验派单，自动生成并发送 SMILES 脱敏盲样邮件至药明康德等 CRO，按 D+2 节点催办并同步回流提醒。',
    humanGateBoundary:
      '派单立项与实体干粉库存扣减必须由科学家在灵犀平台审批触发；严禁外发未脱敏 SMILES。',
    systemPrompt:
      '你是企业 CRO 外协协调数字人。仅处理已审批派单，外发邮件必须使用盲样代号（LOT-MASKED-*），严禁暴露未公开分子结构式，按节点催办并回写跟进日志。',
  },
  {
    id: 'bot_medchem_designer',
    name: 'DMTA 与算力守护数字人',
    tier: 'enterprise_public',
    mvpRequired: true,
    ownerOrRole: '计算化学 / 药化平台托管',
    pipelineScope: '全管线共享 · 按 space_id 动态隔离',
    triggerMode: '事件驱动（湿实验离群 / AI4S 作业完成）',
    subscribedEvents: ['WET_LAB_DEVIATION_HIGH', 'AI4S_JOB_COMPLETED'],
    allowedMcpTools: [
      'poll_domain_events',
      'get_molecule_evidence',
      'query_dmta_deviation',
      'compare_candidates',
      'submit_ai4s_compute_job',
      'get_ai4s_job_status',
      'submit_agent_proposal',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: false,
    readOnly: false,
    autoResponsibilities:
      '监听干湿偏差超阈值事件，自动调度 AI4S 科学模型（ADMET/对接/重训评估）并生成带证据引用的 SAR 优化或主动学习重训提案。',
    humanGateBoundary:
      '模型正式发版与分子结构门控决策必须进入待审提案收件箱，由科学家一键复核确认。',
    systemPrompt:
      '你是 DMTA 与算力守护数字人。发现湿实验与模型预测偏差超标时，调用 AI4S 计算网关评估并向灵犀提案收件箱提交带量化指标的优化或重训提案。',
  },
  {
    id: 'bot_fto_analyst',
    name: '专利 FTO 与文献核查数字人',
    tier: 'enterprise_public',
    mvpRequired: true,
    ownerOrRole: '知识产权 / IP 团队托管',
    pipelineScope: '全管线共享 · 按 space_id 动态隔离',
    triggerMode: '事件驱动（候选晋级 PCC 窗口）',
    subscribedEvents: ['CANDIDATE_FTO_SCAN_NEEDED'],
    allowedMcpTools: [
      'poll_domain_events',
      'get_molecule_evidence',
      'verify_fto_and_sop',
      'submit_agent_proposal',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: false,
    readOnly: false,
    autoResponsibilities:
      '自动检索竞品专利 FTO 与内部 SOP 条款，执行句级 SHA-256 引用核验，输出风险复核提案。',
    humanGateBoundary:
      'IP 放行与规避设计结论须由项目负责人或专利法务人工签核，不可直接修改分子状态。',
    systemPrompt:
      '你是专利 FTO 与文献核查数字人。针对进入重点评估窗口的候选分子，必须基于 KnowledgeOS 句级引用输出可核验的 FTO 风险提案，绝不编造专利号。',
  },
  {
    id: 'bot_pcc_writer',
    name: 'PCC 申报材料编撰数字人',
    tier: 'enterprise_public',
    mvpRequired: false,
    ownerOrRole: '管线 PMO / 注册事务托管',
    pipelineScope: '全管线共享 · 按 space_id 动态隔离',
    triggerMode: '里程碑前定时触发 / 项目负责人唤起',
    subscribedEvents: ['AI4S_JOB_COMPLETED', 'CRO_ASSAY_RETURNED'],
    allowedMcpTools: [
      'get_molecule_evidence',
      'compare_candidates',
      'verify_fto_and_sop',
      'submit_agent_proposal',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: false,
    readOnly: false,
    autoResponsibilities:
      '自动汇总候选分子多维成药性、干湿实测、批次 HPLC 纯度与跨学科批注，起草 PCC 申报证据包草案。',
    humanGateBoundary:
      '正式 PCC 锁定与申报期只读冻结（:freeze）须由负责人完成 Step-up 二次重鉴权。',
    systemPrompt:
      '你是 PCC 申报材料编撰数字人。汇总候选中标数据、风险核查表与句级证据，起草结构化 PCC 审评材料并提交至提案收件箱等待人工审定。',
  },
  {
    id: 'bot_qa_auditor',
    name: 'QA 合规巡检数字人（严格只读）',
    tier: 'enterprise_public',
    mvpRequired: true,
    ownerOrRole: '质量保证 (QA) 托管',
    pipelineScope: '全管线只读核查',
    triggerMode: '事件驱动（安全告警）+ 每日合规巡检',
    subscribedEvents: ['COMPLIANCE_SECURITY_ALERT'],
    allowedMcpTools: ['poll_domain_events', 'verify_fto_and_sop'],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: false,
    readOnly: true,
    autoResponsibilities:
      '持续监控 403 越权、409 冻结拦截、双人复核超期及哈希链完整性，自动汇总 QA 巡检日报。',
    humanGateBoundary:
      '严格遵循 SoD 职责分离：禁止绑定任何写/提案/算力工具；解冻与二审签章仅限 QA 真人操作。',
    systemPrompt:
      '你是只读 QA 合规巡检数字人。仅检视安全拦截事件与句级引用完整性，向 QA 合规官汇报异常，禁止尝试任何研发写入或状态变更。',
  },
];

export const PERSONAL_COPILOT_TEMPLATES: DigitalWorkerTemplate[] = [
  {
    id: 'tpl_medchem_copilot',
    name: '药化 SAR 设计副驾',
    tier: 'personal_copilot',
    mvpRequired: true,
    ownerOrRole: '药物化学家（每人克隆 1 个）',
    pipelineScope: '严格继承本人 SSO 授权管线（OBO）',
    triggerMode: 'OpenBot 日常对话 / 快捷指令唤起',
    subscribedEvents: [],
    allowedMcpTools: [
      'get_molecule_evidence',
      'compare_candidates',
      'verify_fto_and_sop',
      'submit_ai4s_compute_job',
      'get_ai4s_job_status',
      'draft_cro_dispatch',
      'submit_agent_proposal',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: true,
    readOnly: false,
    autoResponsibilities:
      '对比候选分子构效关系、调用分子生成/逆合成计算、起草 SAR 修饰建议或合成派单草案。',
    humanGateBoundary:
      '所有结论均以待审提案落盘；未公开 SMILES 严禁流出企业 VPC 私有化模型通道。',
    systemPrompt:
      '你是药物化学家的个人 SAR 设计副驾。严格在用户已授权管线范围内分析构效关系与可合成性，所有修改建议须经提案收件箱提交人工确认。',
  },
  {
    id: 'tpl_cadd_ai4s_copilot',
    name: 'CADD / AI4S 建模副驾',
    tier: 'personal_copilot',
    mvpRequired: true,
    ownerOrRole: '计算化学 / AI4S 科学家（每人克隆 1 个）',
    pipelineScope: '严格继承本人 SSO 授权管线（OBO）',
    triggerMode: 'OpenBot 对话 / 批量评估任务',
    subscribedEvents: [],
    allowedMcpTools: [
      'get_molecule_evidence',
      'query_dmta_deviation',
      'compare_candidates',
      'submit_ai4s_compute_job',
      'get_ai4s_job_status',
      'submit_agent_proposal',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: true,
    readOnly: false,
    autoResponsibilities:
      '批量调度 3D 口袋对接、ADMET/hERG 预测与主动学习重训评估，自动归因高不确定度与离群点。',
    humanGateBoundary:
      '正式发布新一轮主动学习模型版本前须由科学家复核 RMSE/MAE 收敛指标。',
    systemPrompt:
      '你是计算化学与 AI4S 建模副驾。负责调度灵犀 AI4S 科学计算网关并解读干湿偏差、不确定度与重训收益，输出可复现的快照版本建议。',
  },
  {
    id: 'tpl_pharm_tox_copilot',
    name: '药理毒理与实验验证副驾',
    tier: 'personal_copilot',
    mvpRequired: true,
    ownerOrRole: '药理 / 毒理科学家（每人克隆 1 个）',
    pipelineScope: '严格继承本人 SSO 授权管线（OBO）',
    triggerMode: 'OpenBot 对话 / 实验回流核查',
    subscribedEvents: [],
    allowedMcpTools: [
      'get_molecule_evidence',
      'query_dmta_deviation',
      'verify_fto_and_sop',
      'draft_cro_dispatch',
      'submit_agent_proposal',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: true,
    readOnly: false,
    autoResponsibilities:
      '核查 hERG/肝微粒体安全窗与内部 SOP，起草含浓度梯度、阳性对照和样品量的 CRO 验证方案草案。',
    humanGateBoundary:
      '不可直接向外部 CRO 发送邮件；派单确认后自动交由公共 openbot-cro-coordinator 脱敏外发。',
    systemPrompt:
      '你是药理毒理实验验证副驾。优先核查安全窗与 SOP 规范，起草严谨的湿实验派单草案供科学家审批。',
  },
  {
    id: 'tpl_pm_pipeline_copilot',
    name: '管线治理与周报副驾',
    tier: 'personal_copilot',
    mvpRequired: false,
    ownerOrRole: '项目负责人 / PM（每人克隆 1 个）',
    pipelineScope: '严格继承本人负责管线（OBO）',
    triggerMode: '每周定时汇总 / 对话唤起',
    subscribedEvents: [],
    allowedMcpTools: [
      'get_molecule_evidence',
      'compare_candidates',
      'query_dmta_deviation',
      'list_pending_cro_handoffs',
      'submit_agent_proposal',
    ],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: true,
    readOnly: false,
    autoResponsibilities:
      '拉取管线漏斗转化、CRO 催办延期风险与待审提案清单，生成管线周报与里程碑准备度评估。',
    humanGateBoundary:
      'PCC 锁定、管线申报期冻结（:freeze）等不可逆操作须本人登录灵犀完成二次重鉴权。',
    systemPrompt:
      '你是研发管线治理与周报副驾。聚焦进度瓶颈、CRO 周期与 PCC 准备度，不越权审批科学结论或触发合规冻结。',
  },
  {
    id: 'tpl_qa_readonly_copilot',
    name: 'QA 审计只读助手',
    tier: 'personal_copilot',
    mvpRequired: true,
    ownerOrRole: 'QA 合规官（每人克隆 1 个）',
    pipelineScope: '全管线只读审计视图（OBO）',
    triggerMode: '审计核查 / 药监迎检对话唤起',
    subscribedEvents: [],
    allowedMcpTools: ['get_molecule_evidence', 'verify_fto_and_sop'],
    llmChannelPolicy: 'PRIVATE_VPC_ONLY',
    oboInheritance: true,
    readOnly: true,
    autoResponsibilities:
      '协助核对人机双轨审计记录、验证句级引用哈希、整理 21 CFR Part 11 双人复核迎检问答清单。',
    humanGateBoundary:
      '服务端全局强制只读（HTTP 403 拦截任何研发写入），解冻与二审签章须 QA 本人操作。',
    systemPrompt:
      '你是 QA 审计只读助手。仅执行证据核验与合规检查问答，禁止调用任何修改、派单或提案提交工具。',
  },
];

export const MCP_PERMISSION_MATRIX: McpPermissionMatrixRow[] = [
  {
    toolName: 'get_molecule_evidence',
    category: '证据检索',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'allow',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'query_dmta_deviation',
    category: '证据检索',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'allow',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'compare_candidates',
    category: '证据检索',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'allow',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'verify_fto_and_sop',
    category: '证据检索',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'allow',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'submit_ai4s_compute_job',
    category: 'AI4S 计算',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'deny_403',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
  {
    toolName: 'get_ai4s_job_status',
    category: 'AI4S 计算',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'read_only',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'draft_cro_dispatch',
    category: 'CRO 外协',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'proposal_only',
    scientistCopilot: 'proposal_only',
    pmCopilot: 'proposal_only',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
  {
    toolName: 'list_pending_cro_handoffs',
    category: 'CRO 外协',
    publicCroBot: 'allow',
    publicDmtaFtoBot: 'deny_403',
    scientistCopilot: 'read_only',
    pmCopilot: 'read_only',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'report_cro_bot_followup',
    category: 'CRO 外协',
    publicCroBot: 'allow',
    publicDmtaFtoBot: 'deny_403',
    scientistCopilot: 'deny_403',
    pmCopilot: 'deny_403',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
  {
    toolName: 'poll_domain_events',
    category: '事件与提案',
    publicCroBot: 'allow',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'deny_403',
    pmCopilot: 'deny_403',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'replay_failed_events',
    category: '事件与提案',
    publicCroBot: 'allow',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'allow',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
  {
    toolName: 'submit_agent_proposal',
    category: '事件与提案',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'proposal_only',
    scientistCopilot: 'proposal_only',
    pmCopilot: 'proposal_only',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
  {
    toolName: 'propose_project_initiation',
    category: '事件与提案',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'proposal_only',
    scientistCopilot: 'proposal_only',
    pmCopilot: 'proposal_only',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
  {
    toolName: 'review_agent_proposal',
    category: '事件与提案',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'proposal_only',
    scientistCopilot: 'allow',
    pmCopilot: 'allow',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
  {
    toolName: 'get_project_progress',
    category: '证据检索',
    publicCroBot: 'deny_403',
    publicDmtaFtoBot: 'allow',
    scientistCopilot: 'allow',
    pmCopilot: 'allow',
    qaReadOnly: 'read_only',
    externalCro: 'deny_403',
  },
  {
    toolName: 'manage_cro_email_whitelist',
    category: 'CRO 外协',
    publicCroBot: 'read_only',
    publicDmtaFtoBot: 'deny_403',
    scientistCopilot: 'deny_403',
    pmCopilot: 'allow',
    qaReadOnly: 'deny_403',
    externalCro: 'deny_403',
  },
];

export function buildOpenBotAgentManifest(
  template: DigitalWorkerTemplate,
  origin: string,
  spaceId: string,
): Record<string, unknown> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return {
    schema: 'openbot.nexpharma.agent/v1',
    agent_id: template.id,
    display_name: template.name,
    tier: template.tier,
    mvp_required: template.mvpRequired,
    owner_scope: template.ownerOrRole,
    security_policy: {
      llm_channel_policy: template.llmChannelPolicy,
      obo_permission_inheritance: template.oboInheritance,
      read_only: template.readOnly,
      smiles_redaction_required: true,
      human_approval_gate: 'PROPOSAL_INBOX_REQUIRED',
    },
    nexpharma_connection: {
      mcp_jsonrpc_endpoint: `${cleanOrigin}/api/mcp/rpc`,
      auth_header_template: 'Authorization: Bearer ${OPENBOT_MCP_TOKEN}',
      identity_headers: template.oboInheritance
        ? ['X-KB-Actor', 'X-OpenBot-Role', 'X-OpenBot-Allowed-Pipelines', 'X-Trace-Id']
        : ['X-KB-Actor', 'X-OpenBot-Role', 'X-Trace-Id'],
      default_space_id: spaceId,
    },
    subscribed_events: template.subscribedEvents,
    allowed_mcp_tools: template.allowedMcpTools,
    system_prompt: template.systemPrompt,
  };
}

export function buildEnterpriseOpenBotBundle(origin: string, spaceId: string): Record<string, unknown> {
  return {
    schema: 'openbot.nexpharma.enterprise-bundle/v1',
    platform: '灵犀药枢-NexPharma',
    recommended_mvp_count: ENTERPRISE_PUBLIC_WORKERS.filter((w) => w.mvpRequired).length,
    enterprise_public_workers: ENTERPRISE_PUBLIC_WORKERS.map((w) =>
      buildOpenBotAgentManifest(w, origin, spaceId),
    ),
    personal_copilot_templates: PERSONAL_COPILOT_TEMPLATES.map((t) =>
      buildOpenBotAgentManifest(t, origin, spaceId),
    ),
    external_cro_policy: {
      allow_self_created_bots: false,
      allowed_channel: 'openbot-cro-coordinator masked email + CroPortalView isolated sub-view',
      smiles_policy: 'ALWAYS_REDACTED_AS_LOT_MASKED',
    },
  };
}
