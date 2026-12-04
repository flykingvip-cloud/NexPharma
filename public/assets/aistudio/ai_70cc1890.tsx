import React, { useState, useMemo } from 'react';
import {
  Activity, AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, ChevronDown,
  ChevronRight, Clock, Cpu, Database, ExternalLink, Eye, FileText, Filter,
  FlaskConical, GitBranch, Info, Layers, Lock, MessageSquare, Microscope,
  RefreshCw, Send, ShieldAlert, ShieldCheck, Sliders, Sparkles, Target,
  Trash2, Unlock, X, Zap, Check, Plus, Box, Compass, BarChart3
} from 'lucide-react';

// ============================================================================
// 1. 高仿真业务模拟数据集（涵盖小分子与多肽候选物、干湿实验对比、逆合成、血缘）
// ============================================================================
const INITIAL_CANDIDATES = [
  {
    id: 'OB-CNS-0428',
    name: 'NLRP3-Pyridyl-Lactam-08',
    modality: '小分子',
    pipeline: '中枢神经靶点管线 · CNS-NLRP3 / 缺血保护候选',
    target: 'NLRP3 NACHT 口袋',
    stage: '湿实测已回流',
    decisionStatus: '待评审',
    paretoScore: 88.4,
    potencySummary: 'IC50: 14.2 nM (实测 18.5 nM)',
    druglikeness: 'CNS MPO: 4.8 / QED: 0.79',
    confidenceLevel: '中高置信 (84%)',
    hasPendingWetLabUpdate: true,
    formula: 'C21H20F3N5O2',
    mw: 431.42,
    clogP: 2.85,
    tpsa: 76.4,
    sites: [
      {
        id: 'site-r1',
        label: 'R1 三氟甲基吡啶环',
        type: '可改造位点',
        locked: false,
        x: 135,
        y: 120,
        impact: '显著提升血脑屏障渗透性 (Kp,uu +0.28) 与疏水口袋占据，但略微增加 CYP3A4 代谢倾向。',
        metricTags: ['BBB渗透 ↑', '微粒体稳定性 ↓'],
      },
      {
        id: 'site-core',
        label: '母核手性内酰胺骨架',
        type: '核心母核',
        locked: true,
        x: 265,
        y: 175,
        impact: '维持刚性空间取向，与 Asp302 和 Arg578 形成双氢键网络，是纳摩尔级高活性的决定性药效团。',
        metricTags: ['靶点亲和力 ↑↑', '选择性 ↑'],
      },
      {
        id: 'site-r2',
        label: 'R2 环丙基磺酰脲尾链',
        type: 'AI 建议优化位点',
        locked: false,
        x: 390,
        y: 130,
        impact: '当前预测存在轻微 hERG 通道弱抑制风险（外推区间），建议替换为氧杂环丁烷以降低碱性与亲脂性。',
        metricTags: ['hERG风险 ⚠', '水溶性待提升'],
      },
    ],
    residues: [
      {
        id: 'res-1',
        name: 'Asp302 (Walker B)',
        interaction: '强氢键供体 (2.7 Å)',
        deltaG: '-3.4 kcal/mol',
        stability: '96% 模拟帧稳定',
        siteId: 'site-core',
        note: '关键锚定残基，缺失此氢键活性下降 >120 倍。',
      },
      {
        id: 'res-2',
        name: 'Phe410 (疏水亚袋)',
        interaction: '芳香 π-π 堆积',
        deltaG: '-2.6 kcal/mol',
        stability: '89% 模拟帧稳定',
        siteId: 'site-r1',
        note: '三氟甲基吡啶环与苯环形成偏置平行堆积，增强中枢滞留。',
      },
      {
        id: 'res-3',
        name: 'Val214 / Ile230',
        interaction: '疏水范德华接触',
        deltaG: '-1.9 kcal/mol',
        stability: '81% 模拟帧稳定',
        siteId: 'site-r2',
        note: '口袋出口半暴露区域，对极性基团容忍度较高。',
      },
    ],
    metrics: [
      {
        id: 'm-ic50',
        group: '靶点活性与细胞功能',
        name: 'NLRP3 ATPase 生化结合 IC50',
        unit: 'nM',
        aiPred: '14.2',
        ciRange: '9.8 – 21.0',
        confidence: '高置信',
        wetVal: '18.5',
        updatedWetVal: '16.1',
        deviation: '+13.4%',
        isAlert: false,
        batch: 'BATCH-20261128-A',
        condition: '重组人 NLRP3 蛋白，ADP-Glo 发光法，n=3 复孔',
        rawNote: '剂量依赖性曲线 R²=0.992，与阳性对照 MCC950 相当。',
      },
      {
        id: 'm-ogdr',
        group: '靶点活性与细胞功能',
        name: '原代神经元 OGD/R 缺血保护 EC50',
        unit: 'nM',
        aiPred: '45.0',
        ciRange: '28.0 – 72.0',
        confidence: '高置信',
        wetVal: '52.4',
        updatedWetVal: '48.9',
        deviation: '+8.7%',
        isAlert: false,
        batch: 'CELL-OGDR-1130',
        condition: '小鼠原代皮层神经元氧糖剥夺 2h / 复氧 24h，LDH 释放与 IL-1β 抑制',
        rawNote: '100 nM 浓度下细胞存活率提升至 86.4%（模型组 49.2%）。',
      },
      {
        id: 'm-sol',
        group: '理化与 ADMET 药代动力学',
        name: '热力学水溶性 (pH 7.4 PBS)',
        unit: 'μM',
        aiPred: '68.0',
        ciRange: '42.0 – 95.0',
        confidence: '高置信',
        wetVal: '54.0',
        updatedWetVal: '54.0',
        deviation: '-20.6%',
        isAlert: false,
        batch: 'ADME-SOL-092',
        condition: '摇瓶法 24h，LC-MS/MS 定量',
        rawNote: '满足口服与注射制剂基础溶解度要求。',
      },
      {
        id: 'm-hlm',
        group: '理化与 ADMET 药代动力学',
        name: '人肝微粒体半衰期 t1/2',
        unit: 'min',
        aiPred: '62.0',
        ciRange: '34.0 – 88.0',
        confidence: '中置信',
        wetVal: '31.5',
        updatedWetVal: '31.5',
        deviation: '-49.2%',
        isAlert: true,
        batch: 'ADME-HLM-114',
        condition: '0.5 mg/mL 人肝微粒体，NADPH 辅因子体系',
        rawNote: '代谢产物鉴定显示 R1 吡啶邻位存在轻度氧化代谢，建议引入氟代阻断。',
      },
      {
        id: 'm-bbb',
        group: '理化与 ADMET 药代动力学',
        name: '血脑屏障穿透率 Kp,uu (大鼠)',
        unit: 'ratio',
        aiPred: '0.46',
        ciRange: '0.31 – 0.62',
        confidence: '高置信',
        wetVal: '待回流',
        updatedWetVal: '0.42',
        deviation: '-8.7%',
        isAlert: false,
        batch: 'PK-CNS-1203 (新回流)',
        condition: 'SD 大鼠静脉推注 2 mg/kg，0.5h 脑脊液/血浆游离药物比值',
        rawNote: '最新体内 PK 实验刚同步：脑内游离浓度达有效 EC50 的 4.6 倍，无 P-gp 强外排。',
      },
      {
        id: 'm-herg',
        group: '早期安全性与可合成性',
        name: 'hERG 心脏钾通道抑制 IC50',
        unit: 'μM',
        aiPred: '18.5',
        ciRange: '4.2 – 45.0',
        confidence: '外推区低置信',
        wetVal: '待回流',
        updatedWetVal: '14.8',
        deviation: '-20.0%',
        isAlert: false,
        batch: 'TOX-HERG-1203 (新回流)',
        condition: 'CHO-hERG 稳转株全自动膜片钳',
        rawNote: '安全窗口 >800 倍（对比靶点 IC50），解除此前低置信区间预警。',
      },
    ],
    radarCompare: {
      axes: ['靶点活性', '中枢渗透', '代谢稳定', '水溶性', '安全性窗口', '可合成性'],
      current: [92, 86, 61, 78, 84, 88],
      referenceName: '临床参照物 MCC950',
      reference: [90, 52, 74, 82, 65, 85],
    },
    retrosynthesis: [
      {
        routeId: 'A',
        name: '推荐路线 A：汇聚式 Buchwald 偶联（4 步）',
        saScore: '2.4 / 10 (极易合成)',
        totalYield: '48.5%',
        estDays: '5 个工作日',
        estCost: '¥4,200 / 100mg',
        steps: [
          { step: 'Step 1', reaction: '手性内酰胺母核与溴代吡啶中间体 Pd 催化偶联', reagent: 'Pd2(dba)3, Xantphos, Cs2CO3', yield: '76%', stock: '商业现货 (2天)' },
          { step: 'Step 2', reaction: '三氟甲基化与芳基硼酸酯转化', reagent: 'B2pin2, KOAc, 80°C', yield: '82%', stock: '库存原料' },
          { step: 'Step 3', reaction: 'Suzuki-Miyaura 交叉偶联构建双芳基核心', reagent: 'Pd(dppf)Cl2, K2CO3', yield: '84%', stock: '商业现货' },
          { step: 'Step 4', reaction: '末端环丙基磺酰脲缩合与手性 SFC 纯化', reagent: 'CDI, Et3N, DCM', yield: '92%', stock: '商业现货' },
        ],
      },
      {
        routeId: 'B',
        name: '备选路线 B：先构建脲键后环化（6 步）',
        saScore: '4.1 / 10 (中等难度)',
        totalYield: '29.0%',
        estDays: '9 个工作日',
        estCost: '¥7,800 / 100mg',
        steps: [
          { step: 'Step 1-2', reaction: '氨基吡啶保护与磺酰氯亲核取代', reagent: 'DMAP, Pyridine', yield: '68%', stock: '商业现货' },
          { step: 'Step 3-4', reaction: '手性氨基酸酯关环构建内酰胺', reagent: 'HATU, DIPEA', yield: '61%', stock: '需定制前体' },
          { step: 'Step 5-6', reaction: '脱保护与三氟甲基引入', reagent: 'TFA, Togni 试剂', yield: '70%', stock: '商业现货' },
        ],
      },
    ],
    similarMolecules: [
      {
        id: 'MCC950 (对照)',
        similarity: '64%',
        diff: '含呋喃环结构，存在潜在肝毒性代谢风险',
        activity: 'IC50 = 8.1 nM | Kp,uu = 0.14',
        tag: '临床 II 期参照',
      },
      {
        id: 'OB-CNS-0391',
        similarity: '89%',
        diff: 'R1 为氯代苯环，BBB 穿透率偏低',
        activity: 'IC50 = 24.0 nM | Kp,uu = 0.19',
        tag: '同系物前代',
      },
      {
        id: 'WO202411892A1-Ex14',
        similarity: '71%',
        diff: '母核为六元哌啶酮，马库什通式未覆盖本五元内酰胺',
        activity: '文献报道 IC50 < 50 nM',
        tag: '竞品专利参考',
      },
    ],
    risks: [
      { id: 'r1', title: 'FTO 专利自由实施度评估', level: 'low', status: '未落入竞品核心权利要求（相似度 71%，母核新颖）', checked: true },
      { id: 'r2', title: 'PAINS / 反应性警示子结构扫描', level: 'low', status: '0 个 PAINS 命中；磺酰脲代谢稳定性良好', checked: true },
      { id: 'r3', title: '人肝微粒体代谢偏快预警 (t1/2 = 31.5 min)', level: 'warn', status: '湿实测较 AI 预测低 49%，建议下轮 R1 引入邻位氟原子', checked: false },
    ],
    lineage: [
      { gen: 'Gen 0 · 苗头', id: 'HTS-8812', note: '虚拟筛选命中，IC50 420 nM，Kp,uu 0.08', status: '淘汰' },
      { gen: 'Gen 1 · 骨架跃迁', id: 'OB-CNS-0215', note: '引入手性内酰胺，IC50 提升至 65 nM', status: '已归档' },
      { gen: 'Gen 2 · 中枢优化', id: 'OB-CNS-0391', note: '优化 TPSA 至 78，IC50 24 nM，Kp,uu 0.19', status: '已归档' },
      { gen: 'Gen 3 · 当前候选', id: 'OB-CNS-0428', note: 'R1 三氟甲基吡啶替换，IC50 16.1 nM，Kp,uu 0.42', status: '当前评审' },
    ],
    comments: [
      { id: 'c1', author: '林博士 (药物化学)', role: 'MedChem', time: '2小时前', text: '手性内酰胺母核与 Asp302 锚定非常稳固，建议锁定母核，下一轮针对 R1 吡啶环做 2-氟阻断以延长 HLM 半衰期。', tag: '结构建议' },
      { id: 'c2', author: '周研究员 (神经药理)', role: 'Biology', time: '35分钟前', text: '原代神经元 OGD/R 模型中 50 nM 即可显著抑制小胶质细胞焦亡，支持推进 MCAO 缺血模型。', tag: '湿实验确认' },
    ],
  },
  {
    id: 'OB-PEP-0119',
    name: 'Tat-NR2B9c-Stapled-V4',
    modality: '多肽',
    pipeline: '中枢神经靶点管线 · CNS-NLRP3 / 缺血保护候选',
    target: 'PSD-95 PDZ2 结构域',
    stage: '待评审',
    decisionStatus: '已锁定母核',
    paretoScore: 91.2,
    potencySummary: 'Ki: 6.8 nM (实测 7.4 nM)',
    druglikeness: '穿膜肽 + 全碳订书肽环化',
    confidenceLevel: '高置信 (91%)',
    hasPendingWetLabUpdate: false,
    formula: 'C68H114N22O17 (14-mer 订书肽)',
    mw: 1511.78,
    clogP: -1.42,
    tpsa: 492.0,
    sites: [
      {
        id: 'pep-s1',
        label: 'N端 穿膜序列 YGRKKRRQRRR',
        type: '递送模块',
        locked: true,
        x: 115,
        y: 145,
        impact: '介导高效血脑屏障跨细胞转运与神经元内吞，截短会导致脑内暴露量下降 85%。',
        metricTags: ['BBB主动转运 ↑↑', '蛋白酶敏感位点'],
      },
      {
        id: 'pep-s2',
        label: 'i, i+4 全碳烃链订书桥 (Staple)',
        type: '核心稳定化修饰',
        locked: true,
        x: 265,
        y: 145,
        impact: '锁定 α-螺旋构象，使血浆蛋白酶抗性提升 14 倍，显著降低熵罚。',
        metricTags: ['血浆稳定性 ↑↑', '结合亲和力 ↑'],
      },
      {
        id: 'pep-s3',
        label: 'C端 药效基序 -KLSSIESDV-COOH',
        type: '关键结合位点',
        locked: false,
        x: 410,
        y: 145,
        impact: '末端 Val0 羧基与 PDZ2 结合袋形成经典三氢键，Thr-2 替换为 D-型氨基酸可进一步防降解。',
        metricTags: ['PDZ2高选择性', '可微调位点'],
      },
    ],
    residues: [
      {
        id: 'p-res-1',
        name: 'Leu170 / Gly171 (GLGF环)',
        interaction: 'C端羧基三重氢键',
        deltaG: '-4.8 kcal/mol',
        stability: '98% 模拟帧稳定',
        siteId: 'pep-s3',
        note: 'PDZ 结构域典型羧基识别口袋，决定结合特异性。',
      },
      {
        id: 'p-res-2',
        name: 'His225 (αB螺旋)',
        interaction: '盐桥与极性氢键',
        deltaG: '-2.9 kcal/mol',
        stability: '91% 模拟帧稳定',
        siteId: 'pep-s2',
        note: '订书肽稳定螺旋后，Ser-3 与 His225 接触频率提升 40%。',
      },
      {
        id: 'p-res-3',
        name: 'Glu176 (边缘带负电区)',
        interaction: '静电互补吸引',
        deltaG: '-2.1 kcal/mol',
        stability: '85% 模拟帧稳定',
        siteId: 'pep-s1',
        note: '富精氨酸穿膜段提供正向静电引导。',
      },
    ],
    metrics: [
      {
        id: 'pm-ki',
        group: '靶点活性与细胞功能',
        name: 'PSD-95 PDZ2 荧光偏振竞争 Ki',
        unit: 'nM',
        aiPred: '6.8',
        ciRange: '4.5 – 10.2',
        confidence: '高置信',
        wetVal: '7.4',
        updatedWetVal: '7.4',
        deviation: '+8.8%',
        isAlert: false,
        batch: 'PEP-FP-20261125',
        condition: 'FITC-标记探针竞争结合实验',
        rawNote: '较未环化线性原型肽 Nerinetide 亲和力提升 11 倍。',
      },
      {
        id: 'pm-no',
        group: '靶点活性与细胞功能',
        name: 'NMDA 兴奋性毒性一氧化氮 (NO) 抑制',
        unit: 'nM',
        aiPred: '32.0',
        ciRange: '20.0 – 50.0',
        confidence: '高置信',
        wetVal: '29.5',
        updatedWetVal: '29.5',
        deviation: '-7.8%',
        isAlert: false,
        batch: 'CELL-NO-1129',
        condition: '皮层神经元 NMDA 刺激 1h，Griess 法测亚硝酸盐',
        rawNote: '阻断 PSD-95 与 nNOS 偶联，无抑制正常突触电生理副作用。',
      },
      {
        id: 'pm-plasma',
        group: '理化与 ADMET 药代动力学',
        name: '人全血浆体外半衰期 t1/2',
        unit: 'min',
        aiPred: '180.0',
        ciRange: '135.0 – 240.0',
        confidence: '高置信',
        wetVal: '196.0',
        updatedWetVal: '196.0',
        deviation: '+8.9%',
        isAlert: false,
        batch: 'PEP-STAB-088',
        condition: '37°C 新鲜人血浆孵育 4h，HPLC-HRMS 监测完整肽峰',
        rawNote: '线性原型肽仅 14 min，订书肽策略成效显著。',
      },
      {
        id: 'pm-hemo',
        group: '早期安全性与可合成性',
        name: '人红细胞溶血率 (@ 100 μM)',
        unit: '%',
        aiPred: '1.8',
        ciRange: '0.5 – 4.0',
        confidence: '高置信',
        wetVal: '1.2',
        updatedWetVal: '1.2',
        deviation: '-33.3%',
        isAlert: false,
        batch: 'TOX-HEMO-041',
        condition: '2% 人红细胞悬液 37°C 孵育 1h',
        rawNote: '无非特异性膜破坏毒性。',
      },
    ],
    radarCompare: {
      axes: ['靶点活性', '中枢渗透', '酶解稳定', '水溶性', '安全性窗口', '固相合成收率'],
      current: [95, 84, 92, 96, 90, 74],
      referenceName: '线性原型肽 NA-1',
      reference: [78, 72, 28, 95, 88, 92],
    },
    retrosynthesis: [
      {
        routeId: 'A',
        name: '推荐路线 A：Fmoc 固相合成 + 树脂上 Grubbs 闭环复分解',
        saScore: '3.2 / 10 (成熟固相工艺)',
        totalYield: '36.0%',
        estDays: '6 个工作日',
        estCost: '¥6,500 / 50mg',
        steps: [
          { step: 'Step 1', reaction: 'Wang 树脂预载 Fmoc-Val-OH 及 C端序列延伸', reagent: 'HBTU / HOBt / DIPEA', yield: '94%', stock: '标准氨基酸库' },
          { step: 'Step 2', reaction: '在 i 与 i+4 位引入非天然烯烃氨基酸 S5', reagent: 'HATU / HOAt, NMP', yield: '88%', stock: '库存特种单体' },
          { step: 'Step 3', reaction: '树脂上 Grubbs 一代催化剂闭环复分解 (RCM)', reagent: 'Grubbs-I, DCE, 室温 2x2h', yield: '79%', stock: '商业现货' },
          { step: 'Step 4', reaction: 'N端 Tat 序列延伸、TFA 裂解与反相制备 HPLC', reagent: 'TFA/TIS/H2O (95:2.5:2.5)', yield: '55%', stock: '标准试剂' },
        ],
      },
    ],
    similarMolecules: [
      {
        id: 'Nerinetide (NA-1)',
        similarity: '82%',
        diff: '线性多肽无订书桥，易被血浆纤溶酶降解（tPA 联用受限）',
        activity: 'Ki = 82 nM | 血浆 t1/2 = 14 min',
        tag: '临床 III 期参照',
      },
      {
        id: 'OB-PEP-0094',
        similarity: '93%',
        diff: '采用二硫键环化，体内还原环境下易开环',
        activity: 'Ki = 11.2 nM | 血浆 t1/2 = 48 min',
        tag: '同系列候选',
      },
    ],
    risks: [
      { id: 'pr1', title: '序列专利新颖性与非天然氨基酸覆盖', level: 'low', status: '全碳订书桥位置位于非保守区，具备独立化合物专利空间', checked: true },
      { id: 'pr2', title: '抗药抗体 (ADA) 免疫原性预测', level: 'low', status: 'MHC-II 结合表位打分处于低风险区间', checked: true },
    ],
    lineage: [
      { gen: 'Gen 0 · 原型序列', id: 'NA-1-WT', note: '线性序列，活性 82 nM，血浆易降解', status: '对照' },
      { gen: 'Gen 1 · 二硫键环化', id: 'OB-PEP-0094', note: '活性提升至 11 nM，但还原不稳定', status: '已归档' },
      { gen: 'Gen 2 · 全碳订书肽', id: 'OB-PEP-0119', note: 'Ki 7.4 nM，血浆 t1/2 延长至 196 min', status: '当前评审' },
    ],
    comments: [
      { id: 'pc1', author: '陈总监 (多肽化学)', role: 'Peptide', time: '昨天', text: '树脂上 RCM 闭环收率稳定在 79%，已锁定订书桥位置，可直接排期动物卒中模型。', tag: '工艺确认' },
    ],
  },
  {
    id: 'OB-CNS-0451',
    name: 'NLRP3-Oxetane-Analog-12',
    modality: '小分子',
    pipeline: '中枢神经靶点管线 · CNS-NLRP3 / 缺血保护候选',
    target: 'NLRP3 NACHT 口袋',
    stage: '实验排期中',
    decisionStatus: '待评审',
    paretoScore: 85.9,
    potencySummary: 'IC50: 19.5 nM (预测)',
    druglikeness: 'CNS MPO: 5.1 / QED: 0.83',
    confidenceLevel: '中置信 (76%)',
    hasPendingWetLabUpdate: false,
    formula: 'C20H19F4N5O3',
    mw: 453.40,
    clogP: 2.31,
    tpsa: 85.6,
    sites: [
      {
        id: 's451-1',
        label: 'R1 2-氟-5-三氟甲基吡啶',
        type: '代谢阻断修饰',
        locked: false,
        x: 135,
        y: 120,
        impact: '针对 OB-CNS-0428 的氧化代谢软点引入 2-氟阻断，预测 HLM 半衰期由 31 min 提升至 >85 min。',
        metricTags: ['微粒体稳定性 ↑↑', '亲脂性可控'],
      },
      {
        id: 's451-2',
        label: '母核手性内酰胺骨架',
        type: '核心母核',
        locked: true,
        x: 265,
        y: 175,
        impact: '继承已验证高活性母核构象。',
        metricTags: ['靶点亲和力 ↑↑'],
      },
      {
        id: 's451-3',
        label: 'R2 3-甲基氧杂环丁烷',
        type: '新引入极性基',
        locked: false,
        x: 390,
        y: 130,
        impact: '大幅降低 hERG 结合风险（预测 IC50 > 40 μM），但 TPSA 升至 85.6，需关注外排率。',
        metricTags: ['hERG安全性 ↑↑', '外排率需实测'],
      },
    ],
    residues: [
      { id: 'r451-1', name: 'Asp302 (Walker B)', interaction: '强氢键供体 (2.7 Å)', deltaG: '-3.3 kcal/mol', stability: '95% 模拟帧稳定', siteId: 's451-2', note: '核心锚定保留。' },
      { id: 'r451-2', name: 'Phe410 (疏水亚袋)', interaction: '氟-芳环偶极增强堆积', deltaG: '-2.8 kcal/mol', stability: '92% 模拟帧稳定', siteId: 's451-1', note: '2-氟原子增加局部偶极相互作用。' },
    ],
    metrics: [
      {
        id: 'm451-1',
        group: '靶点活性与细胞功能',
        name: 'NLRP3 ATPase 生化结合 IC50',
        unit: 'nM',
        aiPred: '19.5',
        ciRange: '12.0 – 31.0',
        confidence: '高置信',
        wetVal: '合成中 (预计 T+3d)',
        updatedWetVal: '合成中 (预计 T+3d)',
        deviation: '待测定',
        isAlert: false,
        batch: 'SYN-QUEUE-0451',
        condition: '预计 12月6日进入生化与 OGD/R 筛选',
        rawNote: '作为 OB-CNS-0428 的新一代代谢优化后备分子。',
      },
      {
        id: 'm451-2',
        group: '理化与 ADMET 药代动力学',
        name: '人肝微粒体半衰期 t1/2',
        unit: 'min',
        aiPred: '88.0',
        ciRange: '55.0 – 125.0',
        confidence: '高置信',
        wetVal: '待回流',
        updatedWetVal: '待回流',
        deviation: '待测定',
        isAlert: false,
        batch: 'ADME-QUEUE-0451',
        condition: '主动学习微调后模型 v2.4 预测',
        rawNote: '已吸收 OB-CNS-0428 实测反馈校正代谢位点权重。',
      },
    ],
    radarCompare: {
      axes: ['靶点活性', '中枢渗透', '代谢稳定', '水溶性', '安全性窗口', '可合成性'],
      current: [88, 80, 89, 86, 94, 82],
      referenceName: '前代候选 OB-CNS-0428',
      reference: [92, 86, 61, 78, 84, 88],
    },
    retrosynthesis: [
      {
        routeId: 'A',
        name: '推荐路线 A：氧杂环丁烷胺后期偶联（5 步）',
        saScore: '2.8 / 10 (较易合成)',
        totalYield: '41.0%',
        estDays: '6 个工作日',
        estCost: '¥5,100 / 100mg',
        steps: [
          { step: 'Step 1-3', reaction: '共用 OB-CNS-0428 关键手性内酰胺硼酸酯中间体', reagent: '共用库房中间体 INT-04', yield: '65%', stock: '现有中间体库 (节省3天)' },
          { step: 'Step 4-5', reaction: '2-氟吡啶偶联及 3-甲基氧杂环丁烷脲构建', reagent: 'Pd(dppf)Cl2, CDI', yield: '63%', stock: '商业现货' },
        ],
      },
    ],
    similarMolecules: [
      { id: 'OB-CNS-0428', similarity: '91%', diff: '本分子为 0428 的代谢稳定化与安全性升级版本', activity: '实测 IC50 = 16.1 nM | HLM = 31.5 min', tag: '直接母代' },
    ],
    risks: [
      { id: 'r451-a', title: 'FTO 专利自由实施度评估', level: 'low', status: '完全落入我方自主母核专利保护范围', checked: true },
    ],
    lineage: [
      { gen: 'Gen 3 · 母代候选', id: 'OB-CNS-0428', note: '活性优异但 HLM 31.5 min 偏短', status: '已验证' },
      { gen: 'Gen 4 · 精准迭代', id: 'OB-CNS-0451', note: '2-氟阻断代谢 + 氧杂环丁烷降 hERG', status: '合成排期中' },
    ],
    comments: [
      { id: 'c451-1', author: 'AI 主动学习引擎', role: 'System', time: '1小时前', text: '基于 OB-CNS-0428 肝微粒体实测偏差触发局部生成微调，本分子在帕累托前沿综合排名第 1。', tag: 'DMTA 迭代' },
    ],
  },
  {
    id: 'OB-CNS-0377',
    name: 'NLRP3-Bicyclic-Quinoline-03',
    modality: '小分子',
    pipeline: '中枢神经靶点管线 · CNS-NLRP3 / 缺血保护候选',
    target: 'NLRP3 NACHT 口袋',
    stage: '已淘汰',
    decisionStatus: '已淘汰',
    paretoScore: 62.1,
    potencySummary: 'IC50: 31.0 nM (实测 185 nM)',
    druglikeness: 'CNS MPO: 3.4 / QED: 0.61',
    confidenceLevel: '低置信预警',
    hasPendingWetLabUpdate: false,
    formula: 'C24H18ClN5O',
    mw: 427.89,
    clogP: 4.35,
    tpsa: 61.2,
    sites: [
      {
        id: 's377-1',
        label: '氯代喹啉稠环',
        type: '淘汰归因位点',
        locked: false,
        x: 220,
        y: 150,
        impact: '高亲脂性 (cLogP 4.35) 导致严重非特异性血浆蛋白结合 (>99.4%) 与 hERG 强抑制 (IC50 1.9 μM)。',
        metricTags: ['hERG红线 ✖', '高蛋白结合'],
      },
    ],
    residues: [
      { id: 'r377-1', name: 'Phe410', interaction: '过强疏水非特异性粘附', deltaG: '-3.9 kcal/mol', stability: '72% 模拟帧稳定', siteId: 's377-1', note: '溶解度差导致实际游离药物浓度不足。' },
    ],
    metrics: [
      {
        id: 'm377-1',
        group: '早期安全性与可合成性',
        name: 'hERG 心脏钾通道抑制 IC50',
        unit: 'μM',
        aiPred: '8.5',
        ciRange: '1.8 – 22.0',
        confidence: '外推区低置信',
        wetVal: '1.9',
        updatedWetVal: '1.9',
        deviation: '-77.6%',
        isAlert: true,
        batch: 'TOX-HERG-1102',
        condition: 'CHO-hERG 膜片钳',
        rawNote: '触发安全红线（<5 μM），已作为负样本回流至模型训练集。',
      },
    ],
    radarCompare: {
      axes: ['靶点活性', '中枢渗透', '代谢稳定', '水溶性', '安全性窗口', '可合成性'],
      current: [68, 55, 58, 41, 25, 80],
      referenceName: '临床参照物 MCC950',
      reference: [90, 52, 74, 82, 65, 85],
    },
    retrosynthesis: [
      {
        routeId: 'A',
        name: '路线 A：喹啉亲核取代（3 步）',
        saScore: '2.1 / 10',
        totalYield: '56.0%',
        estDays: '4 个工作日',
        estCost: '¥3,100 / 100mg',
        steps: [
          { step: 'Step 1-3', reaction: '氯代喹啉与氨基杂环偶联', reagent: 'DIPEA, DMF', yield: '56%', stock: '商业现货' },
        ],
      },
    ],
    similarMolecules: [
      { id: 'OB-CNS-0428', similarity: '58%', diff: '已由五元手性内酰胺母核替代本双环喹啉系列', activity: '显著更优', tag: '替代方向' },
    ],
    risks: [
      { id: 'r377-r1', title: 'hERG 心脏毒性红线超标 (1.9 μM)', level: 'high', status: '实测触发淘汰标准，数据已回流模型纠偏', checked: true },
    ],
    lineage: [
      { gen: 'Gen 1 · 早期探索', id: 'OB-CNS-0377', note: '双环喹啉系列因 hERG 与低溶解度整体淘汰', status: '已淘汰' },
    ],
    comments: [
      { id: 'c377-1', author: '赵博士 (早期毒理)', role: 'Toxicology', time: '5天前', text: 'hERG IC50 仅 1.9 μM 且水溶性 <5 μM，建议全系列淘汰，保留负样本用于模型校准。', tag: '淘汰结论' },
    ],
  },
];

