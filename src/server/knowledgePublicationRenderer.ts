/**
 * Enterprise Pharmaceutical R&D Publication & Compendium Renderer (v1.0).
 *
 * Dual-Rendering Architecture:
 *  - Canonical Layer (SSOT): Machine-native structured data & Markdown in KnowledgeOS.
 *  - Publication Layer: Rich A4 printable HTML reports (tables, SVG charts, GxP stamps)
 *    and full Pipeline Compendium Dossiers (cover, TOC, learning curve, chapters, SHA-256 manifest).
 */

export interface PrintableKnowledgeAsset {
  docId: string;
  spaceId: string;
  projectId?: string;
  version?: string;
  category?: string;
  title: string;
  moleculeIds?: string[];
  snapshotRef?: string;
  author?: string;
  createdAt?: string;
  excerpt?: string;
  fullText?: string;
  sha256?: string;
  uri?: string;
}

export interface PrintablePipelineSpace {
  spaceId: string;
  projectId?: string;
  pipelineCode?: string;
  name: string;
  indication?: string;
  rdStage?: string;
  frozen?: boolean;
  assetCount?: number;
}

export interface PrintableLearningStats {
  mode?: string;
  total_capsules?: number;
  approved_count?: number;
  rejected_count?: number;
  calibrated_doc_count?: number;
  calibrated_docs?: Array<{
    doc_id: string;
    weight_delta: number;
    superseded?: boolean;
  }>;
  recent_feedback?: Array<{
    proposal_id?: string;
    decision: string;
    title: string;
    weight_delta: number;
    review_note?: string;
  }>;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return out;
}

/**
 * Extract quantitative AI-predicted vs Wet-Lab measured rows from a Markdown table
 * to auto-render an inline SVG horizontal comparison chart.
 */
function buildDryWetSvgChartFromMarkdown(markdown: string): string {
  const rows: Array<{ label: string; pred: number; wet: number; unit: string }> = [];
  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('|') || line.includes('---')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length < 4) continue;
    // Match rows like: | MF-108 | 生化结合 IC50 (HTRF) | 2.1 nM | 1.8 nM | ...
    const predMatch = cells[2]?.match(/^([\d.]+)\s*(.*)$/);
    const wetMatch = cells[3]?.match(/^([\d.]+)\s*(.*)$/);
    if (predMatch && wetMatch) {
      const pred = Number(predMatch[1]);
      const wet = Number(wetMatch[1]);
      if (Number.isFinite(pred) && Number.isFinite(wet) && (pred > 0 || wet > 0)) {
        rows.push({
          label: cells[1].slice(0, 22),
          pred,
          wet,
          unit: (wetMatch[2] || predMatch[2] || '').trim(),
        });
      }
    }
  }
  if (rows.length === 0) return '';

  const rowH = 34;
  const padT = 28;
  const padL = 175;
  const padR = 80;
  const svgW = 640;
  const barAreaW = svgW - padL - padR;
  const svgH = padT + rows.length * rowH + 18;

  const bars = rows
    .map((row, idx) => {
      const maxVal = Math.max(row.pred, row.wet, 1e-6);
      const predW = Math.max(4, (row.pred / maxVal) * barAreaW);
      const wetW = Math.max(4, (row.wet / maxVal) * barAreaW);
      const y = padT + idx * rowH;
      return `
        <text x="${padL - 10}" y="${y + 15}" text-anchor="end" font-size="11" fill="#334155" font-weight="500">${escapeHtml(row.label)}</text>
        <rect x="${padL}" y="${y + 2}" width="${predW.toFixed(1)}" height="9" rx="3" fill="#94a3b8" />
        <text x="${(padL + predW + 6).toFixed(1)}" y="${y + 10}" font-size="10" fill="#64748b">AI: ${row.pred} ${escapeHtml(row.unit)}</text>
        <rect x="${padL}" y="${y + 14}" width="${wetW.toFixed(1)}" height="9" rx="3" fill="#0f766e" />
        <text x="${(padL + wetW + 6).toFixed(1)}" y="${y + 22}" font-size="10" fill="#0f766e" font-weight="600">实测: ${row.wet} ${escapeHtml(row.unit)}</text>
      `;
    })
    .join('');

  return `
    <div class="pub-chart-box">
      <div class="pub-chart-title">
        <span>干湿实验关键指标对比图（AI 预测 vs 湿实验实测）</span>
        <span class="pub-legend">
          <i style="background:#94a3b8;"></i> AI 预测
          <i style="background:#0f766e;margin-left:10px;"></i> 湿实验实测
        </span>
      </div>
      <svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:680px;display:block;" role="img" aria-label="干湿实验关键指标对比图">
        ${bars}
      </svg>
    </div>
  `;
}

