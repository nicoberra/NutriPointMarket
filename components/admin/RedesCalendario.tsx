"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  calendarioOficina,
  diaArgentina,
  horaArgentina,
  mesDesdeEstado,
  type CalendarioMes,
  type EstadoOficina,
  type PiezaOficina,
  motivoFalla,
} from "@/lib/redes";

/**
 * Calendario de contenido de Suple Market, igual al de la oficina (AI-Business HQ,
 * ContentCalendar): pestañas de meses, grilla de lunes a domingo con un anillo por
 * día (verde = todo publicado, en parte, violeta = programado) y puntitos por tipo.
 * A la izquierda (abajo en el celular) las piezas del día tocado; arranca en hoy.
 */

// ------------------------------------------------------------------ Tipos y textos

type Clase = "story" | "post" | "carousel" | "reel" | "facebook";

const CLASE_POR_TIPO: Record<string, Clase> = {
  instagram_publish_story: "story",
  instagram_publish_image: "post",
  instagram_publish_carousel: "carousel",
  instagram_publish_reel: "reel",
  facebook_publish_post: "facebook",
};

function claseDe(p: PiezaOficina): Clase {
  const c = CLASE_POR_TIPO[p.type];
  if (c) return c;
  const l = (p.label || "").toLowerCase();
  if (l.includes("facebook")) return "facebook";
  if (l.includes("historia")) return "story";
  if (l.includes("carrusel")) return "carousel";
  if (l.includes("reel")) return "reel";
  return "post";
}

const CLASE_LABEL: Record<Clase, string> = {
  story: "Historia",
  post: "Post",
  carousel: "Carrusel",
  reel: "Reel",
  facebook: "Facebook",
};

const CLASE_CHIP: Record<Clase, string> = {
  post: "bg-violet-500/15 text-violet-700 ring-violet-500/25",
  carousel: "bg-sky-500/15 text-sky-700 ring-sky-500/25",
  reel: "bg-pink-500/15 text-pink-700 ring-pink-500/25",
  story: "bg-amber-500/15 text-amber-700 ring-amber-500/30",
  facebook: "bg-[#1877f2]/15 text-[#1559c4] ring-[#1877f2]/30",
};

const CLASE_PUNTO: Record<Clase, string> = {
  post: "bg-violet-500",
  carousel: "bg-sky-400",
  reel: "bg-pink-400",
  story: "bg-amber-400",
  facebook: "bg-[#1877f2]",
};

type Estado = PiezaOficina["status"];

const ESTADO_LABEL: Record<Estado, string> = {
  pending: "Sin OK",
  scheduled: "Programado",
  published: "Publicado",
  failed: "Falló",
};

const ESTADO_PILL: Record<Estado, string> = {
  pending: "bg-amber-500/15 text-amber-700",
  scheduled: "bg-violet-500/12 text-violet-700",
  published: "bg-emerald-500/12 text-emerald-700",
  failed: "bg-red-500/12 text-red-700",
};

const INICIALES = ["L", "M", "M", "J", "V", "S", "D"];
const MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const MES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIA_LARGO = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const pad = (n: number) => String(n).padStart(2, "0");

function correrMes(mes: string, delta: number): string {
  const [y, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

function correrDia(dia: string, delta: number): string {
  const [y, m, d] = dia.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + delta));
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
}

