"use client";

import Link from "next/link";
import { useProducts } from "@/context/ProductsContext";
import { PageBanner } from "@/components/PageBanner";
import { ArrowRightIcon, StoreIcon } from "@/components/Icons";
import { SeoFooter } from "@/components/SeoFooter";
import { BrandsSkeleton, EmptyState } from "@/components/Estados";
import { sePuedeVender } from "@/lib/stock";

export default function MarcasPage() {
  const { brands, products, loading } = useProducts();

  return (
    <>
      <PageBanner
        title="Marcas de suplementos"
        subtitle="Marcas de suplementos líderes, con productos 100% originales."
        crumbs={[{ label: "Marcas" }]}
      />

      <section className="container-page py-10">
        {loading && brands.length === 0 ? (
          <BrandsSkeleton />
        ) : brands.length === 0 ? (
          <EmptyState
            icon={<StoreIcon className="h-7 w-7" />}
            title="Todavía no hay marcas cargadas"
            text="Aparecen automáticamente al cargar productos."
            action={{ label: "Ver productos", href: "/productos" }}
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {brands.map((b) => {
              const count = products.filter(
                (p) => p.brand.toLowerCase() === b.slug && sePuedeVender(p),
              ).length;
              const label = b.name.split(" ")[0].toUpperCase().slice(0, 8);
              return (
                <Link
                  key={b.slug}
                  href={`/productos?marca=${encodeURIComponent(b.slug)}`}
                  className="group flex flex-col items-center justify-center gap-3 rounded-xl border border-line bg-white p-8 text-center shadow-card transition-[transform,border-color,box-shadow] duration-200 ease-enter hover:-translate-y-1 hover:border-accent hover:shadow-card-hover"
                >
                  <span className="font-display text-2xl font-black tracking-tight text-primary transition-colors group-hover:text-primary">
                    {label}
                  </span>
                  <span className="text-sm font-semibold text-ink">{b.name}</span>
                  <span className="text-xs text-muted">{count} productos</span>
                  <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary opacity-0 transition-opacity group-hover:opacity-100">
                    Ver productos <ArrowRightIcon className="h-3.5 w-3.5" />
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>
      <SeoFooter
        title="Marcas de suplementos deportivos 100% originales"
        text="Trabajamos con distribuidores oficiales de cada marca. Pagando por transferencia tenés 10% de descuento, y hacemos envíos a CABA, GBA y al interior del país por Vía Cargo."
      />
    </>
  );
}
