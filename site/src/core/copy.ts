export type Section = { title: string; line: string; action?: string; note?: string };

/** The folder with models and pictures: / in development, /sayt/ inside the app. */
export const BASE = import.meta.env.BASE_URL;

/** One entry of the invented family, the same people and sums as on the screen of the phone. */
export type Entry = { who: string; sum: string; what: string };
export const entries: Entry[] = [
  { who: 'Buvijon', sum: '−86 000', what: 'Dorixona' },
  { who: 'Jasur', sum: '+9 500 000', what: 'Oylik maosh' },
  { who: 'Nodira', sum: '−412 000', what: 'Svet va gaz' },
  { who: 'Jasur', sum: '−120 000', what: 'Benzin' },
  { who: 'Nodira', sum: '−650 000', what: 'Ingliz tili' },
  { who: 'Nodira', sum: '−250 000', what: 'Bozor' },
];

/** Petals clockwise from the top right, the star comes last. Names are the default categories of the app. */
export const plan = [
  { name: 'Oziq-ovqat va bozor', spent: 1850000, of: 2500000 },
  { name: 'Kommunal xizmatlar', spent: 412000, of: 800000 },
  { name: 'Transport va benzin', spent: 594000, of: 900000 },
  { name: 'Taʼlim va kurslar', spent: 1170000, of: 1300000 },
  { name: 'Sogʻliq va dorixona', spent: 190000, of: 500000 },
  { name: 'Uy-joy va ijara', spent: 1620000, of: 2000000 },
  { name: 'Kiyim-kechak', spent: 315000, of: 700000 },
  { name: 'Oila va bolalar', spent: 480000, of: 800000 },
  { name: 'Maqsad: yangi muzlatgich', spent: 4480000, of: 7000000 },
];
export const share = plan.map((p) => p.spent / p.of);

export const copy: Record<'uz' | 'ru', Section[]> = {
  uz: [
    { title: 'Gʻazna', line: 'Oilangizning puli bir joyda.', action: 'Ilovani ochish' },
    { title: 'Faqat oilangiz uchun', line: 'Kim nimani koʻrishini siz belgilaysiz.' },
    { title: 'Har bir soʻm koʻrinadi', line: 'Kirim va chiqimni hamma yozadi, hisob bitta.' },
    { title: 'Maqsadga birga yetasiz', line: 'Byudjet, qarz va jamgʻarma bir rejada.' },
    { title: 'Internetsiz ham ishlaydi', line: 'Yozuv telefonda saqlanadi, aloqa chiqqanda oilaga yetadi. Birinchi kirish uchun internet kerak.' },
    { title: 'Uyingiz uchun bepul', line: 'Ilovani ochish', action: 'Ilovani ochish', note: 'Loyihaga yordam' },
  ],
  ru: [
    { title: 'Gʻazna', line: 'Деньги вашей семьи в одном месте.', action: 'Открыть приложение' },
    { title: 'Только для вашей семьи', line: 'Вы решаете, кто что видит.' },
    { title: 'Виден каждый сум', line: 'Доходы и расходы записывают все, счёт общий.' },
    { title: 'К цели идёте вместе', line: 'Бюджет, долги и накопления в одном плане.' },
    { title: 'Работает и без интернета', line: 'Запись хранится в телефоне и дойдёт до семьи, когда появится связь. Для первого входа нужен интернет.' },
    { title: 'Бесплатно для вашего дома', line: 'Открыть приложение', action: 'Открыть приложение', note: 'Помочь проекту' },
  ],
};
