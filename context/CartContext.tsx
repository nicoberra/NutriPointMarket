"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import type { CartItem, Product } from "@/lib/types";
import { cajasDisponibles, comboStockMax, comoCaja, itemMax, saboresConStock, vendePorCaja } from "@/lib/stock";
import { useProducts } from "@/context/ProductsContext";

/* ------------------------------- Estado --------------------------------- */

interface CartState {
  items: CartItem[];
  favorites: string[]; // ids de productos
}

type Action =
  | { type: "ADD"; item: CartItem; replace?: boolean; keep?: boolean; max?: number }
  | { type: "SET_ITEMS"; items: CartItem[] }
  | { type: "REMOVE"; key: string }
  | { type: "SET_QTY"; key: string; quantity: number }
  | { type: "CLEAR" }
  | { type: "TOGGLE_FAV"; id: string }
  | { type: "HYDRATE"; state: CartState };

function reducer(state: CartState, action: Action): CartState {
  switch (action.type) {
    case "ADD": {
      const existing = state.items.find((i) => i.key === action.item.key);
      const tope = (q: number) => Math.max(1, Math.min(q, action.max ?? Infinity));
      // "Comprar" desde la tarjeta con el producto ya en el carrito: queda como estaba.
      if (existing && action.keep) return { ...state, items: state.items.map((i) => (i.key === action.item.key ? { ...i, product: action.item.product } : i)) };
      if (existing) {
        // Se guarda el producto NUEVO (precio y stock de hoy), no el que quedó en
        // el carrito. "Comprar ahora" fija la cantidad en vez de sumarla.
        return {
          ...state,
          items: state.items.map((i) =>
            i.key === action.item.key
              ? { ...i, product: action.item.product, quantity: tope(action.replace ? action.item.quantity : i.quantity + action.item.quantity) }
              : i,
          ),
        };
      }
      return { ...state, items: [...state.items, { ...action.item, quantity: tope(action.item.quantity) }] };
    }
    case "SET_ITEMS":
      return { ...state, items: action.items };
    case "REMOVE":
      return { ...state, items: state.items.filter((i) => i.key !== action.key) };
    case "SET_QTY":
      return {
        ...state,
        items: state.items
          .map((i) =>
            i.key === action.key
              ? { ...i, quantity: Math.max(1, action.quantity) }
              : i,
          )
          .filter((i) => i.quantity > 0),
      };
    case "CLEAR":
      return { ...state, items: [] };
    case "TOGGLE_FAV":
      return {
        ...state,
        favorites: state.favorites.includes(action.id)
          ? state.favorites.filter((f) => f !== action.id)
          : [...state.favorites, action.id],
      };
    case "HYDRATE":
      return action.state;
    default:
      return state;
  }
}

/* ------------------------------- Contexto ------------------------------- */

interface CartContextValue {
  items: CartItem[];
  favorites: string[];
  count: number;
  subtotal: number;
  isOpen: boolean;
  openCart: () => void;
  closeCart: () => void;
  addItem: (
    product: Product,
    opts?: {
      flavor?: string;
      presentation?: string;
      quantity?: number;
      /** Combos: variante elegida por producto (nombre → variante). */
      comboChoices?: Record<string, string>;
      /** false = no abrir el cajón del carrito (ej. "Comprar" va directo al checkout). */
      openDrawer?: boolean;
      /** Caja cerrada (se cobra el precio de la caja y descuenta todas sus unidades). */
      box?: boolean;
      /** "Comprar ahora": la cantidad queda la elegida (no se suma a lo que ya había). */
      replace?: boolean;
      /** Si ya está en el carrito, no suma (va directo a pagar con lo que había). */
      keep?: boolean;
    },
  ) => void;
  removeItem: (key: string) => void;
  setQuantity: (key: string, quantity: number) => void;
  clear: () => void;
  toggleFavorite: (id: string) => void;
  isFavorite: (id: string) => boolean;
  toast: string | null;
  showToast: (message: string) => void;
}

const CartContext = createContext<CartContextValue | null>(null);

const STORAGE_KEY = "npm-cart-v1";

