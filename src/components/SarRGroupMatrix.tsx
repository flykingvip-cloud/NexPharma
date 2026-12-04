import React, { useMemo, useState } from 'react';
import { ArrowRight, FlaskConical, GitCompareArrows, Layers } from 'lucide-react';
import type { MoleculeCandidate, TppProfile } from '../types/discovery';
import {
  computeMatchedMolecularPairs,
  evaluateTppCompliance,
  getMoleculeRGroup,
  STATUS_LABELS,
} from '../utils/discoveryLogic';
import type { DispatchDraftPayload } from './DispatchDrawer';

interface SarRGroupMatrixProps {
  molecules: MoleculeCandidate[];
  tppProfile: TppProfile;
  onInspectMolecule: (moleculeId: string) => void;
  onComparePair: (ids: string[]) => void;
  onDispatchMissingCell: (draft: DispatchDraftPayload) => void;
}

type MatrixMetric = 'ic50' | 'mpo' | 'safety' | 'tpp';

export const SarRGroupMatrix: React.FC<SarRGroupMatrixProps> = ({
  molecules,
  tppProfile,
  onInspectMolecule,
  onComparePair,
  onDispatchMissingCell,
}) => {
  const enriched = useMemo(
    () =>
      molecules.map((mol) => ({
        mol,
        rg: getMoleculeRGroup(mol),
        tpp: evaluateTppCompliance(mol, tppProfile),
      })),
    [molecules, tppProfile],
  );

  const cores = useMemo(
    () => Array.from(new Set(enriched.map((e) => e.rg.coreScaffold))),
    [enriched],
  );

  const [selectedCore, setSelectedCore] = useState<string>('all');
  const [metric, setMetric] = useState<MatrixMetric>('ic50');

  const activeCore =
    selectedCore === 'all' || cores.includes(selectedCore) ? selectedCore : 'all';

  const scoped = useMemo(
    () =>
      activeCore === 'all'
        ? enriched
        : enriched.filter((e) => e.rg.coreScaffold === activeCore),
    [enriched, activeCore],
  );

  const r1Values = useMemo(
    () => Array.from(new Set(scoped.map((e) => e.rg.r1))),
    [scoped],
  );
  const r2Values = useMemo(
    () => Array.from(new Set(scoped.map((e) => e.rg.r2))),
    [scoped],
  );

  const cellMap = useMemo(() => {
    const map = new Map<string, (typeof scoped)[number][]>();
    scoped.forEach((item) => {
      const key = `${item.rg.r1}|||${item.rg.r2}`;
      const arr = map.get(key) ?? [];
      arr.push(item);
      map.set(key, arr);
    });
    return map;
  }, [scoped]);

  const mmpList = useMemo(
    () => computeMatchedMolecularPairs(scoped.map((s) => s.mol)),
    [scoped],
  );

  const renderCellTone = (item: (typeof scoped)[number]) => {
    if (metric === 'ic50') {
      const val = item.mol.ic50WetNm ?? item.mol.ic50PredNm;
      if (val <= tppProfile.thresholds.maxIc50Nm) {
        return 'bg-emerald-50 border-emerald-300 text-emerald-950';
      }
      if (val <= tppProfile.thresholds.maxIc50Nm * 3) {
        return 'bg-amber-50 border-amber-300 text-amber-950';
      }
      return 'bg-rose-50 border-rose-200 text-rose-950';
    }
    if (metric === 'mpo') {
      if (item.tpp.mpoScore >= 82) return 'bg-emerald-50 border-emerald-300 text-emerald-950';
      if (item.tpp.mpoScore >= 70) return 'bg-sky-50 border-sky-200 text-sky-950';
      return 'bg-amber-50 border-amber-200 text-amber-950';
    }
    if (metric === 'safety') {
      if (item.mol.radar.safety >= tppProfile.thresholds.minSafetyScore) {
        return 'bg-emerald-50 border-emerald-300 text-emerald-950';
      }
      if (item.mol.radar.safety >= 65) return 'bg-amber-50 border-amber-200 text-amber-950';
      return 'bg-rose-50 border-rose-200 text-rose-950';
    }
    // tpp
    if (item.tpp.allPassed) return 'bg-emerald-50 border-emerald-300 text-emerald-950';
    if (item.tpp.passedCount >= 3) return 'bg-amber-50 border-amber-200 text-amber-950';
    return 'bg-rose-50 border-rose-200 text-rose-950';
  };

  const renderMetricDisplay = (item: (typeof scoped)[number]) => {
    if (metric === 'ic50') {
      const isWet = item.mol.ic50WetNm !== null;
      const val = item.mol.ic50WetNm ?? item.mol.ic50PredNm;
      return {
        primary: `${val} nM`,
        secondary: isWet ? '湿实验实测' : '模型预测',
      };
    }
    if (metric === 'mpo') {
      return {
        primary: `MPO ${item.tpp.mpoScore.toFixed(1)}`,
        secondary: `综合 ${item.mol.compositeScore.toFixed(1)}`,
      };
    }
    if (metric === 'safety') {
      return {
        primary: `安全 ${item.mol.radar.safety}`,
        secondary: `溶解 ${item.mol.radar.solubility}`,
      };
    }
    return {
      primary: `TPP ${item.tpp.passedCount}/${item.tpp.totalCount}`,
      secondary: item.tpp.allPassed ? '全部达标' : '待优化项',
    };
  };

  const handleRequestSynthesisForGap = (r1: string, r2: string) => {
    const anchorMol = scoped[0]?.mol ?? molecules[0];
    if (!anchorMol) return;
    const coreLabel = activeCore === 'all' ? getMoleculeRGroup(anchorMol).coreScaffold : activeCore;
    onDispatchMissingCell({
      moleculeIds: [anchorMol.id],
      taskType: '化学合成',
      croPartner: '内部化学合成与工艺平台',
      sampleAmountMg: 30,
      concentrationGradient: `SAR 矩阵空缺组合合成：母核「${coreLabel}」+ R1「${r1}」× R2「${r2}」（纯度 ≥ 98% HPLC）`,
      controlGroup: `以同系列参照化合物 ${anchorMol.id} 作为平行活性对比基准`,
      priority: '中',
      sourceLabel: 'SAR R-Group 空缺矩阵枚举',
      rationale: `SAR 二维构效矩阵识别出高潜力未探索组合（R1: ${r1} × R2: ${r2}），建议基于母核 ${coreLabel} 合成衍生物补齐构效关系。`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              SAR R-Group 二维构效矩阵与空缺组合探索
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              按母核展开 R1 × R2 取代基矩阵，结合管线 TPP 阈值着色，直接定位最优基团组合与未合成空白格
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="sar-core-select" className="text-slate-500 whitespace-nowrap">
              母核系列
            </label>
            <select
              id="sar-core-select"
              value={activeCore}
              onChange={(e) => setSelectedCore(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md font-medium text-slate-800 focus:outline-none focus:border-sky-600"
            >
              <option value="all">全部母核系列 ({cores.length})</option>
              {cores.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  ['ic50', 'IC50 活性'],
                  ['mpo', 'MPO 加权分'],
                  ['safety', '安全性'],
                  ['tpp', 'TPP 达标'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMetric(k)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    metric === k
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 2D R1 x R2 Table */}
        {r1Values.length === 0 || r2Values.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            当前筛选条件下暂无可展开的 R-Group 分子。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="py-2.5 px-3 text-left font-semibold text-slate-700 border-r border-slate-200 min-w-[155px]">
                    R1 取代基 \ R2 取代基
                  </th>
                  {r2Values.map((r2) => (
                    <th
                      key={r2}
                      className="py-2.5 px-3 text-left font-semibold text-slate-800 min-w-[165px]"
                    >
                      <div className="text-[10px] font-mono text-slate-400">R2</div>
                      <div>{r2}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {r1Values.map((r1) => (
                  <tr key={r1}>
                    <td className="py-3 px-3 bg-slate-50/60 border-r border-slate-200 align-top">
                      <div className="text-[10px] font-mono text-slate-400">R1</div>
                      <div className="font-semibold text-slate-800">{r1}</div>
                    </td>
                    {r2Values.map((r2) => {
                      const items = cellMap.get(`${r1}|||${r2}`) ?? [];
                      if (items.length === 0) {
                        return (
                          <td key={r2} className="p-2 align-top">
                            <div className="h-full min-h-[82px] rounded-md border border-dashed border-slate-200 bg-slate-50/40 p-2.5 flex flex-col justify-between text-[11px] text-slate-400">
                              <span>未合成空缺组合</span>
                              <button
                                type="button"
                                onClick={() => handleRequestSynthesisForGap(r1, r2)}
                                className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-900 font-medium self-start"
                              >
                                <FlaskConical className="w-3 h-3" />
                                派发设计合成
                              </button>
                            </div>
                          </td>
                        );
                      }
                      return (
                        <td key={r2} className="p-2 align-top space-y-1.5">
                          {items.map((item) => {
                            const disp = renderMetricDisplay(item);
                            return (
                              <button
                                key={item.mol.id}
                                type="button"
                                onClick={() => onInspectMolecule(item.mol.id)}
                                className={`w-full text-left p-2.5 rounded-md border transition-colors hover:ring-1 hover:ring-sky-500 ${renderCellTone(
                                  item,
                                )}`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-mono font-semibold text-slate-900">
                                    {item.mol.id}
                                  </span>
                                  <span className="text-[10px] text-slate-600">
                                    {STATUS_LABELS[item.mol.status]}
                                  </span>
                                </div>
                                <div className="font-mono tabular-nums text-sm font-semibold mt-1">
                                  {disp.primary}
                                </div>
                                <div className="flex items-center justify-between text-[10px] opacity-80 mt-0.5">
                                  <span>{disp.secondary}</span>
                                  <span className="font-mono">
                                    TPP {item.tpp.passedCount}/{item.tpp.totalCount}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Matched Molecular Pairs (MMP) Automatic SAR Insights */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="w-4 h-4 text-sky-700" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                匹配分子对（MMP）单点取代 SAR 跃迁规律 ({mmpList.length})
              </h3>
              <p className="text-xs text-slate-500">
                自动配对同母核下仅相差单个 R 基团的化合物，量化活性倍数变化与 ADMET 权衡
              </p>
            </div>
          </div>
        </div>

        {mmpList.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <Layers className="w-4 h-4 text-slate-400" />
            <span>当前筛选母核下暂无同母核单点取代匹配对，切换“全部母核系列”查看完整 SAR 跃迁。</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
            {mmpList.map((pair) => {
              const improved = pair.ic50FoldImprovement >= 1.15;
              const worse = pair.ic50FoldImprovement <= 0.85;
              return (
                <div
                  key={pair.id}
                  className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs hover:bg-slate-50/70"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-500">
                        {pair.coreScaffold}
                      </span>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => onInspectMolecule(pair.fromMol.id)}
                        className="font-mono font-semibold text-sky-700 hover:underline"
                      >
                        {pair.fromMol.id}
                      </button>
                      <ArrowRight className="w-3 h-3 text-slate-400" />
                      <button
                        type="button"
                        onClick={() => onInspectMolecule(pair.toMol.id)}
                        className="font-mono font-semibold text-sky-700 hover:underline"
                      >
                        {pair.toMol.id}
                      </button>
                      <span
                        className={`font-mono font-semibold ${
                          improved
                            ? 'text-emerald-700'
                            : worse
                              ? 'text-rose-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {improved
                          ? `▲ 活性 ${pair.ic50FoldImprovement}x`
                          : worse
                            ? `▼ 活性下降 ${(1 / pair.ic50FoldImprovement).toFixed(1)}x`
                            : '≈ 活性持平'}
                      </span>
                    </div>
                    <div className="text-slate-700">{pair.summary}</div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0 font-mono tabular-nums text-[11px]">
                    <div className="text-right">
                      <div className="text-slate-400 font-sans">Δ 安全 / 溶解 / 代谢</div>
                      <div className="font-semibold text-slate-800">
                        {pair.deltaSafety >= 0 ? `+${pair.deltaSafety}` : pair.deltaSafety} /{' '}
                        {pair.deltaSolubility >= 0 ? `+${pair.deltaSolubility}` : pair.deltaSolubility} /{' '}
                        {pair.deltaMetabolic >= 0 ? `+${pair.deltaMetabolic}` : pair.deltaMetabolic}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onComparePair([pair.fromMol.id, pair.toMol.id])}
                      className="px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 font-sans font-medium whitespace-nowrap"
                    >
                      并排对比
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
