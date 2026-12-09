'use strict';
// Kiyim do'koni uchun Telegram bot (bir nechta sotuvchi, maxfiylik va tekshiruv bilan).
// Qo'shimcha kutubxona kerak emas (Node 18+).
const fs = require('fs');
const path = require('path');

function parseEnv(p) {
  const out = {};
  if (!fs.existsSync(p)) return out;
  for (const line of fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
// Ma'lumotlar papkasi: serverda doimiy disk (volume) ulangan joy bo'lishi kerak, aks holda qayta deployda hamma narsa o'chadi.
// Bo'sh bo'lsa — bot.js turgan papka (eski xatti-harakat).
const BASE_ENV = parseEnv(path.join(__dirname, '.env'));
const DATA_DIR = path.resolve(__dirname, process.env.DATA_DIR || BASE_ENV.DATA_DIR || '.');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { console.error(`DATA_DIR yaratilmadi (${DATA_DIR}): ${e.message}`); process.exit(1); }
// ustunlik: platforma (Render/Docker) env > paneldan saqlangan sozlamalar > .env fayl
const SAVED_ENV = DATA_DIR === __dirname ? {} : parseEnv(path.join(DATA_DIR, '.env'));
for (const src of [SAVED_ENV, BASE_ENV]) for (const [k, v] of Object.entries(src)) if (!process.env[k]) process.env[k] = v;

const TOKEN = process.env.BOT_TOKEN || '';
let ADMIN = String(process.env.ADMIN_ID || '');
const SETUP_CODE = process.env.SETUP_CODE || String(1000 + Math.floor(Math.random() * 9000));
// admin paneldan o'zgartiriladi (.env ga saqlanadi, qayta yoqish shart emas)
let SHOP = process.env.SHOP_NAME || 'Kiyim do‘koni';
let PHONE = process.env.SHOP_PHONE || '';
let PAY_NOTE = process.env.PAY_NOTE || 'To‘lov va yetkazish tafsilotlarini sotuvchi siz bilan kelishadi.';
let COMMISSION = Number(process.env.COMMISSION_PERCENT || 7);
let AD_COMMISSION = Number(process.env.AD_COMMISSION_PERCENT || COMMISSION + 5); // «Reklama» tarifi: mahsulotlar ro'yxat boshida
let SUB_PRICE = Number(process.env.SUB_PRICE || 100000); // «Oylik obuna» tarifi: oyiga shuncha so'm, komissiyasiz
let REF_PERCENT = Number(process.env.REF_PERCENT || 1); // do'st taklif qilgan odamga do'sti xaridining shuncha foizi
let BOT_USERNAME = '';
let RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 90);
let COMPLAINT_LIMIT = Number(process.env.COMPLAINT_LIMIT || 3);
let MAX_SELLERS = Number(process.env.MAX_SELLERS || 70); // tizim qulay ishlaydigan sotuvchilar soni
let PRODUCT_REVIEW = process.env.PRODUCT_REVIEW === '1'; // 1 = sotuvchi mahsulotini admin tekshiradi; 0 = darrov chiqadi
const needReview = (s) => PRODUCT_REVIEW && !s?.trusted;
let WELCOME = process.env.WELCOME_TEXT || '';
const API = (process.env.TG_API || 'https://api.telegram.org') + '/bot' + TOKEN;

if (!TOKEN) { console.error('BOT_TOKEN topilmadi. .env faylini to‘ldiring (README.md ga qarang).'); process.exit(1); }

const F = (n) => path.join(__dirname, n); // kod bilan keladigan fayllar
const D = (n) => path.join(DATA_DIR, n); // bot ishlaganda yoziladigan fayllar
// o'zgartiriladigan, lekin kod bilan ham keladigan fayl: avval ma'lumotlar papkasidan, bo'lmasa koddan
const DF = (n) => (fs.existsSync(D(n)) ? D(n) : F(n));
const PRODUCTS = D('products.json'), ORDERS = D('orders.json'), SELLERS = D('sellers.json'), COMPLAINTS = D('complaints.json'), CONSENTS = D('consents.json'), USERS = D('users.json');
// fayl yo'q bo'lsa — standart qiymat; buzuq bo'lsa — xato (aks holda keyingi yozish ma'lumotni o'chirib yuboradi)
const readJson = (f, d) => {
  if (!fs.existsSync(f)) return d;
  const s = fs.readFileSync(f, 'utf8').replace(/^﻿/, '');
  if (!s.trim()) return d;
  try { return JSON.parse(s); } catch (e) { throw new Error(`${path.basename(f)} fayli buzilgan, tuzating: ${e.message}`); }
};
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2), 'utf8');
const money = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' so‘m';
const md = (s) => String(s).replace(/[*_`\[\]]/g, ' ');
const digits = (s) => String(s || '').replace(/\D/g, '');
let FAQ = readJson(DF('faq.json'), []);
// bo'limlar: oxirgisi doim «Boshqa» (bo'limsiz mahsulotlar shu yerga tushadi)
const CATS = readJson(DF('cats.json'), ['👗 Ayollar kiyimi', '👔 Erkaklar kiyimi', '🧒 Bolalar', '👟 Poyabzal', '👜 Sumka va aksessuar', '📱 Elektronika', '🏠 Uy-ro‘zg‘or', '💄 Go‘zallik', '📦 Boshqa']);
const REGIONS = ['Andijon', 'Toshkent sh.', 'Toshkent v.', 'Samarqand', 'Farg‘ona', 'Namangan', 'Buxoro', 'Navoiy', 'Qashqadaryo', 'Surxondaryo', 'Jizzax', 'Sirdaryo', 'Xorazm', 'Qoraqalpog‘iston'];
const CARD = process.env.CARD_NUMBER || '';
// oldindan to'lov: buyurtma summasining necha foizi oldindan kartaga to'lanadi (0 = o'chiq)
let PREPAY = process.env.PREPAY_PERCENT === undefined ? 100 : Math.min(100, Math.max(0, Number(process.env.PREPAY_PERCENT) || 0));
const cardOf = (owner) => (owner === 'admin' ? process.env.CARD_NUMBER || CARD : sellerOf(owner)?.card) || '';
const cardFmt = (c) => String(c).replace(/(\d{4})(?=\d)/g, '$1 ');
const PAY_LABEL = { kutilmoqda: '💳 to‘lov kutilmoqda', chek: '🧾 chek keldi, tekshirilmoqda', tolandi: '✅ to‘langan', rad: '❌ to‘lov topilmadi' };
const grid = (arr, pre, per = 2) => { const rows = []; arr.forEach((t, i) => { if (i % per === 0) rows.push([]); rows.at(-1).push({ text: t, callback_data: pre + i }); }); return rows; };

// ---- sotuvchilar ----
const sellerOf = (uid) => readJson(SELLERS, []).find((s) => String(s.id) === String(uid));
const activeSeller = (uid) => { const s = sellerOf(uid); return s && s.status === 'faol' ? s : null; };
const shopOf = (owner) => (!owner || owner === 'admin') ? SHOP : (sellerOf(owner)?.shop || 'Sotuvchi');
// katalogda ko'rinadigan mahsulot: tasdiqlangan va sotuvchisi faol
// obuna tarifidagi sotuvchi obunasi tugagan bo'lsa, mahsulotlari do'konda ko'rinmaydi
const subActive = (s) => !s || s.tariff !== 'obuna' || (s.subUntil || 0) > Date.now();
const sellable = (p) => p.status !== 'kutilmoqda' && p.status !== 'tugadi' && (!p.owner || p.owner === 'admin' || (!!activeSeller(p.owner) && subActive(sellerOf(p.owner))));

async function api(method, body) {
  const r = await fetch(`${API}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json();
  if (!j.ok) throw new Error(`${method}: ${j.description}`);
  return j.result;
}
// MENU yuborilganda har kimga o'z pastki tugmasi qo'yiladi: sotuvchiga «Mening do'konim», adminga «Admin panel»
const send = (chat, text, extra = {}) => {
  if (extra.reply_markup && extra.reply_markup === MENU.reply_markup) extra = { ...extra, reply_markup: menuFor(chat) };
  return api('sendMessage', { chat_id: chat, text, ...extra }).catch((e) => console.error(e.message));
};
function menuFor(chat) {
  const id = String(chat);
  const role = ADMIN && id === ADMIN ? { text: '⚙️ Admin panel' } : activeSeller(id) ? { text: '🏪 Mening do‘konim' } : { text: '🏪 Sotuvchilar uchun' };
  return { ...MENU.reply_markup, keyboard: [...MENU.reply_markup.keyboard.slice(0, -1), [role, { text: '🔄 Start' }]] };
}
const inline = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const contactKb = { reply_markup: { keyboard: [[{ text: '📱 Raqamni yuborish', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true, is_persistent: true, input_field_placeholder: '👇 «📱 Raqamni yuborish» ni bosing' } };
const MENU = { reply_markup: { keyboard: [[{ text: '👗 Katalog' }, { text: '🛒 Savat' }], [{ text: '📦 Buyurtmalarim' }, { text: '❓ Savol-javob' }], [{ text: '🆕 Yangi kelganlar' }, { text: '📞 Aloqa' }], [{ text: '🏪 Sotuvchilar uchun' }]], resize_keyboard: true } };

const carts = new Map();   // chat -> [{id, name, size, price, qty, owner}]
const steps = new Map();   // chat -> { step, ... }
const cartOf = (c) => { if (!carts.has(c)) carts.set(c, []); return carts.get(c); };
const total = (cart) => cart.reduce((s, i) => s + i.price * i.qty, 0);

// ---- so'rovlarni cheklash (spam himoyasi) ----
const hits = new Map();
function tooFast(uid) {
  const now = Date.now(), arr = (hits.get(uid) || []).filter((t) => now - t < 10000);
  arr.push(now); hits.set(uid, arr);
  return arr.length > 15;
}

// ---- maxfiylik ----
const policy = () => `🔒 Maxfiylik qoidalari\n\n` +
  `Nima olinadi: ismingiz, telefon raqamingiz va yetkazish manzilingiz.\n` +
  `Nima uchun: faqat buyurtmani bajarish va siz bilan bog‘lanish uchun.\n` +
  `Kimga ko‘rinadi: faqat buyurtma bergan tovaringizning sotuvchisi va do‘kon admini. Boshqa mijozlarga va boshqa sotuvchilarga ko‘rinmaydi.\n` +
  `Qancha saqlanadi: yakunlangan buyurtmalarda ${RETENTION_DAYS} kundan keyin ism, telefon va manzil avtomatik o‘chiriladi.\n` +
  `O‘chirish: /meniochir deb yozsangiz, ma’lumotlaringiz hoziroq o‘chiriladi.\n` +
  `Bot Telegram orqali ishlaydi, shuning uchun yozishmalaringiz Telegram qoidalariga ham bo‘ysunadi.`;
const consentOf = (chat) => readJson(CONSENTS, {})[String(chat)];
function setConsent(chat, on) { const c = readJson(CONSENTS, {}); if (on) c[String(chat)] = new Date().toISOString(); else delete c[String(chat)]; writeJson(CONSENTS, c); }
function anonymize(o) { o.name = '—'; o.phone = '—'; o.address = '—'; o.username = ''; o.anonymized = true; }
function cleanup() {
  const orders = readJson(ORDERS, []), limit = Date.now() - RETENTION_DAYS * 86400000;
  let n = 0;
  for (const o of orders) if (!o.anonymized && ['yuborildi', 'bekor'].includes(o.status) && new Date(o.at).getTime() < limit) { anonymize(o); n++; }
  if (n) { writeJson(ORDERS, orders); console.log(`Muddati o‘tgan ${n} ta buyurtmaning shaxsiy ma’lumoti o‘chirildi.`); }
}

// ---- katalog va savat ----
function productText(p) {
  return `*${md(p.name)}*\n${money(priceOf(p))}${dealOn(p) ? ` ⏰ aksiya (oddiy narxi ${md(money(p.price))})` : ''}` + (p.sizes?.length ? `\nO‘lchamlar: ${md(p.sizes.join(', '))}` : '') + (p.desc ? `\n${md(p.desc)}` : '') + `\n🏪 ${md(shopOf(p.owner))}`;
}
async function showCatalog(chat, cat) {
  const all = readJson(PRODUCTS, []).filter(sellable);
  if (!all.length) return send(chat, 'Hozircha mahsulot yo‘q. Tez orada qo‘shiladi.');
  if (cat === undefined) {
    const rows = [];
    CATS.forEach((c, i) => { const n = all.filter((p) => (p.cat ?? CATS.length - 1) === i).length; if (n) rows.push([{ text: `${c} (${n})`, callback_data: `cl:${i}` }]); });
    rows.push([{ text: '📋 Hammasi', callback_data: 'cl:all' }]);
    return send(chat, 'Bo‘limni tanlang:', inline(rows));
  }
  const items = cat === 'all' ? all : all.filter((p) => (p.cat ?? CATS.length - 1) === Number(cat));
  if (!items.length) return send(chat, 'Bu bo‘limda mahsulot yo‘q.');
  for (const p of items.slice(0, 15)) {
    const kb = inline([[{ text: '🛒 Tanlash', callback_data: `p:${p.id}` }]]);
    if (p.photo) await api('sendPhoto', { chat_id: chat, photo: p.photo, caption: productText(p), parse_mode: 'Markdown', ...kb }).catch((e) => console.error(e.message));
    else await send(chat, productText(p), { parse_mode: 'Markdown', ...kb });
  }
}
async function showCart(chat) {
  const cart = cartOf(chat);
  if (!cart.length) return send(chat, 'Savat bo‘sh. «👗 Katalog» tugmasini bosing.', MENU);
  const lines = cart.map((i, n) => `${n + 1}. ${i.name}${i.size ? ` (${i.size})` : ''} × ${i.qty} = ${money(i.price * i.qty)}`);
  const qrows = cart.map((i, n) => [{ text: '➖', callback_data: `q:${n}:-` }, { text: `${n + 1}. ${i.qty} ta`, callback_data: 'noop' }, { text: '➕', callback_data: `q:${n}:+` }]);
  return send(chat, `🛒 Savatingiz:\n${lines.join('\n')}\n\nJami: ${money(total(cart))}`, inline([...qrows, [{ text: '✅ Buyurtma berish', callback_data: 'co' }], [{ text: '🗑 Tozalash', callback_data: 'clr' }]]));
}
function addToCart(chat, p, size) {
  const cart = cartOf(chat);
  const ex = cart.find((i) => i.id === p.id && i.size === size);
  if (ex) ex.qty += 1; else cart.push({ id: p.id, name: p.name, size, price: priceOf(p), qty: 1, owner: p.owner || 'admin' });
}

async function placeOrder(chat, from) {
  const cart = cartOf(chat), st = steps.get(chat);
  carts.set(chat, []); steps.delete(chat);
  return createOrders(chat, from, cart, st);
}

// savatdagi tovarlarni sotuvchilar bo'yicha bo'lib, buyurtma yaratadi va xabar yuboradi
async function createOrders(chat, from, cart, st) {
  const orders = readJson(ORDERS, []);
  const groups = new Map();
  for (const i of cart) { const o = i.owner || 'admin'; if (!groups.has(o)) groups.set(o, []); groups.get(o).push({ ...i }); }
  const made = [];
  for (const [owner, items] of groups) {
    const id = (orders.at(-1)?.id || 0) + 1;
    const sum = total(items), disc = st.promo && st.promo.owner === owner ? Math.round(sum * st.promo.percent / 100) : 0;
    const order = { id, owner, chat, name: st.name, username: from?.username || '', phone: st.phone, address: st.address, items, total: sum - disc, ...(disc ? { promo: st.promo.code, discount: disc } : {}), rate: rateOf(owner), status: 'yangi', at: new Date().toISOString() };
    const card = cardOf(owner);
    if (PREPAY > 0 && card) { order.prepay = Math.round(order.total * PREPAY / 100); order.card = card; order.pay = 'kutilmoqda'; }
    orders.push(order); made.push(order);
  }
  writeJson(ORDERS, orders);
  adjustStock(cart, -1);
  const ids = made.map((o) => '#' + o.id).join(', ');
  const pre = made.filter((o) => o.prepay);
  const preText = pre.length ? '\n\n' + pre.map((o) => `💳 #${o.id} uchun oldindan to‘lov: ${money(o.prepay)}\nKarta: ${cardFmt(o.card)}`).join('\n\n') +
    '\n\nTo‘lagach, chek rasmini (skrinshot) shu yerga yuboring. To‘lov tasdiqlangach buyurtma yo‘lga chiqadi.' : `\n${PAY_NOTE}`;
  await send(chat, `✅ Buyurtmangiz qabul qilindi (${ids}).\nJami: ${money(made.reduce((s, o) => s + o.total, 0))}${preText}\nTez orada siz bilan bog‘lanamiz.`, MENU);
  for (const o of made) {
    const lines = o.items.map((i) => `• ${i.name}${i.size ? ` (${i.size})` : ''} × ${i.qty}`);
    const body = `🆕 Yangi buyurtma #${o.id}\n${o.name}${o.username ? ' @' + o.username : ''}\n📞 ${o.phone}\n📍 ${o.address}\n${lines.join('\n')}${o.discount ? `\n🎟 Promokod ${o.promo}: −${money(o.discount)}` : ''}\nJami: ${money(o.total)}${o.prepay ? `\n💳 Oldindan to‘lov ${money(o.prepay)} — chek kutilmoqda` : ''}`;
    const kb = inline([[{ text: '✔ Tasdiqlash', callback_data: `st:${o.id}:tasdiqlandi` }, { text: '🚚 Yuborildi', callback_data: `st:${o.id}:yuborildi` }], [{ text: '✖ Bekor', callback_data: `st:${o.id}:bekor` }]]);
    if (o.owner === 'admin') { if (ADMIN) await send(ADMIN, body, kb); }
    else {
      await send(o.owner, body, kb);
      if (ADMIN) await send(ADMIN, `ℹ️ Buyurtma #${o.id} — ${shopOf(o.owner)} — ${money(o.total)}`);
    }
  }
  return made.map((o) => o.id);
}

// ---- bot tugmalari va admin panel uchun umumiy amallar ----
const ORDER_STATUSES = { tasdiqlandi: 'tasdiqlandi ✔', yuborildi: 'yuborildi 🚚', bekor: 'bekor qilindi ✖' };
async function setOrderStatus(id, status, isAdmin, uid) {
  if (!ORDER_STATUSES[status]) return null;
  const orders = readJson(ORDERS, []), o = orders.find((x) => x.id === Number(id));
  if (!o || !(isAdmin || o.owner === uid)) return null;
  if (o.status === 'bekor') return null; // bekor qilingan buyurtma qayta ochilmaydi (qoldiq ikki marta qaytmasin)
  o.status = status; writeJson(ORDERS, orders);
  if (status === 'bekor') adjustStock(o.items, +1);
  const card = cardOf(o.owner);
  const pay = status === 'bekor' && o.pay === 'tolandi' ? '\n\nTo‘langan pul sizga qaytariladi.'
    : status !== 'tasdiqlandi' ? ''
    : o.pay === 'tolandi' ? '\n\n✅ To‘lovingiz qabul qilingan.'
    : o.prepay ? `\n\n💳 Oldindan to‘lov: ${money(o.prepay)}\nKarta: ${cardFmt(o.card || card)}\nTo‘lagach chek rasmini shu yerga yuboring.`
    : card ? `\n\n💳 To‘lov uchun karta: ${cardFmt(card)}\nTo‘lagach chekni sotuvchiga yuboring. Tanishmagan sotuvchiga ehtiyot bo‘ling.` : '';
  const rate = status === 'yuborildi' && WEBAPP_URL ? [[{ text: '⭐ Baho qo‘yish', web_app: { url: WEBAPP_URL.replace(/\/$/, '') + '/?p=' + o.items[0].id + '&rate=1' } }]] : [];
  await send(o.chat, `Buyurtma #${o.id} ${ORDER_STATUSES[status]}${pay}${status === 'yuborildi' ? '\n\nMahsulot yoqdimi? Baho qo‘yib, boshqa xaridorlarga yordam bering ⭐' : ''}`,
    status === 'yuborildi' ? inline([...rate, [{ text: '⚠️ Shikoyat qilish', callback_data: `cp:${o.id}` }]]) : {});
  return o;
}
// oldindan to'lov: sotuvchi (yoki admin) chek bo'yicha pul tushganini tasdiqlaydi yoki rad etadi
async function prepayDecision(id, yes, isAdmin, uid) {
  const orders = readJson(ORDERS, []), o = orders.find((x) => x.id === id);
  if (!o || !(isAdmin || o.owner === uid)) return { error: 'Topilmadi.' };
  if (!o.prepay) return { error: 'Bu buyurtmada oldindan to‘lov yo‘q.' };
  if (o.pay === 'tolandi') return { error: 'Bu buyurtma allaqachon to‘langan.' };
  if (o.status === 'bekor') return { error: 'Buyurtma bekor qilingan.' };
  o.pay = yes ? 'tolandi' : 'rad'; if (yes) o.paidAt = new Date().toISOString();
  writeJson(ORDERS, orders);
  if (yes) {
    if (o.status === 'yangi') await setOrderStatus(o.id, 'tasdiqlandi', true, uid);
    else await send(o.chat, `✅ Buyurtma #${o.id}: to‘lovingiz qabul qilindi. Rahmat!`);
  } else await send(o.chat, `❌ Buyurtma #${o.id}: chek bo‘yicha pul topilmadi.\nSumma ${money(o.prepay)}, karta ${cardFmt(o.card)}.\nTekshirib, to‘g‘ri chekni shu yerga qayta yuboring yoki do‘kon bilan bog‘laning.`);
  return { ok: true, o };
}
// sotuvchilar chegarasi: faol + to'xtatilgan (qaytishi mumkin) joy egallaydi; arizalar ham hisobga olinadi
const ACTIVE_SELLER = ['faol', 'toxtatilgan'];
const activeSellerCount = (exceptId) => readJson(SELLERS, []).filter((s) => ACTIVE_SELLER.includes(s.status) && String(s.id) !== String(exceptId)).length;
const sellerPlacesTaken = () => readJson(SELLERS, []).filter((s) => [...ACTIVE_SELLER, 'kutilmoqda'].includes(s.status)).length;
const FULL_MSG = 'Hozircha yangi sotuvchilar qabul qilinmayapti: joylar to‘lgan. Keyinroq urinib ko‘ring.';
function assertSellerPlace(sid) {
  if (activeSellerCount(sid) >= MAX_SELLERS) throw new Error(`Sotuvchilar chegarasi to‘lgan (${MAX_SELLERS} ta). Avval boshqasini bloklang yoki chegarani oshiring.`);
}

// arizachi bilan suhbat: admin bot orqali yozadi, arizachi javobi adminga keladi
const applicantKb = (s) => inline([
  [{ text: '💬 Bot orqali yozish', callback_data: `dm:${s.id}` }, ...(s.username ? [{ text: '👤 Profilini ochish', url: `https://t.me/${s.username}` }] : [])],
  [{ text: '✅ Kelishdik — tasdiqlash', callback_data: `sa:${s.id}:1` }, { text: '✖ Rad etish', callback_data: `sa:${s.id}:0` }],
]);
async function startDm(sid) {
  const s = sellerOf(sid);
  if (!s || !ADMIN) return null;
  steps.set(Number(ADMIN), { step: 'dm', to: String(s.id) });
  await send(ADMIN, `✍️ «${s.shop}» (${s.name}) ga xabaringizni yozing — bot unga yetkazadi.\nBekor qilish: /bekor`);
  return s;
}

// tekshiruv o'chirilsa, kutib turgan mahsulotlar darrov do'konga chiqadi
function releasePending() {
  const all = readJson(PRODUCTS, []); let n = 0;
  for (const p of all) if (p.status === 'kutilmoqda') { p.status = 'faol'; n++; }
  if (n) writeJson(PRODUCTS, all);
  return n;
}

function sellerPanelMsg(chat, s) {
  if (!WEBAPP_URL) return send(chat, `🏪 ${s.shop} — siz sotuvchisiz. Bot hozirgina qayta ishga tushdi, panel 1–2 daqiqada ulanadi. Keyin «🏪 Sotuvchilar uchun» ni qayta bosing.`);
  return send(chat, `🏪 <b>${esc(s.shop)}</b> — sotuvchi paneli\nMahsulot qo‘shish, buyurtmalar, savdo va karta — hammasi shu yerda 👇`,
    { parse_mode: 'HTML', ...inline([[{ text: '🏪 Mening do‘konim', web_app: { url: WEBAPP_URL.replace(/\/$/, '') + '/seller' } }]]) });
}

async function sellerDecision(sid, yes) {
  const list = readJson(SELLERS, []), s = list.find((x) => String(x.id) === String(sid));
  if (!s) return null;
  if (yes) assertSellerPlace(s.id);
  s.status = yes ? 'faol' : 'rad'; writeJson(SELLERS, list);
  await send(s.id, yes ? '✅ Arizangiz tasdiqlandi! Endi siz Duxoba sotuvchisisiz.' + (needReview(s) ? ' Dastlabki mahsulotlaringizni admin ko‘rib chiqadi.' : ' Qo‘shgan mahsulotlaringiz darrov do‘konda chiqadi.') : 'Afsus, arizangiz qabul qilinmadi.', MENU);
  if (yes) await sellerPanelMsg(s.id, s);
  return s;
}
async function productDecision(id, yes) {
  const all = readJson(PRODUCTS, []), p = all.find((x) => x.id === Number(id));
  if (!p) return null;
  if (yes) { p.status = 'faol'; syncStockStatus(p); writeJson(PRODUCTS, all); notifyFollowers(p); if (p.owner && p.owner !== 'admin') await send(p.owner, `✅ Mahsulotingiz chiqarildi: ${p.name}`); }
  else { writeJson(PRODUCTS, all.filter((x) => x.id !== p.id)); if (p.owner && p.owner !== 'admin') await send(p.owner, `Mahsulot qabul qilinmadi: ${p.name}. Rasm va ma’lumotni tekshirib qayta yuboring.`); }
  return p;
}

// ---- Mini App (sayt ko'rinishidagi do'kon) ----
const http = require('http');
const crypto = require('crypto');
const PORT = Number(process.env.PORT || process.env.WEBAPP_PORT || 8787); // Render o'zi PORT beradi
// sayt fayllari webapp/ papkasida; GitHub'ga papkasiz yuklangan bo'lsa — asosiy papkadan olinadi
const WEB = (n) => [F('webapp/' + n), F(n)].find((f) => fs.existsSync(f)) || F('webapp/' + n);
const IMG_DIR = D('img-cache');
// tashqi https manzil: qo'lda WEBAPP_URL, bo'lmasa hosting o'zi beradigan manzil
function platformUrl() {
  const e = process.env;
  if (e.RENDER_EXTERNAL_URL) return e.RENDER_EXTERNAL_URL;
  if (e.RAILWAY_PUBLIC_DOMAIN) return 'https://' + e.RAILWAY_PUBLIC_DOMAIN;
  if (e.KOYEB_PUBLIC_DOMAIN) return 'https://' + e.KOYEB_PUBLIC_DOMAIN;
  if (e.FLY_APP_NAME) return `https://${e.FLY_APP_NAME}.fly.dev`;
  return '';
}
const normUrl = (u) => (u ? String(u).trim().replace(/\/?$/, '/') : '');
let WEBAPP_URL = normUrl(process.env.WEBAPP_URL || platformUrl());
if (WEBAPP_URL && !/^https:\/\//i.test(WEBAPP_URL)) console.warn(`DIQQAT: WEBAPP_URL https bilan boshlanishi kerak (Telegram Mini App http ni ochmaydi): ${WEBAPP_URL}`);
// hostingda (Render, Railway, Docker...) cloudflared kerak emas
const ON_PLATFORM = Boolean(process.env.PORT || process.env.RENDER || platformUrl() || fs.existsSync('/.dockerenv'));
// HOST: aniq yozilgan bo'lsa — shu; hostingda yoki o'z domeningiz bilan — 0.0.0.0; kompyuterda tunnel uchun — 127.0.0.1
const LISTEN_HOST = process.env.HOST || (ON_PLATFORM || WEBAPP_URL ? '0.0.0.0' : '127.0.0.1');

// Telegram yuborgan initData haqiqiyligini tekshiradi (soxta buyurtmalarga qarshi)
function checkInitData(initData) {
  const p = new URLSearchParams(String(initData || ''));
  const hash = p.get('hash'); if (!hash) return null;
  p.delete('hash');
  const dcs = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  const calc = crypto.createHmac('sha256', secret).update(dcs).digest('hex');
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - Number(p.get('auth_date') || 0) > 86400) return null;
  try { return JSON.parse(p.get('user')); } catch { return null; }
}

const photosOf = (p) => [p.photo, ...(p.photos || [])].filter(Boolean);
// ⏰ taymerli aksiya: belgilangan vaqtgacha aksiya narxi, keyin o'zi oddiy narxga qaytadi
const dealOn = (p) => p.dealPrice > 0 && p.dealUntil > Date.now();
const priceOf = (p) => dealOn(p) ? p.dealPrice : p.price;
const publicProduct = (p) => {
  const ph = photosOf(p), deal = dealOn(p);
  return { id: p.id, name: p.name, price: priceOf(p), oldPrice: p.oldPrice > p.price ? p.oldPrice : deal ? p.price : 0, dealUntil: deal ? p.dealUntil : 0, rating: ratingOf(p.id), stock: Number.isInteger(p.stock) ? p.stock : null,
    sizes: p.sizes || [], desc: p.desc || '', cat: p.cat ?? CATS.length - 1, shop: shopOf(p.owner), shopId: String(p.owner || 'admin'), logo: logoUrl(String(p.owner || 'admin')),
    promo: tariffOf(p.owner) === 'reklama', img: ph.length ? `img/${p.id}` : '', imgs: ph.map((_, i) => i ? `img/${p.id}/${i}` : `img/${p.id}`) };
};

async function productImage(id, n = 0) {
  const p = readJson(PRODUCTS, []).find((x) => x.id === id);
  const fid = p && photosOf(p)[n];
  if (!fid) return null;
  if (!fs.existsSync(IMG_DIR)) fs.mkdirSync(IMG_DIR, { recursive: true });
  const file = path.join(IMG_DIR, `${id}-${crypto.createHash('md5').update(fid).digest('hex').slice(0, 8)}.jpg`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const info = await api('getFile', { file_id: fid });
  const r = await fetch(`${(process.env.TG_API || 'https://api.telegram.org')}/file/bot${TOKEN}/${info.file_path}`);
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(file, buf);
  return buf;
}

// ---- do'kon logosi: sotuvchida s.logo, adminda SHOP_LOGO (.env) — Telegram file_id ----
const logoOf = (id) => id === 'admin' ? (process.env.SHOP_LOGO || '') : (sellerOf(id)?.logo || '');
async function logoImage(id) {
  const fid = logoOf(id);
  if (!fid) return null;
  if (!fs.existsSync(IMG_DIR)) fs.mkdirSync(IMG_DIR, { recursive: true });
  const file = path.join(IMG_DIR, `logo-${crypto.createHash('md5').update(fid).digest('hex').slice(0, 10)}.jpg`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const info = await api('getFile', { file_id: fid });
  const r = await fetch(`${(process.env.TG_API || 'https://api.telegram.org')}/file/bot${TOKEN}/${info.file_path}`);
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(file, buf);
  return buf;
}
const logoUrl = (id) => { const f = logoOf(id); return f ? `logo/${id}?v=${crypto.createHash('md5').update(f).digest('hex').slice(0, 6)}` : ''; };

// ---- yordamchi: «200 ming so'mgacha qora palto, M o'lcham» kabi so'rovni tushunib, mos mahsulot topadi (uz/ru) ----
const COLORS = { qora: ['qora', 'черн', 'black'], oq: ['oq', 'бел', 'white'], qizil: ['qizil', 'красн', 'red'], "ko'k": ["ko'k", 'kok', 'син', 'голуб', 'blue'], yashil: ['yashil', 'зелен', 'green'],
  sariq: ['sariq', 'желт', 'yellow'], jigarrang: ['jigarrang', 'korichnev', 'коричн', 'brown'], kulrang: ['kulrang', 'сер', 'grey', 'gray'], pushti: ['pushti', 'розов', 'pink'], bordo: ['bordo', 'бордо'], bej: ['bej', 'беж', 'beige'], binafsha: ['binafsha', 'фиолет', 'siyoh'] };
const STOP = new Set(["menga", 'kerak', 'bormi', 'bor', 'qidir', 'qidiryapman', 'top', 'topib', 'ber', 'bering', 'uchun', 'gacha', 'dan', 'arzon', 'qimmat', 'som', "so'm", 'sum', 'ming', 'mln', 'million', 'narx', 'narxi', 'olcham', "o'lcham", 'razmer', 'rangli', 'rang', 'mne', 'нужен', 'нужна', 'нужно', 'хочу', 'есть', 'до', 'сум', 'тысяч', 'тыс', 'размер', 'цвет', 'для', 'и', 'va', 'yoki', 'ham', 'bilan', 'qanday', 'qanaqa', 'iltimos', 'pls', 'please', 'salom']);
const RU_UZ = { пальт: 'palto', плать: "ko'ylak", рубаш: "ko'ylak", блуз: 'bluzka', курт: 'kurtka', пуховик: 'kurtka', брюк: 'shim', штан: 'shim', джинс: 'jinsi', юбк: 'yubka', обув: 'poyabzal', туфл: 'tufli', кроссов: 'krossovka',
  сумк: 'sumka', шапк: 'shapka', шарф: 'sharf', костюм: 'kostyum', футболк: 'futbolka', свитер: 'sviter', кофт: 'kofta', пиджак: 'pidjak', халат: 'xalat', детск: 'bolalar', женск: 'ayollar', мужск: 'erkaklar', платок: "ro'mol" };
function assist(raw) {
  const q = String(raw || '').toLowerCase().replace(/[ʻʼ`’‘]/g, "'").slice(0, 300);
  const num = (s, unit) => { let n = Number(String(s).replace(/[\s,]/g, '').replace(/\.(?=\d{3})/g, '')); if (/^(ming|k|тыс|тысяч)/.test(unit || '')) n *= 1000; if (/^(mln|million|млн)/.test(unit || '')) n *= 1e6; return n; };
  let max = 0, min = 0;
  const mMax = q.match(/(\d[\d\s.,]*)\s*(ming|k|mln|million|тыс\w*|млн)?\s*(?:so'?m|sum|сум)?\s*(?:gacha|dan\s+arzon|dan\s+oshmasin|dan\s+kam)/) || q.match(/(?:до|не\s+дороже)\s*(\d[\d\s.,]*)\s*(тыс\w*|млн|k)?/);
  if (mMax) max = num(mMax[1], mMax[2]);
  const mMin = q.match(/(\d[\d\s.,]*)\s*(ming|k|mln|тыс\w*|млн)?\s*(?:so'?m|sum|сум)?\s*(?:dan\s+(?:qimmat|yuqori|ko'p)|dan\s+boshlab)/) || q.match(/от\s*(\d[\d\s.,]*)\s*(тыс\w*|млн|k)?/);
  if (mMin) min = num(mMin[1], mMin[2]);
  if (max && max < 1000) max *= 1000; if (min && min < 1000) min *= 1000; // «200 gacha» — 200 ming deb tushunamiz
  const colors = Object.entries(COLORS).filter(([, v]) => v.some((w) => new RegExp(`(^|[^a-zа-я'])${w}`).test(q))).map(([k]) => k);
  const sm = q.match(/(?:o'?lcham|razmer|размер)i?\s*([a-z]{1,4}|\d{2})\b/) || q.match(/(?:^|\s)([a-z]{1,4}|\d{2})\s*(?:o'?lcham|razmer|размер)/) || q.match(/\b(xs|xl|xxl|xxxl|[2-6]xl)\b/);
  const size = sm ? sm[1].toUpperCase() : '';
  const colorWords = Object.values(COLORS).flat();
  const words = q.replace(/\d[\d\s.,]*/g, ' ').split(/[^a-zа-яё'ʻ]+/).map((w) => w.replace(/^'+|'+$/g, '')).filter((w) => w.length >= 3 && !STOP.has(w) && !colorWords.some((c) => w.startsWith(c)) && !/^(gacha|dan|arzon|qimmat|ming|so'?m)/.test(w) && w.toUpperCase() !== size);
  // ruscha so'zlarni o'zbekchaga: «пальто» → palto (mahsulot nomlari o'zbekcha)
  for (let i = 0; i < words.length; i++) { const k = Object.keys(RU_UZ).find((r) => words[i].startsWith(r)); if (k) words[i] = RU_UZ[k]; }
  const stem = (w) => w.slice(0, Math.max(4, w.length - 2)); // o'zbekcha qo'shimchalar: paltolar → palt
  const all = readJson(PRODUCTS, []).filter(sellable);
  const text = (p) => `${p.name} ${p.desc || ''} ${CATS[p.cat ?? CATS.length - 1] || ''} ${shopOf(p.owner)}`.toLowerCase().replace(/[ʻʼ`’‘]/g, "'");
  const hasColor = (p) => !colors.length || colors.some((c) => COLORS[c].some((w) => text(p).includes(w)));
  const hasSize = (p) => !size || (p.sizes || []).map((s) => s.toUpperCase()).includes(size);
  const inPrice = (p) => (!max || priceOf(p) <= max) && (!min || priceOf(p) >= min);
  const score = (p) => words.reduce((s, w) => s + (text(p).includes(stem(w)) ? 1 : 0), 0);
  const base = words.length ? all.filter((p) => score(p) > 0) : all;
  // avval hammasi mos; bo'lmasa — rang/o'lcham mos, narx yaqini; keyin — narx mos; oxiri — o'xshashlari
  let relaxed = 'none';
  const attrs = (p) => hasColor(p) && hasSize(p);
  let list = base.filter((p) => inPrice(p) && attrs(p));
  if (!list.length && (max || min) && base.some(attrs)) { list = base.filter(attrs); relaxed = 'price'; }
  if (!list.length && (colors.length || size) && base.some(inPrice)) { list = base.filter(inPrice); relaxed = 'attributes'; }
  if (!list.length && words.length && base.length) { list = base.slice(); relaxed = 'price'; }
  const target = max || min;
  list.sort((a, b) => score(b) - score(a) || (relaxed === 'price' && target ? Math.abs(priceOf(a) - target) - Math.abs(priceOf(b) - target) : 0) || b.id - a.id);
  const parts = [words.length ? `«${words.join(' ')}»` : '', colors.length ? colors.join('/') + ' rang' : '', size ? `${size} o'lcham` : '', max ? `${money(max)} gacha` : '', min ? `${money(min)} dan` : ''].filter(Boolean);
  let say = list.length ? `🤖 ${parts.length ? parts.join(', ') + ' — ' : ''}${list.length} ta topildi.` : `🤖 Afsus, ${parts.join(', ') || 'bu so‘rov'} bo‘yicha hozircha mahsulot yo‘q.`;
  if (list.length && relaxed === 'attributes') say = `🤖 Aynan ${[colors.join('/') + (colors.length ? ' rang' : ''), size].filter(Boolean).join(', ')} topilmadi, lekin o‘xshashlari bor:`;
  if (list.length && relaxed === 'price') say = `🤖 Bu narxda topilmadi. Narxi biroz farq qiladigan o‘xshashlari:`;
  return { say, relaxed, query: { words, colors, size, max, min }, items: list.slice(0, 24) };
}

function readBody(req, limit = 50000) {
  return new Promise((ok, bad) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > limit) { bad(new Error('katta')); req.destroy(); } });
    req.on('end', () => ok(s)); req.on('error', bad);
  });
}

async function webOrder(body) {
  const user = checkInitData(body.initData);
  if (!user) return { ok: false, error: 'Sahifani bot ichidan qayta oching' };
  const uid = String(user.id), chat = user.id;
  if (tooFast(uid)) return { ok: false, error: 'Biroz kuting' };
  if (touchUser(user, 'app')?.blocked && uid !== ADMIN) return { ok: false, error: 'Buyurtma berish imkoni yo‘q. Do‘kon bilan bog‘laning.' };
  // telefon mijoz yozganidan emas — Telegram orqali tasdiqlangan raqamdan olinadi
  const pd = digits(body.phone || ''), typed = pd.length === 9 ? '+998' + pd : pd.length >= 11 && pd.length <= 13 ? '+' + pd : '';
  const phone = typed || readJson(USERS, {})[uid]?.phone || '', name = String(body.name || '').slice(0, 60) || [user.first_name, user.last_name].filter(Boolean).join(' ');
  const region = REGIONS.includes(body.region) ? body.region : '', address = String(body.address || '').trim().slice(0, 200);
  if (!phone) return { ok: false, error: 'Telefon raqamni to‘g‘ri yozing (masalan 90 123 45 67)', needPhone: true };
  if (!region || address.length < 5) return { ok: false, error: 'Manzilni to‘liq yozing' };
  // narx va o'lchamni mijozdan emas, o'zimizdagi ro'yxatdan olamiz
  const products = readJson(PRODUCTS, []), cart = [];
  for (const it of Array.isArray(body.items) ? body.items.slice(0, 50) : []) {
    const p = products.find((x) => x.id === Number(it.id));
    if (!p || !sellable(p)) return { ok: false, error: 'Savatdagi bir tovar endi sotuvda yo‘q. Sahifani yangilang.' };
    const size = String(it.size || '');
    if (p.sizes?.length ? !p.sizes.includes(size) : size) return { ok: false, error: `${p.name}: o‘lchamni qayta tanlang` };
    const qty = Math.min(99, Math.max(1, Math.floor(Number(it.qty) || 1)));
    const want = cart.filter((x) => x.id === p.id).reduce((s, x) => s + x.qty, 0) + qty;
    if (Number.isInteger(p.stock) && want > p.stock) return { ok: false, error: `${p.name}: faqat ${p.stock} ta qoldi` };
    cart.push({ id: p.id, name: p.name, size, price: priceOf(p), qty, owner: p.owner || 'admin' });
  }
  if (!cart.length) return { ok: false, error: 'Savat bo‘sh' };
  // promokod: faqat o'z do'konining tovarlariga chegirma
  let promo = null;
  if (body.promo) {
    const r = findPromo(body.promo, uid);
    if (r.error) return { ok: false, error: r.error };
    if (!cart.some((i) => i.owner === r.promo.owner)) return { ok: false, error: `Promokod faqat «${shopOf(r.promo.owner)}» tovarlariga ishlaydi` };
    promo = r.promo;
  }
  setConsent(chat, true);
  { const us = readJson(USERS, {}); if (us[uid]) { if (typed) us[uid].phoneTyped = typed; us[uid].region = region; writeJson(USERS, us); userCache.delete(uid); } }
  const ids = await createOrders(chat, user, cart, { name, phone, address: `${region}, ${address}`, promo });
  if (promo) { const all = readJson(PROMOS, []), x = all.find((y) => y.code === promo.code); if (x && !x.used.includes(uid)) { x.used.push(uid); writeJson(PROMOS, all); } }
  const pay = readJson(ORDERS, []).filter((o) => ids.includes(o.id) && o.prepay).map((o) => ({ id: o.id, amount: o.prepay, card: cardFmt(o.card), shop: shopOf(o.owner) }));
  return { ok: true, ids, pay };
}

// ---- ko'p rasm: forma ro'yxat yuboradi — har biri yangi rasm (dataURL) yoki «keep:N» (eski N-rasm) ----
async function buildPhotos(images, p, chatId, caption) {
  const old = p ? photosOf(p) : [], out = [];
  for (const im of (Array.isArray(images) ? images : []).slice(0, 5)) {
    const k = String(im).match(/^keep:(\d)$/);
    if (k) { if (old[Number(k[1])]) out.push(old[Number(k[1])]); }
    else out.push(await uploadPhoto(im, out.length ? `🖼 ${caption} (${out.length + 1}-rasm)` : caption, chatId));
  }
  return out;
}
const imagesOf = (b) => Array.isArray(b.images) ? b.images : b.image ? [b.image] : null;
function applyPhotos(p, list) { if (list.length) { p.photo = list[0]; p.photos = list.slice(1); } }
// qoldiq: buyurtmada kamayadi, bekor bo'lsa qaytadi; 0 bo'lsa mahsulot «tugadi»
function adjustStock(items, sign) {
  const all = readJson(PRODUCTS, []); let ch = false;
  for (const i of items) {
    const p = all.find((x) => x.id === i.id);
    if (!p || !Number.isInteger(p.stock)) continue;
    p.stock = Math.max(0, p.stock + sign * i.qty); ch = true;
    if (p.stock === 0 && p.status === 'faol') p.status = 'tugadi';
    else if (p.stock > 0 && p.status === 'tugadi') p.status = 'faol';
  }
  if (ch) writeJson(PRODUCTS, all);
}
function syncStockStatus(p) { if (p.stock === 0 && p.status === 'faol') p.status = 'tugadi'; else if (p.stock > 0 && p.status === 'tugadi') p.status = 'faol'; }

// ---- sevimlilar va kuzatilgan do'konlar ----
const FAVS = D('favs.json');
const favOf = (all, uid) => (all[uid] ||= { fav: [], follow: [] });
// do'konga yangi mahsulot chiqsa, kuzatuvchilarga xabar (sekin, Telegram cheklovi uchun)
function notifyFollowers(p) {
  if (!p || p.status !== 'faol' || p.notified) return;
  const all = readJson(PRODUCTS, []), rec = all.find((x) => x.id === p.id);
  if (rec) { rec.notified = true; writeJson(PRODUCTS, all); }
  const shopId = String(p.owner || 'admin');
  const ids = Object.entries(readJson(FAVS, {})).filter(([id, f]) => f.follow?.includes(shopId) && id !== String(p.owner)).map(([id]) => id);
  if (!ids.length) return;
  (async () => {
    for (const id of ids) {
      await api('sendPhoto', { chat_id: id, photo: p.photo, caption: `🆕 ${shopOf(p.owner)} do‘konida yangi:\n${p.name} — ${money(p.price)}`,
        ...(WEBAPP_URL ? inline([[{ text: '🛍 Ko‘rish', web_app: { url: WEBAPP_URL.replace(/\/$/, '') + '/?p=' + p.id } }]]) : {}) }).catch(() => {});
      await new Promise((r) => setTimeout(r, 60));
    }
  })();
}
const userFromReq = (req) => checkInitData(req.headers['x-init-data']);
const myOrder = (o) => ({ id: o.id, shop: shopOf(o.owner), items: o.items.map((i) => ({ id: i.id, name: i.name, size: i.size, qty: i.qty, price: i.price })), total: o.total, status: o.status, at: o.at, address: o.address, prepay: o.prepay || 0, pay: o.pay || '', card: o.prepay && o.pay !== 'tolandi' ? cardFmt(o.card) : '' });
async function cancelByBuyer(orderId, chat) {
  const orders = readJson(ORDERS, []), o = orders.find((x) => x.id === Number(orderId));
  if (!o || String(o.chat) !== String(chat)) return 'Buyurtma topilmadi';
  if (o.status !== 'yangi') return 'Bu buyurtma allaqachon ko‘rib chiqilgan. Sotuvchi bilan bog‘laning.';
  o.status = 'bekor'; writeJson(ORDERS, orders); adjustStock(o.items, +1);
  if (o.owner === 'admin') { if (ADMIN) await send(ADMIN, `✖ Mijoz #${o.id} buyurtmani bekor qildi.`); } else await send(o.owner, `✖ Mijoz #${o.id} buyurtmani bekor qildi.`);
  return null;
}
// ---- ⭐ baho va sharhlar: faqat mahsulotni olgan (buyurtmasi «yuborildi») xaridor yozadi ----
const REVIEWS = D('reviews.json'); // [{ pid, uid, name, stars, text, at }]
let ratingCache = { t: 0, m: new Map() };
function ratingOf(pid) {
  if (Date.now() - ratingCache.t > 5000) {
    const m = new Map();
    for (const r of readJson(REVIEWS, [])) { const x = m.get(r.pid) || { sum: 0, n: 0 }; x.sum += r.stars; x.n++; m.set(r.pid, x); }
    ratingCache = { t: Date.now(), m };
  }
  const x = ratingCache.m.get(pid);
  return x ? { avg: Math.round(x.sum / x.n * 10) / 10, n: x.n } : null;
}
const boughtBy = (uid) => [...new Set(readJson(ORDERS, []).filter((o) => String(o.chat) === uid && o.status === 'yuborildi').flatMap((o) => o.items.map((i) => i.id)))];
async function addReview(user, body) {
  const uid = String(user.id), pid = Number(body.id), stars = Math.round(Number(body.stars)), text = String(body.text || '').trim().slice(0, 500);
  if (!(stars >= 1 && stars <= 5)) throw new Error('Yulduzchani tanlang');
  if (!boughtBy(uid).includes(pid)) throw new Error('Baho faqat mahsulotni olgan xaridor qo‘yadi');
  const p = readJson(PRODUCTS, []).find((x) => x.id === pid);
  if (!p) throw new Error('Mahsulot topilmadi');
  const all = readJson(REVIEWS, []), old = all.find((r) => r.pid === pid && r.uid === uid);
  const name = [user.first_name, (user.last_name || '').slice(0, 1)].filter(Boolean).join(' ').slice(0, 30) || 'Xaridor';
  if (old) Object.assign(old, { stars, text, name, at: new Date().toISOString() });
  else all.push({ pid, uid, name, stars, text, at: new Date().toISOString() });
  writeJson(REVIEWS, all); ratingCache.t = 0;
  const to = p.owner && p.owner !== 'admin' ? p.owner : ADMIN;
  if (to) send(to, `⭐ Yangi baho: ${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}\n${p.name}\n${name}${text ? ': ' + text : ''}`).catch(() => {});
}
const reviewsOf = (pid) => readJson(REVIEWS, []).filter((r) => r.pid === pid).reverse().slice(0, 50).map(({ name, stars, text, at }) => ({ name, stars, text, at }));

// ---- 🔔 narx tushsa — mahsulotni sevimlilarga qo'shganlarga xabar ----
function notifyPriceDrop(p, before) {
  const now = priceOf(p);
  if (!(before > now) || !sellable(p)) return;
  const ids = Object.entries(readJson(FAVS, {})).filter(([, f]) => f.fav?.includes(p.id)).map(([id]) => id);
  if (!ids.length) return;
  (async () => {
    for (const id of ids) {
      await api('sendPhoto', { chat_id: id, photo: p.photo, caption: `🔔 Narx tushdi!\n${p.name}\n${money(before)} → ${money(now)} (−${Math.round((1 - now / before) * 100)}%)`,
        ...(WEBAPP_URL ? inline([[{ text: '🛍 Ko‘rish', web_app: { url: WEBAPP_URL.replace(/\/$/, '') + '/?p=' + p.id } }]]) : {}) }).catch(() => {});
      await new Promise((r) => setTimeout(r, 60));
    }
  })();
}

// ---- 🎟 promokodlar: har bir do'kon o'zi uchun yaratadi, chegirma faqat o'sha do'kon tovarlariga ----
const PROMOS = D('promos.json'); // [{ code, owner, percent, until, max, used: [uid] }]
const promoCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
function findPromo(code, uid) {
  const c = promoCode(code); if (!c) return { error: 'Promokodni yozing' };
  const p = readJson(PROMOS, []).find((x) => x.code === c);
  if (!p) return { error: 'Bunday promokod yo‘q' };
  if (p.until && p.until < Date.now()) return { error: 'Promokod muddati tugagan' };
  if (p.max && p.used.length >= p.max) return { error: 'Promokod tugagan' };
  if (uid && p.used.includes(uid)) return { error: 'Siz bu promokoddan foydalangansiz' };
  if (p.owner !== 'admin' && !activeSeller(p.owner)) return { error: 'Promokod endi ishlamaydi' };
  return { promo: p };
}
function promoCreate(owner, b) {
  const code = promoCode(b.code), percent = Math.round(Number(b.percent)), days = Math.round(Number(b.days) || 0), max = Math.round(Number(b.max) || 0);
  if (code.length < 3) throw new Error('Kod kamida 3 ta harf/raqam (masalan YANGI10)');
  if (!(percent >= 1 && percent <= 90)) throw new Error('Chegirma 1 dan 90 foizgacha');
  const all = readJson(PROMOS, []);
  if (all.some((x) => x.code === code)) throw new Error('Bu kod band, boshqasini yozing');
  all.push({ code, owner, percent, until: days > 0 ? Date.now() + days * DAY : 0, max: max > 0 ? max : 0, used: [], at: new Date().toISOString() });
  writeJson(PROMOS, all);
}
const promoList = (owner) => readJson(PROMOS, []).filter((x) => x.owner === owner).reverse().map((x) => ({ code: x.code, percent: x.percent, until: x.until, max: x.max, used: x.used.length }));
function promoDelete(owner, code) { writeJson(PROMOS, readJson(PROMOS, []).filter((x) => !(x.owner === owner && x.code === promoCode(code)))); }

// ---- 💬 xaridor sotuvchiga mahsulot haqida savol beradi ----
async function askSeller(user, body) {
  const uid = String(user.id), p = readJson(PRODUCTS, []).find((x) => x.id === Number(body.id)), text = String(body.text || '').trim().slice(0, 500);
  if (!p || !sellable(p)) throw new Error('Mahsulot topilmadi');
  if (text.length < 3) throw new Error('Savolingizni yozing');
  const to = p.owner && p.owner !== 'admin' ? p.owner : ADMIN;
  if (!to) throw new Error('Hozir savol yuborib bo‘lmaydi');
  const who = [user.first_name, user.last_name].filter(Boolean).join(' ') + (user.username ? ' @' + user.username : '');
  await send(to, `❓ Xaridor savoli\n🛍 ${p.name} — ${money(priceOf(p))}\n👤 ${who}\n\n${text}`, inline([[{ text: '✍️ Javob berish', callback_data: `qa:${uid}:${p.id}` }]]));
}

async function userApi(req, url) {
  const user = userFromReq(req);
  if (!user) return [403, { ok: false, error: 'Sahifani Telegram ichida oching' }];
  const uid = String(user.id), M = req.method, a = url.pathname.split('/')[2];
  if (touchUser(user, 'app')?.blocked && uid !== ADMIN) return [403, { ok: false, error: 'Kirish cheklangan' }];
  const body = M === 'POST' ? JSON.parse(await readBody(req) || '{}') : {};
  if (M === 'GET' && a === 'me') {
    const f = readJson(FAVS, {})[uid] || { fav: [], follow: [] };
    return [200, { ok: true, fav: f.fav, follow: f.follow, ref: refInfo(uid), phone: readJson(USERS, {})[uid]?.phone || '', bought: boughtBy(uid), reviewed: readJson(REVIEWS, []).filter((r) => r.uid === uid).map((r) => r.pid), orders: readJson(ORDERS, []).filter((o) => String(o.chat) === uid).slice(-30).reverse().map(myOrder) }];
  }
  if (M === 'POST' && (a === 'fav' || a === 'follow')) {
    const all = readJson(FAVS, {}), f = favOf(all, uid), key = a, v = a === 'fav' ? Number(body.id) : String(body.shop);
    if (a === 'fav' && !readJson(PRODUCTS, []).some((p) => p.id === v)) return [404, { ok: false, error: 'Topilmadi' }];
    if (a === 'follow' && v !== 'admin' && !activeSeller(v)) return [404, { ok: false, error: 'Topilmadi' }];
    const on = !f[key].includes(v);
    f[key] = on ? [...f[key], v].slice(-300) : f[key].filter((x) => x !== v);
    writeJson(FAVS, all);
    return [200, { ok: true, on }];
  }
  if (M === 'POST' && a === 'cancel') { const err = await cancelByBuyer(body.id, uid); return err ? [400, { ok: false, error: err }] : [200, { ok: true }]; }
  if (M === 'POST' && a === 'review') { await addReview(user, body); return [200, { ok: true, rating: ratingOf(Number(body.id)) }]; }
  if (M === 'POST' && a === 'ask') { if (tooFast(uid)) throw new Error('Biroz kuting'); await askSeller(user, body); return [200, { ok: true }]; }
  if (M === 'POST' && a === 'promo') {
    const r = findPromo(body.code, uid);
    if (r.error) return [400, { ok: false, error: r.error }];
    return [200, { ok: true, code: r.promo.code, percent: r.promo.percent, owner: r.promo.owner, shop: shopOf(r.promo.owner) }];
  }
  return [404, { ok: false, error: 'Topilmadi' }];
}
function shopsList() {
  const prods = readJson(PRODUCTS, []).filter(sellable), favs = Object.values(readJson(FAVS, {}));
  const ids = ['admin', ...readJson(SELLERS, []).filter((s) => s.status === 'faol' && subActive(s)).map((s) => String(s.id))];
  return ids.map((id) => ({ id, name: shopOf(id), about: id === 'admin' ? '' : sellerOf(id)?.about || '', promo: tariffOf(id) === 'reklama', logo: logoUrl(id), count: prods.filter((p) => String(p.owner || 'admin') === id).length, followers: favs.filter((f) => f.follow?.includes(id)).length }))
    .filter((s) => s.count);
}

// ---- do'st taklif qilish (referal): t.me/bot?start=ref_<id> ----
const BONUSES = D('bonuses.json'); // { uid: to'langan summa }
async function linkReferral(uid, inviter, from) {
  if (inviter === uid) return;
  const us = readJson(USERS, {}), u = us[uid];
  if (!u || u.invitedBy || !us[inviter]) return;
  // faqat yangi odam: 10 daqiqa ichida birinchi marta kirgan va hali buyurtma bermagan
  if (Date.now() - Date.parse(u.first || 0) > 600000 || readJson(ORDERS, []).some((o) => String(o.chat) === uid)) return;
  u.invitedBy = inviter; writeJson(USERS, us); userCache.delete(uid);
  await send(inviter, `🎁 Do‘stingiz ${from?.first_name || ''} sizning havolangiz orqali qo‘shildi! U xarid qilsa, ${REF_PERCENT}% bonus olasiz.`);
}
function refInfo(uid) {
  const us = readJson(USERS, {}), friends = Object.entries(us).filter(([, u]) => u.invitedBy === uid).map(([id]) => id);
  const earned = Math.round(readJson(ORDERS, []).filter((o) => o.status === 'yuborildi' && friends.includes(String(o.chat))).reduce((s, o) => s + o.total, 0) * REF_PERCENT / 100);
  const paid = Number(readJson(BONUSES, {})[uid] || 0);
  return { link: BOT_USERNAME ? `https://t.me/${BOT_USERNAME}?start=ref_${uid}` : '', friends: friends.length, earned, paid, balance: Math.max(0, earned - paid), rate: REF_PERCENT };
}

// ---- tariflar: «oddiy» — odatiy komissiya; «reklama» — yuqoriroq komissiya, mahsulotlar ro'yxat boshida ----
const TARIFFS = () => ({ oddiy: { name: 'Oddiy', rate: COMMISSION }, reklama: { name: 'Reklama ⭐', rate: AD_COMMISSION }, obuna: { name: 'Oylik obuna 📅', rate: 0, price: SUB_PRICE } });
const tariffOf = (owner) => { if (!owner || owner === 'admin') return 'oddiy'; const t = sellerOf(owner)?.tariff; return t === 'reklama' || t === 'obuna' ? t : 'oddiy'; };
const DAY = 86400000;
const uzDate = (ms) => { const d = new Date(ms + 5 * 3600000); return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`; };
// obuna: 3 kun qolganda eslatma, tugaganda xabar (har biri bir marta)
async function subCycle() {
  const list = readJson(SELLERS, []), now = Date.now(), card = process.env.CARD_NUMBER || CARD;
  const pay = card ? `\n\n💳 Karta: ${card.replace(/(\d{4})(?=\d)/g, '$1 ')}\nTo‘lagach chekni shu yerga yuboring.` : '\n\nTo‘lov uchun admin bilan bog‘laning.';
  let changed = false;
  for (const s of list.filter((x) => x.status === 'faol' && x.tariff === 'obuna' && x.subUntil)) {
    if (s.subUntil > now && s.subUntil - now < 3 * DAY && s.subWarned !== s.subUntil) {
      s.subWarned = s.subUntil; changed = true;
      await send(s.id, `📅 Obunangiz ${uzDate(s.subUntil)} da tugaydi.\nUzaytirish: ${money(SUB_PRICE)} (1 oy).${pay}`).catch(() => {});
    }
    if (s.subUntil <= now && s.subEnded !== s.subUntil) {
      s.subEnded = s.subUntil; changed = true;
      await send(s.id, `⛔ Obunangiz tugadi — mahsulotlaringiz do‘konda vaqtincha ko‘rinmaydi.\nTo‘lov qilsangiz darhol qaytadi: ${money(SUB_PRICE)} (1 oy).${pay}`).catch(() => {});
      if (ADMIN) await send(ADMIN, `⛔ «${s.shop}» obunasi tugadi, mahsulotlari yashirildi.\nTo‘lov kelganda: Admin panel → Sotuvchilar → 💰 Obuna to‘lovi`).catch(() => {});
    }
  }
  if (changed) writeJson(SELLERS, list);
}
const rateOf = (owner) => (!owner || owner === 'admin') ? 0 : TARIFFS()[tariffOf(owner)].rate;

// ---- sotuvchilardan komissiya to'lovlari ----
const PAYMENTS = D('payments.json'); // [{ seller, amount, at }]
function sellerBalance(owner) {
  const sold = readJson(ORDERS, []).filter((o) => o.owner === String(owner) && o.status === 'yuborildi');
  // komissiya har buyurtma vaqtidagi tarif bo'yicha (buyurtmada saqlangan), bo'lmasa joriy tarif
  const fee = sold.reduce((s, o) => s + Math.round(o.total * (o.rate ?? rateOf(owner)) / 100), 0);
  const pays = readJson(PAYMENTS, []).filter((p) => p.seller === String(owner) && p.kind !== 'obuna');
  const paid = pays.reduce((s, p) => s + p.amount, 0);
  return { sum: sold.reduce((s, o) => s + o.total, 0), count: sold.length, fee, paid, debt: Math.max(0, fee - paid), payments: pays.slice(-20).reverse() };
}

// ---- har 3 kunda komissiya hisob-kitobi: qarzi bor sotuvchiga eslatma, adminga umumiy hisobot ----
const BILL_DAYS = Number(process.env.COMMISSION_DAYS) || 3;
const BILLING = D('billing.json'); // { last }
async function commissionCycle() {
  const st = readJson(BILLING, {}), now = Date.now();
  if (!st.last) { writeJson(BILLING, { last: now }); return; } // birinchi ishga tushishda hisob boshlanadi
  if (now - st.last < BILL_DAYS * 86400000) return;
  writeJson(BILLING, { last: now });
  const card = process.env.CARD_NUMBER || CARD, lines = [];
  let total = 0;
  for (const s of readJson(SELLERS, []).filter((x) => ACTIVE_SELLER.includes(x.status))) {
    const b = sellerBalance(s.id);
    if (b.debt <= 0) continue;
    total += b.debt; lines.push(`• ${s.shop}: ${money(b.debt)}`);
    await send(s.id, `🧾 ${BILL_DAYS} kunlik komissiya hisob-kitobi\n\nTo‘lanishi kerak: ${money(b.debt)}\n(jami komissiya ${money(b.fee)}, to‘langan ${money(b.paid)})` +
      (card ? `\n\n💳 Karta: ${card.replace(/(\d{4})(?=\d)/g, '$1 ')}\nTo‘lagach chekni shu yerga yuboring.` : '\n\nTo‘lov uchun admin bilan bog‘laning.')).catch(() => {});
  }
  if (ADMIN) await send(ADMIN, lines.length ? `🧾 ${BILL_DAYS} kunlik komissiya: ${lines.length} ta sotuvchidan jami ${money(total)} kutilmoqda\n\n${lines.join('\n')}\n\nTo‘lov kelganda: Admin panel → Sotuvchilar → 💰 To‘lov qabul qilish` : `🧾 ${BILL_DAYS} kunlik komissiya: qarzi bor sotuvchi yo‘q ✅`).catch(() => {});
}
const nextBill = () => { const l = readJson(BILLING, {}).last; return l ? l + BILL_DAYS * 86400000 : null; };

// ---- xaridor uchun sahifalar: oferta va qaytarish (admin panelda o'zgartiriladi) ----
const PAGE_DEFAULTS = {
  oferta: `📄 Ommaviy oferta\n\n1. {do‘kon} — bir nechta sotuvchining mahsulotlari joylangan onlayn do‘kon. Har bir mahsulotni uning sotuvchisi sotadi va unga javob beradi.\n2. Buyurtma berish orqali siz shu shartlarga rozilik bildirasiz.\n3. Narx — mahsulot sahifasida ko‘rsatilgan narx. Yetkazish narxi alohida kelishiladi.\n4. To‘lov: buyurtma tasdiqlangach sotuvchi kartasiga.\n5. Yetkazish: pochta yoki kuryer orqali, odatda 1–5 kun.\n6. Nizolar avval muzokara yo‘li bilan, so‘ng O‘zbekiston qonunchiligi asosida hal qilinadi.`,
  qaytarish: `↩️ Qaytarish qoidalari\n\n1. Tovar sizga to‘g‘ri kelmasa, olgan kundan boshlab 10 kun ichida qaytarishingiz mumkin.\n2. Tovar ishlatilmagan, yorlig‘i va qadog‘i saqlangan bo‘lishi kerak.\n3. Nuqsonli tovar bo‘lsa, yetkazish xarajatini sotuvchi to‘laydi.\n4. Qaytarish uchun botda buyurtma raqamini yozib murojaat qiling.\n5. Pul tovar qaytib kelgach 3 ish kuni ichida qaytariladi.`,
};
const pageFile = (n) => D(`page-${n}.txt`);
const pageRaw = (n) => { try { return fs.readFileSync(pageFile(n), 'utf8').replace(/^﻿/, '').trim() || PAGE_DEFAULTS[n]; } catch { return PAGE_DEFAULTS[n]; } };
const pageText = (n) => pageRaw(n).replaceAll('{do‘kon}', SHOP);

// ---- admin panel API (faqat ADMIN, Telegram initData bilan tekshiriladi) ----
// panelda yuklangan rasm Telegramga (admin chatiga) yuboriladi va file_id olinadi:
// shunda rasm botdagi katalogda ham, saytda ham bir xil ishlaydi
async function uploadPhoto(dataUrl, caption, chatId = ADMIN, markup) {
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|png|webp);base64,(.+)$/);
  if (!m) throw new Error('Rasm formati noto‘g‘ri');
  const fd = new FormData();
  fd.append('chat_id', chatId);
  fd.append('caption', caption);
  if (markup) fd.append('reply_markup', JSON.stringify(markup));
  fd.append('photo', new Blob([Buffer.from(m[2], 'base64')], { type: `image/${m[1]}` }), `photo.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
  const r = await fetch(`${API}/sendPhoto`, { method: 'POST', body: fd });
  const j = await r.json();
  if (!j.ok) throw new Error('Rasm yuklanmadi: ' + j.description);
  return j.result.photo.at(-1).file_id;
}

function productInput(b, old = {}) {
  const name = String(b.name ?? old.name ?? '').trim().slice(0, 80);
  const price = Math.round(Number(String(b.price ?? old.price ?? '').replace(/\D/g, '')));
  const sizes = Array.isArray(b.sizes) ? b.sizes : String(b.sizes ?? (old.sizes || []).join(',')).split(',');
  const cat = Number(b.cat ?? old.cat ?? CATS.length - 1);
  if (!name) throw new Error('Nomini yozing');
  if (!price || price < 100) throw new Error('Narxni yozing');
  // chegirma: eski narx (bo'sh yoki 0 — chegirma yo'q); qoldiq: bo'sh — cheklanmagan
  const oldPrice = Math.round(Number(String(b.oldPrice ?? old.oldPrice ?? '').replace(/\D/g, ''))) || 0;
  if (oldPrice && oldPrice <= price) throw new Error('Eski narx yangi narxdan katta bo‘lishi kerak');
  const sRaw = b.stock !== undefined ? b.stock : old.stock;
  const stock = sRaw === '' || sRaw === null || sRaw === undefined ? null : Math.round(Number(String(sRaw).replace(/\D/g, '')));
  if (stock !== null && !(stock >= 0 && stock <= 99999)) throw new Error('Qoldiq sonini to‘g‘ri yozing');
  // aksiya: aksiya narxi + necha soat davom etadi (bo'sh — aksiya yo'q). Forma yubormasa — eskisi qoladi
  let dealPrice = old.dealPrice || 0, dealUntil = old.dealUntil || 0;
  if (b.dealPrice !== undefined) {
    dealPrice = Math.round(Number(String(b.dealPrice).replace(/\D/g, ''))) || 0;
    const hours = Number(String(b.dealHours ?? '').replace(',', '.')) || 0;
    if (!dealPrice) { dealPrice = 0; dealUntil = 0; }
    else {
      if (dealPrice >= price) throw new Error('Aksiya narxi oddiy narxdan arzon bo‘lishi kerak');
      if (hours > 0) { if (hours > 720) throw new Error('Aksiya ko‘pi bilan 720 soat (30 kun)'); dealUntil = Date.now() + Math.round(hours * 3600000); }
      else if (!(dealUntil > Date.now())) throw new Error('Aksiya necha soat davom etishini yozing');
    }
  }
  return { name, price, oldPrice, stock, dealPrice, dealUntil, sizes: sizes.map((s) => String(s).trim()).filter(Boolean).slice(0, 20), desc: String(b.desc ?? old.desc ?? '').trim().slice(0, 300), cat: CATS[cat] ? cat : CATS.length - 1 };
}

let broadcasting = false;
const adminOrder = (o) => ({ id: o.id, shop: shopOf(o.owner), name: o.name, username: o.username, phone: o.phone, address: o.address, items: o.items, total: o.total, status: o.status, at: o.at, prepay: o.prepay || 0, pay: o.pay || '' });

async function adminApi(req, url) {
  const user = checkInitData(req.headers['x-init-data']);
  if (!user || !ADMIN || String(user.id) !== ADMIN) return [403, { ok: false, error: 'Bu panel faqat admin uchun' }];
  const parts = url.pathname.split('/').slice(3); // /api/admin/<a>/<b>/<c>
  const [a, b, c] = parts, M = req.method;
  const body = M === 'POST' ? JSON.parse(await readBody(req, 4_000_000) || '{}') : {};
  const orders = () => readJson(ORDERS, []);

  if (M === 'GET' && a === 'stats') {
    const all = orders(), today = new Date().toISOString().slice(0, 10);
    const t = all.filter((o) => o.at.startsWith(today) && o.status !== 'bekor');
    const prods = readJson(PRODUCTS, []);
    return [200, { ok: true, shop: SHOP, todayCount: t.length, todaySum: t.reduce((s, o) => s + o.total, 0), newOrders: all.filter((o) => o.status === 'yangi').length,
      totalSum: all.filter((o) => o.status === 'yuborildi').reduce((s, o) => s + o.total, 0), products: prods.length, pendingProducts: prods.filter((p) => p.status === 'kutilmoqda').length,
      pendingSellers: readJson(SELLERS, []).filter((s) => s.status === 'kutilmoqda').length, complaints: readJson(COMPLAINTS, []).length, cats: CATS, users: userStats(all) }];
  }
  if (M === 'GET' && a === 'orders') return [200, { ok: true, items: orders().slice(-300).reverse().map(adminOrder) }];
  if (M === 'POST' && a === 'orders' && c === 'pay') { const r = await prepayDecision(Number(b), !!body.yes, true, ADMIN); return r.error ? [400, { ok: false, error: r.error }] : [200, { ok: true, item: adminOrder(r.o) }]; }
  if (M === 'POST' && a === 'orders' && c === 'status') {
    const o = await setOrderStatus(Number(b), body.status, true, ADMIN);
    return o ? [200, { ok: true, item: adminOrder(o) }] : [400, { ok: false, error: 'Holat o‘zgarmadi' }];
  }
  if (M === 'GET' && a === 'products') return [200, { ok: true, items: readJson(PRODUCTS, []).slice().reverse().map((p) => ({ ...panelProduct(p), owner: p.owner || 'admin' })) }];
  if (M === 'POST' && a === 'products' && !b) {
    const inp = productInput(body);
    const list = await buildPhotos(imagesOf(body), null, ADMIN, `✅ Panel orqali qo‘shildi: ${inp.name} — ${money(inp.price)}`);
    if (!list.length) throw new Error('Rasm tanlang');
    const all = readJson(PRODUCTS, []);
    const id = all.reduce((x, p) => Math.max(x, p.id), 0) + 1;
    const p = { id, owner: 'admin', ...inp, status: 'faol' }; applyPhotos(p, list); syncStockStatus(p);
    all.push(p); writeJson(PRODUCTS, all); notifyFollowers(p);
    return [200, { ok: true, id }];
  }
  if (M === 'POST' && a === 'products' && b) {
    const all = readJson(PRODUCTS, []), p = all.find((x) => x.id === Number(b));
    if (!p) return [404, { ok: false, error: 'Mahsulot topilmadi' }];
    if (c === 'delete') { writeJson(PRODUCTS, all.filter((x) => x !== p)); return [200, { ok: true }]; }
    if (c === 'approve') { await productDecision(p.id, !!body.yes); return [200, { ok: true }]; }
    if (c === 'stock') { p.status = body.available ? 'faol' : 'tugadi'; if (body.available && p.stock === 0) p.stock = null; writeJson(PRODUCTS, all); return [200, { ok: true }]; }
    const before = priceOf(p);
    Object.assign(p, productInput(body, p));
    if (imagesOf(body)) applyPhotos(p, await buildPhotos(imagesOf(body), p, ADMIN, `✏️ Rasm yangilandi: ${p.name}`));
    syncStockStatus(p); writeJson(PRODUCTS, all); notifyPriceDrop(p, before);
    return [200, { ok: true }];
  }
  if (a === 'promos') {
    if (M === 'POST' && b && c === 'delete') { promoDelete('admin', b); return [200, { ok: true }]; }
    if (M === 'POST') promoCreate('admin', body);
    return [200, { ok: true, items: promoList('admin') }];
  }
  if (M === 'GET' && a === 'sellers') {
    const all = orders();
    return [200, { ok: true, active: activeSellerCount(), max: MAX_SELLERS, tariffs: TARIFFS(), items: readJson(SELLERS, []).slice().reverse().map((s) => ({ ...s, card: undefined, tariff: tariffOf(String(s.id)), debt: sellerBalance(s.id).debt, products: readJson(PRODUCTS, []).filter((p) => p.owner === String(s.id)).length, sales: all.filter((o) => o.owner === String(s.id) && o.status === 'yuborildi').reduce((x, o) => x + o.total, 0) })) }];
  }
  // sotuvchi tarifini almashtirish
  if (M === 'POST' && a === 'sellers' && b && c === 'tariff') {
    const list = readJson(SELLERS, []), s = list.find((x) => String(x.id) === b);
    if (!s) return [404, { ok: false, error: 'Topilmadi' }];
    s.tariff = ['reklama', 'obuna'].includes(body.tariff) ? body.tariff : 'oddiy';
    // obunaga o'tganda birinchi oy bepul sinov emas — to'lov kelguncha 3 kun muhlat beriladi
    if (s.tariff === 'obuna' && !(s.subUntil > Date.now())) s.subUntil = Date.now() + 3 * DAY;
    writeJson(SELLERS, list);
    const t = TARIFFS()[s.tariff];
    await send(s.id, s.tariff === 'obuna'
      ? `💼 Tarifingiz o‘zgardi: ${t.name} — oyiga ${money(SUB_PRICE)}, sotuvdan komissiya olinmaydi.\nObuna ${uzDate(s.subUntil)} gacha. Undan keyin to‘lov qilinmasa, mahsulotlar vaqtincha yashiriladi.`
      : `💼 Tarifingiz o‘zgardi: ${t.name}, komissiya ${t.rate}%.${s.tariff === 'reklama' ? '\nMahsulotlaringiz endi do‘konda ro‘yxat boshida «⭐ Tavsiya» belgisi bilan chiqadi.' : ''}`);
    return [200, { ok: true }];
  }
  // sotuvchidan komissiya to'lovi qabul qilindi
  if (M === 'POST' && a === 'payments') {
    const s = sellerOf(body.seller), amount = Math.round(Number(String(body.amount || '').replace(/\D/g, '')));
    if (!s) return [404, { ok: false, error: 'Sotuvchi topilmadi' }];
    if (!(amount > 0)) throw new Error('Summani yozing');
    if (body.kind === 'obuna') { // oylik obuna to'lovi: muddatni uzaytiradi
      const months = Math.max(1, Math.min(12, Math.round(Number(body.months) || 1)));
      const list = readJson(SELLERS, []), x = list.find((y) => String(y.id) === String(s.id));
      x.subUntil = Math.max(Date.now(), x.subUntil || 0) + months * 30 * DAY; writeJson(SELLERS, list);
      const l = readJson(PAYMENTS, []); l.push({ seller: String(s.id), amount, kind: 'obuna', months, at: new Date().toISOString() }); writeJson(PAYMENTS, l);
      await send(s.id, `✅ Obuna to‘lovingiz qabul qilindi: ${money(amount)} (${months} oy).\nObuna ${uzDate(x.subUntil)} gacha faol, mahsulotlaringiz do‘konda ko‘rinadi.`);
      return [200, { ok: true, subUntil: x.subUntil }];
    }
    const l = readJson(PAYMENTS, []); l.push({ seller: String(s.id), amount, at: new Date().toISOString() }); writeJson(PAYMENTS, l);
    await send(s.id, `✅ Komissiya to‘lovingiz qabul qilindi: ${money(amount)}. Qoldiq qarz: ${money(sellerBalance(s.id).debt)}.`);
    return [200, { ok: true }];
  }
  if (M === 'POST' && a === 'logo') {
    const fid = await uploadPhoto(body.image, '🏷 Do‘kon logosi yangilandi');
    process.env.SHOP_LOGO = fid; saveEnv('SHOP_LOGO', fid);
    return [200, { ok: true, logo: logoUrl('admin') }];
  }
  // do'st taklif qilish bonuslari
  if (M === 'GET' && a === 'bonuses') {
    const us = readJson(USERS, {}), inviters = [...new Set(Object.values(us).map((u) => u.invitedBy).filter(Boolean))];
    return [200, { ok: true, rate: REF_PERCENT, items: inviters.map((id) => ({ id, name: us[id]?.name || id, username: us[id]?.username || '', ...refInfo(id) })).sort((x, y) => y.balance - x.balance) }];
  }
  if (M === 'POST' && a === 'bonuses' && b && c === 'pay') {
    const r = refInfo(b);
    if (!r.balance) throw new Error('To‘lanadigan bonus yo‘q');
    const all = readJson(BONUSES, {}); all[b] = r.earned; writeJson(BONUSES, all);
    await send(b, `🎁 Bonusingiz to‘landi: ${money(r.balance)}. Rahmat, do‘stlaringizni taklif qilishda davom eting!`);
    return [200, { ok: true }];
  }
  if (M === 'POST' && a === 'sellers' && b) {
    if (c === 'chat') { const s = await startDm(b); return s ? [200, { ok: true }] : [404, { ok: false, error: 'Topilmadi' }]; }
    if (c === 'approve' || c === 'reject') { const s = await sellerDecision(b, c === 'approve'); return s ? [200, { ok: true }] : [404, { ok: false, error: 'Topilmadi' }]; }
    const list = readJson(SELLERS, []), s = list.find((x) => String(x.id) === b);
    if (!s) return [404, { ok: false, error: 'Topilmadi' }];
    if (c === 'block') s.status = 'bloklangan';
    else if (c === 'unblock') { if (!ACTIVE_SELLER.includes(s.status)) assertSellerPlace(s.id); s.status = 'faol'; }
    else if (c === 'trust') s.trusted = !s.trusted;
    else return [400, { ok: false, error: 'Noma’lum amal' }];
    writeJson(SELLERS, list);
    if (c === 'block') await send(s.id, 'Hisobingiz admin tomonidan to‘xtatildi.');
    if (c === 'unblock') await send(s.id, '✅ Hisobingiz qayta faollashtirildi.');
    return [200, { ok: true }];
  }
  // ---- sozlamalar ----
  if (M === 'GET' && a === 'settings') return [200, { ok: true, shop: SHOP, logo: logoUrl('admin'), phone: PHONE, card: process.env.CARD_NUMBER || CARD, payNote: PAY_NOTE, commission: COMMISSION, retention: RETENTION_DAYS, complaintLimit: COMPLAINT_LIMIT, maxSellers: MAX_SELLERS, productReview: PRODUCT_REVIEW, sellerTerms: termsRaw(), adCommission: AD_COMMISSION, subPrice: SUB_PRICE, prepay: PREPAY, refPercent: REF_PERCENT, oferta: pageRaw('oferta'), qaytarish: pageRaw('qaytarish'), welcome: WELCOME.replace(/\\n/g, '\n'), cats: CATS, faq: FAQ }];
  if (M === 'POST' && a === 'settings') {
    const one = (s, n) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);
    const shop = one(body.shop, 60), phone = one(body.phone, 30), payNote = one(body.payNote, 300);
    const card = digits(body.card), commission = Number(body.commission), retention = Math.round(Number(body.retention)), limit = Math.round(Number(body.complaintLimit));
    if (!shop) throw new Error('Do‘kon nomini yozing');
    if (card && card.length !== 16) throw new Error('Karta raqami 16 ta raqam bo‘lishi kerak');
    if (!(commission >= 0 && commission <= 50)) throw new Error('Komissiya 0 dan 50 gacha bo‘lsin');
    if (!(retention >= 7 && retention <= 3650)) throw new Error('Saqlash muddati 7 kundan kam bo‘lmasin');
    if (!(limit >= 1 && limit <= 100)) throw new Error('Shikoyat chegarasi 1 dan 100 gacha');
    const maxS = body.maxSellers === undefined ? MAX_SELLERS : Math.round(Number(body.maxSellers));
    if (!(maxS >= 1 && maxS <= 500)) throw new Error('Sotuvchilar chegarasi 1 dan 500 gacha');
    MAX_SELLERS = maxS; saveEnv('MAX_SELLERS', MAX_SELLERS);
    if (typeof body.sellerTerms === 'string') { const st = body.sellerTerms.trim().slice(0, 5000); fs.writeFileSync(TERMS_FILE, st || DEFAULT_TERMS, 'utf8'); }
    if (body.adCommission !== undefined) {
      const ad = Number(body.adCommission), rp = Number(body.refPercent);
      if (!(ad >= 0 && ad <= 50)) throw new Error('Reklama tarifi komissiyasi 0 dan 50 gacha');
      if (!(rp >= 0 && rp <= 20)) throw new Error('Do‘st bonusi 0 dan 20 foizgacha');
      AD_COMMISSION = ad; REF_PERCENT = rp; saveEnv('AD_COMMISSION_PERCENT', ad); saveEnv('REF_PERCENT', rp);
    }
    if (body.subPrice !== undefined) {
      const sp = Math.round(Number(String(body.subPrice).replace(/\D/g, '')));
      if (!(sp >= 1000)) throw new Error('Oylik obuna narxini yozing (kamida 1 000 so‘m)');
      SUB_PRICE = sp; saveEnv('SUB_PRICE', sp);
    }
    if (body.prepay !== undefined) {
      const pp = Math.round(Number(body.prepay));
      if (!(pp >= 0 && pp <= 100)) throw new Error('Oldindan to‘lov 0 dan 100 foizgacha');
      PREPAY = pp; saveEnv('PREPAY_PERCENT', pp);
    }
    for (const n of ['oferta', 'qaytarish']) if (typeof body[n] === 'string') fs.writeFileSync(pageFile(n), body[n].trim().slice(0, 8000) || PAGE_DEFAULTS[n], 'utf8');
    if (body.productReview !== undefined) { PRODUCT_REVIEW = !!body.productReview; saveEnv('PRODUCT_REVIEW', PRODUCT_REVIEW ? '1' : '0'); if (!PRODUCT_REVIEW) releasePending(); }
    const welcome = String(body.welcome || '').trim().slice(0, 1000).replace(/\r?\n/g, '\\n');
    SHOP = shop; PHONE = phone; PAY_NOTE = payNote || PAY_NOTE; COMMISSION = commission; RETENTION_DAYS = retention; COMPLAINT_LIMIT = limit; WELCOME = welcome;
    process.env.CARD_NUMBER = card;
    for (const [k, v] of [['SHOP_NAME', SHOP], ['SHOP_PHONE', PHONE], ['PAY_NOTE', PAY_NOTE], ['CARD_NUMBER', card], ['COMMISSION_PERCENT', COMMISSION], ['RETENTION_DAYS', RETENTION_DAYS], ['COMPLAINT_LIMIT', COMPLAINT_LIMIT], ['WELCOME_TEXT', WELCOME]]) saveEnv(k, v);
    return [200, { ok: true }];
  }
  // ---- bo'limlar: oxirgi «Boshqa» o'chirilmaydi; o'chirilgan bo'lim mahsulotlari «Boshqa»ga o'tadi ----
  if (M === 'POST' && a === 'cats') {
    const i = Number(body.i), name = String(body.name || '').trim().slice(0, 40), all = readJson(PRODUCTS, []);
    const last = CATS.length - 1;
    const catOf = (p) => p.cat ?? last;
    if (body.action === 'rename') { if (!CATS[i] || !name) throw new Error('Nomini yozing'); CATS[i] = name; }
    else if (body.action === 'add') {
      if (!name) throw new Error('Nomini yozing');
      if (CATS.length >= 30) throw new Error('Bo‘lim juda ko‘p');
      for (const p of all) if (catOf(p) === last) p.cat = last + 1; // «Boshqa» bir pog'ona suriladi
      CATS.splice(last, 0, name);
    } else if (body.action === 'delete') {
      if (!(i >= 0 && i < last)) throw new Error('Bu bo‘limni o‘chirib bo‘lmaydi');
      for (const p of all) { const c = catOf(p); if (c === i) p.cat = last - 1; else if (c > i) p.cat = c - 1; }
      CATS.splice(i, 1);
    } else throw new Error('Noma’lum amal');
    writeJson(PRODUCTS, all); writeJson(D('cats.json'), CATS);
    return [200, { ok: true, cats: CATS }];
  }
  if (M === 'POST' && a === 'faq') {
    const items = (Array.isArray(body.items) ? body.items : []).map((x) => ({ q: String(x.q || '').trim().slice(0, 200), a: String(x.a || '').trim().slice(0, 1500) })).filter((x) => x.q && x.a).slice(0, 100);
    FAQ = items; writeJson(D('faq.json'), FAQ);
    return [200, { ok: true, count: FAQ.length }];
  }
  // ---- mijozlar ----
  if (M === 'GET' && a === 'users') {
    const all = orders(), us = readJson(USERS, {});
    const items = Object.entries(us).map(([id, u]) => {
      const mine = all.filter((o) => String(o.chat) === id);
      return { id, ...u, days: undefined, activeDays: (u.days || []).length, phone: u.phoneTyped || u.phone || mine.at(-1)?.phone || '', orders: mine.length, sum: mine.filter((o) => o.status !== 'bekor').reduce((s, o) => s + o.total, 0), seller: !!sellerOf(id), admin: id === ADMIN };
    }).sort((x, y) => String(y.last).localeCompare(String(x.last)));
    return [200, { ok: true, items }];
  }
  if (M === 'POST' && a === 'users' && b && (c === 'block' || c === 'unblock')) {
    if (b === ADMIN) throw new Error('O‘zingizni bloklab bo‘lmaydi');
    const us = readJson(USERS, {});
    if (!us[b]) return [404, { ok: false, error: 'Topilmadi' }];
    us[b].blocked = c === 'block'; writeJson(USERS, us); userCache.delete(b);
    return [200, { ok: true }];
  }
  // ---- hammaga xabar (sekin yuboriladi: Telegram cheklovi ~30 xabar/soniya) ----
  if (M === 'POST' && a === 'broadcast') {
    const text = String(body.text || '').trim().slice(0, 3500);
    if (text.length < 2) throw new Error('Xabar matnini yozing');
    if (broadcasting) throw new Error('Oldingi xabar hali yuborilmoqda');
    const ids = Object.entries(readJson(USERS, {})).filter(([id, u]) => !u.blocked && id !== ADMIN).map(([id]) => id);
    broadcasting = true;
    (async () => {
      let okN = 0, bad = 0;
      for (const id of ids) {
        try { await api('sendMessage', { chat_id: id, text, ...(body.withShop && WEBAPP_URL ? inline([[{ text: '🛍 Do‘konni ochish', web_app: { url: WEBAPP_URL } }]]) : {}) }); okN++; } catch { bad++; }
        await new Promise((r) => setTimeout(r, 60));
      }
      broadcasting = false;
      if (ADMIN) await send(ADMIN, `📣 Xabar yuborildi: ${okN} ta yetib bordi${bad ? `, ${bad} tasiga bormadi (botni o‘chirib qo‘yganlar)` : ''}.`);
    })();
    return [200, { ok: true, count: ids.length }];
  }
  if (M === 'GET' && a === 'complaints') return [200, { ok: true, items: readJson(COMPLAINTS, []).slice().reverse().map((x) => ({ ...x, shop: shopOf(x.seller) })) }];
  if (M === 'GET' && a === 'report') {
    // har bir sotuvchi: sotuv, komissiya (tarif bo'yicha), to'langan, qarz; admin o'z sotuvi alohida
    const owners = new Set([...orders().filter((o) => o.status === 'yuborildi').map((o) => o.owner), ...readJson(PAYMENTS, []).map((p) => p.seller)]);
    const items = [...owners].map((id) => ({ id, shop: shopOf(id), own: id === 'admin', tariff: tariffOf(id), rate: rateOf(id), ...sellerBalance(id) }));
    return [200, { ok: true, commission: COMMISSION, items }];
  }
  return [404, { ok: false, error: 'Topilmadi' }];
}

// ---- sotuvchilar uchun shartlar: panelga birinchi kirishda ko'rsatiladi, «Roziman» bosilgach kiradi ----
const TERMS_FILE = D('seller-terms.txt');
const DEFAULT_TERMS = `1. Sotuvchi faqat o‘ziga tegishli, sifatli mahsulotni sotadi. Soxta brend va taqiqlangan tovarlar mumkin emas.
2. Har bir yuborilgan (sotilgan) buyurtmadan {komissiya}% komissiya ${'{do‘kon}'}ga to‘lanadi. Komissiya har hafta dushanba kuni hisoblanadi va 3 kun ichida to‘lanadi.
3. Buyurtmaga 24 soat ichida javob beriladi, tovar 3 kun ichida yuboriladi.
4. Mahsulot rasmi, narxi va o‘lchami haqiqatga mos bo‘lishi shart.
5. Mijozlar ma’lumoti faqat buyurtmani yetkazish uchun ishlatiladi, boshqa joyga berilmaydi.
6. Shikoyatlar ko‘p bo‘lsa yoki komissiya to‘lanmasa, hisob to‘xtatiladi.
7. Shartlar o‘zgarsa, sotuvchiga oldindan xabar beriladi.`;
const termsRaw = () => { try { return fs.readFileSync(TERMS_FILE, 'utf8').replace(/^﻿/, '').trim() || DEFAULT_TERMS; } catch { return DEFAULT_TERMS; } };
const termsText = () => termsRaw().replaceAll('{komissiya}', COMMISSION).replaceAll('{do‘kon}', SHOP);

// ---- sotuvchi paneli API: faqat o'z mahsulot va buyurtmalarini ko'radi ----
const uzDay = (ms) => new Date(ms + 5 * 36e5).toISOString().slice(0, 10); // Toshkent vaqti (UTC+5)
// panellar uchun: oddiy narx va aksiya alohida (tahrirlashda aralashmasin)
const panelProduct = (p) => ({ ...publicProduct(p), price: p.price, oldPrice: p.oldPrice > p.price ? p.oldPrice : 0, dealPrice: dealOn(p) ? p.dealPrice : 0, dealUntil: dealOn(p) ? p.dealUntil : 0, status: p.status || 'faol' });
const sellerProduct = panelProduct;
async function sellerApi(req, url) {
  const user = checkInitData(req.headers['x-init-data']);
  if (!user) return [403, { ok: false, error: 'Telegram orqali oching' }];
  const uid = String(user.id), s = sellerOf(uid);
  if (!s) return [403, { ok: false, error: 'Siz hali sotuvchi emassiz. Botda «🏪 Sotuvchilar uchun» tugmasini bosing.' }];
  if (s.status !== 'faol') return [403, { ok: false, error: s.status === 'kutilmoqda' ? 'Arizangiz ko‘rib chiqilmoqda.' : 'Hisobingiz faol emas. Admin bilan bog‘laning.' }];
  const [a, b, c] = url.pathname.split('/').slice(3), M = req.method;
  const body = M === 'POST' ? JSON.parse(await readBody(req, 4_000_000) || '{}') : {};
  const mineOrders = () => readJson(ORDERS, []).filter((o) => o.owner === uid);
  // shartlarga rozi bo'lmaguncha panelning boshqa qismlari yopiq
  if (M === 'POST' && a === 'terms') {
    const l = readJson(SELLERS, []), me = l.find((x) => String(x.id) === uid);
    me.termsAt = new Date().toISOString(); writeJson(SELLERS, l);
    if (ADMIN) await send(ADMIN, `📝 «${s.shop}» (${s.name}, ${s.phone}) sotuvchilar shartlariga rozi bo‘ldi.`);
    return [200, { ok: true }];
  }
  if (!s.termsAt) return [200, { ok: true, needTerms: true, shop: s.shop, terms: termsText() }];
  if (M === 'GET' && a === 'me') {
    const all = mineOrders(), today = uzDay(Date.now()), prods = readJson(PRODUCTS, []).filter((p) => p.owner === uid);
    const t = all.filter((o) => uzDay(Date.parse(o.at)) === today && o.status !== 'bekor'), sold = all.filter((o) => o.status === 'yuborildi').reduce((x, o) => x + o.total, 0);
    const live = all.filter((o) => o.status !== 'bekor');
    const days = [...Array(7)].map((_, i) => { const d = uzDay(Date.now() - (6 - i) * 864e5); const x = live.filter((o) => uzDay(Date.parse(o.at)) === d); return { day: d, count: x.length, sum: x.reduce((s2, o) => s2 + o.total, 0) }; });
    const month = today.slice(0, 7), m30 = live.filter((o) => uzDay(Date.parse(o.at)).startsWith(month));
    const top = new Map();
    for (const o of live) for (const i of o.items) { const r = top.get(i.name) || { name: i.name, qty: 0, sum: 0 }; r.qty += i.qty; r.sum += i.qty * i.price; top.set(i.name, r); }
    const buyers = new Set(live.map((o) => o.chat)).size;
    return [200, { ok: true, shop: s.shop, name: s.name, logo: logoUrl(uid), trusted: !needReview(s), card: s.card || '', todayCount: t.length, todaySum: t.reduce((x, o) => x + o.total, 0),
      newOrders: all.filter((o) => o.status === 'yangi').length, totalSum: sold, ...(() => { const bal = sellerBalance(uid), t = TARIFFS()[tariffOf(uid)]; return { fee: bal.fee, paid: bal.paid, debt: bal.debt, payments: bal.payments, commission: t.rate, tariffName: t.name, nextBill: nextBill(), billDays: BILL_DAYS, tariff: tariffOf(uid), subUntil: sellerOf(uid)?.subUntil || 0, subPrice: SUB_PRICE, subActive: subActive(sellerOf(uid)) }; })(),
      products: prods.length, onSale: prods.filter((p) => p.status === 'faol').length, pendingProducts: prods.filter((p) => p.status === 'kutilmoqda').length, cats: CATS,
      days, monthCount: m30.length, monthSum: m30.reduce((x, o) => x + o.total, 0), allCount: all.length, cancelled: all.filter((o) => o.status === 'bekor').length, buyers,
      avg: live.length ? Math.round(live.reduce((x, o) => x + o.total, 0) / live.length) : 0, top: [...top.values()].sort((x, y) => y.qty - x.qty).slice(0, 5), termsAt: s.termsAt }];
  }
  if (M === 'GET' && a === 'terms') return [200, { ok: true, terms: termsText(), termsAt: s.termsAt }];
  if (M === 'GET' && a === 'orders') return [200, { ok: true, items: mineOrders().slice(-300).reverse().map(adminOrder) }];
  if (M === 'POST' && a === 'orders' && c === 'pay') { const r = await prepayDecision(Number(b), !!body.yes, false, uid); return r.error ? [400, { ok: false, error: r.error }] : [200, { ok: true, item: adminOrder(r.o) }]; }
  if (M === 'POST' && a === 'orders' && c === 'status') {
    const o = await setOrderStatus(Number(b), body.status, false, uid);
    return o ? [200, { ok: true, item: adminOrder(o) }] : [400, { ok: false, error: 'Holat o‘zgarmadi' }];
  }
  if (M === 'GET' && a === 'products') return [200, { ok: true, items: readJson(PRODUCTS, []).filter((p) => p.owner === uid).reverse().map(sellerProduct) }];
  if (M === 'POST' && a === 'products' && !b) {
    const inp = productInput(body);
    if (!imagesOf(body)?.length) throw new Error('Rasm tanlang');
    if (readJson(PRODUCTS, []).filter((p) => p.owner === uid).length >= 300) throw new Error('Mahsulotlar soni 300 tadan oshmasin');
    const review = !!(needReview(s) && ADMIN);
    const list = await buildPhotos(imagesOf(body), null, uid, `✅ Qo‘shildi: ${inp.name} — ${money(inp.price)}`);
    if (!list.length) throw new Error('Rasm tanlang');
    const fresh = readJson(PRODUCTS, []);
    const id = fresh.reduce((x, p) => Math.max(x, p.id), 0) + 1;
    const p = { id, owner: uid, ...inp, status: review ? 'kutilmoqda' : 'faol' }; applyPhotos(p, list); syncStockStatus(p);
    fresh.push(p); writeJson(PRODUCTS, fresh);
    if (review) await api('sendPhoto', { chat_id: ADMIN, photo: p.photo, caption: `🆕 Mahsulot tekshiruvga\n🏪 ${s.shop}\n${p.name} — ${money(p.price)}\n${p.sizes.join(', ')}`, ...inline([[{ text: '✅ Chiqarish', callback_data: `pa:${id}:1` }, { text: '✖ Rad', callback_data: `pa:${id}:0` }]]) }).catch((e) => console.error(e.message));
    else notifyFollowers(p);
    return [200, { ok: true, id, review }];
  }
  if (M === 'POST' && a === 'products' && b) {
    const all = readJson(PRODUCTS, []), p = all.find((x) => x.id === Number(b) && x.owner === uid);
    if (!p) return [404, { ok: false, error: 'Mahsulot topilmadi' }];
    if (c === 'delete') { writeJson(PRODUCTS, all.filter((x) => x !== p)); return [200, { ok: true }]; }
    if (c === 'stock') { if (p.status === 'kutilmoqda') throw new Error('Mahsulot hali tekshiruvda'); p.status = body.available ? 'faol' : 'tugadi'; if (body.available && p.stock === 0) p.stock = null; writeJson(PRODUCTS, all); return [200, { ok: true }]; }
    const before = priceOf(p);
    Object.assign(p, productInput(body, p));
    if (imagesOf(body)) applyPhotos(p, await buildPhotos(imagesOf(body), p, uid, `✏️ Rasm yangilandi: ${p.name}`));
    if (p.status !== 'kutilmoqda') syncStockStatus(p);
    writeJson(PRODUCTS, all); notifyPriceDrop(p, before);
    return [200, { ok: true }];
  }
  if (a === 'promos') {
    if (M === 'POST' && b && c === 'delete') { promoDelete(uid, b); return [200, { ok: true }]; }
    if (M === 'POST') promoCreate(uid, body);
    return [200, { ok: true, items: promoList(uid) }];
  }
  if (M === 'POST' && a === 'logo') {
    const fid = await uploadPhoto(body.image, '🏷 Do‘kon logosi yangilandi', uid);
    const l = readJson(SELLERS, []); l.find((x) => String(x.id) === uid).logo = fid; writeJson(SELLERS, l);
    return [200, { ok: true, logo: logoUrl(uid) }];
  }
  if (M === 'POST' && a === 'card') {
    const num = digits(body.card);
    if (num.length !== 16) throw new Error('Karta raqami 16 ta raqam bo‘lishi kerak');
    const l = readJson(SELLERS, []); l.find((x) => String(x.id) === uid).card = num; writeJson(SELLERS, l);
    return [200, { ok: true }];
  }
  return [404, { ok: false, error: 'Topilmadi' }];
}

function startWebServer() {
  const page = WEB('index.html');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)); };
    try {
      if (url.pathname === '/health' || url.pathname === '/healthz') return json(200, { ok: true, uptime: Math.round(process.uptime()) });
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(page));
      }
      if (req.method === 'GET' && (url.pathname === '/admin' || url.pathname === '/admin.html')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(WEB('admin.html')));
      }
      if (url.pathname.startsWith('/api/admin/')) {
        try { const [code, v] = await adminApi(req, url); return json(code, v); }
        catch (e) { return json(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && (url.pathname === '/seller' || url.pathname === '/seller.html')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(WEB('seller.html')));
      }
      if (url.pathname.startsWith('/api/seller/')) {
        try { const [code, v] = await sellerApi(req, url); return json(code, v); }
        catch (e) { return json(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && url.pathname === '/api/info') return json(200, { shop: SHOP, phone: PHONE, cats: CATS, regions: REGIONS, policy: policy(), payNote: PAY_NOTE, prepay: PREPAY, refPercent: REF_PERCENT, oferta: pageText('oferta'), qaytarish: pageText('qaytarish') });
      if (req.method === 'GET' && url.pathname === '/api/products') return json(200, readJson(PRODUCTS, []).filter(sellable).map(publicProduct).reverse());
      if (req.method === 'GET' && url.pathname === '/api/shops') return json(200, shopsList());
      if (req.method === 'GET' && url.pathname === '/api/assist') { const r = assist(url.searchParams.get('q')); return json(200, { ok: true, say: r.say, relaxed: r.relaxed, query: r.query, items: r.items.map(publicProduct) }); }
      const lg = url.pathname.match(/^\/logo\/(admin|\d+)$/);
      if (req.method === 'GET' && lg) {
        const buf = await logoImage(lg[1]);
        if (!buf) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=604800' });
        return res.end(buf);
      }
      if (req.method === 'GET' && url.pathname === '/api/reviews') return json(200, { ok: true, items: reviewsOf(Number(url.searchParams.get('p'))), rating: ratingOf(Number(url.searchParams.get('p'))) });
      if (['/api/me', '/api/fav', '/api/follow', '/api/cancel', '/api/review', '/api/ask', '/api/promo'].includes(url.pathname)) {
        try { const [code, v] = await userApi(req, url); return json(code, v); }
        catch (e) { return json(400, { ok: false, error: e.message }); }
      }
      const im = url.pathname.match(/^\/img\/(\d+)(?:\/(\d))?$/);
      if (req.method === 'GET' && im) {
        const buf = await productImage(Number(im[1]), Number(im[2] || 0));
        if (!buf) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' });
        return res.end(buf);
      }
      if (req.method === 'POST' && url.pathname === '/api/order') return json(200, await webOrder(JSON.parse(await readBody(req) || '{}')));
      res.writeHead(404); res.end();
    } catch (e) { console.error('web xato:', e.message); json(500, { ok: false, error: 'Server xatosi' }); }
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} band. .env da boshqa WEBAPP_PORT yozing yoki band qilgan dasturni to'xtating.`);
    else if (e.code === 'EACCES') console.error(`Port ${PORT} ga ruxsat yo'q (1024 dan kichik portlar uchun root kerak). 8787 kabi port ishlating, 80/443 ni nginx/caddy beradi.`);
    else console.error('Sayt serveri xatosi:', e.message);
    process.exit(1);
  });
  server.keepAliveTimeout = 65000; server.headersTimeout = 66000; // proxy (nginx, Render) ortida uzilmasligi uchun
  server.listen(PORT, LISTEN_HOST, () => console.log(`Do'kon sahifasi: http://${LISTEN_HOST}:${PORT}  (sog'liq tekshiruvi: /health)`));
  return server;
}

// bepul https manzil: cloudflared "quick tunnel" (hisob kerak emas). Manzil har ishga tushganda yangilanadi.
async function setWebAppUrl(u) {
  WEBAPP_URL = u;
  // do'kon pastdagi ko'k «🛍 Do‘kon» tugmasida turadi — klaviaturada takrorlanmaydi
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: '🛍 Do‘kon', web_app: { url: u } } }).catch((e) => console.error(e.message));
  console.log(`Do'kon sayti ochiq: ${u}`);
}
// yangi manzil internetda paydo bo'lguncha kutadi. Cloudflare DNS (DoH) orqali tekshiramiz:
// provayder DNS'iga erta so'rov yuborilsa, u "topilmadi" javobini eslab qoladi va sayt ochilmay qoladi
async function waitDns(u) {
  const host = new URL(u).hostname;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, { headers: { accept: 'application/dns-json' } });
      if ((await r.json()).Answer?.length) { await new Promise((ok) => setTimeout(ok, 15000)); return; }
    } catch {}
    await new Promise((ok) => setTimeout(ok, 3000));
  }
}
function startTunnel() {
  if (WEBAPP_URL) return setWebAppUrl(WEBAPP_URL);
  if (ON_PLATFORM || process.env.NO_TUNNEL === '1') { console.log('WEBAPP_URL yozilmagan: .env/hosting sozlamasiga WEBAPP_URL=https://... qo‘shing, aks holda do‘kon tugmasi chiqmaydi.'); return; }
  // papkadagi cloudflared, bo'lmasa tizimga o'rnatilgani (Linux serverda: apt/dnf bilan o'rnatiladi)
  const exe = [F('cloudflared.exe'), F('cloudflared')].find((f) => fs.existsSync(f)) || 'cloudflared';
  const { spawn } = require('child_process');
  const run = () => {
    const cp = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { windowsHide: true });
    let missing = false;
    cp.on('error', () => { missing = true; console.log('cloudflared topilmadi: do‘kon sayti faqat shu kompyuterda ochiladi (README ga qarang).'); });
    let found = false;
    const onData = (d) => {
      const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (m && !found) { found = true; waitDns(m[0]).then(() => setWebAppUrl(m[0])); }
    };
    cp.stdout.on('data', onData); cp.stderr.on('data', onData);
    cp.on('exit', () => { if (missing) return; console.log('Tunnel to‘xtadi, 10 soniyadan keyin qayta ulanadi...'); setTimeout(run, 10000); });
  };
  run();
}