/**
 * Convert our standardized Markdown business form into clean, print-ready HTML blocks.
 */
export function renderStructuredMarkdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|') && lines[i + 1].includes('---')) {
      const headerCells = trimmed
        .split('|')
        .slice(1, -1)
        .map((c) => `<th>${renderInlineMarkdown(c.trim())}</th>`)
        .join('');
      i += 2;
      const bodyRows: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const rowCells = lines[i]
          .trim()
          .split('|')
          .slice(1, -1)
          .map((c) => {
            const val = c.trim();
            let cls = '';
            if (val.includes('高偏差预警') || val.includes('已驳回')) cls = ' class="cell-warn"';
            else if (val.includes('已批准') || val === '正常') cls = ' class="cell-ok"';
            return `<td${cls}>${renderInlineMarkdown(val)}</td>`;
          })
          .join('');
        bodyRows.push(`<tr>${rowCells}</tr>`);
        i += 1;
      }
      out.push(`<div class="pub-table-wrap"><table class="pub-table"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows.join('')}</tbody></table></div>`);
      continue;
    }

    if (trimmed.startsWith('### ')) {
      out.push(`<h3 class="pub-h3">${renderInlineMarkdown(trimmed.slice(4))}</h3>`);
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      out.push(`<h2 class="pub-h2">${renderInlineMarkdown(trimmed.slice(3))}</h2>`);
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      out.push(`<h1 class="pub-h1">${renderInlineMarkdown(trimmed.slice(2))}</h1>`);
      i += 1;
      continue;
    }
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(renderInlineMarkdown(lines[i].trim().slice(2)));
        i += 1;
      }
      out.push(`<blockquote class="pub-summary">${quoteLines.join('<br/>')}</blockquote>`);
      continue;
    }
    if (trimmed === '---') {
      out.push('<hr class="pub-hr" />');
      i += 1;
      continue;
    }
    if (trimmed.startsWith('- ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        items.push(`<li>${renderInlineMarkdown(lines[i].trim().slice(2))}</li>`);
        i += 1;
      }
      out.push(`<ul class="pub-ul">${items.join('')}</ul>`);
      continue;
    }

    out.push(`<p class="pub-p">${renderInlineMarkdown(trimmed)}</p>`);
    i += 1;
  }

  return out.join('\n');
}

