"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SITE } from "@/lib/config";
import { useAuth } from "@/context/AuthContext";
import { useCategories } from "@/context/CategoriesContext";
import { Logo } from "./Logo";
import { SearchBar } from "./SearchBar";
import { ChevronDownIcon, CloseIcon, InstagramIcon, UserIcon } from "./Icons";
import { categoryHref } from "@/lib/seo";

const SIMPLE = [
  { label: "Marcas", href: "/marcas" },
  { label: "Combos", href: "/categoria/combos/" },
  { label: "Ofertas", href: "/ofertas", highlight: true },
  { label: "Contacto", href: "/contacto" },
  { label: "Nutricionista", href: "/#nutricionista" },
];

export function MobileMenu({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { categories } = useCategories();
  const [prodOpen, setProdOpen] = useState(false);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-[60] bg-black/50 transition-opacity duration-300 lg:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        aria-hidden
      />

      <div
        className={`fixed left-0 top-0 z-[70] flex h-full w-[86%] max-w-sm flex-col bg-white shadow-drawer transition-transform duration-[420ms] ease-drawer motion-reduce:transition-none lg:hidden ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="Menú"
      >
        <div className="flex items-center justify-between border-b border-line bg-primary px-4 py-3">
          <Logo variant="dark" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar menú"
            className="grid h-11 w-11 place-items-center rounded-full text-white/90 hover:bg-white/10"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-line p-4">
          <SearchBar onNavigate={onClose} />
        </div>

        <nav className="flex-1 overflow-y-auto p-2" aria-label="Navegación mobile">
          <ul>
            {/* Productos (desplegable con categorías) */}
            <li
              style={{ transitionDelay: open ? "110ms" : "0ms" }}
              className={`border-b border-line/60 transition-[transform,opacity] duration-300 ease-enter motion-reduce:transition-none ${
                open ? "translate-x-0 opacity-100" : "-translate-x-4 opacity-0"
              }`}
            >
              <div className="flex items-center">
                <Link
                  href="/productos"
                  onClick={onClose}
                  className="flex-1 px-3 py-3 text-[15px] font-semibold text-ink"
                >
                  Productos
                </Link>
                <button
                  type="button"
                  aria-label="Desplegar Productos"
                  onClick={() => setProdOpen((v) => !v)}
                  className="grid h-11 w-11 place-items-center text-muted"
                >
                  <ChevronDownIcon
                    className={`h-5 w-5 transition-transform ${prodOpen ? "rotate-180" : ""}`}
                  />
                </button>
              </div>
              {prodOpen && (
                <ul className="pb-2 pl-3">
                  {categories.map((c) => (
                    <li key={c.slug}>
                      <Link
                        href={categoryHref(c.slug)}
                        onClick={onClose}
                        className="block rounded-md px-3 py-2 text-sm text-muted hover:bg-page-soft hover:text-primary"
                      >
                        {c.name}
                      </Link>
                    </li>
                  ))}
                  <li>
                    <Link
                      href="/productos"
                      onClick={onClose}
                      className="block rounded-md px-3 py-2 text-sm font-semibold text-primary hover:bg-page-soft"
                    >
                      Ver todos los productos
                    </Link>
                  </li>
                </ul>
              )}
            </li>

            {SIMPLE.map((item, i) => (
              <li
                key={item.label}
                style={{ transitionDelay: open ? `${150 + i * 40}ms` : "0ms" }}
                className={`border-b border-line/60 transition-[transform,opacity] duration-300 ease-enter last:border-0 motion-reduce:transition-none ${
                  open ? "translate-x-0 opacity-100" : "-translate-x-4 opacity-0"
                }`}
              >
                <Link
                  href={item.href}
                  onClick={onClose}
                  className={`block px-3 py-3 text-[15px] font-semibold ${
                    item.highlight ? "text-primary" : "text-ink"
                  }`}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="border-t border-line p-4">
          <Link href="/cuenta" onClick={onClose} className="btn btn-outline btn-md w-full">
            <UserIcon className="h-4.5 w-4.5" />
            {user ? `Hola, ${user.name.split(" ")[0]}` : "Mi cuenta"}
          </Link>
          {/* Instagram: en celu no entra en el header, va acá */}
          <a
            href={SITE.instagram}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-md mt-2 w-full bg-[linear-gradient(45deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888)] font-bold text-white"
          >
            <InstagramIcon className="h-4.5 w-4.5" />
            Seguinos en Instagram
          </a>
          <p className="mt-3 text-center text-xs text-muted">{SITE.tagline}</p>
        </div>
      </div>
    </>
  );
}
