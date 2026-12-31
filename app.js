/* Tiendita — app de alta de productos, venta y etiquetas.
   Todo se guarda primero en el teléfono (localStorage) y se envía a la hoja de Google cuando hay señal. */
(() => {
'use strict';
const CAT = window.CATALOGO;
const CLASES = ['ROPA', 'MAQUILLAJE', 'PAPELERIA', 'HOGAR', 'ACCESORIOS', 'VARIOS'];
const SEXO = ['MUJER', 'HOMBRE', 'UNISEX', 'NIÑA', 'NIÑO', 'JUVENIL', 'NA'];
const ORIGEN = ['Centro', 'Canal del Norte', 'Agrícola', 'Pino Suarez', 'Chiconcuac', 'Aditivo'];
const PAGO = ['Efectivo', 'Tarjeta', 'Transferencia', 'Apartado', 'Cambio'];  // "Cambio" = cambio de mercancía sin dinero de por medio  // "Apartado" = venta de un apartado liquidado (ya se cobró en abonos)
const PAGO_V = ['Efectivo', 'Tarjeta', 'Transferencia'];            // formas para cobrar y abonar
const APART_COLS = ['ID', 'Folio', 'Fecha', 'Cliente', 'Teléfono', 'Vence', 'Detalle', 'Total', 'Vendedora', 'Estado', 'Fecha cierre', 'Ticket', 'Dispositivo', 'Rev'];
const PLAZO_APARTADO = 30; // días naturales
const PLAZO_CAMBIO = 7;     // días naturales desde la compra
const PAGO_LBL = {Apartado: 'Apartados liquidados (ya cobrados en abonos)', Cambio: 'Cambios sin diferencia'};
const WHO = {Edith: 20001, Vicente: 30001, 'La_Tiendita': 40001, Otro: 50001};
const PROD_COLS = ['ID', 'Folio', 'SKU', 'Descripción', 'Clase', 'Tipo', 'Sexo', 'Talla / Unidad', 'Color', 'Origen', 'Consignatario', 'Fecha alta', 'Piezas compradas', 'Costo unitario', 'Precio venta', 'Capturista'];
const VENTA_COLS = ['ID', 'Ticket', 'Fecha', 'SKU', 'Piezas', 'Precio cobrado', 'Descuento', 'Devolución', 'Vendedora', 'Forma de pago', 'Notas', 'Dispositivo'];
const OTHER = '__otro';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const money = n => '$' + (Number(n) || 0).toLocaleString('es-MX', {minimumFractionDigits: 0, maximumFractionDigits: 2});
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const ini = s => (s || '').trim().charAt(0).toUpperCase();

/* ---------------- almacenamiento ---------------- */
const mem = {};
const get = (k, d) => { try { const v = localStorage.getItem('td_' + k); return v ? JSON.parse(v) : d; } catch (e) { return k in mem ? mem[k] : d; } };
const put = (k, v) => { try { localStorage.setItem('td_' + k, JSON.stringify(v)); } catch (e) { mem[k] = v; toast('No se pudo guardar en el teléfono. Exporta tus pendientes.'); } };

let cfg = get('cfg', {url: '', token: '', device: '', who: 'Edith', next: 20001, shop: 'La Esquinita de la Moda', vend: '', fmt: 'thermal'});
if (cfg.who === 'Raúl') { cfg.who = 'La_Tiendita'; put('cfg', cfg); } // se renombró la capturista
let cat = get('cat', {productos: [], vendedoras: [], consignatarios: [], maxFolio: {}, hora: null});
let out = get('out', []);           // [{kind:'productos'|'ventas', row}]
let ventas = get('ventas', []);     // historial local de ventas (30 días): row + sent
let altas = get('altas', []);       // productos capturados aquí: row + sent
let labels = get('labels', []);     // [{sku, n}]
let cart = get('cart', []);         // [{sku, desc, talla, precio, pz, desc$, unk}]
let draft = get('draft', {});
let pago = get('pago', 'Efectivo'); if (!PAGO_V.includes(pago)) pago = 'Efectivo';
let apart = get('apart', []);       // apartados de este teléfono + los abiertos que bajan de la hoja
let vmode = 'vender';
let st = get('st', {last: null, err: '', seq: 0, seqDay: ''});
if (!cfg.devId) { cfg.devId = 'D' + Math.random().toString(36).slice(2, 6); put('cfg', cfg); }

// limpia historial viejo
const cut = Date.now() - 30 * 864e5;
ventas = ventas.filter(v => !v.sent || new Date(v.Fecha).getTime() > cut);
altas = altas.filter(a => !a.sent || new Date(a['Fecha alta']).getTime() > cut);

/* ---------------- catálogo local ---------------- */
let index = new Map(), folios = new Set(), models = null;
function rebuildIndex() {
  index = new Map(); folios = new Set();
  for (const p of cat.productos) index.set(p[0], {sku: p[0], desc: p[1], clase: p[2], tipo: p[3], talla: p[4], color: p[5], consig: p[6], precio: p[7], exist: p[8],
    sexo: p[9] || '', origen: p[10] || '', costo: p[11], capt: p[12] || '', fecha: p[13] || '', comp: p[14] || 0});
  for (const a of altas) if (!index.has(a.SKU)) index.set(a.SKU, {sku: a.SKU, desc: a['Descripción'], clase: a.Clase, tipo: a.Tipo, talla: a['Talla / Unidad'], color: a.Color, consig: a.Consignatario, precio: a['Precio venta'], exist: a['Piezas compradas'],
    sexo: a.Sexo, origen: a.Origen, costo: a['Costo unitario'], capt: a.Capturista, fecha: a['Fecha alta'], comp: a['Piezas compradas'], local: true});
  // descuenta ventas que aún no llegan a la hoja
  // descuenta ventas que el catálogo descargado todavía no incluye
  const catT = cat.fetchedAt || 0;
  for (const v of ventas) if (!v.sent || (v.sentAt || 0) > catT) { const p = index.get(v.SKU); if (p) p.exist -= v.Piezas; }
  for (const k of index.keys()) { const m = /^\d+/.exec(k); if (m) folios.add(+m[0]); }
  for (const a of apart) if (a.estado === 'Abierto') for (const it of a.items) { const p = index.get(it.sku); if (p) { p.apart = (p.apart || 0) + it.pz; p.apartF = a.folio + ' · ' + a.cliente; } }
  models = null;
}
const autoDesc = (t, c) => [t, c].filter(Boolean).join(' ');
const label = p => { const extra = p.desc && p.desc !== p.tipo && p.desc !== autoDesc(p.tipo, p.color) ? p.desc : ''; return [p.tipo || p.clase, p.color, extra].filter(Boolean).join(' · '); };
function search(q) {
  q = q.trim().toUpperCase(); if (q.length < 2) return [];
  const r = []; for (const p of index.values()) {
    if (p.sku.includes(q) || (p.desc || '').toUpperCase().includes(q) || (p.tipo || '').toUpperCase().includes(q)) { r.push(p); if (r.length > 30) break; }
  }
  return r.sort((a, b) => (b.exist > 0) - (a.exist > 0)).slice(0, 8);
}

/* ---------------- navegación ---------------- */
const VIEWS = [['vender', 'Vender'], ['corte', 'Corte'], ['alta', 'Alta'], ['etiquetas', 'Etiquetas'], ['clientes', 'Clientes'], ['envios', 'Envíos'], ['ajustes', 'Ajustes']];
const ICON = {
  vender: '<path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2"/><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
  corte: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>',
  alta: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/>',
  etiquetas: '<path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l8 8a1.4 1.4 0 0 1 0 2l-7.1 7.1a1.4 1.4 0 0 1-2 0z"/><circle cx="8.5" cy="8.5" r="1.6"/>',
  clientes: '<circle cx="9" cy="8" r="3.4"/><path d="M2.8 20c.6-3.6 3.2-5.6 6.2-5.6s5.6 2 6.2 5.6"/><path d="M16 4.8a3.2 3.2 0 0 1 0 6.3M18 14.6c1.8.7 3 2.5 3.3 5.4"/>',
  envios: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5 3.8 3.8 0 0 1-.4 7.5"/><path d="M12 12v8M9 15l3-3 3 3"/>',
  ajustes: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/>'};
const ico = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
/* La sección actual NO se escribe en la dirección: en iPhone, cada cambio de dirección de la app instalada
   le quita el permiso a la cámara y vuelve a preguntar. Se guarda aparte para recordarla al recargar. */
const VIEW_OK = v => VIEWS.some(x => x[0] === v);
const recordarView = v => { try { sessionStorage.setItem('td_view', v); } catch (e) {} };
const limpiarUrl = () => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); };
let view = 'vender';
try { view = sessionStorage.getItem('td_view') || view; } catch (e) {}
if (VIEW_OK(location.hash.slice(1)) && view === 'vender') view = location.hash.slice(1);
if (!VIEW_OK(view)) view = 'vender';
function drawNav() {
  const html = VIEWS.map(([k, n]) => {
    let badge = '';
    if (k === 'etiquetas') { const c = labels.reduce((a, l) => a + l.n, 0); if (c) badge = `<span class="n">${c}</span>`; }
    if (k === 'envios' && out.length) badge = `<span class="n">${out.length}</span>`;
    // en el teléfono "Envíos" se abre tocando el estado de arriba (o desde Ajustes) para que la barra no se amontone
    return `<button type="button" data-nav="${k}" class="${k === 'envios' ? 'dk' : ''}" ${k === view ? 'aria-current="page"' : ''}>${ico(k)}<span>${n}</span>${badge}</button>`;
  }).join('');
  document.querySelectorAll('nav.tabs').forEach(n => n.innerHTML = html);
  document.querySelectorAll('main>section').forEach(s => s.hidden = s.dataset.view !== view);
}
function go(v) { if (v === 'ajustes' && !pinOk()) return pedirPin('Ajustes está protegido con PIN', () => go('ajustes')); if (v === 'etiquetas') setTimeout(() => fetchRemoteLabels(), 50); view = v; recordarView(v); drawNav(); drawView(); if (v !== 'vender') stopCam(); window.scrollTo(0, 0); }
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (VIEW_OK(v)) { limpiarUrl(); if (v !== view) go(v); } });

function drawView() {
  if (view === 'vender') drawVender();
  if (view === 'corte') drawCorte();
  if (view === 'alta') drawAlta();
  if (view === 'etiquetas') drawLabels();
  if (view === 'envios') drawEnvios();
  if (view === 'clientes') drawClientes();
  if (view === 'ajustes') drawAjustes();
  drawSync();
}

/* ---------------- diálogo y aviso ---------------- */
let dlgCb = null;
function ask(t, html, cb, okTxt) { $('dlgT').textContent = t; $('dlgP').innerHTML = html; $('dlgOk').textContent = okTxt || 'Sí'; dlgCb = cb; $('dlg').classList.add('on'); }
let dlgNoCb = null;
$('dlgOk').onclick = () => { const cb = dlgCb; if (!cb && !$('dlg').classList.contains('on')) return; dlgCb = null; if (cb && cb() === false) { dlgCb = cb; return; } dlgNoCb = null; $('dlg').classList.remove('on'); };
/* Botones que tardan: muestran "Enviando…" con un círculo girando y no se pueden presionar otra vez hasta terminar */
async function busy(btn, label, fn) {
  if (!btn || btn.dataset.busy) return;
  btn.dataset.busy = '1'; const html = btn.innerHTML, t0 = Date.now();
  btn.classList.add('busy'); btn.setAttribute('aria-busy', 'true'); btn.innerHTML = `<span class="spin" aria-hidden="true"></span>${label}`;
  try { await fn(); } finally {
    const wait = Math.max(0, 500 - (Date.now() - t0)); // que alcance a verse
    setTimeout(() => { btn.innerHTML = html; btn.classList.remove('busy'); btn.removeAttribute('aria-busy'); delete btn.dataset.busy; }, wait);
  }
}
// al tocar un botón, crece un instante para que se note que sí se tocó
document.addEventListener('pointerdown', ev => {
  const b = ev.target.closest('button, .chip, .bottomnav a, [role=button]'); if (!b || b.disabled) return;
  b.classList.remove('tap'); void b.offsetWidth; b.classList.add('tap');
  b.addEventListener('animationend', () => b.classList.remove('tap'), {once: true});
  if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) {}
}, true);
// evita el doble toque en botones principales (Cobrar, Guardar, Apartar…): ignora un segundo toque en menos de 0.8 s
document.addEventListener('click', ev => {
  const b = ev.target.closest('.btn.main, #apartar, #dlgOk'); if (!b) return;
  const now = Date.now();
  if (b._t && now - b._t < 800) { ev.stopImmediatePropagation(); ev.preventDefault(); return; }
  b._t = now;
}, true);
$('dlgNo').onclick = () => { $('dlg').classList.remove('on'); dlgCb = null; const f = dlgNoCb; dlgNoCb = null; if (f) f(); };
let tt; function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2800); }

/* =========================================================== VENDER */
/* Piezas apartadas: no se venden (ni salen en un cambio) mientras su apartado siga abierto.
   Primero hay que cancelarlo, darlo por vencido o liquidarlo; si quedan piezas libres del mismo SKU, esas sí se venden. */
