"use client";

import Link from "next/link";
import { useCategories } from "@/context/CategoriesContext";
import { categoryHref } from "@/lib/seo";
import { SmartImg } from "@/components/SmartImg";

/**
 * «Comprá según tu objetivo»: atajos por lo que la persona quiere lograr, no
 * por el nombre del producto. Cada objetivo apunta a una categoría real (la
 * primera que exista de su lista); si ninguna existe, el objetivo no se muestra.
 */
const OBJETIVOS = [
  { titulo: "Ganar músculo", texto: "Proteína para llegar a tu meta del día", slugs: ["proteinas"] },
  { titulo: "Fuerza y rendimiento", texto: "Creatina para rendir más en cada serie", slugs: ["creatina"] },
  { titulo: "Comer rico y proteico", texto: "Pancakes, cookies y snacks", slugs: ["granger", "pancakes-proteicos", "barritas"] },
  { titulo: "Para regalar", texto: "Combos armados con ahorro", slugs: ["combos"] },
  { titulo: "Bienestar", texto: "Vitaminas y minerales", slugs: ["vitaminas"] },
];

export function ObjetivosHome() {
  const { categories } = useCategories();
  const items = OBJETIVOS.map((o) => {
    const cat = o.slugs.map((s) => categories.find((c) => c.slug === s)).find(Boolean);
    return cat ? { ...o, cat } : null;
  }).filter((x): x is NonNullable<typeof x> => x !== null);
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="objetivos-titulo" className="container-page py-8 sm:py-10">
      <h2 id="objetivos-titulo" className="font-display text-2xl font-black text-primary sm:text-3xl">
        Comprá según tu objetivo
      </h2>
      <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {items.map(({ titulo, texto, cat }, i) => {
          // En el celu (2 columnas) el último, si queda solo, ocupa el ancho y va en fila.
          const ancho = items.length % 2 === 1 && i === items.length - 1;
          return (
          <li key={titulo} className={ancho ? "col-span-2 sm:col-span-1" : ""}>
            <Link
              href={categoryHref(cat.slug)}
              className={`group flex h-full gap-3 rounded-2xl border border-line bg-white p-3 transition-[border-color,transform] duration-200 hover:-translate-y-0.5 hover:border-accent active:scale-[0.98] motion-reduce:transform-none sm:flex-col sm:items-start ${
                ancho ? "items-center" : "flex-col items-start"
              }`}
            >
              {cat.image && (
                <SmartImg
                  src={cat.image}
                  alt=""
                  sizes="(max-width: 640px) 45vw, 200px"
                  loading="lazy"
                  decoding="async"
                  className={`shrink-0 rounded-xl object-cover sm:h-24 sm:w-full ${ancho ? "h-14 w-14" : "h-24 w-full"}`}
                />
              )}
              <span className="min-w-0">
                <b className="block text-sm font-bold leading-tight text-ink group-hover:text-primary sm:text-base">{titulo}</b>
                <span className="mt-0.5 block text-xs leading-snug text-muted">{texto}</span>
              </span>
            </Link>
          </li>
          );
        })}
      </ul>
    </section>
  );
}
