/* ============================================================================
 * NUTRIPOINTMARKET · BACKEND (Google Apps Script)
 * ----------------------------------------------------------------------------
 * API entre la planilla de Google Sheets y la tienda / el CRM.
 *
 * MODELO DE PRODUCTOS (importante):
 *   - El CATÁLOGO (nombre, categoría, descripción, fotos, sabores) vive en el
 *     código de la web (data/products.ts). Casi no cambia.
 *   - La PLANILLA guarda solo lo que cambia seguido: Precio, Stock (sí/no),
 *     Precio sin descuento (solo si hay descuento cargado) y Destacado (sí/no).
 *   - La web cruza ambos por el NOMBRE del producto (tiene que coincidir EXACTO).
 *
 * PUESTA EN MARCHA (una vez): Extensiones → Apps Script → pegar esto → guardar →
 * ejecutar `setup` (autorizar) → Deploy → Aplicación web (Ejecutar como: Yo /
 * Acceso: Cualquier usuario) → copiar la URL /exec.
 * Al cambiar el código: Deploy → Administrar implementaciones → editar → Versión
 * nueva → Desplegar. (Guardar NO publica.)
 * ============================================================================ */

var SHEET_ID = "12paAzW6OcSgYv4u6L7QVI4tpvrEx1yqnujW0OjcieMc";
var API_VERSION = "v31"; // v31: «¿Cómo nos conociste?» en la primera compra (Pedidos.conocio) // v30: comprobantes de transferencia en una carpeta PRIVADA de Drive (antes quedaban públicos en el repo/web) + comprobante_ver solo para el CRM // v29: contador de visitas propio (pestaña Visitas: por día y fuente, sin datos personales) + oficina_estadisticas (visitas y ventas por día para la oficina) // v28: códigos promocionales generales (pestaña Promos: % o $, compra mínima, vencimiento, máximo de usos y uno por cliente) // v27: arreglos de stock silenciosos (sabor fijo de combo, cantidad sin seguimiento, pedidos del CRM sin pasarse del stock, compras por diferencia, productos renombrados, MP vencidos y reintegros, fechas del Club/cupones) // v26: chat con el Director de la oficina desde CRM > Redes // v25: calendario de Redes por mes + lectura de productos y ventas (sin datos de clientes) para la oficina // v24: análisis de precio por producto (bajo/medio/alto con fuentes) visible solo en el CRM // v23: sección Redes del CRM (subir historias, posteos y reels al Drive de la oficina y aprobar lo que espera el OK) // v22: guardar un producto desde el CRM ya no pisa el stock si cambió mientras se editaba // v21: aviso al celular cuando un producto publicado en App del Barrio se queda sin stock o vuelve a tener // v20: compradores web a Clientes + avisos al celular por cada compra web // v19: un pedido marcado "no cobrado" no suma sello del Club // v18: caja (saldo inicial por medio de pago para "Plata disponible") // v17: regalo con cupón (pestaña Leads, cupón único validado en el servidor) // v16: Club de sellos (premio en la N-ésima compra, descuento aplicado y validado en el servidor) // v15: venta por caja o por unidad (Unidades por caja + Precio caja) // v14: un producto puede estar en varias categorías ("A | B") // v13: compras pendientes (se revisan y se suman al stock después) // v12: lectura de compras con Claude Haiku 5.5 (el más barato) // v11: las compras leen fotos, archivos y texto con Claude // v10: las compras crean los productos nuevos // v9: las compras suman stock // v8: envío gratis desde $120.000 // v7: compras de mercadería (pestaña Compras) // v6: límite contra abuso, campo trampa y bloqueo de login // v3: validación de pedidos, bloqueo, caché y registro de errores

// Repo de GitHub donde se guardan las fotos de productos (en public/productos/).
// El token NO va acá: se guarda en Propiedades del script como GITHUB_TOKEN.
var GITHUB_REPO = "nicoberra/NutriPointMarket";
var GITHUB_BRANCH = "main";

// Dominio del sitio (para las páginas de retorno de Mercado Pago).
var SITE_URL = "https://suplemarket.com.ar";

// Modelo de precios (tiene que coincidir con lib/config.ts): la planilla guarda
// el precio CON transferencia; la web publica ese precio + 10% redondeado a la
// centena. Mercado Pago cobra el precio publicado; transferencia/efectivo el base.
var DESCUENTO_TRANSFERENCIA = 0.1;
// Costos de envío por zona (tienen que coincidir con lib/envios.ts).
var ENVIOS = { "Capital": 5500, "GBA 1": 7000, "GBA 2": 9000, "GBA 3": 15000 };
// Envío gratis (CABA y GBA) cuando los productos suman desde este monto a precio publicado.
var ENVIO_GRATIS_DESDE = 120000;
// Tamaño máximo del comprobante (base64, ~2.5 MB de imagen).
var COMPROBANTE_MAX_B64 = 3500000;

/* ----------------------------- ESQUEMA DE TABLAS -------------------------- */

var TABLES = {
  Productos: {
    // Fuente COMPLETA de productos. Vos agregás filas acá y aparecen en la web.
    // La clave (para actualizar) es "nombre".
    columns: [
      ["nombre", "Nombre"],
      ["marca", "Marca"],
      ["categoria", "Categoría"], // una o varias, separadas por " | " (la primera es la principal)
      ["precio", "Precio"],
      ["precioML", "Precio sin descuento"], // precio normal cuando el CRM carga un descuento (vacío = sin descuento)
      ["variantes", "Variantes"],
      ["stock", "Stock"],
      ["destacado", "Destacado"],
      ["costo", "Costo"],
      ["costoMoneda", "Costo moneda"],
      ["imagen", "Imagen"],
      ["cantidad", "Cantidad"],
      ["variantesFotos", "Variantes fotos"],
      ["descripcion", "Descripción"],
      ["modoUso", "Modo de uso"],
      ["infoNutricional", "Información nutricional"],
      ["ingredientes", "Ingredientes"],
      ["combo", "Combo"],
      ["porCaja", "Unidades por caja"], // si se compra/vende en caja: unidades que trae (el costo es por unidad)
      ["precioCaja", "Precio caja"], // precio de la caja CON transferencia (vacío o 0 = no se vende por caja)
      ["analisisPrecio", "Análisis de precio"], // JSON con precios sugeridos y de mercado (lo carga Claude; solo CRM)
    ],
    idField: "nombre",
  },
  Categorias: {
    // Categorías de la tienda, editables desde el CRM. La clave es "nombre".
    columns: [
      ["nombre", "Nombre"],
      ["orden", "Orden"],
      ["imagen", "Imagen"],
    ],
    idField: "nombre",
  },
  Suscriptores: {
    columns: [
      ["fecha", "Fecha"],
      ["email", "Email"],
    ],
    idField: null,
  },
  Clientes: {
    columns: [
      ["id", "id"],
      ["fecha", "Fecha"],
      ["nombre", "Nombre"],
      ["telefono", "Teléfono"],
      ["email", "Email"],
      ["ciudad", "Ciudad"],
      ["notas", "Notas"],
      ["dni", "CUIT/DNI"],
      ["direccion", "Dirección"],
      ["origen", "Origen"],
      ["clave", "Clave"],
    ],
    idField: "id",
    secret: ["clave"],
  },
  Pedidos: {
    columns: [
      ["id", "id"],
      ["fecha", "Fecha"],
      ["cliente", "Cliente"],
      ["telefono", "Teléfono"],
      ["detalle", "Detalle"],
      ["monto", "Monto"],
      ["estado", "Estado"],
      ["notas", "Notas"],
      ["envio", "Envío"],
      ["envioCobrado", "Envío cobrado"],
      ["montoEnvio", "Monto envío"],
      ["costo", "Costo"],
      ["pago", "Pago"],
      ["items", "Items"],
      ["descontado", "Descontado"],
      ["comprobante", "Comprobante"],
      ["cobrado", "Cobrado"],
      ["email", "Email"], // email del cliente (la web lo manda; sirve para el Club de sellos)
      ["club", "Club"], // "premio $X" cuando este pedido usó el premio del Club de sellos
      ["cupon", "Cupón"], // "SUPLE-XXXXXX $X" cuando este pedido usó un cupón del regalo
      ["conocio", "Cómo nos conoció"], // primera compra: lo elige el cliente; después se copia de su primer pedido
    ],
    idField: "id",
  },
  // Códigos promocionales generales (ej. NAVIDAD10) que se crean desde el CRM.
  // Los usos se cuentan desde Pedidos (columna Cupón "CODIGO $X"), así nunca
  // quedan desfasados.
  Promos: {
    columns: [
      ["id", "id"],
      ["fecha", "Fecha"],
      ["codigo", "Código"],
      ["tipo", "Tipo"], // "porcentaje" | "monto"
      ["valor", "Valor"],
      ["minimo", "Compra mínima"], // 0 = sin mínimo
      ["vence", "Vence"], // AAAA-MM-DD, vacío = sin vencimiento
      ["maxUsos", "Usos máximos"], // 0 = sin límite
      ["unaPorCliente", "Una por cliente"], // "sí" | "no"
      ["activo", "Activo"], // "sí" | "no"
      ["notas", "Notas"],
    ],
    idField: "id",
  },
  // Visitas a la tienda: una por sesión del navegador, sumadas por día y fuente.
  // Sin IP, sin cookies y sin nada que identifique a la persona.
  Visitas: {
    columns: [
      ["fecha", "Fecha"],
      ["fuente", "Fuente"],
      ["visitas", "Visitas"],
    ],
    idField: "fecha",
  },
  Leads: {
    columns: [
      ["id", "id"],
      ["fecha", "Fecha"],
      ["nombre", "Nombre"],
      ["telefono", "Teléfono"],
      ["email", "Email"],
      ["origen", "Origen"], // de dónde vino (ej. ig-reel, ig-bio, ig-historia)
      ["codigo", "Código"], // cupón único de este contacto
      ["vence", "Vence"], // AAAA-MM-DD
      ["usado", "Usado en pedido"], // id del pedido que lo usó (vacío = disponible)
      ["notas", "Notas"],
    ],
    idField: "id",
  },
  Compras: {
    // Compras de mercadería (lo que se le compra a los proveedores). Solo CRM.
    columns: [
      ["id", "id"],
      ["fecha", "Fecha"],
      ["proveedor", "Proveedor"],
      ["detalle", "Detalle"],
      ["total", "Total"],
      ["pago", "Pago"],
      ["notas", "Notas"],
      ["items", "Items"], // JSON [{n, v, q}] → productos del catálogo a los que se suma stock
      ["sumado", "Stock sumado"], // "sí" = sumó al stock · "no" = pendiente de sumar · vacío = compra vieja
      ["archivos", "Archivos"], // JSON [{id, nombre, tipo, url}] → fotos y archivos guardados en Drive
    ],
    idField: "id",
  },
  Seguimientos: {
    columns: [
      ["id", "id"],
      ["fecha", "Fecha"],
      ["cliente", "Cliente"],
      ["telefono", "Teléfono"],
      ["motivo", "Motivo"],
      ["fechaObjetivo", "Fecha objetivo"],
      ["estado", "Estado"],
      ["notas", "Notas"],
    ],
    idField: "id",
  },
  Eventos: {
    columns: [
      ["fecha", "Fecha"],
      ["tipo", "Tipo"],
      ["item", "Item"],
      ["sesion", "Sesión"],
      ["fuente", "Fuente"],
      ["contacto", "Contacto"],
      ["monto", "Monto"],
      ["pais", "País"],
      ["region", "Región"],
      ["ciudad", "Ciudad"],
      ["dispositivo", "Dispositivo"],
      ["so", "SO"],
      ["navegador", "Navegador"],
      ["idioma", "Idioma"],
      ["pantalla", "Pantalla"],
    ],
    idField: null,
  },
};

/* ================================ ROUTER ================================== */

function doGet(e) {
  return handle(e);
}
function doPost(e) {
  return handle(e);
}

function handle(e) {
  var p = (e && e.parameter) || {};
  // Subidas de imagen llegan por POST con el JSON en el cuerpo.
  if (e && e.postData && e.postData.contents) {
    try {
      var body = JSON.parse(e.postData.contents);
      for (var k in body) p[k] = body[k];
    } catch (err) {}
  }
  var action = p.action || "version";
  var out;
  try {
    // ---- Seguridad ---------------------------------------------------------
    // Solo las acciones que necesita la tienda pública entran sin token (ver
    // esAccionPublica). Todo lo demás (CRM) exige el token que devuelve
    // crm_login; si falta o venció, responde {ok:false, error:"auth"}.
    var esAdmin = tokenValido(p.token);
    if (!esAdmin && !esAccionPublica(action, p)) {
      return respond({ ok: false, error: "auth" }, p.callback);
    }
    // Límite contra abuso: solo la tienda pública (el CRM con token no tiene límite).
    if (!esAdmin) controlarAbuso(action, p);
    // Las escrituras van de a una (bloqueo): así dos pedidos simultáneos no
    // pisan el stock. Al terminar se borra el caché del catálogo.
    if (ACCIONES_ESCRITURA[action]) {
      out = conBloqueo(function () { return ejecutar(action, p, e, esAdmin); });
    } else {
      out = ejecutar(action, p, e, esAdmin);
    }
  } catch (err) {
    registrarError(action, err, p);
    out = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  // App del Barrio: solo si la acción pudo cambiar stock, se fija si un producto
  // publicado allá se quedó sin stock o volvió a tener (y avisa al celular).
  if (ACCIONES_STOCK[action] && out && out.ok !== false) {
    try { revisarAppDelBarrio(); } catch (eA) { registrarError("app_del_barrio", eA, {}); }
  }
  // Avisos al celular (compras web): se mandan ya fuera del bloqueo.
  if (AVISOS_PENDIENTES.length) enviarAvisosPendientes();
  return respond(out, p.callback);
}

/* -------------------------- Límite contra abuso --------------------------- */

// [cantidad, segundos]. "porId": por cliente (teléfono / email / pedido);
// "global": entre todos, por acción y por minuto. Holgados para compras normales.
var LIMITES = {
  pedido:      { porId: [5, 600],  global: [60, 60] },
  suscriptor:  { porId: [3, 600],  global: [30, 60] },
  registrar:   { porId: [3, 600],  global: [20, 60] },
  login:       { porId: [15, 600], global: [120, 60] },
  mp:          { porId: [8, 600],  global: [60, 60] },
  comprobante: { porId: [6, 600],  global: [30, 60] },
  club:        { porId: [12, 600], global: [120, 60] },
  lead:        { porId: [4, 600],  global: [30, 60] },
  leadDia:     { global: [300, 86400] },
  cupon:       { porId: [10, 600], global: [60, 60] },
  crm:         { global: [30, 60] },
  oficina:     { global: [60, 60] },
  visita:      { global: [150, 60] },
};
var MSG_LIMITE = "Hiciste muchos intentos seguidos. Esperá unos minutos y volvé a probar.";
var MSG_TRAMPA = "No pudimos procesar el envío. Recargá la página y probá de nuevo.";
// Campo oculto de los formularios: una persona no lo ve ni lo completa; un bot sí.
var CAMPO_TRAMPA = "hp_sm";

function controlarAbuso(action, p) {
  var d = null;
  var datos = function () { return d || (d = parseData(p)); };
  var trampa = function () {
    if (String(datos()[CAMPO_TRAMPA] || p[CAMPO_TRAMPA] || "").trim() !== "") throw new Error(MSG_TRAMPA);
  };
  switch (action) {
    case "add":
      if (p.tab === "Pedidos") {
        trampa();
        var tel = String(datos().telefono || "").replace(/\D/g, "");
        limitar("pedido", tel.length >= 6 ? tel : datos().cliente);
      } else if (p.tab === "Suscriptores") {
        trampa();
        limitar("suscriptor", datos().email);
      }
      break;
    case "registrar":
      trampa();
      limitar("registrar", datos().email);
      break;
    case "login":
      limitar("login", p.email);
      break;
    case "mp_crear_pref":
      limitar("mp", p.pedido);
      break;
    case "subir_comprobante":
      limitar("comprobante", p.pedido);
      break;
    case "club":
      limitar("club", p.email || p.telefono);
      break;
    case "lead":
      trampa();
      limitar("lead", String(datos().telefono || "").replace(/\D/g, "") || datos().email);
      limitar("leadDia", "");
      break;
    case "cupon":
      limitar("cupon", p.codigo || "config");
      break;
    case "crm_login":
      limitar("crm", "");
      break;
    case "oficina_productos":
    case "oficina_ventas":
    case "oficina_estadisticas":
      limitar("oficina", "");
      break;
    case "visita":
      limitar("visita", "");
      break;
  }
}

function limitar(tipo, id) {
  var cfg = LIMITES[tipo];
  if (!cfg) return;
  var cache = CacheService.getScriptCache();
  var claves = [];
  if (cfg.global) {
    claves.push(["rl_g_" + tipo + "_" + Math.floor(Date.now() / 1000 / cfg.global[1]), cfg.global[0], cfg.global[1] * 2]);
  }
  var clave = String(id || "").toLowerCase().replace(/\s+/g, "").slice(0, 120);
  if (cfg.porId && clave) claves.push(["rl_" + tipo + "_" + clave, cfg.porId[0], cfg.porId[1]]);
  for (var i = 0; i < claves.length; i++) {
    var n = Number(cache.get(claves[i][0]) || 0);
    if (n >= claves[i][1]) throw new Error(MSG_LIMITE);
  }
  for (var j = 0; j < claves.length; j++) {
    var m = Number(cache.get(claves[j][0]) || 0);
    cache.put(claves[j][0], String(m + 1), claves[j][2]);
  }
}

// Acciones que escriben en la planilla (se ejecutan con bloqueo).
var ACCIONES_ESCRITURA = {
  productos_save: 1, add: 1, update: 1, delete: 1, categoria_rename: 1, producto_rename: 1,
  subir_imagen: 1, borrar_imagen: 1, subir_comprobante: 1, mp_webhook: 1, aprobar_pedido: 1, registrar: 1,
  compra_sumar_stock: 1, lead: 1, cupon_config: 1, caja_config: 1, push_suscribir: 1, push_quitar: 1,
};

// Acciones que pueden cambiar el stock (pedidos, compras, edición de productos).
var ACCIONES_STOCK = {
  productos_save: 1, add: 1, update: 1, delete: 1, mp_webhook: 1, aprobar_pedido: 1, compra_sumar_stock: 1,
};

function conBloqueo(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error("Hay mucha demanda en este momento. Probá de nuevo en unos segundos.");
  }
  try {
    return fn();
  } finally {
    try { borrarCacheCatalogo(); } catch (eC) {}
    lock.releaseLock();
  }
}

function ejecutar(action, p, e, esAdmin) {
  var out;
    switch (action) {
      case "version":
        out = { ok: true, version: API_VERSION };
        break;
      case "productos_list":
        // Con token (CRM) incluye costos y siempre lee la planilla; la tienda
        // pública usa el caché (se borra con cada cambio).
        out = { ok: true, data: esAdmin ? listProductos(true) : leerCacheado("cat_productos", function () { return listProductos(false); }) };
        break;
      case "productos_save":
        out = { ok: true, data: saveProducto(parseData(p)) };
        break;
      case "list":
        out = {
          ok: true,
          data: !esAdmin && p.tab === "Categorias"
            ? leerCacheado("cat_categorias", function () { return listTable("Categorias"); })
            : listTable(p.tab),
        };
        break;
      case "add":
        // Sin token (tienda pública) solo pasan los campos permitidos y el
        // monto se recalcula acá con los precios de la planilla.
        if (esAdmin) {
          out = { ok: true, data: addRow(p.tab, p.tab === "Promos" ? promoValidar(parseData(p), "") : parseData(p)) };
        } else {
          var alta = validarAltaPublica(p.tab, parseData(p));
          // Reintento del mismo pedido (misma compra): no se duplica.
          var fila = alta.__repetido ? null : addRow(p.tab, alta);
          // A la tienda solo vuelve lo que usa: nunca datos copiados de pedidos
          // anteriores del cliente (p. ej. «¿Cómo nos conociste?»).
          out = alta.__repetido
            ? { ok: true, data: { id: alta.id }, repetido: true }
            : { ok: true, data: p.tab === "Pedidos" ? { id: fila.id, monto: fila.monto, club: fila.club, cupon: fila.cupon } : fila };
          if (!alta.__repetido && p.tab === "Pedidos") {
            if (alta.cupon) marcarCuponUsado(String(alta.cupon).split(" ")[0], alta.id);
            (alta.__premiosLiberados || []).forEach(function (idL) { quitarDescuentoPedido(idL, "club", alta.id); });
            // El comprador queda en Clientes → Usuarios web, y llega el aviso al
            // celular. Ninguna de las dos cosas puede frenar la compra.
            try { clienteDesdePedidoWeb(alta); } catch (eCli) { registrarError("cliente_web", eCli, {}); }
            avisoCompraWeb(alta);
          }
        }
        break;
      case "update":
        out = { ok: true, data: updateRow(p.tab, p.id, p.tab === "Promos" ? promoValidar(parseData(p), p.id) : parseData(p)) };
        break;
      case "delete":
        out = { ok: true, data: deleteRow(p.tab, p.id) };
        break;
      case "categoria_rename":
        out = { ok: true, data: categoriaRename(p.from, p.to) };
        break;
      case "producto_rename":
        out = { ok: true, data: productoRename(p.from, p.to) };
        break;
      case "subir_imagen":
        out = subirImagen(p);
        break;
      case "borrar_imagen":
        out = borrarImagen(p);
        break;
      case "subir_comprobante":
        out = subirComprobante(p);
        break;
      case "compra_archivo":
        out = compraArchivo(p);
        break;
      case "compra_archivo_estado":
        out = compraArchivoEstado(p);
        break;
      case "compra_sumar_stock":
        out = { ok: true, data: compraSumarStock(p.id) };
        break;
      case "mp_crear_pref":
        out = mpCrearPreferencia(p);
        break;
      case "mp_webhook":
        out = mpWebhook(p, e);
        break;
      case "aprobar_pedido":
        out = aprobarPedido(p.id);
        break;
      case "registrar":
        out = registrar(parseData(p));
        break;
      case "login":
        out = login(p.email, p.password);
        break;
      case "crm_login":
        out = crmLogin(p.pin);
        break;
      case "crm_logout":
        out = crmLogout(p.token);
        break;
      case "club":
        // Estado del Club de sellos de un cliente (público, con límite). Sin
        // email ni teléfono devuelve solo la configuración (premio y meta).
        var ce = clubEstado(p.email, p.telefono);
        delete ce.liberados;
        // Para el checkout: si ya compró, no se le pregunta «¿Cómo nos conociste?».
        ce.yaCompro = conocioDeCliente(p.email, p.telefono).compro;
        out = { ok: true, data: ce };
        break;
      case "club_resumen":
        out = { ok: true, data: clubResumen() };
        break;
      case "club_config":
        out = { ok: true, data: p.data ? clubConfigGuardar(parseData(p)) : clubConfig() };
        break;
      case "lead":
        // Regalo: deja su WhatsApp / email y recibe un cupón único (público, con límite).
        out = { ok: true, data: leadAlta(parseData(p)) };
        break;
      case "cupon":
        // Sin código: configuración pública del regalo. Con código: si sirve.
        out = { ok: true, data: p.codigo ? cuponPublico(p.codigo) : cuponConfigPublica() };
        break;
      case "cupon_config":
        out = { ok: true, data: p.data ? cuponConfigGuardar(parseData(p)) : cuponConfig() };
        break;
      case "caja_config":
        // Solo CRM (con token): saldo inicial de la caja por medio de pago.
        out = { ok: true, data: p.data ? cajaGuardar(parseData(p)) : cajaConfig() };
        break;
      case "push_clave":
        // CRM: clave pública para que el celular se suscriba a los avisos.
        out = { ok: true, data: { pub: vapidClaves().pub, dispositivos: pushSubs().length } };
        break;
      case "push_suscribir":
        out = { ok: true, data: pushSuscribir(p.endpoint, p.nombre) };
        break;
      case "push_quitar":
        out = { ok: true, data: pushQuitar(p.endpoint) };
        break;
      case "push_probar":
        out = { ok: true, data: enviarAviso("🔔 Avisos activados", "Así te va a llegar cada compra que entre por la web.", "/admin/?ir=pedidos") };
        break;
      case "push_ultimo":
        // Público: el celular pide el texto del aviso con la clave de su suscripción.
        out = { ok: true, data: pushUltimo(p.k) };
        break;
      // ---- Redes (sección del CRM): subir al Drive y conexión con la oficina ----
      case "redes_pieza":
        out = redesPieza(p);
        break;
      case "redes_subir_inicio":
        out = redesSubirInicio(p);
        break;
      case "redes_subir_parte":
        out = redesSubirParte(p);
        break;
      case "redes_terminar":
        out = redesTerminar(p);
        break;
      case "redes_lista":
        out = redesLista();
        break;
      case "redes_estado":
        out = redesEstado(p);
        break;
      // ---- Lectura para la oficina (solo con clave_oficina; nada de clientes ni pagos) ----
      case "oficina_productos":
        out = { ok: true, data: oficinaProductos() };
        break;
      case "oficina_ventas":
        out = { ok: true, data: oficinaVentas(p) };
        break;
      case "oficina_estadisticas":
        out = { ok: true, data: oficinaEstadisticas(p) };
        break;
      case "comprobante_ver":
        out = comprobanteVer(p);
        break;
      case "visita":
        out = registrarVisita(p);
        break;
      case "redes_aprobar":
        out = redesAprobar(p);
        break;
      case "redes_chat_enviar":
        out = redesChatEnviar(p);
        break;
      case "redes_chat_leer":
        out = redesChatLeer(p);
        break;
      default:
        out = { ok: false, error: "Acción desconocida: " + action };
    }
  return out;
}

