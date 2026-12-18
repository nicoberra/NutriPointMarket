"use client";

import { useEffect, useMemo, useState } from "react";
import { peekTable, ensureTable, subscribeTable } from "@/lib/tableCache";
import { formatPrice } from "@/lib/format";
import { ChartIcon } from "@/components/Icons";
import { EmptyState, ErrorState } from "@/components/Estados";
import { ValorMercaderia } from "./ValorMercaderia";
import { CajaPanel } from "./CajaPanel";
import { cuentaComoVenta } from "@/lib/caja";
import { resumenCompra } from "./Compras";

/**
 * CRM · Facturación. Lee la pestaña Pedidos y arma el resumen de ventas por
 * semana / mes / año, promedios y el detalle Por año / Por mes / Por semana.
 * (El beneficio/ganancia se agrega en una segunda etapa, con el costo.)
 */

/** envio: lo cobrado de envío (no es ganancia: se resta al calcularla). */
type Sale = { amount: number; cost: number; envio: number; date: Date };

function parseAmount(v: unknown): number {
  const n = Number(String(v ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}
function parseDate(v: unknown): Date | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const d = new Date(s.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d;
}
function startOfWeek(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const day = (x.getDay() + 6) % 7; // lunes = 0
  x.setDate(x.getDate() - day);
  return x;
}
function dm(d: Date): string {
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function AdminBilling({ onPedido, onCompra }: { onPedido?: (id: string) => void; onCompra?: (id: string) => void } = {}) {
  // Compras tal cual están en la planilla, para listarlas y abrir cada una.
  const [comprasFilas, setComprasFilas] = useState<Record<string, string>[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  // Compras de mercadería (pestaña "Compras"): lo gastado, para ver el resultado real.
  const [compras, setCompras] = useState<{ amount: number; date: Date }[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState(false);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    const calc = (rows: Record<string, unknown>[]) => {
      const s: Sale[] = [];
      for (const r of rows) {
        if (!cuentaComoVenta(r)) continue;
        const amount = parseAmount(r.monto);
        const cost = parseAmount(r.costo);
        const envio = parseAmount(r.montoEnvio);
        const date = parseDate(r.fecha);
        if (amount > 0 && date) s.push({ amount, cost, envio, date });
      }
      setSales(s);
    };
    const cached = peekTable<Record<string, unknown>>("Pedidos");
    if (cached) {
      calc(cached);
      setLoading(false);
    }
    const unsub = subscribeTable("Pedidos", calc);
    setErrorCarga(false);
    ensureTable<Record<string, unknown>>("Pedidos")
      .catch(() => {
        if (!cached) setErrorCarga(true);
      })
      .finally(() => setLoading(false));
    return unsub;
  }, [intento]);

  useEffect(() => {
    const calc = (rows: Record<string, unknown>[]) => {
      setComprasFilas(
        [...rows]
          .map((r) => r as Record<string, string>)
          .sort((a, b) => (parseDate(b.fecha)?.getTime() ?? 0) - (parseDate(a.fecha)?.getTime() ?? 0)),
      );
      setCompras(
        rows
          .map((r) => ({ amount: parseAmount(r.total), date: parseDate(r.fecha) }))
          .filter((c): c is { amount: number; date: Date } => c.amount > 0 && !!c.date),
      );
    };
    const cached = peekTable<Record<string, unknown>>("Compras");
    if (cached) calc(cached);
    const unsub = subscribeTable("Compras", calc);
    ensureTable<Record<string, unknown>>("Compras").catch(() => {});
    return unsub;
  }, [intento]);

  const gastos = useMemo(() => {
    const now = new Date();
    const monthKey = now.getFullYear() * 12 + now.getMonth();
    let mes = 0, anio = 0;
    const porMes = new Map<string, number>();
    for (const c of compras) {
      const mk = c.date.getFullYear() * 12 + c.date.getMonth();
      if (mk === monthKey) mes += c.amount;
      if (c.date.getFullYear() === now.getFullYear()) anio += c.amount;
      const k = `${c.date.getFullYear()}-${c.date.getMonth()}`;
      porMes.set(k, (porMes.get(k) ?? 0) + c.amount);
    }
    return { mes, anio, porMes };
  }, [compras]);

  const stats = useMemo(() => {
    const now = new Date();
    const weekStart = startOfWeek(now);
    const monthKey = now.getFullYear() * 12 + now.getMonth();
    const year = now.getFullYear();

    let wRev = 0, wCnt = 0, wProf = 0;
    let mRev = 0, mCnt = 0, mProf = 0;
    let yRev = 0, yCnt = 0, yProf = 0, yWithCost = 0;
    let totRev = 0, totCnt = 0;
    type Agg = { rev: number; cnt: number; prof: number };
    const byYear = new Map<number, Agg>();
    const byMonth = new Map<string, Agg & { y: number; m: number }>();
    const byWeek = new Map<number, Agg & { start: Date }>();
    const weeksWith = new Set<number>();
    const monthsWith = new Set<number>();

    for (const s of sales) {
      const hasCost = s.cost > 0;
      // El envío no es ganancia (antes se sumaba).
      const prof = hasCost ? s.amount - s.envio - s.cost : 0;
      totRev += s.amount;
      totCnt++;
      const ws = startOfWeek(s.date);
      const wk = ws.getTime();
      const mk = s.date.getFullYear() * 12 + s.date.getMonth();
      if (s.date >= weekStart) { wRev += s.amount; wCnt++; wProf += prof; }
      if (mk === monthKey) { mRev += s.amount; mCnt++; mProf += prof; }
      if (s.date.getFullYear() === year) {
        yRev += s.amount; yCnt++; yProf += prof; if (hasCost) yWithCost++;
      }

      const yy = byYear.get(s.date.getFullYear()) ?? { rev: 0, cnt: 0, prof: 0 };
      yy.rev += s.amount; yy.cnt++; yy.prof += prof; byYear.set(s.date.getFullYear(), yy);
      const mKey = `${s.date.getFullYear()}-${s.date.getMonth()}`;
      const mm = byMonth.get(mKey) ?? { rev: 0, cnt: 0, prof: 0, y: s.date.getFullYear(), m: s.date.getMonth() };
      mm.rev += s.amount; mm.cnt++; mm.prof += prof; byMonth.set(mKey, mm);
      const ww = byWeek.get(wk) ?? { rev: 0, cnt: 0, prof: 0, start: ws };
      ww.rev += s.amount; ww.cnt++; ww.prof += prof; byWeek.set(wk, ww);
      weeksWith.add(wk); monthsWith.add(mk);
    }

    const nWeeks = Math.max(weeksWith.size, 1);
    const nMonths = Math.max(monthsWith.size, 1);
    return {
      week: { rev: wRev, cnt: wCnt, prof: wProf },
      month: { rev: mRev, cnt: mCnt, prof: mProf },
      year: { rev: yRev, cnt: yCnt, prof: yProf, withCost: yWithCost },
      avgSalesWeek: totCnt / nWeeks,
      avgSalesMonth: totCnt / nMonths,
      avgRevWeek: totRev / nWeeks,
      avgRevMonth: totRev / nMonths,
      years: Array.from(byYear.entries())
        .map(([y, v]) => ({ y, ...v }))
        .sort((a, b) => b.y - a.y),
      months: Array.from(byMonth.values()).sort(
        (a, b) => b.y * 12 + b.m - (a.y * 12 + a.m),
      ),
      weeks: Array.from(byWeek.values()).sort(
        (a, b) => b.start.getTime() - a.start.getTime(),
      ),
    };
  }, [sales]);

  if (errorCarga && sales.length === 0) {
    return <ErrorState onRetry={() => { setLoading(true); setIntento((n) => n + 1); }} />;
  }
  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-line bg-white motion-reduce:animate-none" />
          ))}
        </div>
        <div className="h-40 animate-pulse rounded-2xl border border-line bg-white motion-reduce:animate-none" />
      </div>
    );
  }
  if (sales.length === 0) {
    return (
      <EmptyState
        icon={<ChartIcon className="h-7 w-7" />}
        title="Todavía no hay ventas cargadas"
        text="Cuando cargues pedidos con monto y fecha, acá ves la facturación y la ganancia."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Plata que debería haber: saldo + ventas cobradas − compras, por medio de pago */}
      <CajaPanel onPedido={onPedido} />

      {/* Facturación */}
      <section>
        <h3 className="mb-2 text-sm font-bold text-ink">💰 Facturación</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <BigCard label="Esta semana" rev={stats.week.rev} cnt={stats.week.cnt} />
          <BigCard label="Este mes" rev={stats.month.rev} cnt={stats.month.cnt} />
          <BigCard label="Este año" rev={stats.year.rev} cnt={stats.year.cnt} />
        </div>
      </section>

      {/* Plata en mercadería: stock actual × costo */}
      <ValorMercaderia conGanancia />

      {/* Compras de mercadería y resultado (lo que entró menos lo que se gastó en mercadería) */}
      {compras.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-bold text-ink">
            🛒 Compras y resultado <span className="font-normal text-muted">(facturado − compras de mercadería)</span>
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ResultCard label="Este mes" rev={stats.month.rev} gasto={gastos.mes} />
            <ResultCard label="Este año" rev={stats.year.rev} gasto={gastos.anio} />
          </div>
          {comprasFilas.length > 0 && (
            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
              {comprasFilas.map((r, i) => {
                const m = String(r.fecha || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
                const total = Math.round(Number(r.total) || 0);
                return (
                  <li key={String(r.id ?? i)}>
                    <button
                      type="button"
                      onClick={() => r.id && onCompra?.(String(r.id))}
                      disabled={!r.id || !onCompra}
                      aria-label={`Editar la compra de ${r.proveedor || "mercadería"}${m ? ` del ${m[3]}/${m[2]}/${m[1]}` : ""}`}
                      className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-page-soft active:bg-accent-soft disabled:cursor-default disabled:hover:bg-transparent motion-reduce:transition-none"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">
                          {[r.proveedor || "Compra", m ? `${m[3]}/${m[2]}/${m[1]}` : ""].filter(Boolean).join(" · ")}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted">{resumenCompra(r)}</p>
                      </div>
                      <span className="flex shrink-0 items-center gap-2">
                        {total > 0 && <span className="text-sm font-bold text-sale">− {formatPrice(total)}</span>}
                        {onCompra && r.id ? <span aria-hidden className="text-muted">›</span> : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Beneficio */}
      <section>
        <h3 className="mb-2 text-sm font-bold text-ink">
          📈 Beneficio <span className="font-normal text-muted">(venta − costo)</span>
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <ProfitCard label="Esta semana" value={stats.week.prof} sub="venta − costo" />
          <ProfitCard label="Este mes" value={stats.month.prof} sub="venta − costo" />
          <ProfitCard
            label="Este año"
            value={stats.year.prof}
            sub={`${stats.year.withCost} de ${stats.year.cnt} con costo`}
          />
        </div>
      </section>

      {/* Promedios */}
      <section className="rounded-2xl border border-line bg-white p-5">
        <h3 className="mb-3 text-sm font-bold text-ink">Promedios</h3>
        <div className="grid grid-cols-2 gap-4">
          <Avg big={stats.avgSalesWeek.toFixed(1)} small="ventas / semana" />
          <Avg big={stats.avgSalesMonth.toFixed(1)} small="ventas / mes" />
          <Avg big={formatPrice(Math.round(stats.avgRevWeek))} small="por semana" />
          <Avg big={formatPrice(Math.round(stats.avgRevMonth))} small="por mes" />
        </div>
      </section>

      {/* Gráfico: últimas 8 semanas (facturación y beneficio) */}
      <WeeklyChart weeks={stats.weeks} />

      {/* Por año */}
      <Breakdown
        title="Por año"
        rows={stats.years.map((y) => ({
          label: String(y.y),
          sub: `${y.cnt} ${y.cnt === 1 ? "venta" : "ventas"}`,
          rev: y.rev,
          prof: y.prof,
        }))}
      />

      {/* Por mes */}
      <Breakdown
        title="Por mes"
        rows={stats.months.map((m) => ({
          label: `${MESES[m.m]} ${m.y}`,
          sub: `${m.cnt} ${m.cnt === 1 ? "venta" : "ventas"}`,
          rev: m.rev,
          prof: m.prof,
          compras: gastos.porMes.get(`${m.y}-${m.m}`),
        }))}
      />

      {/* Por semana */}
      <Breakdown
        title="Por semana"
        rows={stats.weeks.map((w) => {
          const end = new Date(w.start);
          end.setDate(end.getDate() + 6);
          return {
            label: `${dm(w.start)} – ${dm(end)}`,
            sub: `${w.cnt} ${w.cnt === 1 ? "venta" : "ventas"}`,
            rev: w.rev,
            prof: w.prof,
          };
        })}
      />
    </div>
  );
}

/** Barras simples (sin librerías) de las últimas 8 semanas con datos. */
function WeeklyChart({
  weeks,
}: {
  weeks: { start: Date; rev: number; prof: number; cnt: number }[];
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 30);
    return () => clearTimeout(t);
  }, []);
  const data = weeks.slice(0, 8).reverse(); // cronológico
  if (data.length < 2) return null;
  const max = Math.max(...data.map((w) => w.rev), 1);
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">Últimas semanas</h3>
        <div className="flex items-center gap-3 text-[11px] font-semibold text-muted">
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-primary" /> facturación</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-green-500" /> beneficio</span>
        </div>
      </div>
      <div className="flex h-36 items-end gap-2">
        {data.map((w) => (
          <div key={w.start.getTime()} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <div className="flex h-28 w-full items-end justify-center gap-1">
              <div
                title={`Facturación ${formatPrice(w.rev)}`}
                style={{ height: `${Math.max(4, (w.rev / max) * 100)}%` }}
                className={`w-1/2 origin-bottom rounded-t-md bg-primary transition-transform duration-200 ease-out motion-reduce:transition-none ${
                  mounted ? "scale-y-100" : "scale-y-0"
                }`}
              />
              <div
                title={`Beneficio ${formatPrice(w.prof)}`}
                style={{ height: `${Math.max(w.prof > 0 ? 4 : 0, (w.prof / max) * 100)}%` }}
                className={`w-1/2 origin-bottom rounded-t-md bg-green-500 transition-transform duration-200 ease-out motion-reduce:transition-none ${
                  mounted ? "scale-y-100" : "scale-y-0"
                }`}
              />
            </div>
            <span className="truncate text-[10px] font-semibold text-muted">{dm(w.start)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function BigCard({ label, rev, cnt }: { label: string; rev: number; cnt: number }) {
  return (
    <div className="flex items-start justify-between rounded-2xl border border-line bg-white p-5">
      <div>
        <p className="font-display text-2xl font-black text-primary">{formatPrice(rev)}</p>
        <p className="mt-1 text-sm font-semibold text-ink">{label}</p>
        <p className="text-xs text-muted">{cnt} {cnt === 1 ? "venta" : "ventas"}</p>
      </div>
      <ChartIcon className="h-5 w-5 shrink-0 text-accent" />
    </div>
  );
}

function ResultCard({ label, rev, gasto }: { label: string; rev: number; gasto: number }) {
  const res = rev - gasto;
  return (
    <div className="rounded-2xl border border-line bg-white p-5">
      <p className="text-sm font-semibold text-ink">{label}</p>
      <dl className="mt-2 space-y-1 text-sm">
        <div className="flex justify-between"><dt className="text-muted">Facturado</dt><dd className="font-semibold text-primary">{formatPrice(rev)}</dd></div>
        <div className="flex justify-between"><dt className="text-muted">Compras de mercadería</dt><dd className="font-semibold text-sale">− {formatPrice(gasto)}</dd></div>
        <div className="flex justify-between border-t border-line pt-2">
          <dt className="font-bold text-ink">Resultado</dt>
          <dd className={`font-display text-xl font-black ${res >= 0 ? "text-green-600" : "text-sale"}`}>{res < 0 ? "− " : ""}{formatPrice(Math.abs(res))}</dd>
        </div>
      </dl>
    </div>
  );
}

function ProfitCard({ label, value, sub }: { label: string; value: number; sub: string }) {
  return (
    <div className="flex items-start justify-between rounded-2xl border border-green-200 bg-green-50 p-5">
      <div>
        <p className="font-display text-2xl font-black text-green-600">
          {formatPrice(value)}
        </p>
        <p className="mt-1 text-sm font-semibold text-ink">{label}</p>
        <p className="text-xs text-muted">{sub}</p>
      </div>
      <span className="shrink-0 text-green-600">↗</span>
    </div>
  );
}

function Avg({ big, small }: { big: string; small: string }) {
  return (
    <div>
      <p className="font-display text-xl font-black text-primary">{big}</p>
      <p className="text-xs text-muted">{small}</p>
    </div>
  );
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; sub: string; rev: number; prof: number; compras?: number }[];
}) {
  if (rows.length === 0) return null;
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-white">
      <div className="border-b border-line px-5 py-3">
        <h3 className="text-sm font-bold text-ink">
          {title} <span className="font-normal text-muted">facturación · beneficio</span>
        </h3>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center justify-between px-5 py-3">
            <div>
              <p className="text-sm font-semibold capitalize text-ink">{r.label}</p>
              <p className="text-xs text-muted">{r.sub}</p>
            </div>
            <div className="text-right">
              <p className="font-bold text-primary">{formatPrice(r.rev)}</p>
              {r.prof > 0 && (
                <p className="text-sm font-semibold text-green-600">
                  ↗ {formatPrice(r.prof)}
                </p>
              )}
              {!!r.compras && (
                <p className="text-xs font-semibold text-sale">🛒 − {formatPrice(r.compras)} en compras</p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