function saveEnv(key, value) {
  try { saveEnvFile(key, value); } catch (e) { console.error(`Sozlama saqlanmadi (${key}): ${e.message}`); }
}
function saveEnvFile(key, value) {
  const p = D('.env');
  let s = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  if (new RegExp('^' + key + '=', 'm').test(s)) s = s.replace(new RegExp('^' + key + '=.*$', 'm'), () => key + '=' + value); else s += (s && !s.endsWith('\n') ? '\n' : '') + key + '=' + value + '\n';
  fs.writeFileSync(p, s, 'utf8');
}

async function sendFaq(chat) {
  const lines = FAQ.map((x, i) => `${i + 1}. ${x.q}\n${x.a}`);
  let chunk = '❓ Savol-javob';
  for (const l of lines) {
    if ((chunk + '\n\n' + l).length > 3500) { await send(chat, chunk); chunk = l; } else chunk += '\n\n' + l;
  }
  await send(chat, chunk, MENU);
}

// foydalanuvchilar statistikasi: jami, yangi, faol, xaridorlar, 14 kunlik grafik
function userStats(orders) {
  const us = Object.entries(readJson(USERS, {})).filter(([id]) => id !== ADMIN).map(([, u]) => u);
  const day = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10), today = day(0);
  const week = new Set([...Array(7)].map((_, i) => day(i)));
  const buyers = new Set(orders.filter((o) => o.status !== 'bekor').map((o) => String(o.chat)));
  const lang = {}; for (const u of us) { const l = (u.lang || '?').slice(0, 2); lang[l] = (lang[l] || 0) + 1; }
  const regions = {}; for (const o of orders) if (o.status !== 'bekor') { const r = String(o.address || '').split(',')[0]; if (r && r !== '—') regions[r] = (regions[r] || 0) + 1; }
  return {
    total: us.length, newToday: us.filter((u) => String(u.first).startsWith(today)).length,
    newWeek: us.filter((u) => week.has(String(u.first).slice(0, 10))).length,
    activeToday: us.filter((u) => String(u.last).startsWith(today)).length,
    activeWeek: us.filter((u) => week.has(String(u.last).slice(0, 10)) || (u.days || []).some((d) => week.has(d))).length,
    buyers: buyers.size, app: us.filter((u) => u.app).length, blocked: us.filter((u) => u.blocked).length, lang, regions,
    series: [...Array(14)].map((_, i) => { const d = day(13 - i); return { d, new: us.filter((u) => String(u.first).startsWith(d)).length, active: us.filter((u) => (u.days || []).includes(d) || String(u.last).startsWith(d)).length }; }),
  };
}
// botga yozgan har bir odamni eslab qoladi (admin panel: mijozlar ro'yxati va hammaga xabar)
const userCache = new Map();
function touchUser(from, via) {
  if (!from?.id) return null;
  const id = String(from.id), now = Date.now(), today = new Date().toISOString().slice(0, 10);
  const c = userCache.get(id);
  if (c && now - c.t < 600000 && c.day === today && (!via || c.u[via])) return c.u; // 10 daqiqada bir marta yozamiz
  const all = readJson(USERS, {});
  const u = all[id] || { first: new Date().toISOString() };
  Object.assign(u, { name: [from.first_name, from.last_name].filter(Boolean).join(' '), username: from.username || '', last: new Date().toISOString() });
  if (from.language_code) u.lang = from.language_code;
  if (via) u[via] = true; // app — Mini App ochgan, bot — botga yozgan
  u.days = [...new Set([...(u.days || []), today])].slice(-60); // faol kunlar (statistika uchun)
  all[id] = u; writeJson(USERS, all); userCache.set(id, { t: now, u, day: today });
  return u;
}

