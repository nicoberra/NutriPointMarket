/** @type {import('next').NextConfig} */

// Con dominio propio (nutripointmarket.com.ar vía Cloudflare) el sitio se sirve
// en la raíz "/", así que NO usamos basePath. Si algún día volvés a publicar en
// https://<usuario>.github.io/<REPO>/ sin dominio, poné REPO = "NutriPointMarket".
const REPO = "";
const isProd = process.env.NODE_ENV === "production";

// Mascota navideña: activa del 1/12 al 26/12 (hora de Argentina), según la fecha
// del build. NAVIDAD=1 o NAVIDAD=0 en las variables de Vercel la fuerza.
function esNavidad() {
  if (process.env.NAVIDAD === "1" || process.env.NAVIDAD === "0") return process.env.NAVIDAD === "1";
  const hoy = new Date(Date.now() - 3 * 3600 * 1000); // UTC-3
  const mes = hoy.getUTCMonth() + 1;
  const dia = hoy.getUTCDate();
  return mes === 12 && dia <= 26; // el 27/12 vuelve la mascota normal
}

const nextConfig = {
  reactStrictMode: true,

  env: {
    NEXT_PUBLIC_NAVIDAD: esNavidad() ? "1" : "0",
  },

  // Exporta el sitio como HTML/CSS/JS estático (carpeta "out/") para GitHub Pages.
  output: "export",

  // En producción, servir bajo /NutriPointMarket. En desarrollo (npm run dev) queda en la raíz.
  basePath: isProd && REPO ? `/${REPO}` : "",
  assetPrefix: isProd && REPO ? `/${REPO}/` : "",

  // GitHub Pages sirve mejor con URLs terminadas en "/".
  trailingSlash: true,

  // Sin optimizador de imágenes (no hay servidor Node en GitHub Pages).
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