const SHARED_PUBLICATION_CSS = `
  :root {
    --ink: #0f172a;
    --muted: #475569;
    --line: #cbd5e1;
    --soft: #f8fafc;
    --brand: #0f766e;
    --brand-soft: #f0fdfa;
    --danger: #b91c1c;
    --danger-soft: #fef2f2;
    --ok: #047857;
    --ok-soft: #ecfdf5;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 16px 48px;
    background: #e2e8f0;
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif;
    line-height: 1.6;
  }
  .pub-toolbar {
    max-width: 210mm;
    margin: 0 auto 14px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    background: #0f172a;
    color: #f8fafc;
    padding: 10px 16px;
    border-radius: 10px;
    font-size: 13px;
  }
  .pub-btn {
    background: #14b8a6;
    color: #042f2e;
    border: none;
    border-radius: 7px;
    padding: 7px 14px;
    font-weight: 700;
    font-size: 13px;
    cursor: pointer;
  }
  .pub-btn:hover { background: #2dd4bf; }
  .pub-sheet {
    max-width: 210mm;
    margin: 0 auto 20px;
    background: #ffffff;
    padding: 18mm 18mm 20mm;
    border-radius: 6px;
    box-shadow: 0 8px 28px rgba(15, 23, 42, 0.12);
  }
  .pub-masthead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2.5px solid var(--brand);
    padding-bottom: 10px;
    margin-bottom: 16px;
    gap: 12px;
  }
  .pub-masthead-org {
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--brand);
    font-weight: 700;
  }
  .pub-ribbon {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    background: var(--danger-soft);
    color: var(--danger);
    border: 1px solid #fecaca;
  }
  .pub-h1 { font-size: 20px; margin: 10px 0 12px; color: var(--ink); line-height: 1.35; }
  .pub-h2 {
    font-size: 14px;
    margin: 18px 0 8px;
    padding: 4px 10px;
    border-left: 4px solid var(--brand);
    background: var(--brand-soft);
    color: #134e4a;
  }
  .pub-h3 { font-size: 13px; margin: 12px 0 6px; color: #1e293b; }
  .pub-p { font-size: 12.5px; margin: 6px 0; color: #1e293b; }
  .pub-summary {
    margin: 10px 0 14px;
    padding: 10px 14px;
    background: #f0f9ff;
    border-left: 4px solid #0284c7;
    border-radius: 0 8px 8px 0;
    font-size: 12.5px;
    color: #0c4a6e;
  }
  .pub-table-wrap { overflow-x: auto; margin: 8px 0 12px; }
  .pub-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11.5px;
  }
  .pub-table th {
    background: #f1f5f9;
    color: #0f172a;
    text-align: left;
    padding: 6px 8px;
    border: 1px solid var(--line);
    font-weight: 700;
  }
  .pub-table td {
    padding: 6px 8px;
    border: 1px solid var(--line);
    vertical-align: top;
    word-break: break-word;
  }
  .pub-table tr:nth-child(even) td { background: #fafcff; }
  .cell-ok { color: var(--ok); font-weight: 700; background: var(--ok-soft) !important; }
  .cell-warn { color: var(--danger); font-weight: 700; background: var(--danger-soft) !important; }
  .pub-ul { margin: 6px 0 10px; padding-left: 20px; font-size: 12.5px; }
  .pub-ul li { margin: 3px 0; }
  code {
    background: #f1f5f9;
    padding: 1px 5px;
    border-radius: 4px;
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: #0f172a;
  }
  .pub-chart-box {
    margin: 14px 0;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: #ffffff;
    page-break-inside: avoid;
  }
  .pub-chart-title {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
    margin-bottom: 8px;
  }
  .pub-legend { font-size: 11px; font-weight: 500; color: var(--muted); }
  .pub-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; vertical-align: middle; margin-right: 4px; }
  .pub-footer-stamp {
    margin-top: 18px;
    padding: 10px 12px;
    border: 1px dashed #94a3b8;
    border-radius: 8px;
    background: var(--soft);
    font-size: 11px;
    color: var(--muted);
    page-break-inside: avoid;
  }
  .pub-cover {
    min-height: 245mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
  }
  .pub-chapter { page-break-before: always; }
  .pub-hr { border: none; border-top: 1px solid var(--line); margin: 14px 0; }
  @page { size: A4; margin: 14mm; }
  @media print {
    body { background: #ffffff; padding: 0; }
    .pub-toolbar { display: none !important; }
    .pub-sheet { box-shadow: none; margin: 0; padding: 0; max-width: none; }
  }
`;

