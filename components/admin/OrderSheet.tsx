"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Product } from "@/lib/types";
import { useProducts } from "@/context/ProductsContext";
import { useCategories } from "@/context/CategoriesContext";
import { formatPrice } from "@/lib/format";
import { brandName } from "@/data/brands";
import { CloseIcon, PlusIcon, TrashIcon } from "@/components/Icons";
import { useDollar, costToPesos } from "./AdminProducts";
import { vendePorCaja, saboresConStock, sePuedeVender, comboComponents, availableVariants } from "@/lib/stock";
import { MoneyInput } from "./MoneyInput";
import { listPrice } from "@/lib/config";
import { ProductPicker } from "./ProductPicker";

type Row = Record<string, string>;
type Pago = "Transferencia" | "Efectivo" | "Mercado Pago";
/** caja: se vende la caja cerrada (precio de la caja; descuenta todas sus unidades). */
type Line = { pid: string; variant: string; qty: number; caja?: boolean; cv?: Record<string, string> };
type ItemGuardado = { n: string; v?: string; q: number; caja?: boolean; u?: number; cv?: Record<string, string> };
const mismoNombre = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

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
    estado?: string;
    monto?: string;
    costo?: string;
    descontado?: string;
  };
  saving: boolean;
  onClose: () => void;
  onSave: (r: Row) => void;
}) {
  const { products } = useProducts();
  const { categories } = useCategories();
  const [picker, setPicker] = useState(false);
  const dollar = useDollar();
  // La planilla devuelve números (teléfono 1144490982) y .trim() fallaba al
  // guardar: el botón no hacía nada (pedido de Maryan, 18/12).
  const [cliente, setCliente] = useState(String(initial?.cliente ?? ""));
  const [telefono, setTelefono] = useState(String(initial?.telefono ?? ""));
  const editing = !!initial?.id;
  const [pago, setPago] = useState<Pago>(() =>
    initial?.pago === "Efectivo" || initial?.pago === "Mercado Pago" ? initial.pago : "Transferencia",
  );
  // Al editar: reconstruye los renglones desde los items guardados (por nombre).
  const [itemsIniciales] = useState<ItemGuardado[]>(() => {
    try {
      const v = JSON.parse(initial?.items || "[]");
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  const [lineasIniciales] = useState<Line[]>(() =>
    itemsIniciales
      .map((it): Line | null => {
        const p = products.find((x) => mismoNombre(x.name, it.n));
        if (!p) return null;
        return {
          pid: p.id,
          variant: it.v || "",
          qty: Math.max(1, Number(it.q) || 1),
          ...(it.caja ? { caja: true } : {}),
          ...(it.cv && typeof it.cv === "object" ? { cv: it.cv } : {}),
        };
      })
      .filter((l): l is Line => l !== null),
  );
  // Productos del pedido que ya no están en el catálogo (borrados o renombrados):
  // antes se descartaban sin avisar y al guardar el pedido los perdía.
  const [faltantes] = useState<string[]>(() =>
    itemsIniciales.filter((it) => !products.some((x) => mismoNombre(x.name, it.n))).map((it) => it.n),
  );
  const [lines, setLines] = useState<Line[]>(lineasIniciales);
  const [montoEnvio, setMontoEnvio] = useState<string>(initial?.montoEnvio && Number(initial.montoEnvio) > 0 ? String(initial.montoEnvio) : "");
  const [envio, setEnvio] = useState(String(initial?.envio ?? ""));
  const [notas, setNotas] = useState(String(initial?.notas ?? ""));
  // Al editar arranca como está el pedido (antes un pedido sin cobrar quedaba
  // marcado "cobrado" con solo abrirlo y guardarlo). Si no se toca, no se manda.
  const [cobrado, setCobrado] = useState(() =>
    initial?.cobrado ? initial.cobrado === "sí" : editing ? String(initial?.estado ?? "").trim().toLowerCase() === "pagado" : true,
  );
  const [cobradoTocado, setCobradoTocado] = useState(false);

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

  const unitPrice = (p: Product, caja?: boolean, pg: Pago = pago) => {
    if (caja && vendePorCaja(p)) {
      const base = p.boxBasePrice ?? 0;
      return pg === "Mercado Pago" ? listPrice(base) : base;
    }
    return pg === "Mercado Pago" ? p.price : (p.basePrice ?? p.price);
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

  const subtotalDe = (ls: Line[], pg: Pago) =>
    ls.reduce((acc, l) => {
      const p = byId.get(l.pid);
      return acc + (p ? unitPrice(p, l.caja, pg) * l.qty : 0);
    }, 0);
  const costoDe = (ls: Line[]) =>
    ls.reduce((acc, l) => {
      const p = byId.get(l.pid);
      return acc + (p ? unitCost(p) * unidades(p, l) : 0);
    }, 0);
  const subtotal = subtotalDe(lines, pago);
  const costoCalc = costoDe(lines);
  const envioNum = Number(montoEnvio) || 0;
  // Al editar se conserva lo que el pedido tenía de distinto a los precios de
  // hoy (cupón, premio del Club, precios de ese día): antes guardar cualquier
  // cambio, aunque fueran las notas, recalculaba el monto y lo perdía.
  const pagoInicial: Pago = initial?.pago === "Efectivo" || initial?.pago === "Mercado Pago" ? initial.pago : "Transferencia";
  const ajuste =
    editing && Number(initial?.monto) > 0
      ? Math.round(Number(initial?.monto) - subtotalDe(lineasIniciales, pagoInicial) - (Number(initial?.montoEnvio) || 0))
      : 0;
  const total = Math.max(0, subtotal + envioNum + ajuste);
  // Costo: igual, sobre el costo guardado (con el dólar de ese día).
  const costoInicial = Number(initial?.costo) || 0;
  const costo = editing && costoInicial > 0 ? Math.max(0, costoInicial + costoCalc - costoDe(lineasIniciales)) : costoCalc;
  // Sin cotización del dólar no se puede calcular el costo de lo que está en USD.
  const usaDolar = lines.some((l) => {
    const p = byId.get(l.pid);
    if (!p) return false;
    if (p.combo?.length) return p.combo.some((c) => products.find((x) => mismoNombre(x.name, c.n))?.costCurrency === "USD");
    return p.costCurrency === "USD" && (p.cost ?? 0) > 0;
  });
  const faltaDolar = usaDolar && dollar <= 0;

  // ---- Stock: no se puede cargar más de lo que hay ----
  const claveUso = (nombre: string, v: string) => `${nombre.trim().toLowerCase()}|${(v || "").trim().toLowerCase()}`;
  // Lo que este mismo pedido ya tenía descontado vuelve al stock al editarlo.
  const yaDescontado = useMemo(() => {
    const m = new Map<string, number>();
    if (!editing || String(initial?.descontado ?? "").trim().toLowerCase() !== "sí") return m;
    for (const it of itemsIniciales) {
      const p = products.find((x) => mismoNombre(x.name, it.n));
      const u = (Number(it.q) || 0) * (it.caja ? (Number(it.u) > 1 ? Number(it.u) : p?.unitsPerBox ?? 1) : 1);
      m.set(claveUso(it.n, it.v || ""), (m.get(claveUso(it.n, it.v || "")) ?? 0) + u);
      m.set(claveUso(it.n, "*"), (m.get(claveUso(it.n, "*")) ?? 0) + u);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Cuánto se puede vender de ese producto y sabor (Infinity = sin seguimiento; los combos los controla el servidor).
  const disponible = (p: Product, v: string): number => {
    if (p.combo?.length) return Infinity;
    const vari = p.variants?.find((x) => x.name === v);
    if (vari && vari.qty != null) return vari.qty + (yaDescontado.get(claveUso(p.name, v)) ?? 0);
    const base = (p.stockQty ?? 0) > 0 ? (p.stockQty as number) : p.inStock === false ? 0 : Infinity;
    return base + (yaDescontado.get(claveUso(p.name, "*")) ?? 0);
  };
  const porSabor = (p: Product, v: string) => !!p.variants?.some((x) => x.name === v && x.qty != null);
  // Unidades que ya ocupa el pedido de ese producto (y sabor, si lleva stock por sabor).
  const usadas = (ls: Line[], p: Product, v: string) =>
    ls.reduce((acc, l) => (l.pid === p.id && (!porSabor(p, v) || l.variant === v) ? acc + unidades(p, l) : acc), 0);
  const paso = (p: Product, caja?: boolean) => (caja && vendePorCaja(p) ? (p.unitsPerBox ?? 1) : 1);
  const entra = (ls: Line[], p: Product, v: string, extra: number) => usadas(ls, p, v) + extra <= disponible(p, v);
  const excedidos = lines
    .map((l) => byId.get(l.pid))
    .filter((p, i): p is Product => !!p && !entra(lines, p, lines[i].variant, 0))
    .map((p) => p.name)
    .filter((n, i, a) => a.indexOf(n) === i);
  // Sabores elegibles de un combo (los productos del combo sin sabor fijo).
  const eleccionesCombo = (p: Product) => comboComponents(p, products).filter(({ comp, v }) => !v && comp.flavors.length > 0);

  const addLine = () => setPicker(true);
  // Desde el selector: si el producto ya está en el pedido (por unidad) suma una; si no, agrega el renglón.
  const agregar = (p: Product) => {
    if (!sePuedeVender(p)) return;
    setLines((ls) => {
      // Suma al primer renglón (por unidad) de ese producto que todavía tenga stock.
      const i = ls.findIndex((l) => l.pid === p.id && !l.caja && entra(ls, p, l.variant, 1));
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      // Si no, otro renglón con un sabor que no esté en el pedido y tenga stock.
      const yaEstan = new Set(ls.filter((l) => l.pid === p.id && !l.caja).map((l) => l.variant));
      if (yaEstan.size && !p.flavors.length) return ls;
      const variant = saboresConStock(p).find((fl) => !yaEstan.has(fl) && entra(ls, p, fl, 1)) ?? "";
      if (p.flavors.length && !variant) return ls;
      if (!p.flavors.length && !entra(ls, p, "", 1)) return ls;
      const comps = eleccionesCombo(p);
      const cv = comps.length
        ? Object.fromEntries(comps.map(({ comp }) => [comp.name, availableVariants(comp)[0] ?? comp.flavors[0] ?? ""]))
        : undefined;
      return [...ls, { pid: p.id, variant, qty: 1, ...(cv ? { cv } : {}) }];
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
  // Combo con un sabor sin elegir: no se sabría qué sabor descontar.
  const comboSinElegir = lines.some((l) => {
    const p = byId.get(l.pid);
    return !!p && eleccionesCombo(p).some(({ comp }) => !l.cv?.[comp.name]);
  });
  const incompleto =
    lines.length === 0 || lines.some((l) => !byId.get(l.pid)) || faltantes.length > 0 || excedidos.length > 0 || comboSinElegir;
  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i: number) => setLines((ls) => ls.filter((_, j) => j !== i));

  // Número del pedido nuevo, fijo mientras el formulario esté abierto: si la
  // misma alta llega dos veces, el servidor la reconoce y no la duplica.
  const [nuevoId] = useState(() => "id" + Date.now() + String(Math.floor(Math.random() * 1000)).padStart(3, "0"));
  // Evita un segundo envío mientras el primero está en curso (doble toque).
  const enviando = useRef(false);
  const [errorGuardar, setErrorGuardar] = useState("");
  useEffect(() => {
    if (!saving) enviando.current = false;
  }, [saving]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliente.trim() || incompleto || saving || enviando.current) return;
    enviando.current = true;
    setErrorGuardar("");
    // Si algo falla al armar el pedido, se avisa y el botón vuelve a andar
    // (antes quedaba trabado sin decir nada).
    try {
      armarYGuardar();
    } catch (err) {
      enviando.current = false;
      setErrorGuardar("No se pudo guardar: " + (err instanceof Error ? err.message : String(err)) + ". Avisale a Claude.");
    }
  };
  const armarYGuardar = () => {
    const items = lines
      .map((l) => {
        const p = byId.get(l.pid);
        return p
          ? {
              n: p.name,
              v: l.variant || "",
              q: l.qty,
              ...(l.caja && vendePorCaja(p) ? { caja: true } : {}),
              ...(l.cv && Object.keys(l.cv).length ? { cv: l.cv } : {}),
            }
          : null;
      })
      .filter(Boolean);
    const detalle = lines
      .map((l) => {
        const p = byId.get(l.pid);
        const caja = p && l.caja && vendePorCaja(p) ? ` [Caja x${p.unitsPerBox}]` : "";
        const elegidos = l.cv && Object.keys(l.cv).length ? ` [${Object.entries(l.cv).map(([k, v]) => `${k}: ${v}`).join(", ")}]` : "";
        return p ? `${l.qty}x ${p.name}${caja}${l.variant ? ` (${l.variant})` : ""}${elegidos}` : "";
      })
      .filter(Boolean)
      .join(" | ");
    onSave({
      ...(editing ? {} : { id: nuevoId }),
      cliente: cliente.trim(),
      telefono: telefono.trim(),
      detalle,
      monto: String(Math.round(total)),
      // Sin dólar no se pisa el costo guardado; en un pedido nuevo queda vacío.
      ...(faltaDolar ? (editing ? {} : { costo: "" }) : { costo: costo > 0 ? String(Math.round(costo)) : "" }),
      pago,
      envio: envio.trim(),
      montoEnvio: envioNum > 0 ? String(envioNum) : editing ? "0" : "",
      notas: notas.trim(),
      items: JSON.stringify(items),
      // "Descontado" lo maneja el servidor: al editar no se manda (si iba en "no",
      // después se volvía a descontar el stock).
      ...(editing ? {} : { descontado: "no" }),
      ...(!editing || cobradoTocado ? { cobrado: cobrado ? "sí" : "no" } : {}),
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
                  const quedanSabores = conStock.some((fl) => !usados.has(fl) && !!p && entra(lines, p, fl, 1));
                  const puedeMas = !!p && entra(lines, p, l.variant, paso(p, l.caja));
                  const pasado = !!p && !entra(lines, p, l.variant, 0);
                  const comps = p ? eleccionesCombo(p) : [];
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
                            {/* Pedido viejo sin sabor: se muestra así (antes parecía elegido el primero). */}
                            {!l.variant && <option value="">Sin sabor</option>}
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
                            disabled={!puedeMas}
                            aria-label="Más"
                            className="h-10 w-9 text-lg font-bold text-primary disabled:opacity-30"
                          >
                            +
                          </button>
                        </div>
                      </div>
                      {comps.length > 0 && (
                        <div className="mt-2 space-y-1.5">
                          {comps.map(({ comp }) => {
                            const opciones = saboresConStock(comp);
                            const actual = l.cv?.[comp.name] ?? "";
                            const lista = actual && !opciones.includes(actual) ? [actual, ...opciones] : opciones;
                            return (
                              <label key={comp.name} className="flex items-center gap-2 text-xs">
                                <span className="min-w-0 flex-1 truncate text-muted">{comp.name}</span>
                                <select
                                  value={actual}
                                  onChange={(e) => setLine(i, { cv: { ...(l.cv ?? {}), [comp.name]: e.target.value } })}
                                  className="input h-9 w-40 text-sm"
                                >
                                  {!actual && <option value="">Elegí el sabor</option>}
                                  {lista.map((fl) => (
                                    <option key={fl} value={fl}>
                                      {fl}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {pasado && p && (
                        <p className="mt-2 text-xs font-semibold text-sale">
                          No hay tanto stock{l.variant ? ` de ${l.variant}` : ""}: quedan {Math.max(0, disponible(p, l.variant))}.
                        </p>
                      )}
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
              onChange={(e) => {
                setCobrado(e.target.checked);
                setCobradoTocado(true);
              }}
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
            {ajuste !== 0 && (
              <div className="flex justify-between text-muted">
                <span>Ajuste del pedido original (cupón, descuento o precios de ese día)</span>
                <span className="shrink-0 pl-2">{ajuste < 0 ? "−" : "+"}{formatPrice(Math.abs(ajuste))}</span>
              </div>
            )}
            <div className="mt-1 flex justify-between border-t border-line pt-1 font-display text-lg font-black text-primary">
              <span>Total</span>
              <span>{formatPrice(total)}</span>
            </div>
            {costo > 0 && !faltaDolar && (
              <p className="mt-1 text-xs text-muted">
                Costo estimado {formatPrice(Math.round(costo))} · ganancia {formatPrice(Math.round(total - envioNum - costo))}
              </p>
            )}
            {faltaDolar && (
              <p className="mt-1 text-xs font-semibold text-sale">
                Sin cotización del dólar: el costo de los productos en USD no se puede calcular ahora.
              </p>
            )}
          </div>
          {faltantes.length > 0 && (
            <p className="rounded-xl border border-sale/40 bg-sale/5 p-3 text-xs font-semibold text-sale">
              Este pedido tiene productos que ya no están en el catálogo ({faltantes.join(", ")}). Para no perderlos,
              no se puede guardar desde acá: corregilo en la planilla o volvé a crear el producto con ese nombre.
            </p>
          )}
          {excedidos.length > 0 && (
            <p className="rounded-xl border border-sale/40 bg-sale/5 p-3 text-xs font-semibold text-sale">
              No hay stock suficiente de: {excedidos.join(", ")}. Bajá la cantidad para poder guardar.
            </p>
          )}
        </div>

        {errorGuardar && (
          <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
            {errorGuardar}
          </p>
        )}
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
