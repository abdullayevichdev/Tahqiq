-- Tahqiq database schema for Supabase (PostgreSQL).
--
-- How to use: Supabase Dashboard -> SQL Editor -> New query -> paste this whole
-- file -> Run. It is safe to run again: it only creates what is missing and
-- never deletes data.
--
-- Security model: only the website's server talks to the database, through
-- the DATABASE_URL connection string. Row Level Security is switched ON for
-- every table and no policies are added, so the public Supabase REST API
-- (anon / authenticated keys) can read or write nothing.

create extension if not exists pgcrypto;

-- People who signed in with phone number + 4-digit PIN
create table if not exists public.users (
  id                  text primary key default ('u_' || replace(gen_random_uuid()::text, '-', '')),
  phone               text unique,
  name                text not null default '',
  first_name          text not null default '',
  last_name           text not null default '',
  email               text not null default '',
  picture             text not null default '',
  pin_hash            text,
  pin_failed_attempts integer not null default 0,
  pin_lockouts        integer not null default 0,
  pin_locked_until    bigint  not null default 0,
  auth_provider       text not null default 'phone',
  status              text not null default 'active' check (status in ('active', 'suspended')),
  saved_articles      text[] not null default '{}',
  created_at          timestamptz not null default now(),
  last_login          timestamptz
);

-- Articles, videos and glossary entries shown on the site
create table if not exists public.content (
  id             text primary key default replace(gen_random_uuid()::text, '-', ''),
  type           text not null default 'article' check (type in ('article', 'video', 'glossary')),
  category       text not null default 'uzbekistan' check (category in ('uzbekistan', 'global', 'speech', 'opinion', 'historical')),
  author         text not null default 'Tahqiq',
  image_url      text not null default '',
  video_url      text not null default '',
  title_uz       text not null default '',
  title_ru       text not null default '',
  title_en       text not null default '',
  excerpt_uz     text not null default '',
  excerpt_ru     text not null default '',
  excerpt_en     text not null default '',
  body_uz        text not null default '',
  body_ru        text not null default '',
  body_en        text not null default '',
  is_admin_added boolean not null default true,
  submitted_by   text references public.users(id) on delete set null,
  submission_id  text unique,
  created_at     timestamptz not null default now()
);
create index if not exists content_created_idx on public.content (created_at desc);

