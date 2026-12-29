"use client";

import { useEffect, useRef, useState } from "react";
import { useConfirm } from "./useConfirm";
import { OrderSheet } from "./OrderSheet";
import { MoneyInput } from "./MoneyInput";
import { CompraSheet } from "./Compras";
import { addRow, updateRow, deleteRowDetalle, aprobarPedido, localAsset, lastApiError, api } from "@/lib/api";
import { peekTable, fetchTable, ensureTable, subscribeTable, patchTable } from "@/lib/tableCache";
import { useProducts } from "@/context/ProductsContext";
import { formatPrice } from "@/lib/format";
import { pedidoCobrado } from "@/lib/caja";

// Línea de un pedido en la lista («1x Whey (Vainilla) | 1x Combo [Proteína: Chocolate]»):
// el sabor o variante va en negrita para que resalte. Los corchetes sin «:» son la
// presentación (ej. caja) y quedan como están.
function conVariantesEnNegrita(texto: string) {
  const out: React.ReactNode[] = [];
  let ultimo = 0;
  for (const m of Array.from(texto.matchAll(/\(([^()]+)\)|\[([^\]]+)\]/g))) {
    const i = m.index ?? 0;
    out.push(texto.slice(ultimo, i));
    if (m[1] !== undefined) {
      out.push("(", <b key={i} className="font-bold text-ink">{m[1]}</b>, ")");
    } else if (m[2].includes(":")) {
      out.push("[");
      m[2].split(", ").forEach((par, k) => {
        const dos = par.indexOf(": ");
        if (k > 0) out.push(", ");
        if (dos < 0) out.push(par);
        else out.push(par.slice(0, dos + 2), <b key={`${i}-${k}`} className="font-bold text-ink">{par.slice(dos + 2)}</b>);
      });
      out.push("]");
    } else out.push(m[0]);
    ultimo = i + m[0].length;
  }
  out.push(texto.slice(ultimo));
  return out;
}
import { EmptyState, ErrorState } from "@/components/Estados";
import {
  CloseIcon,
  PlusIcon,
  ArrowRightIcon,
  WhatsappIcon,
  CheckIcon,
  SearchIcon,
  TrashIcon,
  UserIcon,
  ClipboardIcon,
} from "@/components/Icons";

export interface FieldDef {
  key: string;
  label: string;
  type?: "text" | "tel" | "number" | "date" | "textarea" | "select";
  required?: boolean;
  /** Opciones para type "select" */
  options?: string[];
}

export interface RecordsConfig {
  tab: string;
  addLabel: string;
  fields: FieldDef[];
  /** Título principal de cada fila */
  primary: (r: Record<string, string>) => string;
  /** Línea secundaria */
  secondary: (r: Record<string, string>) => string;
  /** Monto destacado al principio de la línea secundaria (ej. lo gastado en Compras, en naranja) */
  monto?: (r: Record<string, string>) => string;
  /** Parte de la línea secundaria que va en negrita (con un grupo de captura, ej. /(\d+ unidades)/) */
  destacar?: RegExp;
  /** Pone en negrita el sabor/variante de cada producto en la línea secundaria («1x Whey (Vainilla)») */
  variantesEnNegrita?: boolean;
  /** Muestra estado Pendiente/Entregado con toggle (para Pedidos) */
  estado?: boolean;
  /** Muestra botón "Aprobar pago" que descuenta stock (para Pedidos) */
  aprobar?: boolean;
  /** Permite eliminar la fila */
  deletable?: boolean;
  /** Permite abrir el detalle completo (para Pedidos) */
  detail?: boolean;
  /** Etiqueta opcional (ej: "Web" para clientes registrados desde la tienda) */
  tag?: (r: Record<string, string>) => string | undefined;
  /** Divide en dos solapas por origen web (para Clientes) */
  segments?: { mineLabel: string; webLabel: string };
  /** Muestra buscador */
  searchable?: boolean;
  searchPlaceholder?: string;
}

/** ¿La fila vino de un registro de la web? (origen === "web") */
function isWebRow(r: Record<string, string>): boolean {
  return String(r.origen ?? "").trim().toLowerCase() === "web";
}

type Row = Record<string, string>;

/**
 * Link de WhatsApp al celular del CLIENTE (no al de la tienda). Acepta el número como
 * se cargue: con o sin 54/9, con 0 de área o con el 15 (ej. "11 15 2345 6789").
 */