// ---- «vau» kirish: oltin DUXOBA video-animatsiya + konfetti + ism bilan salom ----
const INTRO = F('intro.mp4');
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const CONFETTI = '5046509860389126442'; // Telegram xabar effekti 🎉 (faqat shaxsiy chatda)
let effectOk = true;
async function sendWelcome(chat, from) {
  const name = esc(from?.first_name || 'Aziz mehmon');
  const caption = WELCOME
    ? esc(WELCOME.replace(/\\n/g, '\n')).replace(/\{ism\}/g, `<b>${name}</b>`)
    : `✨ <b>${name}</b>, <b>${esc(SHOP)}</b>ga xush kelibsiz!\n\nSiz uchun eng so‘nggi kolleksiya tayyor. Bir bosishda tanlang — o‘lcham, savat va yetkazish shu yerning o‘zida.`;
  const rows = [];
  if (WEBAPP_URL) rows.push([{ text: '🛍 Do‘konga kirish', web_app: { url: WEBAPP_URL } }]);
  rows.push([{ text: '🆕 Yangi kelganlar', callback_data: 'new' }, { text: '📞 Aloqa', callback_data: 'ct' }]);
  api('sendChatAction', { chat_id: chat, action: 'upload_video' }).catch(() => {});
  const base = { chat_id: chat, caption, parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } };
  const sendAnim = async (effect) => {
    const extra = effect ? { message_effect_id: CONFETTI } : {};
    const cached = process.env.INTRO_FILE_ID;
    if (cached) return api('sendAnimation', { ...base, ...extra, animation: cached });
    // birinchi marta: faylni yuklaymiz va file_id ni eslab qolamiz
    const fd = new FormData();
    for (const [k, v] of Object.entries({ ...base, ...extra })) fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    fd.append('animation', new Blob([fs.readFileSync(INTRO)], { type: 'video/mp4' }), 'duxoba.mp4');
    const j = await (await fetch(`${API}/sendAnimation`, { method: 'POST', body: fd })).json();
    if (!j.ok) throw new Error('sendAnimation: ' + j.description);
    const id = j.result.animation?.file_id || j.result.document?.file_id;
    if (id) { process.env.INTRO_FILE_ID = id; saveEnv('INTRO_FILE_ID', id); }
    return j.result;
  };
  try {
    if (!fs.existsSync(INTRO)) throw new Error('intro.mp4 yo‘q');
    try { await sendAnim(effectOk); }
    catch (e) {
      if (/effect/i.test(e.message)) { effectOk = false; await sendAnim(false); } // effekt qo'llanmasa — effektsiz
      else if (/file|wrong/i.test(e.message) && process.env.INTRO_FILE_ID) { process.env.INTRO_FILE_ID = ''; saveEnv('INTRO_FILE_ID', ''); await sendAnim(false); }
      else throw e;
    }
  } catch (e) {
    console.error('salom videosi:', e.message);
    await send(chat, caption, { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } });
  }
  // pastki menyu (ovozsiz)
  return send(chat, 'Menyu 👇', { ...MENU, disable_notification: true });
}

