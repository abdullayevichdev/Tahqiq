# Tahqiq Application

Ushbu loyiha Express + Vite (React) stackida qurilgan.

## Ma'lumotlar bazasi: Supabase

Sayt ma'lumotlarni **Supabase** (PostgreSQL) da saqlaydi. Brauzer bazaga to'g'ridan-to'g'ri ulanmaydi: hamma narsa server (`api/index.ts`) orqali o'tadi.

1.  Supabase Dashboard → **SQL Editor** → *New query* → `supabase/schema.sql` faylining butun matnini paste qiling → **Run**. Bu barcha jadvallarni va 10 ta boshlang'ich maqolani yaratadi. Faylni qayta ishga tushirish xavfsiz: u hech narsani o'chirmaydi.
2.  Supabase Dashboard → **Connect** → **Transaction pooler** (port `6543`) ulanish satrini nusxalang. `[YOUR-PASSWORD]` o'rniga baza parolini yozing. Bu `DATABASE_URL` bo'ladi.

## Vercel orqali deploy qilish

**Settings → Environment Variables** bo'limida quyidagilarni qo'shing (namuna: `.env.example`). Ularning hech biriga `VITE_` prefiksini qo'ymang:

*   `DATABASE_URL`: Supabase ulanish satri (yuqoridagi 2-qadam).
*   `JWT_SECRET`: uzun tasodifiy satr. Masalan: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
*   `ADMIN_PASSWORD`: `/admin` sahifasining paroli (kamida 12 belgi).
*   `TELEGRAM_BOT_TOKEN` va `TELEGRAM_CHAT_ID` (ixtiyoriy): yangi ro'yxatdan o'tganlar, aloqa formasidan kelgan xabarlar va admin panelga kirishlar haqida xabar boradigan Telegram bot.

Keyin **Deployments → Redeploy** qiling va `https://<sizning-domeningiz>/api/health` sahifasini oching: `"status": "ok"` chiqishi kerak. Muammo bo'lsa, sahifa qaysi sozlama yetishmayotganini aytadi.

## "tahqiq.uz" domenini ulash

1.  Vercel loyihangizga o'ting: **Settings > Domains**.
2.  `tahqiq.uz` domenini kiriting va **Add** bosing.
3.  Vercel ko'rsatgan DNS yozuvlarini (A record yoki CNAME) domen provayderingiz paneli orqali sozlang.

## Maxsus serverga (VPS) joylashtirish

Agar loyihani VPS serverga (Ubuntu/Debian) joylashtirmoqchi bo'lsangiz:

1.  Serverga Node.js va npm o'rnating.
2.  Kodlarni serverga ko'chiring.
3.  `npm install` qiling.
4.  `.env` faylini yarating va environment variablelarni kiriting.
5.  `npm run build` orqali loyihani build qiling.
6.  `pm2 start npm --name "tahqiq" -- run start` orqali serverni ishga tushiring.
7.  Nginx oraqli 3000 portni `tahqiq.uz` domeniga yo'naltiring.

## Kirish (ro'yxatdan o'tish) tizimi

*   Foydalanuvchi faqat **telefon raqam + 4 xonali PIN** bilan kiradi.
*   Raqam yangi bo'lsa, u o'zi PIN o'ylab topadi va darhol saytga kiradi. Raqam oldin ro'yxatdan o'tgan bo'lsa, o'sha PIN'ni kiritadi.
*   Juda oson PIN'lar (1111, 1234 kabi) qabul qilinmaydi.
*   PIN 5 marta noto'g'ri kiritilsa akkaunt 15 daqiqaga bloklanadi (har keyingi blok ikki baravar uzayadi, ko'pi bilan 24 soat) va Telegram'ga ogohlantirish boradi.
*   Har bir yangi ro'yxatdan o'tish Telegram botga va admin paneldagi "User Management" / "Activity Logs" bo'limlariga tushadi.

## Admin panel

`/admin` sahifasiga `ADMIN_PASSWORD` paroli bilan kiriladi. Sessiya 12 soat amal qiladi. Parolni o'zgartirsangiz, barcha ochiq admin sessiyalar yopiladi. Har bir kirish (va noto'g'ri parol bilan urinish) Telegram'ga xabar qilinadi.