/** 0 = lunes … 6 = domingo. */
function indiceLunes(dia: string): number {
  const [y, m, d] = dia.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function diaLargo(dia: string): string {
  const [y, m, d] = dia.split("-").map(Number);
  return `${DIA_LARGO[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} de ${MES_LARGO[m - 1]}`;
}

function relativo(dia: string, hoy: string): string | null {
  if (dia === hoy) return "Hoy";
  if (dia === correrDia(hoy, 1)) return "Mañana";
  if (dia === correrDia(hoy, -1)) return "Ayer";
  return null;
}

// ------------------------------------------------------------------ Progreso del día

interface Progreso {
  total: number;
  publicadas: number;
  programadas: number;
  fallidas: number;
  estado: "none" | "complete" | "partial" | "scheduled" | "failed";
}

function progreso(piezas: Pick<PiezaOficina, "status">[]): Progreso {
  const publicadas = piezas.filter((p) => p.status === "published").length;
  const fallidas = piezas.filter((p) => p.status === "failed").length;
  const programadas = piezas.filter((p) => p.status === "scheduled" || p.status === "pending").length;
  const total = piezas.length;
  const estado: Progreso["estado"] =
    total === 0 ? "none" : publicadas === total ? "complete" : publicadas > 0 ? "partial" : programadas > 0 ? "scheduled" : "failed";
  return { total, publicadas, programadas, fallidas, estado };
}

// Mismos tonos que la oficina en tema claro.
const ANILLO = { hecho: "#059669", prog: "#7c3aed", falla: "#dc2626" };

/**
 * Anillo del día: verde completo si todo se publicó; si no, un arco violeta con lo ya
 * publicado (y rojo con lo que falló) sobre un anillo tenue con lo programado.
 */
function Anillo({ p, size = 40, stroke = 3 }: { p: Progreso; size?: number; stroke?: number }) {
  if (p.estado === "none") return null;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const centro = size / 2;
  const arco = (desde: number, largo: number, color: string, opacidad = 1) =>
    largo <= 0 ? null : (
      <circle
        cx={centro}
        cy={centro}
        r={r}
        fill="none"
        stroke={color}
        strokeOpacity={opacidad}
        strokeWidth={stroke}
        strokeLinecap={largo >= 1 ? "butt" : "round"}
        strokeDasharray={`${Math.max(largo * c - (largo >= 1 ? 0 : stroke * 0.9), 0.01)} ${c}`}
        strokeDashoffset={-desde * c}
      />
    );
  const pub = p.publicadas / p.total;
  const fal = p.fallidas / p.total;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" aria-hidden>
      {p.estado === "complete" ? (
        arco(0, 1, ANILLO.hecho)
      ) : (
        <>
          <circle cx={centro} cy={centro} r={r} fill="none" stroke={ANILLO.prog} strokeOpacity={0.28} strokeWidth={stroke} />
          {arco(0, pub, ANILLO.prog)}
          {arco(pub, fal, ANILLO.falla, 0.9)}
        </>
      )}
    </svg>
  );
}

// ------------------------------------------------------------------ Calendario