function telNacional(telefono: string | undefined): string {
  let d = String(telefono ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (d.startsWith("54")) {
    d = d.slice(2).replace(/^0/, "");
    if (d.startsWith("9")) d = d.slice(1);
  } else d = d.replace(/^0/, "");
  // Cargado como «9 11 5096-5121» (el 9 de celular sin el 54): se le saca el 9.
  if (d.length === 11 && d.startsWith("9")) d = d.slice(1);
  if (d.length === 12) {
    // número local con el 15 después del código de área (2, 3 o 4 dígitos)
    for (const k of [2, 3, 4]) if (d.slice(k, k + 2) === "15") { d = d.slice(0, k) + d.slice(k + 2); break; }
  }
  return d;
}

export function whatsappCliente(telefono: string | undefined, texto = ""): string {
  const d = telNacional(telefono);
  if (!d) return "";
  const num = d.length === 10 ? "549" + d : d;
  // api.whatsapp.com directo: wa.me rompe los emojis del texto al redirigir.
  return `https://api.whatsapp.com/send?phone=${num}${texto ? `&text=${encodeURIComponent(texto)}` : ""}`;
}

/** Fecha y hora local «AAAA-MM-DD HH:MM», como las guarda la planilla. */
function ahoraTexto(): string {
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export function AdminRecords({
  config,
  onToast,
  orderConfig,
  abrirId,
  onAbierto,
}: {
  config: RecordsConfig;
  onToast: (m: string) => void;
  /** Id de un pedido o compra para abrirlo directo en edición (viene de Facturación). */
  abrirId?: string;
  onAbierto?: () => void;
  /** Config de Pedidos (para crear un pedido desde la ficha de un cliente) */
  orderConfig?: RecordsConfig;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState(false);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [seg, setSeg] = useState<"mine" | "web">("mine");
  const [q, setQ] = useState("");
  const [detailRow, setDetailRow] = useState<Row | null>(null);
  const { confirm, dialog } = useConfirm();

  // Clientes: sus pedidos (para contar y listar), ficha, edición y nuevo pedido
  const isClientes = config.tab === "Clientes";
  const [pedidos, setPedidos] = useState<Row[]>([]);
  const [clientRow, setClientRow] = useState<Row | null>(null);
  const [editRow, setEditRow] = useState<Row | null>(null);
  const [orderFor, setOrderFor] = useState<Row | null>(null);
  const [editOrder, setEditOrder] = useState<Row | null>(null);
  // Al llegar desde Facturación con un pedido elegido, se abre su edición apenas cargan los datos.
  useEffect(() => {
    if (!abrirId || (config.tab !== "Pedidos" && config.tab !== "Compras")) return;
    const r = rows.find((x) => String(x.id ?? "") === abrirId);
    if (!r) return;
    if (config.tab === "Pedidos") setEditOrder(r);
    else setEditRow(r);
    onAbierto?.();
  }, [abrirId, rows, config.tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadPedidos = (forzar = false) => {
    if (!isClientes) return;
    const cached = peekTable<Row>("Pedidos");
    if (cached) setPedidos([...cached].reverse());
    (forzar ? fetchTable<Row>("Pedidos") : ensureTable<Row>("Pedidos")).catch(() => {});
  };
  useEffect(() => loadPedidos(), [config.tab]); // eslint-disable-line react-hooks/exhaustive-deps
  // Cuando llegan datos nuevos de Pedidos (de esta u otra sección), se muestran.
  useEffect(() => {
    if (!isClientes) return;
    return subscribeTable("Pedidos", (d) => setPedidos([...(d as Row[])].reverse()));
  }, [isClientes]);
  // Cruce cliente ↔ pedidos: por teléfono (últimos 10 dígitos) o por nombre exacto
  const normTel = (v?: string) => telNacional(v).slice(-10);
  const ordersOf = (c: Row): Row[] => {
    const tel = normTel(c.telefono);
    const name = String(c.nombre ?? "").trim().toLowerCase();
    return pedidos.filter(
      (p) =>
        (tel.length >= 8 && normTel(p.telefono) === tel) ||
        (name !== "" && String(p.cliente ?? "").trim().toLowerCase() === name),
    );
  };
  // Compras: tocar una compra abre directo su edición (ahí también se suma al stock).
  const openRow = (r: Row) => (config.tab === "Compras" ? setEditRow(r) : config.detail ? setDetailRow(r) : setClientRow(r));

  // Muestra al instante lo último cargado y actualiza en segundo plano
  // (más reciente primero). Solo muestra "Cargando…" la primera vez.
  const load = (forzar = false) => {
    const cached = peekTable<Row>(config.tab);
    if (cached) {
      setRows([...cached].reverse());
      setLoading(false);
    } else setLoading(true);
    setErrorCarga(false);
    (forzar ? fetchTable<Row>(config.tab) : ensureTable<Row>(config.tab))
      .catch(() => {
        if (!cached) setErrorCarga(true);
        else onToast("No se pudo actualizar (se muestran los últimos datos)");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => load(), [config.tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => subscribeTable(config.tab, (d) => setRows([...(d as Row[])].reverse())), [config.tab]);
  // Tras guardar: el servidor responde cuando ya escribió, así que alcanza con
  // una recarga. Si tardó demasiado (no sabemos si se guardó), una más a los 6 s.
  const tardo = useRef(false);
  const recargar = (extra?: (forzar?: boolean) => void) => {
    load(true);
    extra?.(true);
    if (tardo.current) {
      tardo.current = false;
      setTimeout(() => {
        load(true);
        extra?.(true);
      }, 6000);
    }
  };
  const detalleError = () => (lastApiError ? `: ${lastApiError}` : " (reintentá)");

  // Guardado al instante: el cambio se ve enseguida (lista, Facturación, Inicio),
  // la ventana se cierra y la planilla se actualiza por detrás. Si falla, avisa
  // y vuelve a los datos reales.
  const aplicarLocal = (tab: string, fn: (rows: Row[]) => Row[]) => {
    patchTable(tab, fn as unknown as Parameters<typeof patchTable>[1]);
    if (tab === config.tab) setRows((prev) => [...fn([...prev].reverse())].reverse());
  };
  const enSegundoPlano = (tarea: () => Promise<boolean>, okMsg: string | (() => Promise<string>), extra?: (forzar?: boolean) => void) => {
    (async () => {
      try {
        const ok = await tarea();
        onToast(ok ? (typeof okMsg === "string" ? okMsg : await okMsg().catch(() => "Guardado ✓")) : "No se pudo guardar" + detalleError() + " · se volvió a lo anterior");
      } catch {
        onToast("Tardó demasiado: verificá si se guardó");
        tardo.current = true;
      }
      recargar(extra);
    })();
  };

  // Todas las acciones con try/catch: si la planilla tarda o falla, avisa y
  // recarga (para volver a la verdad) en vez de quedar trabado o mentir.
  // Pedido cargado a mano desde Pedidos: si esa persona todavía no está en
  // Clientes (mismo teléfono o mismo nombre), se la anota. Devuelve true si la agregó.
  const anotarClienteDelPedido = async (pedido: Row): Promise<boolean> => {
    const nombre = String(pedido.cliente ?? "").trim();
    if (!nombre) return false;
    const clientes = (peekTable<Row>("Clientes") ?? (await ensureTable<Row>("Clientes"))) || [];
    const tel = normTel(pedido.telefono);
    const existe = clientes.some(
      (c) =>
        (tel.length >= 8 && normTel(c.telefono) === tel) ||
        String(c.nombre ?? "").trim().toLowerCase() === nombre.toLowerCase(),
    );
    if (existe) return false;
    const nuevo: Row = {
      id: "id" + Date.now() + String(Math.floor(Math.random() * 1000)).padStart(3, "0"),
      nombre,
      telefono: String(pedido.telefono ?? ""),
      direccion: String(pedido.envio ?? ""),
    };
    const ok = await addRow("Clientes", nuevo);
    if (ok) patchTable("Clientes", (rows) => (rows.some((r) => r.id === nuevo.id) ? rows : [...rows, nuevo]));
    return ok;
  };

  const handleAdd = async (obj: Row) => {
    if (saving) return;
    // Clientes: el id lo pone la planilla, así que se espera la respuesta.
    if (config.tab === "Clientes") {
      setSaving(true);
      try {
        const ok = await addRow(config.tab, obj);
        if (ok) setAdding(false);
        onToast(ok ? "Guardado ✓" : "No se pudo guardar" + detalleError());
      } catch {
        onToast("Tardó demasiado: verificá si se guardó");
        tardo.current = true;
      } finally {
        setSaving(false);
      }
      recargar(loadPedidos);
      return;
    }
    // id fijo para esta alta: si la solicitud llega dos veces, no se duplica
    if (!obj.id) obj = { ...obj, id: "id" + Date.now() + String(Math.floor(Math.random() * 1000)).padStart(3, "0") };
    const fila: Row = { ...obj, fecha: obj.fecha || ahoraTexto() };
    if (config.tab === "Pedidos") fila.descontado = "sí";
    if (config.tab === "Compras") fila.sumado = obj.sumar === "sí" ? "sí" : obj.sumar === "no" ? "no" : fila.sumado ?? "";
    aplicarLocal(config.tab, (rows) => (rows.some((r) => r.id === fila.id) ? rows : [...rows, fila]));
    setAdding(false);
    enSegundoPlano(
      () => addRow(config.tab, obj),
      async () =>
        config.tab === "Pedidos" && (await anotarClienteDelPedido(obj).catch(() => false))
          ? "Guardado ✓ · cliente agregado a Clientes"
          : "Guardado ✓",
      loadPedidos,
    );
  };

  const handleEdit = async (obj: Row) => {
    if (!editRow) return;
    const id = editRow.id;
    const cambios: Row = config.tab === "Compras" && obj.sumar === "sí" ? { ...obj, sumado: "sí" } : obj;
    aplicarLocal(config.tab, (rows) => rows.map((r) => (r.id === id ? { ...r, ...cambios } : r)));
    setClientRow((c) => (c && c.id === id ? { ...c, ...obj } : c));
    setEditRow(null);
    enSegundoPlano(() => updateRow(config.tab, id, obj), "Datos actualizados ✓");
  };

  const handleAddOrder = async (obj: Row) => {
    if (!orderConfig) return;
    // Aparece al instante en el historial; la recarga trae la fila real.
    patchTable("Pedidos", (rows) => (rows.some((r) => r.id === obj.id) ? rows : [...rows, { ...obj, fecha: ahoraTexto(), descontado: "sí" }]));
    setOrderFor(null);
    enSegundoPlano(() => addRow(orderConfig.tab, obj), "Pedido creado ✓ (stock descontado)", loadPedidos);
  };

  // Cobrado: manda la columna Cobrado ("no" = sin cobrar aunque el estado diga
  // "pagado"); si está vacía, cuentan los pagos aprobados (web/MP).
  const estaCobrado = (r: Row) => pedidoCobrado(r);
  const toggleCobrado = async (row: Row) => {
    const nuevo = estaCobrado(row) ? "no" : "sí";
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, cobrado: nuevo } : r)));
    // También en la copia compartida: Facturación (plata actual) se actualiza al toque.
    patchTable(config.tab, (rows) => rows.map((r) => (r.id === row.id ? { ...r, cobrado: nuevo } : r)));
    try {
      const r = await updateRow(config.tab, row.id, { cobrado: nuevo });
      if (r === false) throw new Error("no ok");
    } catch {
      onToast("No se pudo cambiar" + detalleError());
      load(true);
    }
  };

  const handleEditOrder = async (obj: Row) => {
    if (!editOrder) return;
    const id = editOrder.id;
    aplicarLocal("Pedidos", (rows) => rows.map((r) => (r.id === id ? { ...r, ...obj } : r)));
    setEditOrder(null);
    setDetailRow(null);
    enSegundoPlano(() => updateRow("Pedidos", id, obj), "Pedido actualizado ✓", loadPedidos);
  };

  const toggleEstado = async (row: Row) => {
    const nuevo = row.estado === "Entregado" ? "Pendiente" : "Entregado";
    // Un pedido cobrado por su estado ("pagado", con Cobrado vacío) dejaba de
    // contar como cobrado al pasar a Entregado: se fija Cobrado = sí.
    const fijarCobro = pedidoCobrado(row) && !String(row.cobrado ?? "").trim();
    const cambios: Row = fijarCobro ? { estado: nuevo, cobrado: "sí" } : { estado: nuevo };
    setRows((prev) =>
      prev.map((r) => (r.id === row.id ? { ...r, ...cambios } : r)),
    );
    try {
      const r = await updateRow(config.tab, row.id, cambios);
      if (r === false) throw new Error("no ok");
    } catch {
      onToast("No se pudo cambiar el estado" + detalleError());
      load(true);
    }
  };

  // Eliminar un pedido desde la ficha del cliente (va a la Papelera y, si
  // había descontado stock, lo repone).
  const eliminarPedido = async (p: Row) => {
    if (!String(p.id ?? "").trim()) {
      onToast("Este pedido no tiene id: borralo desde la planilla");
      return;
    }
    if (
      !(await confirm({
        title: "¿Eliminar este pedido?",
        message:
          (p.detalle ? String(p.detalle) + " · " : "") +
          (p.descontado === "sí" ? "El stock de sus productos se repone." : "No se puede deshacer."),
      }))
    )
      return;
    setPedidos((prev) => prev.filter((x) => x.id !== p.id));
    aplicarLocal("Pedidos", (rows) => rows.filter((x) => x.id !== p.id));
    try {
      const { ok, noRepuesto } = await deleteRowDetalle("Pedidos", p.id);
      onToast(
        !ok
          ? "No se pudo eliminar" + detalleError()
          : noRepuesto.length
            ? `Pedido eliminado · OJO: no se repuso el stock de ${noRepuesto.join(", ")} (ya no está en Productos)`
            : p.descontado === "sí"
              ? "Pedido eliminado · stock repuesto ✓"
              : "Pedido eliminado ✓",
      );
    } catch {
      onToast("Tardó demasiado: verificá si se eliminó");
      tardo.current = true;
    }
    recargar(loadPedidos);
  };

  const eliminar = async (row: Row) => {
    // Nunca borrar una fila sin id (podría borrarse otra). Se corrige desde la planilla.
    if (!String(row.id ?? "").trim()) {
      onToast("Este registro no tiene id: editalo o borralo desde la planilla");
      return;
    }
    if (
      !(await confirm({
        title: "¿Eliminar este registro?",
        message:
          row.descontado === "sí"
            ? "El stock de sus productos se repone. No se puede deshacer."
            : config.tab === "Compras" && String(row.sumado ?? "").trim().toLowerCase() === "sí"
              ? "Esta compra ya se sumó al stock: al borrarla se RESTAN esas unidades del stock. No se puede deshacer."
              : "No se puede deshacer.",
      }))
    )
      return;
    aplicarLocal(config.tab, (rows) => rows.filter((r) => r.id !== row.id));
    try {
      const { ok, noRepuesto } = await deleteRowDetalle(config.tab, row.id);
      // Antes no se miraba la respuesta: si fallaba igual decía "eliminado ✓".
      if (!ok) throw new Error("no ok");
      // El backend repone el stock si el pago ya estaba aprobado (descontado).
      onToast(
        noRepuesto.length
          ? `Eliminado · OJO: no se repuso el stock de ${noRepuesto.join(", ")} (ya no está en Productos)`
          : row.descontado === "sí"
          ? "Pedido eliminado · stock repuesto ✓"
          : isClientes
            ? "Cliente eliminado ✓"
            : "Pedido eliminado ✓",
      );
    } catch {
      onToast("No se pudo eliminar" + detalleError());
      load(true);
    }
  };

  const aprobarPago = async (row: Row) => {
    onToast("Descontando stock… ⏳");
    setRows((prev) =>
      prev.map((r) => (r.id === row.id ? { ...r, descontado: "sí", estado: "pagado" } : r)),
    );
    try {
      const ok = await aprobarPedido(row.id);
      onToast(ok ? "Stock descontado ✓" : "No se pudo descontar");
      if (!ok) load(true);
    } catch {
      onToast("Tardó demasiado: verificá el pedido");
      load(true);
    }
  };

  // Solapas por origen (Mis usuarios / Usuarios web)
  const mineRows = config.segments ? rows.filter((r) => !isWebRow(r)) : rows;
  const webRows = config.segments ? rows.filter(isWebRow) : [];
  const base = config.segments ? (seg === "web" ? webRows : mineRows) : rows;

  // Buscador
  const query = q.trim().toLowerCase();
  const visible =
    config.searchable && query
      ? base.filter((r) =>
          `${config.primary(r)} ${config.monto?.(r) ?? ""} ${config.secondary(r)}`.toLowerCase().includes(query),
        )
      : base;

  return (
    <div className="space-y-3">
      {config.segments && (
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setSeg("mine")}
            className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition-colors ${
              seg === "mine"
                ? "border-primary bg-primary text-white"
                : "border-line bg-white text-muted"
            }`}
          >
            {config.segments.mineLabel}{" "}
            <span className={seg === "mine" ? "text-white/70" : "text-muted"}>
              ({mineRows.length})
            </span>
          </button>
          <button
            onClick={() => setSeg("web")}
            className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition-colors ${
              seg === "web"
                ? "border-primary bg-primary text-white"
                : "border-line bg-white text-muted"
            }`}
          >
            {config.segments.webLabel}{" "}
            <span className={seg === "web" ? "text-white/70" : "text-muted"}>
              ({webRows.length})
            </span>
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row-reverse sm:items-center">
        <button
          onClick={() => setAdding(true)}
          className="btn btn-primary btn-md w-full sm:w-auto sm:shrink-0"
        >
          <PlusIcon className="h-5 w-5" /> {config.addLabel}
        </button>
        {config.searchable && (
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={config.searchPlaceholder ?? "Buscar…"}
              className="input h-11 pl-9 text-base"
            />
          </div>
        )}
      </div>

      {config.searchable && query && !loading && (
        <p className="px-1 text-xs font-semibold text-muted" aria-live="polite">
          {visible.length} {visible.length === 1 ? "resultado" : "resultados"} para “{q.trim()}”
        </p>
      )}

      {loading ? (
        <ul className="space-y-2 sm:grid sm:grid-cols-2 sm:gap-2 sm:space-y-0 xl:grid-cols-3" aria-busy="true">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <li key={i} className="h-[76px] animate-pulse rounded-xl border border-line bg-white motion-reduce:animate-none" />
          ))}
        </ul>
      ) : errorCarga && rows.length === 0 ? (
        <ErrorState onRetry={() => load(true)} />
      ) : visible.length === 0 ? (
        query ? (
          <EmptyState
            icon={<SearchIcon className="h-7 w-7" />}
            title="No hay resultados para la búsqueda"
            text="Probá con otro nombre, teléfono o email."
            action={{ label: "Limpiar búsqueda", onClick: () => setQ("") }}
          />
        ) : config.segments && seg === "web" ? (
          <EmptyState
            icon={<UserIcon className="h-7 w-7" />}
            title="Todavía nadie se registró desde la web"
            text="Cuando un cliente cree su cuenta en la tienda, aparece acá."
          />
        ) : (
          <EmptyState
            icon={isClientes ? <UserIcon className="h-7 w-7" /> : <ClipboardIcon className="h-7 w-7" />}
            title={isClientes ? "Todavía no hay clientes" : "Todavía no hay registros"}
            text={isClientes ? "Cargá tu primer cliente para empezar a registrarle pedidos." : undefined}
            action={{ label: isClientes ? "Nuevo usuario" : "Agregar", onClick: () => setAdding(true) }}
          />
        )
      ) : (
        <ul className="space-y-2 sm:grid sm:grid-cols-2 sm:gap-2 sm:space-y-0 xl:grid-cols-3">
          {visible.map((r, i) => (
            <li
              key={r.id || i}
              onClick={() => (config.detail || isClientes) && openRow(r)}
              style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
              className={`flex animate-section-in items-center gap-3 rounded-xl border border-line bg-white p-3 motion-reduce:animate-none ${
                config.detail || isClientes ? "cursor-pointer transition-colors hover:border-accent" : ""
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  {config.detail || isClientes ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openRow(r);
                      }}
                      className="truncate text-left hover:text-primary hover:underline"
                    >
                      {config.primary(r) || "—"}
                    </button>
                  ) : (
                    <span className="truncate">{config.primary(r) || "—"}</span>
                  )}
                  {config.tag?.(r) && (
                    <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
                      {config.tag(r)}
                    </span>
                  )}
                </p>
                <p className={`${config.variantesEnNegrita ? "line-clamp-2 break-words" : "truncate"} text-xs text-muted`}>
                  {config.monto?.(r) && (
                    <>
                      <span className="font-bold text-orange-600">{config.monto(r)}</span>
                      {config.secondary(r) && " · "}
                    </>
                  )}
                  {config.variantesEnNegrita
                    ? conVariantesEnNegrita(config.secondary(r))
                    : config.destacar
                    ? config.secondary(r)
                        .split(config.destacar)
                        .map((parte, k) => (k % 2 ? <b key={k} className="font-bold text-ink">{parte}</b> : parte))
                    : config.secondary(r)}
                </p>
                {isClientes &&
                  (() => {
                    const n = ordersOf(r).length;
                    return (
                      <span
                        className={`mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                          n ? "bg-accent/15 text-primary" : "bg-page-soft text-muted"
                        }`}
                      >
                        {n === 0 ? "Sin pedidos" : n === 1 ? "1 pedido" : `${n} pedidos`}
                      </span>
                    );
                  })()}
                {config.estado && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleEstado(r);
                    }}
                    className={`mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                      r.estado === "Entregado"
                        ? "bg-accent/15 text-primary"
                        : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {r.estado === "Entregado" ? (
                      <>
                        <CheckIcon className="h-3.5 w-3.5" /> Entregado
                      </>
                    ) : (
                      "Pendiente"
                    )}
                  </button>
                )}
                {config.estado && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCobrado(r);
                    }}
                    title={estaCobrado(r) ? "Marcar como no cobrado" : "Marcar como cobrado"}
                    className={`ml-1.5 mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                      estaCobrado(r) ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {estaCobrado(r) ? (
                      <>
                        <CheckIcon className="h-3.5 w-3.5" /> Cobrado
                      </>
                    ) : (
                      "Sin cobrar"
                    )}
                  </button>
                )}
                {config.aprobar &&
                  (() => {
                    const esTransfer = (r.pago || "").toLowerCase().includes("transfer");
                    // Solo pedidos de la web (id "ped…") con transferencia; los cargados a mano no lo necesitan
                    const esWeb = String(r.id ?? "").startsWith("ped");
                    const faltaComprobante = esWeb && esTransfer && !r.comprobante && !estaCobrado(r);
                    if (r.descontado === "sí")
                      return (
                        <span className="ml-1.5 mt-1.5 inline-flex items-center gap-1 rounded-full bg-page-soft px-2.5 py-1 text-xs font-bold text-muted">
                          <CheckIcon className="h-3.5 w-3.5" /> Stock descontado
                        </span>
                      );
                    if (String(r.estado ?? "").toLowerCase() === "revisar pago")
                      return (
                        <span className="ml-1.5 mt-1.5 inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-700">
                          Revisar pago MP (ver notas)
                        </span>
                      );
                    if (faltaComprobante)
                      return (
                        <span className="ml-1.5 mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-700">
                          Falta comprobante
                        </span>
                      );
                    return (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          aprobarPago(r);
                        }}
                        className="ml-1.5 mt-1.5 inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-bold text-white hover:brightness-110"
                      >
                        Descontar stock
                      </button>
                    );
                  })()}
              </div>
              {r.telefono && (
                <a
                  href={whatsappCliente(r.telefono, `Hola ${String(r.cliente || r.nombre || "").replace(/\s*lote\s*\d+\s*$/i, "").trim()}`)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="WhatsApp"
                  onClick={(e) => e.stopPropagation()}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#25D366]/10 text-[#25D366]"
                >
                  <WhatsappIcon className="h-5 w-5" />
                </a>
              )}
              {config.deletable && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    eliminar(r);
                  }}
                  aria-label="Eliminar"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-sale hover:bg-sale/10"
                >
                  <TrashIcon className="h-5 w-5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {adding &&
        (config.tab === "Pedidos" ? (
          <OrderSheet saving={saving} onClose={() => setAdding(false)} onSave={handleAdd} />
        ) : config.tab === "Compras" ? (
          <CompraSheet saving={saving} onClose={() => setAdding(false)} onSave={handleAdd} />
        ) : (
          <AddSheet config={config} saving={saving} onClose={() => setAdding(false)} onSave={handleAdd} />
        ))}

      {editRow && config.tab === "Compras" && (
        <CompraSheet initial={editRow} saving={saving} onClose={() => setEditRow(null)} onSave={handleEdit} />
      )}
      {editRow && config.tab !== "Compras" && (
        <AddSheet
          config={config}
          saving={saving}
          initial={editRow}
          title="Editar cliente"
          onClose={() => setEditRow(null)}
          onSave={handleEdit}
        />
      )}
      {orderFor && orderConfig && (
        <OrderSheet
          initial={{ cliente: orderFor.nombre ?? "", telefono: orderFor.telefono ?? "" }}
          saving={saving}
          onClose={() => setOrderFor(null)}
          onSave={handleAddOrder}
        />
      )}
      {clientRow && !orderFor && !editRow && (
        <ClientSheet
          row={clientRow}
          orders={ordersOf(clientRow)}
          canOrder={!!orderConfig}
          onClose={() => setClientRow(null)}
          onNewOrder={() => setOrderFor(clientRow)}
          onEdit={() => setEditRow(clientRow)}
          onDelete={async () => {
            const c = clientRow;
            setClientRow(null);
            await eliminar(c);
          }}
          onOpenOrder={(p) => setDetailRow(p)}
          onDeleteOrder={eliminarPedido}
        />
      )}

      {dialog}
      {editOrder && (
        <OrderSheet
          initial={{
            id: String(editOrder.id ?? ""),
            cliente: String(editOrder.cliente ?? ""),
            telefono: String(editOrder.telefono ?? ""),
            pago: String(editOrder.pago ?? ""),
            items: String(editOrder.items ?? ""),
            envio: String(editOrder.envio ?? ""),
            montoEnvio: String(editOrder.montoEnvio ?? ""),
            notas: String(editOrder.notas ?? ""),
            cobrado: String(editOrder.cobrado ?? ""),
            estado: String(editOrder.estado ?? ""),
            monto: String(editOrder.monto ?? ""),
            costo: String(editOrder.costo ?? ""),
            descontado: String(editOrder.descontado ?? ""),
          }}
          saving={saving}
          onClose={() => setEditOrder(null)}
          onSave={handleEditOrder}
        />
      )}
      {detailRow && !editOrder && config.tab !== "Compras" && (
        <DetailSheet row={detailRow} onClose={() => setDetailRow(null)} onEdit={() => setEditOrder(detailRow)} />
      )}
    </div>
  );
}

/* ------------------------- Detalle de un pedido --------------------------- */

function DetailSheet({ row, onClose, onEdit }: { row: Row; onClose: () => void; onEdit?: () => void }) {
  const { products } = useProducts();
  const [foto, setFoto] = useState(false);
  let items: { n: string; v?: string; q: number; cv?: Record<string, string> }[] = [];
  try {
    items = JSON.parse(row.items || "[]");
  } catch {
    /* ignore */
  }
  const brandOf = (n: string) => products.find((p) => p.name === n)?.brand || "";
  // La foto se sirve desde el dominio propio; si todavía no se publicó
  // (recién subida), cae a la URL de GitHub.
  // Comprobantes nuevos: en una carpeta privada de Drive ("drive:<id>"); la foto
  // se pide al backend con el token del CRM. Los viejos (URL) se muestran igual.
  const compDrive = /^drive:([\w-]+)$/.exec(String(row.comprobante ?? "").trim())?.[1] ?? "";
  const compLink = compDrive ? `https://drive.google.com/file/d/${compDrive}/view` : row.comprobante;
  const [compFoto, setCompFoto] = useState("");
  const [compCargando, setCompCargando] = useState(false);
  const [compError, setCompError] = useState("");
  const verComprobante = async () => {
    setCompError("");
    if (!compDrive || compFoto) {
      setFoto(true);
      return;
    }
    setCompCargando(true);
    const r = await api<string>("comprobante_ver", { id: String(row.id) }, 30000);
    setCompCargando(false);
    if (r && r.ok !== false && typeof r.data === "string") {
      setCompFoto(r.data);
      setFoto(true);
    } else {
      setCompError(String(r?.error || "No se pudo abrir el comprobante"));
    }
  };
  const compLocal = compDrive ? compFoto : localAsset(row.comprobante);
  const email = (row.notas || "").match(/Email:\s*([^\s|]+)/i)?.[1] || "";
  const esTransfer = (row.pago || "").toLowerCase().includes("transfer");

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 animate-fade-in bg-black/50 motion-reduce:animate-none" onClick={onClose} />
      <div className="relative max-h-[92vh] w-full max-w-md animate-section-in overflow-y-auto rounded-t-2xl bg-page p-5 motion-reduce:animate-none sm:rounded-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-primary">Detalle del pedido</h3>
          {onEdit && (
            <button
              onClick={onEdit}
              className="ml-auto mr-2 inline-flex items-center gap-1 rounded-full border border-primary/30 px-3 py-1 text-xs font-bold text-primary hover:bg-accent-soft"
            >
              ✎ Editar
            </button>
          )}
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-page-soft"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 text-sm">
          <DetailBox title="Cliente">
            <DetailLine k="Nombre" v={row.cliente} />
            <DetailLine k="Teléfono" v={row.telefono} />
            {email && <DetailLine k="Email" v={email} />}
            <DetailLine k="Fecha" v={row.fecha} />
            {row.conocio && <DetailLine k="Cómo nos conoció" v={row.conocio} />}
          </DetailBox>

          <DetailBox title="Pago y envío">
            <DetailLine k="Forma de pago" v={row.pago} />
            <DetailLine
              k="Estado"
              v={`${pedidoCobrado(row) ? "Cobrado" : "Sin cobrar"} · ${row.estado === "Entregado" ? "entregado" : "sin entregar"} · ${row.descontado === "sí" ? "stock descontado" : "stock sin descontar"}`}
            />
            <DetailLine k="Envío" v={row.envio} />
          </DetailBox>

          <DetailBox title="Productos">
            {items.length ? (
              <ul className="space-y-1">
                {items.map((it, i) => {
                  const brand = brandOf(it.n);
                  return (
                    <li key={i} className="text-ink">
                      <span className="font-semibold">{it.q}×</span>{" "}
                      {brand && (
                        <span className="text-[11px] font-bold uppercase tracking-wide text-primary">
                          {brand} ·{" "}
                        </span>
                      )}
                      {it.n}
                      {it.v && (
                        <>
                          {" · "}
                          <b className="font-bold">{String(it.v)}</b>
                        </>
                      )}
                      {it.cv && (
                        <span className="block text-xs text-muted">
                          {Object.entries(it.cv).map(([n, v], k) => (
                            <span key={n}>
                              {k > 0 && " · "}
                              {n}: <b className="font-bold text-ink">{String(v)}</b>
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-muted">{row.detalle || "—"}</p>
            )}
          </DetailBox>

          <DetailBox title="Totales">
            {Number(row.montoEnvio) > 0 && (
              <>
                <DetailLine k="Productos" v={formatPrice((Number(row.monto) || 0) - Number(row.montoEnvio))} />
                <DetailLine k="Envío" v={formatPrice(Number(row.montoEnvio))} />
              </>
            )}
            <DetailLine k={Number(row.montoEnvio) > 0 ? "Total (productos + envío)" : "Total"} v={formatPrice(Number(row.monto) || 0)} />
            {esTransfer && (
              <p className="mt-1 text-xs font-semibold text-secondary">
                Incluye 10% de descuento por transferencia (en los productos).
              </p>
            )}
          </DetailBox>

          {esTransfer && (
            <DetailBox title="Comprobante de transferencia">
              {row.comprobante ? (
                <>
                  <button
                    type="button"
                    onClick={verComprobante}
                    disabled={compCargando}
                    className="btn btn-secondary btn-md w-full font-bold"
                  >
                    {compCargando ? "Abriendo…" : "📷 Ver foto del comprobante"}
                  </button>
                  {compError && <p className="mt-2 text-xs font-semibold text-sale">{compError}</p>}
                  <a
                    href={compLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 block text-center text-xs font-semibold text-primary underline"
                  >
                    Abrir en pestaña nueva
                  </a>
                </>
              ) : (
                <p className="font-semibold text-sale">
                  ⚠️ Todavía no subió el comprobante.
                </p>
              )}
            </DetailBox>
          )}

          {row.notas && (
            <DetailBox title="Notas">
              <p className="text-muted">{row.notas}</p>
            </DetailBox>
          )}
        </div>
      </div>

      {/* Foto del comprobante a pantalla completa */}
      {foto && row.comprobante && (
        <div
          className="fixed inset-0 z-[99] flex items-center justify-center bg-black/85 p-3"
          onClick={() => setFoto(false)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={compLocal}
            alt="Comprobante"
            onError={(e) => {
              if (!compDrive && e.currentTarget.src !== row.comprobante) e.currentTarget.src = row.comprobante;
            }}
            className="max-h-[92vh] max-w-full rounded-lg object-contain"
          />
          <button
            type="button"
            aria-label="Cerrar"
            onClick={() => setFoto(false)}
            className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white text-ink"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  );
}

function DetailBox({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-white p-3">
      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted">{title}</p>
      {children}
    </div>
  );
}

function DetailLine({ k, v }: { k: string; v?: string }) {
  if (!v) return null;
  return (
    <div className="flex justify-between gap-3 py-0.5">
      <span className="text-muted">{k}</span>
      <span className="text-right font-medium text-ink">{v}</span>
    </div>
  );
}

function AddSheet({
  config,
  saving,
  onClose,
  onSave,
  initial,
  title,
}: {
  config: RecordsConfig;
  saving: boolean;
  onClose: () => void;
  onSave: (r: Row) => void;
  /** Valores iniciales (editar un registro o pre-cargar el cliente) */
  initial?: Row;
  title?: string;
}) {
  const [form, setForm] = useState<Row>(() => {
    const base: Row = {};
    for (const f of config.fields) if (initial?.[f.key] != null) base[f.key] = String(initial[f.key]);
    return base;
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(form);
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 animate-fade-in bg-black/50 motion-reduce:animate-none" onClick={onClose} />
      <form
        onSubmit={submit}
        className="relative max-h-[92vh] w-full max-w-md animate-section-in overflow-y-auto rounded-t-2xl bg-page p-5 motion-reduce:animate-none sm:rounded-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-primary">
            {title ?? config.addLabel}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-page-soft"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3">
          {config.fields.map((f) => (
            <label key={f.key} className="block">
              <span className="mb-1 block text-xs font-semibold text-ink">
                {f.label} {f.required && <span className="text-sale">*</span>}
              </span>
              {f.type === "textarea" ? (
                <textarea
                  required={f.required}
                  value={form[f.key] ?? ""}
                  onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
                  className="input min-h-20 py-2 text-base"
                />
              ) : f.type === "select" ? (
                <select
                  required={f.required}
                  value={form[f.key] ?? ""}
                  onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
                  className="input h-11 text-base"
                >
                  <option value="">Elegí una opción…</option>
                  {(f.options ?? []).map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
              ) : f.type === "number" ? (
                // Los campos numéricos de estas planillas son plata (monto, costo, total).
                <MoneyInput
                  value={String(form[f.key] ?? "").trim() === "" ? "" : Number(form[f.key]) || 0}
                  onChange={(n) => setForm((s) => ({ ...s, [f.key]: n === "" ? "" : String(n) }))}
                  decimales={2}
                  aria-label={f.label}
                  className="input h-11 w-full text-base"
                />
              ) : (
                <input
                  type={f.type ?? "text"}
                  required={f.required}
                  value={form[f.key] ?? ""}
                  onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
                  className="input h-11 text-base"
                />
              )}
            </label>
          ))}
        </div>

        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onClose} className="btn btn-outline btn-md flex-1">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="btn btn-primary btn-md flex-1">
            {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* -------------------------- Ficha de un cliente --------------------------- */

function ClientSheet({
  row,
  orders,
  canOrder,
  onClose,
  onNewOrder,
  onEdit,
  onDelete,
  onOpenOrder,
  onDeleteOrder,
}: {
  row: Row;
  orders: Row[];
  canOrder: boolean;
  onClose: () => void;
  onNewOrder: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onOpenOrder: (p: Row) => void;
  onDeleteOrder: (p: Row) => void;
}) {
  const wa = whatsappCliente(row.telefono);
  const esWeb = String(row.origen ?? "").trim().toLowerCase() === "web";
  const datos: [string, string | undefined][] = [
    ["Teléfono", row.telefono],
    ["Email", row.email],
    ["Ciudad", row.ciudad],
    ["Dirección", row.direccion],
    ["DNI / CUIT", row.dni],
    ["Notas", row.notas],
  ];
  // Resumen del pedido: primer ítem (o el detalle) + cantidad de ítems
  const resumen = (p: Row) => {
    try {
      const items = JSON.parse(p.items || "[]") as { n: string; q: number }[];
      if (items.length) {
        const first = `${items[0].q}x ${items[0].n}`;
        return items.length > 1 ? `${first} +${items.length - 1}` : first;
      }
    } catch {
      /* sin items en JSON */
    }
    return p.detalle || "Pedido";
  };
  const estadoDe = (p: Row) =>
    pedidoCobrado(p)
      ? { t: "Cobrado", c: "bg-green-100 text-green-700" }
      : p.estado === "Entregado"
        ? { t: "Entregado", c: "bg-accent/15 text-primary" }
        : { t: p.estado || "Pendiente", c: "bg-amber-100 text-amber-700" };

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 animate-fade-in bg-black/50 motion-reduce:animate-none" onClick={onClose} />
      <div className="relative max-h-[92vh] w-full max-w-md animate-section-in overflow-y-auto rounded-t-2xl bg-page p-5 motion-reduce:animate-none sm:rounded-2xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="truncate font-display text-xl font-bold text-primary">{row.nombre || "Cliente"}</h3>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink hover:bg-page-soft"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="divide-y divide-line rounded-xl border border-line bg-white px-4 text-sm">
          {datos
            .filter(([, v]) => String(v ?? "").trim() !== "")
            .map(([k, v]) => (
              <div key={k} className="flex items-start justify-between gap-4 py-2.5">
                <span className="shrink-0 text-muted">{k}</span>
                <span className="text-right font-semibold text-ink">{v}</span>
              </div>
            ))}
          {datos.every(([, v]) => String(v ?? "").trim() === "") && (
            <p className="py-3 text-muted">Sin datos cargados.</p>
          )}
        </div>

        <p className="mt-3 text-xs font-semibold text-muted">
          {esWeb ? "🌐 Registrado desde la web" : "✍️ Cargado por vos"}
          {row.fecha ? ` · ${row.fecha}` : ""}
        </p>

        <div className="mt-3 flex items-stretch gap-2">
          {canOrder && (
            <button onClick={onNewOrder} className="btn btn-primary btn-md flex-1">
              <PlusIcon className="h-5 w-5" /> Nuevo pedido
            </button>
          )}
          {wa && (
            <a
              href={wa}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Escribir por WhatsApp"
              title="WhatsApp"
              className="grid w-12 shrink-0 place-items-center rounded-xl border border-green-200 bg-green-50 text-green-600 hover:bg-green-100"
            >
              <WhatsappIcon className="h-5 w-5" />
            </a>
          )}
          <button
            onClick={onEdit}
            aria-label="Editar datos"
            title="Editar datos"
            className="grid w-12 shrink-0 place-items-center rounded-xl border border-line bg-white text-ink hover:bg-page-soft"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
          <button
            onClick={onDelete}
            aria-label="Eliminar cliente"
            title="Eliminar cliente"
            className="grid w-12 shrink-0 place-items-center rounded-xl border border-line bg-white text-sale hover:bg-sale/10"
          >
            <TrashIcon className="h-5 w-5" />
          </button>
        </div>

        <h4 className="mb-2 mt-5 font-display text-base font-bold text-primary">
          Historial{" "}
          <span className="text-sm font-semibold text-muted">
            ({orders.length === 0 ? "sin pedidos" : orders.length === 1 ? "1 pedido" : `${orders.length} pedidos`})
          </span>
        </h4>
        {orders.length === 0 ? (
          <EmptyState
            compact
            icon={<ClipboardIcon className="h-5 w-5" />}
            title="Todavía no tiene pedidos"
            action={canOrder ? { label: "Nuevo pedido", onClick: onNewOrder } : undefined}
          />
        ) : (
          <ul className="space-y-2">
            {orders.map((p) => {
              const e = estadoDe(p);
              return (
                <li key={p.id} className="flex items-center gap-3 rounded-xl border border-line bg-white p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{resumen(p)}</p>
                    <p className="text-xs text-muted">
                      {formatPrice(Number(p.monto) || 0)}
                      {p.fecha ? ` · ${p.fecha}` : ""}
                      {" · "}
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${e.c}`}>{e.t}</span>
                    </p>
                  </div>
                  <button
                    onClick={() => onOpenOrder(p)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/30 px-3 py-1 text-xs font-bold text-primary hover:bg-accent-soft"
                  >
                    <ArrowRightIcon className="h-3.5 w-3.5" /> Pedido
                  </button>
                  <button
                    onClick={() => onDeleteOrder(p)}
                    aria-label="Eliminar pedido"
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-red-200 text-red-600 hover:bg-red-50"
                  >
                    <TrashIcon className="h-4 w-4" />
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
