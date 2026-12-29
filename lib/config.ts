/* ============================================================================
   CONFIGURACIÓN GLOBAL DE NUTRIPOINTMARKET
   ----------------------------------------------------------------------------
   Datos de contacto, WhatsApp, mensajes y navegación. TODO acá es placeholder
   y está pensado para reemplazarse fácilmente cuando existan datos reales.
   ============================================================================ */

/**
 * Prefijo para assets estáticos (imágenes del logo, etc.).
 * Con dominio propio el sitio vive en la raíz "/", así que no lleva prefijo.
 * Debe coincidir con `basePath` de next.config.mjs (hoy vacío).
 */
export const ASSET_PREFIX = "";

/**
 * Mascota navideña: del 1/12 al 26/12 la web usa la mascota disfrazada
 * (logo con reno, muñequito con suéter y changuito con luces). Se decide al
 * hacer el build (ver next.config.mjs), así servidor y navegador coinciden.
 * Para forzarla o apagarla: variable NAVIDAD=1 / NAVIDAD=0 en Vercel.
 */
export const NAVIDAD = process.env.NEXT_PUBLIC_NAVIDAD === "1";
export const MASCOTA = {
  logo: `${ASSET_PREFIX}/${NAVIDAD ? "logo-navidad" : "logo"}.png`,
  personaje: `${ASSET_PREFIX}/${NAVIDAD ? "personaje-navidad" : "personaje"}.png`,
  carrito: `${ASSET_PREFIX}/${NAVIDAD ? "carrito-navidad" : "carrito"}.png`,
};

export const SITE = {
  name: "Suple Market",
  /** Se resalta esta palabra en el logotipo tipográfico */
  nameHighlight: "Market",
  tagline: "Suplementos deportivos, nutrición y rendimiento.",
  description:
    "Proteínas, creatinas, vitaminas, aminoácidos y suplementos deportivos. Suple Market.",
  email: "suplemarketargentina@gmail.com",
  phone: "+54 9 11 5164-0472",
  address: "Buenos Aires, Argentina", // placeholder
  instagram: "https://www.instagram.com/suplemarket.ar/",
};

/**
 * Nutricionista recomendada (sección en la home).
 * Datos reales cargados; la foto está en public/nutri.jpg.
 */
export const NUTRI = {
  name: "Jesica Cuevas",
  title: "Licenciada en Nutrición",
  license: "M.N. 12233",
  photo: "/nutri.jpg",
  whatsapp: "5491137978217",
  instagram: "https://www.instagram.com/nutricionista.cj/",
  bio: "Planes 100% personalizados según tu objetivo: rendimiento, descenso de grasa o aumento muscular. Evaluación antropométrica y seguimiento. Trabaja con deportistas y clubes. Atiende en Castelar.",
  tags: [
    "Nutrición deportiva (mejora del rendimiento)",
    "Antropometría: descenso de grasa y/o aumento muscular",
    "Plant-based, celiaquía, SIBO, IMO",
    "Nutrición clínica, cambio de hábitos y antiinflamatoria",
    "Planificación de competencias",
    "Nutrición hormonal: SOP, menopausia, endometriosis, hipotiroidismo",
  ],
  /** Formación (solo la orientada al deporte, según su CV). */
  training: [
    "Antropometrista ISAK nivel 2 (Francis Holway)",
    "Posgrado en Deportes Específicos (Francis Holway)",
    "Posgrado en Suplementación (Suplementando ConCiencia)",
    "Posgrado Plant-Based con orientación deportiva (ULP)",
    "Curso Internacional de Nutrición Hormonal (Vive Sano)",
    "Actualización en Microbiota (AADYND)",
  ],
  message: "¡Hola Jesica! Vengo de Suple Market y quiero hacer una consulta de nutrición. ¿Cómo coordinamos un turno?",
};

/**
 * Datos para pagos por TRANSFERENCIA. Reemplazá por los reales (te los muestra
 * la web al cliente cuando elige transferencia).
 */
export const TRANSFER = {
  alias: "suple.market", // ← alias (se puede cambiar cuando quieras)
  cvu: "0000168300000014412189", // CVU/CBU
  titular: "Nicolas Thiago Berra", // titular de la cuenta
  banco: "", // ← opcional: banco / billetera (Mercado Pago, Ualá, etc.)
};

/**
 * URL de la API (Google Apps Script) que lee/escribe la planilla de Google Sheets.
 * Es la "base de datos" de NutriPointMarket. Se lee desde la web con JSONP.
 * Si redeployás con URL nueva, cambiala acá.
 */
export const SHEETS_API_URL =
  "https://script.google.com/macros/s/AKfycbxLxwZdBzKzo3lUH5XDI6-0l-c1Lv7b4bTiqBNsqxEIfeQdC3bvdGm95910jjp_o86atw/exec";

/** Número real de WhatsApp (formato internacional sin +) */
export const WHATSAPP_NUMBER = "5491151640472";
export const WHATSAPP_MESSAGE = "Hola Suple Market, quería consultar por…";

export function whatsappLink(message: string = WHATSAPP_MESSAGE): string {
  // api.whatsapp.com directo: el atajo wa.me redirige y en el camino cambia los emojis por «�».
  return `https://api.whatsapp.com/send?phone=${WHATSAPP_NUMBER}&text=${encodeURIComponent(message)}`;
}

/** Mensajes de la barra promocional superior (rotan en mobile) */
export const PROMO_MESSAGES = [
  "✅ Productos 100% originales",
  "🚚 Envío gratis en CABA y GBA desde $120.000",
  "💰 10% de descuento pagando por transferencia",
  "🏦 Aceptamos transferencia bancaria y Mercado Pago",
];

