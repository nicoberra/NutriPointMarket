// Banco de pruebas del backend: node apps-script/test/test-gs.js
// memoria y mocks de los servicios de Google, y prueba el flujo completo.
const fs = require("fs");
const vm = require("vm");
const SRC = require("path").join(__dirname, "..", "Codigo.gs");

/* ----------------------------- Mocks de Google ---------------------------- */
function makeSheet(name, rows) {
  const sh = {
    name, rows,
    getName: () => name,
    getLastRow: () => sh.rows.length,
    getMaxRows: () => Math.max(1000, sh.rows.length),
    getMaxColumns: () => 26,
    getLastColumn: () => Math.max(0, ...sh.rows.map((r) => r.length)),
    appendRow: (r) => { sh.rows.push(r.slice()); },
    deleteRow: (n) => { sh.rows.splice(n - 1, 1); },
    setFrozenRows: () => {}, autoResizeColumns: () => {},
    getDataRange: () => ({ getValues: () => sh.rows.map((r) => r.slice()) }),
    getRange: (r, c, nr = 1, nc = 1) => {
      const ensure = () => { while (sh.rows.length < r + nr - 1) sh.rows.push([]); };
      const rng = {
        getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = sh.rows[r - 1 + i] || []; const o = []; for (let j = 0; j < nc; j++) o.push(row[c - 1 + j] === undefined ? "" : row[c - 1 + j]); out.push(o); } return out; },
        setValues: (v) => { ensure(); for (let i = 0; i < nr; i++) { const row = sh.rows[r - 1 + i]; for (let j = 0; j < nc; j++) row[c - 1 + j] = v[i][j]; } return rng; },
        getValue: () => { const row = sh.rows[r - 1] || []; return row[c - 1] === undefined ? "" : row[c - 1]; },
        setValue: (v) => { ensure(); sh.rows[r - 1][c - 1] = v; return rng; },
        setFontWeight: () => rng, setBackground: () => rng, setFontColor: () => rng,
      };
      return rng;
    },
  };
  return sh;
}
const book = { sheets: {} };
const bookApi = {
  getId: () => "TEST",
  getName: () => "Planilla simulada",
  getSheetByName: (n) => book.sheets[n] || null,
  insertSheet: (n) => (book.sheets[n] = makeSheet(n, [])),
  getSheets: () => Object.values(book.sheets),
};
const cacheStore = {};
let cacheHits = 0;
const mails = [];
const fetches = [];
const pushes = [];
let pushCodigo = () => 201;
let lockCalls = 0;
const props = { MP_ACCESS_TOKEN: "TEST-TOKEN", GITHUB_TOKEN: "GH" };
let mpPayment = null;
// Simula los dos disparadores de copias que habían quedado repetidos.
const triggers = [{ getHandlerFunction: () => "backupDiario" }, { getHandlerFunction: () => "backupDiario" }];
const ctx = {
  console,
  SpreadsheetApp: { openById: () => bookApi, getActiveSpreadsheet: () => bookApi, getActive: () => ({ toast: () => {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => (props[k] = v) }) },
  CacheService: { getScriptCache: () => ({
    get: (k) => { if (k in cacheStore) { cacheHits++; return cacheStore[k]; } return null; },
    getAll: (ks) => { const o = {}; ks.forEach((k) => { if (k in cacheStore) o[k] = cacheStore[k]; }); return o; },
    put: (k, v) => (cacheStore[k] = v),
    putAll: (o) => Object.assign(cacheStore, o),
    remove: (k) => delete cacheStore[k],
    removeAll: (ks) => ks.forEach((k) => delete cacheStore[k]),
  }) },
  LockService: { getScriptLock: () => ({ tryLock: () => { lockCalls++; return true; }, releaseLock: () => {} }) },
  Utilities: {
    formatDate: (d) => d.toISOString().slice(0, 16).replace("T", " "),
    computeDigest: (_alg, v) => Array.from(require("crypto").createHash("sha256").update(Array.isArray(v) ? Buffer.from(v.map((b) => b & 0xff)) : String(v)).digest()).map((b) => (b > 127 ? b - 256 : b)), DigestAlgorithm: {}, Charset: {}, base64Encode: (x) => Buffer.from(String(x)).toString("base64"),
    computeHmacSha256Signature: (v, k) => Array.from(require("crypto").createHmac("sha256", Buffer.from(k.map((b) => b & 0xff))).update(Buffer.from(v.map((b) => b & 0xff))).digest()).map((b) => (b > 127 ? b - 256 : b)),
    base64EncodeWebSafe: (bytes) => Buffer.from(bytes.map((b) => b & 0xff)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
    newBlob: (txt) => ({ getBytes: () => Array.from(Buffer.from(String(txt), "utf8")).map((b) => (b > 127 ? b - 256 : b)) }),
    getUuid: () => "uuid-" + Math.random(),
  },
  ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JAVASCRIPT: "js", JSON: "json" } },
  ScriptApp: {
    getService: () => ({ getUrl: () => "https://exec" }),
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: (t) => { triggers.splice(triggers.indexOf(t), 1); },
    newTrigger: (h) => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create: () => { triggers.push({ getHandlerFunction: () => h }); } }) }) }) }),
  },
  Session: { getEffectiveUser: () => ({ getEmail: () => "owner@test" }) },
  MailApp: { sendEmail: (to, subj, body) => mails.push({ to, subj, body }) },
  DriveApp: { getFileById: () => ({ makeCopy: () => {} }), getFoldersByName: () => ({ hasNext: () => false }), createFolder: () => ({ getFiles: () => ({ hasNext: () => false }) }) },
  UrlFetchApp: { fetch: (url, opt) => {
    fetches.push({ url, opt });
    if (url.indexOf("/checkout/preferences") !== -1) return { getResponseCode: () => 201, getContentText: () => JSON.stringify({ id: "PREF1", init_point: "https://mp/redirect?pref_id=PREF1" }) };
    if (url.indexOf("/v1/payments/") !== -1) return { getResponseCode: () => 200, getContentText: () => JSON.stringify(mpPayment) };
    if (url.indexOf("api.github.com") !== -1) return { getResponseCode: () => 201, getContentText: () => "{}" };
    return { getResponseCode: () => 200, getContentText: () => "{}" };
  }, fetchAll: (reqs) => reqs.map((q) => { pushes.push(q); return { getResponseCode: () => pushCodigo(q.url), getContentText: () => "" }; }) },
  Logger: { log: () => {} },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(SRC, "utf8") + "\nthis.__T = TABLES; this.__keysOf = keysOf;", ctx);

/* ------------------------------ Datos de prueba --------------------------- */
const T = ctx.__T;
const header = (tab) => T[tab].columns.map((c) => c[1]);
function rowFrom(tab, obj) { return T[tab].columns.map((c) => (obj[c[0]] === undefined ? "" : obj[c[0]])); }
book.sheets.Productos = makeSheet("Productos", [header("Productos"),
  rowFrom("Productos", { nombre: "WHEY PROTEIN TRUE MADE 1kg", categoria: "Proteínas", precio: 45000, stock: "sí", cantidad: 5, variantes: "Vainilla:3, Chocolate:2" }),
  rowFrom("Productos", { nombre: "CREATINA MONOHIDRATO  300 gr", categoria: "Creatina", precio: 33000, stock: "sí", cantidad: 2 }),
  rowFrom("Productos", { nombre: "Shaker", categoria: "Shakers", precio: 5000, stock: "no", cantidad: 0 }),
  rowFrom("Productos", { nombre: "Tape", categoria: "Kinesio", precio: 1000, stock: "sí", cantidad: "" }),
  rowFrom("Productos", { nombre: "Proteína + Creatina", categoria: "Combos", precio: 70000, stock: "sí", cantidad: 0, combo: JSON.stringify([{ n: "WHEY PROTEIN TRUE MADE 1kg", q: 1 }, { n: "CREATINA MONOHIDRATO  300 gr", q: 1 }]) }),
]);
book.sheets.Pedidos = makeSheet("Pedidos", [header("Pedidos"),
  rowFrom("Pedidos", { id: "ped1791863284000", cliente: "TEST CLAUDE NO CREAR", monto: 1, pago: "Transferencia", items: JSON.stringify([{ n: "WHEY PROTEIN TRUE MADE 1kg", v: "", q: 1 }]), descontado: "sí" }),
  rowFrom("Pedidos", { id: "ped1791863284000", cliente: "TEST", monto: 1, pago: "Bitcoin", items: JSON.stringify([{ n: "x", q: 1 }]), descontado: "sí" }),
  rowFrom("Pedidos", { id: "hack", cliente: "TEST" }),
  rowFrom("Pedidos", { id: "ped1700000000000", cliente: "Cliente Real", monto: 50000, pago: "Efectivo", items: "[]", estado: "nuevo" }),
]);
book.sheets.Clientes = makeSheet("Clientes", [header("Clientes"),
  rowFrom("Clientes", { id: "c1", nombre: "Juan Perez", email: "juan@test.com", clave: "v2$x" }),
  rowFrom("Clientes", { id: "c2", nombre: "", email: "no-es-email", clave: "v2$y" }),
]);
book.sheets.Suscriptores = makeSheet("Suscriptores", [header("Suscriptores")]);
book.sheets.Categorias = makeSheet("Categorias", [header("Categorias"), rowFrom("Categorias", { nombre: "Proteínas", orden: 1 })]);

/* --------------------------------- Helpers -------------------------------- */
// Las pruebas de lógica mandan muchas altas seguidas del mismo cliente ficticio:
// limpian los contadores del límite contra abuso. Las pruebas del límite lo apagan.
let limpiarLimites = true;
const call = (params, body) => {
  if (limpiarLimites) for (const k of Object.keys(cacheStore)) if (/^(rl_|loginfail_)/.test(k)) delete cacheStore[k];
  const e = { parameter: Object.assign({ callback: "cb" }, params) };
  if (body) e.postData = { contents: JSON.stringify(body) };
  const t = ctx.handle(e).text;
  return JSON.parse(t.slice(3, -1));
};
const prodRowSet = (name, col, val) => { const k = ctx.__keysOf("Productos"); const r = book.sheets.Productos.rows.find((x) => x[0] === name); r[k.indexOf(col)] = val; };
const prod = (name) => {
  const k = ctx.__keysOf("Productos");
  const r = book.sheets.Productos.rows.find((x) => x[0] === name);
  return { cantidad: r[k.indexOf("cantidad")], stock: r[k.indexOf("stock")], variantes: r[k.indexOf("variantes")] };
};
const pedidos = () => book.sheets.Pedidos.rows.slice(1);
const precioWeb = (b) => Math.round(b / 0.9 / 100) * 100;
let ok = 0, fail = 0;
const check = (name, cond, extra) => { if (cond) { ok++; console.log("  OK  ", name); } else { fail++; console.log("  FALLA", name, extra !== undefined ? JSON.stringify(extra) : ""); } };
// Las altas de la web llevan «¿Cómo nos conociste?» (obligatorio en la primera compra).
const addPedido = (o) => call({ action: "add", tab: "Pedidos", data: JSON.stringify("conocio" in o ? o : { ...o, conocio: "Conocidos" }) });
const items = (arr) => JSON.stringify(arr);

/* --------------------------------- Pruebas -------------------------------- */
console.log("Versión y lecturas");
check("version v31", call({ action: "version" }).version === "v31");
const l1 = call({ action: "productos_list" });
check("productos_list público sin costos", l1.ok && l1.data.length === 5 && !("costo" in l1.data[0]));
const hitsAntes = cacheHits;
call({ action: "productos_list" });
check("segunda lectura sale del caché", cacheHits > hitsAntes);
check("categorías públicas", call({ action: "list", tab: "Categorias" }).data.length === 1);
check("Clientes sin token → auth", call({ action: "list", tab: "Clientes" }).error === "auth");
check("alta en Clientes sin token → auth", call({ action: "add", tab: "Clientes", data: "{}" }).error === "auth");

console.log("Validación de pedidos");
let n0 = pedidos().length;
let r = addPedido({ id: "ped1791900000001", cliente: "Ana", monto: 1, pago: "Transferencia", envio: "Retiro en persona", items: items([{ n: "WHEY PROTEIN TRUE MADE 1kg", v: "Vainilla", q: 1 }]) });
check("total manipulado → rechazo", r.ok === false && /precios se actualizaron/.test(r.error), r);
check("  ...sin crear fila", pedidos().length === n0);
check("  ...queda en pestaña Errores", book.sheets.Errores && book.sheets.Errores.rows.length === 2);
check("medio de pago inválido", /Medio de pago/.test(addPedido({ id: "ped1791900000002", cliente: "A", monto: 1, pago: "Bitcoin", items: items([{ n: "Tape", q: 1 }]) }).error));
check("id inválido", /Id de pedido/.test(addPedido({ id: "hack2", cliente: "A", pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) }).error));
check("producto inexistente", /no disponible/.test(addPedido({ id: "ped1791900000003", cliente: "A", monto: 1, pago: "Efectivo", items: items([{ n: "Nada", q: 1 }]) }).error));

console.log("Stock");
check("sin stock (stock = no)", /Sin stock: Shaker/.test(addPedido({ id: "ped1791900000004", cliente: "A", monto: 5000, pago: "Efectivo", items: items([{ n: "Shaker", q: 1 }]) }).error));
check("más que la cantidad", /Solo quedan 2 unidades de CREATINA/.test(addPedido({ id: "ped1791900000005", cliente: "A", monto: 99000, pago: "Efectivo", items: items([{ n: "CREATINA MONOHIDRATO  300 gr", q: 3 }]) }).error));
check("más que la variante", /Solo quedan 2 de WHEY.*Chocolate/.test(addPedido({ id: "ped1791900000006", cliente: "A", monto: 135000, pago: "Efectivo", items: items([{ n: "WHEY PROTEIN TRUE MADE 1kg", v: "Chocolate", q: 3 }]) }).error));
check("cantidad no cargada y stock sí → se acepta", addPedido({ id: "ped1791900000007", cliente: "A", monto: 2000, pago: "Efectivo", items: items([{ n: "Tape", q: 2 }]) }).ok === true);
{
  console.log("¿Cómo nos conociste? (v31)");
  const kC = ctx.__keysOf("Pedidos");
  const conocioDe = (id) => book.sheets.Pedidos.rows.find((x) => x[kC.indexOf("id")] === id)?.[kC.indexOf("conocio")];
  const base = { cliente: "Nueva", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) };
  let rr = addPedido({ ...base, id: "ped1791900009901", email: "nueva@x.com", telefono: "1199990001", conocio: "" });
  check("primera compra sin respuesta → rechazo", /cómo nos conociste/i.test(rr.error || ""), rr);
  rr = addPedido({ ...base, id: "ped1791900009902", email: "nueva@x.com", telefono: "1199990001", conocio: "Por la tele" });
  check("respuesta inventada → rechazo", /cómo nos conociste/i.test(rr.error || ""), rr);
  rr = addPedido({ ...base, id: "ped1791900009903", email: "nueva@x.com", telefono: "1199990001", conocio: "Otros: " });
  check("«Otros» sin texto → rechazo", /cómo nos conociste/i.test(rr.error || ""), rr);
  check("club: cliente nuevo → yaCompro false", call({ action: "club", email: "nueva@x.com", telefono: "1199990001" }).data.yaCompro === false);
  rr = addPedido({ ...base, id: "ped1791900009904", email: "Nueva@X.com", telefono: "1199990001", conocio: "Redes sociales - TikTok" });
  check("primera compra con TikTok → se guarda", rr.ok && conocioDe("ped1791900009904") === "Redes sociales - TikTok", rr);
  check("club: ya compró (por email) → yaCompro true", call({ action: "club", email: "nueva@x.com" }).data.yaCompro === true);
  check("club: ya compró (por celular +54 9) → yaCompro true", call({ action: "club", telefono: "+54 9 11 9999-0001" }).data.yaCompro === true);
  rr = addPedido({ ...base, id: "ped1791900009905", email: "otro@x.com", telefono: "11 9999 0001", conocio: "" });
  check("segunda compra (mismo celular) sin preguntar → usa la primera", rr.ok && conocioDe("ped1791900009905") === "Redes sociales - TikTok", rr);
  check("la respuesta pública no devuelve el «conocio» copiado", rr.data && !("conocio" in rr.data) && !("telefono" in rr.data) && rr.data.id === "ped1791900009905", rr.data);
  rr = addPedido({ ...base, id: "ped1791900009906", email: "nueva@x.com", telefono: "1199990001", conocio: "Conocidos" });
  check("segunda compra: aunque mande otra respuesta, queda la primera", rr.ok && conocioDe("ped1791900009906") === "Redes sociales - TikTok", rr);
  rr = addPedido({ ...base, id: "ped1791900009907", email: "otra@x.com", telefono: "1199990002", conocio: "Redes sociales - Otra: Facebook" });
  check("«Otra» red con texto → se guarda", rr.ok && conocioDe("ped1791900009907") === "Redes sociales - Otra: Facebook", rr);
  rr = addPedido({ ...base, id: "ped1791900009908", email: "tres@x.com", telefono: "1199990003", conocio: "Otros: =HYPERLINK(1)\nvi un cartel" });
  check("«Otros» con texto → se guarda en una línea", rr.ok && /^Otros: =HYPERLINK\(1\) vi un cartel$/.test(conocioDe("ped1791900009908")), conocioDe("ped1791900009908"));
}