// eng yangi kiyimlar albom bo'lib keladi
async function showNew(chat) {
  const list = readJson(PRODUCTS, []).filter((p) => sellable(p) && p.photo).slice(-6).reverse();
  if (!list.length) return send(chat, 'Yangi kolleksiya tez orada! Hozircha katalogni ko‘ring 👇', inline([[{ text: '👗 Katalog', callback_data: 'cl:all' }]]));
  api('sendChatAction', { chat_id: chat, action: 'upload_photo' }).catch(() => {});
  if (list.length === 1) {
    await api('sendPhoto', { chat_id: chat, photo: list[0].photo, caption: productText(list[0]), parse_mode: 'Markdown' }).catch((e) => console.error(e.message));
  } else {
    await api('sendMediaGroup', { chat_id: chat, media: list.map((p) => ({ type: 'photo', media: p.photo, caption: `${p.name} — ${money(p.price)}` })) }).catch((e) => console.error(e.message));
  }
  const rows = list.map((p) => [{ text: `🛒 ${p.name} · ${money(p.price)}`, callback_data: `p:${p.id}` }]);
  if (WEBAPP_URL) rows.push([{ text: '🛍 Hammasini do‘konda ko‘rish', web_app: { url: WEBAPP_URL } }]);
  return send(chat, '🆕 Yangi kelganlar. Yoqqanini tanlang:', inline(rows));
}