export function CartProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { items: [], favorites: [] });
  const [isOpen, setIsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const { products: live, live: enVivo } = useProducts();

  // Cargar desde localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CartState;
        if (parsed && Array.isArray(parsed.items)) {
          dispatch({ type: "HYDRATE", state: parsed });
        }
      }
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, []);

  // Persistir
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state, hydrated]);

  // Cuando llegan los datos en vivo, el carrito guardado se pone al día: precio
  // de hoy, sabores agotados o productos que ya no están se quitan y las
  // cantidades se ajustan al stock. Antes el carrito quedaba "congelado" y el
  // pago se rechazaba ("los precios se actualizaron") aunque se recargara.
  useEffect(() => {
    if (!hydrated || !enVivo || !state.items.length) return;
    const byId = new Map(live.map((p) => [p.id, p]));
    const quitados: string[] = [];
    let cambio = false;
    const items: CartItem[] = [];
    for (const it of state.items) {
      const p = byId.get(it.product.id);
      const nombre = it.product.name + (it.flavor ? ` (${it.flavor})` : "");
      if (!p || p.inStock === false) { quitados.push(nombre); cambio = true; continue; }
      if (it.box && !vendePorCaja(p)) { quitados.push(nombre); cambio = true; continue; }
      if (it.flavor && p.flavors.length && !saboresConStock(p).includes(it.flavor)) { quitados.push(nombre); cambio = true; continue; }
      const product = it.box ? comoCaja(p) : p;
      const nuevo: CartItem = { ...it, product };
      if (it.comboChoices && comboStockMax(p, live, it.comboChoices) <= 0) { quitados.push(nombre); cambio = true; continue; }
      if (it.box && cajasDisponibles(p, it.flavor) <= 0) { quitados.push(nombre); cambio = true; continue; }
      const q = Math.min(it.quantity, itemMax(nuevo, live));
      if (q !== it.quantity || product.price !== it.product.price || product !== it.product) cambio = true;
      items.push({ ...nuevo, quantity: Math.max(1, q) });
    }
    if (!cambio) return;
    dispatch({ type: "SET_ITEMS", items });
    if (quitados.length) setToast(`Actualizamos tu carrito: ya no hay ${quitados.join(", ")}`);
    // Solo cuando cambian los productos en vivo (no en cada cambio del carrito).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, enVivo, live]);

  // Auto-cerrar toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const value = useMemo<CartContextValue>(() => {
    const count = state.items.reduce((sum, i) => sum + i.quantity, 0);
    const subtotal = state.items.reduce(
      (sum, i) => sum + i.product.price * i.quantity,
      0,
    );

    return {
      items: state.items,
      favorites: state.favorites,
      count,
      subtotal,
      isOpen,
      openCart: () => setIsOpen(true),
      closeCart: () => setIsOpen(false),
      addItem: (prod, opts) => {
        const flavor = opts?.flavor;
        // La caja es otra línea del carrito, con su precio y su leyenda.
        const box = !!opts?.box && vendePorCaja(prod);
        const product = box ? comoCaja(prod) : prod;
        const presentation = box ? `Caja x${prod.unitsPerBox}` : opts?.presentation;
        const comboChoices =
          opts?.comboChoices && Object.keys(opts.comboChoices).length ? opts.comboChoices : undefined;
        // Un combo con otras variantes elegidas es otra línea del carrito.
        const key = [
          product.id,
          flavor ?? "",
          presentation ?? "",
          comboChoices ? JSON.stringify(comboChoices) : "",
        ].join("|");
        const item: CartItem = {
          key,
          product,
          quantity: opts?.quantity ?? 1,
          flavor,
          presentation,
          comboChoices,
          ...(box ? { box: true } : {}),
        };
        // Nunca más que el stock (antes se podía sumar sin tope y el pago se rechazaba).
        dispatch({ type: "ADD", item, replace: !!opts?.replace, keep: !!opts?.keep, max: itemMax(item, live) });
        setToast(`${product.name}${box ? ` (${presentation})` : ""} agregado al carrito`);
        if (opts?.openDrawer !== false) setIsOpen(true);
      },
      removeItem: (key) => dispatch({ type: "REMOVE", key }),
      setQuantity: (key, quantity) => dispatch({ type: "SET_QTY", key, quantity }),
      clear: () => dispatch({ type: "CLEAR" }),
      toggleFavorite: (id) => dispatch({ type: "TOGGLE_FAV", id }),
      isFavorite: (id) => state.favorites.includes(id),
      toast,
      showToast: (message) => setToast(message),
    };
  }, [state, isOpen, toast, live]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart debe usarse dentro de <CartProvider>");
  return ctx;
}
