"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useCart } from "@/context/CartContext";

/**
 * «Pestaña que te llama»: si la persona se va a otra pestaña, cambia el título
 * y el ícono de la pestaña por una frase de la marca; al volver restaura los
 * originales (el título real de esa página, guardado al ocultarse, para no
 * pisar títulos de producto ni el SEO) y, solo en compu y una vez por visita,
 * muestra un cartelito de bienvenida que se va solo a los 3 s.
 * No se activa en el checkout ni en la pantalla de pago (el CRM no usa la tienda).
 */

const TITULO_CON_CARRITO = "¡Volvé! Tu carrito te espera 🛒";
const TITULO_SIN_CARRITO = "¡Volvé! Te guardamos el lugar 👀";
const AVISO_CON_CARRITO = "¡Volviste! 👋 Tu carrito sigue acá";
const AVISO_SIN_CARRITO = "¡Volviste! 👋 Seguimos donde quedamos";
const CLAVE_AVISO = "sm-volviste-mostrado";

function iconoSvg(emoji: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#E0F912"/><text x="32" y="45" font-size="36" text-anchor="middle">${emoji}</text></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export function PestanaQueLlama() {
  const path = usePathname() ?? "";
  const desactivada = path.startsWith("/checkout") || path.startsWith("/pago");
  const { count } = useCart();
  const countRef = useRef(count);
  countRef.current = count;
  const [aviso, setAviso] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (desactivada) return;
    let tituloReal: string | null = null;
    let tituloAusente = "";
    let iconos: { el: HTMLLinkElement; href: string }[] = [];
    const timers: number[] = [];
    const esCompu = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    const restaurar = () => {
      if (tituloReal !== null && document.title === tituloAusente) document.title = tituloReal;
      iconos.forEach(({ el, href }) => el.setAttribute("href", href));
      tituloReal = null;
      iconos = [];
    };

    const onVisibilidad = () => {
      const hayCarrito = countRef.current > 0;
      if (document.hidden) {
        if (tituloReal !== null) return;
        tituloReal = document.title;
        tituloAusente = hayCarrito ? TITULO_CON_CARRITO : TITULO_SIN_CARRITO;
        document.title = tituloAusente;
        const icono = iconoSvg(hayCarrito ? "🛒" : "👀");
        iconos = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')).map((el) => ({
          el,
          href: el.getAttribute("href") ?? "",
        }));
        iconos.forEach(({ el }) => el.setAttribute("href", icono));
        return;
      }
      if (tituloReal === null) return;
      restaurar();
      if (!esCompu) return;
      try {
        if (sessionStorage.getItem(CLAVE_AVISO)) return;
        sessionStorage.setItem(CLAVE_AVISO, "1");
      } catch {
        return;
      }
      setAviso(hayCarrito ? AVISO_CON_CARRITO : AVISO_SIN_CARRITO);
      timers.push(window.setTimeout(() => setVisible(true), 30));
      timers.push(window.setTimeout(() => setVisible(false), 3000));
      timers.push(window.setTimeout(() => setAviso(null), 3500));
    };

    document.addEventListener("visibilitychange", onVisibilidad);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilidad);
      timers.forEach((t) => clearTimeout(t));
      restaurar();
    };
  }, [desactivada]);

  if (desactivada || !aviso) return null;
  return (
    <p
      role="status"
      className={`sm-volviste pointer-events-none fixed left-1/2 z-[90] m-0 whitespace-nowrap rounded-full bg-ink px-5 py-3 text-[15px] font-bold text-white shadow-[0_14px_34px_rgba(22,25,64,.28)] ${visible ? "is-in" : ""}`}
    >
      {aviso}
    </p>
  );
}