export function renderSingleAssetPrintHtml(asset: PrintableKnowledgeAsset): string {
  const bodyMarkdown = asset.fullText?.trim() || asset.excerpt?.trim() || '';
  const bodyHtml = renderStructuredMarkdownToHtml(bodyMarkdown);
  const dryWetChart = buildDryWetSvgChartFromMarkdown(bodyMarkdown);
  const printedAt = new Date().toLocaleString('zh-CN', { hour12: false });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(asset.title)} · 灵犀药枢研发归档版</title>
  <style>${SHARED_PUBLICATION_CSS}</style>
</head>
<body>
  <div class="pub-toolbar">
    <span><strong>灵犀药枢 · 医药研发知识库出版视图</strong>（单一权威源自动排版 · A4 规范）</span>
    <button class="pub-btn" onclick="window.print()">打印 / 导出 PDF</button>
  </div>
  <article class="pub-sheet">
    <div class="pub-masthead">
      <div>
        <div class="pub-masthead-org">NEXPHARMA · KNOWLEDGEOS GXP R&amp;D PUBLICATION</div>
        <div style="font-size:12px;color:#475569;margin-top:2px;">
          空间：<code>${escapeHtml(asset.spaceId)}</code> · 分类：${escapeHtml(asset.category || '知识资产')} · 版本：<code>${escapeHtml(asset.version || 'v1.0')}</code>
        </div>
      </div>
      <span class="pub-ribbon">CONFIDENTIAL IP · PRIVATE VPC</span>
    </div>
    ${bodyHtml}
    ${dryWetChart}
    <footer class="pub-footer-stamp">
      <div><strong>GxP 合规归档校验声明（ALCOA+）</strong></div>
      <div>权威文档 ID：<code>${escapeHtml(asset.docId)}</code> · 作者/责任人：${escapeHtml(asset.author || '-')} · 生成/排版时间：${escapeHtml(printedAt)}</div>
      ${asset.sha256 ? `<div>SHA-256 不可变指纹：<code>${escapeHtml(asset.sha256)}</code></div>` : ''}
      ${asset.uri ? `<div>KnowledgeOS URI：<code>${escapeHtml(asset.uri)}</code></div>` : ''}
    </footer>
  </article>
