/**
 * Sección «Redes» del CRM: subir historias, posteos y reels al Drive que la
 * oficina publica, y ver / aprobar lo que la oficina tiene de Suple Market.
 * Todo pasa por el Apps Script (con el token del CRM): la clave de la oficina
 * y el acceso al Drive quedan del lado del servidor.
 */
import { SHEETS_API_URL } from "./config";
import { api, getCrmToken, setCrmToken, CRM_AUTH_EVENT } from "./api";

export type TipoPieza = "historia" | "posteo" | "reel";

export interface PiezaOficina {
  id: string;
  type: string;
  label: string;
  when: string | null;
  caption: string | null;
  previews: string[];
  video: string | null;
  approved: boolean;
  status: "pending" | "scheduled" | "published" | "failed";
  /** Motivo cuando no salió (si la oficina lo manda). */
  error?: string | null;
}

/** Por qué una pieza no salió: lo que manda la oficina o, si no lo manda, un texto claro. */
export function motivoFalla(p: Pick<PiezaOficina, "error">): string {
  return (
    (p.error && String(p.error).trim()) ||
    "La oficina no mandó el motivo. Suele pasar cuando venció sin tu OK o la página no estaba conectada."
  );
}

export interface EstadoOficina {
  counts: { pending: number; scheduled: number; published: number };
  pending: PiezaOficina[];
  upcoming: PiezaOficina[];
  recent: PiezaOficina[];
}

export interface Subido {
  nombre: string;
  fecha: string;
  url: string;
  video: boolean;
  carpeta: boolean;
}

export type ListaSubidos = Record<TipoPieza, Subido[]>;

type Res<T = unknown> = { ok?: boolean; error?: string; data?: T; [k: string]: unknown };

const sinSesion = (r: Res) => {
  if (r && r.ok === false && r.error === "auth") {
    setCrmToken("");
    try {
      window.dispatchEvent(new Event(CRM_AUTH_EVENT));
    } catch {
      /* ignore */
    }
  }
  return r;
};

/** POST con respuesta legible (el Apps Script responde con CORS abierto). */
async function post<T = unknown>(body: Record<string, unknown>, timeoutMs = 60000): Promise<Res<T>> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(SHEETS_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...body, token: getCrmToken() }),
      signal: ctrl.signal,
    });
    return sinSesion((await res.json()) as Res<T>) as Res<T>;
  } catch {
    return { ok: false, error: "Sin conexión o tardó demasiado" };
  } finally {
    clearTimeout(t);
  }
}

export async function estadoOficina(): Promise<{ ok: boolean; data?: EstadoOficina; error?: string }> {
  const r = (await api<EstadoOficina>("redes_estado", {}, 40000)) as Res<EstadoOficina>;
  return r.ok === false ? { ok: false, error: String(r.error || "No se pudo leer la oficina") } : { ok: true, data: r.data };
}

export async function aprobarEnOficina(
  accion: "approve" | "reject",
  opts: { ids?: string[]; todas?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  const params: Record<string, string> = { accion };
  if (opts.todas) params.todas = "1";
  else params.ids = JSON.stringify(opts.ids ?? []);
  const r = await api("redes_aprobar", params, 40000);
  return r.ok === false ? { ok: false, error: String(r.error || "No se pudo") } : { ok: true };
}

export async function listaSubidos(): Promise<{ ok: boolean; data?: ListaSubidos; error?: string }> {
  const r = (await api<ListaSubidos>("redes_lista", {}, 30000)) as Res<ListaSubidos>;
  return r.ok === false ? { ok: false, error: String(r.error || "No se pudo leer el Drive") } : { ok: true, data: r.data };
}

/** Parte de un archivo en base64 (sin el prefijo data:). */
function aBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ""));
    fr.onerror = () => reject(new Error("No se pudo leer el archivo"));
    fr.readAsDataURL(blob);
  });
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tipo del archivo (algunos celulares no lo informan: se deduce de la extensión). */
export function tipoArchivo(f: File): string {
  if (f.type) return f.type === "image/jpg" ? "image/jpeg" : f.type;
  const ext = (f.name.split(".").pop() || "").toLowerCase();
  return ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v" } as Record<string, string>)[ext] || "";
}

