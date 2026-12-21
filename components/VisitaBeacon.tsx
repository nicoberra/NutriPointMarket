"use client";

import { useEffect } from "react";
import { SHEETS_API_URL } from "@/lib/config";

/**
 * Cuenta una visita por sesión del navegador (para las estadísticas de la
 * oficina). Solo manda la fuente (de dónde vino): nada de cookies, IP ni datos
 * de la persona. No muestra nada en pantalla.
 */
function fuenteVisita(search: string, referrer: string): string {
  const q = new URLSearchParams(search);
  const utm = (q.get("utm_source") || "").toLowerCase();
  const medio = (q.get("utm_medium") || "").toLowerCase();
  if (q.has("gclid") || /cpc|paid|ads/.test(medio)) return "anuncio";
  if (q.has("fbclid") && !utm) return "facebook";
  const t = utm || referrer.toLowerCase();
  if (!t) return "directo";
  if (/instagram|^ig$|\big\b/.test(t)) return "instagram";
  if (/facebook|^fb$|fb\.com/.test(t)) return "facebook";
  if (/tiktok/.test(t)) return "tiktok";
  if (/whatsapp|wa\.me|^wa$/.test(t)) return "whatsapp";
  if (/youtube|youtu\.be/.test(t)) return "youtube";
  if (/mercadoli|mercadopago/.test(t)) return "mercadolibre";
  if (/google|bing|yahoo|duckduckgo/.test(t)) return "google";
  if (/mail|outlook/.test(t)) return "mail";
  try {
    if (!utm && new URL(referrer).hostname.replace(/^www\./, "") === location.hostname.replace(/^www\./, "")) {
      return "directo";
    }
  } catch {
    /* referrer raro */
  }
  return "otra_web";
}

export function VisitaBeacon() {
  useEffect(() => {
    try {
      if (navigator.webdriver) return; // robots y pruebas automáticas
      if (!/(^|\.)suplemarket\.com\.ar$/.test(location.hostname)) return; // solo la web real
      if (sessionStorage.getItem("sm-visita")) return;
      sessionStorage.setItem("sm-visita", "1");
      const body = JSON.stringify({ action: "visita", fuente: fuenteVisita(location.search, document.referrer) });
      const blob = new Blob([body], { type: "text/plain;charset=UTF-8" });
      if (!navigator.sendBeacon?.(SHEETS_API_URL, blob)) {
        fetch(SHEETS_API_URL, { method: "POST", body, mode: "no-cors", keepalive: true }).catch(() => {});
      }
    } catch {
      /* sin sessionStorage o sin red: no se cuenta y listo */
    }
  }, []);
  return null;
}
