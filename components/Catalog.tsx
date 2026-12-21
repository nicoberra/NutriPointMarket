"use client";

import { useMemo, useState, useEffect, useLayoutEffect, useRef } from "react";
import type { Flip as FlipPlugin } from "gsap/Flip";
import { gsap, MOTION_REDUCE } from "@/lib/gsap";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { useProducts } from "@/context/ProductsContext";
import { categories } from "@/data/categories";
import { brandName } from "@/data/brands";
import { categoriasDe } from "@/lib/categorias";
import type { CategorySlug } from "@/lib/types";
import { formatPrice } from "@/lib/format";
import { ProductCard } from "./ProductCard";
import { ProductSkeleton } from "./ProductSkeleton";
import { FilterIcon, CloseIcon, SearchIcon, PercentIcon } from "./Icons";
import { EmptyState } from "@/components/Estados";
import { sePuedeVender } from "@/lib/stock";

type SortKey = "destacados" | "mas-vendidos" | "novedades" | "precio-asc" | "precio-desc";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "destacados", label: "Destacados" },
  { key: "mas-vendidos", label: "Más vendidos" },
  { key: "novedades", label: "Novedades" },
  { key: "precio-asc", label: "Menor precio" },
  { key: "precio-desc", label: "Mayor precio" },
];

/** Tope del filtro de precio si no hay productos cargados. */
const PRICE_FALLBACK = 80000;
const ceil5k = (n: number) => Math.ceil(n / 5000) * 5000;