console.log("Pedido válido + reintento");
const okItems = items([{ n: "WHEY PROTEIN TRUE MADE 1kg", v: "Vainilla", q: 2 }]);
const totalMP = precioWeb(45000) * 2 + 7000;
n0 = pedidos().length;
r = addPedido({ id: "ped1791900000010", cliente: "Beto", telefono: "11", detalle: "2x whey", monto: totalMP, pago: "Mercado Pago", envio: "Calle 1 · Envío GBA 1 · Morón", montoEnvio: 1, items: okItems, estado: "pagado", descontado: "sí", cobrado: "sí" });
check("pedido MP válido creado", r.ok && pedidos().length === n0 + 1, r);
const fila = pedidos()[pedidos().length - 1];
const kP = ctx.__keysOf("Pedidos");
check("  ...monto recalculado", fila[kP.indexOf("monto")] === totalMP, fila[kP.indexOf("monto")]);
check("  ...envío 7000 tomado del servidor", fila[kP.indexOf("montoEnvio")] === 7000);
check("  ...estado lo fija el servidor", fila[kP.indexOf("estado")] === "pendiente de pago" && fila[kP.indexOf("cobrado")] === "");
check("  ...stock descontado (5→3, Vainilla 3→1)", prod("WHEY PROTEIN TRUE MADE 1kg").cantidad === 3 && /Vainilla:1/.test(prod("WHEY PROTEIN TRUE MADE 1kg").variantes), prod("WHEY PROTEIN TRUE MADE 1kg"));
check("  ...caché borrado tras escribir", !("cat_productos_n" in cacheStore));
r = addPedido({ id: "ped1791900000010", cliente: "Beto", monto: totalMP, pago: "Mercado Pago", envio: "Calle 1 · Envío GBA 1 · Morón", items: okItems });
check("reintento mismo pedido → ok sin duplicar", r.ok && r.repetido === true && pedidos().length === n0 + 1, r);
check("  ...sin descontar de nuevo", prod("WHEY PROTEIN TRUE MADE 1kg").cantidad === 3);
r = addPedido({ id: "ped1791900000010", cliente: "Otro", monto: 33000, pago: "Efectivo", items: items([{ n: "CREATINA MONOHIDRATO  300 gr", q: 1 }]) });
check("mismo id, otra compra → rechazo", r.ok === false && /ya existe/.test(r.error));
check("bloqueo usado en escrituras", lockCalls > 5);

console.log("Combo");
r = addPedido({ id: "ped1791900000011", cliente: "C", monto: 70000 * 2, pago: "Efectivo", items: items([{ n: "Proteína + Creatina", v: "", q: 3, cv: { "WHEY PROTEIN TRUE MADE 1kg": "Vainilla" } }]) });
check("combo sin stock de un componente → rechazo", r.ok === false && /Solo quedan/.test(r.error), r);
r = addPedido({ id: "ped1791900000012", cliente: "C", monto: 70000, pago: "Efectivo", items: items([{ n: "Proteína + Creatina", v: "", q: 1, cv: { "WHEY PROTEIN TRUE MADE 1kg": "Chocolate" } }]) });
check("combo con stock → ok y descuenta componentes", r.ok && prod("CREATINA MONOHIDRATO  300 gr").cantidad === 1 && /Chocolate:1/.test(prod("WHEY PROTEIN TRUE MADE 1kg").variantes), [r, prod("WHEY PROTEIN TRUE MADE 1kg")]);

console.log("Mercado Pago");
fetches.length = 0;
r = call({ action: "mp_crear_pref", pedido: "ped1791900000010", monto: 10, envio: 0, titulo: "x", email: "b@b.com" });
const pref = JSON.parse(fetches[0].opt.payload);
const sumaItems = pref.items.reduce((a, i) => a + i.unit_price * i.quantity, 0);
check("preferencia usa el monto guardado, no el de la web", r.ok && sumaItems === totalMP, pref.items);
check("  ...envío como ítem aparte", pref.items.length === 2 && pref.items[1].unit_price === 7000);
check("pedido inexistente → rechazo", /no encontrado/.test(call({ action: "mp_crear_pref", pedido: "pedNO", monto: 10 }).error));
check("pedido no MP → rechazo", /no es por Mercado Pago/.test(call({ action: "mp_crear_pref", pedido: "ped1791900000007", monto: 10 }).error));
mpPayment = { status: "approved", external_reference: "ped1791900000010", transaction_amount: 10 };
call({ action: "mp_webhook", type: "payment", "data.id": "555" });
let est = () => pedidos().find((x) => x[0] === "ped1791900000010")[kP.indexOf("estado")];
check("webhook con monto distinto → revisar pago", est() === "revisar pago", est());
mpPayment = { status: "approved", external_reference: "ped1791900000010", transaction_amount: totalMP };
call({ action: "mp_webhook", type: "payment", "data.id": "556" });
check("webhook con monto correcto → pagado", est() === "pagado");

// Webhook repetido: no vuelve a tocar el pedido
const nNotas = () => pedidos().find((x) => x[0] === "ped1791900000010")[kP.indexOf("notas")];
const notasAntes = nNotas();
pedidos().find((x) => x[0] === "ped1791900000010")[kP.indexOf("estado")] = "Entregado";
r = call({ action: "mp_webhook", type: "payment", "data.id": "556" });
check("webhook repetido → no cambia nada", est() === "Entregado" && nNotas() === notasAntes, [est(), nNotas()]);
mpPayment = { status: "approved", external_reference: "ped1791900000010", transaction_amount: totalMP };
call({ action: "mp_webhook", type: "payment", "data.id": "557" });
check("pago nuevo sobre pedido entregado → no pisa Entregado, marca cobrado", est() === "Entregado" && pedidos().find((x) => x[0] === "ped1791900000010")[kP.indexOf("cobrado")] === "sí");

console.log("Compras simultáneas (serializadas por el bloqueo) sobre stock bajo");
// Stock de creatina: 1 unidad. 5 clientes intentan comprarla.
const kPr = ctx.__keysOf("Productos");
const filaCre = book.sheets.Productos.rows.find((x) => x[0] === "CREATINA MONOHIDRATO  300 gr");
filaCre[kPr.indexOf("cantidad")] = 2; filaCre[kPr.indexOf("stock")] = "sí";
let exitos = 0, sinStock = 0;
for (let i = 0; i < 5; i++) {
  const rr = addPedido({ id: "ped17919001000" + (10 + i), cliente: "Comprador " + i, monto: 33000, pago: "Efectivo", items: items([{ n: "CREATINA MONOHIDRATO  300 gr", q: 1 }]) });
  if (rr.ok) exitos++; else if (/Sin stock|Solo quedan/.test(rr.error)) sinStock++;
}
check("5 compradores, 2 unidades → 2 pedidos y 3 rechazos", exitos === 2 && sinStock === 3, [exitos, sinStock]);
check("  ...stock final 0 y sin negativos", prod("CREATINA MONOHIDRATO  300 gr").cantidad === 0 && prod("CREATINA MONOHIDRATO  300 gr").stock === "no", prod("CREATINA MONOHIDRATO  300 gr"));
const r1 = addPedido({ id: "ped1791900200001", cliente: "Doble", monto: 2000, pago: "Efectivo", items: items([{ n: "WHEY PROTEIN TRUE MADE 1kg", v: "Vainilla", q: 1 }]) });
const nAntesDoble = pedidos().length;
const r2 = addPedido({ id: "ped1791900200001", cliente: "Doble", monto: 2000, pago: "Efectivo", items: items([{ n: "WHEY PROTEIN TRUE MADE 1kg", v: "Vainilla", q: 1 }]) });
check("doble clic (mismo id) → un solo pedido", (r1.ok ? r2.repetido === true : true) && pedidos().length === nAntesDoble, [r1, r2]);

console.log("Pedido del CRM repetido (mismo id)");
filaCre[kPr.indexOf("cantidad")] = 5; filaCre[kPr.indexOf("stock")] = "sí";
const nCrm = pedidos().length;
const altaCrm = () => ctx.addRow("Pedidos", { id: "id1791900300000123", cliente: "Sandra", monto: "66000", pago: "Efectivo", items: items([{ n: "CREATINA MONOHIDRATO  300 gr", v: "", q: 2 }]), descontado: "no" });
altaCrm(); altaCrm(); altaCrm();
check("3 envíos del mismo pedido → 1 fila", pedidos().length === nCrm + 1, pedidos().length - nCrm);
check("  ...stock descontado una sola vez (5→3)", prod("CREATINA MONOHIDRATO  300 gr").cantidad === 3, prod("CREATINA MONOHIDRATO  300 gr"));
ctx.deleteRow("Pedidos", "id1791900300000123");
check("eliminar el pedido repone el stock (3→5)", prod("CREATINA MONOHIDRATO  300 gr").cantidad === 5 && pedidos().length === nCrm);

console.log("Avisos graves");
const mailsAntes = mails.length;
ctx.registrarError("add", new Error("Exception: Service Spreadsheets timed out"), {});
ctx.registrarError("add", new Error("Exception: Service Spreadsheets timed out"), {});
ctx.registrarError("add", new Error("Sin stock: X"), {});
check("falla grave → 1 mail (límite 1 por hora); aviso al cliente → sin mail", mails.length === mailsAntes + 1, mails.length - mailsAntes);
check("verificarPlanilla informa producción", /PRODUCCIÓN|copia/.test(ctx.verificarPlanilla()));

console.log("Comprobante, registro y fórmulas");
check("comprobante no JPEG → rechazo", /JPEG/.test(call({ action: "subir_comprobante" }, { pedido: "ped1791900000007", data: "PHNjcmlwdD4=" }).error));
check("comprobante de pedido no transferencia → rechazo", /no es por transferencia/.test(call({ action: "subir_comprobante" }, { pedido: "ped1791900000007", data: "/9j/AAAA" }).error));
{
  // v30: el comprobante va a una carpeta PRIVADA de Drive (nunca al repo/web).
  const kP = ctx.__keysOf("Pedidos");
  const fila = book.sheets.Pedidos.rows.find((r) => r[kP.indexOf("id")] === "ped1791900000007");
  const pagoAntes = fila[kP.indexOf("pago")], estAntes = fila[kP.indexOf("estado")], cobAntes = fila[kP.indexOf("cobrado")], compAntes = fila[kP.indexOf("comprobante")];
  fila[kP.indexOf("pago")] = "Transferencia"; fila[kP.indexOf("estado")] = "pendiente"; fila[kP.indexOf("cobrado")] = "";
  const driveOrig0 = ctx.DriveApp, fetchOrig0 = ctx.UrlFetchApp.fetch, b64Orig = ctx.Utilities.base64Decode, blobOrig = ctx.Utilities.newBlob;
  const guardados = [], fetches = [];
  ctx.Utilities.base64Decode = (b) => Array.from(Buffer.from(b, "base64"));
  ctx.Utilities.newBlob = (bytes, tipo, nombre) => ({ bytes, tipo, nombre, getBytes: () => bytes });
  ctx.UrlFetchApp.fetch = (u) => { fetches.push(u); return { getResponseCode: () => 500, getContentText: () => "" }; };
  ctx.DriveApp = {
    getFolderById: () => { throw new Error("no"); },
    getFoldersByName: () => ({ hasNext: () => false }),
    createFolder: () => ({ getId: () => "CarpComp", createFile: (bl) => { guardados.push(bl); return { getId: () => "FileComp1" }; } }),
    getFileById: (id) => ({ getBlob: () => ({ getBytes: () => (id === "FileComp1" ? guardados[0].bytes : []) }) }),
  };
  r = call({ action: "subir_comprobante" }, { pedido: "ped1791900000007", data: "/9j/AAAA" });
  check("comprobante: se guarda en Drive privado, no en GitHub", r.ok && guardados.length === 1 && !fetches.some((u) => /github/.test(u)) && fila[kP.indexOf("comprobante")] === "drive:FileComp1", { r, fetches, comp: fila[kP.indexOf("comprobante")] });
  check("comprobante_ver sin token: auth", call({ action: "comprobante_ver", id: "ped1791900000007" }).error === "auth");
  r = call({ action: "comprobante_ver", id: "ped1791900000007", token: ctx.crearToken().token });
  check("comprobante_ver con token: devuelve la foto", r.ok && /^data:image\/jpeg;base64,./.test(r.data) && /drive\.google\.com\/file\/d\/FileComp1/.test(r.drive), r);
  ctx.DriveApp = driveOrig0; ctx.UrlFetchApp.fetch = fetchOrig0; ctx.Utilities.base64Decode = b64Orig; ctx.Utilities.newBlob = blobOrig;
  fila[kP.indexOf("pago")] = pagoAntes; fila[kP.indexOf("estado")] = estAntes; fila[kP.indexOf("cobrado")] = cobAntes; fila[kP.indexOf("comprobante")] = compAntes;
}
check("registro con email inválido → rechazo", /Email inválido/.test(call({ action: "registrar", data: JSON.stringify({ email: "no-es-email", password: "123456" }) }).error));
const nCli = book.sheets.Clientes.rows.length;
r = call({ action: "registrar", data: JSON.stringify({ nombre: "Juan Perez", email: "otro@test.com", password: "123456" }) });
check("registro con nombre existente → fila nueva (no pisa)", r.ok && book.sheets.Clientes.rows.length === nCli + 1, r);
filaCre[kPr.indexOf("cantidad")] = 5; filaCre[kPr.indexOf("stock")] = "sí";
const rF = addPedido({ id: "ped1791900000013", cliente: "=HYPERLINK(\"http://x\")", monto: 33000, pago: "Efectivo", items: items([{ n: "CREATINA MONOHIDRATO  300 gr", q: 1 }]) }); if (!rF.ok) console.log(rF);
const fForm = pedidos().find((x) => x[0] === "ped1791900000013");
check("fórmula escapada", fForm && String(fForm[kP.indexOf("cliente")]).startsWith("'="), fForm && fForm[kP.indexOf("cliente")]);

console.log("Tareas pendientes y resumen diario");
const cantAntes = prod("WHEY PROTEIN TRUE MADE 1kg").cantidad;
const papAntes = book.sheets.Papelera ? book.sheets.Papelera.rows.length : 1;
const msg = ctx.tareasPendientes();
check("borra las 3 filas de prueba + cliente de prueba", /borradas: 4/.test(msg), msg);
check("  ...el pedido real sigue", pedidos().some((x) => x[0] === "ped1700000000000"));
check("  ...ids de prueba eliminados", !pedidos().some((x) => x[0] === "ped1791863284000" || x[0] === "hack"));
check("  ...repone el stock del pedido de prueba", prod("WHEY PROTEIN TRUE MADE 1kg").cantidad === cantAntes + 1, [cantAntes, prod("WHEY PROTEIN TRUE MADE 1kg").cantidad]);
check("  ...cliente de prueba eliminado", !book.sheets.Clientes.rows.some((x) => x.includes("no-es-email")));
check("  ...todo queda en Papelera", book.sheets.Papelera && book.sheets.Papelera.rows.length === papAntes + 4);
pedidos().find((x) => x[0] === "ped1791900000010")[kP.indexOf("estado")] = "revisar pago";
const res = ctx.resumenDiario();
check("resumen diario manda mail con errores y pagos a revisar", mails.length >= 1 && /avisos del sistema/.test(mails[mails.length - 1].subj) && /Errores/.test(mails[mails.length - 1].body) && /revisar/.test(mails[mails.length - 1].body), res);

console.log("Límite contra abuso");
limpiarLimites = true; call({ action: "version" }); // contadores en cero
limpiarLimites = false;
filaCre[kPr.indexOf("cantidad")] = 50; filaCre[kPr.indexOf("stock")] = "sí";
const nRL = pedidos().length;
const altaWeb = (i, extra = {}) => addPedido(Object.assign({ id: "ped17919005" + String(i).padStart(5, "0"), cliente: "Comprador RL", telefono: "11 5555-0000", monto: 33000, pago: "Efectivo", envio: "", items: items([{ n: "CREATINA MONOHIDRATO  300 gr", q: 1 }]) }, extra));
const rRL = [1, 2, 3, 4, 5, 6].map((i) => altaWeb(i));
check("mismo teléfono: 5 pedidos pasan, el 6.º recibe el aviso amable", rRL.slice(0, 5).every((r) => r.ok) && /muchos intentos/.test(rRL[5].error || ""), rRL.map((r) => r.ok || r.error));
check("  ...el rechazo no crea fila ni se anota en Errores", pedidos().length === nRL + 5 && !book.sheets.Errores.rows.some((r) => /muchos intentos/.test(String(r[2]))));
check("otro cliente sigue pudiendo comprar", altaWeb(7, { telefono: "11 6666-1111", cliente: "Otro" }).ok === true);
check("campo trampa completado → rechazo sin crear fila", /No pudimos procesar/.test(altaWeb(8, { telefono: "11 7777-2222", hp_sm: "http://spam" }).error || "") && !pedidos().some((x) => x[0] === "ped1791900500008"));
const susc = [1, 2, 3, 4].map(() => call({ action: "add", tab: "Suscriptores", data: JSON.stringify({ email: "spam@test.com" }) }));
if (!(susc.slice(0, 3).every((r) => r.ok))) console.log("   susc:", JSON.stringify(susc));
check("suscriptor: 3 intentos por email y después aviso", susc.slice(0, 3).every((r) => r.ok) && /muchos intentos/.test(susc[3].error || ""));
book.sheets.Clientes.rows.push(rowFrom("Clientes", { id: "c9", nombre: "Lu", email: "lu@test.com", clave: ctx.nuevaClave("buena") }));
const malos = [1, 2, 3, 4, 5].map(() => call({ action: "login", email: "lu@test.com", password: "mala" }));
const tras5 = call({ action: "login", email: "lu@test.com", password: "buena" });
check("login: tras 5 claves incorrectas, bloqueo aunque la clave sea buena", malos.every((r) => r.ok === false) && tras5.ok === false && /15 minutos/.test(tras5.error), tras5);
delete cacheStore["loginfail_lu@test.com"];
check("  ...pasado el bloqueo, la clave buena entra", call({ action: "login", email: "lu@test.com", password: "buena" }).ok === true);
const nCrmRL = pedidos().length;
for (let i = 0; i < 8; i++) ctx.handle({ parameter: { action: "version" } }); // el CRM con token no pasa por el límite (se prueba con addRow directo)
for (let i = 0; i < 8; i++) ctx.addRow("Pedidos", { id: "idRL" + i, cliente: "Comprador RL", telefono: "11 5555-0000", monto: "1", pago: "Efectivo", items: "[]" });
check("CRM: sin límite (8 altas del mismo cliente)", pedidos().length === nCrmRL + 8);
limpiarLimites = true;

