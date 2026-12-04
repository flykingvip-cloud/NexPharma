import React from 'react';
import type { ModificationSite, MoleculeCandidate } from '../types/discovery';

interface Molecule2DSvgProps {
  variant: MoleculeCandidate['structureVariant'];
  sites?: ModificationSite[];
  activeSiteId?: string | null;
  onSelectSite?: (site: ModificationSite) => void;
  compact?: boolean;
  className?: string;
}

export const Molecule2DSvg: React.FC<Molecule2DSvgProps> = ({
  variant,
  sites = [],
  activeSiteId = null,
  onSelectSite,
  compact = false,
  className = '',
}) => {
  const renderStructure = () => {
    switch (variant) {
      case 'pyridopyrimidine':
        return (
          <g stroke="#1E293B" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none">
            {/* Bridged piperazine left (R1) */}
            <polygon points="48,70 68,54 92,62 92,88 68,96 48,80" stroke="#0369A1" strokeWidth="2.3" />
            <path d="M56,64 Q70,42 86,58" stroke="#0369A1" strokeDasharray="3 2" />
            <text x="42" y="79" fontSize="10" fill="#0369A1" stroke="none" fontFamily="IBM Plex Mono">NH</text>
            {/* Link to Core */}
            <line x1="92" y1="75" x2="116" y2="75" />
            {/* Pyridopyrimidine fused core */}
            <polygon points="116,75 132,58 156,58 172,75 156,92 132,92" />
            <polygon points="156,58 180,58 196,75 180,92 156,92" />
            <line x1="122" y1="75" x2="134" y2="63" />
            <line x1="154" y1="63" x2="165" y2="75" />
            <line x1="176" y1="63" x2="189" y2="75" />
            <text x="130" y="55" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <text x="152" y="103" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <text x="176" y="103" fontSize="10" fill="#059669" stroke="none" fontFamily="IBM Plex Mono">F</text>
            <line x1="180" y1="92" x2="180" y2="95" />
            {/* C7 Fluoronaphthol right (R2) */}
            <line x1="196" y1="75" x2="214" y2="62" />
            <polygon points="214,62 232,48 254,56 254,78 232,88 214,76" stroke="#0F172A" />
            <polygon points="254,56 274,48 290,62 284,84 264,90 254,78" />
            <line x1="219" y1="64" x2="233" y2="54" />
            <line x1="259" y1="59" x2="273" y2="54" />
            <line x1="232" y1="48" x2="232" y2="33" />
            <text x="225" y="29" fontSize="10" fill="#DC2626" stroke="none" fontFamily="IBM Plex Mono">OH</text>
            <line x1="284" y1="84" x2="296" y2="94" />
            <text x="296" y="101" fontSize="10" fill="#059669" stroke="none" fontFamily="IBM Plex Mono">F</text>
            {/* Bottom chiral substituent */}
            <line x1="132" y1="92" x2="122" y2="114" />
            <line x1="122" y1="114" x2="140" y2="128" />
            <text x="114" y="121" fontSize="10" fill="#DC2626" stroke="none" fontFamily="IBM Plex Mono">O</text>
          </g>
        );
      case 'quinazoline':
        return (
          <g stroke="#1E293B" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <polygon points="52,66 74,56 94,66 94,88 74,98 52,88" stroke="#0369A1" />
            <text x="41" y="80" fontSize="10" fill="#0369A1" stroke="none" fontFamily="IBM Plex Mono">HN</text>
            <line x1="94" y1="77" x2="118" y2="77" />
            <polygon points="118,77 134,58 158,58 174,77 158,96 134,96" />
            <polygon points="158,58 182,58 198,77 182,96 158,96" />
            <line x1="125" y1="77" x2="137" y2="63" />
            <line x1="162" y1="63" x2="179" y2="63" />
            <line x1="162" y1="91" x2="179" y2="91" />
            <text x="131" y="55" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <text x="155" y="108" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <line x1="198" y1="77" x2="218" y2="64" />
            <polygon points="218,64 238,52 258,64 258,86 238,98 218,86" />
            <line x1="224" y1="67" x2="238" y2="59" />
            <line x1="252" y1="67" x2="252" y2="83" />
            <line x1="238" y1="52" x2="238" y2="36" />
            <text x="230" y="32" fontSize="10" fill="#DC2626" stroke="none" fontFamily="IBM Plex Mono">OH</text>
          </g>
        );
      case 'indazole':
        return (
          <g stroke="#1E293B" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <polygon points="56,64 78,56 96,74 78,94 56,86" stroke="#D97706" />
            <line x1="96" y1="74" x2="122" y2="74" />
            {/* Indazole 5+6 ring */}
            <polygon points="122,74 138,56 162,64 162,86 138,94" />
            <polygon points="162,64 184,52 206,64 206,86 184,98 162,86" />
            <text x="131" y="54" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <text x="131" y="105" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <line x1="206" y1="64" x2="226" y2="52" />
            <text x="228" y="52" fontSize="10" fill="#1E293B" stroke="none" fontFamily="IBM Plex Mono">CN</text>
            <line x1="184" y1="98" x2="210" y2="112" />
            <polygon points="210,112 232,102 252,114 252,134 232,144 210,132" />
            <line x1="232" y1="102" x2="232" y2="88" />
            <text x="225" y="84" fontSize="10" fill="#DC2626" stroke="none" fontFamily="IBM Plex Mono">OH</text>
          </g>
        );
      case 'triazole_amide':
        return (
          <g stroke="#1E293B" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <polygon points="58,64 82,52 102,68 94,94 66,94" stroke="#0369A1" />
            <line x1="58" y1="64" x2="42" y2="54" />
            <line x1="58" y1="64" x2="42" y2="74" />
            <text x="31" y="56" fontSize="9.5" fill="#059669" stroke="none" fontFamily="IBM Plex Mono">F</text>
            <text x="31" y="78" fontSize="9.5" fill="#059669" stroke="none" fontFamily="IBM Plex Mono">F</text>
            <line x1="102" y1="74" x2="128" y2="74" />
            <polygon points="128,74 144,54 170,54 186,74 170,94 144,94" />
            <polygon points="170,54 196,62 196,86 170,94" />
            <text x="142" y="51" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <text x="198" y="64" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <text x="198" y="92" fontSize="10" fill="#0F52BA" stroke="none" fontFamily="IBM Plex Mono">N</text>
            <line x1="196" y1="74" x2="226" y2="74" />
            <polygon points="226,74 244,56 268,64 268,88 244,96" />
            <line x1="244" y1="56" x2="244" y2="40" />
            <text x="236" y="36" fontSize="10" fill="#DC2626" stroke="none" fontFamily="IBM Plex Mono">O</text>
          </g>
        );
      case 'macrocycle_pep':
      case 'bicyclic_pep': {
        const residues =
          variant === 'macrocycle_pep'
            ? ['Trp5F', 'NMeA', 'Arg', 'DPro', 'Tyr3Cl', 'Leu', 'Val', 'NMeF', 'Gly', 'Cys']
            : ['Cys1', 'Trp6F', 'Arg', 'Pro', 'Tyr3F', 'Cys6', 'NMeL', 'Val', 'Cys9'];
        const cx = 155;
        const cy = 78;
        const rx = 92;
        const ry = 46;
        return (
          <g>
            <ellipse
              cx={cx}
              cy={cy}
              rx={rx}
              ry={ry}
              fill="none"
              stroke="#0284C7"
              strokeWidth="2.2"
            />
            {variant === 'bicyclic_pep' && (
              <g stroke="#0F52BA" strokeWidth="1.8" strokeDasharray="4 2">
                <line x1={cx} y1={cy} x2={cx + rx * Math.cos(0)} y2={cy + ry * Math.sin(0)} />
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + rx * Math.cos((2.1 * Math.PI) / 3)}
                  y2={cy + ry * Math.sin((2.1 * Math.PI) / 3)}
                />
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + rx * Math.cos((4.1 * Math.PI) / 3)}
                  y2={cy + ry * Math.sin((4.1 * Math.PI) / 3)}
                />
                <circle cx={cx} cy={cy} r="13" fill="#F0F9FF" stroke="#0F52BA" strokeDasharray="none" />
                <text
                  x={cx}
                  y={cy + 3}
                  textAnchor="middle"
                  fontSize="8.5"
                  fill="#0F52BA"
                  fontFamily="IBM Plex Mono"
                  fontWeight="600"
                >
                  TBMB
                </text>
              </g>
            )}
            {variant === 'macrocycle_pep' && (
              <path
                d="M 118 118 Q 155 135 192 118"
                fill="none"
                stroke="#D97706"
                strokeWidth="2.2"
                strokeDasharray="3 2"
              />
            )}
            {residues.map((res, idx) => {
              const angle = (idx / residues.length) * Math.PI * 2 - Math.PI / 2;
              const x = cx + rx * Math.cos(angle);
              const y = cy + ry * Math.sin(angle);
              const isModified = res.includes('NMe') || res.includes('3Cl') || res.includes('5F') || res.includes('6F');
              return (
                <g key={res}>
                  <rect
                    x={x - 20}
                    y={y - 9}
                    width="40"
                    height="18"
                    rx="4"
                    fill={isModified ? '#E0F2FE' : '#FFFFFF'}
                    stroke={isModified ? '#0284C7' : '#94A3B8'}
                    strokeWidth="1.2"
                  />
                  <text
                    x={x}
                    y={y + 3}
                    textAnchor="middle"
                    fontSize="8.5"
                    fill={isModified ? '#0369A1' : '#334155'}
                    fontFamily="IBM Plex Mono"
                    fontWeight={isModified ? '600' : '500'}
                  >
                    {res}
                  </text>
                </g>
              );
            })}
          </g>
        );
      }
      default:
        return null;
    }
  };

  return (
    <svg
      viewBox="0 0 310 156"
      className={`w-full h-auto select-none ${className}`}
      role="img"
      aria-label="分子二维结构与修饰位点示意图"
    >
      <rect x="0" y="0" width="310" height="156" fill="#FFFFFF" rx="6" />
      {!compact && (
        <g stroke="#F1F5F9" strokeWidth="1">
          {[32, 64, 96, 128].map((y) => (
            <line key={y} x1="0" y1={y} x2="310" y2={y} />
          ))}
          {[62, 124, 186, 248].map((x) => (
            <line key={x} x1={x} y1="0" x2={x} y2="156" />
          ))}
        </g>
      )}
      {renderStructure()}
      {!compact &&
        sites.map((site) => {
          const isActive = activeSiteId === site.id;
          return (
            <g
              key={site.id}
              onClick={() => onSelectSite?.(site)}
              className={onSelectSite ? 'cursor-pointer' : ''}
            >
              <circle
                cx={site.x}
                cy={site.y}
                r={isActive ? 16 : 12}
                fill={isActive ? 'rgba(2, 132, 199, 0.22)' : 'rgba(2, 132, 199, 0.1)'}
                stroke="#0284C7"
                strokeWidth={isActive ? 2 : 1.3}
                strokeDasharray={isActive ? 'none' : '3 2'}
              />
              <text
                x={site.x}
                y={site.y - 17}
                textAnchor="middle"
                fontSize="9.5"
                fontWeight="600"
                fill="#0369A1"
                fontFamily="IBM Plex Mono"
              >
                {site.id}
              </text>
            </g>
          );
        })}
    </svg>
  );
};