async function onMessage(m) {
  const chat = m.chat.id, uid = String(m.from?.id), text = (m.text || '').trim();
  if (m.chat.type && m.chat.type !== 'private') return; // faqat shaxsiy yozishmada ishlaydi
  if (touchUser(m.from, 'bot')?.blocked && uid !== ADMIN) return; // bloklangan mijoz
  if (!ADMIN && text.startsWith('/admin')) {
    if (text.split(/\s+/)[1] !== SETUP_CODE) return send(chat, 'Kod noto‘g‘ri. Kodni bot ishlayotgan oynadan oling.');
    ADMIN = uid; saveEnv('ADMIN_ID', uid);
    return send(chat, '✅ Siz admin bo‘ldingiz. Endi buyurtmalar shu yerga keladi.\nMahsulot qo‘shish: rasm yuboring, izohga «Nomi | Narxi | S,M,L | izoh» yozing.\nBuyruqlar: /yordam', MENU);
  }
  const isAdmin = !!ADMIN && uid === ADMIN;
  // o'z raqamini Telegram tugmasi bilan yuborgan bo'lsa — tasdiqlangan raqam sifatida eslab qolamiz
  if (m.contact && String(m.contact.user_id) === uid) {
    const us = readJson(USERS, {});
    const u = us[uid] || (us[uid] = { first: new Date().toISOString(), name: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' '), username: m.from?.username || '' });
    u.phone = '+' + digits(m.contact.phone_number); writeJson(USERS, us); userCache.delete(uid);
    const stp = steps.get(chat)?.step;
    if (stp !== 'phone' && stp !== 'sphone') return send(chat, '✅ Raqamingiz tasdiqlandi. Do‘konga qaytib, buyurtmani davom ettiring.', MENU);
  }
  // oldindan to'lov cheki: to'lov kutilayotgan buyurtmasi bor mijoz rasm/fayl yuborsa — sotuvchiga tekshirishga yuboramiz
  const rf = m.photo?.at(-1)?.file_id || (m.document && /image|pdf/.test(m.document.mime_type || '') ? m.document.file_id : '');
  if (rf && !String(m.caption || '').includes('|') && !steps.get(chat)) {
    const orders = readJson(ORDERS, []);
    const o = orders.filter((x) => x.chat === chat && x.prepay && (x.pay === 'kutilmoqda' || x.pay === 'rad') && x.status !== 'bekor').at(-1);
    if (o) {
      o.pay = 'chek'; o.receipt = rf; writeJson(ORDERS, orders);
      const to = o.owner === 'admin' ? ADMIN : o.owner;
      const cap = `🧾 To‘lov cheki — buyurtma #${o.id}\n👤 ${o.name}${o.username ? ' @' + o.username : ''} · 📞 ${o.phone}\n💳 Kutilgan summa: ${money(o.prepay)} (karta ${cardFmt(o.card)})\n\nKartangizga pul tushganini tekshirib, tasdiqlang.`;
      const kb = inline([[{ text: '✅ Pul tushdi', callback_data: `pp:${o.id}:1` }, { text: '❌ Tushmadi', callback_data: `pp:${o.id}:0` }]]);
      if (to) await api(m.photo ? 'sendPhoto' : 'sendDocument', { chat_id: to, [m.photo ? 'photo' : 'document']: rf, caption: cap, ...kb }).catch((e) => console.error(e.message));
      return send(chat, `🧾 Chek qabul qilindi (#${o.id}). Sotuvchi to‘lovni tekshirib, tasdiqlaydi. Javobni shu yerda olasiz.`, MENU);
    }
  }
  const seller = activeSeller(uid);
  const canSell = isAdmin || !!seller;
  const owner = isAdmin ? 'admin' : uid;

  if (text === '/maxfiylik') return send(chat, policy());
  if (text === '❓ Savol-javob' || text === '/savol') return sendFaq(chat);
  if (text === '📦 Buyurtmalarim' || text === '/mening') {
    const mine = readJson(ORDERS, []).filter((o) => o.chat === chat).slice(-8).reverse();
    if (!mine.length) return send(chat, 'Sizda hali buyurtma yo‘q.', MENU);
    for (const o of mine) {
      const lines = o.items.map((i) => `• ${i.name}${i.size ? ` (${i.size})` : ''} × ${i.qty}`);
      const pt = o.prepay ? `\n${PAY_LABEL[o.pay] || ''}${o.pay === 'kutilmoqda' || o.pay === 'rad' ? ` — ${money(o.prepay)}, karta ${cardFmt(o.card)}` : ''}` : '';
      await send(chat, `#${o.id} · ${shopOf(o.owner)} · ${money(o.total)}\nHolat: ${o.status}${pt}\n${lines.join('\n')}`, o.status === 'yangi' ? inline([[{ text: '✖ Bekor qilish', callback_data: `bx:${o.id}` }]]) : MENU);
    }
    return;
  }
  if (text === '/id') return send(chat, `Sizning ID raqamingiz: ${uid}`);
  if (text === '/meniochir') {
    const orders = readJson(ORDERS, []); let n = 0;
    for (const o of orders) if (o.chat === chat && !o.anonymized) { anonymize(o); n++; }
    writeJson(ORDERS, orders); setConsent(chat, false); carts.delete(chat); steps.delete(chat);
    return send(chat, `✅ Ma’lumotlaringiz o‘chirildi (${n} ta buyurtmada). Rozilik bekor qilindi. Yana buyurtma bersangiz, rozilik qaytadan so‘raladi.`, MENU);
  }

  // ---- sotuvchi bo'lish uchun ariza (tekshiruv bilan) ----
  if (text === '🔄 Start') return sendWelcome(chat, m.from);
  if (text === '/sotuvchi' || text === '🏪 Sotuvchilar uchun' || text === '/dokonim' || text === '🏪 Mening do‘konim' || text === '⚙️ Admin panel') {
    if (isAdmin) return WEBAPP_URL ? send(chat, '⚙️ Siz adminsiz — hammasi admin panelda:', inline([[{ text: '⚙️ Admin panelni ochish', web_app: { url: WEBAPP_URL.replace(/\/$/, '') + '/admin' } }]])) : send(chat, 'Siz adminsiz. /yordam');
    const s = sellerOf(uid);
    if (s?.status === 'faol') return sellerPanelMsg(chat, s);
    if ((text === '/dokonim' || text === '🏪 Mening do‘konim') && !s) return send(chat, 'Siz hali sotuvchi emassiz. «🏪 Sotuvchilar uchun» tugmasini bosing.');
    if (s?.status === 'kutilmoqda') return send(chat, 'Arizangiz ko‘rib chiqilmoqda. Admin siz bilan suhbatlashadi. Savolingiz bo‘lsa, shu yerga yozing — adminga yetib boradi.');
    if (s?.status === 'bloklangan' || s?.status === 'toxtatilgan') return send(chat, 'Hisobingiz to‘xtatilgan. Admin bilan bog‘laning.');
    if (sellerPlacesTaken() >= MAX_SELLERS) return send(chat, FULL_MSG, MENU);
    steps.set(chat, { step: 'sshop' });
    return send(chat, '🏪 Duxoba’da sotuvchi bo‘ling: mahsulotlaringiz do‘konda chiqadi, buyurtmalar to‘g‘ri sizga keladi.\n\nAriza (4 ta savol).\n1/4 🏪 Do‘koningiz (brend) nomini yozing:');
  }
  const stSel = steps.get(chat);
  // sotuvchi xaridor savoliga javob yozmoqda
  if (stSel?.step === 'qa') {
    steps.delete(chat);
    if (!text || text.startsWith('/')) return send(chat, 'Javob yuborilmadi.', MENU);
    const p = readJson(PRODUCTS, []).find((x) => x.id === stSel.pid);
    try {
      await api('sendMessage', { chat_id: stSel.to, text: `💬 «${shopOf(stSel.owner)}» javobi${p ? ` (${p.name})` : ''}:\n${text.slice(0, 1000)}`,
        ...(WEBAPP_URL && p ? inline([[{ text: '🛍 Mahsulotni ko‘rish', web_app: { url: WEBAPP_URL.replace(/\/$/, '') + '/?p=' + p.id } }]]) : {}) });
    } catch { return send(chat, 'Yetkazib bo‘lmadi: xaridor botni to‘xtatgan bo‘lishi mumkin.'); }
    return send(chat, '✅ Javobingiz xaridorga yuborildi.');
  }
  if (isAdmin && stSel?.step === 'dm') {
    steps.delete(chat);
    if (!text || text.startsWith('/')) return send(chat, 'Xabar yuborilmadi.', MENU);
    const s = sellerOf(stSel.to);
    try { await api('sendMessage', { chat_id: stSel.to, text: `💬 Admin (${SHOP}):\n${text}\n\nJavobingizni shu yerga yozing.` }); }
    catch { return send(chat, 'Yetkazib bo‘lmadi: odam botni to‘xtatgan bo‘lishi mumkin. Telefon orqali bog‘laning: ' + (s?.phone || '')); }
    return send(chat, `✅ Yuborildi: ${s?.shop || stSel.to}. Javobi shu yerga keladi.`, s?.status === 'kutilmoqda' ? applicantKb(s) : {});
  }
  if (stSel?.step === 'sshop') {
    if (text.length < 2) return send(chat, 'Nomni yozing.');
    stSel.shop = text.slice(0, 60); stSel.step = 'slink';
    return send(chat, '2/4 🔗 Instagram yoki Telegram sahifangiz havolasini yozing (masalan @mening_dokonim yoki havola):');
  }
  if (stSel?.step === 'slink') {
    if (text.length < 4) return send(chat, 'Havola yoki @nom yozing.');
    stSel.link = text.slice(0, 120); stSel.step = 'sabout';
    return send(chat, '3/4 👕 Nima sotasiz? (qisqa yozing, masalan: ayollar kiyimi, bolalar kostyumi):');
  }
  if (stSel?.step === 'sabout') {
    if (text.length < 3) return send(chat, 'Qisqa yozing.');
    stSel.about = text.slice(0, 120); stSel.step = 'sphone';
    return send(chat, '4/4 📞 Telefon raqamingizni pastdagi tugma bilan yuboring (yozib yuborish qabul qilinmaydi):', contactKb);
  }
  if (stSel?.step === 'sphone') {
    if (!m.contact) return send(chat, 'Raqamni yozmang — pastdagi <b>«📱 Raqamni yuborish»</b> tugmasini bosing.\nTugma ko‘rinmasa, yozish joyi yonidagi <b>⊞</b> belgisini bosing.', { ...contactKb, parse_mode: 'HTML' });
    if (String(m.contact.user_id) !== uid) return send(chat, 'Bu boshqa odamning raqami. O‘zingizning raqamingizni yuboring.', contactKb);
    const phone = '+' + digits(m.contact.phone_number);
    const all = readJson(SELLERS, []);
    if (all.some((s) => String(s.id) !== uid && digits(s.phone).slice(-9) === digits(phone).slice(-9) && s.status !== 'rad')) {
      steps.delete(chat);
      return send(chat, 'Bu raqam bilan boshqa ariza bor. Admin bilan bog‘laning.', MENU);
    }
    const list = all.filter((s) => String(s.id) !== uid);
    const rec = { id: uid, name: [m.contact.first_name, m.contact.last_name].filter(Boolean).join(' ') || [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' '), username: m.from?.username || '', shop: stSel.shop, link: stSel.link, about: stSel.about, phone, phoneVerified: true, trusted: false, status: 'kutilmoqda', at: new Date().toISOString() };
    list.push(rec); writeJson(SELLERS, list); steps.delete(chat);
    await send(chat, '✅ Arizangiz yuborildi.\n\nEndi admin siz bilan bog‘lanib, hamkorlik shartlari (shartnoma) bo‘yicha suhbatlashadi. Admin yozsa, javobingizni shu yerga yozing — u adminga yetib boradi.\nSuhbatdan keyin arizangiz tasdiqlanadi.', MENU);
    if (ADMIN) await send(ADMIN, `🆕 Sotuvchi arizasi\n🏪 ${rec.shop}\n👤 ${rec.name}${rec.username ? ' @' + rec.username : ''}\n🔗 ${rec.link}\n👕 ${rec.about}\n📞 ${rec.phone} (Telegram orqali tasdiqlangan ✔)\n\n1) Avval suhbatlashing: shartnoma, komissiya ${COMMISSION}%, to‘lov tartibi.\n2) Kelishsangiz — tasdiqlang.`, applicantKb(rec));
    return;
  }

  // ---- shikoyat sababini yozish ----
  if (stSel?.step === 'cpreason') {
    if (text.length < 5) return send(chat, 'Sababni batafsilroq yozing.');
    const o = readJson(ORDERS, []).find((x) => x.id === stSel.order);
    steps.delete(chat);
    if (!o || o.chat !== chat) return send(chat, 'Buyurtma topilmadi.', MENU);
    const cps = readJson(COMPLAINTS, []);
    if (cps.some((c) => c.order === o.id)) return send(chat, 'Bu buyurtma bo‘yicha shikoyat allaqachon yuborilgan.', MENU);
    cps.push({ order: o.id, seller: o.owner, buyer: chat, reason: text.slice(0, 300), at: new Date().toISOString() });
    writeJson(COMPLAINTS, cps);
    await send(chat, '✅ Shikoyatingiz admin ko‘rib chiqishi uchun yuborildi.', MENU);
    const distinct = new Set(cps.filter((c) => c.seller === o.owner).map((c) => c.buyer)).size;
    if (ADMIN) await send(ADMIN, `⚠️ Shikoyat: ${shopOf(o.owner)} (buyurtma #${o.id})\nSabab: ${text.slice(0, 300)}\nShu sotuvchiga jami ${distinct} ta xaridordan shikoyat.`);
    if (o.owner !== 'admin' && distinct >= COMPLAINT_LIMIT) {
      const list = readJson(SELLERS, []), s = list.find((x) => String(x.id) === String(o.owner));
      if (s && s.status === 'faol') {
        s.status = 'toxtatilgan'; writeJson(SELLERS, list);
        await send(s.id, 'Sizga ko‘p shikoyat tushgani uchun hisobingiz vaqtincha to‘xtatildi. Admin siz bilan bog‘lanadi.');
        if (ADMIN) await send(ADMIN, `⛔ ${s.shop} avtomatik to‘xtatildi (${distinct} ta shikoyat). Tekshirib, /ochiq ${s.id} bilan qaytarishingiz yoki /blok ${s.id} qilishingiz mumkin.`);
      }
    }
    return;
  }

  // ---- sotuvchi/admin: rasm + izoh bilan mahsulot qo'shish ----
  if (canSell && m.photo?.length) {
    const parts = (m.caption || '').split('|').map((s) => s.trim());
    const price = Number((parts[1] || '').replace(/\D/g, ''));
    if (!parts[0] || !price) return send(chat, 'Rasm izohini shunday yozing:\nNomi | Narxi | S,M,L | izoh (ixtiyoriy)');
    const items = readJson(PRODUCTS, []);
    const id = (items.reduce((a, p) => Math.max(a, p.id), 0)) + 1;
    const needsReview = !isAdmin && needReview(seller);
    const prod = { id, owner, cat: CATS.length - 1, name: parts[0], price, sizes: (parts[2] || '').split(',').map((s) => s.trim()).filter(Boolean), desc: parts[3] || '', photo: m.photo.at(-1).file_id, status: needsReview ? 'kutilmoqda' : 'faol' };
    items.push(prod); writeJson(PRODUCTS, items);
    await send(chat, `#${id} ${prod.name}: bo‘limni tanlang`, inline(grid(CATS, `pc:${id}:`)));
    if (needsReview) {
      if (ADMIN) await api('sendPhoto', { chat_id: ADMIN, photo: prod.photo, caption: `🆕 Mahsulot tekshiruvga\n🏪 ${seller.shop}\n${prod.name} — ${money(prod.price)}\n${prod.sizes.join(', ')}`, ...inline([[{ text: '✅ Chiqarish', callback_data: `pa:${id}:1` }, { text: '✖ Rad', callback_data: `pa:${id}:0` }]]) }).catch((e) => console.error(e.message));
      return send(chat, `✅ #${id} ${prod.name} qabul qilindi. Admin ko‘rib chiqqach katalogda chiqadi.`);
    }
    notifyFollowers(prod);
    return send(chat, `✅ Qo‘shildi: #${id} ${prod.name} — ${money(price)}`);
  }
  if (canSell && /^\/karta\b/.test(text)) {
    const num = digits(text.slice(6));
    if (num.length !== 16) return send(chat, 'Karta raqamini shunday yozing: /karta 8600123412341234');
    if (isAdmin) { process.env.CARD_NUMBER = num; saveEnv('CARD_NUMBER', num); }
    else { const l = readJson(SELLERS, []); l.find((x) => String(x.id) === uid).card = num; writeJson(SELLERS, l); }
    return send(chat, '✅ Karta saqlandi. Buyurtmangizni tasdiqlaganingizda xaridorga shu karta yuboriladi.');
  }
  if (canSell && (text === '/orders' || text === '/buyurtmalarim')) {
    const all = readJson(ORDERS, []).filter((x) => isAdmin || x.owner === uid);
    const o = all.slice(-10).reverse();
    return send(chat, o.length ? o.map((x) => `#${x.id} ${x.name} ${x.phone} — ${money(x.total)} [${x.status}]${isAdmin ? ' · ' + shopOf(x.owner) : ''}`).join('\n') : 'Buyurtma yo‘q.');
  }
  if (canSell && (text === '/mahsulotlar' || text === '/mahsulotlarim')) {
    const p = readJson(PRODUCTS, []).filter((x) => isAdmin || x.owner === uid);
    return send(chat, p.length ? p.map((x) => `#${x.id} ${x.name} — ${money(x.price)}${x.status === 'kutilmoqda' ? ' (tekshiruvda)' : ''}${isAdmin ? ' · ' + shopOf(x.owner) : ''}`).join('\n') + '\n\nO‘chirish: /ochir 3' : 'Mahsulot yo‘q.');
  }
  if (canSell && /^\/(narx|tugadi|bor)\s+\d+/.test(text)) {
    const [cmd, sid, val] = text.split(/\s+/);
    const all = readJson(PRODUCTS, []), p = all.find((x) => x.id === Number(sid));
    if (!p || (!isAdmin && p.owner !== uid)) return send(chat, 'Bunday mahsulot sizda yo‘q.');
    const before = priceOf(p);
    if (cmd === '/narx') {
      const pr = Number(digits(val));
      if (!pr) return send(chat, 'Narxni yozing: /narx 3 250000');
      p.price = pr;
      if (p.dealPrice >= pr) { p.dealPrice = 0; p.dealUntil = 0; }
    } else p.status = cmd === '/tugadi' ? 'tugadi' : 'faol';
    writeJson(PRODUCTS, all); notifyPriceDrop(p, before);
    return send(chat, `#${p.id} ${p.name}: ${money(p.price)}${p.status === 'tugadi' ? ' (tugagan, katalogda ko‘rinmaydi)' : ''}`);
  }
  if (canSell && /^\/ochir\s+\d+/.test(text)) {
    const id = Number(text.split(/\s+/)[1]);
    const all = readJson(PRODUCTS, []), p = all.find((x) => x.id === id);
    if (!p || (!isAdmin && p.owner !== uid)) return send(chat, 'Bunday mahsulot sizda yo‘q.');
    writeJson(PRODUCTS, all.filter((x) => x.id !== id));
    return send(chat, `O‘chirildi: #${id}`);
  }
  if (isAdmin && text === '/sotuvchilar') {
    const s = readJson(SELLERS, []);
    return send(chat, s.length ? s.map((x) => `${x.shop} — ${x.phone} [${x.status}${x.trusted ? ', ishonchli' : ''}] ID ${x.id}\n   ${x.link || ''} · ${x.about || ''}`).join('\n') + '\n\n/ishonchli ID — mahsulotlari tekshiruvsiz chiqadi\n/blok ID, /ochiq ID — bloklash va qaytarish' : 'Sotuvchi yo‘q.');
  }
  if (isAdmin && /^\/(blok|ochiq|ishonchli)\s+\d+/.test(text)) {
    const [cmd, id] = text.split(/\s+/); const list = readJson(SELLERS, []), s = list.find((x) => String(x.id) === id);
    if (!s) return send(chat, 'Bunday sotuvchi yo‘q.');
    if (cmd === '/ochiq' && !ACTIVE_SELLER.includes(s.status)) { try { assertSellerPlace(s.id); } catch (e) { return send(chat, e.message); } }
    if (cmd === '/ishonchli') s.trusted = true; else s.status = cmd === '/blok' ? 'bloklangan' : 'faol';
    writeJson(SELLERS, list);
    return send(chat, `${s.shop}: ${s.status}${s.trusted ? ', ishonchli' : ''}`);
  }
  if (isAdmin && text === '/shikoyatlar') {
    const c = readJson(COMPLAINTS, []).slice(-10).reverse();
    return send(chat, c.length ? c.map((x) => `#${x.order} ${shopOf(x.seller)}: ${x.reason}`).join('\n\n') : 'Shikoyat yo‘q.');
  }
  if (isAdmin && text === '/hisobot') {
    const done = readJson(ORDERS, []).filter((o) => o.status === 'yuborildi');
    const by = new Map(); for (const o of done) by.set(o.owner, (by.get(o.owner) || 0) + o.total);
    if (!by.size) return send(chat, 'Hali yuborilgan buyurtma yo‘q.');
    const lines = [...by].map(([ow, sum]) => { const b = sellerBalance(ow); return ow === 'admin' ? `${shopOf(ow)}: sotuv ${money(sum)}` : `${shopOf(ow)}: sotuv ${money(sum)}, komissiya ${money(b.fee)}, qarz ${money(b.debt)}`; });
    return send(chat, `📊 Yuborilgan buyurtmalar bo‘yicha:\n${lines.join('\n')}`);
  }
  if (text === '/yordam') {
    if (isAdmin) return send(chat, 'Admin buyruqlari:\n/panel — ⚙️ admin panel (sayt ko‘rinishida)\n/orders — buyurtmalar\n/mahsulotlar — hamma mahsulot\n/ochir 3 — mahsulotni o‘chirish\n/sotuvchilar — sotuvchilar\n/ishonchli ID — sotuvchiga ishonch\n/blok ID, /ochiq ID — bloklash va qaytarish\n/shikoyatlar — shikoyatlar\n/hisobot — sotuv va komissiya\nMahsulot qo‘shish: rasm yuboring, izohga «Nomi | Narxi | S,M,L | izoh».');
    if (seller) return send(chat, 'Sotuvchi buyruqlari:\n/mahsulotlarim — mahsulotlarim\n/narx 3 250000 — narxni o‘zgartirish\n/tugadi 3 — tovar tugadi (yashirish), /bor 3 — qaytarish\n/ochir 3 — o‘chirish\n/buyurtmalarim — buyurtmalar\n/karta 8600... — to‘lov kartasi\nMahsulot qo‘shish: rasm yuboring, izohga «Nomi | Narxi | S,M,L | izoh».');
    return send(chat, 'Buyruqlar:\n/savol — savol-javob\n/maxfiylik — maxfiylik qoidalari\n/meniochir — ma’lumotlarimni o‘chirish\n/sotuvchi — sotuvchi bo‘lish', MENU);
  }

  if (isAdmin && (text === '/panel' || text === '/admin')) {
    if (!WEBAPP_URL) return send(chat, 'Panel hali ulanmagan: sayt manzili yo‘q (cloudflared ishlamayapti).');
    return send(chat, '⚙️ Admin panel: buyurtmalar, mahsulotlar, sotuvchilar va hisobot.', inline([[{ text: '⚙️ Admin panelni ochish', web_app: { url: WEBAPP_URL.replace(/\/$/, '') + '/admin' } }]]));
  }
  if (text === '/dokon' && WEBAPP_URL) return send(chat, `🛍 ${SHOP} do‘koni — rasmlar, o‘lchamlar va savat bilan:`, inline([[{ text: '🛍 Do‘konni ochish', web_app: { url: WEBAPP_URL } }]]));
  if (/^\/start\b/.test(text) || text === '/menu') {
    const ref = text.match(/^\/start\s+ref_(\d+)/);
    if (ref) await linkReferral(uid, ref[1], m.from);
    return sendWelcome(chat, m.from);
  }
  if (text === '/oferta') return send(chat, pageText('oferta'));
  if (text === '/qaytarish') return send(chat, pageText('qaytarish'));
  if (text === '/bonus') { const r = refInfo(uid); return send(chat, `🎁 Do‘stingizni taklif qiling: u xarid qilsa, xaridining ${REF_PERCENT}% sizga bonus bo‘ladi.\n\nSizning havolangiz:\n${r.link}\n\nTaklif qilganlar: ${r.friends}\nBonus: ${money(r.earned)} · to‘langan: ${money(r.paid)} · qoldiq: ${money(r.balance)}`); }
  if (text === '🆕 Yangi kelganlar' || text === '/yangi') return showNew(chat);
  if (text === '👗 Katalog' || text === '/katalog') return showCatalog(chat);
  if (text === '🛒 Savat' || text === '/savat') return showCart(chat);
  if (text === '📞 Aloqa' || text === '/aloqa') return send(chat, `${SHOP}${PHONE ? '\n📞 ' + PHONE : ''}\nSavollar bo‘lsa shu yerga yozing.`);

  const st = steps.get(chat);
  if (st?.step === 'phone') {
    // raqam faqat Telegram tugmasi orqali: boshqa odamning yoki uydirma raqam qabul qilinmaydi
    if (!m.contact) return send(chat, 'Raqamni yozmang — pastdagi <b>«📱 Raqamni yuborish»</b> tugmasini bosing.\nTugma ko‘rinmasa, yozish joyi yonidagi <b>⊞</b> belgisini bosing.', { ...contactKb, parse_mode: 'HTML' });
    if (String(m.contact.user_id) !== uid) return send(chat, 'Bu boshqa odamning raqami. O‘zingizning raqamingizni tugma orqali yuboring.', contactKb);
    const phone = '+' + digits(m.contact.phone_number);
    st.phone = phone; st.step = 'region';
    await send(chat, '👌', { reply_markup: { remove_keyboard: true } });
    return send(chat, '📍 Viloyatingizni tanlang:', inline(grid(REGIONS, 'vl:', 3)));
  }
  if (st?.step === 'address') {
    if (text.length < 5) return send(chat, 'Manzilni to‘liqroq yozing.');
    st.address = `${st.region}, ${text}`; st.step = 'confirm';
    const cart = cartOf(chat);
    const lines = cart.map((i) => `• ${i.name}${i.size ? ` (${i.size})` : ''} × ${i.qty}`);
    return send(chat, `Tekshiring:\n${lines.join('\n')}\nJami: ${money(total(cart))}\n📞 ${st.phone}\n📍 ${st.address}`, inline([[{ text: '✅ Tasdiqlayman', callback_data: 'ok' }, { text: '✖ Bekor', callback_data: 'no' }]]));
  }
  // arizachining (yoki sotuvchining) erkin xabari adminga boradi
  const me = sellerOf(uid);
  if (!isAdmin && ADMIN && text && !text.startsWith('/') && me && me.status !== 'rad') {
    await send(ADMIN, `💬 ${me.status === 'kutilmoqda' ? 'Arizachi' : 'Sotuvchi'} «${me.shop}» (${me.name}${me.username ? ' @' + me.username : ''}):\n${text.slice(0, 2000)}`,
      me.status === 'kutilmoqda' ? applicantKb(me) : inline([[{ text: '💬 Javob yozish', callback_data: `dm:${me.id}` }]]));
    return send(chat, '✉️ Xabaringiz adminga yuborildi.');
  }
  // 🤖 yordamchi: mijoz oddiy so'z bilan yozsa («qora palto 300 minggacha») — mos mahsulotlarni topib beradi
  if (text.length >= 3 && !text.startsWith('/')) {
    const r = assist(text), top = r.items.slice(0, 6);
    const rows = top.map((p) => [{ text: `${p.name} — ${money(p.price)}`.slice(0, 60), callback_data: `p:${p.id}` }]);
    if (WEBAPP_URL) rows.push([{ text: '🛍 Do‘konda ko‘rish', web_app: { url: WEBAPP_URL } }]);
    if (!top.length) return send(chat, `${r.say}\nBoshqacha yozib ko‘ring yoki «👗 Katalog» ni oching.`, rows.length ? inline(rows) : MENU);
    if (top[0].photo) await api('sendPhoto', { chat_id: chat, photo: top[0].photo, caption: r.say + '\nTanlang 👇', ...inline(rows) }).catch(() => send(chat, r.say, inline(rows)));
    else await send(chat, r.say + '\nTanlang 👇', inline(rows));
    return;
  }
  return send(chat, 'Tugmalardan foydalaning 👇', MENU);
}

