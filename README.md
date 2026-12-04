# 灵犀药枢-NexPharma — AI 创新药化合物发现平台

面向 AI 驱动创新药研发的垂直科研执行工作台，遵循 **OpenBot × KnowledgeOS × NexPharma 三方融合架构（总览-02D）**：

- **OpenBot 工作台**：承接企业统一 SSO 身份、`pharma_rd` 行业模块挂载与双脑科研副驾编排。
- **KnowledgeOS (`knowledge-sdk`)**：承接管线级 `Space/KB` 隔离、专利 FTO/内部 SOP 检索、句级引用核验 (`citations:verify`)、申报期合规只读冻结 (`:freeze` → HTTP `409 SPACE_COMPLIANCE_FROZEN`) 与 SHA-256 哈希链审计真相源。
- **灵犀药枢-NexPharma（本项目）**：聚焦结构化科学数据与 DMTA 执行闭环（管线漏斗、候选分子多维帕累托筛选、100vh 三栏分子证据舱、2D/3D 口袋与位点锁定、逆合成路线、LIMS/CRO 工单回流与 MCP 科学工具）。

## 核心功能模块

1. **管线全景 (`PipelineOverview`)**：6 阶段研发漏斗转化率、异常瓶颈与在途湿实验监控。
2. **候选分子池 (`CandidateWorkbench`)**：多维筛选、帕累托前沿分析、雷达对比与批量状态流转。
3. **100vh 三栏分子证据舱 (`MoleculeEvidence`)**：
   - 左栏：2D 结构/大环序列与 3D 口袋交互切换、母核位点锁定约束、关键残基点击定位 3D。
   - 中栏：干湿实验偏差与 95% CI 可展开 LIMS 批次抽屉、实时湿实验回流同步、帕累托雷达对比、ADMET 全谱与逆合成路线。
   - 右栏：KnowledgeOS 专利 FTO / SOP 穿透检索与句级哈希核验、风险核查清单、门控决策（含结构化淘汰留因沉淀负样本）与跨学科批注。
4. **OpenBot 双脑科研副驾 (`ResearchCopilotDrawer`)**：一键编排 `compare_candidates`、`verify_fto_and_sop`、`query_dmta_deviation`、`draft_cro_dispatch` 等 MCP 工具，支持一键预填 CRO 湿实验派发单。
5. **治理与防篡改审计抽屉 (`AuditDrawer`)**：实时校验 SHA-256 哈希链完整性、管理受控知识资产、触发/解除 PCC 合规冻结，并支持切换 **内置高仿真协议核 / Live HMAC 代理模式**。

## 快速开始

```bash
npm install
npm run dev       # 启动 Express + Vite 全栈服务（默认监听 http://localhost:3000）
```

### 质量门禁命令

```bash
npm run lint      # TypeScript 严格类型检查
npm test          # 业务逻辑 + KnowledgeOS v2 网关协议集成测试
npm run build     # 生产环境打包
```

## KnowledgeOS 实连配置（服务端环境变量）

默认无需外部依赖，直接以内置高仿真 KnowledgeOS v2 协议内核运行。如需对接已部署的 `flykingvip-cloud/knowledge-sdk` HTTP 服务，请在服务端配置 `.env`（参考 `.env.example`）：

- `KNOWLEDGE_SDK_BASE_URL`：远端 `knowledge-sdk` HTTP 地址（仅服务端读取，不暴露给前端）
- `KNOWLEDGE_SDK_HMAC_SECRET`：HMAC-SHA256 签名密钥
- `KNOWLEDGE_SDK_TENANT_ID`：租户 ID
- `KNOWLEDGE_SDK_DEFAULT_ACTOR`：默认评审人标识