function respond(obj, callback) {
  var json = JSON.stringify(obj);
  if (callback) {
    return ContentService.createTextOutput(callback + "(" + json + ")").setMimeType(
      ContentService.MimeType.JAVASCRIPT
    );
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

/* ============================ ACCESO A LA PLANILLA ======================== */

var _libro = null;
function ss() {
  if (_libro) return _libro;
  // Para pruebas en una COPIA de la planilla: en el script de la copia se crea
  // la propiedad SHEET_ID con el id de la copia. En producción no existe.
  var otro = PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  var id = otro || SHEET_ID;
  _libro = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  return _libro;
}

// Ejecutar desde el editor para ver qué planilla usa este script (útil en la copia).
function verificarPlanilla() {
  var b = ss();
  var msg = "Este script usa la planilla: " + b.getName() + " (" + b.getId() + ")" +
    (b.getId() === SHEET_ID ? " · PRODUCCIÓN" : " · copia");
  Logger.log(msg);
  return msg;
}
function sheetFor(tab) {
  var sh = ss().getSheetByName(tab);
  if (!sh && TABLES[tab]) {
    // Pestaña nueva del esquema (ej. Compras): se crea sola con sus títulos.
    sh = ss().insertSheet(tab);
    writeHeader(sh, tab);
  }
  if (!sh) throw new Error("No existe la pestaña: " + tab);
  // Columnas nuevas del esquema en una pestaña vieja: se agregan sus títulos.
  if (TABLES[tab]) {
    var cols = TABLES[tab].columns, lc = sh.getLastColumn();
    if (lc < cols.length) {
      sh.getRange(1, lc + 1, 1, cols.length - lc).setValues([cols.slice(lc).map(function (c) { return c[1]; })]);
    }
  }
  return sh;
}

// Categoría probable de un producto nuevo según su nombre (de las que existen).
function categoriaSugerida(texto) {
  var t = low(texto);
  var claves = [["prote", "whey"], ["creatin"], ["pancake"], ["shaker", "vaso"], ["barra", "barrita"], ["tape", "kinesio"], ["combo"]];
  var cats = listTable("Categorias").map(function (c) { return String(c.nombre || ""); });
  for (var i = 0; i < claves.length; i++) {
    var hit = claves[i].some(function (k) { return t.indexOf(k) !== -1; });
    if (!hit) continue;
    for (var j = 0; j < cats.length; j++) {
      var lc = low(cats[j]);
      if (claves[i].some(function (k) { return lc.indexOf(k.slice(0, 5)) !== -1; })) return cats[j];
    }
  }
  return "";
}

function crearProductoDeCompra(it) {
  addRow("Productos", {
    nombre: String(it.n).trim().slice(0, 120),
    marca: String(it.marca || "").trim().slice(0, 60),
    categoria: categoriaSugerida(it.n),
    precio: 0,
    stock: "no",
    destacado: "no",
    cantidad: 0,
    costo: Number(it.costo) > 0 ? Math.round(Number(it.costo) * 100) / 100 : "",
    costoMoneda: Number(it.costo) > 0 ? "ARS" : "",
    descripcion: "",
  });
}

// Compras: suma (+1) o resta (-1) al stock los productos del catálogo de la compra.
function moverStockCompra(itemsJson, signo) {
  var items = [];
  try { items = JSON.parse(itemsJson || "[]"); } catch (e) {}
  if (!Array.isArray(items)) items = [];
  // Antes de sumar: si algún producto no está en la planilla (por ejemplo se
  // renombró), no se toca nada y se avisa. Antes quedaba "Stock sumado: sí" sin
  // haber sumado ese producto.
  if (signo > 0) {
    var faltan = [];
    for (var f = 0; f < items.length; f++) {
      if (items[f] && items[f].n && !items[f].nuevo && Math.floor(Number(items[f].q) || 0) > 0 && findRowById("Productos", items[f].n) < 0) faltan.push(items[f].n);
    }
    if (faltan.length) throw new Error("No encuentro en Productos: " + faltan.join(", ") + ". Revisá el nombre (¿se renombró?) y asociá la compra al producto correcto.");
  }
  var hubo = false;
  for (var i = 0; i < items.length; i++) {
    var q = Math.floor(Number(items[i].q) || 0);
    if (!items[i].n || q <= 0) continue;
    // Producto que no está en la tienda: se crea (sin foto ni precio, así no se
    // ve en la web hasta que lo completes en el CRM).
    if (items[i].nuevo && signo > 0 && findRowById("Productos", items[i].n) < 0) crearProductoDeCompra(items[i]);
    ajustarProducto(items[i].n, q, items[i].v, null, signo, true);
    hubo = true;
  }
  return hubo;
}
function keysOf(tab) {
  return TABLES[tab].columns.map(function (c) {
    return c[0];
  });
}

function listTable(tab) {
  if (!TABLES[tab]) throw new Error("Pestaña inválida: " + tab);
  var sh = sheetFor(tab);
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  var keys = keysOf(tab);
  var secret = TABLES[tab].secret || [];
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (row.join("") === "") continue;
    var obj = {};
    for (var c = 0; c < keys.length; c++) {
      if (secret.indexOf(keys[c]) !== -1) continue;
      obj[keys[c]] = formatValue(row[c]);
    }
    rows.push(obj);
  }
  return rows;
}

function formatValue(v) {
  if (v instanceof Date) return Utilities.formatDate(v, "GMT-3", "yyyy-MM-dd HH:mm");
  return v;
}

/* ------------------------------- Escritura ------------------------------- */

function addRow(tab, obj) {
  if (!TABLES[tab]) throw new Error("Pestaña inválida: " + tab);
  var sh = sheetFor(tab);
  var keys = keysOf(tab);
  // Si ya existe una fila con este id, es la MISMA alta repetida (doble toque
  // o el navegador reenviando la solicitud): no se crea otra ni se descuenta
  // stock de nuevo. Las altas van con bloqueo, así que el control es seguro.
  if (TABLES[tab].idField === "id" && obj.id && findRowById(tab, obj.id) > 0) {
    obj.repetido = true;
    return obj;
  }
  if (tab === "Clientes" && !obj.sinFusion) {
    var existing = findClienteRow(obj);
    if (existing > 0) return updateRowByNumber(tab, existing, obj);
  }
  delete obj.sinFusion;
  if (TABLES[tab].idField === "id" && !obj.id) obj.id = "id" + Date.now();
  if (keys.indexOf("fecha") !== -1 && !obj.fecha) obj.fecha = now();
  // Pedidos: el stock se descuenta al crear el pedido (web o CRM). Si el
  // pedido se elimina, deleteRow lo repone. "Aprobar" ya no descuenta de nuevo.
  if (tab === "Pedidos") {
    liberarPendientesVencidos();
    var itemsP = [];
    try { itemsP = JSON.parse(obj.items || "[]"); } catch (eP) {}
    if (!Array.isArray(itemsP)) itemsP = [];
    if (itemsP.length && String(obj.descontado || "").trim().toLowerCase() !== "sí") {
      // También los pedidos cargados a mano en el CRM: no se puede vender más de
      // lo que hay (antes el stock se cortaba en 0 y al borrar el pedido
      // aparecían unidades que nunca existieron).
      verificarStock(itemsP);
      fijarUnidadesCaja(itemsP);
      obj.items = JSON.stringify(itemsP);
      for (var ip = 0; ip < itemsP.length; ip++) {
        descontarProducto(itemsP[ip].n, unidadesItem(itemsP[ip]), itemsP[ip].v, itemsP[ip].cv);
      }
      obj.descontado = "sí";
    }
  }
  // Compras: lo comprado se suma al stock de cada producto del catálogo, salvo
  // que se guarde pendiente (sumar: "no") para revisarla y sumarla después.
  if (tab === "Compras" && obj.items) {
    if (obj.sumar === "no") obj.sumado = "no";
    else if (moverStockCompra(obj.items, +1)) obj.sumado = "sí";
  }
  var line = keys.map(function (k) {
    return sanitize(k, obj[k]);
  });
  sh.appendRow(line);
  return obj;
}

function updateRow(tab, id, obj) {
  var n = findRowById(tab, id);
  if (n < 0) throw new Error("No se encontró: " + id);
  if (tab === "Pedidos") {
    // "Descontado" lo maneja SOLO el servidor: si el CRM lo mandaba en "no" al
    // cambiar la forma de pago, el estado o "cobrado", después se volvía a
    // descontar el stock (error reportado por Nicolás, 06/12/2026).
    delete obj.descontado;
    if (obj.hasOwnProperty("items")) ajustarStockPorEdicion(n, obj);
  }
  if (tab === "Compras" && obj.hasOwnProperty("items")) ajustarStockCompraPorEdicion(n, obj);
  var res = updateRowByNumber(tab, n, obj);
  // Compra pendiente que se guarda con "sumar al stock": se suma una sola vez.
  if (tab === "Compras" && obj.sumar === "sí") compraSumarStock(id);
  return res;
}

// Suma al stock una compra pendiente (sumado "no"). Si ya se sumó no hace nada,
// así un doble clic o un reintento nunca suma dos veces.
function compraSumarStock(id) {
  var n = findRowById("Compras", id);
  if (n < 0) throw new Error("No se encontró la compra");
  var keys = keysOf("Compras");
  var sh = sheetFor("Compras");
  var row = sh.getRange(n, 1, 1, keys.length).getValues()[0];
  var iS = keys.indexOf("sumado");
  if (low(row[iS]) === "sí") return { sumada: true, yaEstaba: true };
  var items = String(row[keys.indexOf("items")] || "");
  if (!items || items === "[]") throw new Error("Esta compra no tiene productos asociados al stock.");
  moverStockCompra(items, +1);
  sh.getRange(n, iS + 1).setValue("sí");
  return { sumada: true };
}

// Editar los productos de una compra que ya sumó stock: resta lo viejo y suma
// lo nuevo. Una pendiente solo guarda los productos (todavía no tocó el stock) y
// las compras viejas (sin "Stock sumado") no tocan el stock.
function ajustarStockCompraPorEdicion(n, obj) {
  var keys = keysOf("Compras");
  var row = sheetFor("Compras").getRange(n, 1, 1, keys.length).getValues()[0];
  var estado = low(row[keys.indexOf("sumado")]);
  if (estado === "no") return;
  if (estado !== "sí") { delete obj.items; return; }
  var viejo = String(row[keys.indexOf("items")] || "[]");
  var nuevo = String(obj.items || "[]");
  if (viejo === nuevo) return;
  var iv = [], inn = [];
  try { iv = JSON.parse(viejo); } catch (e1) {}
  try { inn = JSON.parse(nuevo); } catch (e2) {}
  if (Array.isArray(iv) && Array.isArray(inn) && firmaItems(iv) === firmaItems(inn)) return; // mismos productos: el stock no se mueve
  // Solo se mueve la DIFERENCIA por producto y sabor. Antes restaba todo lo
  // viejo y sumaba lo nuevo: si ya se había vendido parte, la resta se cortaba
  // en 0 y la suma inflaba el stock (compra de 10 → 11 con 2 en stock dejaba 11).
  var neto = {}, orden = [];
  function acum(lista, s) {
    if (!Array.isArray(lista)) return;
    for (var i = 0; i < lista.length; i++) {
      var it = lista[i] || {};
      var q = Math.floor(Number(it.q) || 0);
      if (!it.n || q <= 0) continue;
      var k = low(it.n) + "|" + low(it.v || "");
      if (!neto[k]) { neto[k] = { item: it, q: 0 }; orden.push(k); }
      neto[k].q += s * q;
      if (s > 0) neto[k].item = it;
    }
  }
  acum(iv, -1);
  acum(inn, +1);
  var resta = [], suma = [];
  for (var j = 0; j < orden.length; j++) {
    var x = neto[orden[j]];
    if (x.q > 0) suma.push(Object.assign({}, x.item, { q: x.q }));
    else if (x.q < 0) resta.push({ n: x.item.n, v: x.item.v || "", q: -x.q });
  }
  moverStockCompra(JSON.stringify(suma), +1); // valida primero (si falta un producto, no toca nada)
  moverStockCompra(JSON.stringify(resta), -1);
}

// Firma de una lista de productos (producto, variante, cantidad, caja), sin
// importar el orden ni cómo se escribió el JSON: sirve para saber si de verdad
// cambiaron los productos o solo se volvió a guardar lo mismo.
function firmaItems(items) {
  return (items || []).map(function (it) {
    return [String((it && it.n) || "").trim(), String((it && it.v) || "").trim(), Math.floor(Number(it && it.q) || 0), it && it.caja ? 1 : 0].join("|");
  }).sort().join("~");
}

// Al editar los productos de un pedido: repone lo que tenía (si ya se había
// descontado) y descuenta lo nuevo, así el stock queda por la diferencia.
// Si los productos son los mismos (por ejemplo, solo cambió la forma de pago),
// no toca el stock y deja los productos guardados como estaban.
function ajustarStockPorEdicion(n, obj) {
  var sh = sheetFor("Pedidos");
  var keys = keysOf("Pedidos");
  var row = sh.getRange(n, 1, 1, keys.length).getValues()[0];
  var viejo = String(row[keys.indexOf("items")] || "[]");
  var nuevo = String(obj.items || "[]");
  var itemsV = [], itemsN = [];
  try { itemsV = JSON.parse(viejo); } catch (e1) {}
  try { itemsN = JSON.parse(nuevo); } catch (e2) {}
  if (!Array.isArray(itemsV)) itemsV = [];
  if (!Array.isArray(itemsN)) itemsN = [];
  if (viejo === nuevo || firmaItems(itemsV) === firmaItems(itemsN)) {
    delete obj.items;
    return;
  }
  // El CRM no conoce las variantes elegidas dentro de un combo (cv): se
  // conservan las que tenía el mismo producto en el pedido.
  for (var k = 0; k < itemsN.length; k++) {
    if (itemsN[k] && !itemsN[k].cv) {
      for (var m = 0; m < itemsV.length; m++) {
        if (itemsV[m] && itemsV[m].cv && itemsV[m].n === itemsN[k].n && String(itemsV[m].v || "") === String(itemsN[k].v || "")) {
          itemsN[k].cv = itemsV[m].cv;
          break;
        }
      }
    }
  }
  obj.items = JSON.stringify(itemsN);
  var yaDesc = String(row[keys.indexOf("descontado")] || "").trim().toLowerCase() === "sí";
  if (yaDesc) {
    for (var i = 0; i < itemsV.length; i++) ajustarProducto(itemsV[i].n, unidadesItem(itemsV[i]), itemsV[i].v, itemsV[i].cv, +1);
  }
  // Con lo viejo ya repuesto, lo nuevo tiene que alcanzar; si no, se deja todo
  // como estaba y se avisa (antes el stock se cortaba en 0 sin decir nada).
  try {
    verificarStock(itemsN);
  } catch (eV) {
    if (yaDesc) {
      for (var i2 = 0; i2 < itemsV.length; i2++) ajustarProducto(itemsV[i2].n, unidadesItem(itemsV[i2]), itemsV[i2].v, itemsV[i2].cv, -1);
    }
    throw eV;
  }
  fijarUnidadesCaja(itemsN);
  obj.items = JSON.stringify(itemsN);
  for (var j = 0; j < itemsN.length; j++) ajustarProducto(itemsN[j].n, unidadesItem(itemsN[j]), itemsN[j].v, itemsN[j].cv, -1);
  obj.descontado = "sí";
}

function updateRowByNumber(tab, rowNumber, obj) {
  var sh = sheetFor(tab);
  var keys = keysOf(tab);
  var current = sh.getRange(rowNumber, 1, 1, keys.length).getValues()[0];
  // En Pedidos el CRM manda el formulario completo: un campo vacío es un campo
  // que se borró (envío, notas, dirección). En el resto de las pestañas un ""
  // sigue significando "no tocar".
  var vaciar = tab === "Pedidos";
  for (var c = 0; c < keys.length; c++) {
    if (obj.hasOwnProperty(keys[c]) && (obj[keys[c]] !== "" || vaciar)) {
      current[c] = sanitize(keys[c], obj[keys[c]]);
    }
  }
  sh.getRange(rowNumber, 1, 1, keys.length).setValues([current]);
  return obj;
}

function deleteRow(tab, id) {
  var n = findRowById(tab, id);
  if (n < 0) throw new Error("No se encontró: " + id);
  // Si es un pedido con el pago aprobado (stock ya descontado), repone el
  // stock de cada producto antes de borrarlo.
  var noRepuesto = tab === "Pedidos" ? reponerStockPedido(n) || [] : [];
  if (tab === "Compras") {
    // Borrar una compra que sumó stock lo vuelve a restar.
    var kC = keysOf("Compras");
    var rowC = sheetFor("Compras").getRange(n, 1, 1, kC.length).getValues()[0];
    if (low(rowC[kC.indexOf("sumado")]) === "sí") moverStockCompra(String(rowC[kC.indexOf("items")] || "[]"), -1);
  }
  guardarEnPapelera(tab, n);
  sheetFor(tab).deleteRow(n);
  return noRepuesto.length ? { deleted: id, noRepuesto: noRepuesto } : { deleted: id };
}

// Copia la fila a la pestaña "Papelera" (se crea sola) antes de borrarla, con
// fecha y pestaña de origen. Para recuperar: copiar los valores de vuelta.
function guardarEnPapelera(tab, n) {
  try {
    var sh = sheetFor(tab);
    var keys = keysOf(tab);
    var row = sh.getRange(n, 1, 1, keys.length).getValues()[0];
    var book = ss();
    var pap = book.getSheetByName("Papelera");
    if (!pap) {
      pap = book.insertSheet("Papelera");
      pap.appendRow(["Borrado el", "Pestaña", "Datos (en el orden de las columnas de esa pestaña)"]);
      pap.getRange(1, 1, 1, 3).setFontWeight("bold");
      pap.setFrozenRows(1);
    }
    pap.appendRow([now(), tab].concat(row));
  } catch (e) {
    // La papelera nunca debe impedir la operación, pero sí quedar registrada.
    console.error("Papelera: " + e);
  }
}

function reponerStockPedido(n) {
  var sh = sheetFor("Pedidos");
  var keys = keysOf("Pedidos");
  var row = sh.getRange(n, 1, 1, keys.length).getValues()[0];
  var desc = String(row[keys.indexOf("descontado")] || "").trim().toLowerCase();
  if (desc !== "sí") return;
  var items = [];
  try { items = JSON.parse(row[keys.indexOf("items")] || "[]"); } catch (e) {}
  var faltan = [];
  for (var i = 0; i < items.length; i++) {
    faltan = faltan.concat(ajustarProducto(items[i].n, unidadesItem(items[i]), items[i].v, items[i].cv, +1));
  }
  if (faltan.length) {
    registrarError("reponer_stock", new Error("No se repuso el stock de: " + faltan.join(", ") + " (no está en Productos)"), { id: row[keys.indexOf("id")] }, false);
  }
  return faltan;
}

// Unidades que mueve un renglón de pedido: si es una caja, cantidad × unidades por caja.
function unidadesItem(it) {
  var q = Number(it && it.q) || 0;
  if (!it || !it.caja) return q;
  // Unidades por caja guardadas al vender: si después cambia la caja (10 → 12),
  // borrar o editar el pedido repone lo que de verdad salió.
  if (Number(it.u) > 1) return q * Math.floor(Number(it.u));
  var n = findRowById("Productos", it.n);
  if (n < 0) return q;
  var porCaja = Math.floor(Number(sheetFor("Productos").getRange(n, keysOf("Productos").indexOf("porCaja") + 1).getValue()) || 0);
  return q * Math.max(1, porCaja);
}

// Guarda en cada renglón de caja cuántas unidades trae la caja hoy (it.u).
function fijarUnidadesCaja(items) {
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (!it || !it.caja || Number(it.u) > 1) continue;
    var n = findRowById("Productos", it.n);
    if (n < 0) continue;
    var porCaja = Math.floor(Number(sheetFor("Productos").getRange(n, keysOf("Productos").indexOf("porCaja") + 1).getValue()) || 0);
    if (porCaja > 1) it.u = porCaja;
  }
}

// Pedidos de Mercado Pago que quedaron "pendiente de pago" más de 48 h (el
// cliente abandonó el pago): se repone su stock y pasan a "vencido". Antes esas
// unidades quedaban reservadas para siempre y la web mostraba "Sin stock" en
// falso. Se revisa cada vez que entra un pedido nuevo (no hace falta un reloj).
// Si el pago se aprueba después, el webhook vuelve a descontar.
var PENDIENTE_VENCE_MS = 48 * 3600 * 1000;
function liberarPendientesVencidos() {
  var sh = sheetFor("Pedidos");
  var keys = keysOf("Pedidos");
  var data = sh.getDataRange().getValues();
  var iE = keys.indexOf("estado"), iF = keys.indexOf("fecha"), iD = keys.indexOf("descontado"), iN = keys.indexOf("notas");
  var liberados = 0;
  for (var r = 1; r < data.length; r++) {
    if (low(data[r][iE]) !== "pendiente de pago" || low(data[r][iD]) !== "sí") continue;
    var f = Date.parse(fechaTxt(data[r][iF]).replace(" ", "T") + ":00-03:00");
    if (!isFinite(f) || Date.now() - f < PENDIENTE_VENCE_MS) continue;
    reponerStockPedido(r + 1);
    var notas = String(data[r][iN] || "");
    updateRowByNumber("Pedidos", r + 1, {
      estado: "vencido",
      descontado: "no",
      notas: (notas ? notas + " · " : "") + "Sin pagar más de 48 h: stock repuesto",
    });
    liberados++;
  }
  return liberados;
}

// Fecha de una celda como texto "yyyy-MM-dd HH:mm": Sheets convierte solo los
// textos con forma de fecha y String() los devolvía como "Thu Dec 31 ...".
function fechaTxt(v) {
  if (v instanceof Date) return Utilities.formatDate(v, "GMT-3", "yyyy-MM-dd HH:mm");
  return String(v == null ? "" : v).trim();
}

function findRowById(tab, id) {
  // Un id vacío no puede coincidir con una fila sin id: sería borrar/editar
  // una fila cualquiera.
  if (id === undefined || id === null || String(id).trim() === "") return -1;
  var sh = sheetFor(tab);
  var keys = keysOf(tab);
  var idCol = keys.indexOf(TABLES[tab].idField);
  if (idCol < 0) return -1;
  var last = Math.max(sh.getLastRow() - 1, 0);
  if (last === 0) return -1;
  var col = sh.getRange(2, idCol + 1, last, 1).getValues();
  for (var i = 0; i < col.length; i++) {
    if (low(col[i][0]) === low(id)) return i + 2;
  }
  return -1;
}

function findClienteRow(obj) {
  var sh = sheetFor("Clientes");
  var keys = keysOf("Clientes");
  var data = sh.getDataRange().getValues();
  var iEmail = keys.indexOf("email"),
    iDni = keys.indexOf("dni"),
    iNom = keys.indexOf("nombre"),
    iTel = keys.indexOf("telefono");
  var tel = obj.telefono ? cleanPhone(obj.telefono) : "";
  for (var r = 1; r < data.length; r++) {
    if (obj.email && data[r][iEmail] && low(data[r][iEmail]) === low(obj.email)) return r + 1;
    if (obj.dni && data[r][iDni] && String(data[r][iDni]) === String(obj.dni)) return r + 1;
    // Mismo nombre: es la misma persona solo si el teléfono no dice lo contrario
    // (antes otro "Juan Pérez" pisaba el teléfono y el email del primero).
    if (obj.nombre && data[r][iNom] && low(data[r][iNom]) === low(obj.nombre)) {
      var telR = iTel >= 0 && data[r][iTel] ? cleanPhone(data[r][iTel]) : "";
      if (!tel || !telR || tel === telR) return r + 1;
    }
  }
  return -1;
}

// Limpieza por columna al guardar.
function sanitize(key, value) {
  if (value === undefined || value === null) return "";
  if (key === "telefono") return cleanPhone(value);
  if (key === "stock" || key === "destacado") return siNo(value); // guardar "sí"/"no"
  // Un texto que empieza con = + - @ o un tabulador lo interpretaría Sheets
  // como fórmula. El apóstrofo inicial lo fuerza a texto (no se ve en la celda
  // ni vuelve al leer).
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(value)) return "'" + value;
  return value;
}

/* --------------------------- Altas públicas ------------------------------ */

