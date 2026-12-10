"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Product } from "@/lib/types";
import { useProducts } from "@/context/ProductsContext";
import { useCategories } from "@/context/CategoriesContext";
import { formatPrice } from "@/lib/format";
import { brandName } from "@/data/brands";
import { CloseIcon, PlusIcon, TrashIcon } from "@/components/Icons";
import { useDollar, costToPesos } from "./AdminProducts";
import { vendePorCaja, saboresConStock, sePuedeVender } from "@/lib/stock";
import { MoneyInput } from "./MoneyInput";
import { listPrice } from "@/lib/config";
import { ProductPicker } from "./ProductPicker";

type Row = Record<string, string>;
type Pago = "Transferencia" | "Efectivo" | "Mercado Pago";
/** caja: se vende la caja cerrada (precio de la caja; descuenta todas sus unidades). */
type Line = { pid: string; variant: string; qty: number; caja?: boolean };

/**
 * Pedido cargado a mano desde el CRM: se eligen productos del catálogo y el
 * precio sale solo según cómo paga (transferencia y efectivo = precio con
 * transferencia; Mercado Pago = precio publicado). Guarda detalle, items (para
 * descontar stock al aprobar), monto y costo.
 */
export function OrderSheet({
  initial,
  saving,
  onClose,
  onSave,
}: {
  /** Datos iniciales: cliente para un pedido nuevo, o el pedido completo para editarlo (con id). */
  initial?: {
    id?: string;
    cliente?: string;
    telefono?: string;
    pago?: string;
    items?: string;
    envio?: string;
    montoEnvio?: string;
    notas?: string;
    cobrado?: string;
  };
  saving: boolean;
  onClose: () => void;
  onSave: (r: Row) => void;
}) {
  const { products } = useProducts();
  const { categories } = useCategories();
  const [picker, setPicker] = useState(false);
  const dollar = useDollar();
  const [cliente, setCliente] = useState(initial?.cliente ?? "");
  const [telefono, setTelefono] = useState(initial?.telefono ?? "");
  const editing = !!initial?.id;
  const [pago, setPago] = useState<Pago>(() =>
    initial?.pago === "Efectivo" || initial?.pago === "Mercado Pago" ? initial.pago : "Transferencia",
  );
  // Al editar: reconstruye los renglones desde los items guardados (por nombre)
  const [lines, setLines] = useState<Line[]>(() => {
    if (!initial?.items) return [];
    try {
      const items = JSON.parse(initial.items) as { n: string; v?: string; q: number; caja?: boolean }[];
      return items
        .map((it) => {
          const p = products.find((x) => x.name === it.n);
          return p ? { pid: p.id, variant: it.v || "", qty: Math.max(1, Number(it.q) || 1), ...(it.caja ? { caja: true } : {}) } : null;
        })
        .filter((l): l is Line => l !== null);
    } catch {
      return [];
    }
  });
  const [montoEnvio, setMontoEnvio] = useState<string>(initial?.montoEnvio && Number(initial.montoEnvio) > 0 ? String(initial.montoEnvio) : "");
  const [envio, setEnvio] = useState(initial?.envio ?? "");
  const [notas, setNotas] = useState(initial?.notas ?? "");
  const [cobrado, setCobrado] = useState(initial?.cobrado ? initial.cobrado === "sí" : true);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const sorted = useMemo(
    () =>
      [...products].sort((a, b) => {
        const sa = a.inStock === false ? 1 : 0;
        const sb = b.inStock === false ? 1 : 0;
        return sa - sb || a.name.localeCompare(b.name, "es");
      }),
    [products],
  );

  const unitPrice = (p: Product, caja?: boolean) => {
    if (caja && vendePorCaja(p)) {
      const base = p.boxBasePrice ?? 0;
      return pago === "Mercado Pago" ? listPrice(base) : base;
    }
    return pago === "Mercado Pago" ? p.price : (p.basePrice ?? p.price);
  };
  // Unidades que mueve el renglón (una caja = todas sus unidades), para el costo.
  const unidades = (p: Product, l: Line) => l.qty * (l.caja && vendePorCaja(p) ? (p.unitsPerBox ?? 1) : 1);
  const unitCost = (p: Product): number => {
    if (p.combo && p.combo.length) {
      return p.combo.reduce((acc, c) => {
        const comp = products.find((x) => x.name === c.n);
        return acc + (comp ? costToPesos(comp.cost ?? 0, comp.costCurrency ?? "ARS", dollar) * c.q : 0);
      }, 0);
    }
    return costToPesos(p.cost ?? 0, p.costCurrency ?? "ARS", dollar);
  };

  const subtotal = lines.reduce((acc, l) => {
    const p = byId.get(l.pid);
    return acc + (p ? unitPrice(p, l.caja) * l.qty : 0);
  }, 0);
  const costo = lines.reduce((acc, l) => {
    const p = byId.get(l.pid);
    return acc + (p ? unitCost(p) * unidades(p, l) : 0);
  }, 0);
  const envioNum = Number(montoEnvio) || 0;
  const total = subtotal + envioNum;

  const addLine = () => setPicker(true);
  // Desde el selector: si el producto ya está en el pedido suma una unidad; si no, agrega el renglón.
  const agregar = (p: Product) => {
    if (!sePuedeVender(p)) return;
    setLines((ls) => {
      const i = ls.findIndex((l) => l.pid === p.id);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...ls, { pid: p.id, variant: saboresConStock(p)[0] ?? "", qty: 1 }];
    });
  };
  // Otro renglón del mismo producto con el primer sabor que todavía no esté en el pedido.
  const otroSabor = (i: number) =>
    setLines((ls) => {
      const p = byId.get(ls[i].pid);
      const usados = new Set(ls.filter((l) => l.pid === ls[i].pid).map((l) => l.variant));
      const libre = p ? saboresConStock(p).find((fl) => !usados.has(fl)) : undefined;
      if (!libre) return ls;
      return [...ls.slice(0, i + 1), { pid: ls[i].pid, variant: libre, qty: 1 }, ...ls.slice(i + 1)];
    });
  const cantidades = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) m.set(l.pid, (m.get(l.pid) ?? 0) + l.qty);
    return m;
  }, [lines]);
  const incompleto = lines.length === 0 || lines.some((l) => !byId.get(l.pid));
  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i: number) => setLines((ls) => ls.filter((_, j) => j !== i));

  // Número del pedido nuevo, fijo mientras el formulario esté abierto: si la
  // misma alta llega dos veces, el servidor la reconoce y no la duplica.
  const [nuevoId] = useState(() => "id" + Date.now() + String(Math.floor(Math.random() * 1000)).padStart(3, "0"));
  // Evita un segundo envío mientras el primero está en curso (doble toque).
  const enviando = useRef(false);
  useEffect(() => {
    if (!saving) enviando.current = false;
  }, [saving]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliente.trim() || incompleto || saving || enviando.current) return;
    enviando.current = true;
    const items = lines
      .map((l) => {
        const p = byId.get(l.pid);
        return p ? { n: p.name, v: l.variant || "", q: l.qty, ...(l.caja && vendePorCaja(p) ? { caja: true } : {}) } : null;
      })
      .filter(Boolean);
    const detalle = lines
      .map((l) => {
        const p = byId.get(l.pid);
        const caja = p && l.caja && vendePorCaja(p) ? ` [Caja x${p.unitsPerBox}]` : "";
        return p ? `${l.qty}x ${p.name}${caja}${l.variant ? ` (${l.variant})` : ""}` : "";
      })
      .filter(Boolean)
      .join(" | ");
    onSave({
      ...(editing ? {} : { id: nuevoId }),
      cliente: cliente.trim(),
      telefono: telefono.trim(),
      detalle,
      monto: String(Math.round(total)),
      costo: costo > 0 ? String(Math.round(costo)) : "",
      pago,
      envio: envio.trim(),
      montoEnvio: envioNum > 0 ? String(envioNum) : "",
      notas: notas.trim(),
      items: JSON.stringify(items),
      // "Descontado" lo maneja el servidor: al editar no se manda (si iba en "no",
      // después se volvía a descontar el stock).
      ...(editing ? {} : { descontado: "no" }),
      cobrado: cobrado ? "sí" : "no",
    });
  };

  const PAGOS: { v: Pago; hint: string }[] = [
    { v: "Transferencia", hint: "precio con transferencia" },
    { v: "Efectivo", hint: "precio con transferencia" },
    { v: "Mercado Pago", hint: "precio publicado" },
  ];

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 animate-fade-in bg-black/50 motion-reduce:animate-none" onClick={onClose} />
      <form
        onSubmit={submit}
        className="relative max-h-[92vh] w-full max-w-md animate-section-in overflow-y-auto rounded-t-2xl bg-page p-5 motion-reduce:animate-none sm:rounded-2xl"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="truncate font-display text-lg font-bold text-primary">
            {editing ? "Editar pedido" : "Nuevo pedido"}{initial?.cliente ? ` · ${initial.cliente}` : ""}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink hover:bg-page-soft"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          {/* Cliente */}
          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2 block">
              <span className="mb-1 block text-xs font-semibold text-ink">
                Cliente <span className="text-sale">*</span>
              </span>
              <input value={cliente} onChange={(e) => setCliente(e.target.value)} required className="input h-11 text-base" />
            </label>
            <label className="col-span-2 block">
              <span className="mb-1 block text-xs font-semibold text-ink">Teléfono</span>
              <input value={telefono} onChange={(e) => setTelefono(e.target.value)} type="tel" className="input h-11 text-base" />
            </label>
          </div>

          {/* Forma de pago */}
          <div>
            <span className="mb-1 block text-xs font-semibold text-ink">Forma de pago</span>
            <div className="grid grid-cols-3 gap-2">
              {PAGOS.map((o) => (
                <button
                  key={o.v}
                  type="button"
                  onClick={() => setPago(o.v)}
                  className={`rounded-xl border px-2 py-2 text-xs font-bold transition-colors ${
                    pago === o.v ? "border-primary bg-primary text-white" : "border-line bg-white text-ink"
                  }`}
                >
                  {o.v}
                  <span className={`block text-[10px] font-medium ${pago === o.v ? "text-white/70" : "text-muted"}`}>
                    {o.hint}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Productos */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Productos</span>
              <button type="button" onClick={addLine} className="inline-flex items-center gap-1 text-xs font-bold text-primary">
                <PlusIcon className="h-4 w-4" /> Agregar producto
              </button>
            </div>
            {lines.length === 0 ? (
              <button
                type="button"
                onClick={addLine}
                className="w-full rounded-xl border border-dashed border-line bg-white py-4 text-sm font-semibold text-primary"
              >
                + Elegir productos
              </button>
            ) : (
              <ul className="space-y-2">
                {lines.map((l, i) => {
                  const p = byId.get(l.pid);
                  // Solo sabores con stock; si el pedido ya tenía uno agotado (al editar), se conserva.
                  const conStock = p ? saboresConStock(p) : [];
                  const flavors = l.variant && !conStock.includes(l.variant) ? [l.variant, ...conStock] : conStock;
                  const usados = new Set(lines.filter((x) => x.pid === l.pid).map((x) => x.variant));
                  const quedanSabores = conStock.some((fl) => !usados.has(fl));
                  return (
                    <li key={i} className="rounded-xl border border-line bg-white p-3">
                      <div className="flex items-start gap-2">
                        {p?.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.image} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-line bg-white object-contain" />
                        ) : (
                          <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line bg-white">📦</span>
                        )}
                        <div className="min-w-0 flex-1">
                          {p?.brand && <p className="truncate text-[10px] font-bold uppercase tracking-wide text-primary">{brandName(p.brand)}</p>}
                          <p className="line-clamp-2 text-sm font-semibold leading-snug text-ink">
                            {p?.name ?? "Producto"}
                            {p?.inStock === false && <span className="font-normal text-sale"> (sin stock)</span>}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeLine(i)}
                          aria-label="Quitar producto"
                          className="grid h-11 w-10 shrink-0 place-items-center rounded-lg text-sale hover:bg-sale/10"
                        >
                          <TrashIcon className="h-5 w-5" />
                        </button>
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        {flavors.length > 0 && (
                          <select
                            value={l.variant}
                            onChange={(e) => setLine(i, { variant: e.target.value })}
                            className="input h-10 min-w-0 flex-1 text-sm"
                          >
                            {flavors.map((fl) => (
                              <option key={fl} value={fl}>
                                {fl}
                              </option>
                            ))}
                          </select>
                        )}
                        {quedanSabores && (
                          <button
                            type="button"
                            onClick={() => otroSabor(i)}
                            className="h-10 shrink-0 rounded-lg border border-dashed border-line px-2 text-xs font-bold text-primary"
                          >
                            + sabor
                          </button>
                        )}
                        {p && vendePorCaja(p) && (
                          <div className="flex overflow-hidden rounded-lg border border-line text-xs font-bold">
                            {[false, true].map((c) => (
                              <button
                                key={String(c)}
                                type="button"
                                onClick={() => setLine(i, { caja: c })}
                                aria-pressed={!!l.caja === c}
                                className={`h-10 px-2.5 transition-colors ${!!l.caja === c ? "bg-primary text-white" : "bg-white text-muted"}`}
                              >
                                {c ? `Caja x${p.unitsPerBox}` : "Unidad"}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="ml-auto flex items-center rounded-lg border border-line">
                          <button
                            type="button"
                            onClick={() => setLine(i, { qty: Math.max(1, l.qty - 1) })}
                            aria-label="Menos"
                            className="h-10 w-9 text-lg font-bold text-primary"
                          >
                            −
                          </button>
                          <span className="w-8 text-center text-sm font-bold">{l.qty}</span>
                          <button
                            type="button"
                            onClick={() => setLine(i, { qty: l.qty + 1 })}
                            aria-label="Más"
                            className="h-10 w-9 text-lg font-bold text-primary"
                          >
                            +
                          </button>
                        </div>
                      </div>
                      {p && (
                        <p className="mt-2 text-right text-sm font-semibold text-ink">
                          {l.qty > 1 && <span className="text-xs font-normal text-muted">{l.qty} × {formatPrice(unitPrice(p, l.caja))} = </span>}
                          {formatPrice(unitPrice(p, l.caja) * l.qty)}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Envío */}
          <div className="grid grid-cols-[120px_1fr] gap-2">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink">Envío</span>
              <MoneyInput
                value={montoEnvio === "" ? "" : Number(montoEnvio) || ""}
                onChange={(n) => setMontoEnvio(n === "" ? "" : String(n))}
                placeholder="0"
                className="input h-11 w-full text-base"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink">Dirección / forma de entrega</span>
              <input value={envio} onChange={(e) => setEnvio(e.target.value)} className="input h-11 text-base" />
            </label>
          </div>

          <label className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2.5">
            <span>
              <span className="block text-sm font-semibold text-ink">Ya está cobrado</span>
              <span className="block text-xs text-muted">Si no, queda como &quot;Sin cobrar&quot; en la lista</span>
            </span>
            <input
              type="checkbox"
              checked={cobrado}
              onChange={(e) => setCobrado(e.target.checked)}
              className="h-5 w-5 accent-[rgb(var(--color-accent))]"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-ink">Notas</span>
            <textarea value={notas} onChange={(e) => setNotas(e.target.value)} className="input min-h-16 py-2 text-base" />
          </label>

          {/* Totales */}
          <div className="rounded-xl border border-line bg-white p-3 text-sm">
            <div className="flex justify-between text-muted">
              <span>Productos</span>
              <span>{formatPrice(subtotal)}</span>
            </div>
            {envioNum > 0 && (
              <div className="flex justify-between text-muted">
                <span>Envío</span>
                <span>{formatPrice(envioNum)}</span>
              </div>
            )}
            <div className="mt-1 flex justify-between border-t border-line pt-1 font-display text-lg font-black text-primary">
              <span>Total</span>
              <span>{formatPrice(total)}</span>
            </div>
            {costo > 0 && (
              <p className="mt-1 text-xs text-muted">
                Costo estimado {formatPrice(Math.round(costo))} · ganancia {formatPrice(Math.round(subtotal - costo))}
              </p>
            )}
          </div>
        </div>

        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onClose} className="btn btn-outline btn-md flex-1">
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving || incompleto || !cliente.trim()}
            className="btn btn-primary btn-md flex-1 disabled:opacity-60"
          >
            {saving ? "Guardando…" : editing ? "Guardar cambios" : "Guardar pedido"}
          </button>
        </div>
      </form>
      {picker && (
        <ProductPicker
          productos={sorted}
          categorias={categories}
          precio={(p) => unitPrice(p)}
          cantidades={cantidades}
          onAgregar={agregar}
          onCerrar={() => setPicker(false)}
        />
      )}
    </div>
  );
}
