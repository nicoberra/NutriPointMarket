"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Product } from "@/lib/types";
import { brandName } from "@/data/brands";
import { categoryMap } from "@/data/categories";
import { formatPrice } from "@/lib/format";
import { PROMO_DESTACADOS, transferPrice, whatsappLink } from "@/lib/config";
import { ENVIO_GRATIS_DESDE } from "@/lib/envios";
import { usePromoDestacados } from "@/lib/promo";
import { useCart } from "@/context/CartContext";
import { useProducts } from "@/context/ProductsContext";
import { availableVariants, cajasDisponibles, comboComponents, comboStockMax, comoCaja, vendePorCaja } from "@/lib/stock";
import { flyToCart } from "@/lib/motion";
import { ProductVisual } from "./ProductVisual";
import { Rating } from "./Rating";
import { QuantitySelector } from "./QuantitySelector";
import { FavoriteButton } from "./FavoriteButton";
import { SmartImg } from "@/components/SmartImg";
import { CalculadorEnvio } from "./CalculadorEnvio";
import {
  CartIcon,
  ShieldIcon,
  TruckIcon,
  CardIcon,
  PercentIcon,
  WhatsappIcon,
  ChevronDownIcon,
} from "./Icons";

export function ProductDetail({ product: initial }: { product: Product }) {
  const router = useRouter();
  const { addItem } = useCart();
  // live: hasta que no llegan los datos en vivo, no se muestran cantidades
  // exactas ("Quedan 3"): el snapshot o el caché pueden ser de otro día.
  const { getBySlug, products: allProducts, live } = useProducts();
  // Usa la versión en vivo de la planilla si está disponible; si no, el respaldo.
  const product = getBySlug(initial.slug) ?? initial;
  const shape = categoryMap[product.category]?.shape ?? "tub";

  // Combos: el cliente elige la variante de cada producto que la tenga (solo
  // se ofrecen las que tienen stock) y el stock del combo sale de esa elección.
  const isCombo = !!product.combo?.length;
  const comboTodos = comboComponents(product, allProducts);
  // Renglones con sabor fijo (se muestran como "incluye"); los demás con variantes, los elige el cliente.
  const comboFijos = comboTodos.filter(({ v }) => !!v);
  const comboComps = comboTodos.filter(({ comp, v }) => !v && comp.flavors.length > 0);
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      comboComps.map(({ comp }) => [
        comp.name,
        availableVariants(comp)[0] ?? comp.flavors[0] ?? "",
      ]),
    ),
  );
  const comboMax = isCombo ? comboStockMax(product, allProducts, choices) : null;

  const variantQty = (name: string): number | null => {
    const v = product.variants?.find((x) => x.name === name);
    return v ? v.qty : null;
  };
  const [flavor, setFlavor] = useState(() => {
    const avail = product.flavors.find((f) => {
      const q = variantQty(f);
      return q == null || q > 0;
    });
    return avail ?? product.flavors[0] ?? "";
  });
  // El sabor inicial sale del snapshot; cuando llegan los datos en vivo, si ese
  // sabor quedó agotado se pasa al primero con stock (si no, la ficha mostraba
  // "Sin stock" aunque hubiera otros sabores). Lo mismo con la elección del combo.
  useEffect(() => {
    const q = variantQty(flavor);
    if (q !== null && q <= 0) {
      const alt = product.flavors.find((f) => {
        const x = variantQty(f);
        return x == null || x > 0;
      });
      if (alt) setFlavor(alt);
    }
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
  const [presentation, setPresentation] = useState(product.presentations?.[0] ?? "");
  const [qty, setQty] = useState(1);
  const [activeThumb, setActiveThumb] = useState(0);

  // Por unidad o por caja cerrada (si el producto tiene precio de caja).
  const porCaja = vendePorCaja(product);
  const [modo, setModo] = useState<"unidad" | "caja">("unidad");
  const cajas = porCaja ? cajasDisponibles(product, flavor) : 0;
  const enCaja = porCaja && modo === "caja";
  const shown = enCaja ? comoCaja(product) : product;

  const selQty = variantQty(flavor);
  const soldOut =
    product.inStock === false ||
    (enCaja ? cajas <= 0 : selQty !== null && selQty <= 0) ||
    (comboMax !== null && comboMax <= 0);
  // Máximo que se puede comprar: en combos, según las variantes elegidas; si
  // no, el stock de la variante elegida o el total del producto. Sin
  // seguimiento → 99.
  const maxQty = enCaja
    ? Math.max(1, Math.min(cajas, 99))
    : comboMax !== null
      ? Math.max(1, comboMax)
      : selQty !== null
        ? Math.max(1, selQty)
        : (product.stockQty ?? 0) > 0
          ? (product.stockQty as number)
          : 99;

  // Sin cajas cerradas de esta variante: vuelve a "Unidad". Y la cantidad no se pasa.
  useEffect(() => {
    if (enCaja && cajas <= 0) setModo("unidad");
    else if (enCaja) setQty((cur) => Math.min(Math.max(1, cur), Math.max(1, cajas)));
  }, [enCaja, cajas]);

  // Al cambiar la elección del combo, no pasarse del stock disponible.
  useEffect(() => {
    if (comboMax !== null) setQty((cur) => Math.min(Math.max(1, cur), Math.max(1, comboMax)));
  }, [comboMax]);

  // Galería: por defecto las fotos principales; al elegir una variante con
  // fotos, se muestran las de esa variante.
  const variantPhotos = product.variantImages?.[flavor] ?? [];
  const displayPhotos = variantPhotos.length ? variantPhotos : product.images ?? [];
  const mainImage = displayPhotos[activeThumb] ?? product.image;
  const promo = usePromoDestacados();

  // Al cambiar de variante, volver a la primera foto y ajustar la cantidad al
  // stock de esa variante (para no pasarse).
  useEffect(() => {
    setActiveThumb(0);
    const q = variantQty(flavor);
    const m = q !== null ? q : (product.stockQty ?? 0) > 0 ? (product.stockQty as number) : 99;
    setQty((cur) => Math.min(Math.max(1, cur), Math.max(1, m)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flavor]);

  // Variaciones de color para simular una galería (placeholder)
  const gallery = ["rgb(var(--color-accent))", "rgb(var(--color-secondary))", "rgb(var(--color-primary-soft))"];

  const add = (openDrawer?: boolean, replace?: boolean) =>
    addItem(product, {
      replace,
      flavor: flavor || undefined,
      presentation: presentation || undefined,
      quantity: qty,
      comboChoices: comboComps.length ? choices : undefined,
      openDrawer: openDrawer !== false,
      box: enCaja,
    });

  // "Comprar ahora": directo al checkout, sin abrir el cajón del carrito.
  const buyNow = () => {
    add(false, true);
    router.push("/checkout/");
  };

  // Combos con stock que incluyen este producto. El ahorro sale de los precios
  // reales: lo que cuestan sus productos por separado menos el precio del combo
  // (solo se muestra si es positivo; nunca se inventa un descuento).
  const combosConEste = isCombo
    ? []
    : allProducts
        .filter(
          (c) =>
            c.slug !== product.slug &&
            c.inStock !== false &&
            c.price > 0 &&
            !!c.combo?.some((r) => r.n === product.name),
        )
        .map((c) => {
          const comps = comboComponents(c, allProducts);
          const separado =
            comps.length === c.combo!.length ? comps.reduce((s, { comp, q }) => s + comp.price * q, 0) : 0;
          return { c, ahorro: separado > c.price ? separado - c.price : 0 };
        })
        .sort((a, b) => b.ahorro - a.ahorro)
        .slice(0, 3);

  // Barra fija de compra en el celular: aparece cuando los botones principales
  // salen de la pantalla.
  const ctaRef = useRef<HTMLDivElement>(null);
  const [ctaVisible, setCtaVisible] = useState(true);
  useEffect(() => {
    const el = ctaRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setCtaVisible(e.isIntersecting || e.boundingClientRect.top > 0));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const consulta = whatsappLink(
    `Hola Suple Market, quería consultar por ${product.name}${flavor ? ` (${flavor})` : ""}.`,
  );

  return (
    <div className="container-page py-8">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-12">
        {/* Galería */}
        <div>
          <div className="relative mx-auto w-full max-w-[440px] overflow-hidden rounded-2xl border border-line bg-page-soft lg:max-w-[500px]">
            <div className="absolute left-4 top-4 z-10 flex flex-col gap-1.5">
              {promo && product.featured && (
                <span className="badge bg-accent text-primary">⚡ {PROMO_DESTACADOS.nombre}</span>
              )}
              {product.discount > 0 && (
                <span className="badge bg-sale text-white">{product.discount}% OFF</span>
              )}
            </div>
            <FavoriteButton id={product.id} className="absolute right-4 top-4 z-10 h-11 w-11" />
            {mainImage ? (
              <SmartImg
                data-detail-image
                src={mainImage}
                sizes="(max-width: 1024px) 100vw, 560px"
                fetchPriority="high"
                alt={product.name}
                decoding="async"
                className="aspect-square w-full object-cover"
              />
            ) : (
              <ProductVisual
                shape={shape}
                brandLabel={
                  product.brand ? product.brand.split(" ")[0].toUpperCase().slice(0, 7) : undefined
                }
                accent={gallery[activeThumb % gallery.length]}
                className="aspect-square w-full"
              />
            )}
          </div>
          {displayPhotos.length > 1 && (
            <div className="mt-3 flex flex-wrap justify-center gap-3">
              {displayPhotos.map((src, i) => (
                <button
                  key={src}
                  onClick={() => setActiveThumb(i)}
                  aria-label={`Foto ${i + 1}`}
                  className={`overflow-hidden rounded-lg border-2 transition-colors ${
                    activeThumb === i ? "border-accent" : "border-line"
                  }`}
                >
                  <SmartImg src={src} alt="" sizes="80px" decoding="async" className="h-20 w-20 bg-page-soft object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Info */}
        <div>
          <p className="text-sm font-bold uppercase tracking-wide text-muted">
            {brandName(product.brand)}
          </p>
          <h1 className="mt-1 font-display text-2xl font-extrabold leading-tight text-primary sm:text-3xl">
            {product.name}
          </h1>
          {promo && product.featured && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-primary">
              ⚡ Promo {PROMO_DESTACADOS.nombre}
            </p>
          )}
          {product.reviews > 0 && (
            <div className="mt-2.5">
              <Rating value={product.rating} reviews={product.reviews} size="md" />
            </div>
          )}

          {/* Precio */}
          <div className="mt-5 rounded-xl border border-line bg-white p-5">
            <div className="flex flex-wrap items-end gap-3">
              <span className="font-display text-3xl font-black text-primary">
                {formatPrice(shown.price)}
              </span>
              {enCaja && (
                <span className="mb-1.5 text-sm font-semibold text-muted">la caja x{product.unitsPerBox}</span>
              )}
              {shown.oldPrice && (
                <span className="mb-1 text-lg text-muted line-through">
                  {formatPrice(shown.oldPrice)}
                </span>
              )}
              {shown.discount > 0 && (
                <span className="mb-1 rounded-md bg-accent-soft px-2 py-0.5 text-sm font-bold text-primary">
                  Ahorrás {shown.discount}%
                </span>
              )}
            </div>
            <p className="mt-1.5 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
              <PercentIcon className="h-4.5 w-4.5" /> Con transferencia:{" "}
              <b>{formatPrice(shown.basePrice ?? transferPrice(shown.price))}</b> (10% de descuento)
            </p>
            {enCaja && (
              <p className="mt-1 text-xs text-muted">
                {formatPrice(Math.round((shown.basePrice ?? 0) / (product.unitsPerBox ?? 1)))} por unidad con transferencia
              </p>
            )}
            {product.freeShipping && (
              <p className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                <TruckIcon className="h-4.5 w-4.5" /> Envío gratis
              </p>
            )}
          </div>

          {/* Selectores */}
          <div className="mt-5 space-y-4">
            {product.flavors.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-bold text-ink">
                  Variante: <span className="font-normal text-muted">{flavor}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {product.flavors.map((f) => {
                    const q = variantQty(f);
                    const out = q !== null && q <= 0;
                    return (
                      <button
                        key={f}
                        onClick={() => !out && setFlavor(f)}
                        disabled={out}
                        className={`rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                          out
                            ? "cursor-not-allowed border-line bg-page-soft text-muted line-through opacity-50"
                            : flavor === f
                              ? "border-accent bg-accent-soft text-primary"
                              : "border-line bg-white text-muted hover:border-accent"
                        }`}
                      >
                        {f}
                        {out ? " · sin stock" : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Unidad suelta o caja cerrada */}
            {porCaja && (
              <div>
                <p className="mb-2 text-sm font-bold text-ink">
                  Comprar por: <span className="font-normal text-muted">{enCaja ? `Caja x${product.unitsPerBox}` : "Unidad"}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {(["unidad", "caja"] as const).map((m) => {
                    const out = m === "caja" && cajas <= 0;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => !out && setModo(m)}
                        disabled={out}
                        aria-pressed={modo === m}
                        className={`rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                          out
                            ? "cursor-not-allowed border-line bg-page-soft text-muted line-through opacity-50"
                            : modo === m
                              ? "border-accent bg-accent-soft text-primary"
                              : "border-line bg-white text-muted hover:border-accent"
                        }`}
                      >
                        {m === "unidad" ? "Unidad" : `Caja x${product.unitsPerBox}`}
                        {out ? " · sin cajas cerradas" : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Combo: renglones con sabor fijo */}
            {comboFijos.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-bold text-ink">Incluye:</p>
                <ul className="flex flex-wrap gap-2">
                  {comboFijos.map(({ comp, q, v }, i) => (
                    <li key={i} className="rounded-full border border-accent bg-accent-soft px-4 py-2 text-sm font-medium text-primary">
                      {q} × {comp.name} · <b>{v}</b>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Combo: elegir la variante de cada producto que la tenga */}
            {comboComps.map(({ comp, q }) => {
              const avail = availableVariants(comp);
              return (
                <div key={comp.name}>
                  <p className="mb-2 text-sm font-bold text-ink">
                    {comp.name}
                    {q > 1 ? ` ×${q}` : ""}:{" "}
                    <span className="font-normal text-muted">
                      {choices[comp.name] || "elegí una opción"}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {comp.flavors.map((f) => {
                      const out = !avail.includes(f);
                      const sel = choices[comp.name] === f;
                      return (
                        <button
                          key={f}
                          type="button"
                          onClick={() => !out && setChoices((c) => ({ ...c, [comp.name]: f }))}
                          disabled={out}
                          className={`rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                            out
                              ? "cursor-not-allowed border-line bg-page-soft text-muted line-through opacity-50"
                              : sel
                                ? "border-accent bg-accent-soft text-primary"
                                : "border-line bg-white text-muted hover:border-accent"
                          }`}
                        >
                          {f}
                          {out ? " · sin stock" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {product.presentations && product.presentations.length > 1 && (
              <div>
                <p className="mb-2 text-sm font-bold text-ink">
                  Presentación:{" "}
                  <span className="font-normal text-muted">{presentation}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {product.presentations.map((pres) => (
                    <button
                      key={pres}
                      onClick={() => setPresentation(pres)}
                      className={`rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                        presentation === pres
                          ? "border-accent bg-accent-soft text-primary"
                          : "border-line bg-white text-muted hover:border-accent"
                      }`}
                    >
                      {pres}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Cantidad + acciones */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <QuantitySelector value={qty} onChange={setQty} max={maxQty} />
            <span
              className={`text-xs font-bold ${
                soldOut || (live && maxQty === 1) ? "text-sale" : "text-primary"
              }`}
            >
              {soldOut
                ? "Sin stock"
                : !live
                  ? "En stock"
                : enCaja
                  ? cajas >= 99
                    ? "En stock"
                    : cajas === 1
                      ? "¡Última caja cerrada!"
                      : `Quedan ${cajas} cajas cerradas`
                : maxQty === 1
                  ? "¡Última unidad!"
                  : comboMax !== null
                  ? comboMax < 99
                    ? `Quedan ${comboMax}`
                    : "En stock"
                  : selQty !== null
                    ? `Quedan ${selQty}`
                    : "En stock"}
            </span>
          </div>

          <div ref={ctaRef} className="mt-4 grid gap-3 sm:grid-cols-2">
            <button
              onClick={() => {
                flyToCart(document.querySelector("[data-detail-image]"));
                add();
              }}
              disabled={soldOut}
              className="btn btn-primary btn-lg"
            >
              <CartIcon className="h-5 w-5" />
              {soldOut ? "Sin stock" : "Agregar al carrito"}
            </button>
            {soldOut ? (
              // Agotado: en vez de un botón muerto, pedir el aviso por WhatsApp.
              <a
                href={whatsappLink(
                  `¡Hola! Avisenme cuando vuelva a haber stock de ${product.name}${flavor ? ` (${flavor})` : ""}.`,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-lg"
              >
                Avisame cuando vuelva
              </a>
            ) : (
              <button onClick={buyNow} className="btn btn-secondary btn-lg">
                Comprar ahora
              </button>
            )}
          </div>

          {/* Medios de pago, a la vista antes de decidir */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-muted">
            <span className="rounded-md border border-line bg-white px-2.5 py-1 font-semibold text-primary">
              Transferencia −10%
            </span>
            <span className="rounded-md border border-line bg-white px-2.5 py-1 font-semibold text-ink">
              Mercado Pago
            </span>
            <span>Débito, crédito o dinero en cuenta</span>
          </div>

          {/* Costo de envío antes del checkout (mismas zonas y precios) */}
          {!product.freeShipping && <CalculadorEnvio subtotal={shown.price * qty} />}

          {/* Consulta directa por este producto */}
          <a
            href={consulta}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 flex items-center gap-3 rounded-xl border border-line bg-white p-3 text-sm transition-colors hover:border-[#25D366]"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#25D366] text-white">
              <WhatsappIcon className="h-5 w-5" />
            </span>
            <span>
              <b className="block text-ink">¿Dudas con este producto?</b>
              <span className="text-muted">Escribinos por WhatsApp y te asesoramos.</span>
            </span>
          </a>

          {/* Combos que lo incluyen: ahorro calculado con precios reales */}
          {combosConEste.length > 0 && (
            <div className="mt-6">
              <p className="mb-2 text-sm font-bold text-ink">Llevalo en combo</p>
              <ul className="space-y-2">
                {combosConEste.map(({ c, ahorro }) => (
                  <li key={c.slug}>
                    <Link
                      href={`/producto/${c.slug}/`}
                      className="flex items-center gap-3 rounded-xl border border-line bg-white p-2.5 transition-colors hover:border-accent"
                    >
                      {c.image || c.images?.[0] ? (
                        <SmartImg
                          src={c.images?.[0] ?? c.image}
                          alt=""
                          sizes="64px"
                          loading="lazy"
                          decoding="async"
                          className="h-16 w-16 shrink-0 rounded-lg object-cover"
                        />
                      ) : null}
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-semibold text-ink">{c.name}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm">
                          <b className="text-primary">{formatPrice(c.price)}</b>
                          {ahorro > 0 && (
                            <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-bold text-primary">
                              Ahorrás {formatPrice(ahorro)}
                            </span>
                          )}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Info de confianza */}
          <ul className="mt-6 grid grid-cols-2 gap-3 rounded-xl border border-line bg-page-soft p-4 text-xs text-muted">
            <li className="flex items-center gap-2">
              <ShieldIcon className="h-5 w-5 text-primary" /> Producto original
            </li>
            <li className="flex items-center gap-2">
              <PercentIcon className="h-5 w-5 text-primary" /> 10% de descuento por transferencia
            </li>
            <li className="flex items-center gap-2">
              <CardIcon className="h-5 w-5 text-primary" /> Pago seguro
            </li>
            <li className="flex items-center gap-2">
              <WhatsappIcon className="h-5 w-5 text-primary" /> Coordinás por WhatsApp
            </li>
            <li className="col-span-2 flex items-center gap-2 font-semibold text-ink">
              <TruckIcon className="h-5 w-5 text-primary" /> Envío gratis en CABA y GBA desde $120.000
            </li>
          </ul>
        </div>
      </div>

      {/* Tabs / Accordion */}
      <ProductTabs product={product} />

      {/* Barra fija de compra (solo celular, cuando los botones quedan fuera de la pantalla).
          A la derecha deja lugar al botón flotante de WhatsApp. */}
      <div
        aria-hidden={ctaVisible}
        className={`fixed inset-x-0 bottom-0 z-[70] border-t border-line bg-white/95 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pl-[calc(1rem+env(safe-area-inset-left))] pr-[88px] pt-3 shadow-drawer backdrop-blur transition-[transform,opacity] duration-300 ease-enter motion-reduce:transition-none lg:hidden ${
          ctaVisible ? "pointer-events-none translate-y-full opacity-0" : "translate-y-0 opacity-100"
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-muted">{product.name}</p>
            <p className="font-display text-lg font-black leading-tight text-primary">{formatPrice(shown.price)}</p>
          </div>
          {soldOut ? (
            <button disabled tabIndex={-1} className="btn btn-primary btn-md shrink-0">
              Sin stock
            </button>
          ) : (
            <>
              <button
                onClick={() => add()}
                tabIndex={ctaVisible ? -1 : 0}
                aria-label="Agregar al carrito"
                className="btn btn-primary btn-md shrink-0 px-3"
              >
                <CartIcon className="h-5 w-5" />
              </button>
              <button onClick={buyNow} tabIndex={ctaVisible ? -1 : 0} className="btn btn-secondary btn-md shrink-0">
                Comprar
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------- Tabs (desktop) / Accordion (mobile) ------------- */

function ProductTabs({ product }: { product: Product }) {
  // Solo se muestran las secciones que tengan contenido (cargadas desde el CRM).
  const tabs = [
    ...(product.description
      ? [
          {
            id: "descripcion",
            label: "Descripción",
            content: <p className="whitespace-pre-line">{product.description}</p>,
          },
        ]
      : []),
    ...(product.usage
      ? [
          {
            id: "uso",
            label: "Modo de uso",
            content: <p className="whitespace-pre-line">{product.usage}</p>,
          },
        ]
      : []),
    ...(product.nutrition
      ? [
          {
            id: "nutricional",
            label: "Información nutricional",
            content: <p className="whitespace-pre-line">{product.nutrition}</p>,
          },
        ]
      : []),
    ...(product.ingredients
      ? [
          {
            id: "ingredientes",
            label: "Ingredientes",
            content: <p className="whitespace-pre-line">{product.ingredients}</p>,
          },
        ]
      : []),
    {
      id: "faq",
      label: "Preguntas frecuentes",
      content: (
        <ul className="space-y-3">
          <li>
            <p className="font-semibold text-ink">¿Los productos son originales?</p>
            <p>Sí, trabajamos solo con distribuidores oficiales.</p>
          </li>
          <li>
            <p className="font-semibold text-ink">¿Cómo lo recibo?</p>
            <p>Coordinamos la entrega o el envío por WhatsApp según tu zona.</p>
          </li>
          <li>
            <p className="font-semibold text-ink">¿Cómo puedo pagar?</p>
            <p>
              Con transferencia bancaria tenés 10% de descuento. También podés pagar con Mercado Pago (débito,
              crédito o dinero en cuenta).
            </p>
          </li>
          <li>
            <p className="font-semibold text-ink">¿El envío es gratis?</p>
            <p>Sí, en CABA y GBA en compras desde {formatPrice(ENVIO_GRATIS_DESDE)}.</p>
          </li>
        </ul>
      ),
    },
  ];

  const [active, setActive] = useState(tabs[0].id);
  const [open, setOpen] = useState<string | null>(tabs[0].id);

  return (
    <div className="mt-12">
      <h2 className="mb-3 font-display text-lg font-bold text-primary">Sobre {product.name}</h2>
      {/* Desktop: tabs */}
      <div className="hidden lg:block">
        <div className="flex flex-wrap gap-1 border-b border-line">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setActive(t.id)}
              className={`-mb-px border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${
                active === t.id
                  ? "border-accent text-primary"
                  : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="prose-sm max-w-none py-6 text-sm leading-relaxed text-muted">
          {tabs.find((t) => t.id === active)?.content}
        </div>
      </div>

      {/* Mobile: accordion */}
      <div className="divide-y divide-line rounded-xl border border-line lg:hidden">
        {tabs.map((t) => {
          const isOpen = open === t.id;
          return (
            <div key={t.id}>
              <button
                onClick={() => setOpen(isOpen ? null : t.id)}
                className="flex w-full items-center justify-between px-4 py-4 text-left"
              >
                <span className="text-sm font-bold text-ink">{t.label}</span>
                <ChevronDownIcon
                  className={`h-5 w-5 text-muted transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
              </button>
              {isOpen && (
                <div className="px-4 pb-4 text-sm leading-relaxed text-muted">
                  {t.content}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
