# OpenBot × KnowledgeOS × BioNexus 三方融合架构蓝图（总览-02D）

- 文档编号：`总览-02D`（`OPENBOT_KNOWLEDGEOS_BIONEXUS_TRILATERAL_ARCHITECTURE_BLUEPRINT`）
- 架构定位：**企业级 AI 创新药研发三层铁三角集成架构（Triad Architecture）**
- 签发时间：2026 年 12 月 3 日
- 源码核查基线：
  - `flykingvip-cloud/BioNexus@main`（晶衡药研 — AI 创新药化合物发现平台，24 份源文件直检）
  - `flykingvip-cloud/knowledge-sdk@main (c32d0c9d)`（KnowledgeOS Schema v7 内核与 `/v2/*` 协议）
  - `openbot-vp@PR#412 (ba1c637c1)`（OpenBot 企业门户、三层权限与平台行业模块）
  - `knowledgeos-ops@PR#1 (086c335d)`（QA 合规只读审计台，SoD 职责分离面）
- 前置架构承接：承接 `总览-02B`（V2.2 医药 Pilot 终验证书）与 `总览-02C`（平台端行业场景模块 × 企业端医药研发知识库实施方案，`Sync-V23-1`）

> **蓝图总判**：`BioNexus`（晶衡药研）并非另一套企业知识库后台，而是高度垂直的 **「AI 化合物发现与 DMTA 结构化科研执行工作台」**。将其作为行业专属科研子工作台接入 **OpenBot 平台「医药研发」行业模块（`pharma_rd`）**，并以 **KnowledgeOS（`knowledge-sdk`）** 作为统一非结构化知识、句级引用核验、合规冻结与防篡改审计底座，再配合 **Ops 审计台（`knowledgeos-ops`）** 承接 QA / 药监只读职责分离（SoD），即可构成 **「前端分子发现执行面 + 中间统一门户与数字人协同中枢 + 底层合规知识与审计真相源」** 的完整 AI 创新药研发操作系统。

---

## 一、三方集成总体架构与职责边界