console.log("Envío gratis desde $120.000");
book.sheets.Productos.rows.push(rowFrom("Productos", { nombre: "Combo grande", categoria: "Combos", precio: 110000, stock: "sí", cantidad: 10 }), rowFrom("Productos", { nombre: "Chico", categoria: "Varios", precio: 1000, stock: "sí", cantidad: 50 }));
const eg = (i, extra) => addPedido(Object.assign({ id: "ped17919009" + String(i).padStart(5, "0"), cliente: "Cliente envío " + i, telefono: "11 4000-00" + String(i).padStart(2, "0"), pago: "Transferencia", envio: "Calle 1 · Envío GBA 1 · Morón" }, extra));
const egA = eg(1, { monto: 110000, items: items([{ n: "Combo grande", q: 1 }]) });
check("compra desde $120.000 (precio web $122.200): envío gratis", egA.ok === true && pedidos().some((x) => x[0] === "ped1791900900001"), egA);
const egB = eg(2, { monto: 17000, items: items([{ n: "Chico", q: 10 }]) });
check("compra chica ($11.000 web): se cobra el envío GBA 1", egB.ok === true, egB);
const egC = eg(3, { monto: 117000, items: items([{ n: "Combo grande", q: 1 }]) });
check("compra grande cobrando envío → rechazo (la web y el CRM calculan igual)", egC.ok === false && /Los precios se actualizaron/.test(egC.error || ""), egC);

console.log("Compras de mercadería");
check("Compras sin token → auth (ver)", call({ action: "list", tab: "Compras" }).error === "auth");
check("Compras sin token → auth (cargar)", call({ action: "add", tab: "Compras", data: JSON.stringify({ proveedor: "X" }) }).error === "auth");
check("  ...y no se creó la pestaña", !book.sheets.Compras);
ctx.addRow("Compras", { fecha: "2026-10-20", proveedor: "Distribuidora Sur", detalle: "10x Creatina 300 g", total: "250000", pago: "Transferencia" });
check("CRM: primera compra crea la pestaña Compras con títulos", !!book.sheets.Compras && book.sheets.Compras.rows[0][2] === "Proveedor");
const lc = ctx.listTable("Compras");
check("  ...y se lista con id, proveedor y total", lc.length === 1 && /^id\d+/.test(lc[0].id) && lc[0].proveedor === "Distribuidora Sur" && String(lc[0].total) === "250000", lc);

console.log("Compras que suman stock");
const kPc = ctx.keysOf("Productos");
const prodRow = (n) => book.sheets.Productos.rows.find((r) => String(r[0]).toLowerCase() === n.toLowerCase());
const cant = (n) => Number(prodRow(n)[kPc.indexOf("cantidad")]) || 0;
const varQ = (n, v) => { const m = String(prodRow(n)[kPc.indexOf("variantes")]).match(new RegExp(v + ":(\\d+)")); return m ? Number(m[1]) : null; };
const W = "WHEY PROTEIN TRUE MADE 1kg", CR = "CREATINA MONOHIDRATO  300 gr";
const w0 = cant(W), wv0 = varQ(W, "Vainilla"), c0 = cant(CR);
ctx.addRow("Compras", { id: "idCS1", proveedor: "El Nogal", detalle: "4 x ENA · Whey · $1 c/u", total: "4", items: JSON.stringify([{ n: W, v: "Vainilla", q: 4 }, { n: CR, q: 3 }]) });
const fC = () => book.sheets.Compras.rows.find((r) => r[0] === "idCS1");
check("compra nueva: suma al total, a la variante y marca 'Stock sumado'", cant(W) === w0 + 4 && varQ(W, "Vainilla") === wv0 + 4 && cant(CR) === c0 + 3 && fC()[ctx.keysOf("Compras").indexOf("sumado")] === "sí", [cant(W), w0, varQ(W, "Vainilla"), wv0, cant(CR), c0]);
ctx.updateRow("Compras", "idCS1", { items: JSON.stringify([{ n: CR, q: 1 }]) });
check("editar la compra: resta lo viejo y suma lo nuevo", cant(W) === w0 && varQ(W, "Vainilla") === wv0 && cant(CR) === c0 + 1, [cant(W), cant(CR)]);
ctx.deleteRow("Compras", "idCS1");
check("borrar la compra: devuelve el stock", cant(W) === w0 && cant(CR) === c0, [cant(W), cant(CR)]);
const cAntes = cant(CR);
ctx.updateRow("Compras", lc[0].id, { items: JSON.stringify([{ n: CR, q: 5 }]) });
check("compra vieja (sin 'Stock sumado'): editarla no toca el stock", cant(CR) === cAntes);

console.log("Compras con productos nuevos");
const nProd0 = book.sheets.Productos.rows.length;
ctx.addRow("Compras", { id: "idCN1", proveedor: "El Nogal", detalle: "4 x Gold · Proteína Nueva Chocolate · $50.000 c/u", total: "200000", items: JSON.stringify([{ nuevo: true, n: "Proteína Nueva Chocolate", marca: "Gold Nutrition", q: 4, costo: 50000 }]) });
const pn = prodRow("Proteína Nueva Chocolate");
check("producto nuevo: se crea con marca, costo y las unidades compradas", !!pn && book.sheets.Productos.rows.length === nProd0 + 1 && pn[kPc.indexOf("marca")] === "Gold Nutrition" && Number(pn[kPc.indexOf("costo")]) === 50000 && cant("Proteína Nueva Chocolate") === 4, pn);
check("  ...sin precio (no aparece en la web hasta completarlo)", Number(pn[kPc.indexOf("precio")]) === 0);
ctx.addRow("Compras", { id: "idCN2", proveedor: "El Nogal", detalle: "2 x Gold · Proteína Nueva Chocolate · $50.000 c/u", total: "100000", items: JSON.stringify([{ nuevo: true, n: "Proteína Nueva Chocolate", marca: "Gold Nutrition", q: 2, costo: 50000 }]) });
check("segunda compra del mismo producto: no lo duplica, suma stock", book.sheets.Productos.rows.length === nProd0 + 1 && cant("Proteína Nueva Chocolate") === 6);
ctx.deleteRow("Compras", "idCN2");
check("borrar esa compra: resta su stock (el producto queda)", cant("Proteína Nueva Chocolate") === 4 && !!prodRow("Proteína Nueva Chocolate"));

console.log("Compras: leer fotos, archivos y texto con Claude");
{
  const drive = [];
  let claude = null, claudeReq = null;
  ctx.Utilities.base64Decode = (b) => Array.from(Buffer.from(b, "base64"));
  ctx.Utilities.newBlob = (bytes, tipo, nombre) => ({ bytes, tipo, nombre, getBytes: () => Array.from(Buffer.from(String(bytes), "utf8")).map((b) => (b > 127 ? b - 256 : b)) });
  ctx.DriveApp.getFoldersByName = () => ({ hasNext: () => false });
  ctx.DriveApp.createFolder = () => ({ createFile: (blob) => { drive.push(blob); return { getId: () => "F" + drive.length, getUrl: () => "https://drive.google.com/file/d/F" + drive.length }; } });
  const fetchOrig = ctx.UrlFetchApp.fetch;
  ctx.UrlFetchApp.fetch = (url, opt) => {
    if (url.indexOf("api.anthropic.com") === -1) return fetchOrig(url, opt);
    claudeReq = { url, opt, body: JSON.parse(opt.payload) };
    return { getResponseCode: () => claude.code, getContentText: () => JSON.stringify(claude.json) };
  };
  const foto = { job: "jobA", nombre: "factura.jpg", tipo: "image/jpeg", data: Buffer.from("imagen-falsa").toString("base64"), catalogo: ['"CREATINA MONOHIDRATO  300 gr||" · marca: ENA'] };

  let r = ctx.compraArchivo(foto);
  check("sin clave de Claude: el archivo se guarda igual y avisa qué falta", r.ok && r.archivo.id === "F1" && /ANTHROPIC_API_KEY/.test(r.errorLectura) && drive.length === 1 && !claudeReq, r);
  check("  ...el resultado queda para que el CRM lo consulte", ctx.compraArchivoEstado({ job: "jobA" }).archivo.id === "F1");
  check("trabajo desconocido → pendiente", ctx.compraArchivoEstado({ job: "otro" }).pendiente === true);

  props.ANTHROPIC_API_KEY = "sk-ant-prueba";
  claude = { code: 200, json: { stop_reason: "end_turn", content: [
    { type: "thinking", thinking: "" },
    { type: "text", text: JSON.stringify({ proveedor: " El Nogal ", fecha: "22/10/2026", total: 45365.4, notas: "", dudas: "",
      items: [
        { marca: "ENA", producto: "Creatina Monohidrato 300 g", variante: "", cantidad: 3, precioUnitario: 15121.8, catalogo: "CREATINA MONOHIDRATO  300 gr||" },
        { marca: "", producto: "", variante: "", cantidad: 1, precioUnitario: 1, catalogo: "" },
        { marca: "Star", producto: "Whey", variante: "Vainilla", cantidad: -2, precioUnitario: "x", catalogo: "" },
      ] }) },
  ] } };
  r = ctx.compraArchivo(Object.assign({}, foto, { job: "jobB" }));
  const a = r.analisis || {};
  check("foto leída: proveedor, productos, cantidades y precios", r.ok && a.proveedor === "El Nogal" && a.items.length === 2 && a.items[0].cantidad === 3 && a.items[0].precioUnitario === 15121.8 && a.items[0].catalogo === "CREATINA MONOHIDRATO  300 gr||", a);
  check("  ...descarta renglones vacíos y números inválidos; fecha inválida queda vacía", a.items[1].cantidad === 0 && a.items[1].precioUnitario === 0 && a.fecha === "");
  const req = claudeReq.body, h = claudeReq.opt.headers;
  check("pedido a Claude: modelo, versión de API, clave por header y salida con esquema", req.model === "claude-haiku-5-5" && h["anthropic-version"] === "2026-10-21" && h["x-api-key"] === "sk-ant-prueba" && req.output_config.format.type === "json_schema" && !("fallbacks" in req) && !h["anthropic-beta"]);
  check("  ...la foto va como imagen y el catálogo en el mensaje", req.messages[0].content[0].type === "image" && req.messages[0].content[0].source.media_type === "image/jpeg" && /CREATINA MONOHIDRATO/.test(req.messages[0].content[1].text));
  check("  ...sin temperature/top_p (la versión 2026-10-21 los rechaza)", !("temperature" in req) && !("top_p" in req) && !("top_k" in req));

  const nDrive = drive.length;
  r = ctx.compraArchivo({ job: "jobC", texto: "El Nogal: 3 creatinas ENA 300 g a 15.121,80", catalogo: [] });
  check("compra escrita a mano: se lee sin guardar nada en Drive", r.ok && !r.archivo && drive.length === nDrive && claudeReq.body.messages[0].content[0].type === "text" && /3 creatinas/.test(claudeReq.body.messages[0].content[0].text));

  r = ctx.compraArchivo({ job: "jobD", nombre: "lista.xlsx", tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: Buffer.from("zip").toString("base64"), texto: "Producto | Cant | Precio\nCreatina | 3 | 15121,80" });
  check("Excel: se guarda el original y se lee el texto extraído", r.ok && r.archivo && claudeReq.body.messages[0].content[0].type === "text" && /lista\.xlsx/.test(claudeReq.body.messages[0].content[0].text));

  r = ctx.compraArchivo({ job: "jobE", nombre: "x.zip", tipo: "application/zip", data: Buffer.from("zip").toString("base64") });
  check("tipo que no se puede leer: se guarda y avisa", r.ok && r.archivo && /no se puede leer/.test(r.errorLectura));

  claude = { code: 401, json: { error: { message: "invalid x-api-key" } } };
  r = ctx.compraArchivo(Object.assign({}, foto, { job: "jobF" }));
  check("clave inválida: mensaje claro", /no es válida/.test(r.errorLectura));
  claude = { code: 200, json: { stop_reason: "max_tokens", content: [] } };
  r = ctx.compraArchivo({ job: "jobG", texto: "mucho" });
  check("respuesta cortada (texto solo): error claro", r.ok === false && /muy largo/.test(r.error));
  check("sin archivo ni texto: error", ctx.compraArchivo({ job: "jobH" }).ok === false);
  check("sin token: no se puede leer ni consultar", call({ action: "compra_archivo_estado", job: "jobB" }).error === "auth" && call({ action: "compra_archivo", job: "z" }, { texto: "x" }).error === "auth");
  delete props.ANTHROPIC_API_KEY;
  ctx.UrlFetchApp.fetch = fetchOrig;
}

console.log("Compras pendientes (se revisan y se suman después)");
{
  const sumado = (id) => { const k = ctx.keysOf("Compras"); return book.sheets.Compras.rows.find((r) => r[0] === id)[k.indexOf("sumado")]; };
  const itemsDe = (id) => { const k = ctx.keysOf("Compras"); return book.sheets.Compras.rows.find((r) => r[0] === id)[k.indexOf("items")]; };
  const c0 = cant("CREATINA MONOHIDRATO  300 gr");
  ctx.addRow("Compras", { id: "idPend1", proveedor: "El Nogal", detalle: "2 x Star · Creatina", total: "40000", sumar: "no", items: JSON.stringify([{ n: "CREATINA MONOHIDRATO  300 gr", q: 2, i: 0 }]) });
  check("guardada sin sumar: queda pendiente y el stock no cambia", sumado("idPend1") === "no" && cant("CREATINA MONOHIDRATO  300 gr") === c0 && /CREATINA/.test(itemsDe("idPend1")));
  ctx.updateRow("Compras", "idPend1", { proveedor: "El Nogal", items: JSON.stringify([{ n: "CREATINA MONOHIDRATO  300 gr", q: 3, i: 0 }]) });
  check("  ...editarla cambia los productos sin tocar el stock", cant("CREATINA MONOHIDRATO  300 gr") === c0 && /"q":3/.test(itemsDe("idPend1")) && sumado("idPend1") === "no");
  let r = call({ action: "compra_sumar_stock", id: "idPend1" });
  check("sin token no se puede sumar", r.error === "auth" && cant("CREATINA MONOHIDRATO  300 gr") === c0);
  ctx.compraSumarStock("idPend1");
  check("sumar al stock: suma las unidades y queda marcada", cant("CREATINA MONOHIDRATO  300 gr") === c0 + 3 && sumado("idPend1") === "sí");
  const otra = ctx.compraSumarStock("idPend1");
  check("  ...sumar de nuevo (doble clic) no vuelve a sumar", otra.yaEstaba === true && cant("CREATINA MONOHIDRATO  300 gr") === c0 + 3);
  ctx.addRow("Compras", { id: "idPend2", proveedor: "X", detalle: "1 x Star · Creatina", total: "1", sumar: "no", items: JSON.stringify([{ n: "CREATINA MONOHIDRATO  300 gr", q: 1, i: 0 }]) });
  ctx.updateRow("Compras", "idPend2", { proveedor: "X", sumar: "sí", items: JSON.stringify([{ n: "CREATINA MONOHIDRATO  300 gr", q: 4, i: 0 }]) });
  check("editar una pendiente con 'sumar al stock': suma lo editado una sola vez", cant("CREATINA MONOHIDRATO  300 gr") === c0 + 7 && sumado("idPend2") === "sí");
  ctx.addRow("Compras", { id: "idPend3", proveedor: "X", detalle: "1 x Star · Creatina", total: "1", items: JSON.stringify([{ n: "CREATINA MONOHIDRATO  300 gr", q: 1, i: 0 }]) });
  check("sin indicar nada (CRM viejo): suma al guardar como antes", cant("CREATINA MONOHIDRATO  300 gr") === c0 + 8 && sumado("idPend3") === "sí");
  ctx.addRow("Compras", { id: "idPend4", proveedor: "X", detalle: "1 x Algo", total: "1", sumar: "no", items: "[]" });
  let err = ""; try { ctx.compraSumarStock("idPend4"); } catch (e) { err = e.message; }
  check("pendiente sin productos asociados: avisa y no suma", /no tiene productos/.test(err));
  ctx.deleteRow("Compras", "idPend1"); ctx.deleteRow("Compras", "idPend2"); ctx.deleteRow("Compras", "idPend3"); ctx.deleteRow("Compras", "idPend4");
  check("borrar las compras sumadas resta lo sumado (vuelve al stock inicial)", cant("CREATINA MONOHIDRATO  300 gr") === c0);
}