const pzDe = (lista, sku) => lista.filter(l => l.sku === sku).reduce((a, l) => a + l.pz, 0);
function bloqueo(sku, pz) {
  const p = index.get(sku); if (!p || !p.apart) return null;
  const libres = Math.max(0, p.exist - p.apart);
  return pz > libres ? {p, libres, aps: apart.filter(a => a.estado === 'Abierto' && a.items.some(i => i.sku === sku))} : null;
}
const bloqueoDe = lista => { for (const sku of new Set(lista.map(l => l.sku))) { const b = bloqueo(sku, pzDe(lista, sku)); if (b) return b; } return null; };
function avisaBloqueo(b) {
  const uno = b.aps.length === 1;
  ask('Pieza apartada', `<p><b>${esc(b.p.sku)}</b> · ${esc(label(b.p))}${b.p.talla ? ' · ' + esc(b.p.talla) : ''}</p>
    <p>${b.libres ? `Solo ${b.libres === 1 ? 'queda 1 pieza libre' : 'quedan ' + b.libres + ' piezas libres'}; lo demás está apartado.` : 'No hay piezas libres: está apartada.'}</p>
    <ul style="margin:0 0 12px;padding-left:20px">${b.aps.map(a => `<li>${esc(a.cliente)} · ${esc(a.folio)} · vence ${fmtF(a.vence)}</li>`).join('')}</ul>
    <p>Para venderla, primero cancela ${uno ? 'el apartado' : 'uno de los apartados'} o dalo por vencido en Apartados.</p>`,
    () => { apF.est = 'Abierto'; apF.q = uno ? b.aps[0].folio : ''; vmode = 'apart'; go('vender'); }, uno ? 'Ver apartado' : 'Ver apartados');
}
function cartAdd(sku, fromCam) {
  sku = String(sku || '').trim().toUpperCase(); if (!sku) return;
  const p = index.get(sku);
  const ex = cart.find(l => l.sku === sku && !l.unk);
  if (p) {
    const bq = bloqueo(sku, pzDe(cart, sku) + 1); if (bq) return avisaBloqueo(bq);
    if (ex) ex.pz++; else cart.push({sku, d: label(p), talla: p.talla || '', precio: p.precio, lista: p.precio, pz: 1, dsc: 0, consig: p.consig || ''});
    const left = p.exist - (p.apart || 0) - cart.filter(l => l.sku === sku).reduce((a, l) => a + l.pz, 0);
    if (navigator.vibrate) navigator.vibrate(60);
    toast((fromCam ? 'Escaneado ' : 'Agregado ') + sku + (left < 0 ? ' · sin existencia registrada' : ''));
  } else {
    ask('SKU no está en el catálogo', `<p>No encuentro <b>${esc(sku)}</b> en este teléfono. Puede ser un producto que aún no se descarga. Puedes venderlo igual escribiendo el precio:</p><label for="unkP">Precio ($)</label><input id="unkP" type="number" inputmode="decimal"><label for="unkD" style="margin-top:8px">Qué es (opcional)</label><input id="unkD">`,
      () => { const pr = +$('unkP').value; if (!(pr > 0)) { toast('Escribe el precio'); return false; } cart.push({sku, d: $('unkD').value.trim() || 'Producto no encontrado', talla: '', precio: pr, lista: pr, pz: 1, dsc: 0, unk: true}); saveCart(); drawVenta(); }, 'Agregar');
    setTimeout(() => $('unkP') && $('unkP').focus(), 50);
    return;
  }
  saveCart(); drawVenta();
}
function saveCart() { put('cart', cart); }
function drawVender() {
  document.querySelectorAll('[data-vmode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.vmode === vmode));
  const n = apart.filter(a => a.estado === 'Abierto').length; $('apN').textContent = n ? '(' + n + ')' : '';
  $('vVender').hidden = vmode !== 'vender'; $('vApart').hidden = vmode !== 'apart'; $('vCambio').hidden = vmode !== 'cambio';
  if (vmode !== 'vender' && camMode === 'vender') stopCam();
  if (vmode === 'apart') drawApart(); else if (vmode === 'cambio') drawCambio(); else drawVenta();
}
const lineTotal = l => l.pz * l.precio - (l.dsc || 0);
function drawVenta() {
  const lines = cart.map((l, i) => {
    const p = index.get(l.sku);
    const left = p ? p.exist - (p.apart || 0) - cart.filter(x => x.sku === l.sku).reduce((a, x) => a + x.pz, 0) : null;
    return `<li><div><div class="t">${esc(l.d)}</div><div class="s">${esc(l.sku)}${l.talla ? ' · ' + esc(l.talla) : ''}${l.consig ? ' · consigna ' + esc(l.consig) : ''}</div>
      ${left !== null && left < 0 ? `<div class="warnline">${p.apart ? 'No se puede vender, está apartada: ' + esc(p.apartF) : 'Sin existencia registrada en el sistema'}</div>` : ''}${l.unk ? '<div class="warnline">No está en el catálogo</div>' : ''}</div>
      <div class="amt">${money(lineTotal(l))}</div>
      <div class="ctl"><div class="stepper"><button type="button" class="btn" data-q="${i}" data-d="-1" aria-label="Menos">−</button><input value="${l.pz}" data-pz="${i}" inputmode="numeric" aria-label="Piezas" style="width:52px"><button type="button" class="btn" data-q="${i}" data-d="1" aria-label="Más">+</button></div>
      <div><label for="pr${i}">Precio c/u</label><input id="pr${i}" data-pr="${i}" type="number" inputmode="decimal" value="${l.precio}"></div>
      <div><label for="ds${i}">Descuento $</label><input id="ds${i}" data-ds="${i}" type="number" inputmode="decimal" value="${l.dsc || ''}" placeholder="0"></div>
      <button type="button" class="btn ghost small" data-rm="${i}">Quitar</button></div></li>`;
  }).join('');
  $('cart').innerHTML = lines || '<li class="empty">Escanea una etiqueta o escribe el SKU para empezar.</li>';
  const tot = cart.reduce((a, l) => a + lineTotal(l), 0);
  $('cartTotal').textContent = money(tot);
  const vs = (cat.vendedoras && cat.vendedoras.length ? cat.vendedoras : ['Vendedora 1']);
  if (!$('vend').options.length || $('vend').dataset.k !== vs.join('|')) { $('vend').innerHTML = vs.map(v => `<option>${esc(v)}</option>`).join(''); $('vend').dataset.k = vs.join('|'); }
  $('vend').value = vs.includes(cfg.vend) ? cfg.vend : vs[0];
  $('pago').innerHTML = PAGO_V.map(p => `<button type="button" class="chip" data-pago="${p}" aria-pressed="${p === pago}">${p}</button>`).join('');
  const paid = +$('paid').value;
  $('change').textContent = paid > 0 && tot > 0 ? (paid >= tot ? 'Cambio: ' + money(paid - tot) : 'Falta: ' + money(tot - paid)) : '';
  $('cobrar').disabled = !cart.length; $('apartar').disabled = !cart.length;
  $('cobrar').textContent = cart.length ? 'Cobrar ' + money(tot) : 'Cobrar';
  // hoy
  const t = today(), hoy = ventas.filter(v => v.Fecha === t);
  const tickets = new Map();
  for (const v of hoy) { const k = v.Ticket; const x = tickets.get(k) || {n: 0, pz: 0, tot: 0, pago: v['Forma de pago'], sent: true, rows: []}; x.pz += v.Piezas; x.tot += v.Piezas * v['Precio cobrado'] - (v.Descuento || 0); x.sent = x.sent && v.sent; x.rows.push(v); tickets.set(k, x); }
  const total = [...tickets.values()].reduce((a, x) => a + x.tot, 0);
  const porPago = PAGO.map(p => [p, [...tickets.values()].filter(x => x.pago === p).reduce((a, x) => a + x.tot, 0)]).filter(x => x[1]);
  $('hoyFigs').innerHTML = [['Vendido hoy', money(total)], ['Tickets', tickets.size], ['Piezas', hoy.reduce((a, v) => a + v.Piezas, 0)], ...porPago.map(([p, v]) => [p, money(v)])]
    .map(([a, b]) => `<div><b>${esc(b)}</b><span>${esc(a)}</span></div>`).join('');
  $('hoyList').innerHTML = [...tickets.entries()].reverse().map(([k, x]) => `<li><div><div class="t">${esc(k.split('-').slice(-1)[0])} · ${money(x.tot)}</div><div class="s">${x.pz} pz · ${esc(x.pago)} · ${esc(x.rows.map(r => r.SKU).join(', '))}</div></div>
    <div class="n">${x.sent ? '<span class="badge ok">Enviado</span>' : '<span class="badge wait">Pendiente</span>'}</div>
    ${x.sent ? '' : `<div class="ops"><button type="button" class="btn small ghost" data-cancel="${esc(k)}">Cancelar ticket</button></div>`}</li>`).join('') || '<li class="empty">Todavía no hay ventas hoy.</li>';
}
const devCode = () => ((cfg.device || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || cfg.devId).toUpperCase();
function newTicket(pre = 'T') {
  const t = today();
  if (st.seqDay !== t) { st.seqDay = t; st.seq = 0; }
  st.seq++; put('st', st);
  return `${pre}-${devCode()}-${t.replace(/-/g, '').slice(2)}-${String(st.seq).padStart(3, '0')}`;
}
function cobrar() {
  if (!cart.length) return;
  const bq = bloqueoDe(cart); if (bq) { setTimeout(() => avisaBloqueo(bq), 0); return; } // pudo llegar un apartado de otro teléfono
  const t = today();
  const ticket = newTicket();
  const vend = $('vend').value; cfg.vend = vend; put('cfg', cfg);
  const rows = cart.map(l => ({ID: uid(), Ticket: ticket, Fecha: t, SKU: l.sku, Piezas: l.pz, 'Precio cobrado': l.precio, Descuento: l.dsc || '', 'Devolución': '',
    Vendedora: vend, 'Forma de pago': pago, Notas: l.unk ? 'No estaba en catálogo: ' + l.d : (l.precio !== l.lista ? 'Precio lista ' + l.lista : ''), Dispositivo: cfg.device || ''}));
  const hora = new Date().toTimeString().slice(0, 5);
  rows.forEach(r => { ventas.push({...r, sent: false, hora}); out.push({kind: 'ventas', row: r}); });
  const tot = cart.reduce((a, l) => a + lineTotal(l), 0);
  cart = []; $('paid').value = '';
  put('ventas', ventas); put('out', out); saveCart(); rebuildIndex();
  toast('Venta ' + ticket.split('-').slice(-1)[0] + ' por ' + money(tot) + ' guardada');
  drawNav(); drawVenta(); sync();
}
$('cobrar').onclick = () => {
  const bq = bloqueoDe(cart); if (bq) return avisaBloqueo(bq);
  const tot = cart.reduce((a, l) => a + lineTotal(l), 0);
  ask('¿Cobrar ' + money(tot) + '?', `<p>${cart.length} producto(s) · ${esc(pago)} · ${esc($('vend').value)}</p>`, () => { cobrar(); }, 'Cobrar');
};
$('vaciar').onclick = () => { if (!cart.length) return toast('El ticket ya está vacío'); cart = []; $('paid').value = ''; saveCart(); drawVenta(); toast('Ticket vaciado'); };
$('paid').addEventListener('input', drawVenta);
$('vend').addEventListener('change', e => { cfg.vend = e.target.value; put('cfg', cfg); });
$('skuAdd').onclick = () => {
  const v = $('skuIn').value.trim().toUpperCase(); if (!v) return;
  const r = search(v);
  if (index.has(v)) cartAdd(v);
  else if (r.length === 1) cartAdd(r[0].sku);
  else if (r.length > 1) { suggest(v, $('sugg'), 'sel'); return toast('Hay varios; elige uno de la lista'); }
  else cartAdd(v);
  $('skuIn').value = ''; $('sugg').hidden = true;
};
$('skuIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('skuAdd').click(); } });
$('skuIn').addEventListener('input', e => suggest(e.target.value, $('sugg'), 'sel'));
function suggest(q, el, attr) {
  const r = search(q);
  el.hidden = !r.length;
  el.innerHTML = r.map(p => `<li><button type="button" data-${attr}="${esc(p.sku)}"><span><b>${esc(p.sku)}</b> ${esc(label(p))}${p.talla ? ' · ' + esc(p.talla) : ''}</span><span>${money(p.precio)} · ${p.exist} pz</span></button></li>`).join('');
}
// cámara
let cam = null, camMode = null, lastCode = '', lastAt = 0;
const CAMS = {vender: {reader: 'reader', box: 'scanBox', btn: 'camBtn', txt: 'Escanear con cámara', on: c => cartAdd(c, true)},
  res: {reader: 'reader2', box: 'rsScanBox', btn: 'rsCam', txt: 'Escanear', on: c => rsScan(c)},
  cbR: {reader: 'reader3', box: 'cbScanBox', btn: 'cbCamR', txt: 'Escanear la que regresa', on: c => { stopCam(); $('cbQ').value = c; cbBuscar(c); }},
  cbN: {reader: 'reader3', box: 'cbScanBox', btn: 'cbCamN', txt: 'Escanear la nueva', on: c => cbAddNew(c, true)}};
async function startCam(m = 'vender') {
  if (!window.Html5Qrcode) { toast('El lector no cargó. Abre la app con internet una vez.'); return; }
  if (cam) await stopCam();
  const C = CAMS[m]; camMode = m;
  $(C.box).hidden = false; $(C.btn).textContent = 'Detener cámara';
  try {
    const F = window.Html5QrcodeSupportedFormats;
    cam = new Html5Qrcode(C.reader, {formatsToSupport: [F.CODE_128, F.CODE_39, F.EAN_13, F.QR_CODE], verbose: false});
    await cam.start({facingMode: 'environment'}, {fps: 12, qrbox: (w, h) => ({width: Math.min(w * 0.9, 340), height: Math.min(h * 0.45, 140)})},
      code => { const now = Date.now(); if (code === lastCode && now - lastAt < 2500) return; lastCode = code; lastAt = now; C.on(code); }, () => {});
  } catch (e) { await stopCam(); avisaCamara(String((e && (e.name + ' ' + e.message)) || e) + ' ' + e, m); }
}
/* Explica en español por qué no abrió la cámara y qué hacer */
function avisaCamara(err, m) {
  const ios = /iphone|ipad/i.test(navigator.userAgent), otra = () => { setTimeout(() => startCam(m), 0); };
  if (/NotAllowed|Permission|denied/i.test(err)) return ask('Falta el permiso de la cámara', `<p>Toca <b>Intentar de nuevo</b> y, cuando el teléfono pregunte, elige <b>Permitir</b>.</p>
    <p class="hint">${ios ? 'Si ya no pregunta: cierra la app por completo y ábrela otra vez. Si sigue igual, en el iPhone entra a Ajustes → Apps → Safari → Cámara y elige Preguntar o Permitir.' : 'Si ya no pregunta: en el navegador, abre los permisos de este sitio y permite la cámara.'}</p>
    <p class="hint">Mientras tanto puedes escribir el SKU de la etiqueta.</p>`, otra, 'Intentar de nuevo');
  if (/NotFound|Overconstrained|DevicesNotFound/i.test(err)) return ask('No encontré una cámara', '<p>Este equipo no tiene una cámara disponible. Escribe el SKU de la etiqueta.</p>', () => {}, 'Entendido');
  ask('No se pudo abrir la cámara', '<p>Puede que otra app la esté usando. Ciérrala e inténtalo de nuevo, o escribe el SKU de la etiqueta.</p>', otra, 'Intentar de nuevo');
}
async function stopCam() {
  if (cam) { try { await cam.stop(); cam.clear(); } catch (e) {} cam = null; }
  camMode = null; for (const C of Object.values(CAMS)) { $(C.box).hidden = true; $(C.btn).textContent = C.txt; }
}
$('camBtn').onclick = () => camMode === 'vender' ? stopCam() : startCam('vender');
$('csvHoy').onclick = () => {
  const t = today(), hoy = ventas.filter(v => v.Fecha === t);
  if (!hoy.length) return toast('No hay ventas hoy');
  saveCsv(`ventas_${(cfg.device || 'app').replace(/\s+/g, '_')}_${t}.csv`, VENTA_COLS, hoy);
};


/* =========================================================== CAMBIO DE MERCANCÍA
   Reglas: no se devuelve dinero; plazo de 7 días (fuera de plazo o sin ticket requiere quién autorizó);
   la comisión original no se quita y el ticket de cambio (C-…) no genera comisión.
   Se registra un ticket C-… con las piezas que regresan en negativo y las nuevas en positivo:
   el total del ticket es la diferencia que paga el cliente. Si lo nuevo cuesta menos, la diferencia se queda en la tienda. */
let cb = get('cambio', {ret: [], nue: [], forma: 'Efectivo', found: []});
const cbSaveSt = () => put('cambio', cb);
const diasDesde = f => -diasA(f);
async function cbBuscar(q) {
  q = String(q || '').trim().toUpperCase(); if (!q) return;
  $('cbMsg').textContent = 'Buscando…';
  // [ticket, fecha, sku, piezas, precio pagado c/u, vendedora, forma, descripción, ya cambiadas]
  const loc = ventas.filter(v => v.Piezas > 0 && (String(v.SKU).toUpperCase() === q || String(v.Ticket).toUpperCase() === q))
    .map(v => [v.Ticket, v.Fecha, String(v.SKU).toUpperCase(), v.Piezas, Math.round((+v['Precio cobrado'] - (+v.Descuento || 0) / v.Piezas) * 100) / 100, v.Vendedora, v['Forma de pago'], '', 0]);
  let srv = [], err = '';
  if (cfg.url && navigator.onLine) {
    try { const j = await (await fetch(cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'accion=venta&q=' + encodeURIComponent(q) + '&token=' + encodeURIComponent(cfg.token))).json(); if (j.ok) srv = j.ventas || []; else err = j.error || ''; }
    catch (e) { err = 'no se pudo consultar la hoja'; }
  } else err = 'sin internet: solo busco en las ventas de este teléfono';
  const m = new Map(); for (const r of [...loc, ...srv]) m.set(r[0] + '|' + r[2], r);
  cb.found = [...m.values()].sort((a, b) => String(b[1]).localeCompare(String(a[1])));
  cb.q = q; cbSaveSt();
  $('cbMsg').textContent = cb.found.length ? (err ? 'Ojo: ' + err + '.' : '') : `No encontré ventas de ${q}${err ? ' (' + err + ')' : ''}.`;
  drawCambio();
}
function cbPick(i) {
  const r = cb.found[i]; if (!r) return;
  const p = index.get(r[2]) || {};
  const ya = cb.ret.filter(x => x.ticket === r[0] && x.sku === r[2]).reduce((a, x) => a + x.pz, 0);
  const max = r[3] - r[8] - ya;
  if (max <= 0) return toast('Esas piezas ya se cambiaron');
  const ex = cb.ret.find(x => x.ticket === r[0] && x.sku === r[2]);
  if (ex) ex.pz++; else cb.ret.push({sku: r[2], d: p.sku ? label(p) : (r[7] || r[2]), talla: p.talla || '', pz: 1, max: r[3] - r[8], precio: r[4], ticket: r[0], fecha: r[1], vend: r[5], consig: p.consig || ''});
  cb.found = []; cb.q = ''; $('cbQ').value = ''; $('cbMsg').textContent = ''; cbSaveSt(); drawCambio();
}
function cbSinTicket() {
  const q = cb.q || '', p = index.get(q);
  if (!p) return toast('Ese SKU no está en el catálogo');
  cb.ret.push({sku: p.sku, d: label(p), talla: p.talla || '', pz: 1, max: 99, precio: +p.precio, ticket: '', fecha: '', vend: '', consig: p.consig || '', sinTicket: true});
  cb.found = []; cb.q = ''; $('cbQ').value = ''; $('cbMsg').textContent = ''; cbSaveSt(); drawCambio();
}
function cbAddNew(sku, fromCam) {
  sku = String(sku || '').trim().toUpperCase(); if (!sku) return;
  const p = index.get(sku);
  if (!p) return toast('No encuentro ' + sku + ' en el catálogo');
  const bq = bloqueo(sku, pzDe(cb.nue, sku) + 1); if (bq) return avisaBloqueo(bq);
  const ex = cb.nue.find(l => l.sku === sku);
  if (ex) ex.pz++; else cb.nue.push({sku, d: label(p), talla: p.talla || '', precio: p.precio, lista: p.precio, pz: 1, dsc: 0, consig: p.consig || ''});
  if (navigator.vibrate) navigator.vibrate(60);
  const left = p.exist - (p.apart || 0) - cb.nue.filter(l => l.sku === sku).reduce((a, l) => a + l.pz, 0);
  toast((fromCam ? 'Escaneado ' : 'Agregado ') + sku + (left < 0 ? ' · sin existencia registrada' : ''));
  $('cbNew').value = ''; cbSaveSt(); drawCambio();
}
function cbCalc() {
  const A = Math.round(cb.ret.reduce((a, l) => a + l.pz * l.precio, 0) * 100) / 100;
  const B = Math.round(cb.nue.reduce((a, l) => a + lineTotal(l), 0) * 100) / 100;
  const fuera = cb.ret.filter(l => l.sinTicket || (l.fecha && diasDesde(l.fecha) > PLAZO_CAMBIO));
  return {A, B, dif: Math.round((B - A) * 100) / 100, fuera};
}
function drawCambio() {
  const vs = cat.vendedoras && cat.vendedoras.length ? cat.vendedoras : ['Vendedora 1'];
  if ($('cbVend').dataset.k !== vs.join('|')) { $('cbVend').innerHTML = vs.map(v => `<option>${esc(v)}</option>`).join(''); $('cbVend').dataset.k = vs.join('|'); }
  $('cbVend').value = vs.includes(cfg.vend) ? cfg.vend : vs[0];
  $('cbFound').innerHTML = cb.found.map((r, i) => {
    const d = r[1] ? diasDesde(r[1]) : null, libres = r[3] - r[8];
    return `<li><div><div class="t">${esc(tnum(r[0]) ? r[0] : 'Sin ticket')} · ${esc(r[2])}</div><div class="s">${r[1] ? esc(fmtF(r[1])) + ' · hace ' + d + ' día(s)' : ''} · ${esc(r[5] || 'sin vendedora')} · ${r[3]} pz a ${money(r[4])} c/u${r[8] ? ' · ya cambiadas ' + r[8] : ''}</div>
      ${d !== null && d > PLAZO_CAMBIO ? `<div class="warnline">Fuera de plazo (${PLAZO_CAMBIO} días)</div>` : ''}</div>
      <div class="n">${libres > 0 ? `<button type="button" class="btn small main" data-cbpick="${i}">Regresa esta</button>` : '<span class="badge">Ya se cambió</span>'}</div></li>`;
  }).join('') + (cb.q && !cb.found.length && index.has(cb.q) ? `<li><div><div class="t">${esc(cb.q)} · ${esc(label(index.get(cb.q)))}</div><div class="s">Sin ticket: se toma el precio de lista ${money(index.get(cb.q).precio)} y necesita autorización.</div></div><div class="n"><button type="button" class="btn small" data-cbsin="1">Registrar sin ticket</button></div></li>` : '');
  $('cbRet').innerHTML = cb.ret.map((l, i) => `<li><div><div class="t">↩ ${esc(l.d)}</div><div class="s">${esc(l.sku)}${l.talla ? ' · ' + esc(l.talla) : ''} · ${l.sinTicket ? 'sin ticket' : esc(l.ticket) + ' · ' + esc(fmtF(l.fecha)) + ' · ' + esc(l.vend || '')}</div></div>
    <div class="amt">− ${money(l.pz * l.precio)}</div>
    <div class="ctl"><div class="stepper"><button type="button" class="btn" data-cbrq="${i}" data-d="-1" aria-label="Menos">−</button><input value="${l.pz}" readonly aria-label="Piezas" style="width:52px"><button type="button" class="btn" data-cbrq="${i}" data-d="1" aria-label="Más">+</button></div>
    <span class="mut">${money(l.precio)} c/u pagado</span><button type="button" class="btn ghost small" data-cbrrm="${i}">Quitar</button></div></li>`).join('') || (cb.found.length ? '' : '<li class="empty">Escanea la etiqueta de la pieza que regresa o escribe el número de ticket.</li>');
  $('cbNue').innerHTML = cb.nue.map((l, i) => `<li><div><div class="t">${esc(l.d)}</div><div class="s">${esc(l.sku)}${l.talla ? ' · ' + esc(l.talla) : ''}${l.consig ? ' · consigna ' + esc(l.consig) : ''}</div></div>
    <div class="amt">${money(lineTotal(l))}</div>
    <div class="ctl"><div class="stepper"><button type="button" class="btn" data-cbnq="${i}" data-d="-1" aria-label="Menos">−</button><input value="${l.pz}" readonly aria-label="Piezas" style="width:52px"><button type="button" class="btn" data-cbnq="${i}" data-d="1" aria-label="Más">+</button></div>
    <div><label for="cbp${i}">Precio c/u</label><input id="cbp${i}" data-cbpr="${i}" type="number" inputmode="decimal" value="${l.precio}"></div>
    <button type="button" class="btn ghost small" data-cbnrm="${i}">Quitar</button></div></li>`).join('') || '<li class="empty">Agrega la pieza que se lleva a cambio.</li>';
  const c = cbCalc();
  $('cbSum').innerHTML = `<div class="cbsum"><span>Regresa</span><b>${money(c.A)}</b><span>Se lleva</span><b>${money(c.B)}</b>
    <span class="big">${c.dif > 0 ? 'Paga el cliente' : c.dif < 0 ? 'Diferencia' : 'Diferencia'}</span><b class="big">${money(Math.abs(c.dif))}</b></div>
    ${c.dif < 0 && cb.nue.length ? `<div class="cbnote">Lo nuevo cuesta ${money(-c.dif)} menos. No se devuelve dinero: esa diferencia se queda en la tienda. Si prefiere, puede agregar otra pieza.</div>` : ''}
    ${c.fuera.length ? `<div class="cbnote">${c.fuera.some(l => l.sinTicket) ? 'Hay piezas sin ticket. ' : ''}${c.fuera.some(l => !l.sinTicket) ? `Hay piezas de hace más de ${PLAZO_CAMBIO} días. ` : ''}Solo con autorización.</div>` : ''}`;
  $('cbFormaBox').hidden = !(c.dif > 0);
  if (c.dif > 0) $('cbForma').innerHTML = PAGO_V.map(p => `<button type="button" class="chip" data-cbforma="${p}" aria-pressed="${p === cb.forma}">${p}</button>`).join('');
  $('cbAutBox').hidden = !c.fuera.length;
  $('cbSave').disabled = !cb.ret.length || !cb.nue.length;
  $('cbSave').textContent = !cb.ret.length || !cb.nue.length ? 'Registrar cambio' : c.dif > 0 ? 'Registrar cambio y cobrar ' + money(c.dif) : 'Registrar cambio';
}
function cbGuardar() {
  const c = cbCalc(), aut = $('cbAut').value.trim(), mot = $('cbMot').value, vend = $('cbVend').value;
  const e = !cb.ret.length ? 'Falta la pieza que regresa.' : !cb.nue.length ? 'Falta la pieza que se lleva.' : c.fuera.length && !aut ? 'Escribe quién autorizó el cambio.' : '';
  $('cbErr').textContent = e; if (e) return;
  const bq = bloqueoDe(cb.nue); if (bq) return avisaBloqueo(bq);
  ask('¿Registrar el cambio?', `<p>Regresa ${money(c.A)} · se lleva ${money(c.B)}.</p><p><b>${c.dif > 0 ? 'Cobrar ' + money(c.dif) + ' en ' + esc(cb.forma) : c.dif < 0 ? 'No se devuelve dinero (' + money(-c.dif) + ' quedan en la tienda)' : 'Sin diferencia'}</b></p>`, () => {
    const bq2 = bloqueoDe(cb.nue); if (bq2) { setTimeout(() => avisaBloqueo(bq2), 0); return; }
    const t = today(), ticket = newTicket('C'), hora = new Date().toTimeString().slice(0, 5);
    const forma = c.dif > 0 ? cb.forma : 'Cambio';
    cfg.vend = vend; put('cfg', cfg);
    const origen = [...new Set(cb.ret.map(l => l.ticket || '(sin ticket)'))].join(', ');
    const extra = (aut ? ' · autorizó ' + aut : '') + (c.dif < 0 ? ' · diferencia a favor de la tienda ' + money(-c.dif) : '');
    // si lo nuevo cuesta menos, se reduce el valor que se reconoce de lo que regresa (así el ticket queda en $0)
    let falta = c.dif < 0 ? -c.dif : 0;
    const rows = [];
    cb.ret.forEach((l, i) => {
      let unit = l.precio;
      if (falta > 0) {
        const share = i === cb.ret.length - 1 ? falta : Math.round((-c.dif) * (l.pz * l.precio / c.A) * 100) / 100;
        const red = Math.min(share, falta, l.pz * l.precio); unit = Math.round((l.precio - red / l.pz) * 10000) / 10000; falta = Math.round((falta - red) * 100) / 100;
      }
      rows.push({ID: uid(), Ticket: ticket, Fecha: t, SKU: l.sku, Piezas: -l.pz, 'Precio cobrado': unit, Descuento: '', 'Devolución': '', Vendedora: vend, 'Forma de pago': forma,
        Notas: `Cambio de ${l.ticket || '(sin ticket)'} · regresa · ${mot}${extra}`, Dispositivo: cfg.device || ''});
    });
    cb.nue.forEach(l => rows.push({ID: uid(), Ticket: ticket, Fecha: t, SKU: l.sku, Piezas: l.pz, 'Precio cobrado': l.precio, Descuento: l.dsc || '', 'Devolución': '', Vendedora: vend, 'Forma de pago': forma,
      Notas: `Cambio de ${origen} · se lleva`, Dispositivo: cfg.device || ''}));
    rows.forEach(r => { ventas.push({...r, sent: false, hora}); out.push({kind: 'ventas', row: r}); });
    cb = {ret: [], nue: [], forma: 'Efectivo', found: [], q: ''}; $('cbAut').value = '';
    put('ventas', ventas); put('out', out); cbSaveSt(); rebuildIndex(); drawNav(); drawVender(); sync();
    toast('Cambio ' + tnum(ticket) + ' registrado' + (c.dif > 0 ? ' · cobrar ' + money(c.dif) : ''));
  }, 'Registrar');
}
$('cbBuscar').onclick = () => busy($('cbBuscar'), 'Buscando…', () => cbBuscar($('cbQ').value));
$('cbQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); cbBuscar(e.target.value); } });
$('cbNewAdd').onclick = () => cbAddNew($('cbNew').value);
$('cbNew').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); cbAddNew(e.target.value); } });
$('cbCamR').onclick = () => camMode === 'cbR' ? stopCam() : startCam('cbR');
$('cbCamN').onclick = () => camMode === 'cbN' ? stopCam() : startCam('cbN');
$('cbSave').onclick = cbGuardar;
$('cbClear').onclick = () => { cb = {ret: [], nue: [], forma: 'Efectivo', found: [], q: ''}; $('cbMsg').textContent = ''; $('cbErr').textContent = ''; cbSaveSt(); drawCambio(); };
$('cbVend').addEventListener('change', e => { cfg.vend = e.target.value; put('cfg', cfg); });