### 1.1 逻辑架构拓扑

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  统一企业门户、权限治理与智能体协同层：OpenBot 工作台（openbot-vp）           │
│  · 平台端：租户级行业模块订阅（enabled_industry_modules 开通 pharma_rd）      │
│  · 企业端：统一 SSO 身份、组织岗位、三层权限（用户 ∩ 机器人 \ 管理员收回）    │
│  · 行业入口：「医药研发知识库」+「AI 化合物发现（BioNexus）」同态挂载         │
│  · 数字人层：FTO专利员 / SAR复盘助手 / CRO解析员 / IND合规官（双脑工具调用）  │
└───────────────┬──────────────────────────────────────────┬─────────────────┘
                │ ① SSO 身份透传 + 行业模块挂载/副驾嵌入    │ ② 知识检索/入库/冻结 (/v2/*)
                ▼                                          ▼
┌─────────────────────────────────────────┐  ┌───────────────────────────────┐
│  垂直科研执行面：BioNexus（晶衡药研）     │  │ 知识与合规真相源：KnowledgeOS  │
│  · 管线漏斗：靶点→生成→ADMET→逆合成→湿实  │  │ （knowledge-sdk）             │
│  · 分子证据舱：2D/3D口袋、干湿CI、FTO    │◄─┼─►· 管线级 Space/KB 硬隔离      │
│  · DMTA 演化树与主动学习模型迭代         │③ │ · 文献/专利/SOP/CRO报告/纪要   │
│  · CRO 湿实验工单派发与结果回流          │  │ · 句级引用核验 citations.verify│
└───────────────┬─────────────────────────┘  │ · 申报期合规冻结 (:freeze 409) │
                │                            │ · 哈希链防篡改 audit_events    │
                ▼                            └───────────────┬───────────────┘
   【结构化科学数据与算力平面】                                 ▼
   （SMILES/多肽、3D PDB、LIMS数值、GPU/FEP、   【独立只读 QA 审计面 (knowledgeos-ops)】
    Model Registry 模型权重版本）               （SoD 职责分离 · 药监/QA 核查导证）
```

### 1.2 三系统核心定位与边界铁律

| 系统模块 | 核心产品定位 | 权威数据与能力真相源（管什么） | 明确架构边界（绝不干什么） |
| :--- | :--- | :--- | :--- |
| **OpenBot 工作台**（`openbot-vp`） | **企业统一门户 + 行业模块管控 + 智能体协同中枢** | 租户行业模块多选订阅（`pharma_rd`）、统一账号与跨学科岗位（药化/计化/药理/毒理/QA）、三层权限交集与机巢治理、跨系统对话式编排与科研副驾（Copilot） | 不自建私有文档表或私有 ACL；不承载 3D 蛋白口袋渲染、FEP 物理计算与 DMTA 图谱等重科学工作流 |
| **KnowledgeOS**（`knowledge-sdk`） | **统一非结构化知识、证据溯源与合规治理底座** | 管线级 `Space/KB` 租户与部门硬隔离、文献/专利/SOP/CRO 报告/评审纪要版本、混合检索与 `citations.verify`、`:freeze` 合规冻结锁（`409 SPACE_COMPLIANCE_FROZEN`）、哈希链 `audit_events` 与 `ks_v7_security_event` | **严禁存储** SMILES 子结构化学引擎索引、3D PDB 原子坐标、GPU 算力排队状态或高频 LIMS 数值测定明细表 |
| **BioNexus**（晶衡药研） | **垂直化合物发现引擎 + 科学家专属交互工作台** | 研发管线科学状态（如 `PRJ-KRAS-G12D` / `PRJ-TYK2-JH2`）、候选分子（如 `MF-108`）、2D/3D 结合构象、干湿偏差 CI、ADMET UQ、逆合成树、DMTA 血缘、模型注册版本（`v1.0→v1.3`）、CRO 实验工单 | **严禁另建**独立企业账号体系、独立非结构化知识文档库或生产级孤立本地审计库（替代原型中独立的 `gov_rbac` 与本地内存 `AuditDrawer` 存储） |
| **Ops 审计台**（`knowledgeos-ops`） | **独立只读合规与药监核查视窗（SoD）** | 基于只读凭证消费 KnowledgeOS 统一审计链（同时涵盖文档访问、越权拦截、冻结状态及 BioNexus 同步上链的 PCC 锁定与覆写决策） | 严禁写入业务数据或绕过 KnowledgeOS 审计真相源 |

---

## 二、BioNexus 现有模块与双底座的源码级映射关系

经直检 `BioNexus` 既有 5 层架构定义（`src/data/seedData.ts` 中的 `ARCHITECTURE_MODULES` 与 `src/types/discovery.ts`），其 3 个跨界模块无需重复造轮子，应直接收敛对接至 KnowledgeOS 与 OpenBot：

| BioNexus 原型既有模块 / 实体 | 当前原型形态 | 融合后目标归属与对接方式 |
| :--- | :--- | :--- |
| `ProjectInfo`（`PRJ-KRAS-G12D`、`PRJ-TYK2-JH2`） | 本地静态项目配置 | 与 KnowledgeOS `pharma_rd` Space 保持 **1:1 映射**（`pipeline_code = ProjectInfo.code`、`indication` 与 `rd_stage` 对齐 `Sync-V23-1` 契约） |
| `data_kb`（公共化学、生物与专利知识库）与 `PatentReference` | 静态专利 FTO 与文献示例 | 实时对接 KnowledgeOS `POST /v2/retrieval:search` 与 `POST /v2/citations:verify`，在「分子证据舱」展示可验证原文锚点的专利权利要求与内部 SOP |
| `data_lims`（LIMS/ELN/CRO 接入）与 `DispatchDrawer` | 前端模拟工单派发与回流 | 结构化数值批次留存 BioNexus 科学库；CRO 原始报告、实验协议与阶段复盘纪要自动通过 `POST /v2/assets` 归档入对应管线 KnowledgeOS 空间 |
| `AuditDrawer`（`ReviewAnnotation` 与 `AuditLogEntry`） | 前端本地数组状态 | 升级为统一协议读写视图：跨学科评审意见与分子锁定/淘汰决策自动固化为带 `SNAP-ID` 与 `modelVersion` 的资产文档，高敏操作同步写入 KnowledgeOS 哈希链 `audit_events` |
| `gov_rbac`（权限控制与合规审计模块） | 架构蓝图占位节点 | **不另行重造**：身份认证与岗位角色完全委托 OpenBot 统一 SSO 与三层权限；管线空间隔离、脱敏与防篡改审计完全委托 KnowledgeOS 执行 |
| `pcc_lock`（候选化合物锁定阶段） | 管线漏斗终态标记 | 锁定 PCC 或推进至 IND 申报时，联动调用 KnowledgeOS `POST /v2/spaces/{space_id}:freeze`，将管线核心证据库一键切换为协议级只读冻结态 |

---

## 三、五大核心协同业务闭环（End-to-End Flows）

### 3.1 闭环一：租户开通与管线空间自动联动（Platform Entitlement → Pipeline Space）

1. 平台管理员在 OpenBot 平台端为药企租户勾选开通 **`pharma_rd`** 行业场景模块（`enabled_industry_modules`）。
2. 企业端自动呈现两个同源入口：**「医药研发知识库」**（面向知识治理与合规视图）与 **「AI 化合物发现（BioNexus）」**（面向科学家研发执行，单点登录挂载）。
3. 管理员新建研发管线（如 `PRJ-KRAS-G12D`）时，系统通过 `Sync-V23-1` 契约在 KnowledgeOS 创建隔离空间并初始化标准研发阶段骨架，同时在 BioNexus 中初始化对应发现项目，天然保证跨管线硬隔离。

### 3.2 闭环二：分子证据舱实时穿透专利与 SOP 溯源（Evidence → Verified Citation）

1. 药物化学家在 BioNexus 分子证据舱审查候选物 `MF-108` 的 FTO 专利风险、hERG 阈值或湿实验协议时，界面向 KnowledgeOS 发起带 `pipeline_code` 与身份上下文的检索请求。
2. 返回的竞品专利权利要求、内部 SOP 段落及历史失败骨架复盘均附带 `citations.verify` 校验结果，点击即可定位原文版本与锚点，避免静态假设误导立项。

### 3.3 闭环三：DMTA 决策与 CRO 回流自动沉淀为组织记忆（Decision → Governed Asset）

1. 当项目负责人在 BioNexus 执行 **分子锁定（`locked`）/ 淘汰（`rejected`）**、提交跨学科批注（药物化学/计算化学/药理/毒理）或完成一轮 **DMTA 演化与 CRO 湿实验回流** 时，系统自动装配一份结构化决策证据包（含 `SNAP-ID`、`modelVersion`、`smilesOrSeq`、干湿偏差摘要及审批意见）。
2. 该证据包通过 `POST /v2/assets` 自动入库对应管线的 KnowledgeOS 空间，立刻成为可被同管线成员与授权数字人检索、引用的受控知识资产，彻底终结“人员异动即研发经验清零”。

### 3.4 闭环四：PCC 锁定联动申报期合规冻结与 QA 只读核查（PCC Lock → Legal Hold → SoD Audit）

1. 候选化合物进入 `pcc_lock` 锁定或 IND/NDA 申报窗口时，合规官/项目负责人触发 KnowledgeOS `POST /v2/spaces/{space_id}:freeze`（必填 `reason`）。
2. KnowledgeOS 内核即刻对 `POST /v2/assets` 与 `:rollback` 实施协议级阻断（返回 HTTP `409 SPACE_COMPLIANCE_FROZEN` 并落盘安全拦截事件），确保无论是 OpenBot、BioNexus 还是任意 API/Agent 均无法篡改申报期冻结证据。
3. 内部 QA 与外部药监核查人员通过独立的 **Ops 审计台（`knowledgeos-ops`）** 只读查阅全量决策链、模型版本快照与越权拦截统计并导出脱敏核查包，严格满足 GxP 职责分离（SoD）。

### 3.5 闭环五：OpenBot 数字人“双脑工具协同”（Agentic Research Copilot）

在 OpenBot 工作台及 BioNexus 侧边嵌入式副驾中，医药数字人在**同一套 `IdentityContext` 与三层权限**约束下同时编排两类工具：

- **KnowledgeOS 知识工具**：`retrieval.search`、`citations.verify`、`assets.ingest`、`audit.events`（查文献、专利 FTO、SOP、历史复盘纪要）。
- **BioNexus 科学工具（MCP 封装）**：`get_molecule_evidence`、`query_dmta_deviation`、`compare_candidates`、`draft_cro_dispatch`、`add_review_annotation`（查分子干湿偏差、ADMET 置信区间、起草 CRO 工单）。
- **典型端到端交互**：科学家提问 *“对比 `MF-108` 与上轮淘汰的 `MF-092`，结合知识库里竞品专利 FTO 与去年毒理评审纪要，生成下一轮 CRO 湿实验验证方案并预填派发单”* —— 数字人先在权限边界内完成跨系统查证与引用核验，再将建议回填至 BioNexus `DispatchDrawer` 待人工确认派发。

---

## 四、架构反模式警示（必须严守的 4 条红线）

1. **禁止“知识库吞并科学计算库”**：严禁把 SMILES 化学指纹索引、3D 蛋白口袋坐标或 GPU 扩散/FEP 任务状态塞进 KnowledgeOS；KnowledgeOS 只存受治理的知识文档、结构化决策快照（`SNAP-ID`）、权限与审计真相。
2. **禁止“BioNexus 另建账号与孤立审计库”**：BioNexus 生产化后严禁保留独立的本地账号体系与孤立审计写库，必须统一承接 OpenBot SSO/三层权限与 KnowledgeOS 哈希链审计。
3. **禁止“前端伪合规冻结”**：申报期只读锁与防外发拦截绝不能仅靠前端按钮置灰实现，必须由 KnowledgeOS 内核强阻断（`409 SPACE_COMPLIANCE_FROZEN`）。
4. **禁止“强迫科研人员在多套平行后台间割裂跳转”**：必须以 OpenBot `pharma_rd` 行业模块作为统一顶层门户，实现「医药研发知识库」与「BioNexus 化合物发现工作台」的同态挂载与副驾贯穿。

---

## 五、分阶段集成演进路线（Phase 1 → Phase 3）

| 演进阶段 | 核心集成目标 | 关键交付与技术动作 | 业务与商业化里程碑 |
| :--- | :--- | :--- | :--- |
| **Phase 1：轻量门户挂载与管线对齐** | 跑通「OpenBot + KnowledgeOS + BioNexus」全景可视化叙事 | 在 OpenBot `pharma_rd` 行业模块下挂载 BioNexus 入口（SSO 透传）；将 `PRJ-KRAS-G12D` / `PRJ-TYK2-JH2` 与 KnowledgeOS 医药空间做 `pipeline_code` 映射 | 产品定位从“企业知识库工具”跃升为“**AI 创新药研发操作系统**”，可直接用于药企 CIO / CSO / QA 联合演示 |
| **Phase 2：知识、证据与审计双向打通** | 消除 BioNexus 静态知识与本地假审计，形成 GxP 闭环 | 证据舱专利 FTO/SOP 接入 `/v2/retrieval:search` + `/v2/citations:verify`；分子锁定/淘汰、跨学科批注与 CRO 回流自动调用 `/v2/assets` 沉淀；`AuditDrawer` 对接 `audit_events`；`pcc_lock` 联动 `:freeze` | 补齐药企 QA 核心关注的 **GxP 全链路溯源、不可篡改审计与申报期冻结** |
| **Phase 3：Agentic 深度融合与行业复制** | 形成科学家日常高频使用的 AI 双脑科研副驾 | 将 BioNexus 核心读写动作封装为受控 MCP Tools 接入 OpenBot 机巢；在 BioNexus 内嵌 OpenBot 科研副驾；沉淀可复用的“行业执行工作台 + KnowledgeOS + OpenBot”接入规范 | 支持从医药研发横向复制到材料、化工、先进制造等其他重研发行业 |
