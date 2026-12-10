"use client";

import { useEffect, useMemo, useState } from "react";
import type { Category, Product } from "@/lib/types";
import { formatPrice } from "@/lib/format";
import { brandName } from "@/data/brands";
import { estaEnCategoria } from "@/lib/categorias";
import { sePuedeVender } from "@/lib/stock";
import { ChevronDownIcon, GridIcon, PlusIcon, SearchIcon } from "@/components/Icons";

const sinAcento = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * Selector de productos para el pedido manual (igual que en el panel de SanOu):
 * buscador, categorías que se despliegan todas juntas y tarjetas con foto y
 * precio. Cada toque suma una unidad; la tarjeta muestra cuántas van.
 */
export function ProductPicker({
  productos,
  categorias,
  precio,
  cantidades,
  onAgregar,
  onCerrar,
}: {
  productos: Product[];
  categorias: Category[];
  precio: (p: Product) => number;
  /** Unidades de cada producto que ya están en el pedido (por id). */
  cantidades: Map<string, number>;
  onAgregar: (p: Product) => void;
  onCerrar: () => void;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [catsAbiertas, setCatsAbiertas] = useState(false);

  // Escape cierra; el fondo no se desplaza mientras está abierto.
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);

  // Solo las categorías que tienen algún producto.
  const chips = useMemo(
    () => categorias.filter((c) => productos.some((p) => estaEnCategoria(p, c.slug))),
    [categorias, productos],
  );
  const lista = useMemo(() => {
    const t = sinAcento(q.trim());
    return productos.filter(
      (p) =>
        (cat === "all" || estaEnCategoria(p, cat)) &&
        (!t || sinAcento(`${p.brand ? brandName(p.brand) : ""} ${p.name}`).includes(t)),
    );
  }, [productos, q, cat]);
  const nombreCat = cat === "all" ? "Todas las categorías" : chips.find((c) => c.slug === cat)?.name ?? cat;
  const elegir = (slug: string) => {
    setCat(slug);
    setCatsAbiertas(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Elegir productos"
      className="fixed inset-0 z-[110] flex animate-fade-in flex-col bg-page motion-reduce:animate-none sm:inset-x-auto sm:left-1/2 sm:my-6 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:rounded-2xl sm:shadow-soft"
    >
      {/* Buscador fijo arriba */}
      <div className="flex items-center gap-2 border-b border-line px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <label className="relative min-w-0 flex-1">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              // Al buscar se busca en todo el catálogo, no solo en la categoría elegida.
              if (e.target.value.trim()) setCat("all");
            }}
            type="search"
            placeholder="Buscar producto…"
            aria-label="Buscar producto"
            className="input h-11 w-full pl-9 text-base"
          />
        </label>
        <button type="button" onClick={onCerrar} className="btn btn-primary btn-md shrink-0 px-5">
          Listo
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        {/* Categorías: un botón con la actual que despliega todas juntas */}
        {chips.length > 0 && (
          <div className="mb-3">
            <button
              type="button"
              onClick={() => setCatsAbiertas((a) => !a)}
              aria-expanded={catsAbiertas}
              className="flex h-11 w-full items-center gap-2 rounded-xl border border-line bg-white px-3 text-sm font-bold text-ink"
            >
              <GridIcon className="h-4 w-4 text-primary" />
              <span className="min-w-0 flex-1 truncate text-left">{nombreCat}</span>
              <ChevronDownIcon
                className={`h-4 w-4 text-muted transition-transform duration-200 motion-reduce:transition-none ${catsAbiertas ? "rotate-180" : ""}`}
              />
            </button>
            {catsAbiertas && (
              <div className="mt-2 flex animate-fade-in flex-wrap gap-2 motion-reduce:animate-none">
                {[{ slug: "all", name: "Todas" }, ...chips].map((c) => (
                  <button
                    key={c.slug}
                    type="button"
                    onClick={() => elegir(c.slug)}
                    aria-pressed={cat === c.slug}
                    className={`rounded-full border px-3.5 py-2 text-sm font-semibold transition-colors ${
                      cat === c.slug ? "border-primary bg-primary text-white" : "border-line bg-white text-ink"
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {lista.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No hay productos con esa búsqueda.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2.5">
            {lista.map((p) => {
              const cant = cantidades.get(p.id) ?? 0;
              const sinStock = !sePuedeVender(p);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onAgregar(p)}
                    disabled={sinStock}
                    aria-label={`Agregar ${p.name}${cant ? ` (van ${cant})` : ""}`}
                    className={`relative flex h-full w-full flex-col overflow-hidden rounded-xl border bg-white p-2 text-left transition-transform active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 motion-reduce:transform-none ${
                      cant ? "border-primary" : "border-line"
                    }`}
                  >
                    <span className="relative block aspect-square w-full overflow-hidden rounded-lg bg-page-soft">
                      {p.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.image} alt="" loading="lazy" className={`h-full w-full object-contain ${sinStock ? "opacity-50" : ""}`} />
                      ) : (
                        <span aria-hidden className="grid h-full w-full place-items-center text-3xl">📦</span>
                      )}
                      {sinStock && (
                        <span className="absolute bottom-1 left-1 rounded-full bg-sale px-2 py-0.5 text-[10px] font-bold text-white">Sin stock</span>
                      )}
                    </span>
                    <span
                      aria-hidden
                      className={`absolute right-3 top-3 grid h-8 min-w-8 place-items-center rounded-full px-1.5 text-sm font-black shadow-soft ${
                        cant ? "bg-primary text-white" : "bg-white text-primary"
                      }`}
                    >
                      {cant ? cant : <PlusIcon className="h-4 w-4" />}
                    </span>
                    {p.brand && <span className="mt-2 truncate text-[10px] font-bold uppercase tracking-wide text-primary">{brandName(p.brand)}</span>}
                    <span className="line-clamp-3 text-[13px] font-semibold leading-snug text-ink">{p.name}</span>
                    <span className="mt-auto pt-1 text-sm font-black text-primary">{formatPrice(precio(p))}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
