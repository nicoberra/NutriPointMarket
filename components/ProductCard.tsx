"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Product } from "@/lib/types";
import { brandName } from "@/data/brands";
import { categoryMap } from "@/data/categories";
import { formatPrice } from "@/lib/format";
import { PROMO_DESTACADOS, transferPrice, whatsappLink } from "@/lib/config";
import { usePromoDestacados } from "@/lib/promo";
import { useCart } from "@/context/CartContext";
import { useProducts } from "@/context/ProductsContext";
import { availableVariants, comboComponents, comboStockMax, saboresConStock, sePuedeVender } from "@/lib/stock";
import { flyToCart } from "@/lib/motion";
import { ProductVisual } from "./ProductVisual";
import { VariantSelect } from "./VariantSelect";
import { FavoriteButton } from "./FavoriteButton";
import { CartIcon, TruckIcon } from "./Icons";
import { SmartImg } from "@/components/SmartImg";

export function ProductCard({ product, priority = false }: { product: Product; priority?: boolean }) {
  const { addItem } = useCart();
  const router = useRouter();
  const { products: allProducts, live } = useProducts();
  const imgRef = useRef<HTMLImageElement>(null);
  const hasFlavors = product.flavors.length > 0;
  // Combo: por cada producto del combo que tenga variantes, un selector en la
  // tarjeta (igual que un producto normal). Lo elegido viaja al carrito.
  // Los renglones con sabor fijo (ej. "1 Keto Chocolate + 1 Keto Vainilla") no se eligen.
  const comboComps = comboComponents(product, allProducts).filter(
    ({ comp, v }) => !v && comp.flavors.length > 0,
  );
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      comboComps.map(({ comp }) => [
        comp.name,
        availableVariants(comp)[0] ?? comp.flavors[0] ?? "",
      ]),
    ),
  );
  const cartOpts = (openDrawer?: boolean) => ({
    flavor: flavor || undefined,
    comboChoices: comboComps.length ? choices : undefined,
    ...(openDrawer === false ? { openDrawer: false } : {}),
  });
  // Arranca en el primer sabor con stock (no en uno agotado).
  const [flavor, setFlavor] = useState<string>(() => saboresConStock(product)[0] ?? product.flavors[0] ?? "");
  // El sabor y la elección del combo salen del snapshot; cuando llegan los datos
  // en vivo, si quedaron agotados se pasan al primero con stock (igual que la ficha).
  useEffect(() => {
    const conStock = saboresConStock(product);
    if (flavor && conStock.length && !conStock.includes(flavor)) setFlavor(conStock[0]);
    setChoices((cur) => {
      let cambio = false;
      const next = { ...cur };
      for (const { comp } of comboComps) {
        const avail = availableVariants(comp);
        if (avail.length && !avail.includes(next[comp.name])) {
          next[comp.name] = avail[0];
          cambio = true;
        }
      }
      return cambio ? next : cur;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product, allProducts]);
  // Sin stock: el producto marcado sin stock, todos los sabores agotados o el combo sin armar.
  const agotado =
    !sePuedeVender(product) ||
    (!!product.combo?.length && comboStockMax(product, allProducts, choices) <= 0);
  const shape = categoryMap[product.category]?.shape ?? "tub";
  // "Última unidad": queda exactamente 1 (de la variante elegida, del combo
  // según lo elegido, o del producto si no usa variantes).
  const selVar = product.variants?.find((v) => v.name === flavor);
  const promo = usePromoDestacados();
  // Solo con datos en vivo (el snapshot puede tener cantidades de otro día).
  const lastOne =
    !live
      ? false
      : product.combo && product.combo.length
      ? comboStockMax(product, allProducts, choices) === 1
      : selVar && selVar.qty != null
        ? selVar.qty === 1
        : (product.stockQty ?? 0) === 1;

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card transition-[transform,box-shadow,border-color] duration-300 ease-enter focus-within:ring-2 focus-within:ring-accent/40 hover:-translate-y-1 hover:border-accent/50 hover:shadow-card-hover motion-reduce:transition-none motion-reduce:hover:translate-y-0">
      {/* Media */}
      <div className="relative">
        {/* Etiquetas superiores */}
        <div className="absolute left-2.5 top-2.5 z-10 flex flex-col gap-1.5">
          {promo && product.featured && (
            <span className="badge bg-accent text-primary shadow-soft">⚡ {PROMO_DESTACADOS.nombre}</span>
          )}
          {product.discount > 0 && (
            <span className="badge bg-sale text-white shadow-soft">
              {product.discount}% OFF
            </span>
          )}
          {lastOne && product.inStock !== false && (
            <span className="badge bg-primary text-white shadow-soft">¡Última unidad!</span>
          )}
          {product.freeShipping && (
            <span className="badge bg-accent text-primary shadow-soft">
              <TruckIcon className="h-3.5 w-3.5" /> Envío gratis
            </span>
          )}
          {product.isNew && !product.discount && (
            <span className="badge bg-primary text-white shadow-soft">Nuevo</span>
          )}
        </div>

        <FavoriteButton id={product.id} className="absolute right-2.5 top-2.5 z-10 h-9 w-9" />

        <Link
          href={`/producto/${product.slug}/`}
          className="block bg-page-soft"
          aria-label={product.name}
        >
          {product.image ? (
            <SmartImg
              ref={imgRef}
              src={product.image}
              alt={product.name}
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 260px"
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : undefined}
              decoding="async"
              className="aspect-square w-full object-cover transition-transform duration-500 ease-enter group-hover:scale-[1.06] motion-reduce:transition-none"
            />
          ) : (
            <ProductVisual
              shape={shape}
              brandLabel={
                product.brand ? product.brand.split(" ")[0].toUpperCase().slice(0, 7) : undefined
              }
              className="aspect-square w-full transition-transform duration-500 group-hover:scale-[1.06]"
            />
          )}
        </Link>
      </div>

      {/* Contenido */}
      <div className="flex flex-1 flex-col p-3.5">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
          {brandName(product.brand)}
        </p>
        <h3 className="mt-0.5 line-clamp-2 min-h-[2.75em] text-sm font-semibold leading-snug text-ink">
          <Link href={`/producto/${product.slug}/`} className="hover:text-primary">
            {product.name}
          </Link>
        </h3>

        {/* Precios */}
        <div className="mt-2 flex min-h-[1.75rem] flex-wrap items-end gap-x-2">
          <span className="font-display text-xl font-black leading-none text-primary">
            {formatPrice(product.price)}
          </span>
          {product.oldPrice && (
            <span className="mb-0.5 text-xs text-muted line-through sm:text-sm">
              {formatPrice(product.oldPrice)}
            </span>
          )}
        </div>
        <p className="mt-1.5 inline-flex w-fit items-center rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-bold text-green-700">
          Con transferencia: {formatPrice(product.basePrice ?? transferPrice(product.price))}
        </p>
        {/* Selector de variante: píldora redondeada. Reserva el mismo alto en
            todas las tarjetas (tengan o no variantes) para que nada "salte". */}
        <div className="mt-3 min-h-[2.5rem]">
          {hasFlavors && (
            <VariantSelect
              value={flavor}
              options={product.flavors}
              disabledOptions={(product.variants ?? [])
                .filter((v) => v.qty != null && v.qty <= 0)
                .map((v) => v.name)}
              onChange={setFlavor}
              label={`Variante de ${product.name}`}
            />
          )}
          {comboComps.map(({ comp }) => (
            <div key={comp.name} className="mb-1.5 last:mb-0">
              {comboComps.length > 1 && (
                <p className="mb-0.5 truncate text-[10px] font-semibold text-muted">{comp.name}</p>
              )}
              <VariantSelect
                value={choices[comp.name] ?? ""}
                options={comp.flavors}
                disabledOptions={comp.flavors.filter((f) => !availableVariants(comp).includes(f))}
                onChange={(v) => setChoices((c) => ({ ...c, [comp.name]: v }))}
                label={`${comp.name} de ${product.name}`}
              />
            </div>
          ))}
        </div>

        {/* Al pie: «Comprar» lleva directo a pagar y el carrito chico solo lo
            agrega (se ven distintos para no confundirlos). Agotado: aviso por WhatsApp. */}
        <div className="mt-auto pt-3">
          {agotado ? (
            <a
              href={whatsappLink(`¡Hola! Avisenme cuando vuelva a haber stock de ${product.name}.`)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Sin stock: avisame cuando vuelva ${product.name}`}
              className="btn btn-md w-full whitespace-nowrap bg-page-soft text-sm font-bold text-primary hover:bg-accent-soft"
            >
              Sin stock · Avisame
            </a>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  // Si ya estaba en el carrito no lo suma de nuevo: va a pagar con lo que había.
                  addItem(product, { ...cartOpts(false), keep: true });
                  router.push("/checkout/");
                }}
                className="btn btn-secondary btn-md min-w-0 flex-1 whitespace-nowrap"
              >
                Comprar
              </button>
              <button
                type="button"
                onClick={() => {
                  flyToCart(imgRef.current); // solo visual; addItem es el de siempre
                  addItem(product, cartOpts());
                }}
                aria-label={`Agregar ${product.name} al carrito`}
                title="Agregar al carrito"
                className="btn btn-primary btn-md shrink-0 px-3"
              >
                <CartIcon className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