/** Beneficios de la franja de confianza */
export const TRUST_ITEMS = [
  {
    icon: "shield",
    title: "Productos originales",
    text: "Trabajamos solo con distribuidores oficiales.",
  },
  {
    icon: "percent",
    title: "Descuento por transferencia",
    text: "10% de descuento pagando por transferencia.",
  },
  {
    icon: "card",
    title: "Pago seguro",
    text: "Transferencia bancaria y Mercado Pago.",
  },
  {
    icon: "truck",
    title: "Envío gratis desde $120.000",
    text: "En CABA y GBA, en compras desde $120.000.",
  },
  {
    icon: "whatsapp",
    title: "Coordinás por WhatsApp",
    text: "Te asesoramos y coordinamos la entrega.",
  },
];

/** Navegación principal. `children` genera submenús (dropdown en desktop). */
export interface NavItem {
  label: string;
  href: string;
  children?: { label: string; href: string }[];
  highlight?: boolean;
}

export const NAV: NavItem[] = [
  { label: "Inicio", href: "/" },
  {
    label: "Productos",
    href: "/productos",
    children: [
      { label: "Ver todo", href: "/productos" },
      { label: "Más vendidos", href: "/productos?orden=mas-vendidos" },
      { label: "Novedades", href: "/productos?orden=novedades" },
      { label: "Destacados", href: "/productos?orden=destacados" },
    ],
  },
  { label: "Marcas", href: "/marcas" },
  { label: "Proteínas", href: "/productos?categoria=proteinas" },
  { label: "Creatinas", href: "/productos?categoria=creatinas" },
  { label: "Pre entrenos", href: "/productos?categoria=pre-entreno" },
  {
    label: "Nutrientes",
    href: "/productos",
    children: [
      { label: "Aminoácidos", href: "/productos?categoria=aminoacidos" },
      { label: "Vitaminas", href: "/productos?categoria=vitaminas" },
      { label: "Minerales", href: "/productos?categoria=minerales" },
      { label: "Colágeno", href: "/productos?categoria=colageno" },
    ],
  },
  { label: "Barras y snacks", href: "/productos?categoria=barras-snacks" },
  { label: "Combos", href: "/productos?categoria=combos" },
  { label: "Ofertas", href: "/ofertas", highlight: true },
  { label: "Contacto", href: "/contacto" },
];

/** Enlaces del footer */
export const FOOTER_HELP = [
  { label: "Cómo comprar", href: "/contacto#como-comprar" },
  { label: "Envíos", href: "/contacto#envios" },
  { label: "Medios de pago", href: "/contacto#pagos" },
  { label: "Cambios y devoluciones", href: "/contacto#devoluciones" },
  { label: "Preguntas frecuentes", href: "/contacto#faq" },
];

export const FOOTER_NAV = [
  { label: "Inicio", href: "/" },
  { label: "Productos", href: "/productos" },
  { label: "Marcas", href: "/marcas" },
  { label: "Ofertas", href: "/ofertas" },
  { label: "Contacto", href: "/contacto" },
];

/** Enlaces legales (placeholders requeridos en Argentina) */
export const FOOTER_LEGAL = [
  { label: "Términos y condiciones", href: "/terminos/" },
  { label: "Política de privacidad", href: "/terminos/#privacidad" },
  { label: "Botón de arrepentimiento", href: "/arrepentimiento/" },
  { label: "Defensa de las y los consumidores", href: "https://www.argentina.gob.ar/produccion/defensadelconsumidor/formulario" },
];

/** Descuento pagando por transferencia (10%). Se muestra el precio final en cada producto. */
export const TRANSFER_DISCOUNT = 0.1;
export function transferPrice(price: number): number {
  return Math.round(price * (1 - TRANSFER_DISCOUNT));
}

/**
 * Precio PUBLICADO en la web a partir del precio con transferencia (el que se
 * carga en el CRM): se le suma el margen para absorber el 10% de descuento
 * (base / 0,9, redondeado a $100). Pagando por transferencia se vuelve al base.
 */
export function listPrice(base: number): number {
  if (!base || base <= 0) return 0;
  return Math.round(base / (1 - TRANSFER_DISCOUNT) / 100) * 100;
}

/* ----------------------------- Promo Cyber Week ----------------------------- */
/**
 * Mientras la promo está activa, los productos destacados se muestran en la
 * tienda con la etiqueta "Cyber Week" (tarjetas, ficha y carrusel de la home).
 * Pasada la fecha, la etiqueta desaparece sola y los destacados siguen normales.
 * Para otra promo alcanza con cambiar el nombre y la fecha de fin.
 */
export const PROMO_DESTACADOS = {
  nombre: "Cyber Week",
  /** Último momento de la promo (hora argentina). */
  hasta: "2026-11-08T23:59:59-03:00",
} as const;

/** ¿La promo de destacados está vigente en este momento? */
export function promoDestacadosActiva(ahora: number = Date.now()): boolean {
  return ahora <= new Date(PROMO_DESTACADOS.hasta).getTime();
}

/**
 * Microsoft Clarity (grabaciones y mapas de calor de la TIENDA, gratis). Es el ID
 * del proyecto en clarity.microsoft.com (no es secreto). Vacío = no se carga.
 * Nunca se carga en el CRM y en las páginas con datos de clientes se enmascara todo.
 */
export const CLARITY_ID = "";