export function RedesCalendario({
  estado,
  quitadas,
  aprobadas,
  abrir,
}: {
  /** Estado general ya leído (para armar el mes si el backend no manda el mes entero). */
  estado: EstadoOficina | null;
  /** Piezas sacadas o aprobadas desde el CRM en esta sesión (se reflejan sin recargar). */
  quitadas: Set<string>;
  aprobadas: Set<string>;
  abrir: (p: PiezaOficina) => void;
}) {
  const [hoy, setHoy] = useState(() => diaArgentina());
  const mesHoy = hoy.slice(0, 7);
  const [mes, setMes] = useState(mesHoy);
  const [cache, setCache] = useState<Record<string, CalendarioMes>>({});
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [elegido, setElegido] = useState<string | null>(hoy);
  // Si el backend todavía no manda el mes entero, no se vuelve a pedir: se arma con el estado.
  const sinMes = useRef(false);
  const pidiendo = useRef(new Set<string>());

  const leer = useCallback(
    async (m: string) => {
      if (sinMes.current && estado) {
        setCache((c) => ({ ...c, [m]: mesDesdeEstado(estado, m) }));
        return;
      }
      if (pidiendo.current.has(m)) return;
      pidiendo.current.add(m);
      setCargando(true);
      const r = await calendarioOficina(m);
      pidiendo.current.delete(m);
      setCargando(pidiendo.current.size > 0);
      if (!r.ok || !r.data) {
        setError(r.error || "No se pudo leer el calendario");
        return;
      }
      setError("");
      if (!r.data.completo) sinMes.current = true;
      if (r.data.today) setHoy(r.data.today);
      setCache((c) => ({ ...c, [m]: r.data! }));
    },
    [estado],
  );

  useEffect(() => {
    if (!cache[mes]) void leer(mes);
  }, [mes, cache, leer]);

  // Si la oficina dice otro «hoy» que este aparato (reloj corrido), manda la oficina.
  const hoyPrevio = useRef(hoy);
  useEffect(() => {
    const antes = hoyPrevio.current;
    if (antes === hoy) return;
    hoyPrevio.current = hoy;
    setElegido((e) => (e === antes ? hoy : e));
    setMes((mo) => (mo === antes.slice(0, 7) ? hoy.slice(0, 7) : mo));
  }, [hoy]);

  const meses = useMemo(() => [-1, 0, 1, 2, 3].map((d) => correrMes(mesHoy, d)), [mesHoy]);
  const datos = cache[mes];
  const listo = !!datos;

  const dias = useMemo(() => {
    const [y, m] = mes.split("-").map(Number);
    const cantidad = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return Array.from({ length: cantidad }, (_, i) => {
      const fecha = `${mes}-${pad(i + 1)}`;
      const piezas = (datos?.days[fecha] ?? [])
        .filter((p) => !quitadas.has(p.id))
        .map((p) => (aprobadas.has(p.id) && p.status === "pending" ? { ...p, approved: true, status: "scheduled" as const } : p));
      return { fecha, piezas };
    });
  }, [mes, datos, quitadas, aprobadas]);

  const semanas = useMemo(() => {
    const celdas: ({ fecha: string; piezas: PiezaOficina[] } | null)[] = [...Array<null>(indiceLunes(dias[0].fecha)).fill(null), ...dias];
    while (celdas.length % 7 !== 0) celdas.push(null);
    return Array.from({ length: celdas.length / 7 }, (_, i) => celdas.slice(i * 7, i * 7 + 7));
  }, [dias]);

  const totales = useMemo(() => progreso(dias.flatMap((d) => d.piezas)), [dias]);
  const esperan = useMemo(() => dias.reduce((n, d) => n + d.piezas.filter((p) => p.status === "pending").length, 0), [dias]);
  const [y, m] = mes.split("-").map(Number);
  const diaElegido = elegido && elegido.startsWith(mes) ? dias.find((d) => d.fecha === elegido) ?? null : null;

  const cambiarMes = (mo: string) => {
    setMes(mo);
    // Al volver al mes de hoy se muestra hoy; en otro mes, nada hasta tocar un día.
    setElegido(mo === mesHoy ? hoy : null);
  };

  // En el celular el día va abajo de la grilla: al tocar uno, se acomoda la vista.
  const detalleRef = useRef<HTMLDivElement>(null);
  const tocado = useRef(false);
  useEffect(() => {
    if (!tocado.current || !elegido) return;
    tocado.current = false;
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    const t = window.setTimeout(() => detalleRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    return () => window.clearTimeout(t);
  }, [elegido]);

  const mesesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mesesRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [mes]);

  return (
    <section aria-label="Calendario de contenido" className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(20rem,2fr)_3fr] lg:items-start lg:gap-4">
      {/* Izquierda (abajo en el celular): lo que sale el día tocado */}
      <div ref={detalleRef} className="order-2 scroll-mt-4 lg:sticky lg:top-3 lg:order-1">
        {diaElegido ? (
          <DetalleDia key={diaElegido.fecha} fecha={diaElegido.fecha} piezas={diaElegido.piezas} hoy={hoy} listo={listo} abrir={abrir} />
        ) : (
          <p className="flex items-center gap-2 rounded-[16px] border border-dashed border-line px-3 py-5 text-[0.84375rem] text-muted">
            <IconoCalendario />
            Tocá un día del mes para ver todo lo que sale.
          </p>
        )}
      </div>

      <div className="order-1 min-w-0 space-y-3 lg:order-2">
        {/* Meses */}
        <div ref={mesesRef} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 lg:mx-0 lg:px-0" role="tablist" aria-label="Mes">
          {meses.map((mo) => {
            const [my, mm] = mo.split("-").map(Number);
            const activo = mo === mes;
            const actual = mo === mesHoy;
            return (
              <button
                key={mo}
                role="tab"
                aria-selected={activo}
                data-active={activo}
                onClick={() => cambiarMes(mo)}
                className={`relative flex h-10 min-w-[60px] shrink-0 items-center justify-center gap-1 rounded-full px-4 text-[0.875rem] font-semibold transition-colors ${
                  activo
                    ? "bg-violet-700 text-white shadow-[0_6px_20px_-8px_rgb(124_58_237/0.8)]"
                    : actual
                      ? "bg-white text-violet-700 ring-1 ring-inset ring-violet-500/50"
                      : "bg-white text-muted ring-1 ring-inset ring-line hover:text-ink"
                }`}
              >
                {MES_CORTO[mm - 1]}
                {my !== Number(mesHoy.slice(0, 4)) && <span className="text-[0.6875rem] font-medium opacity-70">{String(my).slice(2)}</span>}
              </button>
            );
          })}
        </div>

        <div className="rounded-[16px] border border-line bg-white px-2.5 pb-2.5 pt-3 shadow-soft sm:px-3">
          {/* Encabezado del mes */}
          <div className="mb-2.5 px-1.5">
            <h3 className="whitespace-nowrap text-[1.0625rem] font-semibold capitalize leading-tight tracking-[-0.015em] text-ink">
              {MES_LARGO[m - 1]} <span className="font-medium text-muted">{y}</span>
            </h3>
            <div className={`mt-0.5 flex min-h-[1.1rem] flex-wrap items-center gap-x-2.5 text-[0.75rem] tabular-nums text-muted transition-opacity ${listo ? "" : "opacity-0"}`}>
              {totales.total === 0 && <span>Nada cargado este mes todavía</span>}
              {totales.total > 0 && (
                <span>
                  <b className="font-semibold text-emerald-700">{totales.publicadas}</b> publicados · <b className="font-semibold text-violet-700">{totales.programadas}</b> programados
                </span>
              )}
              {esperan > 0 && (
                <span>
                  <b className="font-semibold text-amber-700">{esperan}</b> {esperan === 1 ? "espera" : "esperan"} tu OK
                </span>
              )}
              {totales.fallidas > 0 && (
                <span>
                  <b className="font-semibold text-red-700">{totales.fallidas}</b> {totales.fallidas === 1 ? "falló" : "fallaron"}
                </span>
              )}
            </div>
          </div>

          {/* Días de la semana */}
          <div className="grid grid-cols-7 pb-1 text-center text-[0.71875rem] font-semibold tracking-wide text-muted" aria-hidden>
            {INICIALES.map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </div>

          <div className={`transition-opacity ${cargando && !listo ? "opacity-50" : ""}`} aria-busy={cargando}>
            {semanas.map((semana, si) => (
              <div key={si} className="grid grid-cols-7">
                {semana.map((celda, ci) =>
                  celda ? (
                    <Dia
                      key={celda.fecha}
                      fecha={celda.fecha}
                      piezas={celda.piezas}
                      hoy={hoy}
                      elegido={elegido === celda.fecha}
                      onClick={() => {
                        tocado.current = true;
                        setElegido(elegido === celda.fecha ? null : celda.fecha);
                      }}
                    />
                  ) : (
                    <span key={`v-${ci}`} />
                  ),
                )}
              </div>
            ))}
          </div>

          <Leyenda />
        </div>

        {error && (
          <div className="rounded-[16px] border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <p className="font-bold">No se pudo leer el calendario</p>
            <p className="mt-0.5 text-xs leading-relaxed">{error}</p>
            <button onClick={() => void leer(mes)} className="mt-2 rounded-[12px] bg-white px-3 py-2 text-xs font-bold text-red-700 shadow-soft active:scale-[0.97]">
              Reintentar
            </button>
          </div>
        )}
        {datos && !datos.completo && (
          <p className="px-1 text-[0.75rem] leading-snug text-muted">
            Por ahora se ve lo que espera tu OK, lo programado de los próximos 14 días y lo último publicado.
          </p>
        )}
      </div>
    </section>
  );
}