console.log("Varias categorías por producto");
{
  const kP = ctx.keysOf("Productos");
  const catDe = (n) => String(book.sheets.Productos.rows.find((x) => x[0] === n)[kP.indexOf("categoria")]);
  ctx.addRow("Productos", { nombre: "Chipa Test", categoria: "Snacks | Pancakes PROTEICOS", precio: 0, stock: "no", cantidad: 0 });
  ctx.addRow("Productos", { nombre: "Cookie Test", categoria: "Snacks", precio: 0, stock: "no", cantidad: 0 });
  ctx.addRow("Productos", { nombre: "Combo Test", categoria: "Snacks proteicos | Snacks", precio: 0, stock: "no", cantidad: 0 });
  ctx.categoriaRename("Snacks", "Snacks proteicos");
  check("renombrar una categoría la cambia dentro de las que tienen varias", catDe("Chipa Test") === "Snacks proteicos | Pancakes PROTEICOS", catDe("Chipa Test"));
  check("  ...y en las que tienen una sola", catDe("Cookie Test") === "Snacks proteicos");
  check("  ...sin repetirla si ya estaba en la nueva", catDe("Combo Test") === "Snacks proteicos", catDe("Combo Test"));
  check("  ...y no toca categorías que solo empiezan igual", catDe("Chipa Test").indexOf("Pancakes PROTEICOS") > 0);
  ["Chipa Test", "Cookie Test", "Combo Test"].forEach((n) => ctx.deleteRow("Productos", n));
}

console.log("Venta por caja o por unidad");
{
  ctx.addRow("Productos", { nombre: "Barra Test", categoria: "Snacks", precio: 2400, stock: "sí", cantidad: 25, variantes: "Choco:15, Mani:10", porCaja: 10, precioCaja: 20000 });
  ctx.addRow("Productos", { nombre: "Barra Sin Caja", categoria: "Snacks", precio: 1000, stock: "sí", cantidad: 30, porCaja: 10 });
  const v = () => String(prod("Barra Test").variantes);
  const lista = call({ action: "productos_list" }).data.find((x) => x.nombre === "Barra Test");
  check("productos_list trae unidades por caja y precio de la caja", lista && lista.porCaja === 10 && lista.precioCaja === 20000, lista);
  let rc = addPedido({ id: "ped1794400000001", cliente: "Caja", monto: 2400, pago: "Efectivo", items: items([{ n: "Barra Test", v: "Choco", q: 1, caja: true }]) });
  check("caja cobrada al precio de una barrita → rechazo", rc.ok === false && /precios se actualizaron/.test(rc.error), rc);
  rc = addPedido({ id: "ped1794400000002", cliente: "Caja", monto: 20000, pago: "Efectivo", items: items([{ n: "Barra Test", v: "Choco", q: 1, caja: true }]) });
  check("caja → precio de la caja y descuenta sus 10 unidades", rc.ok && /Choco:5/.test(v()) && prod("Barra Test").cantidad === 15, [rc, prod("Barra Test")]);
  rc = addPedido({ id: "ped1794400000003", cliente: "Caja", monto: 20000, pago: "Efectivo", items: items([{ n: "Barra Test", v: "Choco", q: 1, caja: true }]) });
  check("caja abierta (quedan 5) → no se puede vender otra caja", rc.ok === false && /Solo quedan|Sin stock/.test(rc.error), rc);
  rc = addPedido({ id: "ped1794400000004", cliente: "Suelta", monto: 2400, pago: "Efectivo", items: items([{ n: "Barra Test", v: "Choco", q: 1 }]) });
  check("  ...pero sí por unidad (precio de la barrita, descuenta 1)", rc.ok && /Choco:4/.test(v()), [rc, v()]);
  rc = addPedido({ id: "ped1794400000005", cliente: "MP", monto: precioWeb(20000), pago: "Mercado Pago", items: items([{ n: "Barra Test", v: "Mani", q: 1, caja: true }]) });
  check("caja por Mercado Pago → precio publicado de la caja", rc.ok && /Mani:0/.test(v()), [rc, v()]);
  rc = addPedido({ id: "ped1794400000006", cliente: "X", monto: 1000, pago: "Efectivo", items: items([{ n: "Barra Sin Caja", q: 1, caja: true }]) });
  check("producto sin precio de caja → no se vende por caja", rc.ok === false && /no se vende por caja/.test(rc.error), rc);
  ctx.deleteRow("Pedidos", "ped1794400000002");
  check("borrar el pedido de la caja repone las 10 unidades", /Choco:14/.test(v()), v());
  ctx.deleteRow("Productos", "Barra Test");
  ctx.deleteRow("Productos", "Barra Sin Caja");
}

console.log("Combo con sabores fijos (1 de cada sabor)");
{
  ctx.addRow("Productos", { nombre: "Panqueque Test", categoria: "Snacks", precio: 3000, stock: "sí", cantidad: 6, variantes: "Choco:3, Vainilla:3" });
  ctx.addRow("Productos", { nombre: "Combo Panqueque Test", categoria: "Combos", precio: 5500, stock: "sí", cantidad: 0, combo: JSON.stringify([{ n: "Panqueque Test", q: 1, v: "Choco" }, { n: "Panqueque Test", q: 1, v: "Vainilla" }]) });
  const v = () => String(prod("Panqueque Test").variantes);
  let rf = addPedido({ id: "ped1795500000001", cliente: "Fijo", monto: 5500, pago: "Efectivo", items: items([{ n: "Combo Panqueque Test", q: 1 }]) });
  check("combo con sabor fijo por renglón → descuenta 1 de cada sabor sin que el cliente elija", rf.ok && /Choco:2/.test(v()) && /Vainilla:2/.test(v()) && prod("Panqueque Test").cantidad === 4, [rf, v()]);
  prodRowSet("Panqueque Test", "variantes", "Choco:0, Vainilla:5"); prodRowSet("Panqueque Test", "cantidad", 5);
  rf = addPedido({ id: "ped1795500000002", cliente: "Fijo", monto: 5500, pago: "Efectivo", items: items([{ n: "Combo Panqueque Test", q: 1 }]) });
  check("  ...sin stock de uno de los sabores fijos → rechazo", rf.ok === false && /Solo quedan|Sin stock/.test(rf.error), rf);
  ["Combo Panqueque Test", "Panqueque Test"].forEach((n) => ctx.deleteRow("Productos", n));
}

console.log("Club de sellos");
{
  const kP = ctx.__keysOf("Pedidos");
  const filaPedido = (id) => book.sheets.Pedidos.rows.find((r) => r[kP.indexOf("id")] === id);
  const pagar = (id) => { filaPedido(id)[kP.indexOf("cobrado")] = "sí"; };
  const club = (email, telefono) => call({ action: "club", email: email || "", telefono: telefono || "" }).data;
  const n0 = pedidos().length;
  // Producto propio de estas pruebas (precio $1.000, sin tope de cantidad).
  book.sheets.Productos.rows.push(rowFrom("Productos", { nombre: "Sello Test", categoria: "Kinesio", precio: 1000, stock: "sí", cantidad: 1000 }));

  check("sin configurar: club apagado", club("a@b.com").activo === false && club("a@b.com").premioDisponible === false);
  check("club_config sin token → auth", call({ action: "club_config" }).error === "auth");
  check("club_resumen sin token → auth", call({ action: "club_resumen" }).error === "auth");
  const tok = ctx.crearToken().token;
  let rc = call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 5000, meta: 6 }) });
  check("configurar premio $5.000 cada 6 compras", rc.ok && rc.data.activo === true && rc.data.premio === 5000 && rc.data.meta === 6, rc);
  check("meta fuera de rango → rechazo", call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 5000, meta: 1 }) }).ok === false);
  check("leer configuración con token", call({ action: "club_config", token: tok }).data.premio === 5000);
  check("club público devuelve premio y meta sin identificar", club("").premio === 5000 && club("").meta === 6 && club("").sellos === 0);

  // Cliente A: compra 5 veces (teléfono escrito distinto cada vez) y paga 4.
  const telA = ["11 5555 0001", "+54 9 11 5555-0001", "01155550001", "5491155550001", "1155550001"];
  const idsA = [];
  for (let i = 0; i < 5; i++) {
    const id = "ped1792000000" + (100 + i);
    idsA.push(id);
    const r = addPedido({ id, cliente: "Club A", telefono: telA[i], email: "clubA@test.com", monto: 1000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 1 }]) });
    check(`  pedido ${i + 1} de A creado sin premio`, r.ok === true && r.data.monto === 1000 && !r.data.club, r);
  }
  check("  ...email guardado en la columna Email", filaPedido(idsA[0])[kP.indexOf("email")] === "cluba@test.com");
  idsA.slice(0, 4).forEach(pagar);
  check("4 pagados + 1 sin pagar → 4 sellos, sin premio", club("clubA@test.com").sellos === 4 && club("clubA@test.com").premioDisponible === false, club("clubA@test.com"));
  check("  ...consulta por teléfono (otro formato) da lo mismo", club("", "+54 11 5555 0001").sellos === 4);
  // Estado "pagado" pero marcado "no cobrado" en el CRM: no suma (misma regla que la caja).
  const estado5 = filaPedido(idsA[4])[kP.indexOf("estado")];
  filaPedido(idsA[4])[kP.indexOf("estado")] = "pagado";
  filaPedido(idsA[4])[kP.indexOf("cobrado")] = "no";
  check("estado pagado + cobrado \"no\" → no suma sello", club("clubA@test.com").sellos === 4, club("clubA@test.com"));
  filaPedido(idsA[4])[kP.indexOf("estado")] = estado5;
  pagar(idsA[4]);
  check("5 pagados → premio disponible", club("clubA@test.com").premioDisponible === true && club("clubA@test.com").sellos === 5);

  // 6ta compra de A: 10 Tape = $10.000 → paga $5.000.
  let r6 = addPedido({ id: "ped1792000000200", cliente: "Club A", telefono: "1155550001", email: "clubA@test.com", monto: 5000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 10 }]) });
  check("6ta compra: premio aplicado en el servidor", r6.ok === true && r6.data.monto === 5000 && r6.data.club === "premio $5000", r6);
  check("  ...queda anotado en la columna Club", filaPedido("ped1792000000200")[kP.indexOf("club")] === "premio $5000");
  check("  ...el contador vuelve a 0 y cuenta 1 premio", club("clubA@test.com").sellos === 0 && club("clubA@test.com").premios === 1 && club("clubA@test.com").premioDisponible === false);
  pagar("ped1792000000200");
  check("  ...el pedido del premio pagado no suma sello", club("clubA@test.com").sellos === 0);
  const r7 = addPedido({ id: "ped1792000000201", cliente: "Club A", telefono: "1155550001", email: "clubA@test.com", monto: 1000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 1 }]) });
  pagar("ped1792000000201");
  check("7ma compra pagada → 1 sello del ciclo nuevo", r7.ok && club("clubA@test.com").sellos === 1);

  // Cliente B: solo teléfono, con 5 pagos; la web manda el total SIN premio.
  for (let i = 0; i < 5; i++) {
    const id = "ped1792000000" + (300 + i);
    addPedido({ id, cliente: "Club B", telefono: "1155550002", monto: 1000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 1 }]) });
    pagar(id);
  }
  const rb = addPedido({ id: "ped1792000000310", cliente: "Club B", telefono: "+54 9 11 5555 0002", monto: 10000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 10 }]) });
  check("web sin enterarse del premio: se cobra igual el total con premio", rb.ok === true && rb.data.monto === 5000 && rb.data.club === "premio $5000", rb);
  const rbMal = addPedido({ id: "ped1792000000311", cliente: "Club B", telefono: "1155550002", monto: 7000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 10 }]) });
  check("  ...un monto que no es ni con ni sin premio → rechazo", rbMal.ok === false && /precios se actualizaron/.test(rbMal.error));

  // Cliente C: premio mayor que la compra → nunca descuenta más que los productos.
  for (let i = 0; i < 5; i++) {
    const id = "ped1792000000" + (400 + i);
    addPedido({ id, cliente: "Club C", email: "clubc@test.com", monto: 1000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 1 }]) });
    pagar(id);
  }
  const rcC = addPedido({ id: "ped1792000000410", cliente: "Club C", email: "clubc@test.com", monto: 0, pago: "Transferencia", items: items([{ n: "Sello Test", q: 2 }]) });
  check("premio mayor que la compra: descuenta solo los productos", rcC.ok === true && rcC.data.monto === 0 && rcC.data.club === "premio $2000", rcC);

  // Pedidos viejos: el email estaba en las notas.
  book.sheets.Pedidos.rows.push(rowFrom("Pedidos", { id: "ped1792000000500", fecha: "2026-01-05 10:00", cliente: "Viejo", monto: 1000, pago: "Efectivo", estado: "Entregado", notas: "Email: viejo@test.com" }));
  check("pedido viejo entregado con 'Email:' en notas cuenta como sello", club("viejo@test.com").sellos === 1);
  book.sheets.Pedidos.rows.push(rowFrom("Pedidos", { id: "ped1792000000501", fecha: "2026-01-06 10:00", cliente: "Viejo", monto: 1000, pago: "Efectivo", estado: "nuevo", notas: "Email: viejo@test.com" }));
  check("  ...un pedido sin pagar ni entregar no suma", club("viejo@test.com").sellos === 1);

  // Pedido con premio que quedó sin pagar más de 48 h: el premio se libera.
  for (let i = 0; i < 5; i++) {
    const id = "ped1792000000" + (800 + i);
    addPedido({ id, cliente: "Club E", email: "clube@test.com", monto: 1000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 1 }]) });
    pagar(id);
  }
  const re = addPedido({ id: "ped1792000000810", cliente: "Club E", email: "clube@test.com", monto: 5000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 10 }]) });
  check("E: 6ta compra con premio (sin pagar, reciente) reserva el premio", re.data.club === "premio $5000" && club("clube@test.com").premioDisponible === false && club("clube@test.com").premios === 1);
  filaPedido("ped1792000000810")[kP.indexOf("fecha")] = "2026-01-01 10:00";
  check("  ...si pasan 48 h sin pagarlo, se libera: vuelve a tener el premio", club("clube@test.com").premioDisponible === true && club("clube@test.com").sellos === 5 && club("clube@test.com").premios === 0);
  check("  ...la consulta pública no muestra ids de pedidos", !("liberados" in club("clube@test.com")));
  const re2 = addPedido({ id: "ped1792000000811", cliente: "Club E", email: "clube@test.com", monto: 5000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 10 }]) });
  const v810 = filaPedido("ped1792000000810");
  check("  ...usar el premio en otro pedido le quita el descuento al viejo", re2.ok && re2.data.club === "premio $5000" && v810[kP.indexOf("club")] === "liberado" && v810[kP.indexOf("monto")] === 10000 && /Sin premio/.test(v810[kP.indexOf("notas")]), [v810[kP.indexOf("monto")], v810[kP.indexOf("notas")]]);
  pagar("ped1792000000810");
  check("  ...si el viejo se paga igual, cuenta como sello (sin premio) y el premio es el del nuevo", club("clube@test.com").premios === 1);

  // "Contar desde": las compras anteriores a la fecha no suman.
  call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 5000, meta: 6, desde: "2026-02-01" }) });
  check("contar desde una fecha: el pedido viejo deja de sumar", club("viejo@test.com").sellos === 0);
  check("  ...los de hoy siguen sumando", club("clubA@test.com").sellos === 1);
  check("fecha inválida → rechazo", call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 5000, meta: 6, desde: "ayer" }) }).ok === false);
  call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 5000, meta: 6, desde: "" }) });

  // Resumen para el CRM.
  const res = call({ action: "club_resumen", token: tok }).data;
  const a = res.clientes.find((c) => c.email === "cluba@test.com");
  const b = res.clientes.find((c) => c.telefono && c.telefono.replace(/\D/g, "").slice(-8) === "55550002");
  check("resumen: A unificado por email y teléfono (1 premio, 1 sello)", a && a.premios === 1 && a.sellos === 1 && a.telefono && res.clientes.filter((c) => c.nombre === "Club A").length === 1, a);
  check("resumen: B con premio usado y 0 sellos", b && b.premios === 1 && b.sellos === 0, b);
  check("resumen: trae la configuración", res.config.premio === 5000 && res.config.meta === 6);

  // Apagar el club: sin descuento y la tienda lo ve apagado.
  call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 0, meta: 6 }) });
  check("premio 0 = club apagado", club("clubA@test.com").activo === false);
  for (let i = 0; i < 5; i++) { const id = "ped1792000000" + (600 + i); addPedido({ id, cliente: "Club D", email: "clubd@test.com", monto: 1000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 1 }]) }); pagar(id); }
  const rd = addPedido({ id: "ped1792000000610", cliente: "Club D", email: "clubd@test.com", monto: 10000, pago: "Transferencia", items: items([{ n: "Sello Test", q: 10 }]) });
  check("  ...apagado: la 6ta compra se cobra completa", rd.ok === true && rd.data.monto === 10000 && !rd.data.club, rd);
  check("campo email inválido no se guarda", filaPedido(addPedido({ id: "ped1792000000700", cliente: "X", email: "no-es-email", monto: 1000, pago: "Efectivo", items: items([{ n: "Sello Test", q: 1 }]) }).data.id)[kP.indexOf("email")] === "");
  // Limpieza: saca los pedidos de estas pruebas para no afectar lo que sigue.
  book.sheets.Pedidos.rows = book.sheets.Pedidos.rows.filter((r, i) => i === 0 || !/^ped1792000000\d{3}$/.test(String(r[kP.indexOf("id")])));
  book.sheets.Productos.rows = book.sheets.Productos.rows.filter((r) => r[0] !== "Sello Test");
  check("limpieza de pedidos de prueba", pedidos().length === n0);
}

