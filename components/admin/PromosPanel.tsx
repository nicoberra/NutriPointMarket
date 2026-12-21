"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { addRow, updateRow, deleteRow, listTable, lastApiError } from "@/lib/api";
import { peekTable, subscribeTable, ensureTable } from "@/lib/tableCache";
import { pedidoCobrado } from "@/lib/caja";
import { formatPrice } from "@/lib/format";
import { MoneyInput } from "./MoneyInput";
import { useConfirm } from "./useConfirm";
import { ErrorState } from "@/components/Estados";

interface Promo {
  id: string;
  codigo: string;
  tipo: "monto" | "porcentaje";
  valor: number;
  minimo: number;
  vence: string;
  maxUsos: number;
  unaPorCliente: boolean;
  activo: boolean;
}

type Row = Record<string, string>;

const hoy = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const num = (v: unknown) => Math.max(0, Math.round(Number(v) || 0));
const fechaCorta = (f: string) => (f ? f.split("-").reverse().join("/") : "");
const CODIGO = /^[A-Z0-9][A-Z0-9-]{2,19}$/;
const RESERVA_MS = 48 * 3600 * 1000;

function aPromo(x: Record<string, unknown>): Promo {
  return {
    id: String(x.id ?? ""),
    codigo: String(x.codigo ?? "").trim().toUpperCase(),
    tipo: x.tipo === "porcentaje" ? "porcentaje" : "monto",
    valor: num(x.valor),
    minimo: num(x.minimo),
    vence: String(x.vence ?? "").slice(0, 10),
    maxUsos: num(x.maxUsos),
    unaPorCliente: String(x.unaPorCliente ?? "").trim().toLowerCase() === "sí",
    activo: String(x.activo ?? "").trim().toLowerCase() !== "no",
  };
}

const textoDescuento = (p: Pick<Promo, "tipo" | "valor">) => (p.tipo === "porcentaje" ? `${p.valor}% OFF` : `${formatPrice(p.valor)} OFF`);

// Mismo criterio que el servidor: cuenta si está cobrado o es de las últimas 48 h.
function cuentaComoUso(r: Row): boolean {
  if (pedidoCobrado(r)) return true;
  const f = Date.parse(String(r.fecha ?? "").replace(" ", "T") + ":00-03:00");
  return !Number.isFinite(f) || Date.now() - f < RESERVA_MS;
}

const VACIO = { codigo: "", tipo: "porcentaje" as const, valor: "" as number | "", minimo: "" as number | "", vence: "", maxUsos: "" as number | "", unaPorCliente: false };
type Form = { codigo: string; tipo: "monto" | "porcentaje"; valor: number | ""; minimo: number | ""; vence: string; maxUsos: number | ""; unaPorCliente: boolean };

/**
 * Códigos promocionales (sección Clientes del CRM): códigos generales como
 * NAVIDAD10 que cualquiera puede usar en el checkout, con los límites que se
 * elijan. El descuento lo calcula y valida el servidor al crear el pedido.
 */
