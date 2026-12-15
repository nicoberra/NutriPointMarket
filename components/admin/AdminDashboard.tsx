"use client";

import { useEffect, useState } from "react";
import { useProducts } from "@/context/ProductsContext";
import { peekTable, ensureTable, subscribeTable } from "@/lib/tableCache";
import { formatPrice } from "@/lib/format";
import { pedidoCobrado, cuentaComoVenta } from "@/lib/caja";
import { UserIcon, ClipboardIcon, ChevronRightIcon } from "@/components/Icons";
import { useCountUp } from "./useCountUp";
import { ErrorState } from "@/components/Estados";
import { AvisosCompras } from "./AvisosCompras";

type Section = "productos" | "clientes" | "pedidos" | "facturacion";

function num(v: unknown): number {
  const n = Number(String(v ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}
function parseDate(v: unknown): Date | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const d = new Date(s.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d;
}
const low = (v: unknown) => String(v ?? "").trim().toLowerCase();

export function AdminDashboard({ onGo, onProducto, onToast }: {
  onGo: (s: Section) => void;
  /** Mensajes cortos (toast) del CRM. */
  onToast: (t: string) => void;
  /** Abre Productos con ese producto a la vista (para cargarle foto, stock, etc.). */
  onProducto: (nombre: string) => void;
}) {
  const { products } = useProducts();
  const [errorCarga, setErrorCarga] = useState(false);
  const [intento, setIntento] = useState(0);
  const [m, setM] = useState({
    clientes: 0,
    pedidos: 0,
    pendEntrega: 0,
    pendPago: 0,
    sinComprobante: 0,
    mesRev: 0,
    mesProf: 0,
    semRev: 0,
    semProf: 0,
  });

  useEffect(() => {
    // Al instante con lo ya cargado; se recalcula cuando llegan datos nuevos.
    const calc = (clientes: Record<string, unknown>[], pedidos: Record<string, unknown>[]) => {
        const now = new Date();
        const mk = now.getFullYear() * 12 + now.getMonth();
        const wkStart = new Date(now);
        wkStart.setHours(0, 0, 0, 0);
        wkStart.setDate(wkStart.getDate() - ((wkStart.getDay() + 6) % 7)); // lunes

        let pendEntrega = 0,
          pendPago = 0,
          sinComprobante = 0,
          mesRev = 0,
          mesProf = 0,
          semRev = 0,
          semProf = 0;

        for (const r of pedidos) {
          const amount = num(r.monto);
          const cost = num(r.costo);
          const date = parseDate(r.fecha);
          const pagado = pedidoCobrado(r);
          const entregado = low(r.estado) === "entregado";
          const esTransfer = low(r.pago).includes("transfer");

          if (!entregado) pendEntrega++;
          if (!pagado) pendPago++;
          const esWeb = String(r.id ?? "").startsWith("ped");
          if (esWeb && esTransfer && !pagado && !String(r.comprobante ?? "").trim()) sinComprobante++;

          // Solo ventas reales (no MP sin pagar / vencidos / pago a revisar); el envío no es ganancia.
          if (amount > 0 && date && cuentaComoVenta(r)) {
            const prof = cost > 0 ? amount - num(r.montoEnvio) - cost : 0;
            if (date.getFullYear() * 12 + date.getMonth() === mk) {
              mesRev += amount;
              mesProf += prof;
            }
            if (date >= wkStart) {
              semRev += amount;
              semProf += prof;
            }
          }
        }

        setM({
          clientes: clientes.length,
          pedidos: pedidos.length,
          pendEntrega,
          pendPago,
          sinComprobante,
          mesRev,
          mesProf,
          semRev,
          semProf,
        });
    };
    const run = () => {
      const c = peekTable<Record<string, unknown>>("Clientes");
      const p = peekTable<Record<string, unknown>>("Pedidos");
      if (c && p) calc(c, p);
    };
    run();
    const u1 = subscribeTable("Clientes", run);
    const u2 = subscribeTable("Pedidos", run);
    setErrorCarga(false);
    Promise.all([ensureTable("Clientes"), ensureTable("Pedidos")])
      .catch(() => {
        // Sin datos guardados no mostramos ceros engañosos: error + Reintentar.
        if (!peekTable("Pedidos") || !peekTable("Clientes")) setErrorCarga(true);
      })
      .finally(run);
    return () => {
      u1();
      u2();
    };
  }, [intento]);

  // Sin stock: productos agotados enteros y también los que se quedaron sin
  // algún sabor/color (variante en 0), aunque les queden otros.
  const sinStock = [
    ...products.filter((p) => p.inStock === false).map((p) => ({ p, agotadas: [] as string[] })),
    ...products
      .filter((p) => p.inStock !== false)
      .map((p) => ({ p, agotadas: (p.variants ?? []).filter((v) => v.qty === 0).map((v) => v.name) }))
      .filter((x) => x.agotadas.length > 0),
  ].slice(0, 12);
  const sinFoto = products.filter((p) => !p.image);
  const clientesN = useCountUp(m.clientes);
  const pedidosN = useCountUp(m.pedidos);

  return (
    <div className="space-y-5">
      <AvisosCompras onToast={onToast} />
      {errorCarga && (
        <ErrorState
          text="No pudimos traer clientes y pedidos. Revisá tu conexión y probá de nuevo."
          onRetry={() => setIntento((n) => n + 1)}
        />
      )}
      {/* Avisos primero (solo los que tienen algo): sin foto / sin stock */}
      {(sinFoto.length > 0 || sinStock.length > 0) && (
        <section className="space-y-4">
          {sinFoto.length > 0 && (
            <div>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-ink">
                Sin foto
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                  {sinFoto.length} · ocultos en la web
                </span>
              </h2>
              <ul className="space-y-2 sm:grid sm:grid-cols-2 sm:gap-2 sm:space-y-0 lg:grid-cols-3">
                {sinFoto.slice(0, 8).map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onProducto(p.name)}
                      aria-label={`Abrir ${p.name} en Productos para cargarle foto`}
                      className="flex w-full items-center justify-between rounded-xl border border-amber-200 bg-amber-50 p-3 text-left transition-colors hover:border-amber-400"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{p.name}</p>
                        <p className="text-xs text-muted">{p.brand || "—"}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-700">
                        Falta foto
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {sinStock.length > 0 && (
            <div>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-ink">
                Sin stock o sin algún sabor
                <span className="rounded-full bg-sale/10 px-2 py-0.5 text-[11px] font-bold text-sale">
                  {sinStock.length}
                </span>
              </h2>
              <ul className="space-y-2 sm:grid sm:grid-cols-2 sm:gap-2 sm:space-y-0 lg:grid-cols-3">
                {sinStock.map(({ p, agotadas }) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onProducto(p.name)}
                      aria-label={`Abrir ${p.name} en Productos para cargarle stock`}
                      className="flex w-full items-center justify-between rounded-xl border border-line bg-white p-3 text-left transition-colors hover:border-accent"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{p.name}</p>
                        <p className="truncate text-xs text-muted">
                          {agotadas.length > 0 ? `Se agotó: ${agotadas.join(", ")}` : formatPrice(p.basePrice ?? p.price)}
                        </p>
                      </div>
                      {/* Agotado entero en rojo; si solo faltan algunos sabores, en ámbar
                          (el producto se sigue vendiendo con los otros). */}
                      {agotadas.length > 0 ? (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-700">
                          Falta sabor
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-full bg-sale/10 px-2.5 py-1 text-xs font-bold text-sale">
                          Sin stock
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Clientes y Pedidos */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => onGo("clientes")}
          className="flex flex-col items-start gap-2 rounded-xl border border-line bg-white p-4 text-left transition-colors active:bg-page-soft"
        >
          <span className="grid h-10 w-10 place-items-center rounded-lg bg-accent-soft text-primary">
            <UserIcon className="h-5 w-5" />
          </span>
          <span className="font-display text-2xl font-black tabular-nums text-primary">{clientesN}</span>
          <span className="text-xs font-medium text-muted">Clientes</span>
        </button>
        <button
          onClick={() => onGo("pedidos")}
          className="flex flex-col items-start gap-2 rounded-xl border border-line bg-white p-4 text-left transition-colors active:bg-page-soft"
        >
          <span className="grid h-10 w-10 place-items-center rounded-lg bg-accent-soft text-primary">
            <ClipboardIcon className="h-5 w-5" />
          </span>
          <span className="font-display text-2xl font-black tabular-nums text-primary">{pedidosN}</span>
          <span className="text-xs font-medium text-muted">Pedidos</span>
        </button>
      </div>

      {/* Resumen de pedidos */}
      <section>
        <h2 className="mb-2 text-sm font-bold text-ink">Estado de los pedidos</h2>
        <div className="grid grid-cols-3 gap-3">
          <Mini label="Falta entregar" value={m.pendEntrega} tone="amber" onClick={() => onGo("pedidos")} />
          <Mini label="Falta cobrar" value={m.pendPago} tone="amber" onClick={() => onGo("pedidos")} />
          <Mini label="Sin comprobante" value={m.sinComprobante} tone="sale" onClick={() => onGo("pedidos")} />
        </div>
      </section>

      {/* Facturación y beneficio: las tarjetas llevan a Facturación */}
      <section>
        <h2 className="mb-2 text-sm font-bold text-ink">Facturación y beneficio</h2>
        <div className="grid grid-cols-2 gap-3">
          <Money
            label="Facturado este mes"
            value={m.mesRev}
            sub={`Semana: ${formatPrice(m.semRev)}`}
            onClick={() => onGo("facturacion")}
          />
          <Money
            label="Beneficio este mes"
            value={m.mesProf}
            sub={`Semana: ${formatPrice(m.semProf)}`}
            green
            onClick={() => onGo("facturacion")}
          />
        </div>
      </section>

      {sinFoto.length === 0 && sinStock.length === 0 && (
        <p className="rounded-xl border border-dashed border-line bg-white py-4 text-center text-sm text-muted">
          Todo en orden: todos los productos tienen foto y stock 👍
        </p>
      )}
    </div>
  );
}

function Mini({
  label,
  value,
  tone,
  onClick,
}: {
  label: string;
  value: number;
  tone: "amber" | "sale";
  onClick: () => void;
}) {
  const v = useCountUp(value);
  const color =
    value === 0
      ? "text-muted"
      : tone === "sale"
        ? "text-sale"
        : "text-amber-600";
  return (
    <button
      onClick={onClick}
      className="rounded-xl border border-line bg-white p-3 text-center transition-colors active:bg-page-soft"
    >
      <p className={`font-display text-2xl font-black tabular-nums ${color}`}>{v}</p>
      <p className="mt-0.5 text-[11px] font-medium leading-tight text-muted">{label}</p>
    </button>
  );
}

function Money({
  label,
  value,
  sub,
  green,
  onClick,
}: {
  label: string;
  value: number;
  sub?: string;
  green?: boolean;
  onClick?: () => void;
}) {
  const v = useCountUp(value);
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border p-4 text-left transition-colors active:bg-page-soft ${
        green ? "border-green-200 bg-green-50" : "border-line bg-white"
      }`}
    >
      <p
        className={`font-display text-xl font-black ${
          green ? "text-green-600" : "text-primary"
        }`}
      >
        {formatPrice(Math.round(v))}
      </p>
      <p className="mt-1 text-xs font-semibold text-ink">{label}</p>
      {sub && <p className="text-[11px] text-muted">{sub}</p>}
      <p className="mt-2 flex items-center gap-1 text-[11px] font-semibold text-primary">
        Ver facturación <ChevronRightIcon className="h-3.5 w-3.5" />
      </p>
    </button>
  );
}
