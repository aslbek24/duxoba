# Duxoba — Telegram kiyim do'koni boti

Telegram bot + Mini App (sayt ko'rinishidagi do'kon). Bir nechta sotuvchi, admin panel, oldindan to'lov, statistika.
Hech qanday qo'shimcha kutubxona kerak emas — faqat **Node.js 20+**. Ma'lumotlar JSON fayllarda saqlanadi.

## Imkoniyatlar

- **Mijoz uchun:** katalog, bo'limlar, qidiruv va yordamchi, savat, buyurtma (telefon qo'lda yoziladi), sevimlilar,
  do'konga obuna, baho va sharhlar, sotuvchiga savol, promokod, aksiya (vaqtli chegirma), narx tushsa xabar,
  oxirgi ko'rilganlar, o'xshash mahsulotlar, o'zbek/rus tili.
- **Oldindan to'lov:** mijoz kartaga to'laydi va chek rasmini botga yuboradi; sotuvchi «✅ Pul tushdi / ❌ Tushmadi» bosadi.
- **Sotuvchilar:** ariza → admin tasdig'i, o'z paneli (`/seller`), tariflar: komissiya, «Reklama», oylik obuna.
  Komissiya har 3 kunda hisoblanadi.
- **Admin panel** (`/panel`): buyurtmalar, mahsulotlar, sotuvchilar, mijozlar va statistika (14 kunlik grafik),
  hammaga xabar, promokodlar, bo'limlar, savol-javob, sozlamalar.
- **Maxfiylik:** rozilik, `/meniochir`, eski buyurtmalardagi shaxsiy ma'lumotlar `RETENTION_DAYS` dan keyin o'chadi.

## Fayllar

| Fayl | Nima |
|---|---|
| `bot.js` | Butun bot va sayt serveri |
| `webapp/index.html` | Do'kon (Mini App) |
| `webapp/admin.html` | Admin panel |
| `webapp/seller.html` | Sotuvchi paneli |
| `faq.json`, `cats.json` | Savol-javob va bo'limlar (paneldan o'zgartiriladi) |
| `intro.mp4` | /start dagi salomlashish videosi |
| `.env.example` | Sozlamalar namunasi |

Buyurtmalar, mijozlar, mahsulotlar kabi fayllar (`orders.json`, `users.json`, ...) bot ishlaganda o'zi yaratiladi
va **GitHub'ga yuklanmaydi** (`.gitignore`).

## Ishga tushirish

### Windows (kompyuterda)
1. `sozlash.bat` ni ikki marta bosing — bot kalitini so'raydi va `.env` yaratadi.
2. Keyingi safar faqat `ishga-tushirish.bat`.
3. Bepul https manzil uchun `cloudflared.exe` shu papkada bo'lishi kerak
   ([yuklab olish](https://github.com/cloudflare/cloudflared/releases), `cloudflared-windows-amd64.exe` → nomini `cloudflared.exe` qiling).

### Linux server (VPS: Oracle Cloud, Hetzner, Timeweb va h.k.) — tavsiya etiladi
```sh
# Node.js 20+ o'rnatilgan bo'lsin
git clone https://github.com/<sizning-username>/<repo>.git duxoba
cd duxoba
cp .env.example .env
nano .env            # BOT_TOKEN, ADMIN_ID, WEBAPP_URL=https://dokon.example.uz/
```
Doim ishlab turishi va server qayta yonganda o'zi turishi uchun **systemd**:
```sh
sudo cp deploy/duxoba.service /etc/systemd/system/   # ichidagi User va papkani moslang
sudo systemctl daemon-reload && sudo systemctl enable --now duxoba
journalctl -u duxoba -f
```
Domen va https uchun oldiga **nginx** (`deploy/nginx.conf` + `certbot --nginx`) yoki **Caddy** (`deploy/Caddyfile`, SSL o'zi oladi) qo'ying.
Bot 8787-portda ishlaydi, 80/443 ni nginx/caddy beradi. Firewall'da (Oracle Cloud'da "Security List" ham) **80 va 443** portlarni oching; 8787 ni ochish shart emas.

Domen yo'q bo'lsa: `WEBAPP_URL` ni bo'sh qoldiring va serverga `cloudflared` o'rnating — bot bepul vaqtinchalik https manzil oladi (har qayta ishga tushganda o'zgaradi).

### Docker
```sh
cp .env.example .env && nano .env
docker compose up -d --build
```
Ma'lumotlar `./data` papkasida saqlanadi. Port faqat `127.0.0.1:8787` ga ochiladi — oldiga nginx/caddy qo'ying.

### Render / Railway / Koyeb / Fly.io
- Start buyrug'i: `node bot.js` (yoki Dockerfile). Port va tashqi manzil **avtomatik** aniqlanadi.
- Sozlamalarga `BOT_TOKEN`, `ADMIN_ID` va `DATA_DIR` (doimiy disk ulangan papka, masalan `/var/data`) qo'shing.
- Render uchun tayyor `render.yaml` bor (New → Blueprint).
- **Diqqat:** doimiy disk (volume) ulanmasa, har deployda buyurtmalar, mijozlar va mahsulotlar o'chib ketadi.
- Health check manzili: `/health`.

### Sozlamalar (server qismi)

| O'zgaruvchi | Nima |
|---|---|
| `WEBAPP_URL` | Saytning https manzili. Hostingda bo'sh qolsa avtomatik |
| `WEBAPP_PORT` / `PORT` | Port (standart 8787). Hosting bergan `PORT` ustun |
| `HOST` | Bo'sh: kompyuterda `127.0.0.1`, serverda `0.0.0.0` |
| `DATA_DIR` | Ma'lumotlar papkasi (doimiy disk) |
| `NO_TUNNEL=1` | cloudflared ni o'chirish |

### Muammolar
- **«Bu bot boshqa joyda ham ishlayapti»** — bot kompyuterda ham, serverda ham yoqilgan. Bittasini o'chiring.
- **Do'kon tugmasi ochilmaydi** — `WEBAPP_URL` `https://` bilan boshlanishi kerak.
- **Rasm yuklanmaydi (413)** — nginx da `client_max_body_size 10m;` bo'lishi kerak (`deploy/nginx.conf` da bor).
- **Port band** — `.env` da boshqa `WEBAPP_PORT` yozing.

## Muhim

- `.env` faylini **hech qachon** GitHub'ga qo'ymang — ichida bot kaliti bor. Kalit tarqalib ketsa,
  @BotFather → `/revoke` bilan yangisini oling.
- Repozitoriyni **Private** (yopiq) qiling.
- Serverga ko'chirganda eski ma'lumotlarni saqlash uchun `*.json` fayllarni (orders, users, products, sellers, ...)
  qo'lda ko'chiring.
