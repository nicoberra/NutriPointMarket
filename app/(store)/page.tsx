import { Hero } from "@/components/Hero";
import { TrustStrip } from "@/components/TrustStrip";
import { CategoryCarousel } from "@/components/CategoryCarousel";
import { MASCOTA } from "@/lib/config";
import { HomeCarousel } from "@/components/HomeCarousel";
import { PromoBannerRow } from "@/components/PromoBanner";
import { Newsletter } from "@/components/Newsletter";
import { NutriRecomendada } from "@/components/NutriRecomendada";
import { ObjetivosHome } from "@/components/ObjetivosHome";
import { SmartImg } from "@/components/SmartImg";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { absolute: "Suplementos deportivos en Argentina | Suple Market" },
  description:
    "Suplementos deportivos en Argentina: proteína whey, creatina, combos y pancakes proteicos 100% originales. 10% off por transferencia. ¡Comprá online!",
  alternates: { canonical: "/" },
};

export default function HomePage() {
  return (
    <>
      {/* Fondo decorativo compartido: arranca desde las categorías y baja al hero */}
      <div className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="absolute -right-24 top-0 h-[28rem] w-[28rem] rounded-full bg-accent/25 blur-3xl" />
          <div className="absolute -bottom-24 left-1/4 h-80 w-80 rounded-full bg-secondary/30 blur-3xl" />
        </div>
        {/* En celular: logo compacto → propuesta y botones → categorías, para que en la
            primera pantalla se vea qué vendemos y cómo comprar (antes el logo ocupaba casi todo).
            En compu el orden sigue siendo categorías → hero con el logo a la derecha. */}
        <div className="relative flex flex-col">
          <div className="order-1 flex justify-center px-4 pt-4 lg:hidden">
            <SmartImg
              src={MASCOTA.logo}
              alt="Suple Market"
              sizes="200px"
              fetchPriority="high"
              decoding="async"
              className="w-full max-w-[200px] object-contain"
            />
          </div>
          <div className="order-3 lg:order-2">
            <CategoryCarousel />
          </div>
          <div className="order-2 lg:order-3">
            <Hero />
          </div>
        </div>
      </div>

      <TrustStrip />

      <HomeCarousel kind="onSale" />

      {/* Atajos por objetivo (masa muscular, fuerza, snacks, regalos, bienestar) */}
      <ObjetivosHome />

      <PromoBannerRow />

      <NutriRecomendada />

      <HomeCarousel kind="bestSellers" />

      <Newsletter />
    </>
  );
}
