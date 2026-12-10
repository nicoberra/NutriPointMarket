import type { Product, CartItem } from "./types";
import { listPrice } from "./config";

/** ¿Se vende también por caja cerrada? (tiene unidades por caja y precio de la caja). */
export function vendePorCaja(p: Product): boolean {
  return !p.combo?.length && (p.unitsPerBox ?? 0) > 1 && (p.boxBasePrice ?? 0) > 0;
}

/** El mismo producto con el precio de la caja (así el carrito y el checkout suman bien). */
export function comoCaja(p: Product): Product {
  const base = p.boxBasePrice ?? 0;
  return { ...p, price: listPrice(base), basePrice: base, oldPrice: undefined, baseOldPrice: undefined, discount: 0 };
}

/**
 * Cajas cerradas disponibles: unidades ÷ unidades por caja, para abajo. Si se
 * vendió una unidad suelta, esa caja quedó abierta y ya no cuenta.
 * Sin seguimiento de stock → 99.
 */
export function cajasDisponibles(p: Product, flavor?: string): number {
  const porCaja = p.unitsPerBox ?? 0;
  if (porCaja < 2) return 0;
  const v = p.variants?.find((x) => x.name === flavor);
  // Sabor sin cantidad propia: manda el total del producto (antes ofrecía 99 cajas).
  const unidades = v && v.qty != null ? v.qty : (p.stockQty ?? 0) > 0 ? (p.stockQty as number) : null;
  if (unidades == null) return p.inStock === false ? 0 : 99;
  return Math.floor(Math.max(0, unidades) / porCaja);
}

/**
 * Máximo que se puede comprar de un producto (según la variante elegida):
 * el stock de esa variante, o el stock total del producto. Sin seguimiento → 99.
 */
export function stockMax(product: Product, flavor?: string): number {
  const v = product.variants?.find((x) => x.name === flavor);
  if (v && v.qty != null) return Math.max(1, v.qty);
  return (product.stockQty ?? 0) > 0 ? (product.stockQty as number) : 99;
}

/** Variantes de un producto que tienen stock (sin seguimiento = disponible). */
export function availableVariants(p: Product): string[] {
  if (!p.variants?.length) return [];
  return p.variants.filter((v) => v.qty == null || v.qty > 0).map((v) => v.name);
}

/** Sabores del producto que se pueden vender (los que tienen stock o no llevan seguimiento). */
export function saboresConStock(p: Product): string[] {
  return p.flavors.filter((fl) => {
    const v = p.variants?.find((x) => x.name === fl);
    return !v || v.qty == null || v.qty > 0;
  });
}

/** ¿Se puede agregar a un pedido? Sin stock del producto, o con todos los sabores agotados, no. */
export function sePuedeVender(p: Product): boolean {
  if (p.inStock === false) return false;
  return p.flavors.length === 0 || saboresConStock(p).length > 0;
}

/**
 * Productos que componen un combo (resueltos contra el catálogo) y cuántos de
 * cada uno. `v` = sabor fijo de ese renglón (ej. "1 Keto Chocolate + 1 Keto
 * Vainilla"); sin `v`, el cliente lo elige al comprar.
 */
export function comboComponents(
  product: Product,
  all: Product[],
): { comp: Product; q: number; v?: string }[] {
  if (!product.combo?.length) return [];
  const byName = new Map(all.map((p) => [p.name, p]));
  const out: { comp: Product; q: number; v?: string }[] = [];
  for (const c of product.combo) {
    const comp = byName.get(c.n);
    if (comp) out.push({ comp, q: Number(c.q) || 1, ...(c.v ? { v: c.v } : {}) });
  }
  return out;
}

/** ¿El combo tiene algún producto con variantes sin sabor fijo? (el cliente debe elegir). */
export function comboNeedsChoice(product: Product, all: Product[]): boolean {
  return comboComponents(product, all).some(({ comp, v }) => !v && comp.flavors.length > 0);
}

/**
 * Cuántos combos se pueden comprar con las variantes elegidas: el menor stock
 * (dividido por la cantidad que lleva el combo) manda. Sin seguimiento → 99.
 */
export function comboStockMax(
  product: Product,
  all: Product[],
  choices: Record<string, string>,
): number {
  const comps = comboComponents(product, all);
  if (!comps.length) return stockMax(product);
  let max = Infinity;
  for (const { comp, q, v: fijo } of comps) {
    if (comp.inStock === false) return 0;
    const v = comp.variants?.find((x) => x.name === (fijo ?? choices[comp.name]));
    if (v) {
      if (v.qty == null) continue; // variante sin seguimiento: no limita
      if (v.qty <= 0) return 0;
      max = Math.min(max, Math.floor(v.qty / q));
    } else {
      const s = comp.stockQty ?? 0;
      if (s > 0) max = Math.min(max, Math.floor(s / q));
    }
  }
  return Number.isFinite(max) ? max : 99;
}

/** Máximo comprable de un ítem del carrito (combo con elección o producto normal). */
export function itemMax(item: CartItem, all: Product[]): number {
  if (item.comboChoices) return Math.max(1, comboStockMax(item.product, all, item.comboChoices));
  if (item.box) return Math.max(1, cajasDisponibles(item.product, item.flavor));
  return stockMax(item.product, item.flavor);
}

/** Foto principal de cada producto del combo (sin repetir). */
export function fotosDeComponentes(product: Product, all: Product[]): string[] {
  const out: string[] = [];
  for (const { comp } of comboComponents(product, all)) {
    const f = comp.image || comp.images?.[0];
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

/**
 * Tienda: la galería de cada combo suma la foto de cada producto que lo arma,
 * después de las fotos propias del combo (si no tiene propias, usa esas).
 */
export function conFotosDeCombos(products: Product[]): Product[] {
  return products.map((p) => {
    if (!p.combo?.length) return p;
    const extra = fotosDeComponentes(p, products).filter((f) => !p.images.includes(f));
    if (!extra.length) return p;
    const images = [...p.images, ...extra];
    return { ...p, images, image: p.image || images[0] };
  });
}

/**
 * Para los combos, calcula cuántos se pueden armar según el stock de cada
 * producto que lo compone (el menor manda). Si un componente no tiene
 * seguimiento de stock, no limita.
 */
export function applyComboStock(products: Product[]): Product[] {
  const byName = new Map(products.map((p) => [p.name, p]));
  return products.map((p) => {
    if (!p.combo || !p.combo.length) return p;
    let max = Infinity;
    for (const c of p.combo) {
      const comp = byName.get(c.n);
      if (!comp || comp.inStock === false) {
        max = 0;
        break;
      }
      // Sabor fijo: manda el stock de esa variante (si tiene seguimiento).
      const fija = c.v ? comp.variants?.find((x) => x.name === c.v) : undefined;
      if (fija && fija.qty != null) {
        if (fija.qty <= 0) { max = 0; break; }
        if (c.q > 0) max = Math.min(max, Math.floor(fija.qty / c.q));
        continue;
      }
      const s = comp.stockQty ?? 0;
      if (s > 0 && c.q > 0) max = Math.min(max, Math.floor(s / c.q));
    }
    if (Number.isFinite(max)) return { ...p, stockQty: max, inStock: max > 0 };
    return p; // componentes sin seguimiento → combo disponible
  });
}