console.log("Regalo con cupón");
{
  const kP = ctx.__keysOf("Pedidos");
  const kL = ctx.__keysOf("Leads");
  const filaPedido = (id) => book.sheets.Pedidos.rows.find((r) => r[kP.indexOf("id")] === id);
  const pagar = (id) => { filaPedido(id)[kP.indexOf("cobrado")] = "sí"; };
  const lead = (o) => call({ action: "lead", data: JSON.stringify(o) });
  const cupon = (codigo) => call({ action: "cupon", codigo: codigo || "" });
  const n0 = pedidos().length;
  book.sheets.Productos.rows.push(rowFrom("Productos", { nombre: "Cupon Test", categoria: "Kinesio", precio: 10000, stock: "sí", cantidad: 1000 }));
  const tok = ctx.crearToken().token;

  check("sin configurar: regalo apagado", cupon().data.activo === false);
  check("  ...pedir el regalo apagado → aviso", /no está disponible/.test(lead({ nombre: "A", telefono: "1155550010" }).error));
  check("cupon_config sin token → auth", call({ action: "cupon_config" }).error === "auth");
  check("porcentaje mayor a 50 → rechazo", call({ action: "cupon_config", token: tok, data: JSON.stringify({ tipo: "porcentaje", valor: 80, dias: 30 }) }).ok === false);
  const cfg = call({ action: "cupon_config", token: tok, data: JSON.stringify({ tipo: "monto", valor: 3000, dias: 30 }) });
  check("configurar $3.000 por 30 días", cfg.ok && cfg.data.activo && cfg.data.valor === 3000, cfg);
  check("config pública sin datos privados", cupon().data.activo === true && cupon().data.valor === 3000 && !("clientes" in cupon().data));

  // Alta
  check("sin WhatsApp → rechazo", /WhatsApp/.test(lead({ nombre: "A", telefono: "123" }).error));
  check("campo trampa lleno → rechazo", lead({ nombre: "Bot", telefono: "1155550011", hp_sm: "x" }).ok === false);
  const l1 = lead({ nombre: "Ana", telefono: "11 15 5555 0010", email: "ana@test.com", origen: "IG-Reel!!" });
  check("alta crea cupón único SUPLE-XXXXXX", l1.ok && /^SUPLE-[A-Z2-9]{6}$/.test(l1.data.codigo) && l1.data.repetido === false, l1);
  const filaL = book.sheets.Leads.rows.find((r) => r[kL.indexOf("codigo")] === l1.data.codigo);
  check("  ...guardado en Leads con origen limpio y vencimiento", filaL && filaL[kL.indexOf("origen")] === "ig-reel" && /^\d{4}-\d{2}-\d{2}$/.test(filaL[kL.indexOf("vence")]));
  const l2 = lead({ nombre: "Ana", telefono: "+54 9 11 5555-0010" });
  check("mismo WhatsApp (otro formato) → no crea otro ni muestra el código completo", l2.ok && l2.data.repetido === true && l2.data.enmascarado === true && l2.data.codigo !== l1.data.codigo && l2.data.codigo.slice(-2) === l1.data.codigo.slice(-2) && book.sheets.Leads.rows.length === 2, l2);
  check("consultar cupón válido", cupon(l1.data.codigo).data.valido === true);
  check("consultar cupón en minúsculas también", cupon(l1.data.codigo.toLowerCase()).data.valido === true);
  check("cupón inexistente", cupon("SUPLE-ZZZZZZ").data.valido === false && /no existe/.test(cupon("SUPLE-ZZZZZZ").data.motivo));

  // Uso en un pedido: 1 producto $10.000 con transferencia → 10.000 − 3.000.
  const r1 = addPedido({ id: "ped1793000000001", cliente: "Ana", telefono: "1155550010", monto: 7000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l1.data.codigo });
  check("pedido con cupón: descuento aplicado en el servidor", r1.ok && r1.data.monto === 7000 && r1.data.cupon === l1.data.codigo + " $3000", r1);
  check("  ...el cupón queda marcado con el pedido", book.sheets.Leads.rows.find((r) => r[kL.indexOf("codigo")] === l1.data.codigo)[kL.indexOf("usado")] === "ped1793000000001");
  check("  ...ya no sirve para otro pedido", cupon(l1.data.codigo).data.valido === false && /ya se usó/.test(cupon(l1.data.codigo).data.motivo));
  const r1b = addPedido({ id: "ped1793000000002", cliente: "Ana", telefono: "1155550010", monto: 7000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l1.data.codigo });
  check("  ...usarlo de nuevo → rechazo sin crear pedido", r1b.ok === false && /ya se usó/.test(r1b.error) && !filaPedido("ped1793000000002"));
  const r1d = addPedido({ id: "ped1793000000009", cliente: "Otro", telefono: "1155559999", email: "otro@test.com", monto: 7000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l1.data.codigo });
  check("  ...con otro WhatsApp → 'es personal'", r1d.ok === false && /es personal/.test(r1d.error));
  const r1c = addPedido({ id: "ped1793000000001", cliente: "Ana", telefono: "1155550010", monto: 7000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l1.data.codigo });
  check("  ...reintento del MISMO pedido no falla", r1c.ok === true && r1c.repetido === true);
  // Pedido sin pagar más de 48 h: el cupón se libera.
  filaPedido("ped1793000000001")[kP.indexOf("fecha")] = "2026-01-01 10:00";
  check("pedido con cupón sin pagar 48 h → el cupón vuelve a servir", cupon(l1.data.codigo).data.valido === true);
  const r1e = addPedido({ id: "ped1793000000010", cliente: "Ana", telefono: "1155550010", monto: 7000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l1.data.codigo });
  const viejo = filaPedido("ped1793000000001");
  check("  ...usarlo en otro pedido le quita el descuento al viejo (no se usa dos veces)", r1e.ok && viejo[kP.indexOf("cupon")] === "liberado" && viejo[kP.indexOf("monto")] === 10000 && /Sin cupón/.test(viejo[kP.indexOf("notas")]), [viejo[kP.indexOf("monto")], viejo[kP.indexOf("notas")]]);
  pagar("ped1793000000010");
  check("pedido pagado → usado para siempre", cupon(l1.data.codigo).data.valido === false);

  // Total manipulado con cupón
  const l3 = lead({ nombre: "Beto", telefono: "1155550020" });
  const r3 = addPedido({ id: "ped1793000000003", cliente: "Beto", telefono: "1155550020", monto: 1000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l3.data.codigo });
  check("monto que no coincide con el cupón → rechazo", r3.ok === false && /precios se actualizaron/.test(r3.error));
  check("  ...el cupón no se marca", cupon(l3.data.codigo).data.valido === true);
  // Mercado Pago: el cupón se descuenta del precio publicado.
  const pw = precioWeb(10000);
  const r4 = addPedido({ id: "ped1793000000004", cliente: "Beto", telefono: "1155550020", monto: pw - 3000, pago: "Mercado Pago", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l3.data.codigo });
  check("Mercado Pago con cupón", r4.ok && r4.data.monto === pw - 3000, r4);
  check("  ...la preferencia de MP usa el monto con cupón", (() => { call({ action: "mp_crear_pref", pedido: "ped1793000000004" }); const f = fetches[fetches.length - 1]; return JSON.parse(f.opt.payload).items[0].unit_price === pw - 3000; })());

  // Porcentaje
  call({ action: "cupon_config", token: tok, data: JSON.stringify({ tipo: "porcentaje", valor: 10, dias: 30 }) });
  const l5 = lead({ nombre: "Caro", telefono: "1155550030" });
  const r5 = addPedido({ id: "ped1793000000005", cliente: "Caro", telefono: "1155550030", monto: 18000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 2 }]), cupon: l5.data.codigo });
  check("cupón del 10%: 20.000 → 18.000", r5.ok && r5.data.monto === 18000, r5);

  // Vencido
  const l6 = lead({ nombre: "Dani", telefono: "1155550040" });
  book.sheets.Leads.rows.find((r) => r[kL.indexOf("codigo")] === l6.data.codigo)[kL.indexOf("vence")] = "2026-01-01";
  check("cupón vencido", cupon(l6.data.codigo).data.valido === false && /venció/.test(cupon(l6.data.codigo).data.motivo));

  // Cupón + premio del Club en el mismo pedido (se suman, nunca más que los productos).
  call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 4000, meta: 2 }) });
  const r7a = addPedido({ id: "ped1793000000007", cliente: "Euge", email: "euge@test.com", monto: 10000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]) });
  pagar("ped1793000000007");
  call({ action: "cupon_config", token: tok, data: JSON.stringify({ tipo: "monto", valor: 3000, dias: 30 }) });
  const l7 = lead({ nombre: "Euge", telefono: "1155550050", email: "euge@test.com" });
  const r7 = addPedido({ id: "ped1793000000008", cliente: "Euge", email: "euge@test.com", monto: 3000, pago: "Transferencia", items: items([{ n: "Cupon Test", q: 1 }]), cupon: l7.data.codigo });
  check("premio del Club + cupón juntos: 10.000 − 4.000 − 3.000", r7a.ok && r7.ok && r7.data.monto === 3000 && r7.data.club === "premio $4000" && r7.data.cupon === l7.data.codigo + " $3000", r7);
  call({ action: "club_config", token: tok, data: JSON.stringify({ premio: 0, meta: 6 }) });

  // Apagado: los cupones dejan de servir.
  call({ action: "cupon_config", token: tok, data: JSON.stringify({ tipo: "monto", valor: 0, dias: 30 }) });
  const l8code = l5.data.codigo;
  check("regalo apagado: el cupón no se acepta", cupon(l8code).data.valido === false);
  check("Leads sin token → auth", call({ action: "list", tab: "Leads" }).error === "auth");
  check("Leads con token se lee", call({ action: "list", tab: "Leads", token: tok }).data.length >= 4);

  // Limpieza
  book.sheets.Pedidos.rows = book.sheets.Pedidos.rows.filter((r, i) => i === 0 || !/^ped1793000000\d{3}$/.test(String(r[kP.indexOf("id")])));
  book.sheets.Productos.rows = book.sheets.Productos.rows.filter((r) => r[0] !== "Cupon Test");
  book.sheets.Leads.rows = book.sheets.Leads.rows.slice(0, 1);
  check("limpieza de pedidos de prueba del cupón", pedidos().length === n0);
}

console.log("Códigos promocionales");
{
  const kP = ctx.__keysOf("Pedidos");
  const filaPedido = (id) => book.sheets.Pedidos.rows.find((r) => r[kP.indexOf("id")] === id);
  const pagar = (id) => { filaPedido(id)[kP.indexOf("cobrado")] = "sí"; };
  const cupon = (codigo) => call({ action: "cupon", codigo: codigo || "" });
  const n0 = pedidos().length;
  book.sheets.Productos.rows.push(rowFrom("Productos", { nombre: "Promo Test", categoria: "Kinesio", precio: 10000, stock: "sí", cantidad: 1000 }));
  const tok = ctx.crearToken().token;
  const alta = (o) => call({ action: "add", tab: "Promos", token: tok, data: JSON.stringify(o) });
  const editar = (id, o) => call({ action: "update", tab: "Promos", id, token: tok, data: JSON.stringify(o) });
  const ped = (id, tel, monto, q, codigo, extra) => addPedido(Object.assign({ id, cliente: "C" + tel, telefono: tel, monto, pago: "Transferencia", items: items([{ n: "Promo Test", q }]), cupon: codigo }, extra || {}));

  check("Promos sin token → auth", call({ action: "add", tab: "Promos", data: JSON.stringify({ codigo: "X10", valor: 10 }) }).error === "auth");
  check("código inválido → rechazo", /3 a 20/.test(alta({ id: "pr1", codigo: "a b", tipo: "monto", valor: 1000 }).error));
  check("código SUPLE- → rechazo", /regalo/.test(alta({ id: "pr1", codigo: "SUPLE-ABC123", tipo: "monto", valor: 1000 }).error));
  check("porcentaje de más del 50 → rechazo", /entre 1 y 50/.test(alta({ id: "pr1", codigo: "MUCHO", tipo: "porcentaje", valor: 80 }).error));
  const a1 = alta({ id: "pr1", codigo: " navidad10 ", tipo: "porcentaje", valor: 10 });
  check("alta NAVIDAD10 10% (se normaliza a mayúsculas)", a1.ok && book.sheets.Promos.rows.some((r) => r.includes("NAVIDAD10")), a1);
  check("código repetido → rechazo", /Ya existe/.test(alta({ id: "pr2", codigo: "Navidad10", tipo: "monto", valor: 500 }).error));
  check("consultar código válido (sin token)", cupon("navidad10").data.valido === true && cupon("NAVIDAD10").data.tipo === "porcentaje" && cupon("NAVIDAD10").data.valor === 10);
  check("código inexistente", /no existe/.test(cupon("NOEXISTE").data.motivo));

  // Uso: 2 × 10.000 con transferencia → 20.000 − 10% = 18.000; varios clientes pueden usarlo.
  const r1 = ped("ped1794000000001", "1155560001", 18000, 2, "NAVIDAD10");
  check("pedido con promo: 20.000 − 10% = 18.000", r1.ok && r1.data.monto === 18000 && r1.data.cupon === "NAVIDAD10 $2000", r1);
  const r2 = ped("ped1794000000002", "1155560002", 18000, 2, "navidad10");
  check("  ...otro cliente también lo puede usar", r2.ok && r2.data.monto === 18000, r2);
  const r2b = ped("ped1794000000003", "1155560001", 9000, 1, "NAVIDAD10");
  check("  ...sin «uno por cliente» el mismo cliente lo repite", r2b.ok, r2b);
  check("  ...monto manipulado → rechazo", ped("ped1794000000004", "1155560003", 100, 1, "NAVIDAD10").ok === false);

  // Uno por cliente
  editar("pr1", { unaPorCliente: "sí" });
  const r3 = ped("ped1794000000005", "+54 9 11 5556-0001", 9000, 1, "NAVIDAD10");
  check("uno por cliente: el mismo WhatsApp → rechazo", r3.ok === false && /Ya usaste/.test(r3.error), r3);
  check("  ...un cliente nuevo sí", ped("ped1794000000006", "1155560009", 9000, 1, "NAVIDAD10").ok);

  // Compra mínima
  const a2 = alta({ id: "pr2", codigo: "VERANO5000", tipo: "monto", valor: 5000, minimo: 15000 });
  check("alta VERANO5000 $5.000 desde $15.000", a2.ok && cupon("VERANO5000").data.minimo === 15000, a2);
  const r4 = ped("ped1794000000007", "1155560010", 5000, 1, "VERANO5000");
  check("debajo de la compra mínima → rechazo", r4.ok === false && /desde \$15\.000/.test(r4.error), r4);
  const r5 = ped("ped1794000000008", "1155560010", 15000, 2, "VERANO5000");
  check("  ...con 20.000 sí: 20.000 − 5.000", r5.ok && r5.data.monto === 15000, r5);

  // Máximo de usos (cuentan los pagados o recientes; sin pagar +48 h se libera)
  alta({ id: "pr3", codigo: "PRIMEROS2", tipo: "monto", valor: 1000, maxUsos: 2 });
  check("usos 1 y 2", ped("ped1794000000009", "1155560020", 9000, 1, "PRIMEROS2").ok && ped("ped1794000000010", "1155560021", 9000, 1, "PRIMEROS2").ok);
  check("  ...el tercero → agotado", /agotó/.test(ped("ped1794000000011", "1155560022", 9000, 1, "PRIMEROS2").error) && /agotó/.test(cupon("PRIMEROS2").data.motivo));
  filaPedido("ped1794000000010")[kP.indexOf("fecha")] = "2026-01-01 10:00";
  check("  ...un uso sin pagar +48 h se libera", cupon("PRIMEROS2").data.valido === true);
  pagar("ped1794000000009");
  check("  ...el pagado sigue contando", ped("ped1794000000012", "1155560023", 9000, 1, "PRIMEROS2").ok && /agotó/.test(cupon("PRIMEROS2").data.motivo));

  // Vencimiento y pausa
  alta({ id: "pr4", codigo: "VIEJO", tipo: "monto", valor: 1000, vence: "2026-01-01" });
  check("código vencido", cupon("VIEJO").data.valido === false && /venció el 01\/01\/2026/.test(cupon("VIEJO").data.motivo));
  editar("pr2", { activo: "no" });
  check("código pausado", cupon("VERANO5000").data.valido === false && /no está activo/.test(cupon("VERANO5000").data.motivo));
  check("Promos con token se lee", call({ action: "list", tab: "Promos", token: tok }).data.length === 4);
  check("Promos sin token → auth", call({ action: "list", tab: "Promos" }).error === "auth");

  // El cupón del regalo sigue andando aparte (SUPLE-...): inexistente → mensaje del regalo.
  check("los SUPLE- siguen siendo del regalo", cupon("SUPLE-ZZZZZZ").data.valido === false);

  // Limpieza
  book.sheets.Pedidos.rows = book.sheets.Pedidos.rows.filter((r, i) => i === 0 || !/^ped1794000000\d{3}$/.test(String(r[kP.indexOf("id")])));
  book.sheets.Productos.rows = book.sheets.Productos.rows.filter((r) => r[0] !== "Promo Test");
  book.sheets.Promos.rows = book.sheets.Promos.rows.slice(0, 1);
  check("limpieza de pedidos de prueba de promos", pedidos().length === n0);
}