export interface PiezaNueva {
  tipo: TipoPieza;
  nombre: string;
  texto: string;
  /** Historia: 1 foto o video. Posteo: 1 a 10 fotos (2 o más = carrusel). Reel: 1 video. */
  archivos: File[];
  /** Solo reel: portada opcional. */
  portada?: File | null;
}

/**
 * Sube una pieza entera: la crea, manda cada archivo por partes (con reintentos
 * si se corta la señal) y al final la deja en su carpeta del Drive.
 * `progreso` recibe de 0 a 1.
 */
export async function subirPieza(
  p: PiezaNueva,
  progreso: (x: number) => void,
): Promise<{ ok: boolean; nombre?: string; error?: string }> {
  const lista: { file: File; rol: string; orden: number }[] = p.archivos.map((file, i) => ({ file, rol: "", orden: i + 1 }));
  if (p.tipo === "reel" && p.portada) lista.push({ file: p.portada, rol: "portada", orden: 1 });
  const total = lista.reduce((s, x) => s + x.file.size, 0) || 1;
  let hecho = 0;
  progreso(0);

  const pz = await post<never>({ action: "redes_pieza", tipo: p.tipo, nombre: p.nombre, cantidad: p.archivos.length });
  if (pz.ok === false || !pz.pieza) return { ok: false, error: String(pz.error || "No se pudo empezar la subida") };
  const pieza = String(pz.pieza);

  for (const { file, rol, orden } of lista) {
    const ini = await post({ action: "redes_subir_inicio", pieza, mime: tipoArchivo(file), tamano: file.size, rol, orden });
    if (ini.ok === false || !ini.subida) return { ok: false, error: String(ini.error || "No se pudo subir " + file.name) };
    const parte = Number(ini.parte) || 4 * 1024 * 1024;
    let desde = 0;
    let fallos = 0;
    for (;;) {
      const trozo = file.slice(desde, Math.min(file.size, desde + parte));
      const r = await post({ action: "redes_subir_parte", subida: ini.subida, desde, data: await aBase64(trozo) }, 120000);
      if (r.ok === false) {
        // Se cortó la señal o el servidor tardó: reintenta la misma parte (el
        // servidor responde desde dónde seguir si ya la tenía).
        if (++fallos > 4 || r.error === "auth") return { ok: false, error: String(r.error || "Se cortó la subida") };
        await esperar(1500 * fallos);
        continue;
      }
      fallos = 0;
      if (r.listo) break;
      desde = Number(r.recibido) || 0;
      progreso(Math.min(0.99, (hecho + desde) / total));
    }
    hecho += file.size;
    progreso(Math.min(0.99, hecho / total));
  }

  const fin = await post({ action: "redes_terminar", pieza, texto: p.texto });
  if (fin.ok === false) return { ok: false, error: String(fin.error || "No se pudo terminar") };
  progreso(1);
  return { ok: true, nombre: String(fin.nombre || p.nombre) };
}

/* ------------------------ Chat con el Director (oficina) ------------------------ */

export interface MensajeChat {
  id: string;
  role: "owner" | "agent";
  author?: string | null;
  content: string;
  createdAt: string;
}

export interface ConversacionChat {
  conversationId: string | null;
  /** true mientras el Director arma la respuesta (deja de marcarse a los 5 min). */
  pensando: boolean;
  messages: MensajeChat[];
}

/** Manda un mensaje al Director. Sin conversación, abre una nueva. */
export async function chatEnviar(
  mensaje: string,
  conversacion?: string | null,
): Promise<{ ok: boolean; conversationId?: string; error?: string }> {
  const r = await post<{ conversationId?: string }>({ action: "redes_chat_enviar", mensaje, conversacion: conversacion || "" }, 40000);
  if (r.ok === false) return { ok: false, error: String(r.error || "No se pudo mandar el mensaje") };
  return { ok: true, conversationId: r.data?.conversationId ? String(r.data.conversationId) : undefined };
}