// Campos que puede mandar la tienda pública (sin token) al crear una fila.
var CAMPOS_PUBLICOS = {
  Pedidos: ["id", "cliente", "telefono", "email", "detalle", "monto", "notas", "envio", "montoEnvio", "pago", "items", "cupon"],
  Suscriptores: ["email"],
};

// Deja solo los campos permitidos, fija los que no puede decidir el cliente y
// recalcula el total del pedido con los precios de la planilla. Si el total
// que mandó la web no coincide (precios viejos o manipulados), rechaza.
function validarAltaPublica(tab, obj) {
  var permitidos = CAMPOS_PUBLICOS[tab];
  if (!permitidos) throw new Error("Alta no permitida: " + tab);
  var limpio = {};
  for (var i = 0; i < permitidos.length; i++) {
    var k = permitidos[i];
    if (obj[k] !== undefined && obj[k] !== null) {
      limpio[k] = typeof obj[k] === "string" ? obj[k].slice(0, 2000) : obj[k];
    }
  }
  if (tab === "Suscriptores") {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(limpio.email || ""))) throw new Error("Email inválido");
    return limpio;
  }
  // Pedidos
  if (!/^ped\d{10,16}$/.test(String(limpio.id || ""))) throw new Error("Id de pedido inválido");
  var nExiste = findRowById("Pedidos", limpio.id);
  if (nExiste > 0) {
    // Mismo id: si es la misma compra (reintento por mala conexión) se
    // responde OK sin crear otro pedido ni descontar stock de nuevo.
    var kEx = keysOf("Pedidos");
    var rowEx = sheetFor("Pedidos").getRange(nExiste, 1, 1, kEx.length).getValues()[0];
    if (String(rowEx[kEx.indexOf("items")]) === String(limpio.items || "") &&
        low(rowEx[kEx.indexOf("cliente")]) === low(limpio.cliente)) {
      return { __repetido: true, id: limpio.id };
    }
    throw new Error("El pedido ya existe");
  }
  var pago = String(limpio.pago || "").trim();
  if (["Mercado Pago", "Transferencia", "Efectivo"].indexOf(pago) === -1) throw new Error("Medio de pago inválido");
  var items = [];
  try { items = JSON.parse(limpio.items || "[]"); } catch (e) {}
  if (!items.length) throw new Error("El pedido no tiene productos");
  if (items.length > 50) throw new Error("Demasiados productos");

  verificarStock(items);
  var calc = calcularTotalPedido(items, pago);
  var envio = envioSegunTexto(limpio.envio);
  if (calc.subtotalWeb >= ENVIO_GRATIS_DESDE) envio = 0;
  // Email: solo si es válido (sirve para el Club de sellos).
  limpio.email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(limpio.email || "")) ? low(limpio.email) : "";
  // Club de sellos: si al cliente le toca el premio en esta compra, el
  // descuento se aplica ACÁ (la web solo lo muestra). Nunca supera los productos.
  var club = clubEstado(limpio.email, limpio.telefono);
  var descClub = club.premioDisponible ? Math.min(club.premio, calc.subtotal) : 0;
  // Pedidos viejos con premio que quedaron sin pagar: si este pedido usa el
  // premio, a esos se les quita el descuento (así no se usa dos veces).
  limpio.__premiosLiberados = descClub > 0 ? club.liberados : [];
  // Cupón del regalo: único, de un solo uso y con vencimiento. Se valida acá.
  var descCupon = 0, codigoCupon = String(limpio.cupon || "").trim().toUpperCase();
  if (codigoCupon) {
    var cu = cuponEstado(codigoCupon, limpio.telefono, limpio.email, calc.subtotal - descClub);
    if (!cu.valido) throw new Error(cu.motivo);
    descCupon = Math.min(cuponDescuento(cu, calc.subtotal - descClub), calc.subtotal - descClub);
  }
  var total = calc.subtotal + envio - descClub - descCupon;
  var enviado = Number(limpio.monto);
  // Se acepta el total con el premio aplicado o, si la web no llegó a verlo,
  // el total sin premio: el cliente nunca paga de más.
  if (Math.abs(enviado - total) > 1 && !(descClub > 0 && Math.abs(enviado - (total + descClub)) <= 1)) {
    throw new Error("Los precios se actualizaron. Recargá la página y volvé a confirmar el pedido.");
  }
  // «¿Cómo nos conociste?»: obligatorio en la primera compra. Si ya compró
  // antes (mismo email o celular), se usa lo que respondió la primera vez.
  var prev = conocioDeCliente(limpio.email, limpio.telefono);
  if (prev.compro) {
    limpio.conocio = prev.conocio;
  } else {
    limpio.conocio = normalizarConocio(obj.conocio);
    if (!limpio.conocio) throw new Error("Contanos cómo nos conociste para confirmar el pedido (si no ves la pregunta, recargá la página).");
  }
  limpio.monto = total;
  limpio.club = descClub > 0 ? "premio $" + descClub : "";
  limpio.cupon = descCupon > 0 ? codigoCupon + " $" + descCupon : "";
  limpio.montoEnvio = envio;
  limpio.estado = pago === "Mercado Pago" ? "pendiente de pago" : "nuevo";
  limpio.descontado = "no";
  limpio.cobrado = "";
  limpio.comprobante = "";
  limpio.costo = "";
  return limpio;
}

// Revisa que haya stock para todo el pedido (se llama con el bloqueo tomado,
// justo antes de descontar). Reglas:
//  - Stock "no" en la planilla → sin stock.
//  - Variante con cantidad ("Vainilla:3") → no se puede pedir más que eso.
//  - Cantidad total cargada (> 0) → no se puede pedir más que eso.
//  - Si la cantidad no está cargada (0 o vacía) y el stock es "sí", se acepta.
//  - Combos: se revisa cada producto que lo compone.
function verificarStock(items) {
  var values = sheetFor("Productos").getDataRange().getValues();
  var keys = keysOf("Productos");
  var iPorCaja = keys.indexOf("porCaja");
  var iN = keys.indexOf("nombre"), iS = keys.indexOf("stock"), iC = keys.indexOf("cantidad"),
    iV = keys.indexOf("variantes"), iCo = keys.indexOf("combo");
  var prods = {};
  for (var r = 1; r < values.length; r++) {
    var nm = low(values[r][iN]);
    if (nm) prods[nm] = values[r];
  }
  var porProducto = {}, porVariante = {}, nombreVar = {};
  function sumar(nombre, variante, q) {
    var row = prods[low(nombre)];
    // Producto que no está en la planilla (borrado o renombrado): no se vende.
    if (!row) throw new Error("Producto no disponible: " + nombre);
    var comboRaw = String(row[iCo] || "").trim();
    if (comboRaw) {
      var comps = [];
      try { comps = JSON.parse(comboRaw); } catch (e) {}
      for (var c = 0; c < comps.length; c++) {
        // El sabor fijo del combo manda; el cliente elige solo los renglones sin sabor fijo.
        sumar(comps[c].n, comps[c].v || (variante && variante[comps[c].n]) || "", q * (Number(comps[c].q) || 1));
      }
      return;
    }
    var k = low(nombre);
    porProducto[k] = (porProducto[k] || 0) + q;
    if (variante && typeof variante === "string") {
      var kv = k + "|" + low(variante);
      porVariante[kv] = (porVariante[kv] || 0) + q;
      nombreVar[kv] = String(variante).trim();
    }
  }
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    var row0 = prods[low(it.n)];
    // Una caja descuenta todas sus unidades: si hay menos (caja abierta), no alcanza.
    var q = Math.floor(Number(it.q) || 0) * (it.caja && row0 ? Math.max(1, Math.floor(Number(row0[iPorCaja]) || 0)) : 1);
    var esCombo = row0 && String(row0[iCo] || "").trim();
    sumar(it.n, esCombo ? (it.cv || null) : (it.v || ""), q);
  }
  for (var k2 in porProducto) {
    var row2 = prods[k2];
    var nombreReal = String(row2[iN]);
    var stockTxt = String(row2[iS] === undefined ? "" : row2[iS]).trim();
    if (stockTxt !== "" && !parseSiNo(stockTxt)) throw new Error("Sin stock: " + nombreReal);
    var cant = Number(row2[iC]) || 0;
    if (cant > 0 && porProducto[k2] > cant) {
      throw new Error("Solo quedan " + cant + " unidades de " + nombreReal);
    }
  }
  for (var kv2 in porVariante) {
    var partes = kv2.split("|");
    var row3 = prods[partes[0]];
    var vars = String(row3[iV] || "").split(",");
    var existe = false, conCant = false;
    for (var j0 = 0; j0 < vars.length; j0++) {
      var i0 = vars[j0].lastIndexOf(":");
      if (i0 > 0) conCant = true;
      if (low(i0 > 0 ? vars[j0].slice(0, i0) : vars[j0]) === partes[1]) existe = true;
    }
    // Sabor que ya no está en la lista (se borró o se renombró): no se vende.
    if (!existe && conCant) throw new Error("Sin stock: " + String(row3[iN]) + " (" + (nombreVar[kv2] || partes[1]) + " ya no está disponible)");
    for (var j = 0; j < vars.length; j++) {
      var idx = vars[j].lastIndexOf(":");
      if (idx <= 0) continue;
      if (low(vars[j].slice(0, idx)) !== partes[1]) continue;
      var disp = Number(vars[j].slice(idx + 1).trim()) || 0;
      if (porVariante[kv2] > disp) {
        var vNom = vars[j].slice(0, idx).trim();
        throw new Error(disp > 0
          ? "Solo quedan " + disp + " de " + String(row3[iN]) + " (" + vNom + ")"
          : "Sin stock: " + String(row3[iN]) + " (" + vNom + ")");
      }
    }
  }
}

/* ------------------------------- Caché ----------------------------------- */

// Guarda en caché (2 minutos) la respuesta de una lectura pública. Se parte en
// trozos porque cada clave admite ~100 KB. Cualquier escritura la borra.
var CACHE_TTL_S = 120;
var CACHE_CLAVES = ["cat_productos", "cat_categorias"];

function leerCacheado(clave, fn) {
  var cache = CacheService.getScriptCache();
  try {
    var n = Number(cache.get(clave + "_n") || 0);
    if (n > 0) {
      var keys = [];
      for (var i = 0; i < n; i++) keys.push(clave + "_" + i);
      var partes = cache.getAll(keys);
      var txt = "";
      for (var j = 0; j < n; j++) {
        if (partes[clave + "_" + j] == null) { txt = null; break; }
        txt += partes[clave + "_" + j];
      }
      if (txt) return JSON.parse(txt);
    }
  } catch (eR) {}
  var data = fn();
  try {
    var json = JSON.stringify(data);
    var TAM = 90000, obj = {}, cant = Math.ceil(json.length / TAM);
    if (cant <= 50) {
      for (var k = 0; k < cant; k++) obj[clave + "_" + k] = json.slice(k * TAM, (k + 1) * TAM);
      obj[clave + "_n"] = String(cant);
      cache.putAll(obj, CACHE_TTL_S);
    }
  } catch (eW) {}
  return data;
}

function borrarCacheCatalogo() {
  var cache = CacheService.getScriptCache();
  var keys = [];
  for (var i = 0; i < CACHE_CLAVES.length; i++) keys.push(CACHE_CLAVES[i] + "_n");
  cache.removeAll(keys); // sin el contador, los trozos se ignoran
}

/* --------------------------- Registro de errores -------------------------- */

// Anota el error en la pestaña "Errores" (se crea sola). Sin datos sensibles:
// solo acción, mensaje, pestaña e id. Nunca debe romper la respuesta.
// Mensajes que son avisos normales al cliente (no fallas del sistema).
var ERRORES_ESPERADOS = /inválid|Sin stock|Solo quedan|precios se actualizaron|no disponible|ya existe|no encontrado|Faltan|Falta el|Demasiad|Cantidad|no es por|ya está|demasiado grande|JPEG|sin precio|no tiene productos|Ya existe una cuenta|Contraseña|al menos 6|cómo nos conociste/i;

function registrarError(action, err, p, grave) {
  var txt0 = String(err && err.message ? err.message : err);
  if (txt0 === MSG_LIMITE || txt0 === MSG_TRAMPA) return;
  try {
    var texto = String(err && err.message ? err.message : err);
    if (grave === undefined) grave = !ERRORES_ESPERADOS.test(texto);
    if (grave) avisarFallaGrave(action, texto);
  } catch (eA) {}
  try {
    var book = ss();
    var sh = book.getSheetByName("Errores");
    if (!sh) {
      sh = book.insertSheet("Errores");
      sh.appendRow(["Fecha", "Acción", "Mensaje", "Pestaña", "Id"]);
      sh.getRange(1, 1, 1, 5).setFontWeight("bold");
      sh.setFrozenRows(1);
    }
    var msg = String(err && err.message ? err.message : err).slice(0, 300);
    sh.appendRow([now(), String(action || "").slice(0, 40), sanitize("m", msg), sanitize("t", String((p && p.tab) || "").slice(0, 40)), sanitize("i", String((p && (p.id || p.pedido)) || "").slice(0, 60))]);
  } catch (e2) {
    console.error("registrarError: " + e2);
  }
}

// Mail inmediato ante una falla grave (no los avisos normales al cliente).
// Para no llenar la casilla: como máximo uno por hora; el resto queda en la
// pestaña Errores y en el resumen diario.
function avisarFallaGrave(action, texto) {
  var cache = CacheService.getScriptCache();
  if (cache.get("aviso_grave")) return;
  cache.put("aviso_grave", "1", 3600);
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "Suple Market · falla en el sistema",
    "Acción: " + action + "\nError: " + texto.slice(0, 500) +
    "\n\nRevisá la pestaña Errores de la planilla. No se mandan más avisos por una hora.");
}

// Mail diario (disparador "resumenDiario", 9 am) SOLO si hubo errores, pagos para
// revisar o la planilla se acerca al límite de celdas.
function resumenDiario() {
  var book = ss();
  var avisos = [];
  var shE = book.getSheetByName("Errores");
  if (shE && shE.getLastRow() > 1) {
    var desde = Utilities.formatDate(new Date(Date.now() - 24 * 3600 * 1000), "GMT-3", "yyyy-MM-dd HH:mm");
    var filas = shE.getRange(2, 1, shE.getLastRow() - 1, 3).getValues().filter(function (f) {
      var fecha = f[0] instanceof Date ? Utilities.formatDate(f[0], "GMT-3", "yyyy-MM-dd HH:mm") : String(f[0]);
      return fecha >= desde;
    });
    if (filas.length) {
      avisos.push("Errores en las últimas 24 h: " + filas.length);
      filas.slice(-10).forEach(function (f) { avisos.push("  · " + f[1] + ": " + f[2]); });
    }
  }
  var pedidos = listTable("Pedidos").filter(function (r) { return low(r.estado) === "revisar pago"; });
  if (pedidos.length) {
    avisos.push("Pedidos con pago para revisar (monto distinto en Mercado Pago): " + pedidos.length);
    pedidos.slice(0, 10).forEach(function (r) { avisos.push("  · " + r.id + " · " + r.cliente); });
  }
  var celdas = 0;
  book.getSheets().forEach(function (shx) { celdas += shx.getMaxRows() * shx.getMaxColumns(); });
  if (celdas > 5000000) avisos.push("La planilla tiene " + celdas + " celdas (límite de Google: 10.000.000). Conviene archivar pedidos viejos.");
  if (!avisos.length) return "sin avisos";
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "Suple Market · avisos del sistema", avisos.join("\n") +
    "\n\nDetalle en la planilla, pestañas Errores y Pedidos.");
  return avisos.length + " avisos enviados";
}

// Precio publicado en la web a partir del precio base de la planilla.
function precioWeb(base) {
  if (!base || base <= 0) return 0;
  return Math.round(base / (1 - DESCUENTO_TRANSFERENCIA) / 100) * 100;
}

// Suma los productos de un pedido con los precios ACTUALES de la planilla.
// Mercado Pago: precio publicado. Transferencia / efectivo: precio base.
function calcularTotalPedido(items, pago) {
  var sh = sheetFor("Productos");
  var values = sh.getDataRange().getValues();
  var keysP = keysOf("Productos"), iPC = keysP.indexOf("porCaja"), iPrC = keysP.indexOf("precioCaja");
  var precios = {}, cajas = {};
  for (var r = 1; r < values.length; r++) {
    var nombre = low(values[r][0]);
    if (!nombre) continue;
    precios[nombre] = Number(values[r][3]) || 0;
    var nC = Math.floor(Number(values[r][iPC]) || 0), pC = Number(values[r][iPrC]) || 0;
    if (nC > 1 && pC > 0) cajas[nombre] = pC;
  }
  var subtotal = 0, subtotalWeb = 0;
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    var q = Math.floor(Number(it.q) || 0);
    if (q <= 0 || q > 99) throw new Error("Cantidad inválida");
    var base = precios[low(it.n)];
    if (base === undefined) throw new Error("Producto no disponible: " + String(it.n || "").slice(0, 60));
    if (it.caja) {
      // Caja cerrada: se cobra el precio de la caja (si ya no se vende por caja, rechaza).
      if (!cajas[low(it.n)]) throw new Error("Este producto ya no se vende por caja. Recargá la página: " + String(it.n || "").slice(0, 60));
      base = cajas[low(it.n)];
    }
    if (!base) throw new Error("Producto sin precio: " + String(it.n || "").slice(0, 60));
    subtotal += (pago === "Mercado Pago" ? precioWeb(base) : base) * q;
    subtotalWeb += precioWeb(base) * q;
  }
  return { subtotal: subtotal, subtotalWeb: subtotalWeb };
}

// Costo de envío según el texto que guarda el checkout ("... · Envío GBA 1 · Morón").
function envioSegunTexto(txt) {
  var t = String(txt || "");
  for (var zona in ENVIOS) {
    if (t.indexOf("Envío " + zona) !== -1) return ENVIOS[zona];
  }
  return 0; // retiro, interior (Vía Cargo a coordinar) o sin dato
}

function cleanPhone(v) {
  return String(v).replace(/^[+\-=@]+\s*/, "").trim();
}

/* ---------------------------- Club de sellos ----------------------------- */
// Cada compra pagada (web o cargada en el CRM) suma un sello al cliente; en la
// compra número META (6 por defecto) el premio (monto fijo) se descuenta solo en
// el checkout y el contador arranca de nuevo. Configuración en la Propiedad del
// Script "CLUB" (JSON: premio, meta, desde); premio 0 = club apagado.
var CLUB_META_DEFAULT = 6;

function clubConfig() {
  var c = {};
  try { c = JSON.parse(PropertiesService.getScriptProperties().getProperty("CLUB") || "{}") || {}; } catch (e) {}
  var premio = Math.max(0, Math.round(Number(c.premio) || 0));
  var meta = Math.floor(Number(c.meta) || 0);
  if (meta < 2 || meta > 20) meta = CLUB_META_DEFAULT;
  var desde = /^\d{4}-\d{2}-\d{2}$/.test(String(c.desde || "")) ? String(c.desde) : "";
  return { premio: premio, meta: meta, desde: desde, activo: premio > 0 };
}

function clubConfigGuardar(obj) {
  var premio = Math.round(Number(obj.premio) || 0);
  if (premio < 0 || premio > 10000000) throw new Error("Monto del premio inválido");
  var meta = Math.floor(Number(obj.meta) || CLUB_META_DEFAULT);
  if (meta < 2 || meta > 20) throw new Error("La meta tiene que ser entre 2 y 20 compras");
  var desde = String(obj.desde || "").trim().slice(0, 10);
  if (desde && !/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error("Fecha inválida (AAAA-MM-DD)");
  PropertiesService.getScriptProperties().setProperty("CLUB", JSON.stringify({ premio: premio, meta: meta, desde: desde }));
  return clubConfig();
}

// Teléfono normalizado para comparar: solo dígitos, sin +54 / 9 / 0 iniciales,
// últimos 10. Vacío si es muy corto.
function telefonoClave(v) {
  var d = String(v || "").replace(/\D/g, "");
  if (d.indexOf("54") === 0 && d.length > 10) d = d.slice(2);
  if (d.indexOf("9") === 0 && d.length > 10) d = d.slice(1);
  d = d.replace(/^0+/, "");
  if (d.length === 12) {
    // Número local con el 15 después del código de área (2, 3 o 4 dígitos).
    for (var k = 2; k <= 4; k++) if (d.slice(k, k + 2) === "15") { d = d.slice(0, k) + d.slice(k + 2); break; }
  }
  return d.length < 8 ? "" : d.slice(-10);
}

// Misma regla que el CRM (lib/caja.ts → pedidoCobrado): "sí" cuenta, "no" NUNCA
// cuenta (aunque el estado diga pagado) y vacío depende del estado.
function pedidoPagado(row, keys) {
  var est = low(row[keys.indexOf("estado")]);
  var cob = low(row[keys.indexOf("cobrado")]);
  if (cob === "sí" || cob === "si") return true;
  if (cob === "no") return false;
  return est === "pagado" || est === "entregado";
}

// ¿Este pedido con premio cuenta como premio usado? Sí si está pagado o
// entregado, o si es reciente (48 h: el premio queda reservado mientras se
// paga). Si quedó sin pagar más tiempo, se libera y el cliente conserva sus
// sellos (así un pedido abandonado o ajeno no le quema el premio).
var CLUB_RESERVA_MS = 48 * 3600 * 1000;
function premioUsado(row, keys) {
  if (pedidoPagado(row, keys)) return true;
  var f = Date.parse(fechaTxt(row[keys.indexOf("fecha")]).replace(" ", "T") + ":00-03:00");
  return !isFinite(f) || Date.now() - f < CLUB_RESERVA_MS;
}

// Email del pedido: columna Email o, en pedidos viejos, "Email: x" en las notas.
// ¿Este cliente (email o celular) ya tiene pedidos? Devuelve la respuesta de
// «¿Cómo nos conociste?» de su primer pedido que la tenga ("" si es de antes).
// Los pedidos cancelados no cuentan como compra.
function conocioDeCliente(email, telefono) {
  var em = low(email), tel = telefonoClave(telefono);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) em = "";
  var res = { compro: false, conocio: "" };
  if (!em && !tel) return res;
  var keys = keysOf("Pedidos");
  var data = sheetFor("Pedidos").getDataRange().getValues();
  var iTel = keys.indexOf("telefono"), iEst = keys.indexOf("estado"), iCon = keys.indexOf("conocio"), iFecha = keys.indexOf("fecha");
  var primera = "";
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var mismo = (em && emailDePedido(row, keys) === em) || (tel && telefonoClave(row[iTel]) === tel);
    if (!mismo || /cancel/i.test(String(row[iEst] || ""))) continue;
    res.compro = true;
    var c = String(row[iCon] || "").trim();
    var f = fechaTxt(row[iFecha]);
    if (c && (!res.conocio || f < primera)) { res.conocio = c; primera = f; }
  }
  return res;
}

var CONOCIO_REDES = ["Instagram", "TikTok", "YouTube"];
// Acepta solo: "Redes sociales - Instagram|TikTok|YouTube", "Redes sociales - Otra: …",
// "Conocidos" u "Otros: …". Cualquier otra cosa → "" (pedido rechazado).
function normalizarConocio(v) {
  var t = String(v == null ? "" : v).replace(/[\r\n\t]+/g, " ").trim();
  if (t === "Conocidos") return t;
  var m = /^Redes sociales - (.+)$/.exec(t);
  if (m) {
    if (CONOCIO_REDES.indexOf(m[1]) >= 0) return t;
    var o = /^Otra: (.+)$/.exec(m[1]);
    var red = o ? o[1].trim().slice(0, 60) : "";
    return red ? "Redes sociales - Otra: " + red : "";
  }
  var x = /^Otros: (.+)$/.exec(t);
  var txt = x ? x[1].trim().slice(0, 100) : "";
  return txt ? "Otros: " + txt : "";
}

function emailDePedido(row, keys) {
  var e = low(row[keys.indexOf("email")]);
  if (!e) {
    var m = String(row[keys.indexOf("notas")] || "").match(/email:\s*([^\s@,;]+@[^\s@,;]+)/i);
    if (m) e = low(m[1]);
  }
  return e;
}

// Estado del club para un cliente (por email y/o teléfono). Recorre los
// pedidos en orden: un pedido con premio reinicia el contador; los pagados
// posteriores (desde la fecha configurada) suman sellos.
function clubEstado(email, telefono) {
  var cfg = clubConfig();
  var res = { activo: cfg.activo, premio: cfg.premio, meta: cfg.meta, sellos: 0, premios: 0, premioDisponible: false, liberados: [] };
  var em = low(email), tel = telefonoClave(telefono);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) em = "";
  if (!cfg.activo || (!em && !tel)) return res;
  var keys = keysOf("Pedidos");
  var data = sheetFor("Pedidos").getDataRange().getValues();
  var iTel = keys.indexOf("telefono"), iClub = keys.indexOf("club"), iFecha = keys.indexOf("fecha"), iId = keys.indexOf("id");
  var sellos = 0, premios = 0, liberados = [];
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var mismo = (em && emailDePedido(row, keys) === em) || (tel && telefonoClave(row[iTel]) === tel);
    if (!mismo) continue;
    if (String(row[iClub] || "").indexOf("premio") === 0) {
      if (premioUsado(row, keys)) { premios++; sellos = 0; }
      else liberados.push(String(row[iId]));
      continue;
    }
    if (cfg.desde && fechaTxt(row[iFecha]).slice(0, 10) < cfg.desde) continue;
    if (pedidoPagado(row, keys)) sellos++;
  }
  res.liberados = liberados;
  res.sellos = sellos;
  res.premios = premios;
  res.premioDisponible = sellos >= cfg.meta - 1;
  return res;
}