console.log("Caja (plata disponible)");
{
  const tok = ctx.crearToken().token;
  check("caja sin token → auth", call({ action: "caja_config" }).error === "auth" && call({ action: "caja_config", data: "{}" }).error === "auth");
  check("caja sin configurar", call({ action: "caja_config", token: tok }).data.configurada === false);
  const antes = Date.now();
  const g = call({ action: "caja_config", token: tok, data: JSON.stringify({ efectivo: 50000, transferencia: "120000.5", mercadopago: 0, pendientes: ["ped123", "id99<script>"] }) });
  check("guardar saldo inicial", g.ok && g.data.configurada && g.data.efectivo === 50000 && g.data.transferencia === 120000.5 && g.data.desde >= antes, g);
  check("  ...limpia los ids pendientes", JSON.stringify(g.data.pendientes) === JSON.stringify(["ped123", "id99script"]));
  check("  ...se puede leer", call({ action: "caja_config", token: tok }).data.efectivo === 50000);
  check("monto inválido → rechazo", call({ action: "caja_config", token: tok, data: JSON.stringify({ efectivo: "abc", transferencia: 0, mercadopago: 0 }) }).ok === false);
  check("saldo negativo se permite (deudas)", call({ action: "caja_config", token: tok, data: JSON.stringify({ efectivo: -1000, transferencia: 0, mercadopago: 0 }) }).data.efectivo === -1000);
  delete props.CAJA;
}

console.log("Id vacío nunca toca otra fila (ERR-SUP-007)");
{
  const sh = book.sheets.Pedidos;
  const antes = JSON.stringify(sh.rows);
  for (const id of ["", "   ", null, undefined]) {
    let edito = false, borro = false;
    try { ctx.updateRow("Pedidos", id, { cliente: "PISADO" }); edito = true; } catch (e) {}
    try { ctx.deleteRow("Pedidos", id); borro = true; } catch (e) {}
    check(`id ${JSON.stringify(id)}: no edita ni borra`, !edito && !borro);
  }
  check("  ...la pestaña Pedidos queda igual", JSON.stringify(sh.rows) === antes);
}

