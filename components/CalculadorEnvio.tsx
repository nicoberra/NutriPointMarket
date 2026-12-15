"use client";

import { useEffect, useMemo, useState } from "react";
import { ENVIO_GRATIS_DESDE, ENVIO_INTERIOR, ZONAS_ENVIO, formatARS, zonaDePartido } from "@/lib/envios";
import { TruckIcon } from "@/components/Icons";

/**
 * Calculador de envío en la ficha del producto: con las mismas zonas y
 * precios del checkout (lib/envios), así el costo no aparece recién al final.
 * Recuerda la zona elegida en este navegador.
 */
const KEY = "sm-envio-zona";
const OTRA = "__otra__";

export function CalculadorEnvio({ subtotal }: { subtotal: number }) {
  const [lugar, setLugar] = useState("");

  useEffect(() => {
    try {
      setLugar(localStorage.getItem(KEY) || "");
    } catch {
      /* ignore */
    }
  }, []);

  const partidos = useMemo(
    () =>
      ZONAS_ENVIO.filter((z) => z.id !== "capital")
        .flatMap((z) => z.partidos)
        .sort((a, b) => a.localeCompare(b, "es")),
    [],
  );

  const elegir = (v: string) => {
    setLugar(v);
    try {
      if (v) localStorage.setItem(KEY, v);
      else localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  };

  const zona = lugar === "CABA" ? ZONAS_ENVIO[0] : lugar && lugar !== OTRA ? zonaDePartido(lugar) : undefined;
  const falta = Math.max(0, ENVIO_GRATIS_DESDE - subtotal);

  let resultado: React.ReactNode = null;
  if (lugar === OTRA || (lugar && !zona)) {
    resultado = <span>{ENVIO_INTERIOR}.</span>;
  } else if (zona) {
    resultado =
      falta === 0 ? (
        <span>
          <b className="text-primary">Envío gratis</b> a {lugar === "CABA" ? "Capital" : lugar.replace(/\s*\(.*\)$/, "")}.
        </span>
      ) : (
        <span>
          Envío a {lugar === "CABA" ? "Capital" : lugar.replace(/\s*\(.*\)$/, "")}: <b className="text-ink">{formatARS(zona.precio)}</b>.{" "}
          Te faltan <b className="text-primary">{formatARS(falta)}</b> para que sea gratis.
        </span>
      );
  }

  return (
    <div className="mt-4 rounded-xl border border-line bg-white p-3">
      <label htmlFor="calc-envio" className="flex items-center gap-2 text-sm font-bold text-ink">
        <TruckIcon className="h-5 w-5 text-primary" /> Calculá tu envío
      </label>
      <select
        id="calc-envio"
        value={lugar}
        onChange={(e) => elegir(e.target.value)}
        className="input mt-2 h-11 w-full cursor-pointer text-sm"
      >
        <option value="">¿Dónde lo recibís?</option>
        <option value="CABA">Capital (CABA)</option>
        <optgroup label="Gran Buenos Aires">
          {partidos.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </optgroup>
        <option value={OTRA}>Otra provincia o localidad</option>
      </select>
      <p className="mt-2 text-sm text-muted" aria-live="polite">
        {resultado ?? <>Gratis en CABA y GBA desde {formatARS(ENVIO_GRATIS_DESDE)}.</>}
      </p>
    </div>
  );
}