// Resumen para el CRM: sellos y premios de cada cliente (agrupa por email y
// teléfono, unificando cuando un pedido trae los dos).
function clubResumen() {
  var cfg = clubConfig();
  var keys = keysOf("Pedidos");
  var data = sheetFor("Pedidos").getDataRange().getValues();
  var iTel = keys.indexOf("telefono"), iClub = keys.indexOf("club"), iFecha = keys.indexOf("fecha"), iNom = keys.indexOf("cliente");
  var grupos = {}, porClave = {}, nId = 0;
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var em = emailDePedido(row, keys), tel = telefonoClave(row[iTel]);
    if (!em && !tel) continue;
    var gE = em ? porClave["e:" + em] : "", gT = tel ? porClave["t:" + tel] : "";
    var g = gE || gT;
    if (!g) {
      g = "g" + (++nId);
      grupos[g] = { nombre: "", email: "", telefono: "", sellos: 0, premios: 0, ultima: "" };
    } else if (gE && gT && gE !== gT) {
      // El mismo cliente apareció por email y por teléfono: se unifica.
      var a = grupos[gE], b = grupos[gT];
      a.sellos += b.sellos; a.premios += b.premios;
      if (!a.telefono) a.telefono = b.telefono;
      if (!a.email) a.email = b.email;
      for (var k in porClave) if (porClave[k] === gT) porClave[k] = gE;
      delete grupos[gT];
      g = gE;
    }
    if (em) porClave["e:" + em] = g;
    if (tel) porClave["t:" + tel] = g;
    var gr = grupos[g];
    if (!gr.nombre && row[iNom]) gr.nombre = String(row[iNom]);
    if (!gr.email && em) gr.email = em;
    if (!gr.telefono && tel) gr.telefono = String(row[iTel]);
    if (String(row[iClub] || "").indexOf("premio") === 0) {
      if (premioUsado(row, keys)) { gr.premios++; gr.sellos = 0; gr.ultima = fechaTxt(row[iFecha]); }
      continue;
    }
    if (cfg.desde && fechaTxt(row[iFecha]).slice(0, 10) < cfg.desde) continue;
    if (pedidoPagado(row, keys)) { gr.sellos++; gr.ultima = fechaTxt(row[iFecha]); }
  }
  var lista = [];
  for (var id in grupos) {
    var x = grupos[id];
    if (x.sellos > 0 || x.premios > 0) {
      x.premioDisponible = x.sellos >= cfg.meta - 1;
      lista.push(x);
    }
  }
  lista.sort(function (a, b) { return b.sellos - a.sellos || b.premios - a.premios; });
  return { config: cfg, clientes: lista.slice(0, 500) };
}

/* -------------------------- Regalo con cupón ----------------------------- */
// El cliente deja su WhatsApp (y opcionalmente email) en /regalo y recibe un
// cupón único (SUPLE-XXXXXX) de un solo uso, con vencimiento. El descuento lo
// aplica y valida el servidor al crear el pedido. Configuración en la Propiedad
// del Script "CUPON" (JSON: tipo "monto"|"porcentaje", valor, dias); valor 0 =
// regalo apagado. Un pedido con cupón que queda sin pagar más de 48 h libera el
// cupón (igual que el premio del Club).
function cuponConfig() {
  var c = {};
  try { c = JSON.parse(PropertiesService.getScriptProperties().getProperty("CUPON") || "{}") || {}; } catch (e) {}
  var tipo = c.tipo === "porcentaje" ? "porcentaje" : "monto";
  var valor = Math.max(0, Math.round(Number(c.valor) || 0));
  if (tipo === "porcentaje" && valor > 50) valor = 50;
  var dias = Math.floor(Number(c.dias) || 30);
  if (dias < 1 || dias > 365) dias = 30;
  return { tipo: tipo, valor: valor, dias: dias, activo: valor > 0 };
}

function cuponConfigPublica() {
  var c = cuponConfig();
  return { activo: c.activo, tipo: c.tipo, valor: c.valor, dias: c.dias };
}

function cuponConfigGuardar(obj) {
  var tipo = obj.tipo === "porcentaje" ? "porcentaje" : "monto";
  var valor = Math.round(Number(obj.valor) || 0);
  if (valor < 0 || (tipo === "porcentaje" && valor > 50) || valor > 10000000) {
    throw new Error(tipo === "porcentaje" ? "El porcentaje tiene que ser entre 0 y 50" : "Monto inválido");
  }
  var dias = Math.floor(Number(obj.dias) || 30);
  if (dias < 1 || dias > 365) throw new Error("La validez tiene que ser entre 1 y 365 días");
  PropertiesService.getScriptProperties().setProperty("CUPON", JSON.stringify({ tipo: tipo, valor: valor, dias: dias }));
  return cuponConfig();
}

function codigoCuponNuevo() {
  var abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sin 0/O, 1/I/L
  for (var intento = 0; intento < 8; intento++) {
    var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + ":" + Date.now() + ":" + intento);
    var out = "";
    for (var i = 0; i < 6; i++) out += abc.charAt(((bytes[i] + 256) % 256) % abc.length);
    var cod = "SUPLE-" + out;
    if (filaCupon(cod) < 0) return cod; // nunca repetir un código existente
  }
  throw new Error("No se pudo generar el cupón. Probá de nuevo.");
}

function fechaMasDias(dias) {
  return String(Utilities.formatDate(new Date(Date.now() + dias * 86400000), "GMT-3", "yyyy-MM-dd")).slice(0, 10);
}

// Alta del regalo. Si el contacto ya pidió uno, devuelve el mismo cupón.
function leadAlta(obj) {
  var cfg = cuponConfig();
  if (!cfg.activo) throw new Error("El regalo no está disponible en este momento.");
  var nombre = String(obj.nombre || "").trim().slice(0, 80);
  var tel = telefonoClave(obj.telefono);
  if (!tel) throw new Error("Escribí tu WhatsApp con código de área (ej. 11 5555 5555).");
  var email = low(obj.email);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Email inválido");
  var origen = String(obj.origen || "web").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || "web";
  var keys = keysOf("Leads");
  var data = sheetFor("Leads").getDataRange().getValues();
  var iTel = keys.indexOf("telefono"), iEm = keys.indexOf("email"), iCod = keys.indexOf("codigo"), iVen = keys.indexOf("vence");
  for (var r = 1; r < data.length; r++) {
    if (telefonoClave(data[r][iTel]) === tel || (email && low(data[r][iEm]) === email)) {
      // Ya lo pidió: no se muestra el código completo (cualquiera podría escribir
      // un WhatsApp ajeno). Lo tiene guardado donde lo pidió o se lo reenviamos.
      var codR = String(data[r][iCod]);
      var est = cuponEstado(codR);
      return { codigo: codR.slice(0, 6) + "••••" + codR.slice(-2), vence: String(data[r][iVen] || "").slice(0, 10), tipo: cfg.tipo, valor: cfg.valor, repetido: true, enmascarado: true, disponible: est.valido, motivo: est.valido ? "" : est.motivo };
    }
  }
  var codigo = codigoCuponNuevo();
  var lead = {
    id: "lead" + Date.now() + "-" + codigo.slice(-6), // único aunque lleguen dos en el mismo milisegundo
    nombre: nombre,
    telefono: String(obj.telefono || "").trim().slice(0, 40),
    email: email,
    origen: origen,
    codigo: codigo,
    vence: fechaMasDias(cfg.dias),
    usado: "",
  };
  addRow("Leads", lead);
  return { codigo: lead.codigo, vence: lead.vence, tipo: cfg.tipo, valor: cfg.valor, repetido: false, disponible: true, motivo: "" };
}

function filaCupon(codigo) {
  var cod = String(codigo || "").trim().toUpperCase();
  if (!/^SUPLE-[A-Z0-9]{6}$/.test(cod)) return -1;
  var keys = keysOf("Leads");
  var col = keys.indexOf("codigo") + 1;
  var sh = sheetFor("Leads");
  var last = Math.max(sh.getLastRow() - 1, 0);
  if (!last) return -1;
  var vals = sh.getRange(2, col, last, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]).trim().toUpperCase() === cod) return i + 2;
  return -1;
}

// ¿El cupón se puede usar ahora? Devuelve { valido, motivo, tipo, valor, vence }.
// Con telefono/email (al crear el pedido) además exige que sea de quien lo pidió.
function cuponEstado(codigo, telefono, email, base) {
  // Los códigos que no son del regalo (SUPLE-XXXXXX) son promos generales.
  if (!/^SUPLE-/.test(String(codigo || "").trim().toUpperCase())) return promoEstado(codigo, telefono, email, base);
  var cfg = cuponConfig();
  var res = { valido: false, motivo: "", tipo: cfg.tipo, valor: cfg.valor, vence: "" };
  if (!cfg.activo) { res.motivo = "Los cupones del regalo no están activos en este momento."; return res; }
  var n = filaCupon(codigo);
  if (n < 0) { res.motivo = "El cupón no existe. Revisá que esté bien escrito."; return res; }
  var keys = keysOf("Leads");
  var row = sheetFor("Leads").getRange(n, 1, 1, keys.length).getValues()[0];
  res.vence = fechaTxt(row[keys.indexOf("vence")]).slice(0, 10);
  var hoy = String(Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd")).slice(0, 10);
  if (res.vence && res.vence < hoy) { res.motivo = "El cupón venció el " + res.vence.split("-").reverse().join("/") + "."; return res; }
  if (telefono !== undefined || email !== undefined) {
    var telL = telefonoClave(row[keys.indexOf("telefono")]), emL = low(row[keys.indexOf("email")]);
    var mismo = (telL && telL === telefonoClave(telefono)) || (emL && emL === low(email));
    if (!mismo) { res.motivo = "Este cupón es personal: usalo con el mismo WhatsApp con el que lo pediste."; return res; }
  }
  var usado = String(row[keys.indexOf("usado")] || "").trim();
  if (usado) {
    var nP = findRowById("Pedidos", usado);
    if (nP > 0) {
      var kP = keysOf("Pedidos");
      var rowP = sheetFor("Pedidos").getRange(nP, 1, 1, kP.length).getValues()[0];
      // Pagado, entregado o reciente (reservado 48 h): ya se usó.
      if (premioUsado(rowP, kP)) { res.motivo = "Este cupón ya se usó."; return res; }
    }
    // El pedido se borró o quedó sin pagar más de 48 h: el cupón vuelve a servir.
  }
  res.valido = true;
  return res;
}

function cuponPublico(codigo) {
  var e = cuponEstado(codigo);
  return { valido: e.valido, motivo: e.motivo, tipo: e.tipo, valor: e.valor, vence: e.vence, minimo: e.minimo || 0 };
}

/* ------------------------ Códigos promocionales -------------------------- */
// Códigos generales que el dueño crea en el CRM (pestaña Promos). Cualquiera
// los puede usar, con los límites que se elijan. El descuento lo calcula y
// valida el servidor al crear el pedido, igual que el cupón del regalo.
var PROMO_CODIGO = /^[A-Z0-9][A-Z0-9-]{2,19}$/;

function promoNormCodigo(v) {
  return String(v || "").trim().toUpperCase().replace(/\s+/g, "");
}

// Limpia y valida lo que manda el CRM al crear o editar un código.
function promoValidar(obj, id) {
  var o = {};
  if (obj.codigo !== undefined) {
    var cod = promoNormCodigo(obj.codigo);
    if (!PROMO_CODIGO.test(cod)) throw new Error("El código tiene que tener de 3 a 20 letras o números (sin espacios).");
    if (/^SUPLE-/.test(cod)) throw new Error("Los códigos que empiezan con SUPLE- son del regalo: elegí otro.");
    var filas = listTable("Promos");
    for (var i = 0; i < filas.length; i++) {
      if (promoNormCodigo(filas[i].codigo) === cod && String(filas[i].id) !== String(id || "")) throw new Error("Ya existe el código " + cod + ".");
    }
    o.codigo = cod;
  }
  if (obj.tipo !== undefined) o.tipo = obj.tipo === "porcentaje" ? "porcentaje" : "monto";
  if (obj.valor !== undefined) {
    var v = Math.round(Number(obj.valor) || 0);
    var tipo = o.tipo || obj.tipo;
    if (v <= 0) throw new Error("Poné cuánto descuenta el código.");
    if (tipo === "porcentaje" && v > 50) throw new Error("El porcentaje tiene que ser entre 1 y 50.");
    if (v > 10000000) throw new Error("Monto inválido");
    o.valor = v;
  }
  if (obj.minimo !== undefined) o.minimo = Math.max(0, Math.round(Number(obj.minimo) || 0));
  if (obj.maxUsos !== undefined) o.maxUsos = Math.max(0, Math.floor(Number(obj.maxUsos) || 0));
  if (obj.vence !== undefined) {
    var ve = String(obj.vence || "").trim().slice(0, 10);
    if (ve && !/^\d{4}-\d{2}-\d{2}$/.test(ve)) throw new Error("Fecha de vencimiento inválida");
    o.vence = ve;
  }
  if (obj.unaPorCliente !== undefined) o.unaPorCliente = low(obj.unaPorCliente) === "sí" || obj.unaPorCliente === true ? "sí" : "no";
  if (obj.activo !== undefined) o.activo = low(obj.activo) === "no" || obj.activo === false ? "no" : "sí";
  if (obj.notas !== undefined) o.notas = String(obj.notas || "").slice(0, 300);
  if (obj.id !== undefined && !id) o.id = String(obj.id);
  if (!id && (!o.codigo || !o.valor)) throw new Error("Falta el código o el descuento.");
  if (!id && o.activo === undefined) o.activo = "sí";
  if (!id && o.unaPorCliente === undefined) o.unaPorCliente = "no";
  if (!id && !o.tipo) o.tipo = "monto";
  return o;
}

// Pedidos que cuentan como uso del código: pagados, entregados o recientes
// (reservado 48 h). Uno que quedó sin pagar más de 48 h no cuenta.
function promoUsos(cod) {
  var keys = keysOf("Pedidos");
  var data = sheetFor("Pedidos").getDataRange().getValues();
  var iC = keys.indexOf("cupon"), out = [];
  for (var r = 1; r < data.length; r++) {
    var c = String(data[r][iC] || "").trim().toUpperCase();
    if (c.split(" ")[0] !== cod) continue;
    if (premioUsado(data[r], keys)) out.push({ tel: telefonoClave(data[r][keys.indexOf("telefono")]), email: emailDePedido(data[r], keys) });
  }
  return out;
}

// ¿El código promocional se puede usar ahora? Con base (importe de los
// productos) controla la compra mínima; con telefono/email, "uno por cliente".
function promoEstado(codigo, telefono, email, base) {
  var cod = promoNormCodigo(codigo);
  var res = { valido: false, motivo: "", tipo: "monto", valor: 0, vence: "", minimo: 0 };
  if (!PROMO_CODIGO.test(cod)) { res.motivo = "El cupón no existe. Revisá que esté bien escrito."; return res; }
  var filas = listTable("Promos"), pr = null;
  for (var i = 0; i < filas.length; i++) if (promoNormCodigo(filas[i].codigo) === cod) { pr = filas[i]; break; }
  if (!pr) { res.motivo = "El cupón no existe. Revisá que esté bien escrito."; return res; }
  res.tipo = pr.tipo === "porcentaje" ? "porcentaje" : "monto";
  res.valor = Math.max(0, Math.round(Number(pr.valor) || 0));
  if (res.tipo === "porcentaje" && res.valor > 50) res.valor = 50;
  res.minimo = Math.max(0, Math.round(Number(pr.minimo) || 0));
  res.vence = fechaTxt(pr.vence).slice(0, 10);
  if (low(pr.activo) === "no" || res.valor <= 0) { res.motivo = "Este código no está activo en este momento."; return res; }
  var hoy = String(Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd")).slice(0, 10);
  if (res.vence && res.vence < hoy) { res.motivo = "El código venció el " + res.vence.split("-").reverse().join("/") + "."; return res; }
  var usos = promoUsos(cod);
  var max = Math.max(0, Math.floor(Number(pr.maxUsos) || 0));
  if (max > 0 && usos.length >= max) { res.motivo = "Este código ya se agotó."; return res; }
  if (low(pr.unaPorCliente) === "sí" && (telefono !== undefined || email !== undefined)) {
    var tel = telefonoClave(telefono), em = low(email);
    for (var u = 0; u < usos.length; u++) {
      if ((tel && usos[u].tel === tel) || (em && usos[u].email === em)) { res.motivo = "Ya usaste este código en otra compra."; return res; }
    }
  }
  if (base !== undefined && res.minimo > 0 && base < res.minimo) {
    res.motivo = "Este código vale para compras desde $" + String(res.minimo).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " en productos.";
    return res;
  }
  res.valido = true;
  return res;
}

// Descuento del cupón sobre el importe de los productos (sin envío).
function cuponDescuento(cu, base) {
  if (base <= 0) return 0;
  return cu.tipo === "porcentaje" ? Math.round((base * cu.valor) / 100) : cu.valor;
}

function marcarCuponUsado(codigo, pedidoId) {
  var n = filaCupon(codigo);
  if (n < 0) return;
  var keys = keysOf("Leads");
  var celda = sheetFor("Leads").getRange(n, keys.indexOf("usado") + 1);
  var anterior = String(celda.getValue() || "").trim();
  if (anterior && anterior !== pedidoId) quitarDescuentoPedido(anterior, "cupon", pedidoId);
  celda.setValue(pedidoId);
}

// Un pedido sin pagar perdió su descuento (cupón o premio) porque se liberó y
// se usó en otro: vuelve al precio completo y queda anotado. Si después llega
// un pago por el monto viejo, el webhook lo marca "revisar pago".
function quitarDescuentoPedido(id, campo, nuevoPedido) {
  var n = findRowById("Pedidos", id);
  if (n < 0) return;
  var keys = keysOf("Pedidos");
  var row = sheetFor("Pedidos").getRange(n, 1, 1, keys.length).getValues()[0];
  if (pedidoPagado(row, keys)) return;
  var txt = String(row[keys.indexOf(campo)] || "");
  var m = txt.match(/\$(\d+)/);
  if (!m) return;
  var cambios = {};
  cambios[campo] = "liberado"; // "" no pisa la celda (updateRowByNumber ignora vacíos)
  cambios.monto = (Number(row[keys.indexOf("monto")]) || 0) + Number(m[1]);
  var notas = String(row[keys.indexOf("notas")] || "");
  cambios.notas = (notas ? notas + " · " : "") + "Sin " + (campo === "cupon" ? "cupón" : "premio del Club") + " ($" + m[1] + "): se liberó a las 48 h y se usó en " + nuevoPedido;
  updateRowByNumber("Pedidos", n, cambios);
}

/* --------------------------------- Caja ---------------------------------- */
// "Plata disponible" del CRM: el usuario carga cuánto tiene en efectivo, en el
// banco (transferencias) y en Mercado Pago en un momento dado; el CRM suma las
// ventas cobradas y resta las compras cargadas DESPUÉS de ese momento. Se guarda
// en la Propiedad del Script "CAJA" (JSON). "pendientes": pedidos sin cobrar al
// guardar, que se suman si se cobran después.
function cajaConfig() {
  var c = null;
  try { c = JSON.parse(PropertiesService.getScriptProperties().getProperty("CAJA") || "null"); } catch (e) {}
  if (!c || !c.desde) return { configurada: false, desde: 0, efectivo: 0, transferencia: 0, mercadopago: 0, pendientes: [] };
  return {
    configurada: true,
    desde: Number(c.desde) || 0,
    efectivo: Number(c.efectivo) || 0,
    transferencia: Number(c.transferencia) || 0,
    mercadopago: Number(c.mercadopago) || 0,
    pendientes: Array.isArray(c.pendientes) ? c.pendientes : [],
  };
}

function cajaGuardar(obj) {
  var monto = function (v) {
    var n = Math.round(Number(v) * 100) / 100;
    if (!isFinite(n) || Math.abs(n) > 1e10) throw new Error("Monto inválido");
    return n;
  };
  var pend = (Array.isArray(obj.pendientes) ? obj.pendientes : [])
    .map(function (x) { return String(x).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40); })
    .filter(Boolean)
    .slice(0, 300);
  var c = {
    desde: Date.now(), // lo fija el servidor: cuentan los movimientos cargados después
    efectivo: monto(obj.efectivo),
    transferencia: monto(obj.transferencia),
    mercadopago: monto(obj.mercadopago),
    pendientes: pend,
  };
  PropertiesService.getScriptProperties().setProperty("CAJA", JSON.stringify(c));
  return cajaConfig();
}

/* ------------------------------ Productos -------------------------------- */

// ¿Es "sí"? Acepta sí/si/true/x/1.
function parseSiNo(v) {
  if (v === true) return true;
  var s = String(v).trim().toLowerCase();
  return s === "si" || s === "sí" || s === "true" || s === "x" || s === "1";
}
function siNo(v) {
  return parseSiNo(v) ? "sí" : "no";
}

// Devuelve los productos completos de la planilla.
// conCostos: true solo para el CRM (con token). La tienda pública no recibe
// costo ni costoMoneda.
function listProductos(conCostos) {
  var sh = sheetFor("Productos");
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  var list = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    var nombre = String(row[0] || "").trim();
    if (!nombre) continue;
    list.push({
      nombre: nombre,
      marca: String(row[1] || "").trim(),
      categoria: String(row[2] || "").trim(),
      precio: Number(row[3]) || 0,
      precioML: row[4] === "" || row[4] == null ? 0 : Number(row[4]) || 0,
      variantes: String(row[5] || "").trim(),
      stock: row[6] === "" || row[6] == null ? true : parseSiNo(row[6]),
      destacado: parseSiNo(row[7]),
      costo: row[8] === "" || row[8] == null ? 0 : Number(row[8]) || 0,
      costoMoneda: String(row[9] || "").trim().toUpperCase() === "USD" ? "USD" : "ARS",
      imagen: String(row[10] || "").trim(),
      cantidad: row[11] === "" || row[11] == null ? 0 : Number(row[11]) || 0,
      variantesFotos: String(row[12] || "").trim(),
      descripcion: String(row[13] || "").trim(),
      modoUso: String(row[14] || "").trim(),
      infoNutricional: String(row[15] || "").trim(),
      ingredientes: String(row[16] || "").trim(),
      combo: String(row[17] || "").trim(),
      porCaja: Number(row[18]) || 0,
      precioCaja: Number(row[19]) || 0,
      analisisPrecio: String(row[20] || "").trim(),
    });
  }
  if (!conCostos) {
    for (var j = 0; j < list.length; j++) {
      delete list[j].costo;
      delete list[j].costoMoneda;
      delete list[j].analisisPrecio;
    }
  }
  return list;
}

// Crea o actualiza una fila de precio, cruzando por nombre.
function saveProducto(obj) {
  if (!obj.nombre) throw new Error("Falta el nombre del producto");
  var n = findRowById("Productos", obj.nombre);
  if (n > 0) {
    protegerStockProducto(n, obj);
    return updateRow("Productos", obj.nombre, obj);
  }
  delete obj.stockAntes;
  return addRow("Productos", obj);
}

// Firma comparable del stock de un producto: "Vainilla:3, Chocolate:2|5".
// Ignora espacios y el orden de escritura de los números ("3" = 3).
function firmaStock(variantes, cantidad) {
  var vs = String(variantes == null ? "" : variantes).split(",").map(function (s) {
    s = s.trim();
    if (!s) return "";
    var i = s.lastIndexOf(":");
    if (i < 0) return s;
    var q = s.slice(i + 1).trim();
    return s.slice(0, i).trim() + ":" + (q === "" || isNaN(Number(q)) ? q : Number(q));
  }).filter(function (s) { return s; });
  var c = cantidad === "" || cantidad == null || isNaN(Number(cantidad)) ? 0 : Number(cantidad);
  return vs.join(", ") + "|" + c;
}