const pw = (o) => { prodRowSet("Tape", "stock", "sí"); prodRowSet("Tape", "cantidad", ""); return addPedido(o); };
console.log("Compras web → Clientes (Usuarios web)");
{
  prodRowSet("Tape", "stock", "sí"); prodRowSet("Tape", "cantidad", "");
  const cli = () => { const k = ctx.__keysOf("Clientes"); return book.sheets.Clientes.rows.slice(1).map((r) => Object.fromEntries(k.map((c, i) => [c, r[i]]))); };
  const n0 = cli().length;
  let rp = pw({ id: "ped1792000000001", cliente: "Evelyn Prueba", telefono: "11 5140-6542", email: "Evelyn@Test.com", monto: 1000, pago: "Efectivo", envio: "Temperley 256, Hurlingham, Buenos Aires, 1688 · Envío Vía Cargo · a coordinar", items: items([{ n: "Tape", q: 1 }]) });
  check("pedido web OK", rp.ok === true, rp);
  const ev = cli().find((c) => c.email === "evelyn@test.com");
  check("  ...el comprador queda en Clientes como web", ev && ev.origen === "web" && ev.nombre === "Evelyn Prueba" && cli().length === n0 + 1, ev);
  check("  ...con la dirección (sin la zona)", ev && ev.direccion === "Temperley 256, Hurlingham, Buenos Aires, 1688", ev && ev.direccion);
  check("  ...sin clave (no es una cuenta)", ev && !ev.clave);
  rp = pw({ id: "ped1792000000002", cliente: "Eve", telefono: "+54 9 11 5140 6542", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  check("segunda compra (mismo celular escrito distinto) no duplica", rp.ok === true && cli().length === n0 + 1, [rp, cli().length, n0]);
  check("  ...y no pisa el nombre", cli().find((c) => c.email === "evelyn@test.com").nombre === "Evelyn Prueba");
  const juan0 = cli().find((c) => c.email === "juan@test.com");
  rp = pw({ id: "ped1792000000003", cliente: "Juan P", telefono: "11 2222-3333", email: "JUAN@test.com", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  const juan = cli().find((c) => c.email === "juan@test.com");
  check("cliente que ya existía: completa el teléfono que faltaba", rp.ok && juan.telefono === "11 2222-3333" && cli().length === n0 + 1, juan);
  check("  ...sin cambiar nombre, clave ni origen", juan.nombre === juan0.nombre && juan.clave === juan0.clave && juan.origen === juan0.origen);
  rp = pw({ id: "ped1792000000003", cliente: "Juan P", telefono: "11 2222-3333", email: "JUAN@test.com", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  check("reintento del mismo pedido no toca Clientes", rp.ok && cli().length === n0 + 1);
  const msg = ctx.clientesDesdePedidosWeb();
  check("recorrer las compras viejas no duplica", /clientes nuevos: \d+/.test(msg) && cli().filter((c) => c.email === "evelyn@test.com").length === 1, msg);
}

console.log("Avisos al celular (Web Push)");
{
  prodRowSet("Tape", "stock", "sí"); prodRowSet("Tape", "cantidad", "");
  const crypto = require("crypto");
  const tok = ctx.crearToken().token;
  delete props.PUSH_SUBS; delete props.VAPID; delete props.PUSH_ULTIMO;
  pushes.length = 0;
  let rp = pw({ id: "ped1792000000010", cliente: "Sin avisos", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  check("sin dispositivos: la compra anda y no se manda nada", rp.ok && pushes.length === 0);
  check("push_clave exige token", call({ action: "push_clave" }).error === "auth");
  const pub = call({ action: "push_clave", token: tok }).data.pub;
  const pubBuf = Buffer.from(pub, "base64url");
  check("clave pública P-256 sin comprimir (65 bytes)", pubBuf.length === 65 && pubBuf[0] === 4, pub);
  check("  ...la segunda vez es la misma", call({ action: "push_clave", token: tok }).data.pub === pub);
  check("  ...y queda guardada en Propiedades (no en el código)", JSON.parse(props.VAPID).pub === pub);
  check("endpoint que no es de un navegador → rechazo", call({ action: "push_suscribir", token: tok, endpoint: "https://evil.com/x" }).ok === false);
  check("push_suscribir exige token", call({ action: "push_suscribir", endpoint: "https://fcm.googleapis.com/fcm/send/abc" }).error === "auth");
  const s1 = call({ action: "push_suscribir", token: tok, endpoint: "https://fcm.googleapis.com/fcm/send/abc", nombre: "Android" }).data;
  const s2 = call({ action: "push_suscribir", token: tok, endpoint: "https://web.push.apple.com/QXYZ", nombre: "iPhone" }).data;
  check("dos dispositivos suscriptos", s1.k && s2.k && s2.dispositivos === 2);
  rp = pw({ id: "ped1792000000011", cliente: "Evelyn Couste", telefono: "1151406542", monto: 2000, pago: "Transferencia", detalle: "2x Tape", items: items([{ n: "Tape", q: 2 }]) });
  check("compra web → un aviso por dispositivo", rp.ok && pushes.length === 2, [rp, pushes.length]);
  const q = pushes.find((x) => x.url.indexOf("web.push.apple.com") !== -1);
  const m = q && /^vapid t=([^,]+), k=(.+)$/.exec(q.headers.Authorization);
  check("  ...con cabecera VAPID", m && m[2] === pub && q.headers.TTL && q.method === "post", q && q.headers);
  if (m) {
    const [h, c, sig] = m[1].split(".");
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    check("  ...aud = servicio de Apple, sub y vencimiento", claims.aud === "https://web.push.apple.com" && /^mailto:/.test(claims.sub) && claims.exp > Date.now() / 1000, claims);
    const key = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: pubBuf.subarray(1, 33).toString("base64url"), y: pubBuf.subarray(33).toString("base64url") }, format: "jwk" });
    check("  ...firma ES256 válida (verificada con crypto de Node)", crypto.verify("sha256", Buffer.from(h + "." + c), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
  }
  const u = call({ action: "push_ultimo", k: s2.k }).data;
  check("el celular lee el texto con su clave", u && /Nueva compra web · \$ 2\.000/.test(u.titulo) && /Evelyn Couste · Transferencia/.test(u.cuerpo) && u.url === "/admin/?ir=pedidos", u);
  check("  ...con una clave falsa no ve nada", call({ action: "push_ultimo", k: "falsa" }).data === null && call({ action: "push_ultimo" }).data === null);
  pushes.length = 0;
  pushCodigo = (url) => (url.indexOf("apple") !== -1 ? 410 : 201);
  const pr = call({ action: "push_probar", token: tok }).data;
  check("dispositivo dado de baja (410) se borra solo", pr.enviados === 1 && pr.dispositivos === 1 && JSON.parse(props.PUSH_SUBS).length === 1, pr);
  pushCodigo = () => { throw new Error("sin red"); };
  rp = pw({ id: "ped1792000000012", cliente: "Con red caida", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  check("si el aviso falla, la compra igual se guarda", rp.ok === true, rp);
  pushCodigo = () => 201;
  check("push_quitar borra el dispositivo", call({ action: "push_quitar", token: tok, endpoint: "https://fcm.googleapis.com/fcm/send/abc" }).ok && JSON.parse(props.PUSH_SUBS).length === 0);
}

console.log("App del Barrio (aviso solo si cambia el stock de algo publicado)");
{
  const tok = ctx.crearToken().token;
  book.sheets.Productos.rows.push(
    rowFrom("Productos", { nombre: "Panqueques", categoria: "Granger", precio: 1000, stock: "sí", cantidad: 3, variantes: "Choco:1, DDL:2" }),
    rowFrom("Productos", { nombre: "Combo Panqueques", categoria: "Combos", precio: 1800, stock: "sí", combo: JSON.stringify([{ n: "Panqueques", q: 1, v: "Choco" }]) }),
  );
  book.sheets.AppDelBarrio = makeSheet("AppDelBarrio", [
    ["Producto", "Publicación", "Disponible", "Sabores"],
    ["Panqueques", "https://www.appdelbarrio.com/publicacion/aaa", "", "Choco, DDL"],
    ["Combo Panqueques", "https://www.appdelbarrio.com/publicacion/bbb", "", ""],
  ]);
  const adb = () => book.sheets.AppDelBarrio.rows;
  call({ action: "push_suscribir", token: tok, endpoint: "https://fcm.googleapis.com/fcm/send/adb", nombre: "Android" });
  pushes.length = 0; delete props.PUSH_ULTIMO;
  let rp = pw({ id: "ped1792000000020", cliente: "Compra de otra cosa", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  check("venta de algo no publicado: completa 'Disponible' sin avisar nada de App del Barrio", rp.ok && adb()[1][2] === "sí" && adb()[2][2] === "sí" && !/App del Barrio/.test(JSON.parse(props.PUSH_ULTIMO || "{}").cuerpo || ""), adb());
  pushes.length = 0;
  rp = pw({ id: "ped1792000000021", cliente: "Compra panqueque", monto: 1000, pago: "Efectivo", items: items([{ n: "Panqueques", q: 1, v: "Choco" }]) });
  let u = JSON.parse(props.PUSH_ULTIMO || "{}");
  check("se agota el sabor fijo del combo publicado → aviso 'pausá'", rp.ok && adb()[2][2] === "no" && /«Combo Panqueques» se quedó sin stock: pausá/.test(u.cuerpo), [rp, u, adb()]);
  check("  ...y los sabores del publicado cambian → aviso para corregirlos", adb()[1][2] === "sí" && adb()[1][3] === "DDL" && /«Panqueques» ahora tiene: DDL/.test(u.cuerpo), u);
  check("  ...va en el mismo aviso de la compra (uno solo por venta)", /Nueva compra web/.test(u.titulo) && pushes.length === JSON.parse(props.PUSH_SUBS).length, [u.titulo, pushes.length, props.PUSH_SUBS]);
  pushes.length = 0;
  rp = pw({ id: "ped1792000000022", cliente: "Otra de Tape", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  check("sin cambios en lo publicado → el aviso de la compra no menciona App del Barrio", rp.ok && !/App del Barrio/.test(JSON.parse(props.PUSH_ULTIMO).cuerpo));
  const del = call({ action: "delete", tab: "Pedidos", id: "ped1792000000021", token: tok });
  u = JSON.parse(props.PUSH_ULTIMO);
  check("se repone el stock desde el CRM → aviso 'reactivá' con el link de la publicación", del.ok && adb()[2][2] === "sí" && /«Combo Panqueques» volvió a tener stock: reactivá/.test(u.cuerpo) && u.url === "https://www.appdelbarrio.com/publicacion/aaa" && /App del Barrio/.test(u.titulo), [del, u]);
  delete book.sheets.AppDelBarrio;
  pushes.length = 0;
  rp = pw({ id: "ped1792000000023", cliente: "Sin pestaña", monto: 1000, pago: "Efectivo", items: items([{ n: "Tape", q: 1 }]) });
  check("sin la pestaña AppDelBarrio no hace nada y la compra anda", rp.ok);
  call({ action: "push_quitar", token: tok, endpoint: "https://fcm.googleapis.com/fcm/send/adb" });
}

console.log("Guardar producto sin pisar el stock (v22)");
{
  const tok = ctx.crearToken().token;
  book.sheets.Productos.rows.push(rowFrom("Productos", { nombre: "Prueba Stock", categoria: "Varios", precio: 1000, stock: "sí", cantidad: 5, variantes: "Rojo:3, Azul:2" }));
  const guardar = (o) => call({ action: "productos_save", token: tok, data: JSON.stringify(Object.assign({ nombre: "Prueba Stock", precio: 1000, stock: true, destacado: false }, o)) });
  // 1) Nadie lo cambió: se guarda normal (incluido el stock nuevo).
  let r = guardar({ variantes: "Rojo:4, Azul:2", cantidad: 6, stockAntes: { variantes: "Rojo:3, Azul:2", cantidad: 5 } });
  check("sin cambios ajenos guarda el stock nuevo", r.ok && prod("Prueba Stock").variantes === "Rojo:4, Azul:2" && Number(prod("Prueba Stock").cantidad) === 6, [r, prod("Prueba Stock")]);
  // 2) Hubo una venta (Rojo 4→3) y el CRM, con datos viejos, solo cambia el precio.
  prodRowSet("Prueba Stock", "variantes", "Rojo:3, Azul:2"); prodRowSet("Prueba Stock", "cantidad", 5);
  r = guardar({ precio: 1200, variantes: "Rojo:4, Azul:2", cantidad: 6, stockAntes: { variantes: "Rojo:4, Azul:2", cantidad: 6 } });
  const k = ctx.__keysOf("Productos");
  const filaP = () => book.sheets.Productos.rows.find((x) => x[0] === "Prueba Stock");
  check("cambio de precio con datos viejos: guarda el precio y conserva el stock de la planilla", r.ok && Number(filaP()[k.indexOf("precio")]) === 1200 && prod("Prueba Stock").variantes === "Rojo:3, Azul:2" && Number(prod("Prueba Stock").cantidad) === 5, [r, prod("Prueba Stock")]);
  // 3) Hubo una venta y el CRM quiere CAMBIAR el stock con datos viejos: se rechaza.
  r = guardar({ variantes: "Rojo:4, Azul:5", cantidad: 9, stockAntes: { variantes: "Rojo:4, Azul:2", cantidad: 6 } });
  check("cambio de stock sobre datos viejos: no se guarda y avisa STOCK_CAMBIO", !r.ok && /STOCK_CAMBIO/.test(r.error || "") && prod("Prueba Stock").variantes === "Rojo:3, Azul:2", [r, prod("Prueba Stock")]);
  // 4) El stock nuevo ya coincide con la planilla: se guarda sin problema.
  r = guardar({ variantes: "Rojo:3, Azul:2", cantidad: 5, stockAntes: { variantes: "Rojo:9", cantidad: 9 } });
  check("si lo que guarda ya es lo de la planilla, no lo rechaza", r.ok, r);
  // 5) Espacios y números escritos distinto cuentan como iguales.
  r = guardar({ variantes: "Rojo:2, Azul:2", cantidad: 4, stockAntes: { variantes: "Rojo: 3 ,Azul:2", cantidad: "5" } });
  check("compara sin importar espacios ni '5' vs 5", r.ok && prod("Prueba Stock").variantes === "Rojo:2, Azul:2", [r, prod("Prueba Stock")]);
  // 6) CRM viejo (sin stockAntes): se guarda como antes.
  r = guardar({ variantes: "Rojo:1, Azul:1", cantidad: 2 });
  check("sin stockAntes guarda como antes", r.ok && prod("Prueba Stock").variantes === "Rojo:1, Azul:1", [r, prod("Prueba Stock")]);
  // 7) Producto nuevo con stockAntes: se crea sin la columna extra.
  r = call({ action: "productos_save", token: tok, data: JSON.stringify({ nombre: "Prueba Nuevo", precio: 500, stock: true, destacado: false, cantidad: 3, stockAntes: { variantes: "", cantidad: 0 } }) });
  check("producto nuevo se crea normal", r.ok && Number(prod("Prueba Nuevo").cantidad) === 3, [r]);
  // 8) Los combos no se controlan (su stock sale de sus productos).
  r = call({ action: "productos_save", token: tok, data: JSON.stringify({ nombre: "Proteína + Creatina", precio: 70000, stock: true, destacado: false, cantidad: 0, combo: JSON.stringify([{ n: "WHEY PROTEIN TRUE MADE 1kg", q: 1 }]), stockAntes: { variantes: "", cantidad: 7 } }) });
  check("los combos se guardan sin control de stock", r.ok, r);
  book.sheets.Productos.rows = book.sheets.Productos.rows.filter((x) => x[0] !== "Prueba Stock" && x[0] !== "Prueba Nuevo");
}

console.log("Redes: subir al Drive por partes y conexión con la oficina (v23)");
{
  const tok = ctx.crearToken().token;
  // ---- Drive simulado: carpetas y archivos en memoria ----
  let nid = 0;
  const byId = {};
  const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  const mkFile = (name, mime, parent, size) => {
    const f = { id: "f" + ++nid, name, mime, parent, size, created: nid,
      getId: () => f.id, getName: () => f.name, getMimeType: () => f.mime,
      moveTo: (dest) => { f.parent = dest.id; } };
    byId[f.id] = f; return f;
  };
  const mkFolder = (name, parent) => {
    const d = { id: "d" + ++nid, name, parent, trashed: false, created: nid,
      getId: () => d.id, getName: () => d.name, setName: (n) => { d.name = n; },
      isTrashed: () => d.trashed, setTrashed: (v) => { d.trashed = v; },
      getUrl: () => "https://drive/" + d.id,
      kids: () => Object.values(byId).filter((x) => x.parent === d.id),
      getFolders: () => iter(d.kids().filter((x) => x.getFolders)),
      getFoldersByName: (n) => iter(d.kids().filter((x) => x.getFolders && x.name === n && !x.trashed)),
      getFiles: () => iter(d.kids().filter((x) => !x.getFolders)),
      createFolder: (n) => mkFolder(n, d.id),
      createFile: (n, txt, mime) => mkFile(n, mime, d.id, String(txt).length),
      moveTo: (dest) => { d.parent = dest.id; } };
    byId[d.id] = d; return d;
  };
  const myDrive = mkFolder("Mi unidad", null);
  const raiz = mkFolder("Contenido", myDrive.id);
  byId[raiz.id] = raiz; raiz.id = "1bqXyufIqEZs82HNsb4RDrhzRDC73HW2r"; byId[raiz.id] = raiz;
  mkFolder("San Ou", raiz.id);
  const suple = mkFolder("Suple Market", raiz.id);
  const historias = mkFolder("00 - Historias (todas)", suple.id);
  const posteos = mkFolder("00 - Posteos (todos)", suple.id);
  mkFolder("Creatina", posteos.id); // un posteo que ya existe con ese nombre
  const driveOrig = ctx.DriveApp, fetchOrig = ctx.UrlFetchApp.fetch, uuidOrig = ctx.Utilities.getUuid;
  let u = 0;
  ctx.Utilities.getUuid = () => "a1b2-" + (++u).toString(16).padStart(8, "0");
  ctx.ScriptApp.getOAuthToken = () => "OAUTH";
  ctx.MimeType = { PLAIN_TEXT: "text/plain" };
  ctx.DriveApp = {
    getFolderById: (id) => { if (!byId[id]) throw new Error("no existe"); return byId[id]; },
    getFoldersByName: (n) => myDrive.getFoldersByName(n),
    createFolder: (n) => myDrive.createFolder(n),
  };
  // ---- Drive REST (subida reanudable y listado) y la oficina ----
  const sesiones = {};
  const oficina = [];
  ctx.UrlFetchApp.fetch = (url, opt) => {
    opt = opt || {};
    if (url.indexOf("uploadType=resumable") !== -1) {
      const meta = JSON.parse(opt.payload);
      const sid = "https://upload/s" + Object.keys(sesiones).length;
      sesiones[sid] = { meta, total: Number(opt.headers["X-Upload-Content-Length"]), bytes: [] };
      return { getResponseCode: () => 200, getHeaders: () => ({ Location: sid }), getContentText: () => "" };
    }
    if (sesiones[url]) {
      const s = sesiones[url];
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(opt.headers["Content-Range"]);
      if (Number(m[1]) !== s.bytes.length) return { getResponseCode: () => 400, getHeaders: () => ({}), getContentText: () => "mal" };
      s.bytes = s.bytes.concat(opt.payload);
      if (s.bytes.length < s.total) return { getResponseCode: () => 308, getHeaders: () => ({ Range: "bytes=0-" + (s.bytes.length - 1) }), getContentText: () => "" };
      const f = mkFile(s.meta.name, s.meta.mimeType, s.meta.parents[0], s.bytes.length);
      return { getResponseCode: () => 200, getHeaders: () => ({}), getContentText: () => JSON.stringify({ id: f.id }) };
    }
    if (url.indexOf("googleapis.com/drive/v3/files?") !== -1) {
      const q = decodeURIComponent(url.split("&q=")[1]);
      const pid = /'([^']+)' in parents/.exec(q)[1];
      const carpetas = q.indexOf("mimeType = 'application/vnd.google-apps.folder'") !== -1;
      const files = Object.values(byId).filter((x) => x.parent === pid && !x.trashed && (carpetas ? !!x.getFolders : !x.getFolders && !/^text\//.test(x.mime)))
        .sort((a, b) => b.created - a.created)
        .map((x) => ({ id: x.id, name: x.name, mimeType: x.getFolders ? "application/vnd.google-apps.folder" : x.mime, createdTime: "2026-11-21", webViewLink: "https://drive/" + x.id }));
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ files }) };
    }
    if (url.indexOf("crm-bridge") !== -1) {
      oficina.push({ url, opt });
      if (opt.headers.Authorization !== "Bearer CLAVE-OFICINA-PRUEBA") return { getResponseCode: () => 401, getContentText: () => JSON.stringify({ error: "Clave inválida" }) };
      if (url.indexOf("/chat") !== -1) {
        if (opt.method === "post") return { getResponseCode: () => 202, getContentText: () => JSON.stringify({ conversationId: "c1", id: "m1" }) };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ conversationId: "c1", pensando: false, messages: [{ id: "m2", role: "agent", author: "Director", content: "Hola", createdAt: "2026-12-07T20:00:00Z" }] }) };
      }
      if (opt.method === "post") return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ approved: 2 }) };
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ counts: { pending: 1 }, pending: [{ id: "q1", label: "Historia" }], upcoming: [], recent: [] }) };
    }
    return fetchOrig(url, opt);
  };
  const post = (body) => call({}, Object.assign({ token: tok }, body));
  const PARTE = 256 * 1024;
  const subir = (pieza, mime, size, extra) => {
    const ini = post(Object.assign({ action: "redes_subir_inicio", pieza, mime, tamano: size }, extra || {}));
    if (!ini.ok) return ini;
    const datos = Buffer.alloc(size, 7);
    let desde = 0, r, vueltas = 0;
    while (vueltas++ < 50) {
      const trozo = datos.subarray(desde, Math.min(size, desde + PARTE));
      r = post({ action: "redes_subir_parte", subida: ini.subida, desde, data: trozo.toString("base64") });
      if (!r.ok || r.listo) break;
      desde = r.recibido;
    }
    return Object.assign({ nombre: ini.nombre }, r);
  };
  const enCarpeta = (d) => Object.values(byId).filter((x) => x.parent === d.id && !x.trashed).map((x) => x.name).sort();

  // Sin token no se puede.
  check("sin token: auth", call({}, { action: "redes_pieza", tipo: "historia" }).error === "auth");

  // 1) Historia de 3 partes: queda en «00 - Historias (todas)» recién al terminar.
  let pz = post({ action: "redes_pieza", tipo: "historia" });
  check("historia: crea la pieza", pz.ok && /^Historia \d{4}-\d{2}-\d{2}/.test(pz.nombre), pz);
  let r = subir(pz.pieza, "video/mp4", PARTE * 2 + 1000);
  check("historia: sube por partes (3)", r.ok && r.listo && r.archivo, r);
  check("historia: antes de terminar NO está en la carpeta de la oficina", enCarpeta(historias).length === 0, enCarpeta(historias));
  r = post({ action: "redes_terminar", pieza: pz.pieza, texto: "no va" });
  check("historia: al terminar se mueve a Historias", r.ok && enCarpeta(historias).length === 1 && /^Historia .+\.mp4$/.test(enCarpeta(historias)[0]), [r, enCarpeta(historias)]);
  r = post({ action: "redes_terminar", pieza: pz.pieza });
  check("historia: terminar dos veces no duplica", r.ok && enCarpeta(historias).length === 1);

  // 2) Reintento de una parte que Drive ya tenía: sigue desde donde quedó.
  pz = post({ action: "redes_pieza", tipo: "historia" });
  const ini = post({ action: "redes_subir_inicio", pieza: pz.pieza, mime: "image/jpeg", tamano: PARTE + 10 });
  const b = Buffer.alloc(PARTE + 10, 1);
  post({ action: "redes_subir_parte", subida: ini.subida, desde: 0, data: b.subarray(0, PARTE).toString("base64") });
  r = post({ action: "redes_subir_parte", subida: ini.subida, desde: 0, data: b.subarray(0, PARTE).toString("base64") });
  check("reintento de parte ya recibida: devuelve dónde seguir", r.ok && r.recibido === PARTE && !r.listo, r);
  r = post({ action: "redes_subir_parte", subida: ini.subida, desde: PARTE, data: b.subarray(PARTE).toString("base64") });
  check("  ...y termina bien", r.ok && r.listo, r);

  // 3) Carrusel de 3 fotos con texto: carpeta «Carrusel - <nombre>» en Posteos.
  pz = post({ action: "redes_pieza", tipo: "posteo", nombre: "Combos de la semana", cantidad: 3 });
  for (let i = 1; i <= 3; i++) subir(pz.pieza, "image/jpeg", 2000, { orden: i });
  r = post({ action: "redes_terminar", pieza: pz.pieza, texto: "Llevá tu combo 💪\r\nEnvíos a todo el país" });
  const car = Object.values(byId).find((x) => x.name === "Carrusel - Combos de la semana");
  check("carrusel: carpeta con su nombre dentro de Posteos", r.ok && car && car.parent === posteos.id, r);
  check("carrusel: fotos numeradas + texto para publicar", car && JSON.stringify(enCarpeta(car)) === JSON.stringify(["Combos de la semana - Texto para publicar.txt", "Combos de la semana 1.jpg", "Combos de la semana 2.jpg", "Combos de la semana 3.jpg"]), car && enCarpeta(car));

  // 4) Posteo con nombre repetido: no pisa el que ya existe.
  pz = post({ action: "redes_pieza", tipo: "posteo", nombre: "Creatina" });
  check("posteo con nombre ya usado: le suma « 2»", pz.ok && pz.nombre === "Creatina 2", pz);
  subir(pz.pieza, "image/png", 500);
  r = post({ action: "redes_terminar", pieza: pz.pieza, texto: "" });
  const p2 = Object.values(byId).find((x) => x.name === "Creatina 2");
  check("posteo sin texto: solo la foto", r.ok && p2 && JSON.stringify(enCarpeta(p2)) === JSON.stringify(["Creatina 2.png"]), p2 && enCarpeta(p2));
  // Faltan fotos: no se publica.
  pz = post({ action: "redes_pieza", tipo: "posteo", nombre: "Incompleto", cantidad: 2 });
  subir(pz.pieza, "image/jpeg", 500, { orden: 1 });
  r = post({ action: "redes_terminar", pieza: pz.pieza });
  check("carrusel incompleto: no se mueve a Posteos", !r.ok && /Faltan fotos/.test(r.error) && !Object.values(byId).some((x) => /Incompleto/.test(x.name) && x.parent === posteos.id), r);

  // 5) Reel con portada y texto: crea «Reels listos para subir» si no existe.
  pz = post({ action: "redes_pieza", tipo: "reel", nombre: "Reel creatina: cómo tomarla - portada" });
  check("reel: limpia el nombre (sin «: » ni «- portada»)", pz.ok && pz.nombre === "Reel creatina cómo tomarla", pz);
  check("reel: una foto como video se rechaza", !subir(pz.pieza, "image/jpeg", 100).ok);
  subir(pz.pieza, "video/quicktime", PARTE + 5);
  subir(pz.pieza, "image/jpeg", 300, { rol: "portada" });
  r = post({ action: "redes_terminar", pieza: pz.pieza, texto: "Cómo tomar creatina" });
  const reels = Object.values(byId).find((x) => x.name === "Reels listos para subir");
  check("reel: video + portada + texto en «Reels listos para subir»", r.ok && reels && reels.parent === suple.id && JSON.stringify(enCarpeta(reels)) === JSON.stringify(["Reel creatina cómo tomarla - Texto para publicar.txt", "Reel creatina cómo tomarla - portada.jpg", "Reel creatina cómo tomarla.mov"]), reels && enCarpeta(reels));

  // 6) Validaciones.
  check("tipo inválido", !post({ action: "redes_pieza", tipo: "tiktok" }).ok);
  check("posteo sin nombre", !post({ action: "redes_pieza", tipo: "posteo", nombre: "  " }).ok);
  pz = post({ action: "redes_pieza", tipo: "posteo", nombre: "X" });
  check("formato no soportado (gif)", !post({ action: "redes_subir_inicio", pieza: pz.pieza, mime: "image/gif", tamano: 10 }).ok);
  check("video en un posteo se rechaza", !post({ action: "redes_subir_inicio", pieza: pz.pieza, mime: "video/mp4", tamano: 10 }).ok);
  check("foto de más de 40 MB se rechaza", !post({ action: "redes_subir_inicio", pieza: pz.pieza, mime: "image/jpeg", tamano: 41 * 1024 * 1024 }).ok);
  check("pieza inexistente", !post({ action: "redes_terminar", pieza: "nada" }).ok);

  // 7) Lista de lo subido.
  r = post({ action: "redes_lista" });
  check("lista: historias, posteos (carpetas) y reels", r.ok && r.data.historia.length === 1 && r.data.posteo.some((x) => x.nombre === "Carrusel - Combos de la semana") && r.data.reel.length === 2 && r.data.reel.every((x) => !/\.txt$/.test(x.nombre)), r.data);

  // 8) Oficina: sin clave avisa; con clave lee y aprueba; la clave nunca vuelve al CRM.
  r = post({ action: "redes_estado" });
  check("oficina sin clave: avisa que falta OFICINA_CRM_KEY", !r.ok && /OFICINA_CRM_KEY/.test(r.error), r);
  props.OFICINA_CRM_KEY = "CLAVE-OFICINA-MAL";
  r = post({ action: "redes_estado" });
  check("oficina con clave mala: error claro", !r.ok && /inválida/.test(r.error), r);
  props.OFICINA_CRM_KEY = "CLAVE-OFICINA-PRUEBA";
  r = post({ action: "redes_estado" });
  check("oficina: trae lo que espera el OK", r.ok && r.data.pending[0].id === "q1" && oficina[oficina.length - 1].opt.method === "get", r);
  check("  ...y la respuesta no incluye la clave", JSON.stringify(r).indexOf("CLAVE-OFICINA") === -1);
  r = call({ action: "redes_aprobar", token: tok, accion: "approve", ids: JSON.stringify(["q1", "q2"]) });
  check("aprobar por JSONP manda ids a la oficina", r.ok && JSON.parse(oficina[oficina.length - 1].opt.payload).ids.length === 2, r);
  r = call({ action: "redes_aprobar", token: tok, accion: "approve", todas: "1" });
  check("aprobar todas", r.ok && JSON.parse(oficina[oficina.length - 1].opt.payload).all === true, r);
  r = call({ action: "redes_aprobar", token: tok, accion: "reject", ids: JSON.stringify(["q1"]) });
  check("sacar una", r.ok && JSON.parse(oficina[oficina.length - 1].opt.payload).action === "reject", r);
  check("sacar sin ids no hace nada", !call({ action: "redes_aprobar", token: tok, accion: "reject", todas: "1" }).ok);
  check("sin token no llega a la oficina", call({ action: "redes_estado" }).error === "auth");

  // v25: calendario por mes y lectura para la oficina.
  r = post({ action: "redes_estado", mes: "2026-12" });
  check("calendario: pide el mes a la oficina", r.ok && /\?mes=2026-12$/.test(oficina[oficina.length - 1].url), oficina[oficina.length - 1].url);
  check("calendario: mes inválido no llega a la oficina", !post({ action: "redes_estado", mes: "2026-13&x=1" }).ok);
  r = call({ action: "oficina_productos" });
  check("oficina_productos sin clave: auth", r.error === "auth", r);
  check("oficina_productos con clave mala: auth", call({ action: "oficina_productos", clave_oficina: "CLAVE-OFICINA-MAL" }).error === "auth");
  r = call({ action: "oficina_productos", clave_oficina: "CLAVE-OFICINA-PRUEBA" });
  const prod0 = r.ok && r.data.productos[0];
  check("oficina_productos con clave: precio web, transferencia, stock y link", r.ok && prod0 && prod0.precioWeb > 0 && prod0.precioTransferencia > 0 && /^https:\/\/suplemarket\.com\.ar\/producto\/[a-z0-9-]+\/$/.test(prod0.link), prod0);
  check("  ...sin costos ni análisis", !/costo|analisis/i.test(JSON.stringify(r.data)), r.data && r.data.productos[0]);
  r = call({ action: "oficina_ventas", clave_oficina: "CLAVE-OFICINA-PRUEBA", dias: "3650" });
  check("oficina_ventas con clave: totales por día y producto", r.ok && r.data.dias === 180 && Array.isArray(r.data.porDia) && Array.isArray(r.data.porProducto), r);
  console.log("    ventas de prueba:", JSON.stringify(r.data.total), r.data.porProducto.length, "productos");
  check("  ...sin datos de clientes ni pagos", !/telefono|email|cliente|pago|comprobante|cupon|club/i.test(JSON.stringify(r.data)), r.data);
  check("oficina_ventas sin clave: auth", call({ action: "oficina_ventas" }).error === "auth");
  // v29: contador de visitas y estadísticas para la oficina.
  check("visita sin token: se cuenta", call({ action: "visita", fuente: "instagram" }).contada === true);
  call({ action: "visita", fuente: "instagram" });
  call({ action: "visita", fuente: "<script>" });
  call({ action: "visita", fuente: "google" });
  const vis = book.sheets.Visitas.rows.slice(1);
  check("visitas: un renglón por día y fuente", vis.length === 3 && vis.find((r) => r[1] === "instagram")[2] === 2, vis);
  check("visitas: fuente rara queda como otra_web", vis.some((r) => r[1] === "otra_web") && !JSON.stringify(vis).includes("script"), vis);
  r = call({ action: "oficina_estadisticas", clave_oficina: "CLAVE-OFICINA-PRUEBA", dias: "7" });
  check("oficina_estadisticas: visitas y ventas por día", r.ok && r.data.porDia.length === 7 && r.data.total.visitas === 4 && r.data.porFuente[0].fuente === "instagram" && "facturacion" in r.data.porDia[0], r.data);
  check("  ...sin datos de clientes", !/telefono|email|cliente|nombre/i.test(JSON.stringify(r.data)), r.data);
  check("oficina_estadisticas sin clave: auth", call({ action: "oficina_estadisticas" }).error === "auth");
  // v26: chat con el Director (la respuesta 202 también vale).
  r = post({ action: "redes_chat_enviar", mensaje: "¿Qué sale mañana?" });
  const ultChat = oficina[oficina.length - 1];
  check("chat: manda el mensaje a /chat por POST", r.ok && r.data.conversationId === "c1" && /\/chat$/.test(ultChat.url) && JSON.parse(ultChat.opt.payload).message === "¿Qué sale mañana?" && !("conversationId" in JSON.parse(ultChat.opt.payload)), r);
  r = post({ action: "redes_chat_enviar", mensaje: "Otra", conversacion: "c1" });
  check("chat: sigue la conversación", r.ok && JSON.parse(oficina[oficina.length - 1].opt.payload).conversationId === "c1", r);
  check("chat: mensaje vacío no sale", !post({ action: "redes_chat_enviar", mensaje: "  " }).ok);
  check("chat: mensaje de más de 4000 no sale", !post({ action: "redes_chat_enviar", mensaje: "x".repeat(4001) }).ok);
  r = call({ action: "redes_chat_leer", token: tok, conversacion: "c1" });
  check("chat: lee la conversación", r.ok && r.data.messages[0].content === "Hola" && /\/chat\?conversationId=c1$/.test(oficina[oficina.length - 1].url), r);
  check("chat: conversación inválida no llega a la oficina", !call({ action: "redes_chat_leer", token: tok, conversacion: "c1&x=1" }).ok);
  check("chat: sin token no llega a la oficina", call({ action: "redes_chat_leer" }).error === "auth" && call({ action: "redes_chat_enviar", mensaje: "hola" }).error === "auth");
  check("  ...y nunca devuelve la clave", JSON.stringify(r).indexOf("CLAVE-OFICINA") === -1);
  delete props.OFICINA_CRM_KEY; delete props.REDES_CARPETA_ID;

  ctx.DriveApp = driveOrig; ctx.UrlFetchApp.fetch = fetchOrig; ctx.Utilities.getUuid = uuidOrig;
}

console.log("Análisis de precio (v24)");
{
  const tok = ctx.crearToken().token;
  const an = JSON.stringify([{ fecha: "2026-12-04", para: "unidad", opciones: [{ nivel: "bajo", precio: 40000 }, { nivel: "medio", precio: 45000 }, { nivel: "alto", precio: 50000 }], recomendado: "medio" }]);
  prodRowSet("Shaker", "analisisPrecio", an);
  ctx.CacheService.getScriptCache().removeAll && ctx.CacheService.getScriptCache().removeAll(["cat_productos"]);
  const pub = call({ action: "productos_list" }).data.find((x) => x.nombre === "Shaker");
  check("la tienda pública NO recibe el análisis", !!pub && !("analisisPrecio" in pub), pub);
  const crm = call({ action: "productos_list", token: tok }).data.find((x) => x.nombre === "Shaker");
  check("el CRM recibe el análisis", !!crm && crm.analisisPrecio === an, crm && crm.analisisPrecio);
  const r = call({ action: "productos_save", token: tok, data: JSON.stringify({ nombre: "Shaker", precio: 45000, precioML: 0 }) });
  const k = ctx.__keysOf("Productos");
  const fila = book.sheets.Productos.rows.find((x) => x[0] === "Shaker");
  check("guardar el precio desde el CRM no borra el análisis", r.ok && fila[k.indexOf("analisisPrecio")] === an && Number(fila[k.indexOf("precio")]) === 45000, r);
}

console.log("Editar un pedido sin tocar los productos no mueve el stock (v25)");
{
  const kP = ctx.keysOf("Pedidos");
  const fila = (id) => book.sheets.Pedidos.rows.find((r) => r[0] === id);
  const c0 = cant(CR);
  ctx.addRow("Pedidos", { id: "idEDIT1", cliente: "Prueba", pago: "Transferencia", monto: "50000", items: JSON.stringify([{ n: CR, q: 2, cv: { X: "Y" } }]) });
  check("pedido nuevo: descuenta 2", cant(CR) === c0 - 2, [cant(CR), c0]);
  // El CRM manda los mismos productos re-armados (con v vacío, sin cv) y descontado "no".
  ctx.updateRow("Pedidos", "idEDIT1", { pago: "Efectivo", monto: "48000", items: JSON.stringify([{ n: CR, v: "", q: 2 }]), descontado: "no" });
  check("cambiar la forma de pago: el stock no se mueve", cant(CR) === c0 - 2, [cant(CR), c0 - 2]);
  check("  ...sigue marcado como descontado", fila("idEDIT1")[kP.indexOf("descontado")] === "sí", fila("idEDIT1")[kP.indexOf("descontado")]);
  check("  ...conserva los productos guardados (con sus variantes de combo)", /"cv"/.test(fila("idEDIT1")[kP.indexOf("items")]), fila("idEDIT1")[kP.indexOf("items")]);
  check("  ...y se guardó la forma de pago nueva", fila("idEDIT1")[kP.indexOf("pago")] === "Efectivo");
  ctx.aprobarPedido("idEDIT1");
  check("aprobar el pago después: no vuelve a descontar", cant(CR) === c0 - 2, [cant(CR), c0 - 2]);
  ctx.updateRow("Pedidos", "idEDIT1", { estado: "entregado", cobrado: "sí", descontado: "no" });
  check("cambiar estado o cobrado: no toca el stock ni el descontado", cant(CR) === c0 - 2 && fila("idEDIT1")[kP.indexOf("descontado")] === "sí");
  ctx.updateRow("Pedidos", "idEDIT1", { items: JSON.stringify([{ n: CR, v: "", q: 3 }]), descontado: "no" });
  check("cambiar la cantidad de 2 a 3: descuenta solo 1 más", cant(CR) === c0 - 3, [cant(CR), c0 - 3]);
  check("  ...mantiene las variantes de combo del mismo producto", /"cv"/.test(fila("idEDIT1")[kP.indexOf("items")]), fila("idEDIT1")[kP.indexOf("items")]);
  ctx.deleteRow("Pedidos", "idEDIT1");
  check("borrar el pedido: repone lo descontado", cant(CR) === c0, [cant(CR), c0]);
}

console.log("Errores silenciosos de stock (v27)");
{
  const P = book.sheets.Productos;
  const add = (o) => P.rows.push(rowFrom("Productos", o));
  add({ nombre: "Keto", categoria: "Pancakes", precio: 10000, stock: "sí", cantidad: 10, variantes: "Chocolate:5, Vainilla:5" });
  add({ nombre: "Combo Keto", categoria: "Combos", precio: 19000, stock: "sí", cantidad: 0, combo: JSON.stringify([{ n: "Keto", v: "Chocolate", q: 1 }, { n: "Keto", q: 1 }]) });
  add({ nombre: "Barrita", categoria: "Barras", precio: 2000, stock: "sí", cantidad: "", variantes: "Choco:3, Coco:2" });
  add({ nombre: "Cafe", categoria: "Otros", precio: 9000, stock: "no", cantidad: 0 });
  add({ nombre: "Pausado", categoria: "Otros", precio: 9000, stock: "no", cantidad: 5 });
  const kPr = ctx.keysOf("Pedidos");
  const filaP = (id) => book.sheets.Pedidos.rows.find((r) => r[0] === id);

  ctx.addRow("Pedidos", { id: "idS1", cliente: "Prueba", pago: "Efectivo", monto: "19000", items: JSON.stringify([{ n: "Combo Keto", q: 1, cv: { Keto: "Vainilla" } }]) });
  check("combo con sabor fijo: descuenta 1 Chocolate (fijo) y 1 Vainilla (elegido)", prod("Keto").variantes === "Chocolate:4, Vainilla:4", prod("Keto").variantes);
  let err = "";
  try { ctx.verificarStock([{ n: "Combo Keto", q: 1, cv: { Keto: "Vainilla" } }, { n: "Keto", v: "Chocolate", q: 4 }]); } catch (e) { err = e.message; }
  check("  ...y la validación cuenta el sabor fijo (no la elección)", /Chocolate/.test(err), err);

  ctx.addRow("Pedidos", { id: "idS2", cliente: "Prueba", pago: "Efectivo", monto: "1000", items: JSON.stringify([{ n: "Tape", q: 1 }]) });
  check("producto sin cantidad cargada: vender no lo deja sin stock", prod("Tape").stock === "sí" && prod("Tape").cantidad === "", prod("Tape"));
  ctx.addRow("Pedidos", { id: "idS3", cliente: "Prueba", pago: "Efectivo", monto: "2000", items: JSON.stringify([{ n: "Barrita", v: "Choco", q: 1 }]) });
  check("sabores con cantidad y total vacío: baja el sabor y sigue con stock", prod("Barrita").variantes === "Choco:2, Coco:2" && prod("Barrita").stock === "sí", prod("Barrita"));
  ctx.deleteRow("Pedidos", "idS2");
  check("  ...borrar ese pedido no inventa cantidad", prod("Tape").cantidad === "", prod("Tape"));

  err = "";
  try { ctx.addRow("Pedidos", { id: "idS4", cliente: "Prueba", pago: "Efectivo", monto: "1", items: JSON.stringify([{ n: "Barrita", v: "Coco", q: 3 }]) }); } catch (e) { err = e.message; }
  check("pedido del CRM que se pasa del stock del sabor: se rechaza", /Solo quedan 2/.test(err) && !filaP("idS4") && prod("Barrita").variantes === "Choco:2, Coco:2", [err, prod("Barrita")]);
  err = "";
  try { ctx.verificarStock([{ n: "WHEY PROTEIN TRUE MADE 1kg", v: "Frutilla", q: 1 }]); } catch (e) { err = e.message; }
  check("sabor que ya no existe: no se vende", /Frutilla/.test(err), err);
  err = "";
  try { ctx.verificarStock([{ n: "Producto Fantasma", q: 1 }]); } catch (e) { err = e.message; }
  check("producto que no existe: no se vende", /no disponible/.test(err), err);

  ctx.addRow("Pedidos", { id: "idS5", cliente: "Prueba", pago: "Efectivo", monto: "4000", items: JSON.stringify([{ n: "Barrita", v: "Coco", q: 1 }]) });
  err = "";
  try { ctx.updateRow("Pedidos", "idS5", { items: JSON.stringify([{ n: "Barrita", v: "Coco", q: 5 }]) }); } catch (e) { err = e.message; }
  check("editar un pedido pasándose del stock: se rechaza y el stock queda igual", /Solo quedan/.test(err) && prod("Barrita").variantes === "Choco:2, Coco:1", [err, prod("Barrita")]);
  ctx.updateRow("Pedidos", "idS5", { items: JSON.stringify([{ n: "Barrita", v: "Coco", q: 2 }]) });
  check("  ...editarlo dentro del stock: descuenta la diferencia", prod("Barrita").variantes === "Choco:2, Coco:0", prod("Barrita"));

  ctx.addRow("Compras", { id: "cS1", proveedor: "X", monto: "1", items: JSON.stringify([{ n: "Cafe", q: 10 }]) });
  check("compra de un producto agotado: arranca el conteo y vuelve a tener stock", prod("Cafe").cantidad === 10 && prod("Cafe").stock === "sí", prod("Cafe"));
  ctx.addRow("Pedidos", { id: "idS6", cliente: "Prueba", pago: "Efectivo", monto: "1", items: JSON.stringify([{ n: "Cafe", q: 8 }]) });
  ctx.updateRow("Compras", "cS1", { items: JSON.stringify([{ n: "Cafe", q: 11 }]) });
  check("corregir la compra de 10 a 11 con 8 vendidos: quedan 3 (no 11)", prod("Cafe").cantidad === 3, prod("Cafe"));
  err = "";
  try { ctx.addRow("Compras", { id: "cS2", proveedor: "X", monto: "1", items: JSON.stringify([{ n: "Cafe Viejo", q: 4 }]) }); } catch (e) { err = e.message; }
  check("compra de un producto que no está: avisa y no se guarda como sumada", /No encuentro/.test(err) && !book.sheets.Compras.rows.find((r) => r[0] === "cS2"), err);
  ctx.addRow("Compras", { id: "cS3", proveedor: "X", monto: "1", items: JSON.stringify([{ n: "Keto", v: "Frutilla", q: 4 }]) });
  check("compra de un sabor nuevo: se agrega a la lista con su cantidad", prod("Keto").variantes === "Chocolate:4, Vainilla:4, Frutilla:4", prod("Keto").variantes);

  ctx.ajustarProducto("Pausado", 1, "", null, +1);
  check("producto pausado a mano: reponer no lo reactiva", prod("Pausado").stock === "no" && prod("Pausado").cantidad === 6, prod("Pausado"));

  ctx.productoRename("Cafe", "Cafe Premium");
  check("renombrar: actualiza los productos de pedidos y compras", /Cafe Premium/.test(filaP("idS6")[kPr.indexOf("items")]), filaP("idS6")[kPr.indexOf("items")]);
  const r6 = ctx.deleteRow("Pedidos", "idS6");
  check("  ...y borrar el pedido viejo repone en el producto renombrado", prod("Cafe Premium").cantidad === 11 && !r6.noRepuesto, [prod("Cafe Premium"), r6]);

  book.sheets.Pedidos.rows.push(rowFrom("Pedidos", { id: "idVieja", cliente: "MP", pago: "Mercado Pago", monto: "9000", estado: "pendiente de pago", descontado: "sí", fecha: "2020-01-01 10:00", items: JSON.stringify([{ n: "Cafe Premium", q: 2 }]) }));
  ctx.addRow("Pedidos", { id: "idS7", cliente: "Prueba", pago: "Efectivo", monto: "1", items: JSON.stringify([{ n: "Tape", q: 1 }]) });
  check("MP sin pagar más de 48 h: se repone el stock y pasa a vencido", prod("Cafe Premium").cantidad === 13 && filaP("idVieja")[kPr.indexOf("estado")] === "vencido" && filaP("idVieja")[kPr.indexOf("descontado")] === "no", [prod("Cafe Premium"), filaP("idVieja")[kPr.indexOf("estado")]]);

  const nCli = book.sheets.Clientes.rows.length;
  ctx.addRow("Clientes", { nombre: "Ana Gomez", telefono: "1155550001" });
  ctx.addRow("Clientes", { nombre: "Ana Gomez", telefono: "1155550002" });
  check("dos clientes con el mismo nombre y distinto teléfono: no se pisan", book.sheets.Clientes.rows.length === nCli + 2, book.sheets.Clientes.rows.length - nCli);

  ctx.updateRow("Pedidos", "idS7", { montoEnvio: "", notas: "" });
  check("editar un pedido: un campo borrado queda vacío", filaP("idS7")[kPr.indexOf("notas")] === "", filaP("idS7")[kPr.indexOf("notas")]);
}

console.log("Copias automáticas");
const mq = ctx.quitarBackupsAutomaticos();
check("quita los 2 disparadores de copias y deja 1 de avisos", triggers.length === 1 && triggers[0].getHandlerFunction() === "resumenDiario", [mq, triggers.map((t) => t.getHandlerFunction())]);
ctx.quitarBackupsAutomaticos();
check("  ...repetirlo no agrega otro", triggers.length === 1);

console.log(`\n${ok} OK · ${fail} fallas`);
process.exit(fail ? 1 : 0);