function Dia({ fecha, piezas, hoy, elegido, onClick }: { fecha: string; piezas: PiezaOficina[]; hoy: string; elegido: boolean; onClick: () => void }) {
  const p = progreso(piezas);
  const esHoy = fecha === hoy;
  const pasado = fecha < hoy;
  const clases = piezas.map(claseDe).filter((k, i, a) => a.indexOf(k) === i).slice(0, 3);
  const n = Number(fecha.slice(8));
  const etiqueta = `${n}${esHoy ? ", hoy" : ""}: ${p.total === 0 ? "sin contenido" : `${p.publicadas} de ${p.total} publicados`}`;
  return (
    <button
      aria-pressed={elegido}
      aria-label={etiqueta}
      onClick={onClick}
      className={`group flex min-h-[3.6rem] flex-col items-center justify-start gap-1 rounded-[12px] pt-1 transition-opacity ${pasado && p.total === 0 && !elegido ? "opacity-35" : ""}`}
    >
      <span className="relative grid h-10 w-10 place-items-center">
        <Anillo p={p} />
        <span
          className={`grid h-[1.875rem] w-[1.875rem] place-items-center rounded-full text-[0.875rem] tabular-nums transition-colors ${
            elegido
              ? "bg-violet-700 font-bold text-white shadow-[0_4px_14px_-4px_rgb(124_58_237/0.9)]"
              : esHoy
                ? "bg-violet-600/15 font-bold text-violet-700"
                : p.estado === "none"
                  ? "font-medium text-muted group-hover:text-ink"
                  : "font-semibold text-ink group-hover:bg-page-soft"
          }`}
        >
          {n}
        </span>
      </span>
      <span className="flex h-1.5 items-center gap-[3px]" aria-hidden>
        {clases.map((k) => (
          <span key={k} className={`h-[5px] w-[5px] rounded-full ${CLASE_PUNTO[k]}`} />
        ))}
      </span>
    </button>
  );
}

