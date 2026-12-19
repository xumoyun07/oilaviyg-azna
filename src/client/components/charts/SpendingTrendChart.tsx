import React, { useId, useMemo, useState } from 'react';
import type { DailySeriesPoint } from '../../../shared/analytics';
import { formatMoney } from '../../../shared/money';
import type { CurrencyCode } from '../../../shared/types';
import { useTheme } from '../../context/ThemeContext';
import { useI18n } from '../../i18n/use-i18n';
import { getTodayLocalIso } from '../planning/planning-helpers';
import {
  convertUzsMinorForDisplay,
  formatCompactAxisAmount,
} from './chart-utils';

export interface SpendingTrendChartProps {
  dailySeries: readonly DailySeriesPoint[];
  displayCurrency: CurrencyCode;
  rateToUzs: number;
  todayIso?: string;
  onSelectDay?: (point: DailySeriesPoint) => void;
}

const SVG_W = 640;
const SVG_H = 224;
const PAD_LEFT = 66;
const PAD_RIGHT = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;
const PLOT_W = SVG_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;

export function SpendingTrendChart({
  dailySeries,
  displayCurrency,
  rateToUzs,
  todayIso,
  onSelectDay,
}: SpendingTrendChartProps): React.ReactElement {
  const { resolvedTheme } = useTheme();
  const { locale, t, formatDate } = useI18n();
  const rawId = useId();
  const gradientId = `og-gilded-gradient-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const isDark = resolvedTheme === 'dark';
  const safeCurrency: CurrencyCode =
    displayCurrency !== 'UZS' && (!Number.isFinite(rateToUzs) || rateToUzs <= 0)
      ? 'UZS'
      : displayCurrency;
  const safeRate = safeCurrency === 'UZS' ? 1 : rateToUzs;

  const effectiveTodayIso = todayIso ?? getTodayLocalIso();

  const chartModel = useMemo(() => {
    const n = dailySeries.length;
    if (n === 0) {
      return null;
    }

    const monthKey = dailySeries[0]?.date.slice(0, 7) ?? '';
    const currentMonthKey = effectiveTodayIso.slice(0, 7);
    const hasBudgetPace = dailySeries.some((p) => p.idealPaceUzsMinor !== null);
    const finalCumulativeUzs =
      dailySeries[n - 1]?.cumulativeExpenseUzsMinor ?? 0;

    let lastNonZeroIdx = -1;
    const points = dailySeries.map((point, idx) => {
      if (point.expenseUzsMinor > 0) {
        lastNonZeroIdx = idx;
      }
      const actualMinor = convertUzsMinorForDisplay(
        point.cumulativeExpenseUzsMinor,
        safeCurrency,
        safeRate,
      );
      const dayExpenseMinor = convertUzsMinorForDisplay(
        point.expenseUzsMinor,
        safeCurrency,
        safeRate,
      );
      const paceUzs = hasBudgetPace
        ? (point.idealPaceUzsMinor ?? 0)
        : finalCumulativeUzs > 0
          ? Math.round((finalCumulativeUzs * point.day) / n)
          : 0;
      const paceMinor = convertUzsMinorForDisplay(paceUzs, safeCurrency, safeRate);

      return {
        idx,
        raw: point,
        actualMinor,
        dayExpenseMinor,
        paceMinor,
      };
    });

    let lastActualIdx = n - 1;
    if (monthKey && monthKey === currentMonthKey) {
      const todayDayNum = Number(effectiveTodayIso.slice(8, 10));
      const todayIdx = Number.isFinite(todayDayNum)
        ? Math.min(n - 1, Math.max(0, Math.trunc(todayDayNum) - 1))
        : 0;
      lastActualIdx = Math.max(todayIdx, lastNonZeroIdx);
    } else if (monthKey && monthKey > currentMonthKey) {
      lastActualIdx = lastNonZeroIdx >= 0 ? lastNonZeroIdx : 0;
    }

    const rawMax = Math.max(
      0,
      ...points.map((p) => Math.max(p.actualMinor, p.paceMinor)),
    );
    const defaultEmptyScale = safeCurrency === 'UZS' ? 10_000_000 : 10_000;
    const maxVal = rawMax > 0 ? Math.ceil(rawMax * 1.08) : defaultEmptyScale;

    const getX = (idx: number) =>
      n > 1 ? PAD_LEFT + (idx / (n - 1)) * PLOT_W : PAD_LEFT + PLOT_W / 2;
    const getY = (val: number) =>
      PAD_TOP + PLOT_H - Math.min(1, Math.max(0, val / maxVal)) * PLOT_H;

    const actualSlice = points.slice(0, lastActualIdx + 1);
    const actualPath = actualSlice
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${getX(p.idx).toFixed(2)} ${getY(p.actualMinor).toFixed(2)}`,
      )
      .join(' ');

    const hasPaceLine = hasBudgetPace || finalCumulativeUzs > 0;
    const pacePath = hasPaceLine
      ? points
          .map(
            (p, i) =>
              `${i === 0 ? 'M' : 'L'} ${getX(p.idx).toFixed(2)} ${getY(p.paceMinor).toFixed(2)}`,
          )
          .join(' ')
      : null;

    const yTicks = [0, 1 / 3, 2 / 3, 1].map((fraction) => {
      const valueMinor = Math.round(maxVal * fraction);
      return {
        valueMinor,
        y: getY(valueMinor),
        label: formatCompactAxisAmount(valueMinor, safeCurrency, locale),
      };
    });

    const xTickIndices = Array.from(
      new Set([
        0,
        Math.floor((n - 1) * 0.25),
        Math.floor((n - 1) * 0.5),
        Math.floor((n - 1) * 0.75),
        n - 1,
      ]),
    ).filter((idx) => idx >= 0 && idx < n);

    const hitWidth = n > 1 ? PLOT_W / (n - 1) : PLOT_W;

    return {
      points,
      hasBudgetPace,
      hasPaceLine,
      lastActualIdx,
      actualPath,
      pacePath,
      yTicks,
      xTickIndices,
      hitWidth,
      getX,
      getY,
    };
  }, [dailySeries, effectiveTodayIso, locale, safeCurrency, safeRate]);

  if (!chartModel) {
    return (
      <div
        style={{
          padding: '24px 0',
          textAlign: 'center',
          fontSize: '13px',
          color: 'var(--text-muted)',
        }}
      >
        {t('analytics.noExpensesInMonth')}
      </div>
    );
  }

  const gridStroke = isDark ? '#1c1d22' : '#e7e7e7';
  const axisColor = isDark ? '#9194a1' : '#888888';
  const paceStroke = isDark ? '#5e616e' : '#b0b0b0';
  const actualStroke = isDark ? `url(#${gradientId})` : '#594ff4';
  const dotFill = isDark ? '#fff0cc' : '#594ff4';
  const dotBorder = isDark ? '#040406' : '#ffffff';

  const activePoint =
    hoveredIdx !== null && chartModel.points[hoveredIdx]
      ? chartModel.points[hoveredIdx]!
      : chartModel.points[chartModel.lastActualIdx] ?? chartModel.points[0]!;

  const activeX = chartModel.getX(activePoint.idx);
  const activeY = chartModel.getY(activePoint.actualMinor);
  const showActiveDot =
    hoveredIdx !== null
      ? hoveredIdx <= chartModel.lastActualIdx
      : true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Inline Legend & Active Day Readout */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div
          className="tabular-nums"
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: '10px',
            flexWrap: 'wrap',
            fontSize: '13px',
            color: 'var(--text-secondary)',
          }}
        >
          <span style={{ fontWeight: 600, color: 'var(--text-heading)' }}>
            {formatDate(activePoint.raw.date)}
          </span>
          <span>
            {formatMoney(activePoint.actualMinor, safeCurrency, locale)}
          </span>
          {activePoint.dayExpenseMinor > 0 ? (
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              (+{formatMoney(activePoint.dayExpenseMinor, safeCurrency, locale)})
            </span>
          ) : null}
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '16px',
            fontSize: '12px',
            color: 'var(--text-secondary)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <span
              aria-hidden="true"
              style={{
                width: '16px',
                height: '2.5px',
                borderRadius: '2px',
                background: isDark
                  ? 'linear-gradient(90deg, #ae9357, #fff0cc 40%, #ae9357 70%)'
                  : '#594ff4',
              }}
            />
            <span>{t('analytics.actualSpendLine')}</span>
          </span>

          {chartModel.hasPaceLine ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span
                aria-hidden="true"
                style={{
                  width: '16px',
                  height: '0',
                  borderTop: `1.5px dashed ${paceStroke}`,
                }}
              />
              <span>
                {chartModel.hasBudgetPace
                  ? t('analytics.idealPaceLine')
                  : t('analytics.trendPaceLine')}
              </span>
            </span>
          ) : null}
        </div>
      </div>

      {/* Responsive SVG Plot (touch-action: pan-y enables 1:1 horizontal finger scrubbing without hijacking vertical scroll) */}
      <div style={{ width: '100%' }}>
        <svg
          data-testid="spending-trend-svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          width="100%"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={t('analytics.monthlyTrend')}
          style={{ display: 'block', overflow: 'visible', touchAction: 'pan-y' }}
          onMouseLeave={() => setHoveredIdx(null)}
          onPointerMove={(e) => {
            if (e.pointerType !== 'touch') return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width <= 0) return;
            const svgX = ((e.clientX - rect.left) / rect.width) * SVG_W;
            const n = chartModel.points.length;
            const ratio = Math.min(1, Math.max(0, (svgX - PAD_LEFT) / PLOT_W));
            const idx = n > 1 ? Math.round(ratio * (n - 1)) : 0;
            setHoveredIdx(idx);
          }}
        >
          <defs>
            <linearGradient
              id={gradientId}
              x1="0%"
              y1="0%"
              x2="100%"
              y2="23%"
            >
              <stop offset="0%" stopColor="#ae9357" />
              <stop offset="40%" stopColor="#fff0cc" />
              <stop offset="70%" stopColor="#ae9357" />
            </linearGradient>
          </defs>

          {/* Horizontal Hairline Gridlines & Y-axis Ticks */}
          {chartModel.yTicks.map((tick, i) => (
            <g key={`y-${i}`}>
              <line
                x1={PAD_LEFT}
                y1={tick.y}
                x2={SVG_W - PAD_RIGHT}
                y2={tick.y}
                stroke={gridStroke}
                strokeWidth="1"
              />
              <text
                x={PAD_LEFT - 10}
                y={tick.y + 4}
                textAnchor="end"
                fontSize="11"
                fill={axisColor}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {tick.label}
              </text>
            </g>
          ))}

          {/* X-axis Day Labels */}
          {chartModel.xTickIndices.map((idx) => {
            const point = chartModel.points[idx]!;
            return (
              <text
                key={`x-${point.raw.day}`}
                x={chartModel.getX(idx)}
                y={SVG_H - 6}
                textAnchor="middle"
                fontSize="11"
                fill={axisColor}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {point.raw.day}
              </text>
            );
          })}

          {/* Hovered Vertical Hairline Guide */}
          {hoveredIdx !== null ? (
            <line
              x1={activeX}
              y1={PAD_TOP}
              x2={activeX}
              y2={PAD_TOP + PLOT_H}
              stroke={gridStroke}
              strokeWidth="1"
            />
          ) : null}

          {/* Dashed Ideal / Linear Pacing Line */}
          {chartModel.pacePath ? (
            <path
              data-testid="spending-trend-pace-line"
              d={chartModel.pacePath}
              fill="none"
              stroke={paceStroke}
              strokeWidth="1.5"
              strokeDasharray="5 5"
              strokeLinecap="round"
            />
          ) : null}

          {/* Actual Cumulative Spending Line */}
          {chartModel.actualPath ? (
            <path
              data-testid="spending-trend-actual-line"
              d={chartModel.actualPath}
              fill="none"
              stroke={actualStroke}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {/* Active Endpoint / Hover Dot */}
          {showActiveDot ? (
            <circle
              cx={activeX}
              cy={activeY}
              r="4"
              fill={dotFill}
              stroke={dotBorder}
              strokeWidth="1.75"
            />
          ) : null}

          {/* Interactive Hit Targets per Day */}
          {chartModel.points.map((point) => {
            const xCenter = chartModel.getX(point.idx);
            const rectX = Math.max(PAD_LEFT, xCenter - chartModel.hitWidth / 2);
            const rectW = Math.min(
              SVG_W - PAD_RIGHT - rectX,
              chartModel.hitWidth,
            );
            return (
              <rect
                key={`hit-${point.raw.date}`}
                x={rectX}
                y={PAD_TOP}
                width={Math.max(4, rectW)}
                height={PLOT_H}
                fill="transparent"
                style={{ cursor: onSelectDay ? 'pointer' : 'crosshair' }}
                onMouseEnter={() => setHoveredIdx(point.idx)}
                onClick={() => {
                  setHoveredIdx(point.idx);
                  onSelectDay?.(point.raw);
                }}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