export function Catalog({
  onlyOffers = false,
  initialCategory,
}: {
  onlyOffers?: boolean;
  /** Categoría fija de la página (/categoria/<slug>/) si la URL no trae ?categoria= */
  initialCategory?: string;
}) {
  const catsFromUrl = (sp: URLSearchParams | { get(k: string): string | null }) => {
    const raw = sp.get("categoria");
    if (raw) return raw.split(",").filter(Boolean) as CategorySlug[];
    return initialCategory ? [initialCategory as CategorySlug] : [];
  };
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { products: ALL, brands, loading } = useProducts();

  // El tope del precio se calcula con el producto más caro: así ningún
  // producto queda escondido por defecto (antes había un tope fijo de $80.000
  // y los más caros no aparecían en "Todos los productos").
  const PRICE_MAX = useMemo(() => {
    const m = Math.max(0, ...ALL.map((p) => p.price));
    return m > 0 ? ceil5k(m) : PRICE_FALLBACK;
  }, [ALL]);

  // "?marca=star" (menú) debe matchear la marca completa ("star nutricion").
  const resolveBrand = (s: string) =>
    brands.find((b) => b.slug === s || b.slug.startsWith(s + " "))?.slug ?? s;

  const [search, setSearch] = useState(searchParams.get("buscar") ?? "");
  const [selectedCats, setSelectedCats] = useState<CategorySlug[]>(catsFromUrl(searchParams));
  const [selectedBrands, setSelectedBrands] = useState<string[]>(
    (searchParams.get("marca")?.split(",").filter(Boolean) ?? []).map(resolveBrand),
  );
  // null = el usuario no tocó el precio → se usa el tope (ve todo).
  const [userMax, setUserMax] = useState<number | null>(null);
  const maxPrice = userMax == null ? PRICE_MAX : Math.min(userMax, PRICE_MAX);
  const [sort, setSort] = useState<SortKey>(
    (searchParams.get("orden") as SortKey) || "destacados",
  );
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Sincronizar cuando cambian los parámetros de la URL (navegación desde menú)
  useEffect(() => {
    setSearch(searchParams.get("buscar") ?? "");
    setSelectedCats(catsFromUrl(searchParams));
    setSelectedBrands(
      (searchParams.get("marca")?.split(",").filter(Boolean) ?? []).map(resolveBrand),
    );
    const orden = searchParams.get("orden") as SortKey;
    if (orden) setSort(orden);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, brands]);

  // Persistir orden en la URL (para poder compartir/volver)
  useEffect(() => {
    const params = new URLSearchParams(Array.from(searchParams.entries()));
    if (sort && sort !== "destacados") params.set("orden", sort);
    else params.delete("orden");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort]);

  const toggleCat = (slug: CategorySlug) =>
    setSelectedCats((prev) =>
      prev.includes(slug) ? prev.filter((c) => c !== slug) : [...prev, slug],
    );

  const toggleBrand = (slug: string) =>
    setSelectedBrands((prev) =>
      prev.includes(slug) ? prev.filter((b) => b !== slug) : [...prev, slug],
    );

  const clearFilters = () => {
    setSelectedCats([]);
    setSelectedBrands([]);
    setUserMax(null);
    setSearch("");
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = ALL.filter((p) => {
      if (!sePuedeVender(p)) return false; // sin stock no se muestra
      if (onlyOffers && p.discount <= 0) return false;
      if (selectedCats.length && !categoriasDe(p).some((c) => selectedCats.includes(c))) return false;
      if (selectedBrands.length && !selectedBrands.includes(p.brand.toLowerCase()))
        return false;
      if (p.price > maxPrice) return false;
      if (q) {
        const hay = `${p.name} ${brandName(p.brand)} ${categoriasDe(p).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      switch (sort) {
        case "precio-asc":
          return a.price - b.price;
        case "precio-desc":
          return b.price - a.price;
        case "mas-vendidos":
          return Number(b.bestSeller) - Number(a.bestSeller) || b.reviews - a.reviews;
        case "novedades":
          return Number(b.isNew ?? false) - Number(a.isNew ?? false);
        default:
          return Number(b.featured) - Number(a.featured) || b.rating - a.rating;
      }
    });

    return list;
  }, [ALL, search, selectedCats, selectedBrands, maxPrice, sort, onlyOffers]);

  // Flip: al cambiar filtros/orden, las tarjetas se reacomodan animadas.
  // Se captura el estado ANTES de que React pinte el nuevo orden (en render,
  // leyendo el DOM todavía viejo) y se anima en el layout effect.
  const gridRef = useRef<HTMLDivElement>(null);
  const flipKey = filtered.map((p) => p.id).join("|");
  const lastFlipKey = useRef(flipKey);
  const flipState = useRef<ReturnType<typeof FlipPlugin.getState> | null>(null);
  // Flip se descarga recién en el catálogo (no suma peso al resto de la tienda).
  // Hasta que llega, los filtros funcionan igual, solo que sin el reacomodo animado.
  const flipRef = useRef<typeof FlipPlugin | null>(null);
  useEffect(() => {
    import("gsap/Flip").then(({ Flip }) => {
      gsap.registerPlugin(Flip);
      flipRef.current = Flip;
    });
  }, []);
  const Flip = flipRef.current;
  if (
    typeof window !== "undefined" &&
    Flip &&
    gridRef.current &&
    lastFlipKey.current !== flipKey &&
    !window.matchMedia(MOTION_REDUCE).matches
  ) {
    flipState.current = Flip.getState(Array.from(gridRef.current.children));
  }
  lastFlipKey.current = flipKey;
  useLayoutEffect(() => {
    const state = flipState.current;
    flipState.current = null;
    if (!state || !gridRef.current || !flipRef.current) return;
    flipRef.current.from(state, {
      duration: 0.45,
      ease: "power2.inOut",
      stagger: 0.015,
      onEnter: (els) =>
        gsap.fromTo(els, { autoAlpha: 0, scale: 0.92 }, { autoAlpha: 1, scale: 1, duration: 0.35, clearProps: "transform,opacity,visibility" }),
    });
  }, [flipKey]);

  const activeCount =
    selectedCats.length + selectedBrands.length + (maxPrice < PRICE_MAX ? 1 : 0);
  void userMax;

  const FiltersPanel = (
    <div className="space-y-6">
      <h2 className="sr-only">Filtros</h2>
      {/* Buscar dentro */}
      <div>
        <label className="mb-2 block text-sm font-bold text-ink">Buscar</label>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Nombre o marca"
            className="input h-10 pl-9"
          />
        </div>
      </div>

      {/* Categorías */}
      <div>
        <h3 className="mb-2.5 text-sm font-bold text-ink">Categorías</h3>
        <ul className="space-y-1.5">
          {categories.map((c) => (
            <li key={c.slug}>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted hover:text-ink">
                <input
                  type="checkbox"
                  checked={selectedCats.includes(c.slug)}
                  onChange={() => toggleCat(c.slug)}
                  className="h-4 w-4 rounded border-line accent-[rgb(var(--color-accent))]"
                />
                {c.name}
              </label>
            </li>
          ))}
        </ul>
      </div>

      {/* Marcas */}
      <div>
        <h3 className="mb-2.5 text-sm font-bold text-ink">Marcas</h3>
        <ul className="space-y-1.5">
          {brands.map((b) => (
            <li key={b.slug}>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted hover:text-ink">
                <input
                  type="checkbox"
                  checked={selectedBrands.includes(b.slug)}
                  onChange={() => toggleBrand(b.slug)}
                  className="h-4 w-4 rounded border-line accent-[rgb(var(--color-accent))]"
                />
                {b.name}
              </label>
            </li>
          ))}
        </ul>
      </div>

      {/* Precio */}
      <div>
        <h3 className="mb-2.5 text-sm font-bold text-ink">Precio máximo</h3>
        <input
          type="range"
          aria-label="Precio máximo"
          min={5000}
          max={PRICE_MAX}
          step={1000}
          value={maxPrice}
          onChange={(e) => setUserMax(Number(e.target.value))}
          className="w-full accent-[rgb(var(--color-accent))]"
        />
        <p className="mt-1 text-sm text-muted">
          Hasta <span className="font-semibold text-ink">{formatPrice(maxPrice)}</span>
        </p>
      </div>

      {activeCount > 0 && (
        <button onClick={clearFilters} className="btn btn-ghost btn-sm w-full border border-line">
          Limpiar filtros ({activeCount})
        </button>
      )}
    </div>
  );

  return (
    <div className="container-page py-8">
      <div className="lg:grid lg:grid-cols-[260px_1fr] lg:gap-8">
        {/* Sidebar desktop */}
        <aside className="hidden lg:block">
          <div className="sticky top-40 rounded-xl border border-line bg-white p-5">
            {FiltersPanel}
          </div>
        </aside>

        {/* Resultados */}
        <div>
          {/* Barra superior: contador + orden + botón filtros mobile */}
          <div className="mb-5 flex items-center justify-between gap-3">
            <p className="text-sm text-muted">
              <span className="font-bold text-ink">{filtered.length}</span> productos
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setDrawerOpen(true)}
                className="btn btn-outline btn-sm lg:hidden"
              >
                <FilterIcon className="h-4 w-4" />
                Filtros
                {activeCount > 0 && (
                  <span className="ml-0.5 grid h-5 w-5 place-items-center rounded-full bg-accent text-[10px] font-bold text-primary">
                    {activeCount}
                  </span>
                )}
              </button>
              <label className="flex items-center gap-2 text-sm">
                <span className="hidden text-muted sm:inline">Ordenar:</span>
                <select
                  aria-label="Ordenar productos"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                  className="input h-10 w-auto min-w-0 max-w-[9.5rem] cursor-pointer pr-8 text-sm sm:max-w-none"
                >
                  {SORTS.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {filtered.length === 0 && loading && ALL.length === 0 ? (
            <div
              className="grid grid-cols-2 gap-3 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 xl:grid-cols-4"
              aria-busy="true"
            >
              {Array.from({ length: 8 }).map((_, i) => (
                <ProductSkeleton key={i} />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            onlyOffers && !search.trim() && !selectedCats.length && !selectedBrands.length ? (
              <EmptyState
                icon={<PercentIcon className="h-7 w-7" />}
                title="Por ahora no hay ofertas"
                text="Cuando haya descuentos los vas a ver acá. Mientras tanto, pagando por transferencia tenés 10% off."
                action={{ label: "Ver todos los productos", href: "/productos" }}
              />
            ) : (
              <EmptyState
                icon={<SearchIcon className="h-7 w-7" />}
                title="No encontramos productos"
                text="Probá ajustando los filtros o la búsqueda."
                action={{ label: "Limpiar filtros", onClick: clearFilters }}
              />
            )
          ) : (
            <>
            <h2 className="sr-only">Productos</h2>
            <div
              ref={gridRef}
              className="grid grid-cols-2 gap-3 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 xl:grid-cols-4"
            >
              {filtered.map((p, i) => (
                <ProductCard key={p.id} product={p} priority={i < 2} />
              ))}
            </div>
            </>
          )}
        </div>
      </div>

      {/* Drawer de filtros (mobile) */}
      <div
        onClick={() => setDrawerOpen(false)}
        className={`fixed inset-0 z-[80] bg-black/50 transition-opacity lg:hidden ${
          drawerOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        aria-hidden
      />
      <div
        className={`fixed left-0 top-0 z-[90] flex h-full w-[85%] max-w-xs flex-col bg-white shadow-drawer transition-transform lg:hidden ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="Filtros"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-display text-lg font-bold text-primary">Filtros</h2>
          <button
            onClick={() => setDrawerOpen(false)}
            aria-label="Cerrar filtros"
            className="grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-page-soft"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{FiltersPanel}</div>
        <div className="border-t border-line p-4">
          <button onClick={() => setDrawerOpen(false)} className="btn btn-primary btn-md w-full">
            Ver {filtered.length} productos
          </button>
        </div>
      </div>
    </div>
  );
}