// El CRM manda el stock completo (todas las variantes) cada vez que guarda un
// producto, con lo que tenía en pantalla. Si mientras tanto el stock de la
// planilla cambió (una venta, una compra, otro celu), ese guardado lo pisaba
// con números viejos. Con "stockAntes" (lo que el CRM tenía cargado) se compara:
//  - nadie lo cambió → se guarda normal;
//  - cambió y este guardado NO toca el stock → se conserva el de la planilla;
//  - cambió y este guardado SÍ cambia el stock → se rechaza para no pisarlo.
// Sin stockAntes (CRM viejo en caché) se guarda como antes. Los combos no
// tienen stock propio (sale de sus productos), así que no se controlan.
function protegerStockProducto(n, obj) {
  var antesRaw = obj.stockAntes;
  delete obj.stockAntes;
  if (antesRaw === undefined || antesRaw === null || antesRaw === "") return;
  var antes;
  try { antes = typeof antesRaw === "string" ? JSON.parse(antesRaw) : antesRaw; } catch (e) { return; }
  if (!antes || typeof antes !== "object") return;
  var keys = keysOf("Productos");
  var row = sheetFor("Productos").getRange(n, 1, 1, keys.length).getValues()[0];
  var comboFila = String(row[keys.indexOf("combo")] || "").trim();
  var comboNuevo = String(obj.combo || "").trim();
  if ((comboFila && comboFila !== "[]") || (comboNuevo && comboNuevo !== "[]")) return;
  var tocaStock = obj.hasOwnProperty("variantes") || obj.hasOwnProperty("cantidad");
  if (!tocaStock) return;
  var actual = firmaStock(row[keys.indexOf("variantes")], row[keys.indexOf("cantidad")]);
  var vista = firmaStock(antes.variantes, antes.cantidad);
  var nueva = firmaStock(
    obj.hasOwnProperty("variantes") ? obj.variantes : row[keys.indexOf("variantes")],
    obj.hasOwnProperty("cantidad") ? obj.cantidad : row[keys.indexOf("cantidad")]
  );
  if (actual === vista || actual === nueva) return;
  if (nueva === vista) {
    // Este guardado no cambia el stock: queda el de la planilla (y su "Stock").
    delete obj.variantes;
    delete obj.cantidad;
    delete obj.stock;
    return;
  }
  var partes = actual.split("|");
  throw new Error("STOCK_CAMBIO: el stock de «" + obj.nombre + "» cambió mientras lo editabas (ahora: " +
    (partes[0] ? partes[0] + ", " : "") + "total " + partes[1] +
    "). No se guardó para no pisarlo: se recargaron los datos, revisalo y volvé a guardar.");
}

/* ------------------------------ Imágenes --------------------------------- */

/* =================== COMPRAS: ARCHIVOS Y LECTURA CON CLAUDE =============== */

// Las fotos, PDFs y planillas de las compras se guardan en Drive (privado) y se
// leen con Claude, que devuelve los productos con cantidades y precios. La clave
// va en Propiedades del script (ANTHROPIC_API_KEY), nunca en la web.
var CLAUDE_MODEL = "claude-haiku-5-5"; // el más barato: alcanza para leer facturas y listas
var CARPETA_COMPRAS = "Compras Suple Market";
var COMPRA_ARCHIVO_MAX_B64 = 20000000; // ~15 MB de archivo
var COMPRA_TEXTO_MAX = 200000;

var PROMPT_COMPRA = [
  "Leés compras de mercadería de Suple Market, una tienda de suplementos deportivos de Argentina.",
  "Te llega una factura, remito, presupuesto, lista de precios o un mensaje escrito por el dueño con lo que compró a un proveedor.",
  "Devolvé un renglón por cada producto comprado:",
  "- marca: la marca del producto (ej: ENA, Star Nutrition, Granger). Vacío si no figura.",
  "- producto: el nombre limpio con presentación y tamaño, sin la marca (ej: \"Creatina Micronizada 300 g\").",
  "- variante: sabor o color si figura (ej: Vainilla); vacío si no tiene.",
  "- cantidad: unidades compradas. Si dice cajas o bultos y aclara cuántas unidades trae cada uno, pasalo a unidades y aclaralo en notas.",
  "- precioUnitario: lo que se paga por unidad en pesos. Los números argentinos usan punto de miles y coma decimal (\"15.121,80\" = 15121.8).",
  "  Si los precios figuran sin IVA y el IVA se suma al final, o hay un descuento general, repartilo proporcionalmente para dar el precio final por unidad y contalo en notas.",
  "  Si solo figura el subtotal del renglón, dividilo por la cantidad. Si no hay precio, poné 0.",
  "- catalogo: si el producto es uno de la lista del catálogo de la tienda, copiá exactamente su valor (lo que está entre comillas, incluye \"||\" y la variante). Si no estás seguro o no está, dejalo vacío.",
  "proveedor: quién vende (el emisor), nunca Suple Market. fecha: la del comprobante en formato AAAA-MM-DD, o vacío. total: el total del comprobante, o 0 si no figura.",
  "No inventes productos ni precios: si algo no se lee bien, poné lo que se entienda y explicalo en dudas.",
  "Si no es una compra de mercadería, devolvé items vacío y explicalo en dudas.",
].join("\n");

var SCHEMA_COMPRA = {
  type: "object",
  properties: {
    proveedor: { type: "string" },
    fecha: { type: "string" },
    total: { type: "number" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          marca: { type: "string" },
          producto: { type: "string" },
          variante: { type: "string" },
          cantidad: { type: "number" },
          precioUnitario: { type: "number" },
          catalogo: { type: "string" },
        },
        required: ["marca", "producto", "variante", "cantidad", "precioUnitario", "catalogo"],
        additionalProperties: false,
      },
    },
    notas: { type: "string" },
    dudas: { type: "string" },
  },
  required: ["proveedor", "fecha", "total", "items", "notas", "dudas"],
  additionalProperties: false,
};

// Llega por POST (no-cors: el CRM no ve la respuesta), así que el resultado se
// guarda en caché con el id de trabajo y el CRM lo consulta con compra_archivo_estado.
function compraArchivo(p) {
  var job = idTrabajo(p.job);
  if (!job) return { ok: false, error: "Falta el id de trabajo" };
  var res;
  try {
    res = procesarArchivoCompra(p);
  } catch (err) {
    registrarError("compra_archivo", err, { nombre: p.nombre, tipo: p.tipo });
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  var txt = JSON.stringify(res);
  if (txt.length > 95000) txt = JSON.stringify({ ok: false, archivo: res.archivo, error: "El comprobante tiene demasiados productos: subilo en partes." });
  CacheService.getScriptCache().put("cjob_" + job, txt, 21600);
  return res;
}

function compraArchivoEstado(p) {
  var job = idTrabajo(p.job);
  var v = job && CacheService.getScriptCache().get("cjob_" + job);
  return v ? JSON.parse(v) : { ok: true, pendiente: true };
}

function idTrabajo(v) {
  return String(v || "").replace(/[^\w-]/g, "").slice(0, 60);
}

function procesarArchivoCompra(p) {
  var nombre = String(p.nombre || "").replace(/[\\\/:*?"<>|]/g, " ").trim().slice(0, 120);
  var tipo = String(p.tipo || "application/octet-stream").slice(0, 100);
  var data = String(p.data || "");
  var texto = String(p.texto || "").slice(0, COMPRA_TEXTO_MAX);
  if (!data && !texto.trim()) throw new Error("No llegó ningún archivo ni texto");
  if (data.length > COMPRA_ARCHIVO_MAX_B64) throw new Error("El archivo es muy pesado (máximo 15 MB)");
  var out = { ok: true };
  if (data) out.archivo = guardarArchivoCompra(Utilities.base64Decode(data), tipo, nombre || "archivo");
  if (p.analizar !== false && p.analizar !== "no") {
    // Si la lectura falla, el archivo igual queda guardado y adjunto a la compra.
    try {
      out.analisis = leerCompraConClaude(texto ? "" : tipo, data, texto, p.catalogo, nombre);
    } catch (err) {
      if (!out.archivo) throw err;
      registrarError("compra_archivo", err, { nombre: nombre, tipo: tipo });
      out.errorLectura = String(err && err.message ? err.message : err);
    }
  }
  return out;
}

function guardarArchivoCompra(bytes, tipo, nombre) {
  var it = DriveApp.getFoldersByName(CARPETA_COMPRAS);
  var carpeta = it.hasNext() ? it.next() : DriveApp.createFolder(CARPETA_COMPRAS);
  var stamp = Utilities.formatDate(new Date(), "America/Argentina/Buenos_Aires", "yyyy-MM-dd HH.mm");
  var f = carpeta.createFile(Utilities.newBlob(bytes, tipo, stamp + " - " + nombre));
  return { id: f.getId(), nombre: nombre, tipo: tipo, url: f.getUrl() };
}

function leerCompraConClaude(tipo, b64, texto, catalogo, nombre) {
  var key = PropertiesService.getScriptProperties().getProperty("ANTHROPIC_API_KEY");
  if (!key) throw new Error("Falta la clave de Claude: cargá ANTHROPIC_API_KEY en Propiedades del script.");
  var bloque;
  if (texto) {
    bloque = { type: "text", text: (nombre ? "Contenido de \"" + nombre + "\":\n\n" : "Compra escrita por el dueño:\n\n") + texto };
  } else if (tipo === "application/pdf") {
    bloque = { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } };
  } else if (/^image\/(jpeg|png|gif|webp)$/.test(tipo)) {
    bloque = { type: "image", source: { type: "base64", media_type: tipo, data: b64 } };
  } else {
    throw new Error("Ese tipo de archivo no se puede leer. Subí una foto, un PDF, un Excel, un Word o un CSV.");
  }
  var cat = (Array.isArray(catalogo) ? catalogo : []).slice(0, 800).map(function (c) { return String(c).slice(0, 200); });
  var body = {
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA_COMPRA } },
    system: PROMPT_COMPRA,
    messages: [{
      role: "user",
      content: [bloque, { type: "text", text: "Catálogo de la tienda:\n" + (cat.join("\n") || "(vacío)") + "\n\nDevolvé los productos de esta compra." }],
    }],
  };
  var r = UrlFetchApp.fetch("https://api.anthropic.com/v1/messages", {
    method: "post",
    contentType: "application/json",
    headers: { "x-api-key": key, "anthropic-version": "2026-10-21" },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  var code = r.getResponseCode();
  var j = {};
  try { j = JSON.parse(r.getContentText()); } catch (e) {}
  if (code !== 200) {
    var msg = j.error && j.error.message ? j.error.message : "error " + code;
    if (code === 401) msg = "la clave de Claude no es válida";
    else if (code === 429 || code >= 500) msg = "Claude está ocupado, probá de nuevo en un minuto";
    throw new Error("No se pudo leer: " + msg);
  }
  if (j.stop_reason === "refusal") throw new Error("No se pudo leer este archivo.");
  if (j.stop_reason === "max_tokens") throw new Error("El comprobante es muy largo: subilo en partes (una foto por página).");
  var txt = (j.content || []).filter(function (b) { return b.type === "text"; }).map(function (b) { return b.text; }).join("");
  var a;
  try { a = JSON.parse(txt); } catch (e) { throw new Error("No se pudo entender la respuesta de Claude."); }
  return limpiarAnalisisCompra(a);
}

// Normaliza lo que devuelve Claude (tipos, largos y números válidos).
function limpiarAnalisisCompra(a) {
  var s = function (v, n) { return String(v == null ? "" : v).trim().slice(0, n || 200); };
  var n = function (v) { var x = Number(v); return isFinite(x) && x > 0 ? Math.round(x * 100) / 100 : 0; };
  var fecha = s(a && a.fecha, 10);
  return {
    proveedor: s(a && a.proveedor, 80),
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : "",
    total: n(a && a.total),
    items: ((a && a.items) || []).slice(0, 200).map(function (i) {
      return { marca: s(i.marca, 60), producto: s(i.producto, 140), variante: s(i.variante, 60), cantidad: Math.round(n(i.cantidad)), precioUnitario: n(i.precioUnitario), catalogo: s(i.catalogo, 200) };
    }).filter(function (i) { return i.producto; }),
    notas: s(a && a.notas, 600),
    dudas: s(a && a.dudas, 600),
  };
}

// Sube una imagen (base64) al repo de GitHub en public/productos/ y guarda el
// link en la columna "imagen" del producto. El token va en Propiedades del
// script como GITHUB_TOKEN (NO en el código).
function subirImagen(p) {
  if (!p.nombre || !p.data) return { ok: false, error: "Faltan datos" };
  var token = PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
  if (!token) return { ok: false, error: "Falta GITHUB_TOKEN en Propiedades del script" };
  var path = "public/productos/" + slugImagen(p.nombre) + "-" + Date.now() + ".jpg";
  var api = "https://api.github.com/repos/" + GITHUB_REPO + "/contents/" + path;
  var res = UrlFetchApp.fetch(api, {
    method: "put",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "User-Agent": "suplemarket-crm",
    },
    payload: JSON.stringify({
      message: "foto: " + p.nombre,
      content: p.data, // ya viene en base64
      branch: GITHUB_BRANCH,
    }),
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    return { ok: false, error: "GitHub " + code + ": " + res.getContentText().slice(0, 180) };
  }
  var url =
    "https://raw.githubusercontent.com/" + GITHUB_REPO + "/" + GITHUB_BRANCH + "/" + path;

  // Foto de una CATEGORÍA.
  if (p.categoria) {
    var cn = findRowById("Categorias", p.categoria);
    if (cn > 0) updateRowByNumber("Categorias", cn, { imagen: url });
    else addRow("Categorias", { nombre: p.categoria, imagen: url });
    return { ok: true, url: url };
  }

  var n = findRowById("Productos", p.nombre);
  if (n < 0) {
    if (p.variante) addRow("Productos", { nombre: p.nombre, variantesFotos: JSON.stringify(mapVar(p.variante, [url])) });
    else addRow("Productos", { nombre: p.nombre, imagen: url });
    return { ok: true, url: url };
  }
  var sh = sheetFor("Productos");
  var keys = keysOf("Productos");
  if (p.variante) {
    // Varias fotos por variante → array.
    var iVF = keys.indexOf("variantesFotos");
    var vf = {};
    try { vf = JSON.parse(sh.getRange(n, iVF + 1).getValue() || "{}"); } catch (e1) {}
    var arr = vf[p.variante];
    if (Object.prototype.toString.call(arr) !== "[object Array]") arr = arr ? [arr] : [];
    arr.push(url);
    vf[p.variante] = arr;
    sh.getRange(n, iVF + 1).setValue(JSON.stringify(vf));
  } else {
    // Galería del producto: agrega a la lista (separada por "|").
    var iImg = keys.indexOf("imagen");
    var cur = String(sh.getRange(n, iImg + 1).getValue() || "").trim();
    sh.getRange(n, iImg + 1).setValue(cur ? cur + "|" + url : url);
  }
  return { ok: true, url: url };
}

function mapVar(k, v) {
  var o = {};
  o[k] = v;
  return o;
}

// Borra la referencia a una foto (no borra el archivo de GitHub).
function borrarImagen(p) {
  // Foto de una categoría.
  if (p.categoria) {
    var cn = findRowById("Categorias", p.categoria);
    if (cn > 0) updateRowByNumber("Categorias", cn, { imagen: " " });
    return { ok: true };
  }
  if (!p.nombre) return { ok: false, error: "Falta el producto" };
  var n = findRowById("Productos", p.nombre);
  if (n < 0) return { ok: false, error: "Producto no encontrado" };
  var sh = sheetFor("Productos");
  var keys = keysOf("Productos");
  if (p.variante) {
    var iVF = keys.indexOf("variantesFotos");
    var vf = {};
    try { vf = JSON.parse(sh.getRange(n, iVF + 1).getValue() || "{}"); } catch (e2) {}
    if (p.url) {
      // Quita una foto puntual de esa variante.
      var arr = vf[p.variante];
      if (Object.prototype.toString.call(arr) !== "[object Array]") arr = arr ? [arr] : [];
      arr = arr.filter(function (u) { return u && !mismaImagen(u, p.url); });
      if (arr.length) vf[p.variante] = arr;
      else delete vf[p.variante];
    } else {
      delete vf[p.variante]; // quita todas las de esa variante
    }
    sh.getRange(n, iVF + 1).setValue(JSON.stringify(vf));
  } else if (p.url) {
    var iImg = keys.indexOf("imagen");
    var list = String(sh.getRange(n, iImg + 1).getValue() || "")
      .split("|")
      .map(function (s) { return s.trim(); })
      .filter(function (u) { return u && !mismaImagen(u, p.url); });
    sh.getRange(n, iImg + 1).setValue(list.join("|"));
  }
  return { ok: true };
}

// Compara dos URLs de imagen por NOMBRE DE ARCHIVO: la web puede mandar la
// ruta local ("/productos/x.jpg") y la planilla guarda la URL completa de
// GitHub. Así borrar una foto funciona siempre.
function mismaImagen(a, b) {
  var fa = String(a || "").split("?")[0].split("/").pop();
  var fb = String(b || "").split("?")[0].split("/").pop();
  return !!fa && fa === fb;
}

function slugImagen(s) {
  return (
    String(s)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "producto"
  );
}

// Sube el comprobante de transferencia de un pedido a GitHub y guarda el link
// en la columna Comprobante del pedido.
function subirComprobante(p) {
  if (!p.pedido || !p.data) return { ok: false, error: "Faltan datos" };
  var data = String(p.data);
  // Solo JPEG (la web lo convierte siempre a JPEG) y con un tamaño acotado.
  if (data.indexOf("/9j/") !== 0 || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) {
    return { ok: false, error: "El comprobante tiene que ser una imagen JPEG" };
  }
  if (data.length > COMPROBANTE_MAX_B64) return { ok: false, error: "La imagen es demasiado grande" };
  // Solo pedidos reales por transferencia que todavía no estén cobrados.
  var nPed = findRowById("Pedidos", p.pedido);
  if (nPed < 0) return { ok: false, error: "Pedido no encontrado" };
  var keysPed = keysOf("Pedidos");
  var rowPed = sheetFor("Pedidos").getRange(nPed, 1, 1, keysPed.length).getValues()[0];
  if (String(rowPed[keysPed.indexOf("pago")] || "").trim() !== "Transferencia") {
    return { ok: false, error: "Este pedido no es por transferencia" };
  }
  if (low(rowPed[keysPed.indexOf("estado")]) === "pagado" || low(rowPed[keysPed.indexOf("cobrado")]) === "sí") {
    return { ok: false, error: "El pedido ya está cobrado" };
  }
  // Se guarda en una carpeta PRIVADA de Drive (solo la ve el dueño). En la
  // planilla queda "drive:<id>" y el CRM la pide con comprobante_ver (con token).
  var blob = Utilities.newBlob(Utilities.base64Decode(data), "image/jpeg", slugImagen(p.pedido) + "-" + Date.now() + ".jpg");
  var file = carpetaComprobantes().createFile(blob);
  updateRowByNumber("Pedidos", nPed, { comprobante: "drive:" + file.getId() });
  return { ok: true };
}

var COMPROBANTES_CARPETA = "Suple Market - Comprobantes (privado)";

function carpetaComprobantes() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("COMPROBANTES_CARPETA_ID");
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) {}
  }
  var it = DriveApp.getFoldersByName(COMPROBANTES_CARPETA);
  var carpeta = it.hasNext() ? it.next() : DriveApp.createFolder(COMPROBANTES_CARPETA);
  props.setProperty("COMPROBANTES_CARPETA_ID", carpeta.getId());
  return carpeta;
}

// Solo el CRM (con token): devuelve la foto del comprobante de un pedido.
function comprobanteVer(p) {
  var n = findRowById("Pedidos", p.id);
  if (n < 0) return { ok: false, error: "Pedido no encontrado" };
  var keys = keysOf("Pedidos");
  var ref = String(sheetFor("Pedidos").getRange(n, keys.indexOf("comprobante") + 1).getValue() || "").trim();
  var m = /^drive:([A-Za-z0-9_-]+)$/.exec(ref);
  if (!m) return { ok: false, error: "Este pedido no tiene comprobante guardado en Drive" };
  var f = DriveApp.getFileById(m[1]);
  return { ok: true, data: "data:image/jpeg;base64," + Utilities.base64Encode(f.getBlob().getBytes()), drive: "https://drive.google.com/file/d/" + m[1] + "/view" };
}