function Leyenda() {
  const muestra = (pub: number, prog: number) =>
    progreso([...Array(pub).fill({ status: "published" }), ...Array(prog).fill({ status: "scheduled" })]);
  const items = [
    { p: muestra(2, 0), label: "Todo publicado" },
    { p: muestra(1, 2), label: "En parte" },
    { p: muestra(0, 1), label: "Programado" },
  ];
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-line px-1.5 pt-2.5 text-[0.71875rem] text-muted">
      {items.map(({ p, label }) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className="relative h-3.5 w-3.5">
            <Anillo p={p} size={14} stroke={2} />
          </span>
          {label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1" aria-label="Colores por tipo">
        {(["story", "post", "carousel", "reel"] as Clase[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1 pr-1">
            <span className={`h-[5px] w-[5px] rounded-full ${CLASE_PUNTO[k]}`} />
            {CLASE_LABEL[k]}
          </span>
        ))}
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ Día elegido

function DetalleDia({
  fecha,
  piezas,
  hoy,
  listo,
  abrir,
}: {
  fecha: string;
  piezas: PiezaOficina[];
  hoy: string;
  listo: boolean;
  abrir: (p: PiezaOficina) => void;
}) {
  const p = progreso(piezas);
  const rel = relativo(fecha, hoy);
  return (
    <div className="rounded-[16px] border border-line bg-white/70 p-2.5 shadow-soft">
      <div className="px-1 pb-2 pt-0.5">
        <h4 className="text-[0.90625rem] font-semibold leading-tight text-ink first-letter:uppercase">
          {rel ? `${rel} · ` : ""}
          {diaLargo(fecha)}
        </h4>
        {p.total > 0 && (
          <p className="mt-0.5 text-[0.75rem] tabular-nums text-muted">
            {p.publicadas} de {p.total} publicados
          </p>
        )}
      </div>
      {!listo ? (
        <div className="h-28 animate-pulse rounded-[12px] bg-page-soft motion-reduce:animate-none" />
      ) : p.total === 0 ? (
        <p className="flex items-center gap-2 rounded-[12px] border border-dashed border-line px-3 py-4 text-[0.84375rem] text-muted">
          <IconoCalendario />
          Nada programado para este día.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {piezas.map((pieza) => (
            <li key={pieza.id}>
              <Tarjeta pieza={pieza} abrir={() => abrir(pieza)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Medio({ pieza, abrir }: { pieza: PiezaOficina; abrir: () => void }) {
  const clase = claseDe(pieza);
  const alta = clase === "story" || clase === "reel";
  const caja = alta ? "aspect-[9/16] w-[124px] sm:w-[132px]" : "aspect-square w-[124px] sm:w-[132px]";
  const [indice, setIndice] = useState(0);
  const fotos = pieza.previews;

  if (!fotos.length && !pieza.video) {
    return (
      <button onClick={abrir} aria-label={`Ver ${pieza.label}`} className={`grid shrink-0 place-items-center rounded-[12px] border border-line bg-page-soft text-muted ${caja}`}>
        <IconoImagen />
      </button>
    );
  }
  if (fotos.length > 1) {
    return (
      <span className={`relative block shrink-0 overflow-hidden rounded-[12px] ring-1 ring-line ${caja}`}>
        <span
          className="no-scrollbar flex h-full snap-x snap-mandatory overflow-x-auto"
          onScroll={(e) => {
            const el = e.currentTarget;
            setIndice(Math.round(el.scrollLeft / Math.max(el.clientWidth, 1)));
          }}
        >
          {fotos.map((src, i) => (
            <button key={`${src}-${i}`} onClick={abrir} aria-label={`Ver ${pieza.label}, foto ${i + 1}`} className="h-full w-full shrink-0 snap-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" loading="lazy" decoding="async" className="h-full w-full bg-page-soft object-cover" />
            </button>
          ))}
        </span>
        <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-full bg-black/60 px-1.5 py-px text-[0.625rem] font-bold tabular-nums text-white backdrop-blur">
          {indice + 1}/{fotos.length}
        </span>
        <span className="pointer-events-none absolute inset-x-0 bottom-1.5 flex justify-center gap-1">
          {fotos.map((_, i) => (
            <span key={i} className={`h-1 w-1 rounded-full ${i === indice ? "bg-white" : "bg-white/45"}`} />
          ))}
        </span>
      </span>
    );
  }
  return (
    <button onClick={abrir} aria-label={`Ver ${pieza.label}`} className={`relative block shrink-0 overflow-hidden rounded-[12px] bg-gradient-to-br from-pink-500/30 via-violet-600/30 to-black ring-1 ring-line ${caja}`}>
      {fotos[0] ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fotos[0]} alt="" loading="lazy" decoding="async" className="h-full w-full bg-page-soft object-cover" />
      ) : (
        <video src={`${pieza.video}#t=0.5`} muted playsInline preload="metadata" aria-hidden className="h-full w-full object-cover" />
      )}
      {pieza.video && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur">
            <IconoPlay />
          </span>
        </span>
      )}
    </button>
  );
}

function Tarjeta({ pieza, abrir }: { pieza: PiezaOficina; abrir: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const clase = claseDe(pieza);
  const texto = pieza.caption?.trim() ?? "";
  const largo = texto.length > 120 || texto.split("\n").length > 3;
  return (
    <article className="animate-slide-up rounded-[16px] border border-line bg-white p-2.5 shadow-soft motion-reduce:animate-none">
      <div className="flex gap-3">
        <Medio pieza={pieza} abrir={abrir} />
        <div className="min-w-0 flex-1 py-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-[0.71875rem] font-semibold ring-1 ring-inset ${CLASE_CHIP[clase]}`}>{CLASE_LABEL[clase]}</span>
            <span className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[0.71875rem] font-semibold ${ESTADO_PILL[pieza.status]}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
              {ESTADO_LABEL[pieza.status]}
            </span>
          </div>
          <time dateTime={pieza.when ?? undefined} className="mt-1.5 block text-[0.9375rem] font-semibold tabular-nums text-ink">
            {horaArgentina(pieza.when)}
          </time>
          {pieza.status === "failed" && <p className="mt-1 text-[0.8125rem] font-semibold leading-snug text-red-700">{motivoFalla(pieza)}</p>}
          {texto ? (
            <p className={`mt-1 break-words text-[0.875rem] leading-snug text-ink sm:text-[0.84375rem] ${abierto ? "whitespace-pre-line" : "line-clamp-4"}`}>{texto}</p>
          ) : (
            <p className="mt-1 text-[0.8125rem] italic text-muted">{clase === "story" ? "Historia sin texto" : "Sin texto"}</p>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex min-h-10 items-center gap-2 border-t border-line pt-2">
        {largo && (
          <button onClick={() => setAbierto((v) => !v)} className="h-10 whitespace-nowrap px-1 text-[0.8125rem] font-semibold text-violet-700">
            {abierto ? "Ver menos" : "Ver más"}
          </button>
        )}
        <div className="flex-1" />
        <button
          onClick={abrir}
          className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-[12px] px-3 text-[0.8125rem] font-semibold text-violet-700 hover:bg-page-soft"
        >
          {pieza.status === "pending" ? "Abrir para aprobar" : "Ver completa"}
          <IconoFlecha />
        </button>
      </div>
    </article>
  );
}

// ------------------------------------------------------------------ Íconos

function IconoCalendario() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="4.5" width="18" height="16" rx="3" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
    </svg>
  );
}

function IconoImagen() {
  return (
    <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-5-5L5 21" />
    </svg>
  );
}

function IconoPlay() {
  return (
    <svg viewBox="0 0 24 24" className="h-[13px] w-[13px]" fill="currentColor" aria-hidden>
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

function IconoFlecha() {
  return (
    <svg viewBox="0 0 24 24" className="h-[13px] w-[13px]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}