/* =========================================================== APARTADOS
   Reglas: plazo de 30 días naturales, sin anticipo mínimo. Las piezas quedan reservadas (no se venden).
   Abono: dinero que entra. Al pagar todo → se registra la VENTA ese día (forma "Apartado"), con comisión para quien liquida.
   Cancelar: se le devuelve lo abonado. Vencido: la tienda se queda con lo abonado (Retenido). En ambos casos las piezas vuelven. */
const apF = {q: '', est: 'Abierto'};
const addDays = (f, n) => { const d = new Date(f + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const diasA = f => Math.round((new Date(f + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5);
const telOk = t => String(t || '').replace(/\D/g, '');
function apPagado(a) {
  let p = a.srvPag || 0;
  for (const b of a.abonos) {
    if (b.sent && b.sentAt && b.sentAt <= (a.srvAt || 0)) continue; // ya viene incluido en lo que dice la hoja
    if (b.Tipo === 'Anticipo' || b.Tipo === 'Abono') p += +b.Monto; else if (b.Tipo === 'Devolución') p -= +b.Monto;
  }
  return Math.round(p * 100) / 100;
}
const apSaldo = a => Math.max(0, Math.round((a.total - apPagado(a)) * 100) / 100);
const apDet = items => items.map(i => `${i.sku} x${i.pz} @${i.precio}${i.dsc ? ' -' + i.dsc : ''}`).join('; ');
function apParse(s) {
  return String(s || '').split(';').map(x => x.trim()).filter(Boolean).map(x => {
    const m = /^(\S+) x(\d+) @([\d.]+)(?: -([\d.]+))?$/.exec(x) || [];
    const p = index.get(m[1]) || {};
    return {sku: m[1] || x, pz: +m[2] || 1, precio: +m[3] || 0, lista: +m[3] || 0, dsc: +m[4] || 0, d: p.sku ? label(p) : (m[1] || x), talla: p.talla || '', consig: p.consig || ''};
  });
}
function apRow(a) {
  return {ID: a.id, Folio: a.folio, Fecha: a.fecha, Cliente: a.cliente, 'Teléfono': a.tel, Vence: a.vence, Detalle: apDet(a.items), Total: a.total,
    Vendedora: a.vend, Estado: a.estado, 'Fecha cierre': a.cierre || '', Ticket: a.ticket || '', Dispositivo: a.dev || cfg.device || '', Rev: a.rev};
}
function apPush(a) { a.rev = Date.now(); out.push({kind: 'apartados', row: apRow(a)}); }
function apMov(a, tipo, monto, forma, vend) {
  const r = {ID: uid(), Apartado: a.id, Folio: a.folio, Fecha: today(), Tipo: tipo, Monto: Math.round(monto * 100) / 100, 'Forma de pago': forma || '', Vendedora: vend || cfg.vend || '', Dispositivo: cfg.device || ''};
  a.abonos.push({...r, hora: new Date().toTimeString().slice(0, 5), sent: false});
  out.push({kind: 'abonos', row: r});
}
function apSave() { put('apart', apart); put('out', out); rebuildIndex(); drawNav(); drawView(); sync(); }
const vendSel = (id, val) => { const vs = cat.vendedoras && cat.vendedoras.length ? cat.vendedoras : ['Vendedora 1']; return `<select id="${id}">${vs.map(v => `<option${v === val ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`; };
const formaSel = id => `<select id="${id}">${PAGO_V.map(p => `<option>${p}</option>`).join('')}</select>`;
function apTexto(a, extra) {
  const pag = apPagado(a), sal = apSaldo(a);
  const L = [`*${cfg.shop || 'La Esquinita de la Moda'}*`, `Apartado ${a.folio}`, `Cliente: ${a.cliente}`, `Fecha: ${fmtF(a.fecha)} · Vence: ${fmtF(a.vence)}`, '',
    ...a.items.map(i => `• ${apNom(i)}${i.talla ? ' ' + i.talla : ''} x${i.pz} ${money(i.pz * i.precio - (i.dsc || 0))}`), '',
    `Total: ${money(a.total)}`, `Abonado: ${money(pag)}`, `*Saldo: ${money(sal)}*`];
  if (extra) L.push('', extra);
  if (a.estado === 'Abierto') L.push('', `Tienes hasta el ${fmtF(a.vence)} para liquidar. Si cancelas antes, te devolvemos lo abonado; si vence sin liquidar, lo abonado se queda en la tienda.`);
  return L.join('\n');
}
const waLink = (tel, txt) => (telOk(tel).length === 10 ? 'https://wa.me/52' + telOk(tel) : 'https://wa.me/') + '?text=' + encodeURIComponent(txt);

function apartar() {
  if (!cart.length) return;
  const bq = bloqueoDe(cart); if (bq) return avisaBloqueo(bq);
  const tot = cart.reduce((a, l) => a + lineTotal(l), 0);
  ask('Apartar ' + money(tot), `<p>${cart.length} producto(s). Las piezas quedan reservadas hasta que se liquide, se cancele o venza.</p>
    <label for="apCli">Nombre del cliente</label><input id="apCli" autocomplete="off">
    <label for="apTel" style="margin-top:8px">WhatsApp del cliente (10 dígitos)</label><input id="apTel" type="tel" inputmode="numeric" autocomplete="off">
    <div class="row" style="margin-top:8px"><div><label for="apAnt">Anticipo ($)</label><input id="apAnt" type="number" inputmode="decimal" placeholder="0"></div><div><label for="apAntF">Forma</label>${formaSel('apAntF')}</div></div>
    <div class="row" style="margin-top:8px"><div><label for="apVen">Vence</label><input id="apVen" type="date" value="${addDays(today(), PLAZO_APARTADO)}"></div><div><label for="apVend">Vendedora</label>${vendSel('apVend', $('vend').value)}</div></div>
    <p class="err" id="apErr" style="margin-top:8px"></p>`, () => {
    const cli = $('apCli').value.trim(), tel = telOk($('apTel').value), ant = +$('apAnt').value || 0, ven = $('apVen').value || addDays(today(), PLAZO_APARTADO);
    const e = !cli ? 'Escribe el nombre del cliente.' : tel && tel.length !== 10 ? 'El teléfono debe tener 10 dígitos.' : ant < 0 ? 'El anticipo no puede ser negativo.' : ant > tot ? 'El anticipo es mayor que el total.' : '';
    if (e) { $('apErr').textContent = e; return false; }
    const bq2 = bloqueoDe(cart); if (bq2) { setTimeout(() => avisaBloqueo(bq2), 0); return; }
    const t = today();
    if (st.aDay !== t) { st.aDay = t; st.aseq = 0; }
    st.aseq = (st.aseq || 0) + 1; put('st', st);
    const vend = $('apVend').value; cfg.vend = vend; put('cfg', cfg);
    const a = {id: uid(), folio: `A-${devCode()}-${t.replace(/-/g, '').slice(2)}-${String(st.aseq).padStart(2, '0')}`, fecha: t, cliente: cli, tel, vence: ven, vend,
      items: cart.map(l => ({sku: l.sku, d: l.d, talla: l.talla, precio: l.precio, lista: l.lista, pz: l.pz, dsc: l.dsc || 0, consig: l.consig || '', unk: !!l.unk})),
      total: Math.round(tot * 100) / 100, estado: 'Abierto', abonos: [], dev: cfg.device || ''};
    apart.push(a); apPush(a);
    if (ant > 0) apMov(a, 'Anticipo', ant, $('apAntF').value, vend);
    cart = []; $('paid').value = ''; saveCart();
    vmode = 'apart'; apF.est = 'Abierto'; apF.q = '';
    apSave();
    setTimeout(() => apCompartir(a.id, 'Apartado registrado.'), 150);
  }, 'Apartar');
  setTimeout(() => $('apCli') && $('apCli').focus(), 50);
}
function apCompartir(id, titulo) {
  const a = apart.find(x => x.id === id); if (!a) return;
  ask(titulo || 'Enviar al cliente', `<p>${esc(a.folio)} · ${esc(a.cliente)} · saldo ${money(apSaldo(a))}</p><p class="mut">Puedes mandarle su comprobante por WhatsApp${a.tel ? '' : ' (no tiene teléfono: elegirás el contacto)'}.</p>`,
    () => { window.open(waLink(a.tel, apTexto(a)), '_blank'); }, 'Enviar por WhatsApp');
}
function apAbonar(id) {
  const a = apart.find(x => x.id === id); if (!a) return;
  const sal = apSaldo(a);
  ask('Abono · ' + a.cliente, `<p>${esc(a.folio)} · saldo <b>${money(sal)}</b></p>
    <div class="row"><div><label for="abM">Monto ($)</label><input id="abM" type="number" inputmode="decimal"></div><div><label for="abF">Forma</label>${formaSel('abF')}</div></div>
    <label for="abV" style="margin-top:8px">Vendedora</label>${vendSel('abV', $('vend').value)}
    <p class="hint">Si abona el saldo completo, el apartado se liquida y se registra como venta.</p><p class="err" id="abErr"></p>`, () => {
    const m = +$('abM').value || 0;
    if (!(m > 0)) { $('abErr').textContent = 'Escribe el monto.'; return false; }
    if (m > sal + 0.009) { $('abErr').textContent = 'Es más que el saldo (' + money(sal) + ').'; return false; }
    if (Math.abs(m - sal) < 0.01) { apLiquidarYa(a, $('abF').value, $('abV').value); return; }
    apMov(a, 'Abono', m, $('abF').value, $('abV').value); apSave();
    toast('Abono de ' + money(m) + ' registrado · saldo ' + money(apSaldo(a)));
    setTimeout(() => apCompartir(a.id, 'Abono registrado'), 150);
  }, 'Registrar abono');
  setTimeout(() => $('abM') && $('abM').focus(), 50);
}
function apLiquidar(id) {
  const a = apart.find(x => x.id === id); if (!a) return;
  const sal = apSaldo(a);
  ask('Liquidar ' + a.folio, `<p>${esc(a.cliente)} · total ${money(a.total)} · ${sal ? 'paga hoy <b>' + money(sal) + '</b>' : 'ya está pagado'}</p>
    ${sal ? `<label for="lqF">Forma de pago del saldo</label>${formaSel('lqF')}` : ''}
    <label for="lqV" style="margin-top:8px">Vendedora (recibe la comisión)</label>${vendSel('lqV', $('vend').value)}
    <p class="hint">Se registra la venta con fecha de hoy y las piezas se entregan.</p>`, () => { apLiquidarYa(a, sal ? $('lqF').value : '', $('lqV').value); }, 'Liquidar y entregar');
}
function apLiquidarYa(a, forma, vend) {
  const sal = apSaldo(a);
  if (sal > 0) apMov(a, 'Abono', sal, forma, vend);
  const t = today(), ticket = newTicket(), hora = new Date().toTimeString().slice(0, 5);
  cfg.vend = vend; put('cfg', cfg);
  const rows = a.items.map(l => ({ID: uid(), Ticket: ticket, Fecha: t, SKU: l.sku, Piezas: l.pz, 'Precio cobrado': l.precio, Descuento: l.dsc || '', 'Devolución': '',
    Vendedora: vend, 'Forma de pago': 'Apartado', Notas: 'Apartado ' + a.folio + ' · ' + a.cliente + (l.unk ? ' · No estaba en catálogo: ' + l.d : ''), Dispositivo: cfg.device || ''}));
  rows.forEach(r => { ventas.push({...r, sent: false, hora}); out.push({kind: 'ventas', row: r}); });
  a.estado = 'Liquidado'; a.cierre = t; a.ticket = ticket; apPush(a);
  put('ventas', ventas); apSave();
  toast('Apartado liquidado: venta ' + tnum(ticket) + ' por ' + money(a.total));
  setTimeout(() => apCompartir(a.id, 'Liquidado: entrega las piezas'), 150);
}
function apCancelar(id) {
  const a = apart.find(x => x.id === id); if (!a) return;
  const pag = apPagado(a);
  ask('Cancelar ' + a.folio, `<p>${esc(a.cliente)} cancela su apartado. ${pag ? 'Se le devuelven <b>' + money(pag) + '</b>.' : 'No había abonado nada.'} Las piezas vuelven a estar disponibles.</p>
    ${pag ? `<label for="cnF">Cómo se le devuelve</label>${formaSel('cnF')}` : ''}<label for="cnV" style="margin-top:8px">Vendedora</label>${vendSel('cnV', $('vend').value)}`, () => {
    if (pag > 0) apMov(a, 'Devolución', pag, $('cnF').value, $('cnV').value);
    a.estado = 'Cancelado'; a.cierre = today(); apPush(a); apSave();
    toast('Apartado cancelado' + (pag ? ' · devolver ' + money(pag) : ''));
  }, 'Cancelar y devolver');
}
function apVencer(id) {
  const a = apart.find(x => x.id === id); if (!a) return;
  const pag = apPagado(a);
  ask('Dar por vencido ' + a.folio, `<p>Venció el ${fmtF(a.vence)}. ${pag ? 'La tienda se queda con lo abonado: <b>' + money(pag) + '</b>.' : 'No había abonado nada.'} Las piezas vuelven a estar disponibles.</p>`, () => {
    if (pag > 0) apMov(a, 'Retenido', pag, '', $('vend').value);
    a.estado = 'Vencido'; a.cierre = today(); apPush(a); apSave();
    toast('Apartado vencido' + (pag ? ' · la tienda conserva ' + money(pag) : ''));
  }, 'Dar por vencido');
}
function mergeApartados(list, at) {
  const srv = new Map(list.map(r => [r[0], r]));
  for (const r of list) {
    let a = apart.find(x => x.id === r[0]);
    if (!a) { a = {id: r[0], folio: r[1], fecha: r[2], cliente: r[3], tel: r[4], vence: r[5], items: apParse(r[6]), total: r[7], vend: r[8], estado: 'Abierto', abonos: [], dev: r[10], rev: r[11], remote: true}; apart.push(a); }
    if (a.estado === 'Abierto') { a.srvPag = r[9]; a.srvAt = at; }
  }
  const pend = new Set(out.filter(x => x.kind === 'apartados').map(x => x.row.ID));
  for (const a of apart) if (a.estado === 'Abierto' && !srv.has(a.id) && !pend.has(a.id) && (a.remote || a.sentAt)) { a.estado = 'Cerrado'; a.cierre = a.cierre || today(); a.otro = true; }
  const lim = addDays(today(), -60);
  apart = apart.filter(a => a.estado === 'Abierto' || (a.cierre || a.fecha) >= lim);
  put('apart', apart);
}
function apNom(i) { const p = index.get(i.sku); if (p && (!i.d || i.d === i.sku)) { i.d = label(p); i.talla = i.talla || p.talla || ''; } return i.d || i.sku; }
function drawApart() {
  const abiertos = apart.filter(a => a.estado === 'Abierto');
  const venc = abiertos.filter(a => diasA(a.vence) < 0);
  const F = [['Abierto', 'Abiertos (' + abiertos.length + ')'], ['vencidos', 'Vencidos (' + venc.length + ')'], ['cerrados', 'Cerrados']];
  $('apF').innerHTML = F.map(([k, t]) => `<button type="button" class="chip" data-apf="${k}" aria-pressed="${apF.est === k}">${t}</button>`).join('');
  $('apFigs').innerHTML = [['Apartados abiertos', abiertos.length], ['Total apartado', money(abiertos.reduce((s, a) => s + a.total, 0))], ['Ya abonado', money(abiertos.reduce((s, a) => s + apPagado(a), 0))], ['Por cobrar', money(abiertos.reduce((s, a) => s + apSaldo(a), 0))]]
    .map(([a, b]) => `<div><b>${esc(b)}</b><span>${a}</span></div>`).join('');
  if (document.activeElement !== $('apQ')) $('apQ').value = apF.q;
  const q = U(apF.q);
  let L = apF.est === 'Abierto' ? abiertos : apF.est === 'vencidos' ? venc : apart.filter(a => a.estado !== 'Abierto');
  L = L.filter(a => !q || U(a.cliente + ' ' + a.tel + ' ' + a.folio).includes(q));
  L.sort((a, b) => apF.est === 'cerrados' ? String(b.cierre).localeCompare(String(a.cierre)) : String(a.vence).localeCompare(String(b.vence)));
  $('apList').innerHTML = L.map(a => {
    const pag = apPagado(a), sal = apSaldo(a), d = diasA(a.vence), pct = a.total ? Math.min(100, pag / a.total * 100) : 0;
    const est = a.estado !== 'Abierto' ? `<span class="badge">${esc(a.otro ? 'Cerrado en otro teléfono' : a.estado)} ${a.cierre ? fmtF(a.cierre) : ''}</span>`
      : d < 0 ? `<span class="venc">Venció hace ${-d} día(s)</span>` : `<span class="mut">Vence ${fmtF(a.vence)} · ${d === 0 ? 'hoy' : 'en ' + d + ' día(s)'}</span>`;
    const pend = a.abonos.some(b => !b.sent) || out.some(x => x.kind === 'apartados' && x.row.ID === a.id);
    return `<li><div class="aph"><div class="t">${esc(a.cliente)} <span class="mut" style="font-weight:500">· ${esc(a.folio)}</span></div>${est}</div>
      <div class="apit">${a.items.map(i => esc(apNom(i) + (i.talla ? ' ' + i.talla : '') + (i.pz > 1 ? ' x' + i.pz : ''))).join(' · ')}${a.tel ? ' · 📱 ' + esc(a.tel) : ''}</div>
      <div class="apbar"><i style="width:${pct.toFixed(0)}%"></i></div>
      <div class="apnum"><span>Total <b>${money(a.total)}</b></span><span>Abonado <b>${money(pag)}</b></span>${a.estado === 'Abierto' ? `<span>Saldo <b>${money(sal)}</b></span>` : ''}${pend ? '<span class="badge wait">Pendiente de enviar</span>' : ''}</div>
      ${a.abonos.length ? `<ul class="apab">${a.abonos.map(b => `<li>${esc(fmtF(b.Fecha))} · ${esc(b.Tipo)} ${money(b.Monto)}${b['Forma de pago'] ? ' · ' + esc(b['Forma de pago']) : ''}${b.Vendedora ? ' · ' + esc(b.Vendedora) : ''}</li>`).join('')}</ul>` : a.remote && a.srvPag ? `<p class="apab">Abonos registrados en otro teléfono: ${money(a.srvPag)}</p>` : ''}
      ${a.estado === 'Abierto' ? `<div class="apbtns"><button type="button" class="btn main small" data-apab="${a.id}">Abonar</button><button type="button" class="btn small" data-apliq="${a.id}">Liquidar</button>
        <button type="button" class="btn small" data-apwa="${a.id}">WhatsApp</button>${d < 0 ? `<button type="button" class="btn small" data-apven="${a.id}">Dar por vencido</button>` : ''}<button type="button" class="btn ghost small" data-apcan="${a.id}">Cancelar</button></div>` : ''}</li>`;
  }).join('') || `<li class="empty">${apF.est === 'Abierto' ? 'No hay apartados abiertos.' : apF.est === 'vencidos' ? 'No hay apartados vencidos.' : 'No hay apartados cerrados en los últimos 60 días.'}</li>`;
}
$('apartar').onclick = apartar;
$('apQ').addEventListener('input', e => { apF.q = e.target.value; drawApart(); });

/* =========================================================== CLIENTES Y AVISOS POR WHATSAPP
   Cada cliente tiene intereses (Pantalones, Maquillaje…). Por interés se arma una lista de difusión en WhatsApp Business:
   la app exporta los contactos nuevos (.vcf) y prepara el mensaje; la vendedora lo pega una sola vez en la lista. */
const INTERESES = ['Pantalones', 'Blusas y playeras', 'Vestidos y faldas', 'Chamarras y suéteres', 'Ropa interior y pijamas', 'Ropa de niños', 'Ropa de hombre',
  'Maquillaje', 'Bolsas', 'Accesorios', 'Papelería', 'Hogar', 'Ofertas'];
let clientes = get('clientes', []), extraInt = get('extraInt', []), expo = get('expo', {});
let cmode = 'lista', cf = {id: null, int: []}, aSel = '', aMsgTouched = false, cQ = '';
const intereses = () => [...new Set([...INTERESES, ...extraInt, ...clientes.flatMap(c => c.int)])];
function interesDe(p) {
  const t = U((p.tipo || '') + ' ' + (p.desc || '')), r = [];
  if (p.clase === 'ROPA') {
    if (/NIÑ/.test(U(p.sexo))) r.push('Ropa de niños');
    if (/PANTAL|JEAN|SHORT|LEGGIN|PANTS|JOGGER/.test(t)) r.push('Pantalones');
    if (/BLUSA|PLAYERA|TOP|CAMISA|BODY|CROP/.test(t)) r.push('Blusas y playeras');
    if (/VESTIDO|FALDA/.test(t)) r.push('Vestidos y faldas');
    if (/CHAMARRA|ABRIGO|SUDADERA|SU[EÉ]TER|CHALECO|BLAZER|SACO|CARDIGAN/.test(t)) r.push('Chamarras y suéteres');
    if (/CALZ|BRA\b|BRASIER|INTERIOR|PIJAMA|BOXER|TANGA|LENCER/.test(t)) r.push('Ropa interior y pijamas');
    if (U(p.sexo) === 'HOMBRE') r.push('Ropa de hombre');
  }
  if (p.clase === 'MAQUILLAJE') r.push('Maquillaje');
  if (p.clase === 'ACCESORIOS') r.push(/BOLS|CARTERA|MOCHILA|MONEDERO/.test(t) ? 'Bolsas' : 'Accesorios');
  if (p.clase === 'PAPELERIA') r.push('Papelería');
  if (p.clase === 'HOGAR') r.push('Hogar');
  return r;
}
function recientes(dias = 7) {
  const lim = addDays(today(), -dias), m = {};
  for (const p of index.values()) {
    if (!p.fecha || String(p.fecha) < lim || !(p.exist > 0)) continue;
    for (const k of interesDe(p)) (m[k] = m[k] || []).push(p);
  }
  return m;
}
const cRow = c => ({ID: c.id, Nombre: c.nombre, WhatsApp: c.tel, Intereses: c.int.join(', '), Notas: c.notas || '', 'Acepta avisos': c.acepta ? 'Sí' : 'No',
  'Fecha alta': c.fecha, 'Registró': c.reg || '', Dispositivo: cfg.device || '', Rev: c.rev});
function mergeClientes(list) {
  const pend = new Set(out.filter(x => x.kind === 'clientes').map(x => x.row.ID));
  for (const r of list) {
    const o = {id: r[0], nombre: r[1], tel: r[2], int: String(r[3] || '').split(',').map(x => x.trim()).filter(Boolean), notas: r[4], acepta: /^s/i.test(r[5]), fecha: r[6], reg: r[7], rev: r[8], sentAt: 1};
    const i = clientes.findIndex(c => c.id === o.id);
    if (i < 0) clientes.push(o); else if (!pend.has(o.id) && o.rev >= (clientes[i].rev || 0)) clientes[i] = o;
  }
  put('clientes', clientes);
}
function drawClientes() {
  document.querySelectorAll('[data-cmode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.cmode === cmode));
  $('cLista').hidden = cmode !== 'lista'; $('cAvisar').hidden = cmode !== 'avisar';
  if (cmode === 'avisar') return drawAvisar();
  const ok = clientes.filter(c => c.acepta).length;
  $('cFigs').innerHTML = [['Clientes', clientes.length], ['Aceptan avisos', ok]].map(([a, b]) => `<div><b>${b}</b><span>${a}</span></div>`).join('');
  if (document.activeElement !== $('cQ')) $('cQ').value = cQ;
  const q = U(cQ);
  const L = clientes.filter(c => !q || U(c.nombre + ' ' + c.tel + ' ' + c.int.join(' ') + ' ' + (c.notas || '')).includes(q)).sort((a, b) => a.nombre.localeCompare(b.nombre));
  $('cList').innerHTML = L.map(c => `<li><div><div class="t">${esc(c.nombre)}${c.acepta ? '' : ' <span class="badge wait">sin permiso</span>'}</div>
    <div class="s">${esc(c.tel)} · ${c.int.length ? esc(c.int.join(', ')) : 'sin intereses'}${c.notas ? ' · ' + esc(c.notas) : ''}</div></div>
    <div class="n"><button type="button" class="btn small" data-cwa="${esc(c.id)}">Bienvenida</button><br><button type="button" class="btn small ghost" data-cedit="${esc(c.id)}" style="margin-top:6px">Editar</button></div></li>`).join('')
    || `<li class="empty">${clientes.length ? 'Nadie coincide con la búsqueda.' : 'Todavía no hay clientes. Registra al primero con el formulario.'}</li>`;
  drawCForm();
}
function drawCForm() {
  $('cFormT').textContent = cf.id ? 'Editar cliente' : 'Nuevo cliente';
  $('cInt').innerHTML = intereses().map(k => `<button type="button" class="chip" data-cint="${esc(k)}" aria-pressed="${cf.int.includes(k)}">${esc(k)}</button>`).join('') + '<button type="button" class="chip other" data-cintnew="1">+ Otro</button>';
  $('cSave').textContent = cf.id ? 'Guardar cambios' : 'Guardar cliente';
}
function cEdit(id) {
  const c = clientes.find(x => x.id === id); if (!c) return;
  cf = {id: c.id, int: [...c.int]}; $('cNom').value = c.nombre; $('cTel').value = c.tel; $('cNotas').value = c.notas || ''; $('cAcepta').checked = !!c.acepta; $('cErr').textContent = '';
  drawCForm(); $('cNom').scrollIntoView({block: 'center', behavior: 'smooth'});
}
function cLimpiar() { cf = {id: null, int: []}; $('cNom').value = ''; $('cTel').value = ''; $('cNotas').value = ''; $('cAcepta').checked = false; $('cErr').textContent = ''; drawCForm(); }
function cGuardar() {
  const nombre = $('cNom').value.trim(), tel = telOk($('cTel').value).replace(/^52(?=\d{10}$)/, '');
  const dup = clientes.find(c => c.tel === tel && c.id !== cf.id);
  const e = !nombre ? 'Escribe el nombre.' : tel.length !== 10 ? 'El WhatsApp debe tener 10 dígitos.' : dup ? `Ese número ya es de ${dup.nombre}.` : !cf.int.length ? 'Elige al menos un interés.' : '';
  $('cErr').textContent = e; if (e) return;
  let c = clientes.find(x => x.id === cf.id);
  if (!c) { c = {id: uid(), fecha: today(), reg: $('vend') ? $('vend').value : (cfg.vend || '')}; clientes.push(c); }
  Object.assign(c, {nombre, tel, int: [...cf.int], notas: $('cNotas').value.trim(), acepta: $('cAcepta').checked, rev: Date.now()});
  out.push({kind: 'clientes', row: cRow(c)});
  put('clientes', clientes); put('out', out); drawNav(); sync();
  const nuevo = !cf.id; cLimpiar(); drawClientes();
  toast(nuevo ? `${nombre} guardado${c.acepta ? '' : ' (sin permiso de avisos: no entrará en las listas)'}` : 'Cambios guardados');
  if (nuevo && c.acepta) setTimeout(() => cBienvenida(c.id), 200);
}
function cBienvenida(id) {
  const c = clientes.find(x => x.id === id); if (!c) return;
  const tienda = cfg.shop || 'La Esquinita de la Moda';
  const txt = `¡Hola ${c.nombre.split(' ')[0]}! 👋 Te escribimos de *${tienda}*.\nTe avisaremos por aquí cuando lleguen novedades de: ${c.int.join(', ')}.\n\n📌 *Guarda este número en tus contactos* para que te lleguen los avisos.\nSi en algún momento ya no quieres recibirlos, solo respóndenos "BAJA".`;
  ask('Bienvenida por WhatsApp', `<p>Se abre WhatsApp con el chat de ${esc(c.nombre)} y este mensaje (lo puedes editar antes de enviar):</p><p class="mut" style="white-space:pre-wrap">${esc(txt)}</p>`,
    () => { window.open(waLink(c.tel, txt), '_blank'); }, 'Abrir WhatsApp');
}
function miembros(k) { return clientes.filter(c => c.acepta && c.int.includes(k) && c.tel.length === 10); }
function msgPara(k, items) {
  const tienda = cfg.shop || 'La Esquinita de la Moda';
  const g = new Map();
  for (const p of items || []) { const key = label(p) + '|' + p.precio; const o = g.get(key) || {n: label(p), precio: p.precio, tallas: new Set()}; if (p.talla && p.talla !== 'Pieza' && p.talla !== 'NA') o.tallas.add(p.talla); g.set(key, o); }
  const lineas = [...g.values()].slice(0, 8).map(o => `• ${o.n}${o.tallas.size ? ' – tallas ' + [...o.tallas].join(', ') : ''} – ${money(o.precio)}`);
  return [`¡Hola! 👋 Llegaron novedades de *${k.toLowerCase()}* a *${tienda}* 🛍️`, '', ...(lineas.length ? lineas : ['• (escribe aquí lo que llegó)']), '',
    'Ven a verlas o pregúntanos por aquí. ¡Te las apartamos! 💕'].join('\n');
}
function drawAvisar() {
  const rec = recientes(), recK = Object.keys(rec).sort((a, b) => rec[b].length - rec[a].length);
  if (!aSel) aSel = recK[0] || intereses()[0];
  $('aInt').innerHTML = intereses().map(k => { const n = miembros(k).length, r = rec[k] ? rec[k].length : 0;
    return `<button type="button" class="chip" data-aint="${esc(k)}" aria-pressed="${k === aSel}">${esc(k)} · ${n}${r ? ' 🆕' : ''}</button>`; }).join('');
  $('aRecent').textContent = recK.length ? 'Llegó en los últimos 7 días (🆕): ' + recK.map(k => `${k} (${rec[k].length})`).join(', ') + '.' : 'No hay altas en los últimos 7 días; escribe el mensaje a mano.';
  const M = miembros(aSel), ya = new Set(expo[aSel] || []), nuevos = M.filter(c => !ya.has(c.id));
  $('aListT').textContent = `Lista "Tiendita · ${aSel}"`;
  $('aListS').textContent = `${M.length} cliente(s) con este interés y permiso de avisos · ${nuevos.length} nuevo(s) por agregar a la lista de WhatsApp.`;
  $('aVcfNew').disabled = !nuevos.length; $('aVcfAll').disabled = !M.length; $('aMark').disabled = !nuevos.length;
  $('aPeople').innerHTML = M.map(c => `<li><div><div class="t">${esc(c.nombre)}</div><div class="s">${esc(c.tel)}</div></div><div class="n">${ya.has(c.id) ? '<span class="badge ok">en la lista</span>' : '<span class="badge wait">nuevo</span>'}</div></li>`).join('')
    || '<li class="empty">Nadie tiene este interés todavía.</li>';
  if (!aMsgTouched) $('aMsg').value = msgPara(aSel, rec[aSel]);
}
async function bajarVcf(soloNuevos) {
  const ya = new Set(expo[aSel] || []), L = miembros(aSel).filter(c => !soloNuevos || !ya.has(c.id));
  if (!L.length) return toast('No hay contactos para descargar');
  const v = L.map(c => ['BEGIN:VCARD', 'VERSION:3.0', `N:;${c.nombre};;;`, `FN:${c.nombre}`, `TEL;TYPE=CELL:+52${c.tel}`, `NOTE:Cliente Tiendita · ${c.int.join(', ')}`, 'END:VCARD'].join('\r\n')).join('\r\n');
  const name = `Tiendita_${aSel.replace(/\W+/g, '_')}_${today()}.vcf`;
  const file = new File([v], name, {type: 'text/vcard'});
  try { if (navigator.canShare && navigator.canShare({files: [file]})) { await navigator.share({files: [file], title: name}); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast(`${L.length} contacto(s) descargados`);
}
$('cQ').addEventListener('input', e => { cQ = e.target.value; drawClientes(); });
$('cSave').onclick = cGuardar;
$('cNew').onclick = cLimpiar;
$('aVcfNew').onclick = () => bajarVcf(true);
$('aVcfAll').onclick = () => bajarVcf(false);
$('aMark').onclick = () => { const ids = miembros(aSel).map(c => c.id); ask('¿Ya los agregaste a la lista?', `<p>Los marco como agregados a "Tiendita · ${esc(aSel)}" en este teléfono. La próxima vez solo saldrán los nuevos.</p>`, () => { expo[aSel] = [...new Set([...(expo[aSel] || []), ...ids])]; put('expo', expo); drawAvisar(); }, 'Sí, ya están'); };
$('aMsg').addEventListener('input', () => { aMsgTouched = true; });
$('aSend').onclick = async () => {
  const t = $('aMsg').value.trim(); if (!t) return;
  try { await navigator.clipboard.writeText(t); toast('Mensaje copiado: abre la lista de difusión y pégalo'); } catch (e) {}
  window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank');
};

/* =========================================================== CORTE DE CAJA */
let fondos = get('fondos', {});       // {fecha: {fondo, conteo}}
let hj = null;                        // última consulta a la hoja
const fmtF = f => { const [y, m, d] = f.split('-'); return `${d}/${m}/${y}`; };
const tnum = t => String(t || '').split('-').slice(-1)[0];
function ticketsDe(rows) {
  const m = new Map();
  for (const v of rows) {
    const k = v.Ticket || v.ID;
    const x = m.get(k) || {ticket: k, hora: v.hora || '', vend: v.Vendedora || '', pago: v['Forma de pago'] || 'Sin forma', pz: 0, total: 0, sent: true, skus: []};
    x.pz += v.Piezas; x.total += v.Piezas * (+v['Precio cobrado'] || 0) - (+v.Descuento || 0) - (+v['Devolución'] || 0);
    x.sent = x.sent && v.sent; x.skus.push(v.SKU); m.set(k, x);
  }
  return [...m.values()];
}
function sumPago(ts) { const o = {}; for (const p of PAGO) o[p] = 0; for (const t of ts) o[t.pago] = (o[t.pago] || 0) + t.total; return o; }
function corteLocal() {
  const fecha = $('ctFecha').value || today(), vend = $('ctVend').value;
  const rows = ventas.filter(v => v.Fecha === fecha && (!vend || v.Vendedora === vend));
  const ts = ticketsDe(rows);
  const pago = sumPago(ts);
  const total = ts.reduce((a, t) => a + t.total, 0), pz = ts.reduce((a, t) => a + t.pz, 0);
  const f = fondos[fecha] || {};
  const fondo = +f.fondo || 0, conteo = f.conteo === '' || f.conteo == null ? null : +f.conteo;
  // abonos de apartados del día (dinero que entra o sale sin ser venta)
  const movs = apart.flatMap(a => a.abonos.map(b => ({...b, cliente: a.cliente}))).filter(b => b.Fecha === fecha && (!vend || b.Vendedora === vend));
  const ab = {}, dv = {}; for (const p of PAGO_V) { ab[p] = 0; dv[p] = 0; }
  for (const b of movs) { const f = b['Forma de pago'] || 'Efectivo'; if (b.Tipo === 'Anticipo' || b.Tipo === 'Abono') ab[f] = (ab[f] || 0) + +b.Monto; else if (b.Tipo === 'Devolución') dv[f] = (dv[f] || 0) + +b.Monto; }
  const abT = Object.values(ab).reduce((x, y) => x + y, 0), dvT = Object.values(dv).reduce((x, y) => x + y, 0);
  const esperado = fondo + (pago.Efectivo || 0) + (ab.Efectivo || 0) - (dv.Efectivo || 0);
  const pend = rows.filter(v => !v.sent).length + movs.filter(b => !b.sent).length;
  return {fecha, vend, ts, pago, total, pz, fondo, conteo, esperado, dif: conteo === null ? null : conteo - esperado, pend, movs, ab, dv, abT, dvT};
}
function difTxt(d) { if (d === null) return 'Falta contar el efectivo'; if (Math.abs(d) < 0.5) return 'Cuadra exacto'; return d > 0 ? 'Sobran ' + money(d) : 'Faltan ' + money(-d); }
function corteTexto(c) {
  const L = [`*Corte de caja · ${cfg.shop || 'Tiendita'}*`, `Fecha: ${fmtF(c.fecha)} · Dispositivo: ${cfg.device || cfg.devId}` + (c.vend ? ` · Vendedora: ${c.vend}` : ''),
    `Tickets: ${c.ts.length} · Piezas: ${c.pz}`, ...PAGO.filter(p => p !== 'Cambio' || c.pago.Cambio).map(p => `${PAGO_LBL[p] || p}: ${money(c.pago[p] || 0)}`), `*Total vendido: ${money(c.total)}*`];
  if (c.movs.length) L.push('', `*Apartados* (${c.movs.length} movimiento(s))`, ...PAGO_V.filter(p => c.ab[p] || c.dv[p]).map(p => `${p}: abonos ${money(c.ab[p])}${c.dv[p] ? ' · devoluciones ' + money(c.dv[p]) : ''}`),
    ...c.movs.map(b => `${b.Folio.split('-').slice(-1)[0]} ${b.cliente}: ${b.Tipo} ${money(b.Monto)}`));
  L.push('', `Fondo inicial: ${money(c.fondo)}`, `Efectivo esperado en caja: ${money(c.esperado)}`, `Efectivo contado: ${c.conteo === null ? '(sin contar)' : money(c.conteo)}`, `*${difTxt(c.dif)}*`);
  if (c.pend) L.push('', `Ventas sin enviar a la hoja (sin internet): ${c.pend}`);
  if (c.ts.length) L.push('', 'Tickets: ' + c.ts.map(t => `${tnum(t.ticket)} ${money(t.total)} ${t.pago.slice(0, 3)}`).join(' · '));
  return L.join('\n');
}
function drawCorte() {
  if (!$('ctFecha').value) $('ctFecha').value = today();
  const fecha = $('ctFecha').value;
  const names = [...new Set([...(cat.vendedoras || []), ...ventas.filter(v => v.Fecha === fecha).map(v => v.Vendedora).filter(Boolean)])];
  const cur = $('ctVend').value;
  $('ctVend').innerHTML = '<option value="">Todas</option>' + names.map(n => `<option>${esc(n)}</option>`).join('');
  $('ctVend').value = names.includes(cur) ? cur : '';
  const c = corteLocal();
  if (document.activeElement !== $('ctFondo')) $('ctFondo').value = (fondos[fecha] || {}).fondo ?? '';
  if (document.activeElement !== $('ctConteo')) $('ctConteo').value = (fondos[fecha] || {}).conteo ?? '';
  $('ctFigs').innerHTML = [['Total vendido', money(c.total)], ['Tickets', c.ts.length], ['Piezas', c.pz]].map(([a, b]) => `<div><b>${esc(b)}</b><span>${a}</span></div>`).join('');
  $('ctPago').innerHTML = '<tr><th>Forma de pago</th><th>Tickets</th><th>Monto</th></tr>' +
    PAGO.filter(p => p !== 'Cambio' || c.ts.some(t => t.pago === 'Cambio')).map(p => `<tr><td>${p === 'Apartado' ? 'Apartados liquidados<br><small class="mut">ya cobrados en abonos</small>' : p === 'Cambio' ? 'Cambios sin diferencia' : p}</td><td>${c.ts.filter(t => t.pago === p).length}</td><td>${money(c.pago[p] || 0)}</td></tr>`).join('') +
    `<tr class="tot"><td>Total vendido</td><td>${c.ts.length}</td><td>${money(c.total)}</td></tr>` +
    (c.movs.length ? `<tr><th>Apartados</th><th>Abonos</th><th>Devoluciones</th></tr>` + PAGO_V.map(p => `<tr><td>${p}</td><td>${money(c.ab[p])}</td><td>${money(c.dv[p])}</td></tr>`).join('') +
      `<tr class="tot"><td>Total</td><td>${money(c.abT)}</td><td>${money(c.dvT)}</td></tr>` : '');
  const cu = $('ctCuadre');
  cu.className = 'cuadre' + (c.dif === null ? '' : Math.abs(c.dif) < 0.5 ? ' ok' : ' bad');
  cu.innerHTML = `<div class="mut">Efectivo esperado en caja = fondo ${money(c.fondo)} + ventas en efectivo ${money(c.pago.Efectivo || 0)}${c.ab.Efectivo || c.dv.Efectivo ? ` + abonos en efectivo ${money(c.ab.Efectivo)}${c.dv.Efectivo ? ' − devoluciones ' + money(c.dv.Efectivo) : ''}` : ''}</div><div class="big">${money(c.esperado)}</div><div style="font-weight:700;margin-top:4px">${esc(difTxt(c.dif))}</div>`;
  $('ctPend').textContent = c.pend ? `${c.pend} registro(s) de este día todavía no llegan a la hoja. Se envían solas al tener internet; el corte de este teléfono ya las incluye.` : '';
  const enHoja = hj && hj.fecha === fecha ? new Set(hj.tickets.map(t => t[0])) : null;
  $('ctList').innerHTML = c.ts.slice().reverse().map(t => {
    const badge = enHoja ? (enHoja.has(t.ticket) ? '<span class="badge ok">En la hoja</span>' : '<span class="badge wait">No está en la hoja</span>') : (t.sent ? '<span class="badge ok">Enviado</span>' : '<span class="badge wait">Pendiente</span>');
    return `<li><div><div class="t">${esc(tnum(t.ticket))}${t.hora ? ' · ' + esc(t.hora) : ''} · ${money(t.total)}</div><div class="s">${esc(t.pago)} · ${t.pz} pz · ${esc(t.vend || 'sin vendedora')} · ${esc(t.skus.join(', '))}</div></div><div class="n">${badge}</div></li>`;
  }).join('') || '<li class="empty">No hay ventas en este teléfono para esa fecha.</li>';
  $('ctWa').href = 'https://wa.me/?text=' + encodeURIComponent(corteTexto(c));
  drawHoja();
}
function saveFondo() { const f = $('ctFecha').value || today(); fondos[f] = {fondo: $('ctFondo').value, conteo: $('ctConteo').value}; put('fondos', fondos); drawCorte(); }
$('ctFondo').addEventListener('input', saveFondo);
$('ctConteo').addEventListener('input', saveFondo);
$('ctFecha').addEventListener('change', () => { drawCorte(); });
$('ctVend').addEventListener('change', drawCorte);
$('ctCopy').onclick = async () => { try { await navigator.clipboard.writeText(corteTexto(corteLocal())); toast('Corte copiado'); } catch (e) { toast('No se pudo copiar'); } };

async function consultarHoja() {
  if (!cfg.url) return go('ajustes');
  const fecha = $('ctFecha').value || today();
  $('hjMsg').textContent = 'Consultando…';
  try {
    const u = cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'accion=corte&fecha=' + fecha + '&token=' + encodeURIComponent(cfg.token);
    const j = await (await fetch(u)).json();
    if (!j.ok) throw new Error(j.error || 'Error');
    hj = {fecha, tickets: j.tickets || [], abonos: j.abonos || [], at: new Date()};
    $('hjMsg').textContent = '';
  } catch (e) { hj = null; $('hjMsg').textContent = navigator.onLine ? 'No se pudo consultar: ' + (e.message || e) : 'Sin internet: la consulta a la hoja necesita conexión.'; }
  drawCorte();
}
function hojaResumen() {
  const vend = $('ctVend').value;
  // tickets: [ticket, dispositivo, vendedora, pago, piezas, total, recibido]
  const ts = hj.tickets.filter(t => !vend || t[2] === vend);
  const disp = new Map();
  for (const t of ts) { const d = t[1] || 'Sin dispositivo'; const x = disp.get(d) || {n: 0, total: 0, efe: 0, ult: ''}; x.n++; x.total += t[5]; if (t[3] === 'Efectivo') x.efe += t[5]; if (t[6] > x.ult) x.ult = t[6]; disp.set(d, x); }
  const pago = {}; for (const p of PAGO) pago[p] = 0; for (const t of ts) pago[t[3] || 'Sin forma'] = (pago[t[3] || 'Sin forma'] || 0) + t[5];
  // abonos: [folio, dispositivo, vendedora, forma, tipo, monto, recibido, cliente]
  const abs = (hj.abonos || []).filter(b => (!vend || b[2] === vend) && b[4] !== 'Retenido');
  const ab = {}; for (const p of PAGO_V) ab[p] = 0;
  for (const b of abs) ab[b[3] || 'Efectivo'] = (ab[b[3] || 'Efectivo'] || 0) + (b[4] === 'Devolución' ? -b[5] : b[5]);
  return {ts, disp, pago, abs, ab, total: ts.reduce((a, t) => a + t[5], 0), pz: ts.reduce((a, t) => a + t[4], 0), ult: ts.reduce((a, t) => t[6] > a ? t[6] : a, '')};
}
function hojaTexto(r) {
  const L = [`*Según la hoja · ${fmtF(hj.fecha)}*` + ($('ctVend').value ? ` · ${$('ctVend').value}` : ''), `Consultado: ${hj.at.toTimeString().slice(0, 5)} · Última venta recibida: ${r.ult || '—'}`,
    `Tickets: ${r.ts.length} · Piezas: ${r.pz}`, ...PAGO.map(p => `${p}: ${money(r.pago[p] || 0)}`), `*Total en la hoja: ${money(r.total)}*`];
  for (const [d, x] of r.disp) L.push(`${d}: ${x.n} tickets · ${money(x.total)} (efectivo ${money(x.efe)})`);
  if (r.abs.length) L.push('', `*Apartados* (abonos − devoluciones): ` + PAGO_V.map(p => `${p} ${money(r.ab[p])}`).join(' · '), ...r.abs.map(b => `${b[0].split('-').slice(-1)[0]} ${b[7]}: ${b[4]} ${money(b[5])} ${b[3]}`));
  if (r.ts.length) L.push('', 'Tickets: ' + r.ts.map(t => `${tnum(t[0])} ${money(t[5])}`).join(' · '));
  return L.join('\n');
}
function drawHoja() {
  const o = $('hjOut');
  if (!hj || hj.fecha !== ($('ctFecha').value || today())) { o.innerHTML = ''; return; }
  const r = hojaResumen();
  const mine = ticketsDe(ventas.filter(v => v.Fecha === hj.fecha && (!$('ctVend').value || v.Vendedora === $('ctVend').value)));
  const enHoja = new Set(r.ts.map(t => t[0]));
  const faltan = mine.filter(t => !enHoja.has(t.ticket));
  o.innerHTML = `<div class="figs"><div><b>${money(r.total)}</b><span>Total en la hoja</span></div><div><b>${r.ts.length}</b><span>Tickets</span></div><div><b>${esc(r.ult || '—')}</b><span>Última recibida</span></div></div>
    <table class="tbl"><tr><th>Forma de pago</th><th>Monto</th></tr>${PAGO.map(p => `<tr><td>${p}</td><td>${money(r.pago[p] || 0)}</td></tr>`).join('')}<tr class="tot"><td>Total</td><td>${money(r.total)}</td></tr></table>
    ${r.abs.length ? `<table class="tbl" style="margin-top:12px"><tr><th>Apartados (abonos − devoluciones)</th><th>Monto</th></tr>${PAGO_V.map(p => `<tr><td>${p}</td><td>${money(r.ab[p])}</td></tr>`).join('')}</table>` : ''}
    <div class="scrollx" style="margin-top:12px"><table class="tbl"><tr><th>Dispositivo</th><th>Tickets</th><th>Total</th><th>Efectivo</th><th>Última</th></tr>
    ${[...r.disp].map(([d, x]) => `<tr><td>${esc(d)}</td><td>${x.n}</td><td>${money(x.total)}</td><td>${money(x.efe)}</td><td>${esc(x.ult)}</td></tr>`).join('') || '<tr><td colspan="5">No hay ventas en la hoja para esa fecha.</td></tr>'}</table></div>
    ${mine.length ? `<p class="${faltan.length ? 'warnline' : 'hint'}">${faltan.length ? 'De este teléfono faltan en la hoja: ' + esc(faltan.map(t => tnum(t.ticket)).join(', ')) + '. Se enviarán solos al tener internet.' : 'Todos los tickets de este teléfono ya están en la hoja.'}</p>` : ''}
    <div class="actions"><a class="btn main" href="https://wa.me/?text=${encodeURIComponent(hojaTexto(r))}" target="_blank" rel="noopener">Enviar por WhatsApp</a><button class="btn" type="button" id="hjCopy">Copiar texto</button></div>`;
  $('hjCopy').onclick = async () => { try { await navigator.clipboard.writeText(hojaTexto(r)); toast('Copiado'); } catch (e) { toast('No se pudo copiar'); } };
}
$('hjBtn').onclick = () => busy($('hjBtn'), 'Consultando…', consultarHoja);

/* =========================================================== ALTA */
const dv = f => draft[f] === OTHER ? (draft['o' + f] || '').trim() : (draft[f] || '');
const skuOf = r => cfg.next + ini(r.clase) + ini(r.sexo) + ini(r.talla);
function chips(el, list, val, field, opts = {}) {
  const q = (opts.q || '').toLowerCase();
  const shown = list.filter(x => !q || x.toLowerCase().includes(q));
  let html = shown.map(x => `<button type="button" class="chip${opts.big ? ' big' : ''}" data-f="${field}" data-v="${esc(x)}" aria-pressed="${x === val}">${esc(x)}</button>`).join('');
  if (opts.other) html += `<button type="button" class="chip other" data-f="${field}" data-v="${OTHER}" aria-pressed="${val === OTHER}">Otro…</button>`;
  el.innerHTML = html || '<span class="hint">Sin resultados.</span>';
}
function altaRow() {
  const d = draft;
  return {clase: d.clase || '', tipo: dv('tipo'), sexo: d.sexo || 'NA', talla: dv('talla'), color: dv('color'), desc: (d.desc || '').trim(),
    origen: d.cons ? 'Consigna' : (d.origen || ''), consig: d.cons ? (d.consig || '') : '', fecha: d.fecha || today(),
    pzas: Math.max(0, parseInt(d.pzas) || 0), costo: d.costo === '' || d.costo == null ? '' : +d.costo, precio: +d.precio || 0};
}
function drawAlta() {
  document.querySelectorAll('[data-amode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.amode === amode));
  $('altaNuevo').hidden = amode !== 'nuevo'; $('altaRes').hidden = amode !== 'resurtir';
  if (amode === 'resurtir') return drawRes();
  const d = draft, cl = d.clase;
  // la fecha de compra se conserva solo durante el mismo día; al día siguiente vuelve a ser hoy
  if (!d.fecha || d.fechaSet !== today()) { d.fecha = today(); d.fechaSet = today(); put('draft', d); } if (!d.pzas) d.pzas = 1;
  chips($('cClase'), CLASES, cl, 'clase', {big: true});
  if (cl) {
    chips($('cTipo'), CAT.tipos[cl] || [], d.tipo, 'tipo', {q: $('qTipo').value, other: true});
    $('nTipo').textContent = (CAT.tipos[cl] || []).length + ' opciones';
    chips($('cTalla'), CAT.tallas[cl] || ['Pieza'], d.talla, 'talla', {other: true});
  } else { $('cTipo').innerHTML = '<span class="hint">Primero elige la clase.</span>'; $('cTalla').innerHTML = '<span class="hint">Primero elige la clase.</span>'; $('nTipo').textContent = ''; }
  $('oTipo').hidden = d.tipo !== OTHER; $('oTalla').hidden = d.talla !== OTHER; $('oColor').hidden = d.color !== OTHER;
  chips($('cSexo'), SEXO, d.sexo, 'sexo');
  chips($('cColor'), CAT.colores, d.color, 'color', {q: $('qColor').value, other: true});
  $('isCons').checked = !!d.cons; $('cOrigen').hidden = !!d.cons; $('cCons').hidden = !d.cons;
  chips($('cOrigen'), ORIGEN, d.origen, 'origen');
  const cons = (cat.consignatarios && cat.consignatarios.length ? cat.consignatarios : ['Edith', 'Vicente', 'Adrian', 'Externo']).filter(c => c !== 'Sin identificar');
  chips($('cCons'), cons, d.consig, 'consig');
  for (const k of ['desc', 'fecha', 'pzas', 'costo', 'precio', 'oTipo', 'oTalla', 'oColor']) if (document.activeElement !== $(k)) $(k).value = d[k] ?? '';
  const r = altaRow();
  $('tSku').textContent = cl ? (draft.editing || skuOf(r)) : '—';
  $('tDesc').textContent = cl ? [r.tipo || cl.toLowerCase(), r.color, d.desc].filter(Boolean).join(' · ') : 'Elige la clase para empezar';
  $('tTalla').textContent = r.talla || '—';
  $('tPrice').textContent = d.precio ? money(d.precio) : '$—';
  $('tCons').hidden = !d.cons;
  const mk = CAT.markup[cl], c = +d.costo, p = +d.precio;
  let h = '';
  if (!d.cons && c > 0 && mk) h = `Precio sugerido: ${money(Math.ceil(c * mk / 5) * 5)} (costo × ${mk}, lo típico en ${cl.toLowerCase()}).`;
  if (!d.cons && c > 0 && p > 0) h += ` Margen: ${Math.round((p - c) / p * 100)}%.`;
  if (d.cons) h = 'En consigna la tienda se queda con su porcentaje y el resto se le paga al dueño.';
  $('pHint').textContent = h;
  $('save').textContent = draft.editing ? 'Guardar cambios' : 'Guardar';
  $('saveSame').hidden = !!draft.editing;
  // lista
  const pend = altas.filter(a => !a.sent);
  $('altaFigs').innerHTML = [['Por enviar', pend.length], ['Piezas', pend.reduce((a, x) => a + x['Piezas compradas'], 0)], ['Inversión', money(pend.reduce((a, x) => a + x['Piezas compradas'] * (+x['Costo unitario'] || 0), 0))], ['Siguiente folio', cfg.next]]
    .map(([a, b]) => `<div><b>${esc(b)}</b><span>${a}</span></div>`).join('');
  $('altaList').innerHTML = altas.slice(-60).reverse().map(a => `<li><div><div class="t">${esc(a.SKU)}</div><div class="s">${esc([a.Tipo, a.Color, a['Talla / Unidad'], a['Descripción'] !== autoDesc(a.Tipo, a.Color) ? a['Descripción'] : ''].filter(Boolean).join(' · '))}${a.Consignatario ? ' · consigna ' + esc(a.Consignatario) : ''}</div></div>
    <div class="n">${a['Piezas compradas']} pz · ${money(a['Precio venta'])}<br>${a.sent ? '<span class="badge ok">Enviado</span>' : '<span class="badge wait">Pendiente</span>'}</div>
    ${a.sent ? `<div class="ops"><button type="button" class="btn small" data-fix="${esc(a.ID)}">Editar</button></div>` : `<div class="ops"><button type="button" class="btn small" data-edit="${esc(a.ID)}">Editar</button><button type="button" class="btn small ghost" data-del="${esc(a.ID)}">Borrar</button></div>`}</li>`).join('') || '<li class="empty">Aún no hay productos capturados en este teléfono.</li>';
}
/* Editar un producto que ya se envió a la hoja: solo lo que no cambia el SKU */
function editarEnviado(id) {
  const a = altas.find(x => x.ID === id); if (!a) return;
  const f = (k, lbl, v, attrs = '') => `<label for="${k}" style="margin-top:8px">${lbl}</label><input id="${k}" value="${esc(v ?? '')}" ${attrs}>`;
  ask('Editar ' + a.SKU, `<p class="hint" style="margin:0 0 4px">${esc(a.Clase)} · ${esc(a.Tipo)} · ${esc(a['Talla / Unidad'])}. La clase, el tipo y la talla forman el SKU y ya no se pueden cambiar; si están mal, avísale a quien maneja la hoja.</p>` +
    f('fxDesc', 'Descripción', a['Descripción'], 'maxlength="80"') + f('fxColor', 'Color / modelo', a.Color) +
    `<div class="row"><div>${f('fxPz', 'Piezas compradas', a['Piezas compradas'], 'type="number" inputmode="numeric" min="1"')}</div><div>${f('fxPrecio', 'Precio de venta', a['Precio venta'], 'type="number" inputmode="decimal" min="0"')}</div></div>` +
    (a.Consignatario ? '' : f('fxCosto', 'Costo unitario', a['Costo unitario'], 'type="number" inputmode="decimal" min="0"')) +
    '<p class="hint" id="fxErr" style="color:var(--warn)"></p>', () => {
    const v = id => $(id) ? $(id).value.trim() : undefined;
    const ed = {'Descripción': v('fxDesc') || autoDesc(a.Tipo, v('fxColor')), Color: v('fxColor'), 'Piezas compradas': Number(v('fxPz')), 'Precio venta': Number(v('fxPrecio'))};
    if (!a.Consignatario) ed['Costo unitario'] = Number(v('fxCosto'));
    if (!(ed['Piezas compradas'] >= 1)) { $('fxErr').textContent = 'Las piezas deben ser al menos 1.'; return false; }
    if (!(ed['Precio venta'] > 0)) { $('fxErr').textContent = 'Escribe el precio de venta.'; return false; }
    const cambios = Object.keys(ed).filter(k => String(ed[k] ?? '') !== String(a[k] ?? ''));
    if (!cambios.length) { toast('Sin cambios'); return; }
    const dPz = ed['Piezas compradas'] - Number(a['Piezas compradas'] || 0);
    const row = {ID: a.ID, SKU: a.SKU, Rev: Date.now()}; cambios.forEach(k => { row[k] = ed[k]; a[k] = ed[k]; });
    out.push({kind: 'ediciones', row});
    // que se vea igual en este dispositivo sin esperar al catálogo
    const p = cat.productos.find(x => x[0] === a.SKU);
    if (p) { p[1] = a['Descripción']; p[5] = a.Color; p[7] = a['Precio venta']; if (dPz) { p[8] += dPz; p[14] = (p[14] || 0) + dPz; } put('cat', cat); }
    for (const l of labels) if (l.sku === a.SKU && l.row) Object.assign(l.row, {'Descripción': a['Descripción'], Color: a.Color, Precio: a['Precio venta']});
    put('altas', altas); put('out', out); put('labels', labels); rebuildIndex(); drawNav(); drawView(); sync();
    toast(a.SKU + ' corregido'); }, 'Guardar cambios');
}
function check(r) {
  if (!r.clase) return 'Elige la clase.';
  if (!r.tipo) return 'Elige o escribe el tipo.';
  if (!r.talla) return 'Elige la talla o unidad.';
  if (!(r.pzas > 0)) return 'Las piezas deben ser al menos 1.';
  if (!(r.precio > 0)) return 'Falta el precio de venta.';
  if (draft.cons && !r.consig) return 'Elige de quién es la mercancía en consigna.';
  if (!draft.cons && !r.origen) return 'Elige dónde se compró.';
  if (!draft.cons && !(r.costo > 0)) return 'Falta el costo por pieza.';
  return '';
}
function toProdRow(r, folio, id) {
  return {ID: id, Folio: folio, SKU: folio + ini(r.clase) + ini(r.sexo) + ini(r.talla), 'Descripción': r.desc || [r.tipo, r.color].filter(Boolean).join(' '),
    Clase: r.clase, Tipo: r.tipo, Sexo: r.sexo, 'Talla / Unidad': r.talla, Color: r.color, Origen: r.origen, Consignatario: r.consig,
    'Fecha alta': r.fecha, 'Piezas compradas': r.pzas, 'Costo unitario': r.costo, 'Precio venta': r.precio, Capturista: cfg.who};
}
function saveAlta(keep) {
  const r = altaRow(), e = check(r);
  $('err').textContent = e; if (e) return;
  if (draft.editing) {
    const a = altas.find(x => x.ID === draft.editingId);
    const o = out.find(x => x.kind === 'productos' && x.row.ID === draft.editingId);
    if (!a || !o) { $('err').textContent = 'Este producto ya se envió; corrígelo en la hoja de Google.'; return; }
    const oldSku = a.SKU;
    const row = toProdRow(r, a.Folio, a.ID);
    Object.assign(a, row); o.row = row;
    const l = labels.find(x => x.sku === oldSku); if (l) { l.sku = row.SKU; l.n = row['Piezas compradas']; }
    toast('Cambios guardados');
  } else {
    let folio = cfg.next;
    while (folios.has(folio)) folio++;
    const row = toProdRow(r, folio, uid());
    altas.push({...row, sent: false}); out.push({kind: 'productos', row});
    queueLabel(row, 'Alta');
    cfg.next = folio + 1;
    toast('Guardado ' + row.SKU + ' · ' + row['Piezas compradas'] + ' etiqueta(s) por imprimir');
  }
  const {fecha, fechaSet, origen, cons, consig} = draft;
  if (keep) { draft.talla = null; draft.oTalla = ''; draft.pzas = 1; }
  else { draft = {fecha, fechaSet, origen, cons, consig, pzas: 1}; $('qTipo').value = ''; $('qColor').value = ''; }
  put('altas', altas); put('out', out); put('labels', labels); put('cfg', cfg); put('draft', draft);
  rebuildIndex(); drawNav(); drawAlta(); sync();
  if (!keep) window.scrollTo(0, 0);
}
$('f').addEventListener('submit', e => { e.preventDefault(); saveAlta(false); });
$('saveSame').onclick = () => saveAlta(true);
$('clear').onclick = () => { draft = {fecha: today(), fechaSet: today(), pzas: 1}; $('err').textContent = ''; put('draft', draft); drawAlta(); };
$('qTipo').addEventListener('input', drawAlta);
$('qColor').addEventListener('input', drawAlta);
for (const k of ['desc', 'fecha', 'pzas', 'costo', 'precio', 'oTipo', 'oTalla', 'oColor']) $(k).addEventListener('input', e => { draft[k] = e.target.value; if (k === 'fecha') draft.fechaSet = today(); put('draft', draft); drawAlta(); });
$('isCons').addEventListener('change', e => { draft.cons = e.target.checked; put('draft', draft); drawAlta(); });
$('pMinus').onclick = () => { draft.pzas = Math.max(1, (parseInt(draft.pzas) || 1) - 1); put('draft', draft); drawAlta(); };
$('pPlus').onclick = () => { draft.pzas = (parseInt(draft.pzas) || 0) + 1; put('draft', draft); drawAlta(); };

/* =========================================================== RESURTIR
   Un "modelo" = misma clase, tipo, para quién, descripción y consignatario. Cada compra es un lote con su SKU,
   costo, precio y capturista, para que la utilidad de cada pieza salga con lo que costó ese lote. */
let amode = get('amode', 'nuevo');
let rd = get('rdraft', {key: null, lines: [], origen: '', fecha: '', xt: [], xc: []});
const rsF = {q: '', clase: '', sort: 'agot', mine: false};
const U = s => String(s || '').trim().toUpperCase();
function extraOf(p) { const d = U(p.desc); return !d || d === U(p.tipo) || d === U(autoDesc(p.tipo, p.color)) || d === U(p.clase) ? '' : d; }
const keyOf = p => [p.clase, U(p.tipo), U(p.sexo), extraOf(p), p.consig || ''].join('|');
const folioOf = sku => +((/^\d+/.exec(sku) || [0])[0]);
const newer = (a, b) => (String(a.fecha) > String(b.fecha) || (String(a.fecha) === String(b.fecha) && folioOf(a.sku) > folioOf(b.sku))) ? a : b;
function buildModels() {
  if (models) return models;
  const m = new Map();
  for (const p of index.values()) {
    if (!p.clase) continue;
    const k = keyOf(p);
    let o = m.get(k);
    if (!o) m.set(k, o = {key: k, clase: p.clase, tipo: p.tipo, sexo: p.sexo, consig: p.consig || '', extra: extraOf(p), lots: [], exist: 0, sold: 0, last: p, mine: false, hay: ''});
    o.lots.push(p); o.exist += Math.max(0, p.exist); if (p.comp > 0) o.sold += Math.max(0, p.comp - p.exist);
    o.last = newer(p, o.last); if (p.capt && p.capt === cfg.who) o.mine = true;
  }
  for (const o of m.values()) {
    o.desc = o.extra ? o.last.desc : '';
    o.hay = U([o.tipo, o.extra, o.consig, ...o.lots.map(l => l.sku + ' ' + l.color + ' ' + l.talla)].join(' '));
  }
  return (models = m);
}
const mTitle = o => [o.tipo || o.clase, o.extra ? o.last.desc : ''].filter(Boolean).join(' · ');
const mSub = o => [o.clase.charAt(0) + o.clase.slice(1).toLowerCase(), o.sexo && o.sexo !== 'NA' ? o.sexo.toLowerCase() : '', o.consig ? 'consigna ' + o.consig : ''].filter(Boolean).join(' · ');
function drawRes() {
  const M = buildModels();
  const o = rd.key && M.get(rd.key);
  if (rd.key && !o && !rd.lines.length) rd.key = null;
  $('rsListView').hidden = !!rd.key; $('rsModelView').hidden = !rd.key;
  if (rd.key) return drawModel(o || {key: rd.key, lots: [], exist: 0, sold: 0, tipo: '', clase: '', extra: '', consig: '', last: {}});
  chips($('rsClase'), ['Todas', ...CLASES], rsF.clase || 'Todas', 'rsclase');
  $('rsSort').value = rsF.sort; $('rsMine').checked = rsF.mine;
  if (document.activeElement !== $('rsQ')) $('rsQ').value = rsF.q;
  const q = U(rsF.q).split(/\s+/).filter(Boolean);
  let L = [...M.values()].filter(o => (!rsF.clase || o.clase === rsF.clase) && (!rsF.mine || o.mine) && q.every(w => o.hay.includes(w)));
  const by = {agot: (a, b) => (a.exist > 0) - (b.exist > 0) || b.sold - a.sold || String(b.last.fecha).localeCompare(String(a.last.fecha)),
    vend: (a, b) => b.sold - a.sold || a.exist - b.exist, rec: (a, b) => String(b.last.fecha).localeCompare(String(a.last.fecha)) || folioOf(b.last.sku) - folioOf(a.last.sku)};
  L.sort(by[rsF.sort]);
  const n = L.length; L = L.slice(0, 60);
  $('rsCount').textContent = !index.size ? 'El catálogo está vacío: conecta la app y actualiza el catálogo en Envíos.' : n > 60 ? `Mostrando 60 de ${n} modelos. Escribe para encontrar el tuyo.` : n + ' modelo(s)';
  $('rsModels').innerHTML = L.map(o => {
    const tallas = [...new Set(o.lots.map(l => l.talla).filter(Boolean))], colores = [...new Set(o.lots.map(l => l.color).filter(Boolean))];
    return `<li class="pick" data-rsopen="${esc(o.key)}"><div><div class="t">${esc(mTitle(o))}</div><div class="s">${esc(mSub(o))} · ${tallas.length} talla(s) · ${colores.length} color(es) · ${o.lots.length} lote(s)</div></div>
      <div class="n"><span class="stock${o.exist ? '' : ' z'}">${o.exist ? o.exist + ' pz' : 'Agotado'}</span><br><span class="mut">${o.sold ? 'vendidas ' + o.sold : '&nbsp;'}</span></div></li>`;
  }).join('') || '<li class="empty">No encontré modelos con ese filtro. Si es algo que nunca habían comprado, usa "Producto nuevo".</li>';
}
function openModel(k) {
  if (rd.key && rd.key !== k && rd.lines.length) return ask('¿Cambiar de modelo?', '<p>Tienes piezas sin guardar en el resurtido actual. Si cambias, se descartan.</p>', () => { setModel(k); }, 'Cambiar');
  setModel(k);
}
function setModel(k) {
  const o = buildModels().get(k); if (!o) return;
  const ml = o.lots.filter(l => l.capt === cfg.who), mine = ml.length ? ml.reduce(newer) : null;
  rd = {key: k, lines: [], origen: o.consig ? 'Consigna' : ((mine || o.last).origen || ''), fecha: today(), xt: [], xc: []};
  putRd(); stopCam(); drawAlta(); window.scrollTo(0, 0);
}
function putRd() { put('rdraft', rd); }
function cellLots(o, t, c) { return o.lots.filter(l => (l.talla || '') === t && (l.color || '') === c); }
function suggestFor(o, t, c) {
  const pick = arr => arr.length ? arr.reduce(newer) : null;
  const cell = cellLots(o, t, c), meC = cell.filter(l => l.capt === cfg.who), me = o.lots.filter(l => l.capt === cfg.who);
  const cs = pick(meC.filter(l => +l.costo > 0)) || pick(me.filter(l => +l.costo > 0)) || pick(cell.filter(l => +l.costo > 0)) || pick(o.lots.filter(l => +l.costo > 0));
  const ps = pick(cell) || (o.lots.length ? o.lots.reduce(newer) : null);
  return {costo: o.consig ? '' : (cs ? +cs.costo : ''), precio: ps ? +ps.precio : '', de: cs ? (cs.capt === cfg.who ? 'tu última compra' : 'la última compra de ' + (cs.capt || 'otra persona')) : ''};
}
/* precio sugerido: costo × markup típico de la clase; si la clase no tiene, el mismo margen de la última compra del modelo */
function sugPrecio(o, costo) {
  const c = +costo; if (!(c > 0) || o.consig) return null;
  let mk = CAT.markup[o.clase], why = `costo × ${mk}, lo típico en ${String(o.clase).toLowerCase()}`;
  if (!mk) { const ref = o.lots.filter(l => +l.costo > 0 && +l.precio > 0); if (!ref.length) return null; const r = ref.reduce(newer); mk = +r.precio / +r.costo; why = 'mismo margen que la última compra'; }
  return {v: Math.ceil(c * mk / 5) * 5, why};
}
function drawModel(o) {
  $('rsTitle').textContent = mTitle(o) || 'Modelo'; $('rsSub').textContent = mSub(o);
  $('rsFigs').innerHTML = [['Hay hoy', o.exist], ['Vendidas', o.sold], ['Lotes', o.lots.length], ['Precio actual', o.last && o.last.precio ? money(o.last.precio) : '—']]
    .map(([a, b]) => `<div><b>${esc(b)}</b><span>${a}</span></div>`).join('');
  const ord = (list, ref) => [...list].sort((a, b) => { const ia = ref.indexOf(a), ib = ref.indexOf(b); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b); });
  const T = ord([...new Set([...o.lots.map(l => l.talla || ''), ...rd.xt, ...rd.lines.map(l => l.t)])], CAT.tallas[o.clase] || []);
  const C = ord([...new Set([...o.lots.map(l => l.color || ''), ...rd.xc, ...rd.lines.map(l => l.c)])], CAT.colores);
  const q = (t, c) => rd.lines.filter(l => l.t === t && l.c === c).reduce((a, l) => a + l.pz, 0);
  $('rsMx').innerHTML = `<thead><tr><th></th>${C.map(c => `<th>${esc(c || 'Sin color')}</th>`).join('')}</tr></thead><tbody>` + T.map(t => `<tr><th class="r">${esc(t || '—')}</th>${C.map(c => {
    const ls = cellLots(o, t, c), ex = ls.reduce((a, l) => a + Math.max(0, l.exist), 0), n = q(t, c);
    const cls = !ls.length ? 'no' : ex ? '' : 'z';
    const tip = ls.length ? `${t} · ${c}: hay ${ex}` : `${t} · ${c}: nunca comprado`;
    return `<td><button type="button" class="${cls}${n ? ' on' : ''}" data-rsadd="${esc(t)}" data-c="${esc(c)}" aria-label="${esc(tip)}${n ? ', agregar: ' + n : ''}">${ls.length ? ex : '+'}${n ? `<i>+${n}</i>` : ''}</button></td>`; }).join('')}</tr>`).join('') + '</tbody>';
  const tl = (CAT.tallas[o.clase] || []).filter(x => !T.includes(x)), cl = CAT.colores.filter(x => !C.includes(x));
  $('rsAddT').innerHTML = '<option value="">Elegir…</option>' + tl.map(x => `<option>${esc(x)}</option>`).join('');
  $('rsAddC').innerHTML = '<option value="">Elegir…</option>' + cl.map(x => `<option>${esc(x)}</option>`).join('');
  const lots = [...o.lots].sort((a, b) => newer(a, b) === a ? -1 : 1);
  $('rsLots').innerHTML = lots.slice(0, 40).map(l => `<li><div><div class="t">${esc(l.sku)} · ${esc([l.talla, l.color].filter(Boolean).join(' · '))}</div>
    <div class="s">${esc(l.capt || 'Sin capturista')}${l.fecha ? ' · ' + esc(fmtF(String(l.fecha))) : ''}${o.consig ? '' : ' · costo ' + (+l.costo > 0 ? money(l.costo) : '—')} · precio ${money(l.precio)}${l.local ? ' · <b>en este teléfono</b>' : ''}</div></div>
    <div class="n"><span class="stock${l.exist > 0 ? '' : ' z'}">${l.exist > 0 ? 'quedan ' + l.exist : 'agotado'}</span></div></li>`).join('') + (lots.length > 40 ? `<li class="empty">… y ${lots.length - 40} lotes más.</li>` : '');
  // líneas por resurtir
  $('rsLines').innerHTML = rd.lines.map((l, i) => {
    const mg = !o.consig && l.costo > 0 && l.precio > 0 ? Math.round((l.precio - l.costo) / l.precio * 100) : null;
    return `<li><div><div class="t">${esc([l.t, l.c].filter(Boolean).join(' · ') || 'Pieza')}</div><div class="s">${l.edit ? 'costo de esta compra' : l.de ? 'costo sugerido de ' + esc(l.de) : o.consig ? 'consigna ' + esc(o.consig) : 'sin compras anteriores: escribe el costo'}</div></div>
    <div class="amt">${l.pz} pz${mg !== null ? `<br><span class="mut">margen ${mg}%</span>` : ''}</div>
    <div class="ctl"><div class="stepper"><button type="button" class="btn" data-rsq="${i}" data-d="-1" aria-label="Menos">−</button><input value="${l.pz}" data-rspz="${i}" inputmode="numeric" aria-label="Piezas"><button type="button" class="btn" data-rsq="${i}" data-d="1" aria-label="Más">+</button></div>
    ${o.consig ? '' : `<div><label for="rc${i}">Costo c/u</label><input id="rc${i}" data-rscosto="${i}" type="number" inputmode="decimal" value="${l.costo === '' ? '' : l.costo}" placeholder="0"></div>`}
    <div><label for="rp${i}">Precio venta</label><input id="rp${i}" data-rsprecio="${i}" type="number" inputmode="decimal" value="${l.precio === '' ? '' : l.precio}" placeholder="0"></div>
    <button type="button" class="btn ghost small" data-rsrm="${i}">Quitar</button></div>
    ${(() => { const sg = sugPrecio(o, l.costo); return sg ? `<div class="sugp">Precio sugerido <b>${money(sg.v)}</b> <span class="mut">(${esc(sg.why)})</span>${+l.precio === sg.v ? '' : ` <button type="button" class="btn small" data-rssug="${i}" data-v="${sg.v}">Usar ${money(sg.v)}</button>`}</div>` : ''; })()}</li>`; }).join('') || '<li class="empty">Toca una casilla de la tabla para agregar piezas de esa talla y color.</li>';
  $('rsOrigenBox').hidden = !!o.consig;
  const orig = ORIGEN.includes(rd.origen) || !rd.origen ? ORIGEN : [...ORIGEN, rd.origen];
  if (!o.consig) chips($('rsOrigen'), orig, rd.origen, 'rsorigen');
  if (rd.fechaSet !== today()) { rd.fecha = today(); rd.fechaSet = today(); putRd(); }
  if (document.activeElement !== $('rsFecha')) $('rsFecha').value = rd.fecha || today();
  const pz = rd.lines.reduce((a, l) => a + l.pz, 0), inv = rd.lines.reduce((a, l) => a + l.pz * (+l.costo || 0), 0);
  $('rsSave').disabled = !pz;
  $('rsSave').textContent = pz ? `Guardar ${rd.lines.length} lote(s) · ${pz} pz` : 'Guardar resurtido';
  $('rsHint').textContent = pz ? `Se crean ${rd.lines.length} SKU nuevos con folio desde ${cfg.next} a nombre de ${cfg.who}, y ${pz} etiqueta(s) por imprimir.${inv ? ' Inversión: ' + money(inv) + '.' : ''}` : '';
}
function rsAdd(t, c) {
  const o = buildModels().get(rd.key) || {lots: [], consig: ''};
  const l = rd.lines.find(x => x.t === t && x.c === c);
  if (l) l.pz++; else rd.lines.push({t, c, pz: 1, ...suggestFor(o, t, c)});
  if (navigator.vibrate) navigator.vibrate(30);
  putRd(); drawAlta();
}
function rsScan(code) {
  const p = index.get(U(code));
  if (!p) return toast('No encuentro ' + code + ' en el catálogo');
  stopCam(); openModel(keyOf(p)); toast('Modelo de ' + p.sku);
}
function saveRes() {
  const M = buildModels(), o = M.get(rd.key);
  if (!o) return;
  let e = '';
  if (!o.consig && !rd.origen) e = 'Elige dónde se compró.';
  for (const l of rd.lines) {
    if (!(l.pz > 0)) e = e || 'Revisa las piezas.';
    if (!o.consig && !(+l.costo > 0)) e = e || `Falta el costo de ${[l.t, l.c].filter(Boolean).join(' · ')}.`;
    if (!(+l.precio > 0)) e = e || `Falta el precio de ${[l.t, l.c].filter(Boolean).join(' · ')}.`;
  }
  $('rsErr').textContent = e; if (e) return;
  const skus = [];
  for (const l of rd.lines) {
    let folio = cfg.next; while (folios.has(folio)) folio++;
    const row = toProdRow({clase: o.clase, tipo: o.tipo, sexo: o.sexo || 'NA', talla: l.t, color: l.c, desc: o.desc, origen: o.consig ? 'Consigna' : rd.origen, consig: o.consig,
      fecha: rd.fecha || today(), pzas: l.pz, costo: o.consig ? '' : +l.costo, precio: +l.precio}, folio, uid());
    altas.push({...row, sent: false}); out.push({kind: 'productos', row});
    queueLabel(row, 'Resurtido');
    folios.add(folio); cfg.next = folio + 1; skus.push(row.SKU);
  }
  const pz = rd.lines.reduce((a, l) => a + l.pz, 0);
  rd.lines = []; rd.xt = []; rd.xc = [];
  put('altas', altas); put('out', out); put('labels', labels); put('cfg', cfg); putRd();
  rebuildIndex(); drawNav(); drawAlta(); sync();
  toast(`Resurtido guardado: ${skus.length} lote(s), ${pz} etiqueta(s) por imprimir`);
}
$('rsQ').addEventListener('input', e => { rsF.q = e.target.value; drawRes(); });
$('rsQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const p = index.get(U(e.target.value)); if (p) { e.target.value = ''; rsF.q = ''; openModel(keyOf(p)); } } });
$('rsSort').addEventListener('change', e => { rsF.sort = e.target.value; drawRes(); });
$('rsMine').addEventListener('change', e => { rsF.mine = e.target.checked; drawRes(); });
$('rsCam').onclick = () => camMode === 'res' ? stopCam() : startCam('res');
$('rsBack').onclick = () => {
  const back = () => { rd = {key: null, lines: [], origen: '', fecha: '', xt: [], xc: []}; putRd(); drawAlta(); window.scrollTo(0, 0); };
  if (rd.lines.length) return ask('¿Salir sin guardar?', '<p>Las piezas que agregaste a este resurtido se descartan.</p>', back, 'Salir');
  back();
};
$('rsClear').onclick = () => { if (!rd.lines.length) return; rd.lines = []; rd.xt = []; rd.xc = []; putRd(); drawAlta(); };
$('rsSave').onclick = saveRes;
$('rsFecha').addEventListener('input', e => { rd.fecha = e.target.value; rd.fechaSet = today(); putRd(); });
$('rsAddT').addEventListener('change', e => { if (e.target.value) { rd.xt.push(e.target.value); putRd(); drawAlta(); } });
$('rsAddC').addEventListener('change', e => { if (e.target.value) { rd.xc.push(e.target.value); putRd(); drawAlta(); } });

/* =========================================================== ETIQUETAS */
function lblHtml(p) {
  return `<div class="lbl"><div class="l1"><span>${esc(cfg.shop || '')}<br>${esc(p.talla ? (p.clase === 'ROPA' ? 'Talla ' : '') + p.talla : '')}</span><b>${money(p.precio)}</b></div>
    <div class="d">${esc(label(p))}</div><svg class="bc" data-code="${esc(p.sku)}"></svg></div>`;
}
function renderBarcodes(root) {
  if (!window.JsBarcode) return;
  root.querySelectorAll('svg.bc').forEach(s => { try { JsBarcode(s, s.dataset.code, {format: 'CODE128', width: 1.6, height: 34, fontSize: 13, margin: 0, textMargin: 1}); } catch (e) {} });
}
/* ---- etiquetas compartidas: lo que se captura en un dispositivo se puede imprimir en otro ---- */
function etqPush(row) { row.Rev = Date.now(); out.push({kind: 'etiquetas', row: {...row}}); }
function queueLabel(prow, origen) {
  const row = {ID: uid(), SKU: prow.SKU, Piezas: prow['Piezas compradas'], 'Descripción': prow['Descripción'], Clase: prow.Clase, Tipo: prow.Tipo,
    Talla: prow['Talla / Unidad'], Color: prow.Color, Precio: prow['Precio venta'], Origen: origen, Dispositivo: cfg.device || '', Capturista: prow.Capturista,
    Fecha: today(), Estado: 'Pendiente', 'Impresa en': '', 'Fecha impresión': ''};
  etqPush(row);
  labels.push({sku: row.SKU, n: row.Piezas, eid: row.ID, row});
}
const etqP = r => ({sku: String(r.SKU), desc: r['Descripción'], clase: r.Clase, tipo: r.Tipo, talla: r.Talla, color: r.Color, precio: +r.Precio || 0});
const lblP = l => index.get(l.sku) || (l.row ? etqP(l.row) : null);
let remote = {list: [], at: 0, err: ''};
async function fetchRemoteLabels(force) {
  if (!cfg.url) return;
  if (!navigator.onLine) { remote.err = 'Sin internet: no puedo consultar las de otros dispositivos.'; drawLabels(); return; }
  if (!force && Date.now() - remote.at < 60000) return;
  remote.err = 'Consultando…'; drawRemote();
  try {
    const j = await (await fetch(cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'accion=etiquetas&token=' + encodeURIComponent(cfg.token))).json();
    if (!j.ok) throw new Error(j.error || 'error');
    const yaHechas = new Set(out.filter(x => x.kind === 'etiquetas' && x.row.Estado !== 'Pendiente').map(x => x.row.ID));
    remote = {list: (j.etiquetas || []).filter(r => !yaHechas.has(r.ID)), at: Date.now(), err: ''};
    // lo de mi lista que ya se imprimió en otro dispositivo (y aquí ya se envió) se quita
    const pend = new Set(remote.list.map(r => r.ID)), enOut = new Set(out.filter(x => x.kind === 'etiquetas').map(x => x.row.ID));
    const antes = labels.length;
    labels = labels.filter(l => !l.eid || pend.has(l.eid) || enOut.has(l.eid));
    if (labels.length !== antes) { put('labels', labels); toast((antes - labels.length) + ' etiqueta(s) ya se imprimieron en otro dispositivo'); drawNav(); }
  } catch (e) { remote.at = Date.now(); remote.err = 'No se pudo consultar la hoja. ¿Ya actualizaste el script?'; }
  drawLabels();
}
function traerEtq(ids) {
  let n = 0;
  for (const r of remote.list) {
    if (ids && !ids.includes(r.ID)) continue;
    if (labels.some(l => l.eid === r.ID)) continue;
    labels.push({sku: String(r.SKU), n: +r.Piezas || 1, eid: r.ID, row: r}); n++;
  }
  put('labels', labels); drawNav(); drawLabels(); if (n) toast(n + ' producto(s) agregados a tu lista');
}
function marcarImpresas() {
  const hechas = new Set();
  for (const l of labels) if (l.eid && l.row) { etqPush({...l.row, Estado: 'Impresa', 'Impresa en': cfg.device || 'otro dispositivo', 'Fecha impresión': today()}); hechas.add(l.eid); }
  remote.list = remote.list.filter(r => !hechas.has(r.ID)); // ya no se muestran como pendientes aquí
  put('out', out); sync().then(() => { remote.at = 0; if (view === 'etiquetas') fetchRemoteLabels(true); });
}
function drawRemote() {
  const mine = new Set(labels.map(l => l.eid).filter(Boolean));
  for (const x of out) if (x.kind === 'etiquetas' && x.row.Estado !== 'Pendiente') mine.add(x.row.ID); // impresas o descartadas que aún se están enviando
  const L = remote.list.filter(r => !mine.has(r.ID));
  $('lblRemoteMsg').textContent = remote.err || (L.length ? `${L.length} producto(s) dados de alta en otros dispositivos esperan su etiqueta.` : remote.at ? 'No hay etiquetas pendientes en otros dispositivos.' : 'Lo que se da de alta o se resurte en cualquier teléfono aparece aquí para imprimirlo desde este dispositivo.');
  $('lblRemoteList').innerHTML = L.map(r => `<li><div><div class="t">${esc(r.SKU)} · ${r.Piezas} etiqueta(s)</div><div class="s">${esc(label(etqP(r)))} · ${money(r.Precio)}<br>${esc(r.Origen || '')} en ${esc(r.Dispositivo || 'otro dispositivo')}${r.Capturista ? ' por ' + esc(r.Capturista) : ''} · ${esc(fmtF(String(r.Fecha || '')))}</div></div>
    <div class="n"><button type="button" class="btn small main" data-etqget="${esc(r.ID)}">Traer</button><br><button type="button" class="btn small ghost" data-etqdesc="${esc(r.ID)}" style="margin-top:6px">Descartar</button></div></li>`).join('');
  $('lblRemoteAct').hidden = L.length < 2;
}
$('lblRemoteRef').onclick = () => busy($('lblRemoteRef'), 'Consultando…', () => fetchRemoteLabels(true));
$('lblRemoteAll').onclick = () => traerEtq(null);

function drawLabels() {
  drawRemote();
  $('lblFmt').value = cfg.fmt || 'thermal';
  $('lblList').innerHTML = labels.map((l, i) => { const p = lblP(l) || {sku: l.sku, precio: 0};
    return `<li><div><div class="t">${esc(l.sku)}</div><div class="s">${esc(label(p))}${p.talla ? ' · ' + esc(p.talla) : ''} · ${money(p.precio)}</div></div>
    <div class="n"><div class="stepper"><button type="button" class="btn" data-lq="${i}" data-d="-1" aria-label="Menos">−</button><input value="${l.n}" data-ln="${i}" inputmode="numeric" style="width:56px" aria-label="Cantidad"><button type="button" class="btn" data-lq="${i}" data-d="1" aria-label="Más">+</button></div></div>
    <div class="ops"><button type="button" class="btn small ghost" data-lrm="${i}">Quitar</button></div></li>`; }).join('') || '<li class="empty">No hay etiquetas por imprimir. Al dar de alta productos aparecen aquí.</li>';
  const n = labels.reduce((a, l) => a + l.n, 0);
  $('lblFigs').innerHTML = `<div><b>${n}</b><span>Etiquetas</span></div><div><b>${(cfg.fmt === 'sheet') ? Math.ceil(n / 30) : n}</b><span>${cfg.fmt === 'sheet' ? 'Hojas' : 'Etiquetas térmicas'}</span></div>`;
  const first = labels[0] && lblP(labels[0]);
  $('lblPrev').innerHTML = first ? lblHtml(first) : '<span class="hint">Sin etiquetas.</span>';
  renderBarcodes($('lblPrev'));
  $('printBtn').disabled = !n;
}
$('lblFmt').addEventListener('change', e => { cfg.fmt = e.target.value; put('cfg', cfg); drawLabels(); });
$('lblIn').addEventListener('input', e => suggest(e.target.value, $('lblSugg'), 'lsel'));
$('lblIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('lblAdd').click(); } });
$('lblAdd').onclick = () => { const v = $('lblIn').value.trim().toUpperCase(); const r = search(v); const sku = index.has(v) ? v : (r.length === 1 ? r[0].sku : ''); if (!sku) return toast('Elige un producto de la lista'); addLabel(sku); };
// al reimprimir, propone tantas etiquetas como piezas se dieron de alta o resurtieron en ese lote (SKU)
function addLabel(sku) {
  const l = labels.find(x => x.sku === sku), p = index.get(sku), n = Math.max(1, Math.round(+(p && p.comp) || 1));
  if (l) l.n++; else { labels.push({sku, n}); if (n > 1) toast(`${sku}: ${n} etiquetas (una por pieza del lote). Ajusta con − / +`); } put('labels', labels); $('lblIn').value = ''; $('lblSugg').hidden = true; drawNav(); drawLabels(); }
$('lblClear').onclick = () => { if (!labels.length) return; ask('¿Vaciar la lista de etiquetas?', '<p>Las quito solo de este dispositivo. Las que vienen de altas siguen pendientes para imprimirse en otro (por ejemplo, la Mac). Los productos no se borran.</p>', () => { labels = []; put('labels', labels); drawNav(); drawLabels(); }); };
$('printBtn').onclick = () => {
  const pr = $('print'); const fmt = cfg.fmt || 'thermal';
  pr.className = fmt;
  const items = []; labels.forEach(l => { const p = lblP(l); if (p) for (let i = 0; i < l.n; i++) items.push(p); });
  pr.innerHTML = items.map(lblHtml).join('');
  renderBarcodes(pr);
  let ps = document.getElementById('pageStyle'); if (!ps) { ps = document.createElement('style'); ps.id = 'pageStyle'; document.head.appendChild(ps); }
  ps.textContent = fmt === 'thermal' ? '@page{size:50mm 25mm;margin:0}' : '@page{size:letter;margin:.5in .19in}';
  setTimeout(() => {
    window.print();
    ask('¿Salieron bien las etiquetas?', '<p>Si sí, vacío la lista y las marco como impresas para que ya no aparezcan en los otros dispositivos.</p>', () => { marcarImpresas(); labels = []; put('labels', labels); drawNav(); drawLabels(); }, 'Sí, vaciar');
  }, 150);
};

/* =========================================================== ENVÍOS */
let syncing = false;
async function sync(force) {
  if (syncing || !cfg.url || !cfg.token) { drawSync(); return; }
  if (!navigator.onLine && !force) { drawSync(); return; }
  syncing = true; drawSync();
  try {
    while (out.length) {
      const batch = out.slice(0, 300);
      const body = {token: cfg.token, productos: batch.filter(x => x.kind === 'productos').map(x => x.row), ventas: batch.filter(x => x.kind === 'ventas').map(x => x.row),
        apartados: batch.filter(x => x.kind === 'apartados').map(x => x.row), abonos: batch.filter(x => x.kind === 'abonos').map(x => x.row),
        etiquetas: batch.filter(x => x.kind === 'etiquetas').map(x => x.row), clientes: batch.filter(x => x.kind === 'clientes').map(x => x.row),
        ediciones: batch.filter(x => x.kind === 'ediciones').map(x => x.row)};
      const res = await fetch(cfg.url, {method: 'POST', body: JSON.stringify(body), headers: {'Content-Type': 'text/plain;charset=utf-8'}});
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || 'Error del servidor');
      const ok = new Set(j.aceptados || []);
      if (!ok.size) throw new Error('La hoja no aceptó los registros');
      const okKey = x => ['apartados', 'etiquetas', 'clientes', 'ediciones'].includes(x.kind) ? x.row.ID + '#' + x.row.Rev : x.row.ID;
      const antes = out.length;
      out = out.filter(x => !ok.has(okKey(x)));
      if (out.length === antes) throw new Error('La hoja no aceptó los registros (¿falta actualizar el script?)');
      const now = Date.now();
      for (const a of apart) { if (ok.has(a.id + '#' + a.rev)) a.sentAt = now; for (const b of a.abonos) if (ok.has(b.ID)) { b.sent = true; b.sentAt = now; } }
      put('apart', apart);
      for (const c of clientes) if (ok.has(c.id + '#' + c.rev)) c.sentAt = now;
      put('clientes', clientes);
      for (const v of ventas) if (ok.has(v.ID)) { v.sent = true; v.sentAt = now; }
      for (const a of altas) if (ok.has(a.ID)) { a.sent = true; a.sentAt = now; }
      put('out', out); put('ventas', ventas); put('altas', altas);
    }
    const age = cat.fetchedAt ? Date.now() - cat.fetchedAt : Infinity;
    if (force === true || age > 10 * 60e3) await fetchCat(); // el catálogo solo se baja si tiene más de 10 min o si se pide
    st.last = new Date().toISOString(); st.err = ''; put('st', st);
  } catch (e) {
    st.err = navigator.onLine ? String(e.message || e) : 'Sin internet'; put('st', st);
    if (/Token incorrecto/i.test(st.err) && cfg.token) { syncing = false; desconectar('La hoja ya no acepta este dispositivo (cambiaron el token). Pide el enlace de configuración nuevo.'); return; }
  } finally {
    syncing = false; rebuildIndex(); drawNav(); drawView();
  }
}
async function fetchCat() {
  const u = cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'accion=catalogo&token=' + encodeURIComponent(cfg.token);
  const res = await fetch(u); const j = await res.json();
  if (!j.ok) throw new Error(j.error || 'No se pudo leer el catálogo');
  cat = {productos: j.productos || [], vendedoras: j.vendedoras || [], consignatarios: j.consignatarios || [], maxFolio: j.maxFolio || {}, hora: j.hora || new Date().toISOString(), fetchedAt: Date.now()};
  put('cat', cat);
  if (Array.isArray(j.apartados)) mergeApartados(j.apartados, cat.fetchedAt);
  if (Array.isArray(j.clientes)) mergeClientes(j.clientes);
  const base = Math.floor((WHO[cfg.who] || cfg.next) / 10000) * 10000;
  const mx = Number(cat.maxFolio[base] || 0);
  if (mx >= cfg.next) { cfg.next = mx + 1; put('cfg', cfg); }
}
function drawSync() {
  const dot = $('syncDot'), txt = $('syncTxt');
  if (!cfg.url) { dot.className = 'dot err'; txt.textContent = 'Sin conectar'; }
  else if (syncing) { dot.className = 'dot wait'; txt.textContent = 'Enviando…'; }
  else if (out.length) { dot.className = 'dot wait'; txt.textContent = out.length + ' por enviar'; }
  else if (st.err) { dot.className = 'dot err'; txt.textContent = st.err.slice(0, 24); }
  else { dot.className = 'dot ok'; txt.textContent = 'Al día'; }
  $('setupBanner').hidden = !!cfg.url;
}
function drawEnvios() {
  const nv = out.filter(x => x.kind === 'ventas').length, np = out.filter(x => x.kind === 'productos').length, na = out.length - nv - np;
  const last = st.last ? new Date(st.last).toLocaleString('es-MX', {dateStyle: 'short', timeStyle: 'short'}) : 'nunca';
  const ch = cat.fetchedAt ? new Date(cat.fetchedAt).toLocaleString('es-MX', {dateStyle: 'short', timeStyle: 'short'}) : 'nunca';
  $('sendFigs').innerHTML = [['Ventas por enviar', nv], ['Productos por enviar', np], ...(na ? [['Otros movimientos', na]] : []), ['Último envío', last], ['Catálogo del', ch], ['Productos en catálogo', index.size]]
    .map(([a, b]) => `<div><b>${esc(b)}</b><span>${a}</span></div>`).join('');
  $('sendMsg').textContent = !cfg.url ? 'Configura la conexión en Ajustes.' : st.err ? 'Último intento: ' + st.err : (navigator.onLine ? 'Conectado.' : 'Sin internet: se enviará solo cuando vuelva la señal.');
  const oTxt = x => x.kind === 'ventas' ? ['Venta · ' + x.row.SKU, x.row.Ticket + ' · ' + x.row.Piezas + ' pz · ' + money(x.row['Precio cobrado'])]
    : x.kind === 'productos' ? ['Producto · ' + x.row.SKU, x.row['Descripción']]
    : x.kind === 'apartados' ? ['Apartado · ' + x.row.Folio, x.row.Cliente + ' · ' + x.row.Estado + ' · ' + money(x.row.Total)]
    : x.kind === 'etiquetas' ? ['Etiqueta · ' + x.row.SKU, x.row.Estado + ' · ' + x.row.Piezas + ' pz']
    : x.kind === 'clientes' ? ['Cliente · ' + x.row.Nombre, x.row.Intereses || 'sin intereses']
    : x.kind === 'ediciones' ? ['Corrección · ' + x.row.SKU, Object.keys(x.row).filter(k => !['ID', 'SKU', 'Rev'].includes(k)).join(', ')]
    : [x.row.Tipo + ' · ' + x.row.Folio, money(x.row.Monto) + (x.row['Forma de pago'] ? ' · ' + x.row['Forma de pago'] : '')];
  $('outList').innerHTML = out.slice(-80).reverse().map(x => { const [a, b] = oTxt(x); return `<li><div><div class="t">${esc(a)}</div><div class="s">${esc(b)}</div></div><div class="n">${esc(x.row.Fecha || x.row['Fecha alta'])}</div></li>`; }).join('') || '<li class="empty">Nada pendiente.</li>';
}
$('sendNow').onclick = () => { if (!cfg.url) return go('ajustes'); busy($('sendNow'), 'Enviando…', () => sync('send')); };
$('catNow').onclick = () => { if (!cfg.url) return go('ajustes'); busy($('catNow'), 'Actualizando…', () => sync(true)); };
$('syncBtn').onclick = () => go('envios');
$('csvPend').onclick = () => {
  const v = out.filter(x => x.kind === 'ventas').map(x => x.row), p = out.filter(x => x.kind === 'productos').map(x => x.row);
  if (!v.length && !p.length) return toast('No hay pendientes');
  const tag = (cfg.device || 'app').replace(/\s+/g, '_') + '_' + today();
  if (v.length) saveCsv('ventas_' + tag + '.csv', VENTA_COLS, v);
  if (p.length) setTimeout(() => saveCsv('productos_' + tag + '.csv', PROD_COLS, p), 600);
};
async function saveCsv(name, cols, rows) {
  const q = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const body = '﻿' + [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\r\n');
  const file = new File([body], name, {type: 'text/csv'});
  try { if (navigator.canShare && navigator.canShare({files: [file]})) { await navigator.share({files: [file], title: name}); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('CSV guardado: ' + name);
}

/* =========================================================== AJUSTES */
function drawAjustes() {
  $('cfUrl').value = cfg.url || ''; $('cfTok').value = cfg.token || ''; $('cfDev').value = cfg.device || '';
  $('cfWho').innerHTML = Object.keys(WHO).map(w => `<option>${esc(w)}</option>`).join(''); $('cfWho').value = cfg.who;
  $('cfFolio').value = cfg.next; $('cfShop').value = cfg.shop || '';
  drawSeguridad();
}
$('cfSave').onclick = () => busy($('cfSave'), 'Probando…', guardarAjustes);
async function guardarAjustes() {
  cfg.url = $('cfUrl').value.trim(); cfg.token = $('cfTok').value.trim(); cfg.device = $('cfDev').value.trim(); put('cfg', cfg);
  if (!cfg.url) return;
  $('cfMsg').textContent = 'Probando…';
  try {
    const r = await fetch(cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'accion=ping&token=' + encodeURIComponent(cfg.token));
    const j = await r.json();
    $('cfMsg').textContent = j.ok ? 'Conectado. Descargando catálogo…' : 'La hoja respondió: ' + (j.error || 'error');
    if (j.ok) { await sync(true); $('cfMsg').textContent = 'Conectado. Catálogo con ' + index.size + ' productos.'; }
  } catch (e) { $('cfMsg').textContent = 'No se pudo conectar: revisa la URL o la señal.'; }
};
$('cfLink').onclick = async () => {
  const data = btoa(unescape(encodeURIComponent(JSON.stringify({url: $('cfUrl').value.trim(), token: $('cfTok').value.trim()}))));
  const link = location.origin + location.pathname + '#cfg=' + data;
  try { await navigator.clipboard.writeText(link); toast('Enlace copiado. Mándalo por WhatsApp a quien vaya a usar la app.'); }
  catch (e) { ask('Enlace de configuración', `<p>Copia este enlace:</p><input value="${esc(link)}" readonly onclick="this.select()">`, () => {}, 'Listo'); }
};
$('cfApply').onclick = async () => {
  const m = $('cfPaste').value.trim().match(/#cfg=([A-Za-z0-9+/=]+)/);
  if (!m) return toast('Ese enlace no trae configuración');
  try {
    const o = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
    if (!o.url) throw new Error();
    $('cfUrl').value = o.url; $('cfTok').value = o.token || ''; $('cfPaste').value = '';
    $('cfSave').click();
  } catch (e) { toast('Enlace de configuración inválido'); }
};
$('cfWho').addEventListener('change', e => {
  cfg.who = e.target.value;
  const base = WHO[cfg.who]; const k = Math.floor(base / 10000) * 10000;
  const used = Math.max(Number(cat.maxFolio[k] || 0), ...altas.map(a => a.Folio).filter(f => f >= base && f < base + 9999));
  cfg.next = used >= base ? used + 1 : base; put('cfg', cfg); drawAjustes();
});
$('cfFolio').addEventListener('change', e => { const n = parseInt(e.target.value); if (n > 0) { cfg.next = n; put('cfg', cfg); } });
$('cfShop').addEventListener('input', e => { cfg.shop = e.target.value; put('cfg', cfg); });
$('cfDev').addEventListener('change', e => { cfg.device = e.target.value.trim(); put('cfg', cfg); });

/* =========================================================== eventos globales */
document.addEventListener('click', ev => {
  const li = ev.target.closest('[data-rsopen]'); if (li) return openModel(li.dataset.rsopen);
  const b = ev.target.closest('button'); if (!b) return;
  const ds = b.dataset;
  if (ds.nav) return go(ds.nav);
  if (ds.vmode) { vmode = ds.vmode; drawVender(); return; }
  if (ds.etqget) return traerEtq([ds.etqget]);
  if (ds.etqdesc) { const r = remote.list.find(x => x.ID === ds.etqdesc); if (r) ask('¿Descartar esta etiqueta?', `<p>${esc(r.SKU)} ya no aparecerá como pendiente en ningún dispositivo.</p>`, () => { etqPush({...r, Estado: 'Descartada'}); remote.list = remote.list.filter(x => x.ID !== r.ID); put('out', out); sync(); drawLabels(); }, 'Descartar'); return; }
  if (ds.cmode) { cmode = ds.cmode; drawClientes(); return; }
  if (ds.cint) { const k = ds.cint, i = cf.int.indexOf(k); if (i >= 0) cf.int.splice(i, 1); else cf.int.push(k); drawCForm(); return; }
  if (ds.cintnew) { const t = prompt('Nuevo interés (por ejemplo: Tenis)'); if (t && t.trim()) { const k = t.trim(); if (!intereses().includes(k)) { extraInt.push(k); put('extraInt', extraInt); } if (!cf.int.includes(k)) cf.int.push(k); drawCForm(); } return; }
  if (ds.cedit) return cEdit(ds.cedit);
  if (ds.cwa) return cBienvenida(ds.cwa);
  if (ds.aint) { aSel = ds.aint; aMsgTouched = false; drawAvisar(); return; }
  if (ds.cbpick !== undefined) return cbPick(+ds.cbpick);
  if (ds.cbsin) return cbSinTicket();
  if (ds.cbforma) { cb.forma = ds.cbforma; cbSaveSt(); drawCambio(); return; }
  if (ds.cbrq !== undefined) { const l = cb.ret[+ds.cbrq]; l.pz = Math.min(l.max, l.pz + (+ds.d)); if (l.pz < 1) cb.ret.splice(+ds.cbrq, 1); cbSaveSt(); drawCambio(); return; }
  if (ds.cbrrm !== undefined) { cb.ret.splice(+ds.cbrrm, 1); cbSaveSt(); drawCambio(); return; }
  if (ds.cbnq !== undefined) { const l = cb.nue[+ds.cbnq]; if (+ds.d > 0) { const bq = bloqueo(l.sku, pzDe(cb.nue, l.sku) + 1); if (bq) return avisaBloqueo(bq); } l.pz += +ds.d; if (l.pz < 1) cb.nue.splice(+ds.cbnq, 1); cbSaveSt(); drawCambio(); return; }
  if (ds.cbnrm !== undefined) { cb.nue.splice(+ds.cbnrm, 1); cbSaveSt(); drawCambio(); return; }
  if (ds.apf) { apF.est = ds.apf; drawApart(); return; }
  if (ds.apab) return apAbonar(ds.apab);
  if (ds.apliq) return apLiquidar(ds.apliq);
  if (ds.apcan) return apCancelar(ds.apcan);
  if (ds.apven) return apVencer(ds.apven);
  if (ds.apwa) { const a = apart.find(x => x.id === ds.apwa); if (a) window.open(waLink(a.tel, apTexto(a)), '_blank'); return; }
  if (ds.amode) { amode = ds.amode; put('amode', amode); stopCam(); drawAlta(); return; }
  if (ds.rsadd !== undefined) return rsAdd(ds.rsadd, ds.c);
  if (ds.rsq !== undefined) { const l = rd.lines[+ds.rsq]; l.pz += +ds.d; if (l.pz < 1) rd.lines.splice(+ds.rsq, 1); putRd(); drawAlta(); return; }
  if (ds.rssug !== undefined) { rd.lines[+ds.rssug].precio = +ds.v; putRd(); drawAlta(); return; }
  if (ds.rsrm !== undefined) { rd.lines.splice(+ds.rsrm, 1); putRd(); drawAlta(); return; }
  if (ds.f === 'rsclase') { rsF.clase = ds.v === 'Todas' ? '' : ds.v; drawRes(); return; }
  if (ds.f === 'rsorigen') { rd.origen = ds.v; putRd(); drawAlta(); return; }
  if (ds.f) {
    const f = ds.f, v = ds.v;
    draft[f] = draft[f] === v && f !== 'clase' ? null : v;
    if (f === 'clase') { draft.tipo = null; draft.talla = null; $('qTipo').value = ''; if (v !== 'ROPA' && !draft.sexo) draft.sexo = 'NA'; }
    put('draft', draft); drawAlta();
    if (v === OTHER) { const el = $('o' + f.charAt(0).toUpperCase() + f.slice(1)); if (el) el.focus(); }
    return;
  }
  if (ds.fix) return editarEnviado(ds.fix);
  if (ds.edit) {
    const a = altas.find(x => x.ID === ds.edit); if (!a) return;
    const inL = (l, v) => (l || []).includes(v);
    draft = {clase: a.Clase, sexo: a.Sexo, desc: a['Descripción'] === [a.Tipo, a.Color].filter(Boolean).join(' ') ? '' : a['Descripción'], fecha: a['Fecha alta'], pzas: a['Piezas compradas'],
      costo: a['Costo unitario'], precio: a['Precio venta'], cons: !!a.Consignatario, consig: a.Consignatario, origen: a.Consignatario ? null : a.Origen,
      tipo: inL(CAT.tipos[a.Clase], a.Tipo) ? a.Tipo : OTHER, oTipo: a.Tipo, talla: inL(CAT.tallas[a.Clase], a['Talla / Unidad']) ? a['Talla / Unidad'] : OTHER, oTalla: a['Talla / Unidad'],
      color: !a.Color ? null : inL(CAT.colores, a.Color) ? a.Color : OTHER, oColor: a.Color, editing: a.SKU, editingId: a.ID};
    put('draft', draft); drawAlta(); window.scrollTo(0, 0); toast('Editando ' + a.SKU); return;
  }
  if (ds.del) {
    const a = altas.find(x => x.ID === ds.del); if (!a) return;
    return ask('¿Borrar ' + a.SKU + '?', '<p>Se quita de este teléfono y de los pendientes de envío.</p>', () => {
      altas = altas.filter(x => x.ID !== a.ID); out = out.filter(x => x.row.ID !== a.ID); labels = labels.filter(l => l.sku !== a.SKU);
      put('altas', altas); put('out', out); put('labels', labels); rebuildIndex(); drawNav(); drawAlta();
    });
  }
  if (ds.sel) { cartAdd(ds.sel); $('skuIn').value = ''; $('sugg').hidden = true; return; }
  if (ds.lsel) return addLabel(ds.lsel);
  if (ds.q !== undefined) { const l = cart[+ds.q]; if (+ds.d > 0) { const bq = bloqueo(l.sku, pzDe(cart, l.sku) + 1); if (bq) return avisaBloqueo(bq); } l.pz = Math.max(1, l.pz + (+ds.d)); saveCart(); drawVenta(); return; }
  if (ds.rm !== undefined) { cart.splice(+ds.rm, 1); saveCart(); drawVenta(); return; }
  if (ds.pago) { pago = ds.pago; put('pago', pago); drawVenta(); return; }
  if (ds.cancel) {
    const k = ds.cancel;
    return ask('¿Cancelar el ticket?', '<p>Se borra la venta de este teléfono y no se envía.</p>', () => {
      const ids = new Set(ventas.filter(v => v.Ticket === k && !v.sent).map(v => v.ID));
      ventas = ventas.filter(v => !ids.has(v.ID)); out = out.filter(x => !ids.has(x.row.ID));
      put('ventas', ventas); put('out', out); rebuildIndex(); drawNav(); drawVenta();
    });
  }
  if (ds.lq !== undefined) { const l = labels[+ds.lq]; l.n = Math.max(1, l.n + (+ds.d)); put('labels', labels); drawNav(); drawLabels(); return; }
  if (ds.lrm !== undefined) { labels.splice(+ds.lrm, 1); put('labels', labels); drawNav(); drawLabels(); return; }
});
document.addEventListener('change', ev => {
  const t = ev.target, d = t.dataset;
  if (d.pz !== undefined) {
    const l = cart[+d.pz], n = Math.max(1, parseInt(t.value) || 1), bq = n > l.pz ? bloqueo(l.sku, pzDe(cart, l.sku) - l.pz + n) : null;
    if (bq) avisaBloqueo(bq); else { l.pz = n; saveCart(); }
    drawVenta();
  }
  if (d.pr !== undefined) { cart[+d.pr].precio = Math.max(0, +t.value || 0); saveCart(); drawVenta(); }
  if (d.ds !== undefined) { cart[+d.ds].dsc = Math.max(0, +t.value || 0); saveCart(); drawVenta(); }
  if (d.rspz !== undefined) { rd.lines[+d.rspz].pz = Math.max(1, parseInt(t.value) || 1); putRd(); drawAlta(); }
  if (d.rscosto !== undefined) { rd.lines[+d.rscosto].costo = t.value === '' ? '' : Math.max(0, +t.value || 0); rd.lines[+d.rscosto].edit = true; putRd(); drawAlta(); }
  if (d.rsprecio !== undefined) { rd.lines[+d.rsprecio].precio = t.value === '' ? '' : Math.max(0, +t.value || 0); putRd(); drawAlta(); }
  if (d.cbpr !== undefined) { cb.nue[+d.cbpr].precio = Math.max(0, +t.value || 0); cbSaveSt(); drawCambio(); }
  if (d.ln !== undefined) { labels[+d.ln].n = Math.max(1, parseInt(t.value) || 1); put('labels', labels); drawNav(); drawLabels(); }
});
window.addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => { if (out.length) sync(); }, 60e3);

/* =========================================================== SEGURIDAD (PIN) */
let sec = get('sec', {h: '', salt: '', lockOpen: false, fails: 0, waitUntil: 0}), unlockedUntil = 0, pinCb = null, hiddenAt = 0;
const UNLOCK_MS = 5 * 60e3;
async function hashPin(pin, salt) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function pinOk() { return !sec.h || Date.now() < unlockedUntil; }
function pedirPin(msg, cb, cerrable = true) {
  pinCb = cb || null; $('lockMsg').textContent = msg; $('lockErr').textContent = ''; $('lockPin').value = '';
  $('lockCancel').hidden = !cerrable; $('lock').classList.add('on'); document.body.classList.add('locked');
  setTimeout(() => $('lockPin').focus(), 60);
}
function cerrarLock() { $('lock').classList.remove('on'); document.body.classList.remove('locked'); }
async function probarPin() {
  const now = Date.now();
  if (sec.waitUntil > now) { $('lockErr').textContent = `Demasiados intentos. Espera ${Math.ceil((sec.waitUntil - now) / 1000)} segundos.`; return; }
  const pin = $('lockPin').value.trim();
  if (await hashPin(pin, sec.salt) === sec.h) {
    sec.fails = 0; put('sec', sec); unlockedUntil = Date.now() + UNLOCK_MS; cerrarLock();
    const cb = pinCb; pinCb = null; if (cb) cb(); return;
  }
  sec.fails = (sec.fails || 0) + 1; $('lockPin').value = '';
  if (sec.fails >= 10) { put('sec', sec); desconectar('Se equivocaron 10 veces de PIN: borré los datos de este dispositivo.'); return; }
  if (sec.fails % 5 === 0) sec.waitUntil = Date.now() + 30e3;
  put('sec', sec);
  $('lockErr').textContent = `PIN incorrecto (${sec.fails} de 10). ` + (sec.fails >= 5 ? 'Al llegar a 10 se borran los datos de este dispositivo.' : '');
}
$('lockOk').onclick = probarPin;
$('lockPin').addEventListener('keydown', e => { if (e.key === 'Enter') probarPin(); });
$('lockCancel').onclick = () => { pinCb = null; cerrarLock(); };
$('lockForgot').onclick = () => {
  cerrarLock();
  ask('¿Olvidaste el PIN?', '<p>Puedo quitarlo, pero por seguridad también <b>borro la conexión y los datos de este dispositivo</b> (catálogo, clientes y apartados ya enviados). Las ventas y capturas que no se han enviado se conservan.</p><p>Después tendrás que pegar otra vez el <b>enlace de configuración</b> que te mande el administrador y poner un PIN nuevo.</p>',
    () => { desconectar('PIN quitado. Pega el enlace de configuración para volver a conectar.'); }, 'Borrar y quitar PIN');
  dlgNoCb = () => { if (sec.h && sec.lockOpen && !pinOk()) pedirPin('Escribe el PIN para usar la app', null, false); };
};
/* borra lo sensible del dispositivo; conserva lo que falta enviar */
function desconectar(msg) {
  cat = {productos: [], vendedoras: [], consignatarios: [], maxFolio: {}, hora: null}; put('cat', cat);
  clientes = []; put('clientes', clientes); apart = apart.filter(a => !a.sentAt || a.abonos.some(b => !b.sent)); put('apart', apart);
  remote = {list: [], at: 0, err: ''}; cfg.token = ''; put('cfg', cfg);
  sec = {h: '', salt: '', lockOpen: false, fails: 0, waitUntil: 0}; put('sec', sec); unlockedUntil = 0;
  st.err = 'Desconectado: falta el enlace de configuración'; put('st', st); cerrarLock(); rebuildIndex(); view = 'ajustes'; recordarView(view); limpiarUrl(); drawNav(); drawView(); $('cfMsg').textContent = msg; toast(msg);
}
function drawSeguridad() {
  $('secEstado').innerHTML = sec.h ? '<span class="badge ok">PIN activo</span>' : '<span class="badge wait">Sin PIN</span> Cualquiera que tome este teléfono puede ver la conexión.';
  $('secSet').textContent = sec.h ? 'Cambiar PIN' : 'Poner PIN'; $('secDel').hidden = !sec.h; $('secLockNow').hidden = !sec.h;
  $('secOpenRow').hidden = !sec.h; $('secOpen').checked = !!sec.lockOpen;
  $('cfTok').type = 'password';
}
$('secSet').onclick = () => {
  ask(sec.h ? 'Cambiar PIN' : 'Poner PIN', '<p>De 4 a 8 números. Quien no lo sepa no podrá abrir Ajustes ni ver la conexión.</p><label for="pin1">PIN nuevo</label><input id="pin1" type="password" inputmode="numeric" maxlength="8" autocomplete="off"><label for="pin2" style="margin-top:8px">Repítelo</label><input id="pin2" type="password" inputmode="numeric" maxlength="8" autocomplete="off"><p class="hint" id="pinErr" style="color:var(--warn)"></p>', () => {
    const a = $('pin1').value.trim(), b = $('pin2').value.trim();
    if (!/^\d{4,8}$/.test(a)) { $('pinErr').textContent = 'Usa de 4 a 8 números.'; return false; }
    if (a !== b) { $('pinErr').textContent = 'Los dos PIN no coinciden.'; return false; }
    if (/^(\d)\1+$/.test(a) || '0123456789'.includes(a) || '9876543210'.includes(a)) { $('pinErr').textContent = 'Ese PIN es muy fácil de adivinar (1234, 0000…). Elige otro.'; return false; }
    const salt = crypto.getRandomValues(new Uint32Array(2)).join('-');
    hashPin(a, salt).then(h => { sec = {...sec, h, salt, fails: 0, waitUntil: 0}; put('sec', sec); unlockedUntil = Date.now() + UNLOCK_MS; drawSeguridad(); toast('PIN guardado'); });
  }, 'Guardar PIN');
  setTimeout(() => $('pin1') && $('pin1').focus(), 60);
};
$('secDel').onclick = () => ask('¿Quitar el PIN?', '<p>Ajustes y la conexión quedarán a la vista de quien tome este teléfono.</p>', () => { sec = {h: '', salt: '', lockOpen: false, fails: 0, waitUntil: 0}; put('sec', sec); drawSeguridad(); toast('PIN quitado'); }, 'Quitar PIN');
$('secOpen').addEventListener('change', e => { sec.lockOpen = e.target.checked; put('sec', sec); toast(sec.lockOpen ? 'La app pedirá el PIN al abrirla' : 'La app ya no pedirá el PIN al abrirla'); });
$('secLockNow').onclick = () => { unlockedUntil = 0; go('vender'); if (sec.lockOpen) pedirPin('Escribe el PIN para usar la app', null, false); else toast('Ajustes bloqueado'); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (sec.h && hiddenAt && Date.now() - hiddenAt > UNLOCK_MS) { unlockedUntil = 0; if (sec.lockOpen) pedirPin('Escribe el PIN para usar la app', null, false); else if (view === 'ajustes') go('vender'); }
});

/* configuración por enlace (#cfg=...) */
function readCfgLink() {
  const m = location.hash.match(/^#cfg=(.+)$/); if (!m) return false;
  try { const o = JSON.parse(decodeURIComponent(escape(atob(m[1])))); if (o.url) { cfg.url = o.url; cfg.token = o.token || ''; put('cfg', cfg); toast('Conexión configurada'); view = 'ajustes'; } } catch (e) { toast('Enlace de configuración inválido'); }
  recordarView(view); limpiarUrl(); // quita el token de la dirección
  return true;
}
const cfgRecibida = readCfgLink();
if (sec.h && view === 'ajustes' && !cfgRecibida) { view = 'vender'; recordarView(view); }
limpiarUrl();
if (sec.h && sec.lockOpen && !cfgRecibida) setTimeout(() => pedirPin('Escribe el PIN para usar la app', null, false), 0);
window.addEventListener('hashchange', () => { if (readCfgLink()) { drawNav(); drawView(); sync(true); } });

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
$('installBanner').hidden = !!standalone || !/iphone|ipad|android/i.test(navigator.userAgent);

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

rebuildIndex(); drawNav(); drawView(); sync(); if (view === 'etiquetas') fetchRemoteLabels();
})();