// Una sola vez (desde el editor): pasa a Drive los comprobantes viejos que se
// guardaban en el repo (public/comprobantes) y deja "drive:<id>" en el pedido.
function migrarComprobantes() {
  var token = PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
  var sh = sheetFor("Pedidos");
  var keys = keysOf("Pedidos");
  var col = keys.indexOf("comprobante") + 1;
  var vals = sh.getRange(2, col, Math.max(1, sh.getLastRow() - 1), 1).getValues();
  var hechos = 0, fallas = [];
  for (var i = 0; i < vals.length; i++) {
    var ref = String(vals[i][0] || "");
    var m = /(public\/)?comprobantes\/([^?#\s]+\.jpg)/.exec(ref);
    if (!m) continue;
    var res = UrlFetchApp.fetch("https://api.github.com/repos/" + GITHUB_REPO + "/contents/public/comprobantes/" + m[2] + "?ref=" + GITHUB_BRANCH, {
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github.raw", "User-Agent": "suplemarket-crm" },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) { fallas.push(m[2] + " (" + res.getResponseCode() + ")"); continue; }
    var file = carpetaComprobantes().createFile(res.getBlob().setName(m[2]).setContentType("image/jpeg"));
    sh.getRange(i + 2, col).setValue("drive:" + file.getId());
    hechos++;
  }
  var msg = "Comprobantes pasados a Drive: " + hechos + (fallas.length ? " · fallaron: " + fallas.join(", ") : "");
  Logger.log(msg);
  return msg;
}

/* ----------------------------- Mercado Pago ------------------------------ */

// Crea una preferencia de pago (Checkout Pro) y devuelve el link (init_point).
// El Access Token va en Propiedades del script como MP_ACCESS_TOKEN (NO en el
// código ni en la web).
function mpCrearPreferencia(p) {
  var token = PropertiesService.getScriptProperties().getProperty("MP_ACCESS_TOKEN");
  if (!token) return { ok: false, error: "Falta MP_ACCESS_TOKEN en Propiedades del script" };
  // El monto NO se toma de la web: se lee del pedido ya guardado en la planilla
  // (cuyo total se validó al crearlo).
  var nPed = findRowById("Pedidos", p.pedido);
  if (nPed < 0) return { ok: false, error: "Pedido no encontrado" };
  var keysPed = keysOf("Pedidos");
  var rowPed = sheetFor("Pedidos").getRange(nPed, 1, 1, keysPed.length).getValues()[0];
  if (String(rowPed[keysPed.indexOf("pago")] || "").trim() !== "Mercado Pago") {
    return { ok: false, error: "Este pedido no es por Mercado Pago" };
  }
  if (low(rowPed[keysPed.indexOf("estado")]) === "pagado") return { ok: false, error: "El pedido ya está pagado" };
  var monto = Number(rowPed[keysPed.indexOf("monto")]) || 0;
  if (monto <= 0) return { ok: false, error: "Monto inválido" };
  var exec = "";
  try { exec = ScriptApp.getService().getUrl(); } catch (e0) {}

  // El envío va como ítem aparte (una sola vez), el resto son los productos.
  var envioMonto = Number(rowPed[keysPed.indexOf("montoEnvio")]) || 0;
  if (envioMonto < 0 || envioMonto >= monto) envioMonto = 0;
  var itemsMP = [
    {
      title: String(p.titulo || "Pedido Suple Market"),
      quantity: 1,
      unit_price: monto - envioMonto,
      currency_id: "ARS",
    },
  ];
  if (envioMonto > 0) {
    itemsMP.push({
      title: String(p.envioTitulo || "Envío a domicilio"),
      quantity: 1,
      unit_price: envioMonto,
      currency_id: "ARS",
    });
  }
  var pref = {
    items: itemsMP,
    external_reference: String(p.pedido || ""),
    back_urls: {
      success: SITE_URL + "/pago/exito/",
      failure: SITE_URL + "/pago/error/",
      pending: SITE_URL + "/pago/pendiente/",
    },
    auto_return: "approved",
  };
  if (exec) pref.notification_url = exec + "?action=mp_webhook";
  if (p.email) pref.payer = { email: String(p.email) };

  var res = UrlFetchApp.fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify(pref),
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var body = {};
  try { body = JSON.parse(res.getContentText()); } catch (e1) {}
  if (code < 200 || code >= 300) {
    registrarError("mp_crear_pref", new Error("MP " + code + ": " + res.getContentText().slice(0, 180)), { id: p.pedido }, true);
    return { ok: false, error: "MP " + code + ": " + res.getContentText().slice(0, 180) };
  }
  return { ok: true, init_point: body.init_point, id: body.id };
}

// Webhook de Mercado Pago: cuando un pago se aprueba, marca el pedido como
// "pagado" en la planilla. MP manda el id del pago por query (?data.id=) o en
// el cuerpo. Consultamos el pago para leer el estado y el nº de pedido.
function mpWebhook(p, e) {
  try {
    var token = PropertiesService.getScriptProperties().getProperty("MP_ACCESS_TOKEN");
    if (!token) return { ok: false };

    var type = p.type || p.topic || "";
    if (type && String(type).indexOf("payment") === -1) return { ok: true }; // solo pagos

    var payId = p["data.id"] || p.id || "";
    if (!payId && e && e.postData && e.postData.contents) {
      try {
        var b = JSON.parse(e.postData.contents);
        payId = (b.data && b.data.id) || b.id || "";
      } catch (er) {}
    }
    if (!payId) return { ok: true };

    var r = UrlFetchApp.fetch("https://api.mercadopago.com/v1/payments/" + payId, {
      headers: { Authorization: "Bearer " + token },
      muteHttpExceptions: true,
    });
    var pay = {};
    try { pay = JSON.parse(r.getContentText()); } catch (er2) {}
    if (r.getResponseCode() !== 200) {
      registrarError("mp_webhook", new Error("Mercado Pago respondió " + r.getResponseCode() + " al consultar el pago " + payId), { id: payId }, true);
      return { ok: true };
    }

    var ref = pay.external_reference;
    if (pay.status === "approved" && ref) {
      var n = findRowById("Pedidos", ref);
      if (n > 0) {
        var keysW = keysOf("Pedidos");
        var rowW = sheetFor("Pedidos").getRange(n, 1, 1, keysW.length).getValues()[0];
        var montoPedido = Number(rowW[keysW.indexOf("monto")]) || 0;
        var pagado = Number(pay.transaction_amount) || 0;
        var notasW = String(rowW[keysW.indexOf("notas")] || "");
        var marca = "MP #" + payId;
        // Mercado Pago avisa varias veces el mismo pago: si ya se anotó, no se
        // vuelve a tocar el pedido (ni el estado ni el stock).
        if (notasW.indexOf(marca) !== -1) return { ok: true, yaProcesado: true };
        notasW = (notasW ? notasW + " · " : "") + marca + " $" + pagado;
        var estadoActual = low(rowW[keysW.indexOf("estado")]);
        if (Math.abs(pagado - montoPedido) <= 1) {
          var cambios = { notas: notasW, cobrado: "sí" };
          // Si ya estaba entregado, se respeta; si no, pasa a "pagado".
          if (estadoActual !== "entregado") cambios.estado = "pagado";
          // Pedido que había vencido (stock repuesto) y se pagó igual: se vuelve a descontar.
          if (low(rowW[keysW.indexOf("descontado")]) !== "sí") {
            var itemsW = [];
            try { itemsW = JSON.parse(rowW[keysW.indexOf("items")] || "[]"); } catch (eI) {}
            for (var iw = 0; iw < itemsW.length; iw++) descontarProducto(itemsW[iw].n, unidadesItem(itemsW[iw]), itemsW[iw].v, itemsW[iw].cv);
            cambios.descontado = "sí";
          }
          updateRowByNumber("Pedidos", n, cambios);
        } else {
          // Pagó otro monto: no se marca pagado, queda para revisar en el CRM.
          updateRowByNumber("Pedidos", n, {
            estado: "revisar pago",
            notas: notasW + " (pedido $" + montoPedido + ")",
          });
        }
      } else {
        // Pago aprobado de un pedido que no existe (se borró): que quede registrado.
        registrarError("mp_webhook", new Error("Pago aprobado MP #" + payId + " $" + pay.transaction_amount + " de un pedido que no está: " + ref), { id: ref }, true);
      }
    }
    // Reintegro o contracargo de un pago que ya estaba anotado: el pedido deja de
    // figurar como cobrado y queda para revisar (antes seguía "pagado").
    if ((pay.status === "refunded" || pay.status === "charged_back") && ref) {
      var nR = findRowById("Pedidos", ref);
      if (nR > 0) {
        var keysR = keysOf("Pedidos");
        var rowR = sheetFor("Pedidos").getRange(nR, 1, 1, keysR.length).getValues()[0];
        var notasR = String(rowR[keysR.indexOf("notas")] || "");
        var marcaR = "Reintegro MP #" + payId;
        if (notasR.indexOf(marcaR) === -1) {
          updateRowByNumber("Pedidos", nR, {
            estado: "revisar pago",
            cobrado: "no",
            notas: (notasR ? notasR + " · " : "") + marcaR + (pay.status === "charged_back" ? " (contracargo)" : ""),
          });
        }
      }
    }
    return { ok: true };
  } catch (err) {
    registrarError("mp_webhook", err, p, true);
    return { ok: false, error: String(err) };
  }
}

/* ------------------------------ Stock / ventas --------------------------- */

// Aprueba el pago de un pedido: descuenta el stock de sus productos (una sola
// vez) y lo marca como pagado. Idempotente: si ya se descontó, no vuelve a bajar.
function aprobarPedido(id) {
  if (!id) return { ok: false, error: "Falta el id del pedido" };
  var n = findRowById("Pedidos", id);
  if (n < 0) return { ok: false, error: "Pedido no encontrado" };
  var sh = sheetFor("Pedidos");
  var keys = keysOf("Pedidos");
  var row = sh.getRange(n, 1, 1, keys.length).getValues()[0];
  var iDesc = keys.indexOf("descontado");
  var iItems = keys.indexOf("items");

  if (String(row[iDesc] || "").trim().toLowerCase() === "sí") {
    updateRowByNumber("Pedidos", n, { estado: "pagado" });
    return { ok: true, yaDescontado: true };
  }

  var items = [];
  try { items = JSON.parse(row[iItems] || "[]"); } catch (e) {}
  for (var i = 0; i < items.length; i++) {
    // items[i].cv: en combos, la variante elegida por el cliente para cada
    // producto del combo ({ "WHEY ...": "Vainilla" }).
    descontarProducto(items[i].n, unidadesItem(items[i]), items[i].v, items[i].cv);
  }
  updateRowByNumber("Pedidos", n, { estado: "pagado", descontado: "sí", cobrado: "sí" });
  return { ok: true, descontados: items.length };
}

// Baja la cantidad de un producto (por nombre). Si se indica la variante, baja
// el stock de esa variante en el texto "Rojo:5, Azul:3". Si el total llega a 0,
// marca el producto sin stock.
// comboVars (opcional): si el producto es un combo, variante elegida por el
// cliente para cada componente ({ nombreProducto: variante }).
function descontarProducto(nombre, cant, variante, comboVars) {
  return ajustarProducto(nombre, cant, variante, comboVars, -1);
}

// Ajusta el stock de un producto: signo -1 descuenta (venta), +1 repone
// (pedido eliminado) o suma (compra, con esCompra). Maneja variantes y combos
// (recursivo). Devuelve la lista de productos que NO encontró en la planilla
// (vacía = todo bien), así quien llama puede avisar en vez de dar por hecho.
function ajustarProducto(nombre, cant, variante, comboVars, signo, esCompra) {
  if (!nombre || !cant || cant <= 0) return [];
  var n = findRowById("Productos", nombre);
  if (n < 0) return [String(nombre)];
  var sh = sheetFor("Productos");
  var keys = keysOf("Productos");
  var iCant = keys.indexOf("cantidad");
  var iStock = keys.indexOf("stock");
  var iVar = keys.indexOf("variantes");

  // Si es un COMBO, descuenta el stock de cada producto que lo compone
  // (y no toca el stock propio del combo).
  var iCombo = keys.indexOf("combo");
  var comboRaw = iCombo >= 0 ? String(sh.getRange(n, iCombo + 1).getValue() || "").trim() : "";
  if (comboRaw) {
    var comps = [];
    try { comps = JSON.parse(comboRaw); } catch (ec) {}
    var faltan = [];
    for (var ci = 0; ci < comps.length; ci++) {
      // El sabor FIJO del combo manda ("1 Keto Chocolate + 1 Keto Vainilla"); el
      // cliente elige solo los renglones sin sabor fijo. Antes la elección pisaba
      // al fijo y se descontaba el sabor equivocado.
      var cv = comps[ci].v || (comboVars && comboVars[comps[ci].n]) || "";
      faltan = faltan.concat(ajustarProducto(comps[ci].n, cant * (Number(comps[ci].q) || 1), cv, null, signo, esCompra));
    }
    return faltan;
  }

  // Variante específica (si corresponde).
  if (variante) {
    var raw = String(sh.getRange(n, iVar + 1).getValue() || "");
    var parts = raw.split(",").map(function (s) { return s.trim(); }).filter(String);
    var encontrada = false, conCantidad = false;
    for (var i = 0; i < parts.length; i++) {
      var idx = parts[i].lastIndexOf(":");
      if (idx > 0) conCantidad = true;
      var vname = idx > 0 ? parts[i].slice(0, idx).trim() : parts[i];
      if (vname.toLowerCase() === String(variante).trim().toLowerCase()) {
        encontrada = true;
        if (idx > 0) {
          var q = Number(parts[i].slice(idx + 1).trim()) || 0;
          parts[i] = vname + ":" + Math.max(0, q + signo * cant);
        }
      }
    }
    // Compra de un sabor que todavía no estaba en la lista: se agrega con su
    // cantidad (antes subía el total pero el sabor no existía y no se podía vender).
    if (!encontrada && conCantidad && signo > 0 && esCompra) parts.push(String(variante).trim() + ":" + cant);
    sh.getRange(n, iVar + 1).setValue(parts.join(", "));
  }

  // Total.
  var actual = Number(sh.getRange(n, iCant + 1).getValue()) || 0;
  var stockTxt = String(sh.getRange(n, iStock + 1).getValue() || "").trim();
  var estabaEnNo = stockTxt !== "" && !parseSiNo(stockTxt);
  // Sin seguimiento (cantidad vacía o 0 con stock "sí"): una venta o un pedido
  // borrado no la tocan. Antes la primera venta la dejaba en 0 y el producto
  // pasaba a "sin stock" aunque hubiera. Una compra sí arranca el conteo.
  if (actual <= 0 && !estabaEnNo && !(esCompra && signo > 0)) return [];
  var nuevo = Math.max(0, actual + signo * cant);
  sh.getRange(n, iCant + 1).setValue(nuevo);
  // Un producto pausado a mano (stock "no" teniendo cantidad) no se reactiva solo.
  var pausado = estabaEnNo && actual > 0;
  sh.getRange(n, iStock + 1).setValue(nuevo > 0 && !pausado ? "sí" : "no");
  return [];
}

/* ------------------------------ Categorías ------------------------------- */

// Renombra una categoría y arrastra el cambio a todos los productos de esa
// categoría (para que no queden "huérfanos").
function categoriaRename(from, to) {
  if (!from || !to) throw new Error("Faltan datos");
  var n = findRowById("Categorias", from);
  if (n > 0) updateRowByNumber("Categorias", n, { nombre: to });
  var sh = sheetFor("Productos");
  var keys = keysOf("Productos");
  var iCat = keys.indexOf("categoria");
  if (iCat >= 0) {
    var data = sh.getDataRange().getValues();
    for (var r = 1; r < data.length; r++) {
      // El producto puede estar en varias categorías ("A | B"): se cambia solo esa.
      var cats = String(data[r][iCat] || "").split("|").map(function (c) { return c.trim(); }).filter(String);
      var cambio = false, vistas = {}, nuevas = [];
      for (var c = 0; c < cats.length; c++) {
        var nombre = low(cats[c]) === low(from) ? (cambio = true, to) : cats[c];
        if (vistas[low(nombre)]) continue; // si ya estaba en la nueva, no se repite
        vistas[low(nombre)] = true;
        nuevas.push(nombre);
      }
      if (cambio) sh.getRange(r + 1, iCat + 1).setValue(nuevas.join(" | "));
    }
  }
  return { from: from, to: to };
}

// Categorías por defecto (se cargan en la planilla la primera vez).
var CATEGORIAS_DEFAULT = [
  "Proteínas", "Creatinas", "Pre entreno", "Aminoácidos", "Vitaminas",
  "Minerales", "Colágeno", "Barras y snacks", "Combos",
];

function seedCategorias() {
  var sh = ss().getSheetByName("Categorias");
  if (!sh) return;
  if (sh.getLastRow() > 1) return; // ya tiene datos
  for (var i = 0; i < CATEGORIAS_DEFAULT.length; i++) {
    sh.appendRow([CATEGORIAS_DEFAULT[i], i + 1]);
  }
}

/* --------------------------- Cuentas de clientes -------------------------- */

function registrar(obj) {
  if (!obj.email || !obj.password) return { ok: false, error: "Faltan email o contraseña" };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(obj.email))) return { ok: false, error: "Email inválido" };
  if (String(obj.password).length < 6) return { ok: false, error: "La contraseña tiene que tener al menos 6 caracteres" };
  if (findClienteRow({ email: obj.email }) > 0)
    return { ok: false, error: "Ya existe una cuenta con ese email" };
  // Siempre fila nueva: si se fusionara por nombre o DNI con un cliente que ya
  // existe, cualquiera podría pisarle la clave registrándose con su nombre.
  addRow("Clientes", {
    sinFusion: true,
    nombre: obj.nombre || "",
    email: obj.email,
    telefono: obj.telefono || "",
    origen: obj.origen || "web",
    clave: nuevaClave(obj.password),
  });
  return { ok: true, user: { nombre: obj.nombre || "", email: obj.email } };
}

function login(email, password) {
  if (!email || !password) return { ok: false, error: "Faltan datos" };
  var cacheL = CacheService.getScriptCache();
  var claveL = "loginfail_" + String(email).toLowerCase().replace(/\s+/g, "").slice(0, 120);
  var fallos = Number(cacheL.get(claveL) || 0);
  if (fallos >= 5) return { ok: false, error: "Demasiados intentos con esa cuenta. Esperá 15 minutos o recuperá tu contraseña." };
  var sh = sheetFor("Clientes");
  var keys = keysOf("Clientes");
  var data = sh.getDataRange().getValues();
  var iEmail = keys.indexOf("email"),
    iClave = keys.indexOf("clave"),
    iNom = keys.indexOf("nombre");
  for (var r = 1; r < data.length; r++) {
    if (low(data[r][iEmail]) === low(email)) {
      if (verificarClave(data[r][iClave], password)) {
        // Migración transparente: las claves viejas (sin salt) se regraban con
        // el formato nuevo la primera vez que el cliente entra bien.
        if (String(data[r][iClave]).indexOf("v2$") !== 0) {
          sh.getRange(r + 1, iClave + 1).setValue(nuevaClave(password));
        }
        cacheL.remove(claveL);
        return { ok: true, user: { nombre: data[r][iNom], email: data[r][iEmail] } };
      }
      cacheL.put(claveL, String(fallos + 1), 15 * 60);
      return { ok: false, error: "Contraseña incorrecta" };
    }
  }
  return { ok: false, error: "No existe una cuenta con ese email" };
}

/**
 * Login del CRM. El PIN NO está en este código (repo público) sino en una
 * Propiedad del Script (Configuración del proyecto → Propiedades del script →
 * CRM_PIN). Se puede setear con la función setCrmPin() (ver abajo) y borrarla.
 */
function crmLogin(pin) {
  var stored = PropertiesService.getScriptProperties().getProperty("CRM_PIN");
  if (!stored) return { ok: false, error: "PIN no configurado" };
  // Fuerza bruta: tras 5 PIN incorrectos se bloquea el login 15 minutos.
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get("crm_fails") || 0);
  if (fails >= 5) return { ok: false, error: "bloqueado", minutos: 15 };
  if (String(pin || "").trim() !== String(stored).trim()) {
    cache.put("crm_fails", String(fails + 1), 15 * 60);
    return { ok: false, error: "pin", restantes: Math.max(0, 4 - fails) };
  }
  cache.remove("crm_fails");
  var t = crearToken();
  return { ok: true, token: t.token, expires: t.expires };
}

function crmLogout(token) {
  if (token) {
    var t = leerTokens();
    delete t[token];
    guardarTokens(t);
  }
  return { ok: true };
}

/* ------------------------- Tokens de sesión del CRM ----------------------- */
// crm_login devuelve un token aleatorio que vence a los 30 días. Se guardan en
// la Propiedad del Script CRM_TOKENS ({ token: vencimientoMs }). Las acciones
// de administración exigen un token válido (ver handle / esAccionPublica).

var TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function leerTokens() {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty("CRM_TOKENS") || "{}");
  } catch (e) {
    return {};
  }
}
function guardarTokens(t) {
  PropertiesService.getScriptProperties().setProperty("CRM_TOKENS", JSON.stringify(t));
}
function tokenValido(token) {
  if (!token) return false;
  var t = leerTokens();
  return Number(t[String(token)] || 0) > Date.now();
}
function crearToken() {
  var t = leerTokens();
  var now = Date.now();
  for (var k in t) if (Number(t[k]) < now) delete t[k]; // limpia vencidos
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  t[token] = now + TOKEN_TTL_MS;
  guardarTokens(t);
  return { token: token, expires: t[token] };
}

// Acciones que la tienda pública puede llamar SIN token. Todo lo demás es del
// CRM. "list" solo para Categorias; "add" solo para Pedidos y Suscriptores.
function esAccionPublica(action, p) {
  switch (action) {
    case "version":
    case "productos_list":
    case "registrar":
    case "login":
    case "subir_comprobante":
    case "mp_crear_pref":
    case "mp_webhook":
    case "crm_login":
    case "crm_logout":
    case "club":
    case "lead":
    case "cupon":
    case "push_ultimo":
    case "visita":
      return true;
    case "oficina_productos":
    case "oficina_ventas":
    case "oficina_estadisticas":
      return claveOficinaValida(p.clave_oficina);
    case "list":
      return p.tab === "Categorias";
    case "add":
      return p.tab === "Pedidos" || p.tab === "Suscriptores";
    default:
      return false;
  }
}

/* ------------------------- Contraseñas de clientes ------------------------ */
// Formato nuevo: "v2$<salt>$<sha256(salt::password)>" (salt único por cuenta).
// Las claves viejas (sha256 con prefijo fijo, sin salt) siguen validando y se
// migran solas al formato nuevo en el primer login correcto.

function hashV2(pwd, salt) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + "::" + pwd);
  return raw
    .map(function (b) {
      return ("0" + (b & 0xff).toString(16)).slice(-2);
    })
    .join("");
}
function nuevaClave(pwd) {
  var salt = Utilities.getUuid().replace(/-/g, "");
  return "v2$" + salt + "$" + hashV2(pwd, salt);
}
function verificarClave(stored, pwd) {
  var s = String(stored || "");
  if (s.indexOf("v2$") === 0) {
    var parts = s.split("$");
    return parts.length === 3 && hashV2(pwd, parts[1]) === parts[2];
  }
  return s === hash(pwd); // formato viejo
}

function hash(txt) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "npm::" + txt);
  return raw
    .map(function (b) {
      return ("0" + (b & 0xff).toString(16)).slice(-2);
    })
    .join("");
}

/* ----------------------- Clientes de las compras web ---------------------- */
// Toda compra hecha en la web deja a la persona en Clientes → "Usuarios web".
// Si ya está (mismo email o mismo celular) solo se completan los datos que le
// falten: nunca se pisa lo que ya tenía, ni su origen, ni su clave.

function soloDigitos(v) {
  return String(v == null ? "" : v).replace(/\D/g, "");
}
// Compara celulares escritos distinto ("+54 9 11 5164-0472" = "1151640472").
function mismoCelular(a, b) {
  var x = soloDigitos(a), y = soloDigitos(b);
  if (x.length < 8 || y.length < 8) return false;
  return x.slice(-10) === y.slice(-10);
}

function clienteDesdePedidoWeb(ped) {
  var nombre = String(ped.cliente || "").trim();
  var email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(ped.email || "")) ? low(ped.email) : "";
  var tel = String(ped.telefono || "").trim();
  if (!nombre && !email && soloDigitos(tel).length < 8) return null;
  var sh = sheetFor("Clientes");
  var keys = keysOf("Clientes");
  var data = sh.getDataRange().getValues();
  var iE = keys.indexOf("email"), iT = keys.indexOf("telefono");
  var fila = -1;
  for (var r = 1; r < data.length && fila < 0; r++) {
    if (email && low(data[r][iE]) === email) fila = r + 1;
  }
  for (var r2 = 1; r2 < data.length && fila < 0; r2++) {
    if (mismoCelular(data[r2][iT], tel)) fila = r2 + 1;
  }
  // La dirección es lo que va antes del primer " · " (después viene la zona).
  var direccion = String(ped.envio || "").split(" · ")[0].trim();
  if (/^(retiro|envío|envio)\b/i.test(direccion)) direccion = "";
  var datos = { nombre: nombre, telefono: tel, email: email, direccion: direccion };
  if (fila > 0) {
    var actual = data[fila - 1];
    var faltan = {};
    var hay = false;
    for (var k in datos) {
      var col = keys.indexOf(k);
      if (col >= 0 && datos[k] && String(actual[col]).trim() === "") {
        faltan[k] = datos[k];
        hay = true;
      }
    }
    if (hay) updateRowByNumber("Clientes", fila, faltan);
    return { nuevo: false, fila: fila };
  }
  datos.sinFusion = true; // fila nueva: no se fusiona por nombre con otro cliente
  datos.origen = "web";
  datos.notas = "Primera compra web: " + ped.id;
  addRow("Clientes", datos);
  return { nuevo: true };
}

// Para las compras web que entraron ANTES de esta versión: ejecutar una vez
// desde el editor (función clientesDesdePedidosWeb). Repetirlo no duplica.
function clientesDesdePedidosWeb() {
  var keys = keysOf("Pedidos");
  var data = sheetFor("Pedidos").getDataRange().getValues();
  var nuevos = 0, vistos = 0;
  for (var r = 1; r < data.length; r++) {
    var o = {};
    for (var c = 0; c < keys.length; c++) o[keys[c]] = data[r][c];
    if (!/^ped\d{10,16}$/.test(String(o.id))) continue;
    vistos++;
    var res = clienteDesdePedidoWeb(o);
    if (res && res.nuevo) nuevos++;
  }
  var msg = "Compras web revisadas: " + vistos + " · clientes nuevos: " + nuevos;
  Logger.log(msg);
  return msg;
}

/* -------------------- Avisos al celular (notificaciones) ------------------- */
// Cuando entra una compra por la web, el CRM instalado en el celular recibe una
// notificación (Web Push estándar, sirve en Android y en iPhone con el CRM
// agregado a la pantalla de inicio). El aviso viaja SIN contenido: el celular,
// al recibirlo, le pide el texto a "push_ultimo" con la clave de su suscripción.
// Las claves VAPID se generan solas la primera vez y quedan en Propiedades del
// script (VAPID). Las suscripciones, en PUSH_SUBS. Nada de esto va en el repo.

var AVISOS_PENDIENTES = [];
var PUSH_CONTACTO = "mailto:suplemarketargentina@gmail.com";

function p256() {
  if (p256.c) return p256.c;
  var B = BigInt;
  p256.c = {
    p: B("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff"),
    n: B("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"),
    a: B("0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc"),
    G: [B("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),
        B("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5")],
    cero: B(0), uno: B(1), dos: B(2), tres: B(3),
  };
  return p256.c;
}
function ecMod(a, m) {
  var r = a % m;
  return r < p256().cero ? r + m : r;
}
function ecInv(a, m) {
  var c = p256();
  var lm = c.uno, hm = c.cero, bajo = ecMod(a, m), alto = m;
  while (bajo > c.uno) {
    var q = alto / bajo;
    var nm = hm - lm * q, nb = alto - bajo * q;
    hm = lm; alto = bajo; lm = nm; bajo = nb;
  }
  return ecMod(lm, m);
}
function ecDoble(P) {
  var c = p256();
  if (!P || P[1] === c.cero) return null;
  var l = ecMod((c.tres * P[0] * P[0] + c.a) * ecInv(c.dos * P[1], c.p), c.p);
  var x = ecMod(l * l - c.dos * P[0], c.p);
  return [x, ecMod(l * (P[0] - x) - P[1], c.p)];
}
function ecSuma(P, Q) {
  var c = p256();
  if (!P) return Q;
  if (!Q) return P;
  if (P[0] === Q[0]) return ecMod(P[1] + Q[1], c.p) === c.cero ? null : ecDoble(P);
  var l = ecMod((Q[1] - P[1]) * ecInv(Q[0] - P[0], c.p), c.p);
  var x = ecMod(l * l - P[0] - Q[0], c.p);
  return [x, ecMod(l * (P[0] - x) - P[1], c.p)];
}
function ecPor(k, P) {
  var c = p256();
  var R = null, A = P;
  while (k > c.cero) {
    if ((k & c.uno) === c.uno) R = ecSuma(R, A);
    A = ecDoble(A);
    k = k >> c.uno;
  }
  return R;
}
function bytesAHex(b) {
  return b.map(function (x) { return ("0" + (x & 0xff).toString(16)).slice(-2); }).join("");
}
function hexABytes(h) {
  var out = [];
  for (var i = 0; i < h.length; i += 2) {
    var v = parseInt(h.substr(i, 2), 16);
    out.push(v > 127 ? v - 256 : v);
  }
  return out;
}
function bigAHex32(x) {
  var h = x.toString(16);
  while (h.length < 64) h = "0" + h;
  return h;
}
function b64url(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
}
function textoABytes(s) {
  return Utilities.newBlob(s).getBytes();
}

// Claves VAPID del servidor (se crean una sola vez).
function vapidClaves() {
  var props = PropertiesService.getScriptProperties();
  var guardado = null;
  try { guardado = JSON.parse(props.getProperty("VAPID") || "null"); } catch (e) {}
  if (guardado && guardado.d && guardado.pub) return guardado;
  var c = p256();
  var semilla = Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random();
  var d = ecMod(BigInt("0x" + bytesAHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, semilla))), c.n - c.uno) + c.uno;
  var Q = ecPor(d, c.G);
  var claves = { d: bigAHex32(d), pub: b64url(hexABytes("04" + bigAHex32(Q[0]) + bigAHex32(Q[1]))) };
  props.setProperty("VAPID", JSON.stringify(claves));
  return claves;
}

