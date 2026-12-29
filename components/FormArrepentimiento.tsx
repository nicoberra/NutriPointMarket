"use client";

import { useState } from "react";
import { SITE, whatsappLink } from "@/lib/config";
import { CheckIcon, WhatsappIcon } from "@/components/Icons";

// Sin 0/O/1/I/L para que el código se pueda dictar sin confusiones.
const ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function nuevoCodigo(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return "ARR-" + Array.from(bytes, (b) => ALFABETO[b % ALFABETO.length]).join("");
}

/**
 * Botón de arrepentimiento: arma la solicitud, le muestra al cliente un código
 * para el seguimiento y abre WhatsApp con el mensaje listo. Se abre con
 * window.open (no con un <a href>) para que los datos no queden en los
 * registros de clics salientes de Analytics.
 */
export function FormArrepentimiento() {
  const [codigo, setCodigo] = useState("");
  const [mensaje, setMensaje] = useState("");

  function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const campo = (k: string) => String(f.get(k) || "").trim();
    const cod = nuevoCodigo();
    const texto = [
      `Hola ${SITE.name}. Quiero arrepentirme de mi compra (Botón de arrepentimiento).`,
      `Código de solicitud: ${cod}`,
      `Nombre: ${campo("nombre")}`,
      `Pedido o fecha de compra: ${campo("pedido")}`,
      `Producto: ${campo("producto")}`,
      campo("motivo") ? `Motivo: ${campo("motivo")}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    setCodigo(cod);
    setMensaje(texto);
    window.open(whatsappLink(texto), "_blank", "noopener");
  }

  if (codigo) {
    return (
      <div role="status" className="rounded-3xl bg-white p-6 text-center shadow-drawer sm:p-8">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
          <CheckIcon className="h-6 w-6" />
        </span>
        <p className="mt-4 font-display text-xl font-bold text-primary">Tu código de solicitud</p>
        <p className="mt-2 select-all font-display text-3xl font-bold tracking-wider text-ink">{codigo}</p>
        <p className="mt-3 text-sm text-muted">
          Guardalo: lo vas a necesitar para el seguimiento. Te respondemos por WhatsApp para coordinar la
          devolución.
        </p>
        <button
          type="button"
          onClick={() => window.open(whatsappLink(mensaje), "_blank", "noopener")}
          className="btn btn-md mt-5 w-full bg-[#25D366] font-bold text-white hover:brightness-105"
        >
          <WhatsappIcon className="h-5 w-5" />
          Si no se abrió WhatsApp, tocá acá
        </button>
        <p className="mt-3 text-xs text-muted">
          También podés escribirnos a {SITE.email} con el código.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="rounded-3xl bg-white p-6 shadow-drawer sm:p-8">
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold text-ink">
            Nombre y apellido <span className="text-sale">*</span>
          </span>
          <input name="nombre" required autoComplete="name" className="input h-11 text-base" maxLength={80} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold text-ink">
            Número de pedido o fecha de compra <span className="text-sale">*</span>
          </span>
          <input name="pedido" required className="input h-11 text-base" placeholder="Ej.: 20/12/2026 o el número de pedido" maxLength={60} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold text-ink">
            Producto <span className="text-sale">*</span>
          </span>
          <input name="producto" required className="input h-11 text-base" maxLength={120} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold text-ink">
            Motivo <span className="font-normal text-muted">(opcional)</span>
          </span>
          <textarea name="motivo" rows={3} className="input py-2.5 text-base" maxLength={300} />
        </label>
      </div>
      <button type="submit" className="btn btn-primary btn-lg mt-5 w-full font-bold">
        Enviar solicitud
      </button>
      <p className="mt-3 text-center text-xs text-muted">
        Se abre WhatsApp con la solicitud armada y te mostramos un código para el seguimiento.
      </p>
    </form>
  );
}
