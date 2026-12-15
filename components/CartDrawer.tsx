"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useCart } from "@/context/CartContext";
import { categoryMap } from "@/data/categories";
import { brandName } from "@/data/brands";
import { formatPrice } from "@/lib/format";
import { MASCOTA, transferPrice } from "@/lib/config";
import { ENVIO_GRATIS_DESDE } from "@/lib/envios";
import { ProductVisual } from "./ProductVisual";
import { CheckoutSugeridos } from "./CheckoutSugeridos";
import { QuantitySelector } from "./QuantitySelector";
import { itemMax } from "@/lib/stock";
import { clubEstado, type ClubEstado } from "@/lib/api";
import { useProducts } from "@/context/ProductsContext";
import { CartIcon, CloseIcon, TrashIcon, TruckIcon, ArrowRightIcon } from "./Icons";

export function CartDrawer() {
  const { items, isOpen, closeCart, subtotal, setQuantity, removeItem, count } =
    useCart();
  const { products: allProducts } = useProducts();
  // Mismo cálculo que el checkout: precio con transferencia de cada producto.
  const totalTransferencia = items.reduce(
    (sum, i) => sum + (i.product.basePrice ?? transferPrice(i.product.price)) * i.quantity,
    0,
  );

  // Club de sellos: se consulta una vez (solo la configuración, sin datos del
  // cliente) la primera vez que se abre el carrito. Si está apagado, no se ve.
  const [club, setClub] = useState<ClubEstado | null>(null);
  useEffect(() => {
    if (!isOpen || club) return;
    let vivo = true;
    clubEstado().then((e) => {
      if (vivo && e) setClub(e);
    });
    return () => {
      vivo = false;
    };
  }, [isOpen, club]);

  useEffect(() => {
    document.body.style.overflow = isOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  return (
    <>
      <div
        onClick={closeCart}
        className={`fixed inset-0 z-[80] bg-black/50 transition-opacity duration-300 ${
          isOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        aria-hidden
      />

      <div
        className={`fixed right-0 top-0 z-[90] flex h-full w-full max-w-md flex-col bg-page shadow-drawer transition-transform duration-[420ms] ease-drawer motion-reduce:transition-none ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="Carrito de compras"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line bg-white px-4 py-4">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-primary">
            <CartIcon className="h-5 w-5" />
            Tu carrito
            {count > 0 && <span className="text-sm font-normal text-muted">({count})</span>}
          </h2>
          <button
            type="button"
            onClick={closeCart}
            aria-label="Cerrar carrito"
            className="grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-page-soft"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        {items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={MASCOTA.carrito}
              alt=""
              width={128}
              height={128}
              className="h-28 w-28 object-contain"
            />
            <div>
              <p className="font-semibold text-ink">Tu carrito está vacío</p>
              <p className="mt-1 text-sm text-muted">
                Sumá tus suplementos y aprovechá las ofertas del mes.
              </p>
            </div>
            <Link href="/productos" onClick={closeCart} className="btn btn-primary btn-md">
              Ver productos
            </Link>
          </div>
        ) : (
          <>
            {/* Entrega: política real (sin promesas inventadas) */}
            <div className="border-b border-line bg-accent-soft px-4 py-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
                <TruckIcon className="h-4 w-4 shrink-0" />
                Coordinamos la entrega por WhatsApp según tu zona.
              </p>
            </div>

            {/* Items */}
            <div className="flex-1 overflow-y-auto px-4 py-3">
              <ul className="space-y-3">
                {items.map((item, i) => (
                  <li
                    key={item.key}
                    style={{ transitionDelay: isOpen ? `${120 + Math.min(i, 6) * 45}ms` : "0ms" }}
                    className={`flex gap-3 rounded-lg border border-line bg-white p-2.5 transition-[transform,opacity] duration-300 ease-enter motion-reduce:transition-none ${
                      isOpen ? "translate-x-0 opacity-100" : "translate-x-6 opacity-0"
                    }`}
                  >
                    <Link
                      href={`/producto/${item.product.slug}/`}
                      onClick={closeCart}
                      className="shrink-0"
                    >
                      {(() => {
                        const img =
                          item.product.variantImages?.[item.flavor ?? ""]?.[0] ??
                          item.product.image;
                        return img ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={img}
                            alt={item.product.name}
                            loading="lazy"
                            decoding="async"
                            className="h-20 w-20 rounded-md object-cover"
                          />
                        ) : (
                          <ProductVisual
                            shape={categoryMap[item.product.category]?.shape ?? "tub"}
                            className="h-20 w-20 rounded-md"
                          />
                        );
                      })()}
                    </Link>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase text-muted">
                            {brandName(item.product.brand)}
                          </p>
                          <Link
                            href={`/producto/${item.product.slug}/`}
                            onClick={closeCart}
                            className="line-clamp-2 text-sm font-semibold text-ink hover:text-primary"
                          >
                            {item.product.name}
                          </Link>
                          {(item.flavor || item.presentation) && (
                            <p className="mt-0.5 text-xs text-muted">
                              {[item.flavor, item.presentation]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          )}
                          {item.comboChoices && (
                            <p className="mt-0.5 text-xs text-muted">
                              {Object.entries(item.comboChoices)
                                .map(([n, v]) => `${n}: ${v}`)
                                .join(" · ")}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeItem(item.key)}
                          aria-label="Eliminar"
                          className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted hover:bg-page-soft hover:text-sale"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="mt-auto flex items-center justify-between pt-2">
                        <QuantitySelector
                          size="sm"
                          value={item.quantity}
                          onChange={(v) => setQuantity(item.key, v)}
                          max={itemMax(item, allProducts)}
                        />
                        <span className="text-sm font-extrabold text-primary">
                          {formatPrice(item.product.price * item.quantity)}
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              {/* Complementos de lo que hay en el carrito (antes solo aparecían en el checkout) */}
              <CheckoutSugeridos />
              {club?.activo && club.premio > 0 && (
                <p className="mx-4 mb-4 rounded-xl border border-accent bg-accent-soft px-3 py-2.5 text-sm text-primary">
                  🎁 <b>Club Suple:</b> cada compra suma un sello. En la {club.meta}ª compra te descontamos{" "}
                  <b>{formatPrice(club.premio)}</b>.
                </p>
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-line bg-white px-4 py-4">
              {/* Cuánto falta para el envío gratis (CABA y GBA, a precio publicado) */}
              <div className="mb-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <TruckIcon className="h-4 w-4 shrink-0" />
                  {subtotal >= ENVIO_GRATIS_DESDE
                    ? "¡Tenés envío gratis en CABA y GBA!"
                    : `Te faltan ${formatPrice(ENVIO_GRATIS_DESDE - subtotal)} para el envío gratis en CABA y GBA`}
                </p>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-page-soft">
                  <div
                    className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-enter motion-reduce:transition-none"
                    style={{ transform: `scaleX(${Math.min(1, subtotal / ENVIO_GRATIS_DESDE)})` }}
                  />
                </div>
              </div>
              <div className="mb-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted">Subtotal</span>
                  <span className="font-display text-xl font-extrabold text-primary">
                    {formatPrice(subtotal)}
                  </span>
                </div>
                {totalTransferencia < subtotal && (
                  <p className="mt-0.5 text-right text-xs font-bold text-green-700">
                    {formatPrice(totalTransferencia)} pagando con transferencia
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href="/carrito"
                  onClick={closeCart}
                  className="btn btn-outline btn-md"
                >
                  Ver carrito
                </Link>
                <Link
                  href="/checkout"
                  onClick={closeCart}
                  className="btn btn-primary btn-md"
                >
                  Finalizar <ArrowRightIcon className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