async function onCallback(q) {
  const chat = q.message.chat.id, d = q.data || '', uid = String(q.from.id);
  await api('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
  const isAdmin = !!ADMIN && uid === ADMIN;
  if (touchUser(q.from, 'bot')?.blocked && !isAdmin) return;
  const products = readJson(PRODUCTS, []);
  if (d.startsWith('p:')) {
    const p = products.find((x) => x.id === Number(d.slice(2)));
    if (!p || !sellable(p)) return send(chat, 'Bu mahsulot topilmadi.');
    if (p.sizes?.length) return send(chat, `${p.name}: o‘lchamni tanlang`, inline([p.sizes.map((s) => ({ text: s, callback_data: `s:${p.id}:${s}` }))]));
    addToCart(chat, p, ''); return send(chat, `${p.name} savatga qo‘shildi ✅`, inline([[{ text: '🛒 Savat', callback_data: 'cart' }]]));
  }
  if (d.startsWith('s:')) {
    const [, id, size] = d.split(':');
    const p = products.find((x) => x.id === Number(id));
    if (!p || !sellable(p)) return send(chat, 'Bu mahsulot topilmadi.');
    addToCart(chat, p, size);
    return send(chat, `${p.name} (${size}) savatga qo‘shildi ✅`, inline([[{ text: '🛒 Savat', callback_data: 'cart' }]]));
  }
  if (d.startsWith('cl:')) return showCatalog(chat, d.slice(3));
  if (d.startsWith('pc:')) {
    const [, id, ci] = d.split(':');
    const all = readJson(PRODUCTS, []), p = all.find((x) => x.id === Number(id));
    if (!p || !(isAdmin || p.owner === uid) || !CATS[Number(ci)]) return;
    p.cat = Number(ci); writeJson(PRODUCTS, all);
    return send(chat, `#${p.id} bo‘limi: ${CATS[p.cat]} ✅`);
  }
  if (d.startsWith('vl:')) {
    const st = steps.get(chat);
    if (st?.step !== 'region' || !REGIONS[Number(d.slice(3))]) return;
    st.region = REGIONS[Number(d.slice(3))]; st.step = 'address';
    return send(chat, `📍 ${st.region}. Endi tuman, ko‘cha, uy va pochta indeksini yozing (viloyatga pochta orqali yuboriladi):`);
  }
  if (d === 'noop') return;
  if (d.startsWith('q:')) {
    const [, n, op] = d.split(':'), cart = cartOf(chat), it = cart[Number(n)];
    if (!it) return;
    it.qty += op === '+' ? 1 : -1;
    if (it.qty < 1) cart.splice(Number(n), 1);
    return showCart(chat);
  }
  if (d.startsWith('bx:')) {
    const err = await cancelByBuyer(d.slice(3), chat);
    if (err) return send(chat, err);
    return send(chat, `✅ Buyurtma #${d.slice(3)} bekor qilindi.`, MENU);
  }
  if (d === 'cart') return showCart(chat);
  if (d === 'new') return showNew(chat);
  if (d === 'ct') return send(chat, `${SHOP}${PHONE ? '\n📞 ' + PHONE : ''}\nSavollar bo‘lsa shu yerga yozing.`);
  if (d === 'clr') { carts.set(chat, []); return send(chat, 'Savat tozalandi.', MENU); }
  if (d === 'co') {
    if (!cartOf(chat).length) return send(chat, 'Savat bo‘sh.');
    steps.set(chat, { step: 'consent', name: [q.from.first_name, q.from.last_name].filter(Boolean).join(' ') });
    if (consentOf(chat)) { steps.get(chat).step = 'phone'; return send(chat, '📞 Telefon raqamingizni yuboring:', contactKb); }
    return send(chat, `${policy()}\n\nBuyurtma berish uchun shu qoidalarga rozimisiz?`, inline([[{ text: '✅ Roziman', callback_data: 'cy' }, { text: '✖ Yo‘q', callback_data: 'cn' }]]));
  }
  if (d === 'cy') {
    const st = steps.get(chat);
    if (!st) return;
    setConsent(chat, true); st.step = 'phone';
    return send(chat, '📞 Telefon raqamingizni yuboring:', contactKb);
  }
  if (d === 'cn') { steps.delete(chat); return send(chat, 'Rozilik bo‘lmasa, buyurtma berib bo‘lmaydi. Ma’lumot olinmadi.', MENU); }
  if (d === 'no') { steps.delete(chat); return send(chat, 'Bekor qilindi.', MENU); }
  if (d === 'ok') {
    if (steps.get(chat)?.step !== 'confirm' || !cartOf(chat).length) return send(chat, 'Avval savatni to‘ldiring.');
    return placeOrder(chat, q.from);
  }
  if (d.startsWith('qa:')) { // xaridor savoliga javob: qa:<xaridor>:<mahsulot>
    const [, to, pid] = d.split(':'), p = products.find((x) => x.id === Number(pid));
    const owner = String(p?.owner || 'admin');
    if (!p || !(owner === uid || (owner === 'admin' && isAdmin))) return send(chat, 'Topilmadi.');
    steps.set(chat, { step: 'qa', to, pid: p.id, owner });
    return send(chat, `✍️ «${p.name}» haqidagi savolga javobingizni yozing.\nBekor qilish: /bekor`);
  }
  if (d.startsWith('dm:') && isAdmin) { if (!(await startDm(d.slice(3)))) await send(ADMIN, 'Topilmadi.'); return; }
  if (d.startsWith('sa:') && isAdmin) {
    const [, sid, yes] = d.split(':');
    let s; try { s = await sellerDecision(sid, yes === '1'); } catch (e) { return send(ADMIN, e.message); }
    if (s) return send(ADMIN, `${s.shop}: ${s.status}`);
    return;
  }
  if (d.startsWith('pa:') && isAdmin) {
    const [, id, yes] = d.split(':');
    const p = await productDecision(Number(id), yes === '1');
    if (p) return send(ADMIN, `#${p.id} ${yes === '1' ? 'chiqarildi' : 'rad etildi'}`);
    return;
  }
  if (d.startsWith('st:')) {
    const [, id, status] = d.split(':');
    const o = await setOrderStatus(Number(id), status, isAdmin, uid);
    if (o) return send(chat, `Buyurtma #${o.id}: ${status}`);
    return;
  }
  if (d.startsWith('pp:')) { // oldindan to'lov chekini tekshirish: pp:<buyurtma>:<1|0>
    const [, id, yes] = d.split(':');
    const r = await prepayDecision(Number(id), yes === '1', isAdmin, uid);
    if (r.error) return send(chat, r.error);
    await api('editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return send(chat, `Buyurtma #${id}: ${yes === '1' ? 'to‘lov tasdiqlandi ✅' : 'to‘lov topilmadi deb belgilandi ❌'}`);
  }
  if (d.startsWith('cp:')) {
    const o = readJson(ORDERS, []).find((x) => x.id === Number(d.slice(3)));
    if (!o || o.chat !== chat) return;
    if (readJson(COMPLAINTS, []).some((c) => c.order === o.id)) return send(chat, 'Bu buyurtma bo‘yicha shikoyat allaqachon yuborilgan.');
    steps.set(chat, { step: 'cpreason', order: o.id });
    return send(chat, 'Shikoyat sababini yozing (nima bo‘ldi?):');
  }
}

async function main() {
  // yangi serverda (masalan Render) mahsulotlar fayli bo'lmasa — boshlang'ich katalogni qo'yamiz
  if (!fs.existsSync(PRODUCTS) && fs.existsSync(F('seed-products.json'))) fs.copyFileSync(F('seed-products.json'), PRODUCTS);
  console.log(`Ma'lumotlar papkasi: ${DATA_DIR}`);
  const me = await api('getMe');
  console.log(`Bot ishga tushdi: @${me.username}`);
  BOT_USERNAME = me.username;
  if (!ADMIN) console.log(`\nADMIN bo‘lish uchun Telegramda botingizga shuni yozing:  /admin ${SETUP_CODE}\n`);
  cleanup(); setInterval(cleanup, 6 * 3600 * 1000);
  const cycles = () => { commissionCycle().catch(() => {}); subCycle().catch(() => {}); };
  cycles(); setInterval(cycles, 3600 * 1000);
  if (!fs.existsSync(USERS)) { // birinchi marta: oldin buyurtma berganlarni ro'yxatga olamiz
    const us = {};
    for (const o of readJson(ORDERS, [])) us[String(o.chat)] = { name: o.name, username: o.username || '', first: o.at, last: o.at };
    writeJson(USERS, us);
  }
  if (!PRODUCT_REVIEW) releasePending();
  // Render bepul tarifi 15 daqiqa so'rov bo'lmasa uxlaydi — o'zimizga har 10 daqiqada so'rov yuboramiz
  if (process.env.RENDER_EXTERNAL_URL) setInterval(() => fetch(process.env.RENDER_EXTERNAL_URL.replace(/\/?$/, '/') + 'api/info').catch(() => {}), 10 * 60 * 1000);
  api('setMyCommands', { commands: [{ command: 'start', description: '🔄 Boshidan boshlash' }, { command: 'dokon', description: '🛍 Do‘konni ochish' }, { command: 'yangi', description: '🆕 Yangi kelganlar' }, { command: 'bonus', description: '🎁 Do‘st taklif qilish' }, { command: 'dokonim', description: '🏪 Mening do‘konim (sotuvchilar)' }, { command: 'oferta', description: '📄 Oferta' }, { command: 'qaytarish', description: '↩️ Qaytarish qoidalari' }] }).catch(() => {});
  // ilgari webhook qo'yilgan bo'lsa getUpdates ishlamaydi (409) — o'chirib qo'yamiz
  await api('deleteWebhook', { drop_pending_updates: false }).catch((e) => console.error('deleteWebhook:', e.message));
  const server = startWebServer(); startTunnel();
  let stopping = false;
  const stop = (sig) => { if (stopping) return; stopping = true; console.log(`${sig}: bot to'xtatilmoqda...`); server.close(); setTimeout(() => process.exit(0), 1500).unref(); };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
  let offset = 0;
  while (!stopping) {
    try {
      const ups = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      for (const u of ups) {
        offset = u.update_id + 1;
        const from = u.message?.from?.id ?? u.callback_query?.from?.id;
        if (from && tooFast(String(from))) continue;
        try { if (u.message) await onMessage(u.message); else if (u.callback_query) await onCallback(u.callback_query); }
        catch (e) { console.error('xato:', e.message); }
      }
    } catch (e) {
      if (/409|Conflict|terminated by other getUpdates/i.test(e.message)) console.error('Bu bot boshqa joyda ham ishlayapti (kompyuterda yoki boshqa serverda). Bitta joyda qoldiring!');
      else console.error('ulanish xatosi:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
