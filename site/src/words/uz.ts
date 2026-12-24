import type { Words } from './types';

export const uz: Words = {
  title: 'Gʻazna: oilangizning puli bir joyda',
  about: 'Oilangizning puli bir joyda. Kirim va chiqimni hamma yozadi, hisob bitta. Bepul.',
  nav: {
    menu: 'Menyu', language: 'Til', skip: 'Asosiy matnga oʻtish',
    app: 'Imkoniyatlar', roles: 'Kim nimani koʻradi', start: 'Qanday boshlanadi', questions: 'Savollar', signIn: 'Kirish',
  },
  open: 'Ilovani ochish',
  more: 'Ilova haqida batafsil',
  story: [
    { title: 'Gʻazna', line: 'Oilangizning puli bir joyda.' },
    { title: 'Faqat oilangiz uchun', line: 'Kim nimani koʻrishini siz belgilaysiz.' },
    { title: 'Har bir soʻm koʻrinadi', line: 'Kirim va chiqimni hamma yozadi, hisob bitta.' },
    { title: 'Maqsadga birga yetasiz', line: 'Byudjet, qarz va jamgʻarma bir rejada.' },
    { title: 'Internetsiz ham ishlaydi', line: 'Yozuv telefonda saqlanadi, aloqa chiqqanda oilaga yetadi. Birinchi kirish uchun internet kerak.' },
    { title: 'Uyingiz uchun bepul', line: 'Ilovani ochish' },
  ],
  help: 'Loyihaga yordam',
  copied: 'Havola nusxalandi, yaqinlaringizga yuboring',
  petal: '{of} soʻmdan {spent}',
  petals: [
    'Oziq-ovqat va bozor', 'Kommunal xizmatlar', 'Transport va benzin', 'Taʼlim va kurslar', 'Sogʻliq va dorixona',
    'Uy-joy va ijara', 'Kiyim-kechak', 'Oila va bolalar', 'Maqsad: yangi muzlatgich',
  ],
  entries: [
    { who: 'Buvijon', what: 'Dorixona' }, { who: 'Jasur', what: 'Oylik maosh' }, { who: 'Nodira', what: 'Svet va gaz' },
    { who: 'Jasur', what: 'Benzin' }, { who: 'Nodira', what: 'Ingliz tili' }, { who: 'Nodira', what: 'Bozor' },
  ],
  app: {
    title: 'Ilovada nimalar bor',
    parts: [
      {
        title: 'Hamma yozuv bitta roʻyxatda',
        text: 'Summani yozasiz, kategoriyani tanlaysiz va saqlaysiz. Umumiy roʻyxatda kim, qachon va nimaga pul sarflagani koʻrinib turadi.',
        alt: 'Ilovadagi amallar roʻyxati: har bir yozuvda kategoriya, summa va kim yozgani koʻrsatilgan',
      },
      {
        title: 'Byudjet, qarz va maqsadlar',
        text: 'Kategoriyalarga oylik chegara qoʻyasiz va qancha qolganini koʻrasiz. Qarz va nasiya, doimiy toʻlovlar, jamgʻarma maqsadlari ham shu boʻlimda.',
        alt: 'Ilovadagi byudjetlar: har bir kategoriya boʻyicha sarflangan pul va oylik chegara',
      },
      {
        title: 'Pul qayerga ketgani',
        text: 'Tahlil xarajatlarni kategoriya, kun va oila aʼzolari boʻyicha ajratadi, oldingi oy bilan solishtiradi. Hisobotni Excel yoki PDF qilib yuklab olasiz.',
        alt: 'Ilovadagi tahlil: oylik xarajatlar kategoriyalar boʻyicha',
      },
    ],
    facts: [
      { name: 'Valyuta', text: 'Soʻm, dollar, rubl va yevro. Kurs Markaziy bankdan olinadi, xohlasangiz oʻzingiz kiritasiz.' },
      { name: 'Ilova tili', text: 'Oʻzbek (lotin), rus va ingliz. Har bir oila aʼzosi oʻzinikini tanlaydi.' },
      { name: 'Qurilma', text: 'Telefon, planshet va kompyuter. Brauzerning oʻzi yetarli.' },
      { name: 'Narxi', text: 'Bepul. Obuna ham, reklama ham yoʻq.' },
    ],
  },
  roles: {
    title: 'Kim nimani koʻradi',
    text: 'Har bir aʼzoning huquqini oila egasi yoki admin belgilaydi va istalgan payt oʻzgartiradi.',
    list: [
      { name: 'Ega', text: 'Oilani ochgan kishi. Hammasini koʻradi va boshqaradi, egalikni boshqa aʼzoga topshira oladi.' },
      { name: 'Admin', text: 'Hammasini koʻradi, aʼzolarni taklif qiladi, byudjet, qarz va maqsadlarni yuritadi.' },
      { name: 'Aʼzo, butun oila', text: 'Oilaning barcha yozuvlarini koʻradi, oʻzinikini kiritadi va tuzatadi.' },
      { name: 'Aʼzo, faqat shaxsiy', text: 'Faqat oʻz yozuvlarini koʻradi. Byudjet, qarz va maqsadlar unga ochilmaydi.' },
    ],
  },
  start: {
    title: 'Qanday boshlanadi',
    steps: [
      { title: 'Oila oching', text: 'Oila nomi, ismingiz, login va parol kerak boʻladi. Ilova bergan tiklash kodlarini saqlab qoʻying: parolni unutsangiz, shu kodlar bilan yangilaysiz.' },
      { title: 'Yaqinlaringizni taklif qiling', text: '«Oila» boʻlimida taklifnoma havolasini yarating va ularga Telegram orqali yuboring. Havola bir marta ishlaydi va 7 kun amal qiladi.' },
      { title: 'Birinchi yozuvni kiriting', text: 'Pastdagi plyus tugmasini bosing, summani yozing va kategoriyani tanlang. Yozuv butun oilaga koʻrinadi.' },
    ],
    create: 'Yangi oila ochish',
    have: 'Oilangiz bormi? Kiring',
    install: 'Telefonga oʻrnatish',
    installText: 'Ilovaga kirgach, asosiy sahifadagi «Oʻrnatish» tugmasini bosing. Belgi telefon ekranida paydo boʻladi va ilova internetsiz ham ochiladi.',
    ways: [
      { name: 'iPhone', text: 'Safari brauzerida «Ulashish» belgisini bosing va «Add to Home Screen» qatorini tanlang (ruscha telefonda: «На экран „Домой“»).' },
      { name: 'Android', text: 'Chrome menyusini (⋮) oching va «Install app» qatorini tanlang (ruscha telefonda: «Установить приложение»).' },
      { name: 'Kompyuter', text: 'Chrome yoki Edge brauzerida ilovani oching va «Oʻrnatish» tugmasini bosing.' },
    ],
  },
  questions: {
    title: 'Savollar',
    list: [
      { q: 'Rostdan ham bepulmi?', a: 'Ha. Obuna, pullik boʻlim va reklama yoʻq.' },
      { q: 'Bank kartamni ulash kerakmi?', a: 'Yoʻq. Ilova karta raqamini soʻramaydi va bankka ulanmaydi. Kirim va chiqimni oʻzingiz yozasiz.' },
      { q: 'Internet boʻlmasa nima boʻladi?', a: 'Yozuv telefonda saqlanadi va aloqa chiqqanda oilaga yuboriladi. Birinchi kirish, aʼzo taklif qilish va PIN tiklash uchun internet kerak.' },
      { q: 'Yozuvlarimizni begonalar koʻradimi?', a: 'Boshqa oilalar koʻrmaydi. Kirish uchun login va parol yoki oila kodi, ism va PIN kerak. Maʼlumotlar telefoningizda va Cloudflare serverida saqlanadi.' },
      { q: 'Parol yoki PIN unutilsa-chi?', a: 'Ega parolni tiklash kodi bilan yangilaydi. Aʼzoga ega yoki admin PIN tiklash havolasini yuboradi.' },
      { q: 'App Store yoki Google Play’da bormi?', a: 'Yoʻq. Gʻazna brauzerda ochiladi va telefonga shu saytdan oʻrnatiladi.' },
      { q: 'Oilani va yozuvlarni oʻchirsa boʻladimi?', a: 'Ha, buni ega qiladi. 30 kun ichida qaytarish mumkin, keyin maʼlumotlar serverdan oʻchiriladi.' },
    ],
  },
  foot: { line: 'Oila puli uchun bepul ilova.', share: 'Yaqinlaringizga yuborish' },
};