export function PromosPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [promos, setPromos] = useState<Promo[]>([]);
  const [estado, setEstado] = useState<"cargando" | "ok" | "error">("cargando");
  const [pedidos, setPedidos] = useState<Row[]>(() => (peekTable<Row>("Pedidos") ?? []) as Row[]);
  const [form, setForm] = useState<Form | null>(null);
  const [editId, setEditId] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const [copiado, setCopiado] = useState("");
  const { confirm, dialog } = useConfirm();

  const cargar = useCallback(async () => {
    setEstado("cargando");
    try {
      const l = await listTable<Record<string, unknown>>("Promos");
      setPromos(l.map(aPromo).filter((p) => p.codigo).reverse());
      setEstado("ok");
    } catch {
      setEstado("error");
    }
  }, []);
  useEffect(() => {
    void cargar();
    const un = subscribeTable("Pedidos", (rows) => setPedidos(rows as Row[]));
    ensureTable<Row>("Pedidos").then((r) => setPedidos(r as Row[])).catch(() => {});
    return un;
  }, [cargar]);

  // Usos y plata descontada por código, desde los pedidos (columna Cupón "CODIGO $X").
  const usos = useMemo(() => {
    const m = new Map<string, { n: number; plata: number }>();
    for (const r of pedidos) {
      const c = String(r.cupon ?? "").trim().toUpperCase();
      if (!c) continue;
      const [cod, monto] = c.split(" ");
      if (!cuentaComoUso(r)) continue;
      const u = m.get(cod) ?? { n: 0, plata: 0 };
      u.n++;
      u.plata += Number(String(monto ?? "").replace(/[^\d]/g, "")) || 0;
      m.set(cod, u);
    }
    return m;
  }, [pedidos]);

  const estadoDe = (p: Promo): { txt: string; cls: string } => {
    const u = usos.get(p.codigo)?.n ?? 0;
    if (!p.activo) return { txt: "Pausado", cls: "bg-page-soft text-muted" };
    if (p.vence && p.vence < hoy()) return { txt: "Vencido", cls: "bg-red-50 text-red-700" };
    if (p.maxUsos > 0 && u >= p.maxUsos) return { txt: "Agotado", cls: "bg-amber-100 text-amber-700" };
    return { txt: "Activo", cls: "bg-accent text-primary" };
  };

  const abrirNuevo = () => {
    setEditId("");
    setError("");
    setForm({ ...VACIO });
  };
  const abrirEditar = (p: Promo) => {
    setEditId(p.id);
    setError("");
    setForm({
      codigo: p.codigo,
      tipo: p.tipo,
      valor: p.valor || "",
      minimo: p.minimo || "",
      vence: p.vence,
      maxUsos: p.maxUsos || "",
      unaPorCliente: p.unaPorCliente,
    });
  };

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || guardando) return;
    const codigo = form.codigo.trim().toUpperCase().replace(/\s+/g, "");
    const valor = Number(form.valor) || 0;
    if (!CODIGO.test(codigo)) return setError("El código va de 3 a 20 letras o números, sin espacios (ej. NAVIDAD10).");
    if (/^SUPLE-/.test(codigo)) return setError("Los códigos que empiezan con SUPLE- son del regalo: elegí otro.");
    if (valor <= 0) return setError("Poné cuánto descuenta.");
    if (form.tipo === "porcentaje" && valor > 50) return setError("El porcentaje tiene que ser entre 1 y 50.");
    if (promos.some((p) => p.codigo === codigo && p.id !== editId)) return setError(`Ya existe el código ${codigo}.`);
    const datos = {
      codigo,
      tipo: form.tipo,
      valor,
      minimo: Number(form.minimo) || 0,
      vence: form.vence,
      maxUsos: Number(form.maxUsos) || 0,
      unaPorCliente: form.unaPorCliente ? "sí" : "no",
    };
    setError("");
    setGuardando(true);
    try {
      const ok = editId
        ? await updateRow("Promos", editId, datos)
        : await addRow("Promos", { id: "promo" + Date.now(), activo: "sí", ...datos });
      if (!ok) throw new Error(lastApiError || "No se pudo guardar");
      onToast(editId ? `Código ${codigo} actualizado ✓` : `Código ${codigo} creado ✓`);
      setForm(null);
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar");
    } finally {
      setGuardando(false);
    }
  };

  const pausar = async (p: Promo) => {
    setPromos((ps) => ps.map((x) => (x.id === p.id ? { ...x, activo: !p.activo } : x)));
    const ok = await updateRow("Promos", p.id, { activo: p.activo ? "no" : "sí" }).catch(() => false);
    onToast(ok ? (p.activo ? `${p.codigo} pausado` : `${p.codigo} activo ✓`) : "No se pudo cambiar" + (lastApiError ? `: ${lastApiError}` : ""));
    if (!ok) void cargar();
  };

  const borrar = async (p: Promo) => {
    const n = usos.get(p.codigo)?.n ?? 0;
    if (
      !(await confirm({
        title: `¿Borrar el código ${p.codigo}?`,
        message: n
          ? `Ya se usó en ${n} ${n === 1 ? "pedido" : "pedidos"}; esos pedidos no cambian. Si solo querés frenarlo, pausalo.`
          : "Deja de funcionar en el checkout.",
        confirmLabel: "Borrar",
      }))
    )
      return;
    setPromos((ps) => ps.filter((x) => x.id !== p.id));
    const ok = await deleteRow("Promos", p.id).catch(() => false);
    onToast(ok ? `Código ${p.codigo} borrado` : "No se pudo borrar" + (lastApiError ? `: ${lastApiError}` : ""));
    if (!ok) void cargar();
  };

  const copiar = async (codigo: string) => {
    try {
      await navigator.clipboard.writeText(codigo);
      setCopiado(codigo);
      setTimeout(() => setCopiado(""), 1800);
    } catch {
      /* se ve en pantalla */
    }
  };

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  return (
    <section className="rounded-2xl border border-line bg-white p-5" aria-busy={estado === "cargando"}>
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">🏷️ Códigos promocionales</p>
          <p className="mt-1 text-xs text-muted">
            Códigos que cualquiera puede escribir en el checkout (en «¿Tenés un cupón?»). El descuento es sobre los
            productos, no sobre el envío, y se valida al confirmar el pedido.
          </p>
        </div>
        {!form && (
          <button type="button" onClick={abrirNuevo} className="btn btn-primary btn-md shrink-0">
            + Nuevo código
          </button>
        )}
      </div>

      {form && (
        <form onSubmit={guardar} className="mt-4 space-y-3 rounded-xl border border-line bg-page-soft/50 p-4">
          <p className="text-sm font-bold text-ink">{editId ? `Editar ${form.codigo}` : "Nuevo código"}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink">Código</span>
              <input
                value={form.codigo}
                onChange={(e) => set("codigo", e.target.value.toUpperCase().replace(/\s+/g, ""))}
                placeholder="NAVIDAD10"
                maxLength={20}
                autoCapitalize="characters"
                className="input h-11 w-full font-bold uppercase tracking-wide"
                required
              />
            </label>
            <div>
              <span className="mb-1 block text-xs font-semibold text-ink">Descuento</span>
              <div className="flex gap-2">
                <div className="flex shrink-0 overflow-hidden rounded-xl border border-line" role="group" aria-label="Tipo de descuento">
                  {(["porcentaje", "monto"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => set("tipo", t)}
                      aria-pressed={form.tipo === t}
                      className={`h-11 px-4 text-sm font-bold transition-colors ${form.tipo === t ? "bg-primary text-white" : "bg-white text-ink"}`}
                    >
                      {t === "porcentaje" ? "%" : "$"}
                    </button>
                  ))}
                </div>
                <MoneyInput
                  value={form.valor}
                  onChange={(v) => set("valor", v)}
                  conSigno={form.tipo === "monto"}
                  placeholder={form.tipo === "porcentaje" ? "10" : "5.000"}
                  aria-label={form.tipo === "porcentaje" ? "Porcentaje de descuento" : "Monto de descuento"}
                  wrapClassName="flex-1"
                  className={`input h-11 w-full ${form.tipo === "monto" ? "pl-7" : ""}`}
                />
              </div>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink">Compra mínima en productos (opcional)</span>
              <MoneyInput value={form.minimo} onChange={(v) => set("minimo", v)} placeholder="Sin mínimo" aria-label="Compra mínima" className="input h-11 w-full pl-7" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink">Vence (opcional)</span>
              <input
                type="date"
                value={form.vence}
                min={editId ? undefined : hoy()}
                onChange={(e) => set("vence", e.target.value)}
                className="input h-11 w-full"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink">Cantidad máxima de usos (opcional)</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={form.maxUsos}
                onChange={(e) => set("maxUsos", e.target.value === "" ? "" : Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                placeholder="Sin límite"
                className="input h-11 w-full"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-3 self-end rounded-xl border border-line bg-white p-3">
              <input
                type="checkbox"
                checked={form.unaPorCliente}
                onChange={(e) => set("unaPorCliente", e.target.checked)}
                className="h-5 w-5 shrink-0 accent-[rgb(var(--color-primary))]"
              />
              <span className="text-sm font-semibold text-ink">Una vez por cliente (por WhatsApp o email)</span>
            </label>
          </div>
          {error && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => setForm(null)} className="btn btn-outline btn-md flex-1">
              Cancelar
            </button>
            <button type="submit" disabled={guardando} className="btn btn-primary btn-md flex-1 disabled:opacity-60">
              {guardando ? "Guardando…" : editId ? "Guardar cambios" : "Crear código"}
            </button>
          </div>
        </form>
      )}

      <div className="mt-4">
        {estado === "cargando" ? (
          <div className="h-16 animate-pulse rounded-xl bg-page-soft motion-reduce:animate-none" />
        ) : estado === "error" ? (
          <ErrorState onRetry={() => void cargar()} />
        ) : promos.length === 0 ? (
          !form && <p className="text-sm text-muted">Todavía no hay códigos. Tocá «Nuevo código» para crear el primero.</p>
        ) : (
          <ul className="space-y-2">
            {promos.map((p) => {
              const u = usos.get(p.codigo) ?? { n: 0, plata: 0 };
              const est = estadoDe(p);
              const reglas = [
                p.minimo ? `desde ${formatPrice(p.minimo)}` : "",
                p.vence ? `vence ${fechaCorta(p.vence)}` : "sin vencimiento",
                p.maxUsos ? `máx. ${p.maxUsos} ${p.maxUsos === 1 ? "uso" : "usos"}` : "",
                p.unaPorCliente ? "uno por cliente" : "",
              ].filter(Boolean);
              return (
                <li key={p.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copiar(p.codigo)}
                      className="rounded-lg bg-page-soft px-2.5 py-1 font-display text-lg font-black tracking-wide text-ink hover:bg-accent-soft"
                      aria-label={`Copiar el código ${p.codigo}`}
                    >
                      {p.codigo}
                    </button>
                    <span className="font-bold text-primary">{textoDescuento(p)}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${est.cls}`}>{est.txt}</span>
                    {copiado === p.codigo && <span className="text-xs font-semibold text-primary">¡Copiado!</span>}
                  </div>
                  <p className="mt-1.5 text-xs text-muted">{reglas.join(" · ")}</p>
                  <p className="mt-0.5 text-xs font-semibold text-ink">
                    {u.n === 0
                      ? "Sin usos todavía"
                      : `${u.n} ${u.n === 1 ? "uso" : "usos"}${p.maxUsos ? ` de ${p.maxUsos}` : ""} · ${formatPrice(u.plata)} descontados`}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
                    <button type="button" onClick={() => void pausar(p)} className="text-primary hover:underline">
                      {p.activo ? "Pausar" : "Activar"}
                    </button>
                    <button type="button" onClick={() => abrirEditar(p)} className="text-primary hover:underline">
                      Editar
                    </button>
                    <button type="button" onClick={() => void borrar(p)} className="text-sale hover:underline">
                      Borrar
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