// Firma ES256 (ECDSA P-256 + SHA-256) en formato r||s. El nonce sale de un
// HMAC con la clave privada (determinístico, nunca se repite para mensajes distintos).
function firmarES256(mensaje, dHex) {
  var c = p256();
  var d = BigInt("0x" + dHex);
  var h = BigInt("0x" + bytesAHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, textoABytes(mensaje))));
  for (var intento = 0; intento < 20; intento++) {
    var kb = Utilities.computeHmacSha256Signature(textoABytes(bigAHex32(h) + ":" + intento), hexABytes(dHex));
    var k = ecMod(BigInt("0x" + bytesAHex(kb)), c.n);
    if (k === c.cero) continue;
    var R = ecPor(k, c.G);
    var r = ecMod(R[0], c.n);
    if (r === c.cero) continue;
    var s = ecMod(ecInv(k, c.n) * (h + r * d), c.n);
    if (s === c.cero) continue;
    return b64url(hexABytes(bigAHex32(r) + bigAHex32(s)));
  }
  throw new Error("No se pudo firmar el aviso");
}

function jwtVapid(endpoint, claves) {
  var aud = String(endpoint).match(/^https:\/\/[^\/]+/)[0];
  var enc = function (o) { return b64url(textoABytes(JSON.stringify(o))); };
  var cuerpo = enc({ typ: "JWT", alg: "ES256" }) + "." +
    enc({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PUSH_CONTACTO });
  return cuerpo + "." + firmarES256(cuerpo, claves.d);
}

function pushSubs() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty("PUSH_SUBS") || "[]") || []; } catch (e) { return []; }
}
function guardarPushSubs(s) {
  PropertiesService.getScriptProperties().setProperty("PUSH_SUBS", JSON.stringify(s.slice(-15)));
}

// Solo se aceptan los servicios de push de los navegadores (nada de URLs propias).
function endpointPushValido(url) {
  return /^https:\/\/([a-z0-9-]+\.)*(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//i.test(String(url || "")) &&
    String(url).length < 1000;
}

// CRM: este dispositivo quiere recibir avisos. Devuelve la clave con la que el
// celular pide el texto de cada aviso.
function pushSuscribir(endpoint, nombre) {
  if (!endpointPushValido(endpoint)) throw new Error("Dirección de avisos inválida");
  var subs = pushSubs().filter(function (s) { return s.endpoint !== endpoint; });
  var k = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  subs.push({ endpoint: endpoint, k: k, nombre: String(nombre || "").slice(0, 60), alta: now() });
  guardarPushSubs(subs);
  return { k: k, dispositivos: subs.length };
}

function pushQuitar(endpoint) {
  guardarPushSubs(pushSubs().filter(function (s) { return s.endpoint !== endpoint; }));
  return { ok: true };
}

// Manda el aviso a todos los dispositivos. Los que el navegador dio de baja
// (404/410) se borran solos. Nunca tira error: un aviso que falla no puede
// romper una compra.
function enviarAviso(titulo, cuerpo, url) {
  var subs = pushSubs();
  if (!subs.length) return { enviados: 0, dispositivos: 0 };
  PropertiesService.getScriptProperties().setProperty("PUSH_ULTIMO", JSON.stringify({
    titulo: String(titulo).slice(0, 80), cuerpo: String(cuerpo).slice(0, 300), url: url || "/admin/?ir=pedidos", ts: Date.now(),
  }));
  var claves = vapidClaves();
  var pedidos = subs.map(function (s) {
    return {
      url: s.endpoint, method: "post", muteHttpExceptions: true,
      headers: { Authorization: "vapid t=" + jwtVapid(s.endpoint, claves) + ", k=" + claves.pub, TTL: "86400", Urgency: "high" },
    };
  });
  var resp = UrlFetchApp.fetchAll(pedidos);
  var vivos = [], enviados = 0, errores = [];
  for (var i = 0; i < subs.length; i++) {
    var code = resp[i].getResponseCode();
    if (code === 404 || code === 410) continue; // suscripción vencida
    vivos.push(subs[i]);
    if (code >= 200 && code < 300) enviados++;
    else errores.push(code + " " + String(resp[i].getContentText() || "").slice(0, 120));
  }
  if (vivos.length !== subs.length) guardarPushSubs(vivos);
  return { enviados: enviados, dispositivos: vivos.length, errores: errores };
}

// El celular pide el texto del último aviso con la clave de su suscripción.
function pushUltimo(k) {
  var ok = pushSubs().some(function (s) { return k && s.k === String(k); });
  if (!ok) return null;
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty("PUSH_ULTIMO") || "null"); } catch (e) { return null; }
}