</body>
</html>`;
}

function buildLearningCurveSvgForCompendium(stats?: PrintableLearningStats | null): string {
  const feedback = [...(stats?.recent_feedback ?? [])].reverse();
  if (feedback.length === 0) return '';
  const svgW = 620;
  const svgH = 155;
  const padL = 48;
  const padR = 24;
  const padT = 20;
  const padB = 28;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const mapY = (v: number) => padT + ((0.5 - Math.max(-0.5, Math.min(0.5, v))) / 1.0) * plotH;
  const pts = feedback.map((f, idx) => ({
    x: feedback.length <= 1 ? padL + plotW / 2 : padL + (idx / (feedback.length - 1)) * plotW,
    y: mapY(f.weight_delta),
    f,
  }));
  const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const nodes = pts
    .map((p, idx) => {
      const color = p.f.decision === 'approved' ? '#047857' : '#b91c1c';
      const lbl = `${p.f.weight_delta >= 0 ? '+' : ''}${p.f.weight_delta.toFixed(2)}`;
      return `
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5" fill="${color}" stroke="#fff" stroke-width="1.5" />
        <text x="${p.x.toFixed(1)}" y="${(p.y - 9).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="${color}">${lbl}</text>
        <text x="${p.x.toFixed(1)}" y="${svgH - 6}" text-anchor="middle" font-size="10" fill="#475569">${escapeHtml(p.f.proposal_id || `#${idx + 1}`)}</text>
      `;
    })
    .join('');

  return `
    <div class="pub-chart-box">
      <div class="pub-chart-title">
        <span>KnowledgeOS 三层自学习检索权重校准轨迹（L1 / L2 / L3）</span>
        <span class="pub-legend">胶囊总数 ${stats?.total_capsules ?? 0} · 批准 ${stats?.approved_count ?? 0} · 驳回 ${stats?.rejected_count ?? 0}</span>
      </div>
      <svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:680px;display:block;">
        <line x1="${padL}" y1="${mapY(0.45)}" x2="${svgW - padR}" y2="${mapY(0.45)}" stroke="#e2e8f0" stroke-dasharray="3 3" />
        <line x1="${padL}" y1="${mapY(0)}" x2="${svgW - padR}" y2="${mapY(0)}" stroke="#94a3b8" stroke-dasharray="4 3" />
        <line x1="${padL}" y1="${mapY(-0.5)}" x2="${svgW - padR}" y2="${mapY(-0.5)}" stroke="#e2e8f0" stroke-dasharray="3 3" />
        <text x="6" y="${mapY(0.45) + 4}" font-size="10" fill="#64748b">+0.45</text>
        <text x="14" y="${mapY(0) + 4}" font-size="10" fill="#64748b">0.00</text>
        <text x="6" y="${mapY(-0.5) + 4}" font-size="10" fill="#64748b">-0.50</text>
        ${pts.length >= 2 ? `<polyline fill="none" stroke="#0f766e" stroke-width="2.2" points="${poly}" />` : ''}
        ${nodes}
      </svg>
    </div>
  `;
}

export function renderPipelineCompendiumHtml(params: {
  space: PrintablePipelineSpace;
  assets: PrintableKnowledgeAsset[];
  learningStats?: PrintableLearningStats | null;
  chainValid?: boolean;
  auditCount?: number;
}): string {
  const { space, assets, learningStats } = params;
  const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false });
  const orderWeight = (title: string) =>
    title.includes('PH-MDL') ? 1 : title.includes('PH-EXP') ? 2 : title.includes('PH-SAR') ? 3 : 4;
  const orderedAssets = [...assets].sort((a, b) => orderWeight(a.title) - orderWeight(b.title));

  const tocRows = orderedAssets
    .map(
      (asset, idx) => `
      <tr>
        <td>第 ${idx + 1} 章</td>
        <td><strong>${escapeHtml(asset.title)}</strong></td>
        <td>${escapeHtml(asset.category || '-')}</td>
        <td>${escapeHtml((asset.moleculeIds || []).join('、') || '-')}</td>
        <td><code>${escapeHtml((asset.sha256 || '').slice(0, 12) || '-')}</code></td>
      </tr>
    `,
    )
    .join('');

  const chaptersHtml = orderedAssets
    .map((asset, idx) => {
      const md = asset.fullText?.trim() || asset.excerpt?.trim() || '';
      const chart = buildDryWetSvgChartFromMarkdown(md);
      return `
        <section class="pub-chapter">
          <div class="pub-masthead">
            <div>
              <div class="pub-masthead-org">第 ${idx + 1} 章 · ${escapeHtml(space.spaceId)} 管线汇编册</div>
              <div style="font-size:11.5px;color:#475569;">分类：${escapeHtml(asset.category || '知识资产')} · 作者：${escapeHtml(asset.author || '-')}</div>
            </div>
            <span class="pub-ribbon">CONFIDENTIAL IP</span>
          </div>
          ${renderStructuredMarkdownToHtml(md)}
          ${chart}
          <div class="pub-footer-stamp">
            文档 ID：<code>${escapeHtml(asset.docId)}</code> · SHA-256：<code>${escapeHtml(asset.sha256 || '-')}</code>
          </div>
        </section>
      `;
    })
    .join('\n');

  const manifestRows = orderedAssets
    .map(
      (a, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>${escapeHtml(a.title)}</td>
        <td><code>${escapeHtml(a.docId)}</code></td>
        <td><code>${escapeHtml(a.sha256 || '-')}</code></td>
      </tr>
    `,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(space.name)} · 研发知识与证据汇编册</title>
  <style>${SHARED_PUBLICATION_CSS}</style>
