"use client";

/**
 * Chart wrappers (Recharts). Rules followed (dataviz skill): one y-axis only; 2px lines; thin
 * bars with 4px rounded data-ends and a 2px surface gap between stacked segments; recessive
 * grid; legend whenever ≥2 series; hover tooltip on every chart; a table view for every chart;
 * colours from the validated palette tokens, re-read when the theme changes.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Table2, LineChart as LineIcon } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button, Table, Td, Th } from "./ui";

export interface Series {
  key: string;
  label: string;
  /** Token name, e.g. "--a-series-1". */
  color: string;
}

const TOKENS = ["--a-series-1", "--a-series-2", "--a-series-3", "--a-grid", "--a-axis", "--a-text-2", "--a-surface", "--a-text", "--a-border"];

function readTokens(): Record<string, string> {
  const root = document.querySelector<HTMLElement>(".admin-root");
  if (!root) return {};
  const cs = getComputedStyle(root);
  return Object.fromEntries(TOKENS.map((t) => [t, cs.getPropertyValue(t).trim()]));
}

/** Resolved token colours; updates on theme toggle and OS scheme change. */
export function useChartTokens(): Record<string, string> {
  const [tokens, setTokens] = useState<Record<string, string>>({});
  useEffect(() => {
    const update = () => setTokens(readTokens());
    update();
    const root = document.querySelector(".admin-root");
    const mo = new MutationObserver(update);
    if (root) mo.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", update);
    return () => {
      mo.disconnect();
      mq.removeEventListener("change", update);
    };
  }, []);
  return tokens;
}

function ChartTooltip({
  active,
  payload,
  label,
  labelFormat,
  valueFormat,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string | null; color?: string; dataKey?: string | number }>;
  label?: string | number;
  labelFormat?: (l: string) => string;
  valueFormat: (v: number | null) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-(--a-border) bg-(--a-surface) px-3 py-2 text-[12px] shadow-lg">
      <div className="mb-1 font-medium text-(--a-text)">{labelFormat ? labelFormat(String(label)) : label}</div>
      {payload.map((p) => (
        <div key={String(p.dataKey)} className="flex items-center gap-2 text-(--a-text-2)">
          <span aria-hidden className="size-2 rounded-full" style={{ background: p.color }} />
          <span className="flex-1">{p.name}</span>
          <span className="tabular font-medium text-(--a-text)">
            {valueFormat(typeof p.value === "number" ? p.value : p.value == null ? null : Number(p.value))}
          </span>
        </div>
      ))}
    </div>
  );
}

