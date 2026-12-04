"use client";

import { useState } from "react";
import type { AnalisisPrecio } from "@/lib/types";
import { formatPrice } from "@/lib/format";
import { listPrice } from "@/lib/config";
import { ChevronDownIcon } from "@/components/Icons";

const NIVELES = {
  bajo: { titulo: "Bajo", para: "Para que rote" },
  medio: { titulo: "Medio", para: "Para ganar algo" },
  alto: { titulo: "Alto", para: "Para ganar bastante" },
} as const;

// Solo links http/https (nunca "javascript:" u otros esquemas).
function urlSegura(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function fechaCorta(f: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f);
  return m ? `${m[3]}/${m[2]}` : f;
}

/**
 * Análisis de precio de mercado (lo carga Claude en la planilla): precio bajo,
 * medio y alto con la ganancia según el costo actual, y los precios que se
 * encontraron en Mercado Libre y otras tiendas. "Usar este" carga ese precio.
 */
export function PrecioSugerido({
  analisis,
  costoUnidad,
  nCaja,
  precioUnidad,
  precioCaja,
  onUsar,
}: {
  analisis: AnalisisPrecio[];
  /** Costo de cada unidad en pesos (0 = sin costo cargado). */
  costoUnidad: number;
  nCaja: number;
  precioUnidad: number;
  precioCaja: number;
  onUsar: (para: "unidad" | "caja", precio: number) => void;
}) {
  const [abierto, setAbierto] = useState(true);
  // El más nuevo primero; uno por unidad y otro por caja como máximo.
  const lista = [...analisis].sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  const vistos = new Set<string>();
  const mostrar = lista.filter((a) => (vistos.has(a.para) ? false : (vistos.add(a.para), true)));

  return (
    <div className="mt-3 rounded-lg border border-primary/25 bg-white">
      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span className="text-xs font-bold text-primary">
          Precio sugerido
          <span className="ml-1 font-normal text-muted">· análisis del {fechaCorta(mostrar[0].fecha)}</span>
        </span>
        <ChevronDownIcon className={`h-4 w-4 text-muted transition-transform ${abierto ? "rotate-180" : ""}`} />
      </button>

      {abierto && (
        <div className="space-y-4 border-t border-line/70 px-3 pb-3 pt-3">
          {mostrar.map((a) => {
            const costo = a.para === "caja" ? costoUnidad * Math.max(1, nCaja) : costoUnidad;
            const actual = a.para === "caja" ? precioCaja : precioUnidad;
            return (
              <div key={a.para}>
                <p className="mb-2 text-xs font-semibold text-ink">
                  {a.para === "caja" ? `Precio de la caja${nCaja > 1 ? ` (${nCaja} unidades)` : ""}` : "Precio de cada una"}
                  <span className="font-normal text-muted"> · con transferencia</span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(["bajo", "medio", "alto"] as const).map((nivel) => {
                    const op = a.opciones.find((o) => o.nivel === nivel);
                    if (!op) return <div key={nivel} />;
                    const ganancia = op.precio - costo;
                    const margen = op.precio > 0 ? Math.round((ganancia / op.precio) * 100) : 0;
                    const elegido = actual === op.precio;
                    const recomendado = a.recomendado === nivel;
                    return (
                      <div
                        key={nivel}
                        className={`flex flex-col rounded-lg border p-2 ${
                          elegido ? "border-primary bg-primary/5" : recomendado ? "border-accent bg-accent-soft" : "border-line"
                        }`}
                      >
                        <span className="text-[11px] font-bold text-ink">{NIVELES[nivel].titulo}</span>
                        <span className="text-[10px] leading-tight text-muted">{NIVELES[nivel].para}</span>
                        <span className="mt-1 font-display text-base font-black text-primary">{formatPrice(op.precio)}</span>
                        <span className="text-[10px] text-muted">web {formatPrice(listPrice(op.precio))}</span>
                        {costo > 0 && (
                          <span className={`mt-1 text-[10px] font-bold ${ganancia > 0 ? "text-green-700" : "text-sale"}`}>
                            {ganancia > 0 ? "Ganás" : "Perdés"} {formatPrice(Math.abs(Math.round(ganancia)))} · {margen}%
                          </span>
                        )}
                        {op.nota && <span className="mt-1 text-[10px] leading-tight text-muted">{op.nota}</span>}
                        <button
                          type="button"
                          disabled={elegido}
                          onClick={() => onUsar(a.para, op.precio)}
                          className={`mt-2 rounded-md px-2 py-1.5 text-[11px] font-bold transition-colors ${
                            elegido ? "bg-primary text-white" : "bg-page-soft text-primary hover:bg-primary hover:text-white"
                          }`}
                        >
                          {elegido ? "Elegido" : recomendado ? "Usar (recomendado)" : "Usar este"}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {a.mercado && a.mercado.length > 0 && (
                  <div className="mt-2 rounded-lg bg-page-soft px-3 py-2">
                    <p className="mb-1 text-[11px] font-semibold text-ink">Precios en el mercado</p>
                    <ul className="space-y-0.5 text-[11px] text-muted">
                      {a.mercado.map((m, i) => {
                        const url = urlSegura(m.url);
                        return (
                        <li key={i} className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0">
                            {url ? (
                              <a href={url} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline-offset-2 hover:underline">
                                {m.fuente}
                              </a>
                            ) : (
                              <span className="font-semibold text-ink">{m.fuente}</span>
                            )}
                            {m.detalle ? ` · ${m.detalle}` : ""}
                          </span>
                          <span className="shrink-0 font-bold text-ink">{formatPrice(m.precio)}</span>
                        </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {a.nota && <p className="mt-2 text-[11px] leading-snug text-muted">{a.nota}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