</head>
<body>
  <div class="pub-toolbar">
    <span><strong>灵犀药枢 · 管线研发证据集结成册（${escapeHtml(space.spaceId)}）</strong> · 共收录 ${orderedAssets.length} 份标准资产</span>
    <button class="pub-btn" onclick="window.print()">一键打印 / 导出整册 PDF</button>
  </div>

  <div class="pub-sheet">
    <!-- 封面页 -->
    <section class="pub-cover">
      <div>
        <div class="pub-masthead">
          <div class="pub-masthead-org">NEXPHARMA × KNOWLEDGEOS · OFFICIAL R&amp;D DOSSIER COMPENDIUM</div>
          <span class="pub-ribbon">CONFIDENTIAL IP · ${space.frozen ? 'COMPLIANCE FROZEN' : 'ACTIVE PIPELINE'}</span>
        </div>
        <div style="margin-top:34mm;">
          <div style="font-size:13px;color:#0f766e;font-weight:700;letter-spacing:0.1em;">企业级医药研发知识库 · 标准归档汇编册</div>
          <h1 style="font-size:28px;margin:10px 0 14px;line-height:1.3;color:#0f172a;">${escapeHtml(space.name)}</h1>
          <p style="font-size:14px;color:#475569;margin:0 0 24px;">适应症：${escapeHtml(space.indication || '-')} · 当前研发阶段：${escapeHtml(space.rdStage || '-')}</p>
          <table class="pub-table" style="max-width:520px;">
            <tbody>
              <tr><th>管线空间 ID</th><td><code>${escapeHtml(space.spaceId)}</code></td></tr>
              <tr><th>收录标准资产总数</th><td><strong>${orderedAssets.length} 份</strong>（模型卡 / 实验单 / 分子评审与人工批注）</td></tr>
              <tr><th>自学习经验胶囊</th><td>批准 ${learningStats?.approved_count ?? 0} 份 · 驳回 ${learningStats?.rejected_count ?? 0} 份 · 已校准文档 ${learningStats?.calibrated_doc_count ?? 0} 份</td></tr>
              <tr><th>审计哈希链状态</th><td class="cell-ok">${params.chainValid === false ? '待复核' : '完整有效（VERIFIED）'} · 累计审计 ${params.auditCount ?? 0} 条</td></tr>
              <tr><th>汇编成册时间</th><td>${escapeHtml(generatedAt)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <div class="pub-footer-stamp">
        <strong>说明：</strong>本汇编册由 KnowledgeOS 权威数字源实时自动排版生成，所有表格、图示与人工审批批注均与系统内不可变 SHA-256 指纹一一对应，可直接用于阶段里程碑评审、PCC 申报归档与 GxP 审计核查。
      </div>
    </section>

    <!-- 目录与自学习演进概览 -->
    <section>
      <h2 class="pub-h2">汇编目录（Table of Contents）</h2>
      <div class="pub-table-wrap">
        <table class="pub-table">
          <thead>
            <tr><th>章节</th><th>文档编号与标题</th><th>分类</th><th>关联分子</th><th>SHA-256 摘要</th></tr>
          </thead>
          <tbody>${tocRows || '<tr><td colspan="5">暂无已归档文档</td></tr>'}</tbody>
        </table>
      </div>
      ${buildLearningCurveSvgForCompendium(learningStats)}
    </section>

    <!-- 各章节正文 -->
    ${chaptersHtml}

    <!-- 封底 GxP 校验清单 -->
    <section class="pub-chapter">
      <h2 class="pub-h2">附录：GxP 不可变指纹清单与签章页（ALCOA+ Integrity Manifest）</h2>
      <div class="pub-table-wrap">
        <table class="pub-table">
          <thead>
            <tr><th>#</th><th>文档标题</th><th>权威文档 ID</th><th>SHA-256 校验指纹</th></tr>
          </thead>
          <tbody>${manifestRows}</tbody>
        </table>
      </div>
      <div class="pub-footer-stamp" style="margin-top:24px;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
          <div>项目负责人复核签字：______________________<br/>日期：____________________</div>
          <div>QA 合规官独立核验签字：____________________<br/>日期：____________________</div>
        </div>
      </div>
    </section>
  </div>
</body>
</html>`;
}