function DataTable<T extends Record<string, unknown>>({
  data,
  xKey,
  xLabel,
  series,
  xFormat,
  valueFormat,
}: {
  data: T[];
  xKey: keyof T & string;
  xLabel: string;
  series: Series[];
  xFormat?: (v: string) => string;
  valueFormat: (v: number | null) => string;
}) {
  return (
    <div className="max-h-72 overflow-y-auto">
      <Table>
        <thead>
          <tr>
            <Th>{xLabel}</Th>
            {series.map((s) => (
              <Th key={s.key} className="text-right">
                {s.label}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => (
            <tr key={i}>
              <Td>{xFormat ? xFormat(String(row[xKey])) : String(row[xKey])}</Td>
              {series.map((s) => (
                <Td key={s.key} className="tabular text-right">
                  {valueFormat(row[s.key] == null ? null : Number(row[s.key]))}
                </Td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

export function ChartFrame({
  title,
  definition,
  children,
  table,
  empty,
}: {
  title: string;
  definition?: ReactNode;
  children: ReactNode;
  table: ReactNode;
  empty?: boolean;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="m-0 flex flex-col gap-2">
      <figcaption className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[13.5px] font-semibold text-(--a-text)">{title}</div>
          {definition && <div className="mt-0.5 text-[11.5px] text-(--a-text-3)">{definition}</div>}
        </div>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={asTable}
          aria-label={asTable ? "Show chart" : "Show data table"}
          onClick={() => setAsTable((v) => !v)}
        >
          {asTable ? <LineIcon /> : <Table2 />}
          <span className="hidden sm:inline">{asTable ? "Chart" : "Table"}</span>
        </Button>
      </figcaption>
      {empty ? (
        <div className="grid h-56 place-items-center rounded-md border border-dashed border-(--a-border) text-[12.5px] text-(--a-text-3)">
          No data in this period
        </div>
      ) : asTable ? (
        table
      ) : (
        children
      )}
    </figure>
  );
}

const defaultFormat = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US"));

export function TimeSeriesChart({
  title,
  definition,
  data: rawData,
  xKey,
  series,
  xFormat,
  valueFormat = defaultFormat,
  height = 240,
}: {
  title: string;
  definition?: ReactNode;
  data: readonly object[];
  xKey: string;
  series: Series[];
  xFormat?: (v: string) => string;
  valueFormat?: (v: number | null) => string;
  height?: number;
}) {
  const t = useChartTokens();
  const data = rawData as Record<string, unknown>[];
  const empty = data.length === 0 || data.every((d) => series.every((s) => !d[s.key]));
  return (
    <ChartFrame
      title={title}
      definition={definition}
      empty={empty}
      table={<DataTable data={data} xKey={xKey} xLabel="Date" series={series} xFormat={xFormat} valueFormat={valueFormat} />}
    >
      <div style={{ height }} role="img" aria-label={`${title} chart. Use the Table button for the data.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
            <CartesianGrid stroke={t["--a-grid"]} strokeWidth={1} vertical={false} />
            <XAxis
              dataKey={xKey}
              tickFormatter={xFormat}
              tick={{ fill: t["--a-text-2"], fontSize: 11 }}
              stroke={t["--a-axis"]}
              tickLine={false}
              minTickGap={18}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fill: t["--a-text-2"], fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={44}
            />
            <Tooltip
              cursor={{ stroke: t["--a-axis"], strokeWidth: 1 }}
              content={<ChartTooltip labelFormat={xFormat} valueFormat={valueFormat} />}
            />
            {series.length >= 2 && (
              <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: t["--a-text-2"], paddingTop: 4 }} />
            )}
            {series.map((s) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={t[s.color]}
                strokeWidth={2}
                dot={data.length <= 2 ? { r: 4, strokeWidth: 2, stroke: t["--a-surface"] } : false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: t["--a-surface"] }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

export function StackedBarChart({
  title,
  definition,
  data: rawData,
  xKey,
  series,
  xFormat,
  valueFormat = defaultFormat,
  height = 240,
}: {
  title: string;
  definition?: ReactNode;
  data: readonly object[];
  xKey: string;
  series: Series[];
  xFormat?: (v: string) => string;
  valueFormat?: (v: number | null) => string;
  height?: number;
}) {
  const t = useChartTokens();
  const data = rawData as Record<string, unknown>[];
  const empty = data.length === 0 || data.every((d) => series.every((s) => !d[s.key]));
  return (
    <ChartFrame
      title={title}
      definition={definition}
      empty={empty}
      table={<DataTable data={data} xKey={xKey} xLabel="Date" series={series} xFormat={xFormat} valueFormat={valueFormat} />}
    >
      <div style={{ height }} role="img" aria-label={`${title} chart. Use the Table button for the data.`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }} barCategoryGap="28%">
            <CartesianGrid stroke={t["--a-grid"]} strokeWidth={1} vertical={false} />
            <XAxis
              dataKey={xKey}
              tickFormatter={xFormat}
              tick={{ fill: t["--a-text-2"], fontSize: 11 }}
              stroke={t["--a-axis"]}
              tickLine={false}
              minTickGap={18}
            />
            <YAxis allowDecimals={false} tick={{ fill: t["--a-text-2"], fontSize: 11 }} axisLine={false} tickLine={false} width={44} />
            <Tooltip cursor={{ fill: t["--a-grid"], opacity: 0.5 }} content={<ChartTooltip labelFormat={xFormat} valueFormat={valueFormat} />} />
            {series.length >= 2 && (
              <Legend iconType="square" wrapperStyle={{ fontSize: 12, color: t["--a-text-2"], paddingTop: 4 }} />
            )}
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stackId="a"
                fill={t[s.color]}
                // 2px surface gap between stacked segments; rounded data-end on the top segment.
                stroke={t["--a-surface"]}
                strokeWidth={2}
                radius={i === series.length - 1 ? [4, 4, 0, 0] : 0}
                maxBarSize={28}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

/** Horizontal share bars in plain HTML — for a handful of categories. */
export function ShareBars({
  rows,
}: {
  rows: { label: string; value: number; share: number | null; color: string; hint?: string }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} title={r.hint}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-[12.5px]">
            <span className="flex items-center gap-2 text-(--a-text)">
              <span aria-hidden className="size-2.5 rounded-sm" style={{ background: `var(${r.color})` }} />
              {r.label}
            </span>
            <span className="tabular text-(--a-text-2)">
              <span className="font-medium text-(--a-text)">{r.value.toLocaleString("en-US")}</span>
              {r.share !== null && <> · {(r.share * 100).toFixed(1)}%</>}
            </span>
          </div>
          <div className="h-2 rounded-full bg-(--a-surface-2)">
            <div
              className="h-2 rounded-full"
              style={{ width: `${(r.value / max) * 100}%`, background: `var(${r.color})`, minWidth: r.value > 0 ? 4 : 0 }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
