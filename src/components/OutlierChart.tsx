import React from 'react';
import {
  Area,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface CleaningChartPoint {
  date: string;
  originalSales: number;
  acceptedSales: number;
  expectedSales: number | null;
  suggestedSales: number | null;
  toleranceRange: [number, number] | null;
  outlier: number | null;
  score?: number | null;
  note?: string;
}

interface OutlierChartProps {
  data: CleaningChartPoint[];
  selectedSKU: string;
  onDateClick?: (date: string) => void;
  highlightedDate?: string;
  height?: number;
}

const formatPeriod = (value: string, long = false) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', {
    month: long ? 'long' : 'short',
    year: 'numeric',
  });
};

const formatValue = (value: unknown) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric.toLocaleString() : '—';
};

export const OutlierChart: React.FC<OutlierChartProps> = ({
  data,
  selectedSKU,
  onDateClick,
  highlightedDate,
  height = 300,
}) => {
  const handleClick = (event: any) => {
    const date = event?.activePayload?.[0]?.payload?.date;
    if (date && onDateClick) onDateClick(date);
  };

  return (
    <div
      className="w-full"
      role="img"
      aria-label={`Observed, expected, and accepted demand history for SKU ${selectedSKU}`}
    >
      <ResponsiveContainer width="100%" height={height}>
        <LineChart
          data={data}
          onClick={handleClick}
          margin={{ top: 18, right: 0, bottom: 4, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="#e8edf4" strokeDasharray="3 4" />
          <XAxis
            dataKey="date"
            axisLine={{ stroke: '#cbd5e1' }}
            tickLine={false}
            minTickGap={28}
            padding={{ left: 24, right: 24 }}
            stroke="#64748b"
            fontSize={11}
            tickFormatter={(value) => formatPeriod(value)}
          />
          <YAxis
            width={88}
            axisLine={false}
            tickLine={false}
            stroke="#64748b"
            fontSize={11}
            tickFormatter={formatValue}
          />
          <Tooltip
            cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }}
            formatter={(value: number, name: string) => [formatValue(value), name]}
            labelFormatter={(label) => formatPeriod(String(label), true)}
            contentStyle={{
              backgroundColor: 'white',
              border: '1px solid #dbe3ee',
              borderRadius: '10px',
              boxShadow: '0 12px 28px -16px rgba(15, 23, 42, 0.45)',
              fontSize: '12px',
            }}
          />
          <Area
            type="linear"
            dataKey="toleranceRange"
            stroke="none"
            fill="#dbeafe"
            fillOpacity={0.55}
            name="Expected tolerance"
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="linear"
            dataKey="expectedSales"
            stroke="#7c3aed"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            name="Expected"
            dot={false}
            connectNulls={false}
          />
          <Line
            type="linear"
            dataKey="originalSales"
            stroke="#94a3b8"
            strokeWidth={1.5}
            name="Observed"
            dot={false}
            connectNulls={false}
            activeDot={{ r: 4, fill: '#64748b', stroke: '#fff', strokeWidth: 2 }}
          />
          <Line
            type="linear"
            dataKey="acceptedSales"
            stroke="#2563eb"
            strokeWidth={2.5}
            name="Accepted"
            dot={false}
            connectNulls={false}
            activeDot={{ r: 5, fill: '#2563eb', stroke: '#fff', strokeWidth: 2 }}
          />
          <Line
            type="linear"
            dataKey="suggestedSales"
            stroke="transparent"
            strokeWidth={0}
            name="Suggested"
            dot={{ r: 3.5, fill: '#f59e0b', stroke: '#fff', strokeWidth: 1.5 }}
            connectNulls={false}
          />
          <Line
            type="linear"
            dataKey="outlier"
            stroke="transparent"
            strokeWidth={0}
            name="Needs review"
            dot={{ r: 5, fill: '#ef4444', stroke: '#fff', strokeWidth: 2 }}
            connectNulls={false}
            activeDot={{ r: 7, fill: '#ef4444', stroke: '#fff', strokeWidth: 2 }}
          />
          {highlightedDate && (
            <ReferenceLine
              x={highlightedDate}
              stroke="#2563eb"
              strokeDasharray="4 4"
              strokeWidth={1.5}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