const ELIMINATE_REASONS = [
  '靶点活性不足',
  'PK / BBB 中枢渗透缺陷',
  'hERG / 安全性红线风险',
  '合成难度高 / 成本不可控',
  'FTO 专利冲突风险',
];

// ============================================================================
// 2. 辅助视觉子组件：交互式 2D 结构 / 多肽序列 & 3D 口袋 SVG 画布
// ============================================================================
const StructureAndPocketViewer = ({
  candidate,
  viewMode,
  selectedSiteId,
  highlightedResidueSiteId,
  onSelectSite,
  onToggleSiteLock,
}) => {
  const isPeptide = candidate.modality === '多肽';

  return (
    <div className="relative w-full h-56 bg-slate-900 rounded-lg border border-slate-700 overflow-hidden select-none flex flex-col justify-between">
      {/* 顶部微标尺与图例 */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-800/80 border-b border-slate-700/80 text-[11px] text-slate-300 z-10">
        <div className="flex items-center gap-2">
          <span className="font-mono text-teal-400 font-semibold">{candidate.formula}</span>
          <span className="text-slate-500">|</span>
          <span>MW: {candidate.mw}</span>
          {!isPeptide && (
            <>
              <span className="text-slate-500">|</span>
              <span>cLogP: {candidate.clogP}</span>
              <span className="text-slate-500">|</span>
              <span>TPSA: {candidate.tpsa} Å²</span>
            </>
          )}
        </div>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700 text-slate-300">
          点击高亮位点查看构效影响
        </span>
      </div>

      {/* SVG 交互渲染画布 */}
      <svg viewBox="0 0 520 220" className="w-full h-full">
        <defs>
          <radialGradient id="pocketGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0d9488" stopOpacity="0.32" />
            <stop offset="65%" stopColor="#3b82f6" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
          </radialGradient>
          <pattern id="gridPattern" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#1e293b" strokeWidth="1" />
          </pattern>
        </defs>

        {/* 精密仪器网格背景 */}
        <rect width="520" height="220" fill="url(#gridPattern)" />

        {/* 3D 口袋模式下显示蛋白表面腔体与电势热力光晕 */}
        {viewMode === '3d' && (
          <g>
            <ellipse cx="265" cy="125" rx="205" ry="82" fill="url(#pocketGlow)" />
            <path
              d="M 75,130 C 70,65 160,35 265,38 C 375,40 455,70 448,132 C 442,185 355,198 260,196 C 165,194 80,182 75,130 Z"
              fill="none"
              stroke="#2dd4bf"
              strokeWidth="1.5"
              strokeDasharray="5 4"
              opacity="0.55"
            />
            <text x="92" y="54" fill="#5eead4" fontSize="10" fontFamily="monospace">
              PDB: 7ALV · NLRP3 / PDZ2 结合腔体 (表面静电势叠加)
            </text>
            {/* 虚线氢键/堆积作用连线 */}
            <line x1="265" y1="130" x2="265" y2="186" stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="3 3" />
            <text x="272" y="185" fill="#fbbf24" fontSize="10" fontWeight="bold">
              H-Bond 2.7Å (Asp302)
            </text>
            <line x1="135" y1="105" x2="110" y2="75" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="3 3" />
            <text x="78" y="72" fill="#7dd3fc" fontSize="10">
              π-π 堆积 (Phe410)
            </text>
          </g>
        )}

        {/* 渲染小分子骨架 vs 多肽残基链 */}
        {isPeptide ? (
          <g>
            {/* 多肽骨架主链连线 */}
            <line x1="85" y1="115" x2="435" y2="115" stroke="#64748b" strokeWidth="4" strokeLinecap="round" />
            {/* 订书肽全碳桥弧线 */}
            <path
              d="M 215,115 C 215,58 315,58 315,115"
              fill="none"
              stroke="#14b8a6"
              strokeWidth="3"
              strokeDasharray="4 2"
            />
            <text x="265" y="66" textAnchor="middle" fill="#2dd4bf" fontSize="10" fontWeight="bold">
              i, i+4 全碳订书桥 (Staple)
            </text>

            {/* 残基球体节点 */}
            {[
              { x: 95, label: 'Tat', sub: '穿膜肽' },
              { x: 155, label: 'K-L', sub: '连接区' },
              { x: 215, label: 'S5*', sub: '桥接1' },
              { x: 265, label: 'S-I', sub: '螺旋核' },
              { x: 315, label: 'S5*', sub: '桥接2' },
              { x: 375, label: 'E-S', sub: '极性区' },
              { x: 430, label: 'D-V', sub: 'C端锚定' },
            ].map((res, idx) => (
              <g key={idx}>
                <circle cx={res.x} cy="115" r="20" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.5" />
                <text x={res.x} y="113" textAnchor="middle" fill="#f8fafc" fontSize="10" fontWeight="bold">
                  {res.label}
                </text>
                <text x={res.x} y="124" textAnchor="middle" fill="#94a3b8" fontSize="8">
                  {res.sub}
                </text>
              </g>
            ))}
          </g>
        ) : (
          <g stroke="#cbd5e1" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
            {/* 左侧 R1 吡啶环 */}
            <polygon points="105,90 135,72 165,90 165,125 135,142 105,125" stroke="#38bdf8" />
            <line x1="112" y1="94" x2="135" y2="80" stroke="#38bdf8" strokeWidth="1.5" />
            <line x1="158" y1="94" x2="158" y2="121" stroke="#38bdf8" strokeWidth="1.5" />
            <text x="135" y="111" textAnchor="middle" fill="#7dd3fc" stroke="none" fontSize="10" fontWeight="bold">
              N · CF3
            </text>
            {/* 连接键 */}
            <line x1="165" y1="108" x2="215" y2="108" />
            {/* 中央手性内酰胺五元母核 */}
            <polygon points="215,108 245,82 285,92 285,132 245,140" stroke="#2dd4bf" strokeWidth="2.6" />
            <text x="252" y="115" textAnchor="middle" fill="#5eead4" stroke="none" fontSize="10" fontWeight="bold">
              Lactam
            </text>
            {/* 羰基双键 */}
            <line x1="243" y1="82" x2="243" y2="60" stroke="#f87171" />
            <line x1="248" y1="82" x2="248" y2="60" stroke="#f87171" />
            <text x="245" y="54" textAnchor="middle" fill="#fca5a5" stroke="none" fontSize="10" fontWeight="bold">
              O
            </text>
            {/* 右侧连接与 R2 尾链 */}
            <line x1="285" y1="112" x2="335" y2="112" />
            <text x="310" y="104" textAnchor="middle" fill="#e2e8f0" stroke="none" fontSize="9">
              NH-SO2
            </text>
            <polygon points="335,112 370,92 405,112 390,145 350,145" stroke="#fbbf24" />
            <text x="370" y="123" textAnchor="middle" fill="#fde68a" stroke="none" fontSize="10" fontWeight="bold">
              R2 尾链
            </text>
          </g>
        )}

        {/* 交互式可点击位点热点标记 */}
        {candidate.sites.map((site) => {
          const isSelected = site.id === selectedSiteId;
          const isResHighlighted = site.id === highlightedResidueSiteId;
          const cy = isPeptide ? 155 : site.y;
          return (
            <g
              key={site.id}
              onClick={() => onSelectSite(site.id)}
              className="cursor-pointer transition-transform"
            >
              {(isSelected || isResHighlighted) && (
                <circle
                  cx={site.x}
                  cy={cy}
                  r="19"
                  fill="none"
                  stroke={isResHighlighted ? '#f59e0b' : '#2dd4bf'}
                  strokeWidth="2"
                  strokeDasharray="3 2"
                />
              )}
              <circle
                cx={site.x}
                cy={cy}
                r="12"
                fill={site.locked ? '#0f766e' : isSelected ? '#4f46e5' : '#334155'}
                stroke={isSelected ? '#ffffff' : '#94a3b8'}
                strokeWidth="1.8"
              />
              <text
                x={site.x}
                y={cy + 3.5}
                textAnchor="middle"
                fill="#ffffff"
                fontSize="9"
                fontWeight="bold"
              >
                {site.locked ? '锁' : '改'}
              </text>
            </g>
          );
        })}
      </svg>

      {/* 底部当前选中位点交互条 */}
      {(() => {
        const activeSite = candidate.sites.find((s) => s.id === selectedSiteId) || candidate.sites[0];
        if (!activeSite) return null;
        return (
          <div className="px-3 py-2 bg-slate-800/95 border-t border-slate-700 flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-white truncate">{activeSite.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                    activeSite.locked
                      ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                      : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                  }`}
                >
                  {activeSite.locked ? '已锁定核心结构' : activeSite.type}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 truncate mt-0.5" title={activeSite.impact}>
                {activeSite.impact}
              </p>
            </div>
            <button
              onClick={() => onToggleSiteLock(activeSite.id)}
              className={`shrink-0 px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                activeSite.locked
                  ? 'bg-slate-700 hover:bg-slate-600 text-slate-200'
                  : 'bg-teal-600 hover:bg-teal-500 text-white'
              }`}
            >
              {activeSite.locked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
              {activeSite.locked ? '解锁位点' : '锁定母核'}
            </button>
          </div>
        );
      })()}
    </div>
  );
};

// ============================================================================
// 3. 辅助视觉子组件：多目标帕累托雷达对比 SVG 图
// ============================================================================
const ParetoRadarChart = ({ radarData, candidateName }) => {
  const { axes, current, referenceName, reference } = radarData;
  const cx = 160;
  const cy = 125;
  const maxR = 85;
  const count = axes.length;

  const getPoint = (index, value) => {
    const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
    const r = (value / 100) * maxR;
    return `${cx + r * Math.cos(angle)},${cy + r * Math.sin(angle)}`;
  };

  const currentPoly = current.map((v, i) => getPoint(i, v)).join(' ');
  const refPoly = reference.map((v, i) => getPoint(i, v)).join(' ');

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col items-center">
      <div className="w-full flex items-center justify-between mb-1">
        <span className="text-xs font-bold text-slate-800">多目标帕累托属性权衡雷达图</span>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="flex items-center gap-1 text-indigo-700 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 inline-block" />
            {candidateName}
          </span>
          <span className="flex items-center gap-1 text-slate-500">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
            {referenceName}
          </span>
        </div>
      </div>

      <svg viewBox="0 0 320 250" className="w-full max-w-sm h-52">
        {/* 同心六边形网格 */}
        {[25, 50, 75, 100].map((level) => {
          const pts = axes.map((_, i) => getPoint(i, level)).join(' ');
          return (
            <polygon
              key={level}
              points={pts}
              fill="none"
              stroke="#e2e8f0"
              strokeWidth="1"
            />
          );
        })}

        {/* 轴线与标签 */}
        {axes.map((axis, i) => {
          const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
          const x2 = cx + maxR * Math.cos(angle);
          const y2 = cy + maxR * Math.sin(angle);
          const lx = cx + (maxR + 22) * Math.cos(angle);
          const ly = cy + (maxR + 16) * Math.sin(angle);
          return (
            <g key={axis}>
              <line x1={cx} y1={cy} x2={x2} y2={y2} stroke="#cbd5e1" strokeWidth="1" />
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="middle"
                fill="#334155"
                fontSize="10"
                fontWeight="600"
              >
                {axis}
              </text>
            </g>
          );
        })}

        {/* 参照分子多边形 */}
        <polygon
          points={refPoly}
          fill="#f59e0b"
          fillOpacity="0.14"
          stroke="#f59e0b"
          strokeWidth="1.8"
          strokeDasharray="4 2"
        />

        {/* 当前候选物多边形 */}
        <polygon
          points={currentPoly}
          fill="#4f46e5"
          fillOpacity="0.22"
          stroke="#4f46e5"
          strokeWidth="2.2"
        />
        {current.map((v, i) => {
          const [px, py] = getPoint(i, v).split(',');
          return <circle key={i} cx={px} cy={py} r="3.5" fill="#4f46e5" />;
        })}
      </svg>

      {/* 维度明细对照条 */}
      <div className="w-full grid grid-cols-3 gap-2 mt-1 pt-2 border-t border-slate-100 text-[11px]">
        {axes.map((ax, i) => {
          const diff = current[i] - reference[i];
          return (
            <div key={ax} className="flex items-center justify-between bg-slate-50 px-2 py-1 rounded">
              <span className="text-slate-600">{ax}</span>
              <span className={`font-mono font-semibold ${diff >= 0 ? 'text-emerald-600' : 'text-amber-600'}`}>
                {current[i]} ({diff >= 0 ? `+${diff}` : diff})
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// 4. 主应用组件：分子多维证据舱全视口驾驶舱 (100vh)
// ============================================================================
export default function App() {
  const [candidates, setCandidates] = useState(INITIAL_CANDIDATES);
  const [modalityFilter, setModalityFilter] = useState('全部');
  const [selectedId, setSelectedId] = useState('OB-CNS-0428');
  const [wetLabSynced, setWetLabSynced] = useState(false);

  // 视图与抽屉状态
  const [topViewMode, setTopViewMode] = useState('workspace'); // 'workspace' | 'lineage'
  const [structureTab, setStructureTab] = useState('2d'); // '2d' | '3d'
  const [centerTab, setCenterTab] = useState('drywet'); // 'drywet' | 'radar' | 'retro'
  const [selectedRetroIdx, setSelectedRetroIdx] = useState(0);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(true);

  // 交互高亮状态
  const [selectedSiteId, setSelectedSiteId] = useState('site-r1');
  const [highlightedResidueSiteId, setHighlightedResidueSiteId] = useState(null);
  const [expandedMetricIds, setExpandedMetricIds] = useState(['m-hlm']);

  // 评审与弹窗状态
  const [commentInput, setCommentInput] = useState('');
  const [showEliminateModal, setShowEliminateModal] = useState(false);
  const [eliminateReason, setEliminateReason] = useState(ELIMINATE_REASONS[0]);
  const [eliminateNote, setEliminateNote] = useState('');
  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [dispatchTaskType, setDispatchTaskType] = useState('定制合成 + 肝微粒体稳定性 + 脑血比 PK 验证');
  const [dispatchPriority, setDispatchPriority] = useState('P0 · 加急 (5日内回流)');
  const [toastMsg, setToastMsg] = useState(null);

  const triggerToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3200);
  };

  // 过滤后的候选列表
  const filteredCandidates = useMemo(() => {
    if (modalityFilter === '全部') return candidates;
    return candidates.filter((c) => c.modality === modalityFilter);
  }, [candidates, modalityFilter]);

  const currentCandidate = useMemo(() => {
    return (
      filteredCandidates.find((c) => c.id === selectedId) ||
      filteredCandidates[0] ||
      candidates[0]
    );
  }, [filteredCandidates, selectedId, candidates]);

  const currentIndex = filteredCandidates.findIndex((c) => c.id === currentCandidate.id);

  // 切换候选物时同步默认位点
  const handleSelectCandidate = (id) => {
    setSelectedId(id);
    setSelectedRetroIdx(0);
    setHighlightedResidueSiteId(null);
    const target = candidates.find((c) => c.id === id);
    if (target && target.sites.length > 0) {
      setSelectedSiteId(target.sites[0].id);
    }
  };

  const handlePrevCandidate = () => {
    if (filteredCandidates.length <= 1) return;
    const prevIdx = (currentIndex - 1 + filteredCandidates.length) % filteredCandidates.length;
    handleSelectCandidate(filteredCandidates[prevIdx].id);
  };

  const handleNextCandidate = () => {
    if (filteredCandidates.length <= 1) return;
    const nextIdx = (currentIndex + 1) % filteredCandidates.length;
    handleSelectCandidate(filteredCandidates[nextIdx].id);
  };

  // 同步新回流湿实验数据
  const handleSyncWetLab = () => {
    setWetLabSynced(true);
    setCandidates((prev) =>
      prev.map((c) =>
        c.id === 'OB-CNS-0428'
          ? {
              ...c,
              hasPendingWetLabUpdate: false,
              potencySummary: 'IC50: 14.2 nM (实测 16.1 nM)',
              comments: [
                {
                  id: `sys-${Date.now()}`,
                  author: 'LIMS 湿实验自动回流',
                  role: 'System',
                  time: '刚刚',
                  text: '已同步大鼠脑血比 Kp,uu (0.42) 与 hERG 膜片钳 (14.8 μM) 实测结果，模型权重快照已排队更新。',
                  tag: '数据回流',
                },
                ...c.comments,
              ],
            }
          : c
      )
    );
    triggerToast('已同步 2 项最新湿实验数据（Kp,uu 与 hERG），偏差指标已刷新！');
  };

  // 切换位点锁定状态并记录审计
  const handleToggleSiteLock = (siteId) => {
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.id !== currentCandidate.id) return c;
        let toggledLabel = '';
        let nextLocked = false;
        const updatedSites = c.sites.map((s) => {
          if (s.id === siteId) {
            toggledLabel = s.label;
            nextLocked = !s.locked;
            return { ...s, locked: nextLocked };
          }
          return s;
        });
        return {
          ...c,
          sites: updatedSites,
          comments: [
            {
              id: `lock-${Date.now()}`,
              author: '当前评审专家',
              role: 'Reviewer',
              time: '刚刚',
              text: `${nextLocked ? '锁定核心结构位点' : '解锁结构位点'}：【${toggledLabel}】，已同步至生成约束规则。`,
              tag: nextLocked ? '位点锁定' : '位点解锁',
            },
            ...c.comments,
          ],
        };
      })
    );
    triggerToast('结构位点约束状态已更新并写入审计流');
  };

  // 切换指标展开详情
  const toggleMetricExpand = (metricId) => {
    setExpandedMetricIds((prev) =>
      prev.includes(metricId) ? prev.filter((id) => id !== metricId) : [...prev, metricId]
    );
  };

  // 风险核查切换
  const handleToggleRiskCheck = (riskId) => {
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.id !== currentCandidate.id) return c;
        return {
          ...c,
          risks: c.risks.map((r) => (r.id === riskId ? { ...r, checked: !r.checked } : r)),
        };
      })
    );
  };

  // 更新候选决策状态
  const handleDecisionChange = (newStatus, extraNote = '') => {
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.id !== currentCandidate.id) return c;
        return {
          ...c,
          decisionStatus: newStatus,
          stage: newStatus === '已淘汰' ? '已淘汰' : newStatus === '已锁定进入下一轮' ? '已锁定母核' : c.stage,
          comments: [
            {
              id: `dec-${Date.now()}`,
              author: '当前评审专家',
              role: 'Lead Reviewer',
              time: '刚刚',
              text: `将候选物状态变更为【${newStatus}】${extraNote ? ` · 原因：${extraNote}` : ''}`,
              tag: '决策变更',
            },
            ...c.comments,
          ],
        };
      })
    );
    triggerToast(`候选物 ${currentCandidate.id} 已标记为「${newStatus}」`);
  };

  // 提交评审批注
  const handleAddComment = (e) => {
    e.preventDefault();
    if (!commentInput.trim()) return;
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.id !== currentCandidate.id) return c;
        return {
          ...c,
          comments: [
            {
              id: `msg-${Date.now()}`,
              author: '我 (研发评审席)',
              role: 'Team',
              time: '刚刚',
              text: commentInput.trim(),
              tag: '评审意见',
            },
            ...c.comments,
          ],
        };
      })
    );
    setCommentInput('');
    triggerToast('评审批注已发布至团队审计流');
  };

  // 提交实验工单
  const handleConfirmDispatch = () => {
    setShowDispatchModal(false);
    handleDecisionChange('实验排期中', `已派发工单：${dispatchTaskType} (${dispatchPriority})`);
  };

  // 状态胶囊颜色映射
  const getStatusBadgeStyle = (status) => {
    switch (status) {
      case '已锁定母核':
      case '已锁定进入下一轮':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case '湿实测已回流':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case '实验排期中':
      case '保留观察':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case '已淘汰':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  const pendingUpdateCandidate = candidates.find((c) => c.id === 'OB-CNS-0428');

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-100 text-slate-900 font-sans select-none">
      {/* ====================================================================
          1. 顶部上下文与决策状态栏 (Sticky Context Header)
      ==================================================================== */}
      <header className="h-14 shrink-0 bg-slate-900 text-white border-b border-slate-800 px-4 flex items-center justify-between gap-3 z-20">
        {/* 左侧：管线标识 + 模态筛选 + 候选物切换器 */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-md bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300">
              <Microscope className="w-4 h-4" />
            </div>
            <div className="hidden xl:block">
              <div className="text-[11px] text-teal-400 font-semibold leading-none">
                AI 化合物发现 · 多维证据舱
              </div>
              <div className="text-xs text-slate-300 font-medium truncate max-w-[230px] mt-0.5">
                {currentCandidate.pipeline}
              </div>
            </div>
          </div>

          <div className="h-6 w-px bg-slate-700 hidden sm:block" />

          {/* 模态切换胶囊 */}
          <div className="flex items-center bg-slate-800 p-0.5 rounded-md border border-slate-700 text-xs shrink-0">
            {['全部', '小分子', '多肽'].map((mod) => (
              <button
                key={mod}
                onClick={() => {
                  setModalityFilter(mod);
                  const nextList = mod === '全部' ? candidates : candidates.filter((c) => c.modality === mod);
                  if (nextList.length > 0 && !nextList.some((c) => c.id === selectedId)) {
                    handleSelectCandidate(nextList[0].id);
                  }
                }}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  modalityFilter === mod
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {mod}
              </button>
            ))}
          </div>

          {/* 候选物切换器 (上一个 / 下拉选择 / 下一个) */}
          <div className="flex items-center gap-1 bg-slate-800 border border-slate-700 rounded-md px-1.5 py-1">
            <button
              onClick={handlePrevCandidate}
              title="上一个候选物"
              className="p-1 rounded hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>

            <div className="relative flex items-center">
              <select
                value={currentCandidate.id}
                onChange={(e) => handleSelectCandidate(e.target.value)}
                className="bg-transparent text-xs font-semibold text-white pr-5 pl-1 py-0.5 appearance-none focus:outline-none cursor-pointer max-w-[210px] truncate"
              >
                {filteredCandidates.map((c) => (
                  <option key={c.id} value={c.id} className="bg-slate-900 text-white">
                    {c.id} · {c.name} ({c.modality})
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none -ml-4" />
            </div>

            <span
              className={`hidden md:inline-block text-[10px] px-1.5 py-0.5 rounded font-semibold ml-1 ${
                currentCandidate.modality === '多肽'
                  ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                  : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
              }`}
            >
              {currentCandidate.modality}
            </span>

            <button
              onClick={handleNextCandidate}
              title="下一个候选物"
              className="p-1 rounded hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer ml-0.5"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 中部：版本快照徽章 + 新湿实验数据回流触发按钮 */}
        <div className="hidden lg:flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-800/90 border border-slate-700 text-[11px] text-slate-300">
            <Cpu className="w-3.5 h-3.5 text-indigo-400" />
            <span>预测模型:</span>
            <span className="font-mono text-indigo-300 font-semibold">OpenBot-MolDiff v2.4</span>
          </div>

          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-800/90 border border-slate-700 text-[11px] text-slate-300">
            <Database className="w-3.5 h-3.5 text-slate-400" />
            <span>实验快照:</span>
            <span className="font-mono text-slate-200">2026-12-03</span>
          </div>

          {!wetLabSynced && pendingUpdateCandidate?.hasPendingWetLabUpdate ? (
            <button
              onClick={handleSyncWetLab}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-200 text-[11px] font-semibold animate-pulse cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>新湿实验数据回流 (+2 项) · 点击同步更新</span>
            </button>
          ) : (
            <span className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px]">
              <CheckCircle2 className="w-3 h-3" />
              <span>干湿数据已对齐</span>
            </span>
          )}
        </div>

        {/* 右侧：决策状态胶囊 & 快捷视图切换 */}
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`text-xs px-2.5 py-1 rounded-full font-semibold border ${getStatusBadgeStyle(
              currentCandidate.decisionStatus
            )}`}
          >
            {currentCandidate.decisionStatus}
          </span>

          <div className="flex items-center bg-slate-800 p-0.5 rounded-md border border-slate-700 text-xs">
            <button
              onClick={() => setTopViewMode('workspace')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                topViewMode === 'workspace'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>证据舱工作台</span>
            </button>
            <button
              onClick={() => setTopViewMode('lineage')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                topViewMode === 'lineage'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <GitBranch className="w-3 h-3" />
              <span>DMTA 演化血缘</span>
            </button>
          </div>

          <button
            onClick={() => setRightDrawerOpen(!rightDrawerOpen)}
            title={rightDrawerOpen ? '收起右侧决策抽屉' : '展开右侧决策抽屉'}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300 cursor-pointer"
          >
            {rightDrawerOpen ? '收起右栏' : '展开右栏'}
          </button>
        </div>
      </header>

      {/* ====================================================================
          可选顶层切换视图：DMTA 演化血缘闭环视图
      ==================================================================== */}
      {topViewMode === 'lineage' ? (
        <main className="flex-1 overflow-y-auto p-5 bg-slate-50">
          <div className="max-w-5xl mx-auto space-y-4">
            <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-indigo-600" />
                  DMTA 干湿闭环演化血缘图谱 · {currentCandidate.id} ({currentCandidate.name})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  追踪“设计 (Design) → 合成 (Make) → 测试 (Test) → 分析 (Analyze)”全代际分子结构跃迁与模型版本迭代
                </p>
              </div>
              <button
                onClick={() => setTopViewMode('workspace')}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                返回分子证据舱
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {currentCandidate.lineage.map((node, idx) => (
                <div
                  key={node.id}
                  className={`p-4 rounded-xl border flex flex-col justify-between bg-white shadow-xs ${
                    node.id === currentCandidate.id
                      ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'border-slate-200'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-2">
                      <span className="font-bold text-indigo-600">{node.gen}</span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                        {node.status}
                      </span>
                    </div>
                    <div className="font-mono text-sm font-bold text-slate-900 mb-1.5">{node.id}</div>
                    <p className="text-xs text-slate-600 leading-relaxed">{node.note}</p>
                  </div>
                  <div className="mt-4 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                    <span>迭代轮次 #{idx + 1}</span>
                    {candidates.some((c) => c.id === node.id) && (
                      <button
                        onClick={() => {
                          handleSelectCandidate(node.id);
                          setTopViewMode('workspace');
                        }}
                        className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                      >
                        载入证据舱 →
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </main>
      ) : (
        /* ====================================================================
           2. 主体三栏协同工作台 (100vh 内部独立滚动)
        ==================================================================== */
        <main className="flex-1 min-h-0 flex overflow-hidden">
          {/* ------------------------------------------------------------------
              左栏：结构 / 序列与 3D 口袋结合视图 (约 31%)
          ------------------------------------------------------------------ */}
          <section className="w-[31%] min-w-[340px] max-w-[440px] h-full flex flex-col bg-white border-r border-slate-200 overflow-hidden">
            {/* 左栏头部标签切换 */}
            <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between shrink-0 bg-slate-50/70">
              <div className="flex items-center gap-1.5">
                <Target className="w-4 h-4 text-teal-600" />
                <span className="text-xs font-bold text-slate-800">
                  {currentCandidate.modality === '多肽' ? '序列修饰与口袋结合' : '结构与 3D 口袋结合'}
                </span>
              </div>
              <div className="flex items-center bg-slate-200/80 p-0.5 rounded text-[11px]">
                <button
                  onClick={() => setStructureTab('2d')}
                  className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                    structureTab === '2d' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  2D 结构/序列
                </button>
                <button
                  onClick={() => setStructureTab('3d')}
                  className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                    structureTab === '3d' ? 'bg-white text-teal-700 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  3D 口袋构象
                </button>
              </div>
            </div>

            {/* 左栏可滚动内容区 */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
              {/* 交互式结构/口袋画布 */}
              <StructureAndPocketViewer
                candidate={currentCandidate}
                viewMode={structureTab}
                selectedSiteId={selectedSiteId}
                highlightedResidueSiteId={highlightedResidueSiteId}
                onSelectSite={(sid) => {
                  setSelectedSiteId(sid);
                  setHighlightedResidueSiteId(null);
                }}
                onToggleSiteLock={handleToggleSiteLock}
              />

              {/* 修饰位点与官能团列表 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    可交互结构位点 / 药效团 ({currentCandidate.sites.length})
                  </span>
                  <span className="text-[10px] text-slate-400">支持锁定母核约束</span>
                </div>
                <div className="space-y-1.5">
                  {currentCandidate.sites.map((site) => {
                    const active = site.id === selectedSiteId;
                    return (
                      <div
                        key={site.id}
                        onClick={() => setSelectedSiteId(site.id)}
                        className={`p-2 rounded-lg border text-xs transition-all cursor-pointer ${
                          active
                            ? 'bg-indigo-50/70 border-indigo-300 shadow-2xs'
                            : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                site.locked ? 'bg-teal-500' : 'bg-indigo-500'
                              }`}
                            />
                            {site.label}
                          </span>
                          <div className="flex items-center gap-1">
                            {site.metricTags.map((tag) => (
                              <span
                                key={tag}
                                className="text-[10px] px-1.5 py-0.2 rounded bg-white border border-slate-200 text-slate-600 font-medium"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1 leading-snug">{site.impact}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 关键靶点口袋残基相互作用列表 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    关键口袋残基相互作用 ({currentCandidate.target})
                  </span>
                  <span className="text-[10px] text-teal-600 font-medium">点击定位构象</span>
                </div>
                <div className="space-y-1.5">
                  {currentCandidate.residues.map((res) => {
                    const isHighlighted = highlightedResidueSiteId === res.siteId;
                    return (
                      <div
                        key={res.id}
                        onClick={() => {
                          setStructureTab('3d');
                          setSelectedSiteId(res.siteId);
                          setHighlightedResidueSiteId(res.siteId);
                        }}
                        className={`p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                          isHighlighted
                            ? 'bg-amber-50 border-amber-300'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-slate-800">{res.name}</span>
                          <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded">
                            ΔG {res.deltaG}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-600 mt-1">
                          <span>{res.interaction}</span>
                          <span className="text-slate-400">{res.stability}</span>
                        </div>
                        <p className="text-[10px] text-slate-500 mt-0.5">{res.note}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* ------------------------------------------------------------------
              中栏：多维指标与干湿实验同屏对照区 (自适应主栏)
          ------------------------------------------------------------------ */}
          <section className="flex-1 min-w-0 h-full flex flex-col bg-slate-50 overflow-hidden">
            {/* 顶部 4 枚核心摘要 KPI 卡 */}
            <div className="p-3.5 pb-2.5 shrink-0 grid grid-cols-2 xl:grid-cols-4 gap-2.5 bg-white border-b border-slate-200">
              <div className="p-2.5 rounded-lg bg-indigo-50/60 border border-indigo-100">
                <div className="text-[11px] text-indigo-700 font-medium flex items-center justify-between">
                  <span>综合帕累托得分</span>
                  <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                </div>
                <div className="text-lg font-extrabold text-indigo-950 font-mono mt-0.5">
                  {currentCandidate.paretoScore}
                  <span className="text-xs font-normal text-indigo-600"> / 100</span>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-100">
                <div className="text-[11px] text-emerald-700 font-medium flex items-center justify-between">
                  <span>靶点结合亲和力</span>
                  <Activity className="w-3.5 h-3.5 text-emerald-600" />
                </div>
                <div className="text-xs font-bold text-emerald-950 mt-1.5 truncate" title={currentCandidate.potencySummary}>
                  {currentCandidate.potencySummary}
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-600 font-medium flex items-center justify-between">
                  <span>成药性与递送特征</span>
                  <Sliders className="w-3.5 h-3.5 text-slate-500" />
                </div>
                <div className="text-xs font-bold text-slate-900 mt-1.5 truncate" title={currentCandidate.druglikeness}>
                  {currentCandidate.druglikeness}
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-amber-50/60 border border-amber-200/80">
                <div className="text-[11px] text-amber-800 font-medium flex items-center justify-between">
                  <span>模型预测置信度</span>
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                </div>
                <div className="text-xs font-bold text-amber-950 mt-1.5">
                  {currentCandidate.confidenceLevel}
                </div>
              </div>
            </div>

            {/* 中栏子视图 Tab 导航 */}
            <div className="px-3.5 py-2 bg-white border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'drywet', label: '多维指标与干湿同屏对照', icon: FlaskConical },
                  { id: 'radar', label: '多目标帕累托雷达对比', icon: BarChart3 },
                  { id: 'retro', label: '逆合成路线与可合成性', icon: Compass },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = centerTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setCenterTab(tab.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                onClick={() => setShowDispatchModal(true)}
                className="px-2.5 py-1.5 rounded-md bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-1 shadow-2xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>派发合成/湿实验工单</span>
              </button>
            </div>

            {/* 中栏可滚动主工作区 */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
              {/* TAB 1: 多维指标与干湿实验同屏对照 */}
              {centerTab === 'drywet' && (
                <>
                  {/* 表头说明条 */}
                  <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
                    <span>点击任意指标行展开实验批次、测定条件与原始记录</span>
                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-indigo-500" /> AI 预测 + 置信区间
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" /> 湿实验实测
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-rose-500" /> 偏差超阈值预警
                      </span>
                    </div>
                  </div>

                  {/* 按分组渲染指标卡片 */}
                  {Array.from(new Set(currentCandidate.metrics.map((m) => m.group))).map((groupName) => (
                    <div key={groupName} className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
                      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800 flex items-center justify-between">
                        <span>{groupName}</span>
                        <span className="text-[11px] font-normal text-slate-400">
                          干实验预测 vs. 湿实验实测
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {currentCandidate.metrics
                          .filter((m) => m.group === groupName)
                          .map((metric) => {
                            const isExpanded = expandedMetricIds.includes(metric.id);
                            const displayWet = wetLabSynced ? metric.updatedWetVal : metric.wetVal;
                            const isPendingWet = displayWet.includes('待') || displayWet.includes('合成中');

                            return (
                              <div key={metric.id} className="transition-colors hover:bg-slate-50/80">
                                <div
                                  onClick={() => toggleMetricExpand(metric.id)}
                                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer"
                                >
                                  {/* 指标名称与置信度标签 */}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      {isExpanded ? (
                                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      ) : (
                                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      )}
                                      <span className="text-xs font-semibold text-slate-900 truncate">
                                        {metric.name}
                                      </span>
                                      <span
                                        className={`text-[10px] px-1.5 py-0.2 rounded font-medium shrink-0 ${
                                          metric.confidence.includes('外推')
                                            ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                            : metric.confidence === '高置信'
                                            ? 'bg-indigo-50 text-indigo-700'
                                            : 'bg-slate-100 text-slate-600'
                                        }`}
                                      >
                                        {metric.confidence}
                                      </span>
                                    </div>
                                    <div className="pl-5 mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                                      <span>
                                        AI 预测:{' '}
                                        <strong className="font-mono text-indigo-700">
                                          {metric.aiPred} {metric.unit}
                                        </strong>
                                      </span>
                                      <span className="text-slate-300">|</span>
                                      <span className="font-mono text-[10px] text-slate-400">
                                        95% CI: [{metric.ciRange}]
                                      </span>
                                    </div>
                                  </div>

                                  {/* 右侧湿实验实测值与偏差 badge */}
                                  <div className="flex items-center gap-2.5 shrink-0">
                                    <div className="text-right">
                                      <div className="text-[10px] text-slate-400">湿实验实测</div>
                                      <div
                                        className={`text-xs font-mono font-bold ${
                                          isPendingWet
                                            ? 'text-amber-600'
                                            : metric.isAlert
                                            ? 'text-rose-600'
                                            : 'text-emerald-700'
                                        }`}
                                      >
                                        {displayWet} {!isPendingWet && metric.unit}
                                      </div>
                                    </div>

                                    <span
                                      className={`min-w-[64px] text-center text-[11px] font-mono font-bold px-2 py-1 rounded border ${
                                        isPendingWet
                                          ? 'bg-slate-100 text-slate-500 border-slate-200'
                                          : metric.isAlert
                                          ? 'bg-rose-50 text-rose-700 border-rose-300'
                                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      }`}
                                    >
                                      {isPendingWet ? '待测定' : metric.deviation}
                                    </span>
                                  </div>
                                </div>

                                {/* 展开的实验批次与原始数据抽屉 */}
                                {isExpanded && (
                                  <div className="mx-3.5 mb-2.5 p-2.5 rounded-lg bg-slate-100/90 border border-slate-200 text-[11px] space-y-1">
                                    <div className="flex items-center justify-between text-slate-700 font-medium">
                                      <span>实验批次号：{metric.batch}</span>
                                      <span className="text-indigo-600 font-mono">LIMS 原始记录已关联</span>
                                    </div>
                                    <div className="text-slate-600">
                                      <strong>测定条件：</strong>
                                      {metric.condition}
                                    </div>
                                    <div className="text-slate-600">
                                      <strong>分析备注：</strong>
                                      {metric.rawNote}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  ))}
                </>
              )}

              {/* TAB 2: 多目标帕累托雷达对比 */}
              {centerTab === 'radar' && (
                <div className="space-y-3">
                  <ParetoRadarChart
                    radarData={currentCandidate.radarCompare}
                    candidateName={currentCandidate.id}
                  />
                  <div className="bg-white p-3 rounded-lg border border-slate-200 text-xs text-slate-600 leading-relaxed">
                    <strong className="text-slate-900">帕累托前沿分析结论：</strong> 当前候选物在「靶点活性」与「中枢渗透/稳定性」维度显著优于参照标准，整体位于非支配帕累托前沿（Top 3%）。若需进一步提升综合成药窗口，建议重点优化雷达图中得分相对偏低的短板维度。
                  </div>
                </div>
              )}

              {/* TAB 3: 逆合成路线与可合成性 */}
              {centerTab === 'retro' && (
                <div className="space-y-3">
                  {/* 路线切换栏 */}
                  <div className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-slate-200">
                    <div className="flex items-center gap-2">
                      {currentCandidate.retrosynthesis.map((route, idx) => (
                        <button
                          key={route.routeId}
                          onClick={() => setSelectedRetroIdx(idx)}
                          className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                            selectedRetroIdx === idx
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          路线 {route.routeId}
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => setShowDispatchModal(true)}
                      className="px-3 py-1 rounded bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      一键下单合成
                    </button>
                  </div>

                  {(() => {
                    const activeRoute =
                      currentCandidate.retrosynthesis[selectedRetroIdx] ||
                      currentCandidate.retrosynthesis[0];
                    if (!activeRoute) return null;
                    return (
                      <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                          <div>
                            <h4 className="text-xs font-bold text-slate-900">{activeRoute.name}</h4>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              可合成性评分：{activeRoute.saScore} · 预估总收率：{activeRoute.totalYield}
                            </p>
                          </div>
                          <div className="text-right text-[11px]">
                            <div className="font-bold text-teal-700">{activeRoute.estDays}</div>
                            <div className="text-slate-500">{activeRoute.estCost}</div>
                          </div>
                        </div>

                        <div className="space-y-2">
                          {activeRoute.steps.map((st, i) => (
                            <div
                              key={i}
                              className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                            >
                              <div>
                                <div className="font-bold text-indigo-700 text-[11px]">{st.step}</div>
                                <div className="font-semibold text-slate-800 mt-0.5">{st.reaction}</div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  条件/试剂：{st.reagent}
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-mono text-[11px] font-bold">
                                  收率 {st.yield}
                                </span>
                                <div className="text-[10px] text-slate-500 mt-1">{st.stock}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          </section>

          {/* ------------------------------------------------------------------
              右栏：证据链、风险雷达与评审决策抽屉 (可折叠)
          ------------------------------------------------------------------ */}
          {rightDrawerOpen && (
            <aside className="w-[29%] min-w-[310px] max-w-[400px] h-full flex flex-col bg-white border-l border-slate-200 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between shrink-0 bg-slate-50/70">
                <div className="flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-indigo-600" />
                  <span className="text-xs font-bold text-slate-800">证据链、风险雷达与决策</span>
                </div>
                <button
                  onClick={() => setRightDrawerOpen(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  title="收起右栏"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
                {/* 1. 相似分子与参照物面板 */}
                <div>
                  <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    相似分子 / 同系物与参照物
                  </div>
                  <div className="space-y-1.5">
                    {currentCandidate.similarMolecules.map((sim) => (
                      <div key={sim.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-slate-900">{sim.id}</span>
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 font-semibold">
                              相似度 {sim.similarity}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-200 text-slate-700">
                              {sim.tag}
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1">{sim.diff}</p>
                        <div className="text-[10px] font-mono text-teal-700 font-semibold mt-0.5">
                          {sim.activity}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 2. 专利与安全性风险雷达 */}
                <div>
                  <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    专利 FTO 与安全性风险雷达
                  </div>
                  <div className="space-y-1.5">
                    {currentCandidate.risks.map((risk) => (
                      <div
                        key={risk.id}
                        className={`p-2 rounded-lg border text-xs flex items-start justify-between gap-2 ${
                          risk.level === 'high'
                            ? 'bg-rose-50/70 border-rose-200'
                            : risk.level === 'warn'
                            ? 'bg-amber-50/70 border-amber-200'
                            : 'bg-emerald-50/50 border-emerald-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 flex items-center gap-1">
                            {risk.level === 'low' ? (
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            ) : (
                              <AlertTriangle
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  risk.level === 'high' ? 'text-rose-600' : 'text-amber-600'
                                }`}
                              />
                            )}
                            <span className="truncate">{risk.title}</span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">{risk.status}</p>
                        </div>
                        <button
                          onClick={() => handleToggleRiskCheck(risk.id)}
                          className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                            risk.checked
                              ? 'bg-white text-emerald-700 border-emerald-300'
                              : 'bg-amber-600 text-white border-amber-600'
                          }`}
                        >
                          {risk.checked ? '已核查 ✓' : '标记已核查'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 3. 跨角色评审决策操作区 */}
                <div className="p-2.5 rounded-xl bg-slate-900 text-white space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-teal-400">管线门控评审结论</span>
                    <span className="text-slate-400">状态实时写入审计流</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      onClick={() => handleDecisionChange('已锁定进入下一轮', '多维指标达标，锁定进入体内核查')}
                      className="py-1.5 px-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>锁定推进</span>
                    </button>
                    <button
                      onClick={() => handleDecisionChange('保留观察', '等待补充药代/毒理复测数据')}
                      className="py-1.5 px-2 rounded bg-slate-700 hover:bg-slate-600 text-slate-100 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>保留观察</span>
                    </button>
                    <button
                      onClick={() => setShowEliminateModal(true)}
                      className="py-1.5 px-2 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>淘汰留因</span>
                    </button>
                  </div>
                </div>

                {/* 4. @协作者 评审批注与实时审计时间线 */}
                <div className="flex flex-col">
                  <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    跨角色评审记录与审计时间线 ({currentCandidate.comments.length})
                  </div>

                  <form onSubmit={handleAddComment} className="flex gap-1.5 mb-2.5">
                    <input
                      type="text"
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      placeholder="输入评审批注或 @协作者..."
                      className="flex-1 text-xs px-2.5 py-1.5 rounded-md border border-slate-300 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                    </button>
                  </form>

                  <div className="space-y-2">
                    {currentCandidate.comments.map((item) => (
                      <div key={item.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-800">{item.author}</span>
                          <div className="flex items-center gap-1.5">
                            <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 text-[10px] font-medium">
                              {item.tag}
                            </span>
                            <span className="text-slate-400 text-[10px]">{item.time}</span>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{item.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </aside>
          )}
        </main>
      )}

      {/* ====================================================================
          弹窗 1：淘汰留因弹窗 (拒绝 alert/confirm，使用结构化业务模态框)
      ==================================================================== */}
      {showEliminateModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Trash2 className="w-4 h-4 text-rose-600" />
                淘汰候选物 · {currentCandidate.id}
              </h3>
              <button onClick={() => setShowEliminateModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                请选择主要淘汰归因（将作为负样本沉淀至 DMTA 训练集）：
              </label>
              <div className="flex flex-wrap gap-1.5">
                {ELIMINATE_REASONS.map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => setEliminateReason(reason)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                      eliminateReason === reason
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {reason}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">补充说明（可选）：</label>
              <textarea
                rows={2}
                value={eliminateNote}
                onChange={(e) => setEliminateNote(e.target.value)}
                placeholder="例如：R2 亲脂性过高导致 hERG 风险超标，建议转向氧杂环丁烷系列..."
                className="w-full text-xs p-2 rounded-lg border border-slate-300 focus:outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowEliminateModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={() => {
                  handleDecisionChange(
                    '已淘汰',
                    `${eliminateReason}${eliminateNote ? ` (${eliminateNote})` : ''}`
                  );
                  setShowEliminateModal(false);
                  setEliminateNote('');
                }}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                确认淘汰并归档负样本
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          弹窗 2：一键生成合成/湿实验任务工单弹窗
      ==================================================================== */}
      {showDispatchModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <FlaskConical className="w-4 h-4 text-teal-600" />
                派发合成与湿实验验证工单 · {currentCandidate.id}
              </h3>
              <button onClick={() => setShowDispatchModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">任务组合模板：</label>
                <select
                  value={dispatchTaskType}
                  onChange={(e) => setDispatchTaskType(e.target.value)}
                  className="w-full p-2 rounded-lg border border-slate-300 bg-white font-medium"
                >
                  <option>定制合成 + 肝微粒体稳定性 + 脑血比 PK 验证</option>
                  <option>定制合成 + 生化 IC50 + 原代神经元 OGD/R 保护</option>
                  <option>放大合成 (500mg) + 小鼠 MCAO 缺血模型药效</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">排期优先级与执行方：</label>
                <select
                  value={dispatchPriority}
                  onChange={(e) => setDispatchPriority(e.target.value)}
                  className="w-full p-2 rounded-lg border border-slate-300 bg-white font-medium"
                >
                  <option>P0 · 加急 (5日内回流 · 内部自动化合成平台)</option>
                  <option>P1 · 常规 (10日内回流 · 外部合作 CRO)</option>
                </select>
              </div>

              <div className="p-2.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 text-[11px]">
                工单确认后将自动同步 LIMS 系统并绑定当前候选物结构快照，实验结果回流后自动触发模型置信度更新。
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowDispatchModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleConfirmDispatch}
                className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer"
              >
                确认下发至 LIMS 队列
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 全局轻提示 Toast */}
      {toastMsg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-slate-900 text-white px-4 py-2 rounded-full shadow-lg border border-slate-700 text-xs font-medium flex items-center gap-2 z-50">
          <CheckCircle2 className="w-4 h-4 text-teal-400" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}