function avisoCompraWeb(ped) {
  var monto = "$ " + String(Math.round(Number(ped.monto) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  var titulo = "🛒 Nueva compra web · " + monto;
  var cuerpo = (String(ped.cliente || "Cliente").trim() || "Cliente") + " · " + String(ped.pago || "") +
    (ped.detalle ? "\n" + String(ped.detalle).slice(0, 120) : "");
  AVISOS_PENDIENTES.push([titulo, cuerpo, "/admin/?ir=pedidos"]);
}

// Se llama al terminar cada solicitud, FUERA del bloqueo (no frena otras compras).
function enviarAvisosPendientes() {
  while (AVISOS_PENDIENTES.length) {
    var a = AVISOS_PENDIENTES.shift();
    try { enviarAviso(a[0], a[1], a[2]); } catch (e) { registrarError("push", e, {}); }
  }
}

/* ------------------- App del Barrio (marketplace del barrio) -------------- */
// Pestaña "AppDelBarrio": Producto | Publicación | Disponible | Sabores.
// Solo figuran los productos publicados allá. Después de cada cambio de stock
// se compara: si uno se quedó sin stock o volvió a tener (o, si la columna
// Sabores tiene algo, cambiaron los sabores con stock), avisa al celular para
// pausar, reactivar o corregir esa publicación. Si no cambió nada, no hace nada.
// Disponible vacío = todavía sin dato: se completa sin avisar.
var ADB_TAB = "AppDelBarrio";

function adbVariantes(p) {
  return String(p.variantes || "").split(",").map(function (s) { return s.trim(); }).filter(String).map(function (s) {
    var i = s.lastIndexOf(":");
    return i < 0 ? { n: s, q: null } : { n: s.slice(0, i).trim(), q: Number(s.slice(i + 1)) || 0 };
  });
}
function adbSabores(p) {
  return adbVariantes(p).filter(function (v) { return v.q == null || v.q > 0; }).map(function (v) { return v.n; });
}

// Mismo criterio que la tienda (lib/stock.ts): un combo está disponible si
// cada producto que lo arma lo está (y su sabor fijo, si tiene, con stock).
function adbDisponible(p, porNombre) {
  var combo = [];
  try { combo = p.combo ? JSON.parse(p.combo) : []; } catch (e) {}
  if (combo.length) {
    for (var i = 0; i < combo.length; i++) {
      var comp = porNombre[combo[i].n];
      if (!comp || comp.stock === false) return false;
      if (combo[i].v) {
        var v = adbVariantes(comp).filter(function (x) { return x.n === combo[i].v; })[0];
        if (v && v.q != null && v.q <= 0) return false;
      } else if (adbVariantes(comp).length && !adbSabores(comp).length) return false;
    }
    return true;
  }
  if (p.stock === false) return false;
  if (adbVariantes(p).length && !adbSabores(p).length) return false;
  return true;
}

// Sabores con stock: los del producto, o en un combo los del producto que el
// cliente elige (renglón sin sabor fijo).
function adbSaboresDe(p, porNombre) {
  var combo = [];
  try { combo = p.combo ? JSON.parse(p.combo) : []; } catch (e) {}
  if (!combo.length) return adbSabores(p);
  var out = [];
  for (var i = 0; i < combo.length; i++) {
    var comp = porNombre[combo[i].n];
    if (comp && !combo[i].v) out = out.concat(adbSabores(comp));
  }
  return out;
}

function revisarAppDelBarrio() {
  var sh = ss().getSheetByName(ADB_TAB);
  if (!sh) return { cambios: 0 };
  var filas = sh.getDataRange().getValues();
  if (filas.length < 2) return { cambios: 0 };
  var porNombre = {};
  var lista = leerCacheado("cat_productos", function () { return listProductos(false); });
  for (var k = 0; k < lista.length; k++) porNombre[lista[k].nombre] = lista[k];
  var lineas = [], link = "";
  for (var r = 1; r < filas.length; r++) {
    var nombre = String(filas[r][0] || "").trim();
    if (!nombre) continue;
    var p = porNombre[nombre];
    var disp = p ? adbDisponible(p, porNombre) : false;
    var antes = String(filas[r][2] || "").trim();
    var txtDisp = disp ? "sí" : "no";
    var cambio = false;
    if (!antes) {
      sh.getRange(r + 1, 3).setValue(txtDisp);
    } else if (antes !== txtDisp) {
      sh.getRange(r + 1, 3).setValue(txtDisp);
      lineas.push(disp ? "🟢 «" + nombre + "» volvió a tener stock: reactivá la publicación."
                       : "🔴 «" + nombre + "» se quedó sin stock: pausá la publicación.");
      cambio = true;
    }
    var sabAntes = String(filas[r][3] || "").trim();
    if (sabAntes && disp && p) {
      var sab = adbSaboresDe(p, porNombre).join(", ");
      if (sab && sab !== sabAntes) {
        sh.getRange(r + 1, 4).setValue(sab);
        if (!cambio) lineas.push("✏️ «" + nombre + "» ahora tiene: " + sab + ". Corregí los sabores del aviso.");
        cambio = true;
      }
    }
    if (cambio && !link) link = String(filas[r][1] || "").trim();
  }
  if (!lineas.length) return { cambios: 0 };
  var texto = lineas.join("\n");
  if (AVISOS_PENDIENTES.length) {
    // Un solo aviso por solicitud (el celular lee el último texto guardado).
    var ult = AVISOS_PENDIENTES[AVISOS_PENDIENTES.length - 1];
    ult[1] = String(ult[1]).slice(0, 130) + "\n📍 App del Barrio:\n" + texto;
  } else {
    AVISOS_PENDIENTES.push(["📍 App del Barrio: revisá tus publicaciones", texto,
      /^https:\/\/(www\.)?appdelbarrio\.com\//.test(link) ? link : "/admin/"]);
  }
  return { cambios: lineas.length };
}

/* ------------------------- Renombrar un producto ------------------------- */
// El nombre es la clave del producto. Al renombrar, también se actualizan los
// combos que lo incluyen (columna combo: [{n,q}]) para que no se rompan.
function productoRename(from, to) {
  from = String(from || "").trim();
  to = String(to || "").trim();
  if (!from || !to) throw new Error("Faltan datos");
  if (from === to) return { renamed: false };
  if (findRowById("Productos", to) > 0) throw new Error("Ya existe un producto con ese nombre");
  var n = findRowById("Productos", from);
  if (n < 0) throw new Error("No se encontró: " + from);
  updateRowByNumber("Productos", n, { nombre: to });

  var sh = sheetFor("Productos");
  var keys = keysOf("Productos");
  var iCombo = keys.indexOf("combo");
  var combosActualizados = 0;
  if (iCombo >= 0) {
    var data = sh.getDataRange().getValues();
    for (var r = 1; r < data.length; r++) {
      var raw = String(data[r][iCombo] || "").trim();
      if (!raw) continue;
      try {
        var comps = JSON.parse(raw);
        var changed = false;
        for (var i = 0; i < comps.length; i++) {
          if (low(comps[i].n) === low(from)) {
            comps[i].n = to;
            changed = true;
          }
        }
        if (changed) {
          sh.getRange(r + 1, iCombo + 1).setValue(JSON.stringify(comps));
          combosActualizados++;
        }
      } catch (e) {}
    }
  }
  // Pedidos y compras guardan el nombre del producto: se actualiza también ahí
  // (y en las elecciones de combo). Si no, borrar un pedido viejo no reponía
  // stock y sumar una compra pendiente no sumaba nada.
  var filasActualizadas = 0;
  ["Pedidos", "Compras"].forEach(function (tab) {
    var kT = keysOf(tab), iIt = kT.indexOf("items");
    if (iIt < 0) return;
    var shT = sheetFor(tab);
    var dT = shT.getDataRange().getValues();
    for (var r2 = 1; r2 < dT.length; r2++) {
      var txt = String(dT[r2][iIt] || "");
      if (!txt || low(txt).indexOf(low(from)) === -1) continue;
      var its;
      try { its = JSON.parse(txt); } catch (eT) { continue; }
      if (!Array.isArray(its)) continue;
      var cambio = false;
      for (var j = 0; j < its.length; j++) {
        var it = its[j] || {};
        if (low(it.n) === low(from)) { it.n = to; cambio = true; }
        if (it.cv && typeof it.cv === "object") {
          for (var kc in it.cv) {
            if (low(kc) === low(from)) { it.cv[to] = it.cv[kc]; delete it.cv[kc]; cambio = true; }
          }
        }
      }
      if (cambio) { shT.getRange(r2 + 1, iIt + 1).setValue(JSON.stringify(its)); filasActualizadas++; }
    }
  });
  return { renamed: true, from: from, to: to, combosActualizados: combosActualizados, filasActualizadas: filasActualizadas };
}

/* -------------------------------- Utils ---------------------------------- */

function parseData(p) {
  if (p.data) {
    try {
      return JSON.parse(p.data);
    } catch (e) {}
  }
  var obj = {};
  for (var k in p) {
    if (["action", "callback", "tab", "id", "data"].indexOf(k) === -1) obj[k] = p[k];
  }
  return obj;
}
function now() {
  return Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd HH:mm");
}
function low(v) {
  return String(v || "").trim().toLowerCase();
}

/* ============================ SETUP / MANTENIMIENTO ====================== */

// Copia de seguridad MANUAL (ya no hay copias automáticas): duplica la planilla
// en la carpeta "Backups Suple Market" de tu Drive y conserva las últimas 30.
function backupAhora() {
  var file = DriveApp.getFileById(ss().getId());
  var folders = DriveApp.getFoldersByName("Backups Suple Market");
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder("Backups Suple Market");
  var stamp = Utilities.formatDate(new Date(), "America/Argentina/Buenos_Aires", "yyyy-MM-dd HH:mm");
  file.makeCopy("Backup Suple Market " + stamp, folder);
  // Conserva las 30 más nuevas
  var copias = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var c = it.next();
    if (c.getName().indexOf("Backup Suple Market ") === 0) copias.push(c);
  }
  copias.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  for (var i = 30; i < copias.length; i++) copias[i].setTrashed(true);
  return copias.length;
}

// Ejecutar UNA vez desde el editor (▶ quitarBackupsAutomaticos):
//  - borra los disparadores de copias diarias (había quedado uno repetido);
//  - deja UN disparador diario para el mail de avisos (solo manda algo si hubo
//    errores, pagos para revisar o la planilla se acerca al límite).
// Las copias que ya están en Drive NO se tocan (podés borrarlas a mano).
// Si alguna vez querés una copia, ejecutá ▶ backupAhora.
function quitarBackupsAutomaticos() {
  var quitados = 0, hayResumen = false;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var h = t.getHandlerFunction();
    if (h === "backupDiario") { ScriptApp.deleteTrigger(t); quitados++; }
    else if (h === "resumenDiario") hayResumen = true;
  });
  if (!hayResumen) ScriptApp.newTrigger("resumenDiario").timeBased().everyDays(1).atHour(9).create();
  var msg = "Copias automáticas quitadas: " + quitados + " · Mail de avisos " + (hayResumen ? "ya estaba" : "programado (9 am)");
  Logger.log(msg);
  try { SpreadsheetApp.getActive().toast(msg, "Suple Market", 8); } catch (e) {}
  return msg;
}

// Por si un disparador viejo de copias llega a correr antes de quitarlo: ya no copia nada.
function backupDiario() {
  try { resumenDiario(); } catch (e) { registrarError("resumenDiario", e, {}); }
}

// Ejecutar UNA vez desde el editor (▶ tareasPendientes). Hace los pendientes:
//  1) borra los pedidos de prueba "PRUEBA CLAUDE (borrar)" (quedan en Papelera
//     y, si habían descontado stock, lo repone);
//  2) actualiza los encabezados de Pedidos;
// Es seguro repetirla: si no hay nada que hacer, no cambia nada.
// Pedidos creados por pruebas automáticas (13/10/2026) contra la versión vieja.
var IDS_PRUEBA = ["ped1791863284000", "hack"];

function tareasPendientes() {
  var sh = sheetFor("Pedidos");
  var keys = keysOf("Pedidos");
  var iCli = keys.indexOf("cliente");
  var data = sh.getDataRange().getValues();
  var borrados = 0;
  for (var r = data.length - 1; r >= 1; r--) {
    var idFila = String(data[r][keys.indexOf("id")] || "");
    if (String(data[r][iCli] || "").toUpperCase().indexOf("PRUEBA CLAUDE") !== -1 ||
        IDS_PRUEBA.indexOf(idFila) !== -1) {
      reponerStockPedido(r + 1);
      guardarEnPapelera("Pedidos", r + 1);
      sh.deleteRow(r + 1);
      borrados++;
    }
  }
  writeHeader(sh, "Pedidos");
  // Cliente de prueba registrado con email inválido
  var shC = sheetFor("Clientes");
  var kC = keysOf("Clientes");
  var dC = shC.getDataRange().getValues();
  for (var rc = dC.length - 1; rc >= 1; rc--) {
    if (low(dC[rc][kC.indexOf("email")]) === "no-es-email") {
      guardarEnPapelera("Clientes", rc + 1);
      shC.deleteRow(rc + 1);
      borrados++;
    }
  }
  borrarCacheCatalogo();
  var msg = "Filas de prueba borradas: " + borrados;
  Logger.log(msg);
  try { SpreadsheetApp.getActive().toast(msg, "Suple Market", 8); } catch (e) {}
  return msg;
}

function setup() {
  var book = ss();
  Object.keys(TABLES).forEach(function (tab, idx) {
    var sh = book.getSheetByName(tab);
    if (!sh) {
      if (idx === 0 && book.getSheets().length === 1) sh = book.getSheets()[0].setName(tab);
      else sh = book.insertSheet(tab);
    }
    writeHeader(sh, tab);
  });
  seedCategorias();
  SpreadsheetApp.getActive().toast("Listo: pestañas creadas.", "NutriPointMarket", 5);
}

// Reescribe SOLO la pestaña Productos con las columnas correctas y la deja
// VACÍA (los productos los cargás vos). Útil si venías de un formato viejo.
// PELIGRO: borra todos los productos. Para ejecutarla hay que crear antes la
// propiedad del script PERMITIR_RESET = "si" (y borrarla después).
function resetProductos_BORRA_TODO() {
  if (PropertiesService.getScriptProperties().getProperty("PERMITIR_RESET") !== "si") {
    throw new Error("Bloqueado: creá la propiedad PERMITIR_RESET = si para habilitarlo.");
  }
  var sh = ss().getSheetByName("Productos");
  if (!sh) sh = ss().insertSheet("Productos");
  sh.clear();
  writeHeader(sh, "Productos");
  SpreadsheetApp.getActive().toast("Pestaña Productos lista (vacía).", "NutriPointMarket", 5);
}

// Escribe (o actualiza) SOLO la fila de encabezados de Pedidos, sin tocar los
// datos. Ejecutar una vez después de agregar la columna "Cobrado".
function encabezadosPedidos() {
  writeHeader(sheetFor("Pedidos"), "Pedidos");
  SpreadsheetApp.getActive().toast("Encabezados de Pedidos actualizados (incluye Cobrado, Email y Club).", "Suple Market", 5);
}

function writeHeader(sh, tab) {
  var titles = TABLES[tab].columns.map(function (c) {
    return c[1];
  });
  sh.getRange(1, 1, 1, titles.length).setValues([titles]);
  sh.getRange(1, 1, 1, titles.length)
    .setFontWeight("bold")
    .setBackground("#0C1E33")
    .setFontColor("#FFFFFF");
  sh.setFrozenRows(1);
  sh.autoResizeColumns(1, titles.length);
}

// Ejecutá esta función UNA vez y aceptá el permiso "Conectarse a un servicio
// externo". Sirve para autorizar los pedidos a internet (Mercado Pago, GitHub).
// Después republicá: Implementar → Administrar implementaciones → Versión nueva.
function autorizar() {
  var r = UrlFetchApp.fetch("https://api.mercadopago.com/", { muteHttpExceptions: true });
  Logger.log("Autorización OK. Respuesta de Mercado Pago: " + r.getResponseCode());
  return r.getResponseCode();
}

// Función opcional para setear el PIN del CRM y NO dejarlo en el código.
// Cambiá el valor, ejecutala UNA vez, y después volvé a poner "" para no dejarlo.
function setCrmPin() {
  var PIN = ""; // ← poné el PIN acá, ejecutá, y luego borralo
  if (PIN) {
    PropertiesService.getScriptProperties().setProperty("CRM_PIN", String(PIN));
    SpreadsheetApp.getActive().toast("PIN del CRM configurado.", "NutriPointMarket", 4);
  }
}


/* ================================== REDES ================================= */
// Sección «Redes» del CRM (v23):
// 1) Subir historias, posteos y reels al Drive, en las carpetas que la oficina
//    (ai-business-hq) importa cada hora para publicarlos con el OK del dueño.
//    Los archivos se suben por partes (videos grandes desde el celular) a una
//    carpeta temporal FUERA de la carpeta de contenido, y recién al terminar se
//    mueven a su lugar: así la oficina nunca importa una pieza a medio subir.
// 2) Ver y aprobar lo que la oficina tiene de Suple Market (puente crm-bridge).
//    La clave va en Propiedades del Script (OFICINA_CRM_KEY): el CRM nunca la ve.

var REDES_RAIZ_ID = "1bqXyufIqEZs82HNsb4RDrhzRDC73HW2r"; // carpeta raíz de contenido (una subcarpeta por empresa)
var REDES_TEMPORAL = "Suple Market - Subidas del CRM (temporal)";
var REDES_CARPETAS = {
  historia: "00 - Historias (todas)",
  posteo: "00 - Posteos (todos)",
  reel: "Reels listos para subir",
};
var REDES_PARTE_MAX = 4 * 1024 * 1024; // bytes por parte (múltiplo de 256 KB)
var REDES_MAX_FOTO = 40 * 1024 * 1024;
var REDES_MAX_VIDEO = 500 * 1024 * 1024;
var REDES_MAX_FOTOS_CARRUSEL = 10;
var OFICINA_CRM_URL = "https://ai-business-hq-cyan.vercel.app/api/crm-bridge";
var REDES_EXT = {
  "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/x-m4v": "m4v",
};

/** Nombre seguro para el Drive: sin caracteres raros ni sufijos que confundan a la oficina. */
function redesNombre(v) {
  var s = String(v || "")
    .replace(/[\\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s*[-_–]\s*(portada|cover|texto( para publicar)?|caption|copy|descripci[oó]n)\s*$/i, "")
    .replace(/^\s*(portada|carrusel|carousel|historia|story)\b[\s:–-]*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return s.slice(0, 80).trim();
}

function redesTipo(v) {
  var t = String(v || "");
  if (!REDES_CARPETAS[t]) throw new Error("Tipo inválido: elegí historia, posteo o reel.");
  return t;
}

function redesCarpetaEmpresa() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("REDES_CARPETA_ID");
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  var raiz = DriveApp.getFolderById(REDES_RAIZ_ID);
  var it = raiz.getFolders();
  while (it.hasNext()) {
    var c = it.next();
    if (/suple|nutri\s*point/i.test(c.getName())) {
      props.setProperty("REDES_CARPETA_ID", c.getId());
      return c;
    }
  }
  throw new Error("No encontré la carpeta de Suple Market en el Drive de contenido.");
}

/** Subcarpeta con ese nombre exacto (si no existe, la crea). */
function redesSubcarpeta(padre, nombre) {
  var it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

function redesDestino(tipo) {
  return redesSubcarpeta(redesCarpetaEmpresa(), REDES_CARPETAS[tipo]);
}

function redesTemporal() {
  var it = DriveApp.getFoldersByName(REDES_TEMPORAL);
  var tmp = it.hasNext() ? it.next() : DriveApp.createFolder(REDES_TEMPORAL);
  // Subidas que quedaron a medias (se cortó la señal): a la papelera después de un día.
  try {
    var viejas = tmp.getFolders();
    var limite = Date.now() - 24 * 3600 * 1000;
    while (viejas.hasNext()) {
      var v = viejas.next();
      if (v.getDateCreated().getTime() < limite) v.setTrashed(true);
    }
  } catch (e) {}
  return tmp;
}

/** ¿Ya hay algo con ese nombre en la carpeta? (para no pisar ni mezclar piezas). */
function redesNombreUsado(carpeta, tipo, nombre) {
  if (tipo === "posteo") {
    return carpeta.getFoldersByName(nombre).hasNext() || carpeta.getFoldersByName("Carrusel - " + nombre).hasNext();
  }
  var it = carpeta.getFiles();
  var base = nombre.toLowerCase();
  while (it.hasNext()) {
    var n = it.next().getName().toLowerCase().replace(/\.[^.]+$/, "");
    if (n === base || n.indexOf(base + " - ") === 0) return true;
  }
  return false;
}

function redesCache() {
  return CacheService.getScriptCache();
}

function redesLeer(prefijo, id) {
  var limpio = String(id || "").replace(/[^\w-]/g, "").slice(0, 60);
  var v = limpio && redesCache().get(prefijo + limpio);
  if (!v) throw new Error("La subida venció o no existe: volvé a subir la pieza.");
  return { id: limpio, data: JSON.parse(v) };
}

function redesGuardar(prefijo, id, data) {
  redesCache().put(prefijo + id, JSON.stringify(data), 21600);
}

/**
 * Empieza una pieza: historia (1 foto o video), posteo (1 foto, o 2 a 10 para
 * carrusel) o reel (video + portada opcional). Devuelve el id de la pieza.
 */
function redesPieza(p) {
  var tipo = redesTipo(p.tipo);
  var cantidad = Math.max(1, Math.min(REDES_MAX_FOTOS_CARRUSEL, Number(p.cantidad) || 1));
  var nombre = redesNombre(p.nombre);
  if (tipo === "historia") {
    nombre = "Historia " + Utilities.formatDate(new Date(), "America/Argentina/Buenos_Aires", "yyyy-MM-dd HH.mm.ss");
  } else if (!nombre) {
    throw new Error("Falta el nombre de la pieza.");
  }
  // Nombre único en la carpeta de destino (si ya existe, le suma « 2», « 3»...).
  var destino = redesDestino(tipo);
  var base = nombre;
  for (var i = 2; redesNombreUsado(destino, tipo, nombre); i++) {
    if (i > 50) throw new Error("Ya existen muchas piezas con ese nombre: usá otro.");
    nombre = base + " " + i;
  }
  var id = Utilities.getUuid().replace(/-/g, "");
  var tmp = redesTemporal().createFolder(id);
  redesGuardar("rpz_", id, { tipo: tipo, nombre: nombre, cantidad: cantidad, carpeta: tmp.getId(), archivos: 0 });
  return { ok: true, pieza: id, nombre: nombre };
}

/** Nombre final de cada archivo, con el formato que entiende la oficina. */
function redesNombreArchivo(pz, rol, orden, ext) {
  if (pz.tipo === "historia") return pz.nombre + "." + ext;
  if (pz.tipo === "reel") return rol === "portada" ? pz.nombre + " - portada." + ext : pz.nombre + "." + ext;
  // Posteo: una foto «<nombre>.jpg»; carrusel «<nombre> 1.jpg», «<nombre> 2.jpg»...
  return pz.cantidad > 1 ? pz.nombre + " " + orden + "." + ext : pz.nombre + "." + ext;
}

/** Abre la subida por partes de un archivo de la pieza (sesión reanudable de Drive). */
function redesSubirInicio(p) {
  var pz = redesLeer("rpz_", p.pieza);
  var mime = String(p.mime || "").toLowerCase();
  var ext = REDES_EXT[mime];
  if (!ext) throw new Error("Formato no soportado (" + (mime || "sin tipo") + "): subí JPG, PNG, WEBP, MP4 o MOV.");
  var esVideo = mime.indexOf("video/") === 0;
  var rol = p.rol === "portada" ? "portada" : esVideo ? "video" : "foto";
  var t = pz.data.tipo;
  if (rol === "portada" && (t !== "reel" || esVideo)) throw new Error("La portada tiene que ser una foto de un reel.");
  if (t === "reel" && rol === "foto") throw new Error("El reel tiene que ser un video.");
  if (t === "posteo" && esVideo) throw new Error("Los posteos son fotos: para un video usá Reel.");
  var tamano = Number(p.tamano) || 0;
  if (tamano <= 0) throw new Error("El archivo está vacío.");
  if (tamano > (esVideo ? REDES_MAX_VIDEO : REDES_MAX_FOTO)) throw new Error("El archivo es demasiado grande (máximo " + (esVideo ? "500" : "40") + " MB).");
  var orden = Math.max(1, Math.min(REDES_MAX_FOTOS_CARRUSEL, Number(p.orden) || 1));
  var nombre = redesNombreArchivo(pz.data, rol, orden, ext);
  var res = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true", {
    method: "post",
    contentType: "application/json; charset=UTF-8",
    payload: JSON.stringify({ name: nombre, parents: [pz.data.carpeta], mimeType: mime }),
    headers: {
      Authorization: "Bearer " + ScriptApp.getOAuthToken(),
      "X-Upload-Content-Type": mime,
      "X-Upload-Content-Length": String(tamano),
    },
    muteHttpExceptions: true,
  });
  var h = res.getHeaders() || {};
  var url = h.Location || h.location;
  if (res.getResponseCode() !== 200 || !url) {
    throw new Error("Drive no aceptó la subida (" + res.getResponseCode() + "): " + String(res.getContentText()).slice(0, 200));
  }
  var id = Utilities.getUuid().replace(/-/g, "");
  redesGuardar("rup_", id, { url: url, total: tamano, recibido: 0, pieza: pz.id });
  return { ok: true, subida: id, parte: REDES_PARTE_MAX, nombre: nombre };
}

/** Recibe una parte (base64) y la pasa a Drive. Devuelve cuántos bytes ya tiene Drive. */
function redesSubirParte(p) {
  var up = redesLeer("rup_", p.subida);
  var u = up.data;
  var desde = Number(p.desde) || 0;
  if (u.archivo) return { ok: true, listo: true, recibido: u.total, archivo: u.archivo };
  // Reintento de una parte que Drive ya tenía: se sigue desde donde quedó.
  if (desde < u.recibido) return { ok: true, listo: false, recibido: u.recibido };
  if (desde > u.recibido) throw new Error("Se perdió una parte de la subida: volvé a subir la pieza.");
  var bytes = Utilities.base64Decode(String(p.data || ""));
  if (!bytes.length) throw new Error("Llegó una parte vacía.");
  if (bytes.length > REDES_PARTE_MAX) throw new Error("Parte demasiado grande.");
  var fin = desde + bytes.length - 1;
  if (fin >= u.total) throw new Error("La subida trae más datos que el archivo.");
  if (fin < u.total - 1 && bytes.length % (256 * 1024) !== 0) throw new Error("Parte inválida (tamaño).");
  var res = UrlFetchApp.fetch(u.url, {
    method: "put",
    payload: bytes,
    headers: { "Content-Range": "bytes " + desde + "-" + fin + "/" + u.total },
    muteHttpExceptions: true,
    followRedirects: false,
  });
  var code = res.getResponseCode();
  if (code === 200 || code === 201) {
    var f = JSON.parse(res.getContentText() || "{}");
    u.recibido = u.total;
    u.archivo = f.id || "";
    redesGuardar("rup_", up.id, u);
    var pz = redesLeer("rpz_", u.pieza);
    pz.data.archivos = (pz.data.archivos || 0) + 1;
    redesGuardar("rpz_", pz.id, pz.data);
    return { ok: true, listo: true, recibido: u.total, archivo: u.archivo };
  }
  if (code === 308) {
    var h = res.getHeaders() || {};
    var rango = String(h.Range || h.range || "");
    var m = /bytes=0-(\d+)/.exec(rango);
    u.recibido = m ? Number(m[1]) + 1 : 0;
    redesGuardar("rup_", up.id, u);
    return { ok: true, listo: false, recibido: u.recibido };
  }
  throw new Error("Drive cortó la subida (" + code + "). Probá de nuevo.");
}

/** Termina la pieza: guarda el texto y la mueve a su carpeta (recién ahí la ve la oficina). */
function redesTerminar(p) {
  var pz = redesLeer("rpz_", p.pieza);
  var d = pz.data;
  if (d.listo) return { ok: true, nombre: d.nombre, url: d.url || "" };
  var tmp = DriveApp.getFolderById(d.carpeta);
  var archivos = [];
  var it = tmp.getFiles();
  while (it.hasNext()) archivos.push(it.next());
  var videos = archivos.filter(function (f) { return /^video\//.test(f.getMimeType()); });
  if (!archivos.length) throw new Error("Falta subir el archivo.");
  if (d.tipo === "historia" && archivos.length !== 1) throw new Error("Una historia lleva un solo archivo.");
  if (d.tipo === "reel" && videos.length !== 1) throw new Error("Falta el video del reel.");
  if (d.tipo === "posteo" && archivos.length !== d.cantidad) throw new Error("Faltan fotos del posteo: subiste " + archivos.length + " de " + d.cantidad + ".");
  var texto = String(p.texto || "").replace(/\r\n?/g, "\n").trim().slice(0, 2200);
  if (texto && d.tipo !== "historia") {
    tmp.createFile(d.nombre + " - Texto para publicar.txt", texto, MimeType.PLAIN_TEXT);
  }
  var destino = redesDestino(d.tipo);
  var url;
  if (d.tipo === "posteo") {
    tmp.setName(d.cantidad > 1 ? "Carrusel - " + d.nombre : d.nombre);
    tmp.moveTo(destino);
    url = tmp.getUrl();
  } else {
    var todos = tmp.getFiles();
    while (todos.hasNext()) todos.next().moveTo(destino);
    tmp.setTrashed(true);
    url = destino.getUrl();
  }
  d.listo = true;
  d.url = url;
  redesGuardar("rpz_", pz.id, d);
  return { ok: true, nombre: d.nombre, url: url };
}

/** Lo último que se subió a cada carpeta (historias, posteos y reels). */
function redesLista() {
  var empresa = redesCarpetaEmpresa();
  var out = {};
  for (var tipo in REDES_CARPETAS) {
    var it = empresa.getFoldersByName(REDES_CARPETAS[tipo]);
    var items = [];
    if (it.hasNext()) {
      var carpeta = it.next();
      var q = "'" + carpeta.getId() + "' in parents and trashed = false" +
        (tipo === "posteo" ? " and mimeType = 'application/vnd.google-apps.folder'" : " and not mimeType contains 'text/'");
      var res = UrlFetchApp.fetch(
        "https://www.googleapis.com/drive/v3/files?pageSize=15&orderBy=createdTime%20desc&fields=files(id,name,mimeType,createdTime,webViewLink)&q=" + encodeURIComponent(q),
        { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }
      );
      if (res.getResponseCode() === 200) {
        var files = (JSON.parse(res.getContentText()).files || []);
        items = files.map(function (f) {
          return { nombre: f.name, fecha: f.createdTime, url: f.webViewLink, video: /^video\//.test(f.mimeType), carpeta: f.mimeType === "application/vnd.google-apps.folder" };
        });
      }
    }
    out[tipo] = items;
  }
  return { ok: true, data: out };
}

/* ---- Conexión con la oficina (solo Suple Market) ---- */

function oficinaFetch(metodo, cuerpo, query) {
  var props = PropertiesService.getScriptProperties();
  var clave = String(props.getProperty("OFICINA_CRM_KEY") || "").trim();
  if (!clave) throw new Error("Falta conectar la oficina: cargá la clave OFICINA_CRM_KEY en Propiedades del script.");
  var opt = {
    method: metodo,
    headers: { Authorization: "Bearer " + clave },
    muteHttpExceptions: true,
  };
  if (cuerpo) {
    opt.contentType = "application/json";
    opt.payload = JSON.stringify(cuerpo);
  }
  var res = UrlFetchApp.fetch((props.getProperty("OFICINA_CRM_URL") || OFICINA_CRM_URL) + (query || ""), opt);
  var code = res.getResponseCode();
  if (code === 401) throw new Error("Clave de la oficina inválida: revisá OFICINA_CRM_KEY.");
  var json;
  try {
    json = JSON.parse(res.getContentText() || "{}");
  } catch (e) {
    throw new Error("La oficina no respondió bien (" + code + "). Probá en un rato.");
  }
  if (code < 200 || code >= 300) throw new Error("La oficina respondió con error (" + code + "): " + String(json.error || "").slice(0, 200));
  return json;
}

// Chat con el Director de la oficina (solo Suple Market). La respuesta se arma
// de fondo: el CRM manda el mensaje y después consulta cada pocos segundos
// mientras "pensando" sea true. Solo se ven las conversaciones abiertas desde el CRM.
function conversacionValida(c) {
  c = String(c || "").trim();
  if (c && !/^[\w-]{1,100}$/.test(c)) throw new Error("Conversación inválida.");
  return c;
}

function redesChatEnviar(p) {
  var mensaje = String((p && p.mensaje) || "").trim();
  if (!mensaje) throw new Error("Escribí un mensaje.");
  if (mensaje.length > 4000) throw new Error("El mensaje es muy largo (máximo 4000 caracteres).");
  var cuerpo = { message: mensaje };
  var c = conversacionValida(p && p.conversacion);
  if (c) cuerpo.conversationId = c;
  return { ok: true, data: oficinaFetch("post", cuerpo, "/chat") };
}

function redesChatLeer(p) {
  var c = conversacionValida(p && p.conversacion);
  return { ok: true, data: oficinaFetch("get", null, "/chat" + (c ? "?conversationId=" + encodeURIComponent(c) : "")) };
}

// Sin mes: lo que espera el OK, lo programado y lo último publicado. Con mes
// (AAAA-MM): el calendario de ese mes día por día, para la grilla del CRM.
function redesEstado(p) {
  var mes = String((p && p.mes) || "").trim();
  if (mes && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error("Mes inválido (usá AAAA-MM).");
  return { ok: true, data: oficinaFetch("get", null, mes ? "?mes=" + mes : "") };
}

/* ---- Lectura del CRM para la oficina (pedido de Nicolás, 03/12/2026) ---- */
// Solo lectura y solo con la clave de la oficina (OFICINA_CRM_KEY en Propiedades
// del script). Nunca devuelve clientes, teléfonos, emails, costos ni pagos.

function claveOficinaValida(clave) {
  var guardada = String(PropertiesService.getScriptProperties().getProperty("OFICINA_CRM_KEY") || "").trim();
  var dada = String(clave || "").trim();
  if (!guardada || dada.length !== guardada.length) return false;
  var dif = 0;
  for (var i = 0; i < guardada.length; i++) dif |= guardada.charCodeAt(i) ^ dada.charCodeAt(i);
  return dif === 0;
}

function slugWeb(nombre) {
  var de = "áàäâãéèëêíìïîóòöôõúùüûñç", a = "aaaaaeeeeiiiiooooouuuunc";
  var t = String(nombre).toLowerCase().replace(/[áàäâãéèëêíìïîóòöôõúùüûñç]/g, function (c) { return a.charAt(de.indexOf(c)); });
  return t.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

// precioWeb (precio de la web) está definida una sola vez, más arriba, con
// DESCUENTO_TRANSFERENCIA (antes había una copia con el 0,9 fijo que la pisaba).

function oficinaProductos() {
  var lista = listProductos(false);
  var out = [];
  for (var i = 0; i < lista.length; i++) {
    var p = lista[i];
    if (!(p.precio > 0)) continue;
    var img = String(p.imagen || "").split("|")[0].trim();
    if (img && img.charAt(0) === "/") img = SITE_URL + img;
    var lleva = p.cantidad > 0 || p.stock === false;
    out.push({
      nombre: p.nombre,
      marca: p.marca,
      categoria: p.categoria,
      combo: !!p.combo,
      precioWeb: precioWeb(p.precio),
      precioTransferencia: p.precio,
      precioCaja: p.precioCaja > 0 ? p.precioCaja : 0,
      porCaja: p.porCaja > 0 ? p.porCaja : 0,
      hayStock: p.stock !== false && (p.cantidad > 0 || !lleva),
      unidades: lleva ? Math.max(0, p.cantidad) : null,
      destacado: !!p.destacado,
      variantes: p.variantes,
      foto: img,
      link: SITE_URL + "/producto/" + slugWeb(p.nombre) + "/",
    });
  }
  return { actualizado: Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd HH:mm"), descuentoTransferencia: "10%", productos: out };
}

// Ventas agregadas por día y unidades por producto. ?dias=N (1 a 180, por defecto 30).
function oficinaVentas(p) {
  var dias = Math.min(180, Math.max(1, Math.floor(Number(p && p.dias) || 30)));
  var desde = new Date();
  desde.setHours(0, 0, 0, 0);
  desde.setDate(desde.getDate() - (dias - 1));
  var desdeTxt = Utilities.formatDate(desde, "GMT-3", "yyyy-MM-dd");
  var pedidos = listTable("Pedidos");
  var porDia = {};
  var porProducto = {};
  var total = { pedidos: 0, facturacion: 0, unidades: 0 };
  for (var i = 0; i < pedidos.length; i++) {
    var r = pedidos[i];
    var fecha = String(r.fecha || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha < desdeTxt) continue;
    // Solo ventas cobradas (no los "pendiente de pago" abandonados ni "revisar pago").
    var cobO = low(r.cobrado), estO = low(r.estado);
    if (cobO === "no" || (cobO !== "sí" && cobO !== "si" && estO !== "pagado" && estO !== "entregado")) continue;
    var monto = Number(r.monto) || 0;
    var d = porDia[fecha] || (porDia[fecha] = { fecha: fecha, pedidos: 0, facturacion: 0, unidades: 0 });
    d.pedidos++;
    d.facturacion += monto;
    total.pedidos++;
    total.facturacion += monto;
    var items = [];
    try { items = JSON.parse(r.items || "[]"); } catch (e) {}
    for (var j = 0; j < items.length; j++) {
      var it = items[j] || {};
      var nombre = String(it.n || "").trim();
      var q = Math.max(0, Math.floor(Number(it.q) || 0));
      if (!nombre || !q) continue;
      var pr = porProducto[nombre] || (porProducto[nombre] = { nombre: nombre, unidades: 0, pedidos: 0 });
      pr.unidades += q;
      pr.pedidos++;
      d.unidades += q;
      total.unidades += q;
    }
  }
  var listaDias = Object.keys(porDia).sort().map(function (k) { return porDia[k]; });
  var listaProd = Object.keys(porProducto).map(function (k) { return porProducto[k]; })
    .sort(function (a, b) { return b.unidades - a.unidades; });
  return { desde: desdeTxt, dias: dias, total: total, porDia: listaDias, porProducto: listaProd };
}

/* ---- Visitas a la tienda (pedido de la oficina, 21/12/2026) ---- */
// La tienda manda una visita por sesión del navegador con la fuente (de dónde
// vino). Se suman en la pestaña Visitas: un renglón por día y fuente.
var FUENTES_VISITA = {
  directo: 1, google: 1, instagram: 1, facebook: 1, tiktok: 1, whatsapp: 1,
  youtube: 1, mercadolibre: 1, mail: 1, anuncio: 1, otra_web: 1,
};

function diaVisita(v) {
  if (v instanceof Date) return Utilities.formatDate(v, "GMT-3", "yyyy-MM-dd");
  return String(v || "").slice(0, 10);
}

function registrarVisita(p) {
  var fuente = low(p.fuente).replace(/[^a-z_]/g, "");
  if (!FUENTES_VISITA[fuente]) fuente = "otra_web";
  var hoy = Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd").slice(0, 10);
  // Bloqueo corto: si hay mucha demanda (pedidos), la visita no se cuenta y listo.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return { ok: true, contada: false };
  try {
    var sh = sheetFor("Visitas");
    var n = sh.getLastRow();
    if (n >= 2) {
      // Los renglones de hoy están al final: alcanza con mirar los últimos.
      var desde = Math.max(2, n - 40);
      var vals = sh.getRange(desde, 1, n - desde + 1, 3).getValues();
      for (var i = vals.length - 1; i >= 0; i--) {
        if (diaVisita(vals[i][0]) === hoy && String(vals[i][1]) === fuente) {
          sh.getRange(desde + i, 3).setValue((Number(vals[i][2]) || 0) + 1);
          return { ok: true, contada: true };
        }
      }
    }
    sh.appendRow([hoy, fuente, 1]);
    return { ok: true, contada: true };
  } finally {
    lock.releaseLock();
  }
}

// Visitas y ventas por día para la oficina. ?dias=N (1 a 180, por defecto 30).
// Sin datos de clientes: solo totales.
function oficinaEstadisticas(p) {
  var v = oficinaVentas(p);
  var desde = String(v.desde).slice(0, 10);
  var filas = [];
  try { filas = sheetFor("Visitas").getDataRange().getValues().slice(1); } catch (e) {}
  var porDia = {}, porFuente = {}, total = 0, primera = "";
  for (var i = 0; i < filas.length; i++) {
    var f = diaVisita(filas[i][0]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) continue;
    if (!primera || f < primera) primera = f;
    if (f < desde) continue;
    var n = Math.max(0, Number(filas[i][2]) || 0);
    var fuente = String(filas[i][1] || "otra_web");
    porDia[f] = (porDia[f] || 0) + n;
    porFuente[fuente] = (porFuente[fuente] || 0) + n;
    total += n;
  }
  var ventasDia = {};
  v.porDia.forEach(function (d) { ventasDia[String(d.fecha).slice(0, 10)] = d; });
  var dias = [];
  var d0 = new Date(desde + "T12:00:00-03:00");
  for (var k = 0; k < v.dias; k++) {
    var fd = Utilities.formatDate(new Date(d0.getTime() + k * 86400000), "GMT-3", "yyyy-MM-dd").slice(0, 10);
    var vd = ventasDia[fd];
    dias.push({
      fecha: fd,
      visitas: porDia[fd] || 0,
      pedidos: vd ? vd.pedidos : 0,
      facturacion: vd ? vd.facturacion : 0,
      unidades: vd ? vd.unidades : 0,
    });
  }
  var fuentes = Object.keys(porFuente).map(function (k2) { return { fuente: k2, visitas: porFuente[k2] }; })
    .sort(function (a, b) { return b.visitas - a.visitas; });
  return {
    desde: desde,
    dias: v.dias,
    visitasMedidasDesde: primera || null,
    total: {
      visitas: total,
      pedidos: v.total.pedidos,
      facturacion: v.total.facturacion,
      unidades: v.total.unidades,
      conversion: total > 0 ? Math.round((v.total.pedidos / total) * 10000) / 100 : null,
    },
    porDia: dias,
    porFuente: fuentes,
  };
}

function redesAprobar(p) {
  var accion = p.accion === "reject" ? "reject" : p.accion === "approve" ? "approve" : "";
  if (!accion) throw new Error("Acción inválida.");
  var ids = p.ids;
  if (typeof ids === "string") {
    try { ids = JSON.parse(ids); } catch (e) { ids = []; }
  }
  ids = (Array.isArray(ids) ? ids : [])
    .map(function (x) { return String(x).slice(0, 100); })
    .filter(function (x) { return x; })
    .slice(0, 400);
  var todas = accion === "approve" && (p.todas === true || p.todas === "1" || p.todas === "true");
  if (!todas && !ids.length) throw new Error("Faltan las piezas.");
  var cuerpo = todas ? { action: "approve", all: true } : { action: accion, ids: ids };
  return { ok: true, data: oficinaFetch("post", cuerpo) };
}

/**
 * Autoprueba de la subida (correr a mano desde el editor). Sube un archivo de
 * prueba en 2 partes a la carpeta TEMPORAL (nunca a la de la oficina), revisa
 * que llegó entero y lo manda a la papelera. También lee la lista de subidos.
 */
function probarRedes() {
  var pz = redesPieza({ tipo: "historia" });
  var bytes = Utilities.newBlob(new Array(300 * 1024 + 1).join("x")).getBytes();
  var ini = redesSubirInicio({ pieza: pz.pieza, mime: "image/png", tamano: bytes.length });
  var r1 = redesSubirParte({ subida: ini.subida, desde: 0, data: Utilities.base64Encode(bytes.slice(0, 256 * 1024)) });
  var r2 = redesSubirParte({ subida: ini.subida, desde: r1.recibido, data: Utilities.base64Encode(bytes.slice(r1.recibido)) });
  var tmp = DriveApp.getFolderById(JSON.parse(CacheService.getScriptCache().get("rpz_" + pz.pieza)).carpeta);
  var f = tmp.getFiles().next();
  var ok = r1.ok && !r1.listo && r2.listo && f.getSize() === bytes.length;
  tmp.setTrashed(true);
  var lista = redesLista().data;
  var txt = (ok ? "SUBIDA OK" : "SUBIDA FALLÓ") + " (" + f.getSize() + " de " + bytes.length + " bytes, 2 partes). En el Drive: " +
    lista.historia.length + " historias, " + lista.posteo.length + " posteos, " + lista.reel.length + " reels.";
  Logger.log(txt);
  return txt;
}