-- Articles sent in by readers, waiting for the admin's decision
create table if not exists public.submissions (
  id             text primary key default replace(gen_random_uuid()::text, '-', ''),
  user_id        text references public.users(id) on delete cascade,
  user_name      text not null default '',
  title_uz       text not null default '',
  title_ru       text not null default '',
  title_en       text not null default '',
  excerpt_uz     text not null default '',
  excerpt_ru     text not null default '',
  excerpt_en     text not null default '',
  body_uz        text not null default '',
  body_ru        text not null default '',
  body_en        text not null default '',
  category       text not null default 'uzbekistan',
  image_url      text not null default '',
  video_url      text not null default '',
  status         text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  admin_feedback text not null default '',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists submissions_user_idx on public.submissions (user_id);

-- Messages shown to a user on their profile page
create table if not exists public.notifications (
  id         text primary key default replace(gen_random_uuid()::text, '-', ''),
  user_id    text not null references public.users(id) on delete cascade,
  message    text not null,
  content_id text,
  type       text not null default 'admin_message',
  read       boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

-- Admin -> user messages and the contact form ("to_user" = 'admin')
create table if not exists public.messages (
  id         text primary key default replace(gen_random_uuid()::text, '-', ''),
  to_user    text not null,
  to_name    text not null default '',
  from_name  text not null default '',
  from_email text not null default '',
  message    text not null,
  type       text not null default 'admin_message',
  sent_at    timestamptz not null default now()
);

create table if not exists public.newsletter (
  id            text primary key default replace(gen_random_uuid()::text, '-', ''),
  email         text not null unique,
  subscribed_at timestamptz not null default now()
);

-- Log of sign-ups, sign-ins, reads etc. for the admin panel
create table if not exists public.activity (
  id            bigint generated always as identity primary key,
  user_id       text,
  email         text not null default '',
  name          text not null default '',
  event_type    text not null,
  content_id    text,
  details       text not null default '',
  content_title text not null default '',
  created_at    timestamptz not null default now()
);
create index if not exists activity_created_idx on public.activity (created_at desc);

-- Lock the tables against the public REST API (see the note at the top)
alter table public.users         enable row level security;
alter table public.content       enable row level security;
alter table public.submissions   enable row level security;
alter table public.notifications enable row level security;
alter table public.messages      enable row level security;
alter table public.newsletter    enable row level security;
alter table public.activity      enable row level security;

-- Starter articles (only added if they are not there yet)
insert into public.content (id, type, category, author, image_url, title_uz, title_ru, title_en, excerpt_uz, excerpt_ru, excerpt_en, body_uz, body_ru, body_en, created_at) values
  ($tq$art-1$tq$, $tq$article$tq$, $tq$uzbekistan$tq$, $tq$Directorate of Analysis$tq$, $tq$https://images.unsplash.com/photo-1494412574643-ff11b0a5c1c3?auto=format&fit=crop&q=80&w=1600$tq$, $tq$O'zbekistonning yangi iqtisodiy strategiyasi: Tahlil$tq$, $tq$Новая экономическая стратегия Узбекистана: Анализ$tq$, $tq$Uzbekistan's New Economic Strategy: A Strategic Analysis$tq$, $tq$O'zbekiston iqtisodiyoti so'nggi yillarda jadal rivojlanish bosqichiga kirdi. Yangi iqtisodiy islohotlar doirasida modernizatsiya, investitsiya va xizmatlar sohasini rivojlantirish tahlil qilinadi.$tq$, $tq$Подробный анализ основных шагов по модернизации экономики Узбекистана и ожидаемых результатов.$tq$, $tq$A comprehensive analysis of the core initiatives driving Uzbekistan's economic sovereignty, foreign investment flow, and long-term industrial modernization.$tq$, $tq$O'zbekiston iqtisodiyoti so'nggi yillarda jadal rivojlanish bosqichiga kirdi. Yangi strategiya doirasida xususiylashtirish jarayonlari, xorijiy investitsiyalarni jalb qilish va eksport salohiyatini oshirishga alohida e'tibor qaratilmoqda. Tahlillarga ko'ra, xususiy sektor ulushi yalpi ichki mahsulotda 75 foizga yetishi kutilmoqda. Bu esa ishsizlik darajasini kamaytirish va aholi farovonligini oshirish imkonini beradi.$tq$, $tq$Экономика Узбекистана в последние годы вступила в фазу интенсивного развития. В рамках новой стратегии особое внимание уделяется процессам приватизации, привлечению иностранных инвестиций и повышению экспортного потенциала. Согласно анализу, доля частного сектора в ВВП достигнет 75%. Это позволит существенно снизить уровень безработицы.$tq$, $tq$Uzbekistan's economy has entered a phase of highly accelerated development. The current national strategy centers on bold privatization, extensive deregulation, and active attraction of foreign direct investments. Empirical projections suggest that private sector contribution to the national GDP will scale to 75% by 2028, generating a robust ecosystem of sustainable employment and public welfare.$tq$, $tq$2026-06-01T12:00:00.000Z$tq$),
  ($tq$art-2$tq$, $tq$article$tq$, $tq$uzbekistan$tq$, $tq$Prof. Dilshodbek Karimov$tq$, $tq$https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&q=80&w=1600$tq$, $tq$O'zbekiston raqamli suvereniteti va elektron hukumat taraqqiyoti$tq$, $tq$Цифровой суверенитет Узбекистана и развитие электронного правительства$tq$, $tq$Digital Sovereignty and E-Government Developments in Central Asia$tq$, $tq$Mamlakatning raqamli infratuzilmasini himoya qilish, kiber-xavfsizlik va davlat xizmatlarini raqamlashtirish tahlili.$tq$, $tq$Анализ защиты цифровой инфраструктуры страны, кибербезопасности и цифровизации государственных услуг.$tq$, $tq$A strategic overview of national digital infrastructure shielding, cloud data architecture, and citizen-centric public service modernization.$tq$, $tq$Raqamli texnologiyalar davlat boshqaruvining samaradorligini oshirishda eng muhim qurol hisoblanadi. O'zbekiston kiber-xavfsizlikni kuchaytirish, milliy ma'lumotlar bazalarini himoyalash va aholiga ko'rsatiladigan elektron xizmatlarni soddalashtirish orqali o'z raqamli suverenitetini mustahkamlamoqda. Birgina My.gov.uz portali orqali ko'rsatilayotgan xizmatlar soni 500 dan oshdi.$tq$, $tq$Цифровые технологии — важнейший инструмент повышения эффективности государственного управления. Узбекистан укрепляет свой цифровой суверенитет, усиливая кибербезопасность, защищая национальные базы данных и упрощая электронные услуги. Количество услуг через My.gov.uz уже превысило 500.$tq$, $tq$Digital technologies have evolved into the primary foundation for administrative efficiency. Modern reforms focus on hardening national data defense layers and launching cloud architectures to host public registries. Citizen interactions via central digital interfaces like My.gov.uz currently exceed 500 integrated endpoints, streamlining legal transactions.$tq$, $tq$2026-05-29T10:30:00.000Z$tq$),
  ($tq$art-3$tq$, $tq$article$tq$, $tq$global$tq$, $tq$Farhod Ergashev$tq$, $tq$https://images.unsplash.com/photo-1524661135-423995f22d0b?auto=format&fit=crop&q=80&w=1600$tq$, $tq$Markaziy Osiyoning yangi geosiyosiy muvozanati$tq$, $tq$Новый геополитический баланс Центральной Азии$tq$, $tq$The Emerging Geopolitical Equilibrium in Central Asia$tq$, $tq$Mintaqadagi ko'p tomonlama tashqi siyosat va global kuchlar o'rtasidagi hamkorlik istiqbollari.$tq$, $tq$Многовекторная внешняя политика в регионе и перспективы сотрудничества между мировыми державами.$tq$, $tq$Analyzing the multivector foreign policies and diplomatic dynamics within transit corridors balancing principal global stakeholders.$tq$, $tq$Bugungi kunda Markaziy Osiyo xalqaro munosabatlarning muhim chorrahasiga aylandi. Mintaqa davlatlari o'rtasidagi integratsiya jarayonlari tashqi siyosatda yangi sahifani ochib bermoqda. Ko'p tomonlama balanslangan munosabatlar mintaqa barqarorligining asosi hisoblanadi. Shimol, janub, sharq va g'arb o'rtasidagi multimodal transport koridorlari mintaqa ahamiyatini yanada oshiradi.$tq$, $tq$Центральная Азия сегодня находится на перекрестке международных интересов. Процессы интеграции открывают новые возможности во внешней политике. Сбалансированный многовекторный диалог способствует устойчивости региона со всеми мировыми центрами силы.$tq$, $tq$Central Asia is consolidating its stance as a pivotal geopolitical hub. The regional shift towards comprehensive intra-state coordination establishes a resilient front. Maintaining an independent, multivector relationship framework with adjacent continents remains essential to sustaining national sovereignty.$tq$, $tq$2026-05-27T08:15:00.000Z$tq$),
  ($tq$art-4$tq$, $tq$article$tq$, $tq$speech$tq$, $tq$Dildora Tojiyeva$tq$, $tq$https://images.unsplash.com/photo-1475721027785-f74eccf877e2?auto=format&fit=crop&q=80&w=1600$tq$, $tq$Millat taqdirini o'zgartirgan nutqlar diskurs-tahlili$tq$, $tq$Дискурс-анализ речей, изменивших судьбу наций$tq$, $tq$Speeches That Shaped Nations: A Semantic Discourse Analysis$tq$, $tq$Tarixiy va zamonaviy chiqishlar ortidagi ritorik uslublar va tinglovchini ishontirish uslublari batafsil tahlili.$tq$, $tq$Анализ риторических методов, манипулятивных приемов и стратегий исторических и современных выступлений.$tq$, $tq$A robust critical analysis of rhetorical constructs, persuasive linguistics, and strategic framing models behind historic speeches.$tq$, $tq$Nutq — bu shunchaki so'zlar yig'indisi emas, u siyosiy iroda va g'oyaviy quroldir. Mazkur tahlilda davlat rahbarining muhim nutqlaridagi yashirin ma'nolar, ritorik savollar va tinglovchini ishontirish uslublari batafsil tekshiriladi. Siyosiy diskurs o'zgarishi natijasida ijtimoiy ongda yuz beradigan transformatsiyalar tadqiq etiladi.$tq$, $tq$Речь — это не просто набор слов, а инструмент политической воли. В данном анализе подробно исследуются скрытые смыслы, риторические вопросы и способы убеждения аудитории лидерами государств. Раскрываются лингвистические приемы общественного диалога.$tq$, $tq$A state speech acts as a structured conduit for political ideology. This paper systematically decodes the subtle allegories, rhetorical questions, and target-audience engagement channels utilized in defining state directions, charting how language influences policy adoption.$tq$, $tq$2026-05-25T14:20:00.000Z$tq$),
  ($tq$art-5$tq$, $tq$article$tq$, $tq$historical$tq$, $tq$Dr. Jasur Alimov$tq$, $tq$https://images.unsplash.com/photo-1547234935-80c7145ec969?auto=format&fit=crop&q=80&w=1600$tq$, $tq$Buyuk Ipak yo'li merosi: Siyosiy va madaniy diplomatiya darslari$tq$, $tq$Наследие Великого шелкового пути: Уроки политической и культурной дипломатии$tq$, $tq$The Silk Road Legacy: Lessons in Modern Inter-State Diplomacy$tq$, $tq$Tarixiy savdo aloqalarining zamonaviy geo-iqtisodiy tashabbuslar va mintaqaviy hamkorlikka ta'siri.$tq$, $tq$Влияние исторических торговых связей на современные геоэкономические инициативы и региональное сотрудничество.$tq$, $tq$Investigating how ancient commercial corridors serve as highly functional models for contemporary trans-national partnerships and geo-economics.$tq$, $tq$Buyuk Ipak yo'li faqatgina savdo yo'li emas, balki g'oyalar, dinlar va madaniy diplomatik aloqalar almashinuv o'chog'i edi. Bugungi kunda ushby meros yangi iqtisodiy koridorlar doirasida qayta tiklanmoqda. Tarixiy aloqalar, o'zaro ishonch va do'stlik madaniyati mintaqaviy tinchlikning poydevori sifatida xizmat qiladi.$tq$, $tq$Великий шелковый путь был не только торговым маршрутом, но и колыбелью обмена идеями, религиями и культурами. Сегодня это наследие возрождается в рамках новых экономических коридоров. Уроки прошлого помогают выстраивать долгосрочное взаимовыгодное партнерство.$tq$, $tq$The historical land pathways of Central Asia generated more than wealth—they fostered a durable standard for statecraft and intellectual interaction. Contemporary connectivity initiatives mirror these configurations, establishing safe conduits for regional balance.$tq$, $tq$2026-05-22T09:00:00.000Z$tq$),
  ($tq$art-6$tq$, $tq$article$tq$, $tq$opinion$tq$, $tq$Nodira Mansurova$tq$, $tq$https://images.unsplash.com/photo-1589519160732-57fc498494f8?auto=format&fit=crop&q=80&w=1600$tq$, $tq$Globallashuv va milliy o'zlikni anglash masalalari$tq$, $tq$Глобализация и вопросы национального самосознания$tq$, $tq$Global Integration Dynamics vs. Sovereign Cultural Conservation$tq$, $tq$Zamonaviy madaniyatlar to'qnashuvi davrida milliy urf-odatlar va qadriyatlarni asrab qolish haqida mustaqil nuqtai nazar.$tq$, $tq$Независимый взгляд на сохранение национальных традиций и ценностей в эпоху столкновения современных культур.$tq$, $tq$An independent inquiry exploring the ongoing tension between cosmopolitan integration and local cultural institutions in modern society.$tq$, $tq$Globallashuv jarayonlari bizga cheksiz ma'lumot va imkoniyatlar berdi, lekin shu bilan birga milliy o'zlikni yo'qotish xavfini ham tug'dirdi. Milliy til, madaniyat va mafkurani tarbiyalash va yoshlar ongiga to'g'ri singdirish - kelajak asr barqarorligi uchun muhim vazifadir.$tq$, $tq$Процессы глобализации принесли бесконечный поток информации, но также создали риски для культурной уникальности. Национальные ценности, родной язык и историческая память служат главными щитами общества.$tq$, $tq$Societies navigate an unprecedented flux of unified global trends. Our research documents that modern civic stability is strongly amplified when progressive global economic integration is balanced by rigorous preservation of native cultural frameworks.$tq$, $tq$2026-05-19T11:45:00.000Z$tq$),
  ($tq$art-7$tq$, $tq$article$tq$, $tq$speech$tq$, $tq$Dildora Tojiyeva$tq$, $tq$https://images.unsplash.com/photo-1524178232363-1fb2b075b655?auto=format&fit=crop&q=80&w=1600$tq$, $tq$Siyosiy ritorika va xalqaro maydondagi imij tahlili$tq$, $tq$Политическая риторика и анализ международного имиджа$tq$, $tq$The Architecture of Oratory: Political Rhetoric in Foreign Relations$tq$, $tq$Xalqaro sammitlarda davlat rahbarlari nutqlarining lingvistik tahlili va uning milliy imijga ta'siri.$tq$, $tq$Лингвистический анализ ключевых речей на международных саммитах и его влияние на суверенный имидж.$tq$, $tq$How diplomatic narratives and rhetorical framing on global platforms directly impact state soft-power indicators.$tq$, $tq$Sammitlardagi har bir so'z, metafora va imo-ishoralar puxta rejalashtiriladi. Tashqi siyosatda samarali ritorika millatning ijobiy brendini shakllantirishda bevosita rol o'ynaydi. Nutqlarda pragmatik yondashuv o'ta muhim ahamiyatga ega.$tq$, $tq$Каждое слово, метафора и жест на саммитах тщательно планируются. Эффективная внешнеполитическая риторика напрямую влияет на инвестиционную привлекательность и доверие со стороны глобального сообщества.$tq$, $tq$International relations are deeply configured by soft semantics. A prime minister's selected words, pauses, and conceptual groupings at multinational forums are designed to assert leverage and construct beneficial alliances.$tq$, $tq$2026-05-16T16:00:00.000Z$tq$),
  ($tq$art-8$tq$, $tq$article$tq$, $tq$global$tq$, $tq$Farhod Ergashev$tq$, $tq$https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&q=80&w=1600$tq$, $tq$Markaziy Osiyoda suv diplomatiyasi va ekologik hamkorlik$tq$, $tq$Водная дипломатия и экологическое сотрудничество в Центральной Азии$tq$, $tq$Hydro-Policy and Strategic Ecological Diplomacy$tq$, $tq$Amudaryo va Sirdaryo havzalarida suv resurslaridan oqilona foydalanish bo'yicha hamkorlik istiqbollari tahlili.$tq$, $tq$Анализ перспектив совместного использования трансграничных водных ресурсов Амударьи и Сырдарьи.$tq$, $tq$Examining multi-national agreements, water conservation systems, and joint regional ecological pacts in transboundary basins.$tq$, $tq$Suv resurslari tansqiligi Markaziy Osiyo uchun eng dolzarb ekologik va geosiyosiy masalalardan biridir. Birgalikda integratsiyalashgan suv menejmenti va yashil energetika loyihalarini tatbiq etish mintaqa davlatlarining mustahkam birdamligini talab qiladi.$tq$, $tq$Дефицит пресной воды становится ключевым вызовом для нашего региона. Интегрированное управление ресурсами и внедрение водосберегающих технологий требуют коллективной стратегии и экологической солидарности.$tq$, $tq$Resource division forms an indispensable pillar of regional stability. With complex hydrological variables, establishing unified, data-driven river basin networks prevents friction and guarantees mutual agricultural stability.$tq$, $tq$2026-05-13T10:10:00.000Z$tq$),
  ($tq$art-9$tq$, $tq$article$tq$, $tq$uzbekistan$tq$, $tq$Prof. Dilshodbek Karimov$tq$, $tq$https://images.unsplash.com/photo-1677442136019-21780ecad995?auto=format&fit=crop&q=80&w=1600$tq$, $tq$Davlat boshqaruvida sun'iy intellekt: Istiqbollar va tavakkalchiliklar$tq$, $tq$Искусственный интеллект в госуправлении: Перспективы и риски$tq$, $tq$Artificial Intelligence in Public Sphere Governance$tq$, $tq$O'zbekiston davlat xizmatlarini raqamlashtirishda sun'iy intellekt modellarini tatbiq etish bo'yicha tahliliy tahrir.$tq$, $tq$Аналитическое обозрение внедрения искусственного интеллекта в госслужбы и системы принятия решений.$tq$, $tq$A thorough review of machine learning applications, predictive algorithms, and automated workflows in modern administration.$tq$, $tq$Sun'iy intellekt davlat xizmatlari sifatini oshiradi, korrupsiyani cheklaydi va tezkor qarorlar qabul qilishga ko'maklashadi. Ammo ma'lumotlar xavfsizligi, kibertahdidlar va texnik xatolardan himoyalanish eng muhim shartlardan qolmoqda.$tq$, $tq$Алгоритмы ИИ способны оптимизировать госуслуги и искоренять коррупционные риски. При этом на передний план выходят вопросы защиты персональных данных граждан и построение устойчивых систем кибербезопасности.$tq$, $tq$Integrating large language systems into public services offers unprecedented efficiency. This analysis charts data processing paradigms and transparency safeguards necessary to prevent systemic algorithmic bias.$tq$, $tq$2026-05-10T14:50:00.000Z$tq$),
  ($tq$art-10$tq$, $tq$article$tq$, $tq$opinion$tq$, $tq$Nodira Mansurova$tq$, $tq$https://images.unsplash.com/photo-1523995462485-3d171b5c8fa9?auto=format&fit=crop&q=80&w=1600$tq$, $tq$OAV bevosita jamoatchilik nazorati va ochiqlik kafolati sifatida$tq$, $tq$СМИ как инструмент общественного контроля и гарантия открытости$tq$, $tq$Media Systems as Fundamental Pillars of Civic Integrity$tq$, $tq$OAVning jamiyat hayotidagi o'rni, so'z erkinligi, muammolarni xolis yoritish va davlat organlari mas'uliyati.$tq$, $tq$Роль прессы в современном обществе, свобода выражения мнений и подотчетность государственных органов.$tq$, $tq$Exploring the critical function of independent journalistic agencies in documenting development and highlighting systemic issues.$tq$, $tq$Erkin va mustaqil jamoatchilik nazorati rivojlangan davlat qurishning fundamental ustunidir. OAV jamiyatdagi tizimli muammolarni jasorat bilan ko'tarib chiqishi islohotlarning barqaror va samarali bo'lishiga zamin yaratadi.$tq$, $tq$Независимая пресса — фундамент демократического государства. Освещение острых социальных и экономических вопросов средствами массовой информации помогает вовремя реагировать на запросы граждан.$tq$, $tq$The free circulation of well-researched information serves as the most responsive check on institutional transparency. Ensuring legal protection for modern investigative journalists supports balanced societal modernization.$tq$, $tq$2026-05-07T11:00:00.000Z$tq$)
on conflict (id) do nothing;
