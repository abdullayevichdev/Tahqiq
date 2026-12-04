# Tahqiq Application

Ushbu loyiha Express + Vite (React) stackida qurilgan.

## Vercel orqali deploy qilish

Saytni Vercel orqali deploy qilish uchun quyidagi qadamlarni bajaring:

1.  Ushbu loyihani GitHub repozitoriyangizga yuklang.
2.  Vercel boshqaruv panelida yangi loyiha yarating va repozitoriyani tanlang.
3.  **Environment Variables** bo'limida quyidagi o'zgaruvchilarni sozlang (qiymatlarni o'zingizning Firebase loyihangizdan oling, namuna: `.env.example`):

    *   `JWT_SECRET`: **MAXFIY**, uzun tasodifiy satr. Masalan: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Unga `VITE_` prefiksini qo'ymang.
    *   `FIREBASE_SERVICE_ACCOUNT`: **MAXFIY**. Firebase Console → Project settings → Service accounts → *Generate new private key*. Yuklab olingan JSON faylning butun matnini bitta qatorda (yoki base64 qilib) kiriting. Server ma'lumotlar bazasi bilan faqat shu kalit orqali ishlaydi.
    *   `TELEGRAM_BOT_TOKEN` va `TELEGRAM_CHAT_ID`: yangi ro'yxatdan o'tganlar haqida xabar boradigan Telegram bot. Bot @BotFather orqali yaratiladi; botga biror xabar yozib, `https://api.telegram.org/bot<TOKEN>/getUpdates` sahifasidan `chat.id` ni oling (bir nechta bo'lsa vergul bilan).
    *   `VITE_FIREBASE_API_KEY`
    *   `VITE_FIREBASE_AUTH_DOMAIN`
    *   `VITE_FIREBASE_PROJECT_ID`
    *   `VITE_FIREBASE_STORAGE_BUCKET`
    *   `VITE_FIREBASE_MESSAGING_SENDER_ID`
    *   `VITE_FIREBASE_APP_ID`
    *   `VITE_FIREBASE_MEASUREMENT_ID`
    *   `VITE_FIREBASE_DATABASE_ID`: Agar o'zingizning yangi Firebase loyihangizdan foydalanayotgan bo'lsangiz, bo'sh qoldiring yoki `(default)` deb yozing.

4.  `FIREBASE_SERVICE_ACCOUNT` qo'shilib, sayt qayta deploy qilingandan **keyin** Firebase Console → Firestore → **Rules** bo'limiga `firestore.rules` fayli tarkibini paste qiling va **Publish** bosing. (Yangi qoidalar brauzerga faqat maqolalarni o'qishga ruxsat beradi; foydalanuvchilar ma'lumotlari faqat server orqali.)

5.  Deploy tugmasini bosing.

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

*   **Apple orqali**: foydalanuvchi ism, familiya, telefon raqam, ixtiyoriy Google/Apple email va 4 xonali PIN kiritadi.
*   **Google orqali**: Google oynasidan keyin xuddi shunday telefon raqam va 4 xonali PIN so'raladi (ism-familiya Google'dan to'ldiriladi).
*   Keyingi safar har ikkala foydalanuvchi ham **telefon raqam + PIN** bilan kiradi. Akkaunt telefon raqam bo'yicha aniqlanadi.
*   PIN 5 marta noto'g'ri kiritilsa akkaunt 15 daqiqaga bloklanadi (har keyingi blok ikki baravar uzayadi, ko'pi bilan 24 soat) va Telegram'ga ogohlantirish boradi.
*   Har bir yangi ro'yxatdan o'tish Telegram botga va admin paneldagi "User Management" / "Activity Logs" bo'limlariga tushadi.
*   Admin huquqi faqat **Google orqali** kirganda beriladi (telefon + PIN bilan kirganda admin panel ochilmaydi).

## Admin panel

Admin panelga faqat quyidagi email manzillari bilan **Google (yoki Apple) orqali** kirgan foydalanuvchilar kira oladi (email Google tomonidan tasdiqlangan bo'lishi shart):
*   mansur.ox7@gmail.com
*   abdulxayavazxanov2012@gmail.com

Eski "1980" PIN kodi orqali kirish xavfsizlik sababli olib tashlangan.
