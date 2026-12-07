"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chatEnviar, chatLeer, type MensajeChat } from "@/lib/redes";

/**
 * Chat con el Director de la oficina (solo Suple Market). El mensaje sale al
 * toque y la respuesta se arma de fondo: mientras la oficina marque "pensando",
 * se consulta cada 4 s. Solo se ven las conversaciones abiertas desde el CRM.
 */
const CADA_MS = 4000;

const hora = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

export function RedesChat({ onToast }: { onToast: (t: string) => void }) {
  const [conversacion, setConversacion] = useState<string | null>(null);
  const [mensajes, setMensajes] = useState<MensajeChat[]>([]);
  const [pensando, setPensando] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const lista = useRef<HTMLDivElement>(null);
  const vivo = useRef(true);

  const leer = useCallback(async (id?: string | null) => {
    const r = await chatLeer(id);
    if (!vivo.current) return;
    if (r.ok && r.data) {
      setConversacion(r.data.conversationId);
      setMensajes(r.data.messages);
      setPensando(r.data.pensando);
      setError("");
    } else setError(r.error === "auth" ? "Tu sesión del CRM venció: volvé a entrar." : r.error || "No se pudo leer el chat");
    setCargando(false);
  }, []);

  useEffect(() => {
    vivo.current = true;
    leer();
    return () => {
      vivo.current = false;
    };
  }, [leer]);

  // Mientras el Director piensa, se consulta cada 4 s.
  useEffect(() => {
    if (!pensando || !conversacion) return;
    const t = setTimeout(() => leer(conversacion), CADA_MS);
    return () => clearTimeout(t);
  }, [pensando, conversacion, mensajes, leer]);

  // Siempre a la vista el último mensaje.
  useEffect(() => {
    const el = lista.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [mensajes, pensando]);

  const enviar = async () => {
    const m = texto.trim();
    if (!m || enviando) return;
    if (m.length > 4000) return onToast("El mensaje es muy largo (máximo 4000 caracteres)");
    setEnviando(true);
    // Se muestra enseguida; al leer de nuevo queda el que guardó la oficina.
    setMensajes((x) => [...x, { id: "local-" + Date.now(), role: "owner", content: m, createdAt: new Date().toISOString() }]);
    setTexto("");
    const r = await chatEnviar(m, conversacion);
    setEnviando(false);
    if (!r.ok) {
      setMensajes((x) => x.filter((y) => !y.id.startsWith("local-")));
      setTexto(m);
      return onToast(r.error || "No se pudo mandar el mensaje");
    }
    const id = r.conversationId || conversacion;
    setConversacion(id);
    setPensando(true);
    leer(id);
  };

  const nueva = () => {
    setConversacion(null);
    setMensajes([]);
    setPensando(false);
    setError("");
  };

  return (
    <section className="flex flex-col overflow-hidden rounded-2xl bg-white shadow-soft">
      <div className="flex items-center justify-between gap-3 border-b border-black/5 px-4 py-3">
        <div>
          <p className="text-sm font-bold text-primary">Chat con la oficina</p>
          <p className="text-[11px] text-muted">Le escribís al Director de Suple Market. Responde en unos segundos.</p>
        </div>
        <button
          onClick={nueva}
          disabled={enviando || (!conversacion && mensajes.length === 0)}
          className="shrink-0 rounded-xl bg-primary/5 px-3 py-2 text-xs font-bold text-primary transition-transform active:scale-[0.97] disabled:opacity-40"
        >
          Nueva conversación
        </button>
      </div>

      <div ref={lista} className="h-[52vh] min-h-[280px] space-y-2 overflow-y-auto overscroll-contain bg-[#f6f7fb] px-3 py-4" aria-live="polite">
        {cargando && <p className="py-10 text-center text-xs text-muted">Cargando la conversación…</p>}
        {!cargando && error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <p className="font-bold">No se pudo leer el chat</p>
            <p className="mt-1">{error}</p>
            <button onClick={() => leer(conversacion)} className="mt-2 rounded-lg bg-white px-3 py-1.5 font-bold shadow-soft">
              Reintentar
            </button>
          </div>
        )}
        {!cargando && !error && mensajes.length === 0 && (
          <div className="py-10 text-center">
            <p className="text-sm font-bold text-primary">Escribile a la oficina</p>
            <p className="mx-auto mt-1 max-w-[260px] text-xs text-muted">
              Por ejemplo: «¿Qué sale mañana en historias?» o «Poné más carruseles de creatina esta semana».
            </p>
          </div>
        )}
        {mensajes.map((m) => {
          const mio = m.role === "owner";
          return (
            <div key={m.id} className={`flex ${mio ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm leading-relaxed shadow-soft ${
                  mio ? "rounded-br-md bg-primary text-white" : "rounded-bl-md bg-white text-ink"
                }`}
              >
                {!mio && <p className="mb-0.5 text-[11px] font-bold text-primary">{m.author || "Director"}</p>}
                {m.content}
                <p className={`mt-1 text-right text-[10px] ${mio ? "text-white/60" : "text-muted"}`}>{hora(m.createdAt)}</p>
              </div>
            </div>
          );
        })}
        {pensando && (
          <div className="flex justify-start">
            <div className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-white px-3 py-3 shadow-soft" aria-label="El Director está escribiendo">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/50 motion-reduce:animate-none"
                  style={{ animationDelay: `${i * 150}ms` }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          enviar();
        }}
        className="flex items-end gap-2 border-t border-black/5 p-3"
      >
        <textarea
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              enviar();
            }
          }}
          rows={1}
          maxLength={4000}
          placeholder="Escribí un mensaje…"
          aria-label="Mensaje para la oficina"
          className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary"
        />
        <button
          type="submit"
          disabled={!texto.trim() || enviando}
          className="min-h-[44px] shrink-0 rounded-xl bg-primary px-4 text-sm font-bold text-white transition-transform active:scale-[0.97] disabled:opacity-40"
        >
          {enviando ? "Enviando…" : "Enviar"}
        </button>
      </form>
    </section>
  );
}