/** La conversación (sin id: la última abierta desde el CRM), con los últimos 50 mensajes. */
export async function chatLeer(conversacion?: string | null): Promise<{ ok: boolean; data?: ConversacionChat; error?: string }> {
  const params: Record<string, string> = {};
  if (conversacion) params.conversacion = conversacion;
  const r = (await api<ConversacionChat>("redes_chat_leer", params, 30000).catch(() => ({ ok: false, error: "Sin conexión o tardó demasiado" }))) as Res<ConversacionChat>;
  if (r.ok === false) return { ok: false, error: String(r.error || "No se pudo leer el chat") };
  const d = (r.data ?? {}) as Partial<ConversacionChat>;
  return {
    ok: true,
    data: { conversationId: d.conversationId ?? null, pensando: Boolean(d.pensando), messages: Array.isArray(d.messages) ? d.messages : [] },
  };
}

/* ------------------------ Calendario del mes (oficina) ------------------------ */

const AR_TZ = "America/Argentina/Buenos_Aires";

/** Día de Argentina (AAAA-MM-DD) de una fecha. */
export function diaArgentina(v: string | Date = new Date()): string {
  const d = typeof v === "string" ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: AR_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Hora de Argentina (HH:MM) de una fecha. */
export function horaArgentina(v: string | null): string {
  if (!v) return "Sin hora";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "Sin hora";
  return new Intl.DateTimeFormat("es-AR", { timeZone: AR_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

export interface CalendarioMes {
  /** AAAA-MM */
  month: string;
  /** Hoy en Argentina (AAAA-MM-DD). */
  today: string;
  /** Piezas de cada día (AAAA-MM-DD), en orden de hora. */
  days: Record<string, PiezaOficina[]>;
  /**
   * false: el backend todavía no manda el mes entero (?mes=) y se arma con lo
   * que ya trae el estado (lo que espera el OK, lo programado de los próximos
   * 14 días y lo último publicado).
   */
  completo: boolean;
}

/** Arma el mes con el estado general de la oficina (cuando no llega el mes entero). */
export function mesDesdeEstado(estado: EstadoOficina | null | undefined, mes: string): CalendarioMes {
  const vistas = new Set<string>();
  const days: Record<string, PiezaOficina[]> = {};
  for (const p of [...(estado?.recent ?? []), ...(estado?.upcoming ?? []), ...(estado?.pending ?? [])]) {
    if (!p.when || vistas.has(p.id)) continue;
    const d = diaArgentina(p.when);
    if (!d.startsWith(mes)) continue;
    vistas.add(p.id);
    (days[d] ??= []).push(p);
  }
  for (const lista of Object.values(days)) lista.sort((a, b) => Date.parse(a.when ?? "") - Date.parse(b.when ?? ""));
  return { month: mes, today: diaArgentina(), days, completo: false };
}

/**
 * Calendario de un mes (AAAA-MM): pide a la oficina, por el Apps Script, el mes
 * día por día (GET /api/crm-bridge?mes=AAAA-MM). Si el Apps Script todavía no
 * reenvía el mes, responde el estado general y el mes se arma con eso.
 */
export async function calendarioOficina(
  mes: string,
): Promise<{ ok: boolean; data?: CalendarioMes; estado?: EstadoOficina; error?: string }> {
  const r = (await api<unknown>("redes_estado", { mes }, 40000).catch(() => ({ ok: false, error: "Sin conexión o tardó demasiado" }))) as Res<unknown>;
  if (r.ok === false) return { ok: false, error: String(r.error || "No se pudo leer la oficina") };
  const data = (r.data ?? {}) as Partial<CalendarioMes> & Partial<EstadoOficina>;
  if (data.days && typeof data.days === "object") {
    return {
      ok: true,
      data: { month: data.month || mes, today: data.today || diaArgentina(), days: data.days as Record<string, PiezaOficina[]>, completo: true },
    };
  }
  const estado = data as EstadoOficina;
  return { ok: true, data: mesDesdeEstado(estado, mes), estado };
}
