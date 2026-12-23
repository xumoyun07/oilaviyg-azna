# Сайт G'azna «Открыть сундук»: план работ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** промо-сайт из 6 секций, где один 3D-сундук ведёт историю от закрытой крышки до кнопки «Открыть приложение», в двух версиях: 1512x945 и 393x852.

**Architecture:** сундук собирают скрипты Python через Blender MCP и отдают в GLB. Сайт в `site/` держит одну сцену Three.js на закреплённом холсте. Одна временная шкала GSAP, привязанная к прокрутке через ScrollTrigger (`scrub`), меняет простой объект состояния, а сцена рисует это состояние.

**Tech Stack:** Blender 5.3.1 + Blender MCP, Codex CLI (текстуры), Vite, TypeScript, Three.js, GSAP + ScrollTrigger, Vitest, FFmpeg (проверка движения).

**Spec:** [2026-12-23-gazna-brand-design.md](../specs/2026-12-23-gazna-brand-design.md), раздел «Дизайн сайта».

## Global Constraints

- Все файлы внутри проекта, сайт в `site/` со своим `package.json`. Файлы приложения не меняются.
- Готовые 3D-модели, сток, дизайн-скиллы и UI-шаблоны запрещены.
- Ровно 6 секций. Нет слайдов, перехвата прокрутки, меню и счётчика глав.
- Заголовки Piazzolla 800, текст Onest, файлы шрифтов на нашем сервере.
- Язык по умолчанию: узбекский латиницей, знак ʻ (U+02BB).
- Нагрузка, десктоп: 150 000 треугольников, 6 МБ 3D, 60 вызовов отрисовки. Телефон: 60 000, 2.5 МБ, 35.
- Коммиты и публикация только по команде пользователя.
- Имя, почта и данные пользователя не попадают в файлы сайта и в запросы к Codex.

## Review Focus

- Перезагрузка посреди страницы: сцена сразу стоит в кадре этой прокрутки, без пролёта с начала (задача 5).
- Поворот телефона или смена ширины через 768 px: версия меняется без двойной сцены и ошибок (задача 9).
- 3D не загрузилось или WebGL выключен: видны 6 кадров и все тексты (задача 8).
- Очень быстрая прокрутка до конца и назад: состояние равно начальному (задача 5).
- Вкладка ушла в фон и вернулась: холст рисуется, прокрутка не сбита (задача 8).

## Files

- `site/blender/sandiq_build.py`: геометрия сундука. `sandiq_materials.py`: материалы. `sandiq_render.py`: камеры и рендеры. `sandiq_export.py`: запекание и GLB.
- `site/blender/sandiq.blend`, `site/blender/renders/`: рабочий файл и рендеры.
- `site/public/models/`, `site/public/textures/`, `site/public/fonts/`, `site/public/stills/`: то, что отдаёт сайт.
- `site/src/core/`: `state.ts`, `place.ts`, `scene.ts`, `girih.ts`, `copy.ts`.
- `site/src/desktop/story.ts`, `site/src/mobile/story.ts`: движение. `desktop.css`, `mobile.css` рядом.
- `site/src/main.ts`: выбор версии. `site/preview.html`: переключатель.
- `site/tests/`: Vitest. `site/scripts/`: замеры и сборка роликов.

---

## Что изменилось по ходу (24.12.2026)

- Текстуры сделал пользователь в Gemini по моему промпту: в Codex на бесплатном тарифе нет генерации картинок.
- Орех и лён остались повторяющимися текстурами, возраст запечён масками. Полная карта дерева была бы мутной на крупном плане замка.
- Текстуры в WebP вместо KTX2: всё 3D весит 2.4 МБ. Одна модель `sandiq.glb` (46 500 треугольников) подходит и телефону.
- Точка привязки сундука (центр, замок, панель) задана в `ChestPose`, тексты секций тоже в `StoryState`.
- `girih.json` перенесён в задачу 7, где он нужен.
- Первая секция принята пользователем 24.12.2026.
- Ниша дома: `nisha_build.py`, отдельная сцена Blender, свет запечён (7 248 треугольников, одна текстура).
- 6 кадров запасного вида сняты из самой сцены сайта (`scripts/stills.mjs`), поэтому совпадают с ней точно.
- На окнах шире 1.72:1 размеры считаются от высоты (`sizingWidth`), чтобы предметы не уходили за край.
- Десктоп принят пользователем 24.12.2026.
- Мобильная ниша `nisha_tall.py`: высокая арка, полочки, под сундуком рама для слов. Свет и тень запечены, живых теней на телефоне нет. Набор 3D для телефона 1,3 МБ.
- Размеры на телефоне считаются от видимой высоты `svh` (`sizingWidthPhone`), поэтому короткие экраны 393x659 и 360x640 держат ту же композицию.
- В секции 5 на телефоне текст уходит на 9.45, чтобы телефон поднялся, а жетон упал в открытый сундук под ним. В таблице дизайна переход 5 начинался с 9.8.
- Сундук в секции 3 на телефоне 96 % вместо 100 %, чтобы не упирался в края.
- `scripts/check-phone.mjs`: касания, свайп, запасной вид, смена ширины через 768 px, `/preview`.
- Скрипты проверки: `scripts/walk.mjs` (кадры, ролик, скорость), `scripts/check.mjs` (запасной вид, лепестки, перезагрузка, размеры окна).

### Task 1: Геометрия сундука

**Files:** Create `site/blender/sandiq_build.py`, `site/blender/sandiq_render.py`

**Interfaces:**
- Produces: `build() -> dict` с числом треугольников. Предметы: `sandiq_root` (пустышка, центр низа), `body`, `lid` (ось на петлях сзади), `lock_upper` (внутри `lid`), `lock_lower` (внутри `body`), `panel_L`, `panel_R`, `girih_L`, `girih_R` (кривые), `brass_*`, `lining`. Ширина сундука 1.54 м, 1 м = 1000 px фото 02.
- Produces: `render(view: str, path: str)`, где `view` из `three_quarter, front, lock, open, top, back, side`.

- [x] Собрать корпус, крышку, полосы, уголки, замок, ножки, ручки, петли, подкладку по размерам фото 02, 05, 06, 07. Замок 0.288 м, 18.7 % ширины.
- [x] Узор: 8 лепестков вокруг восьмиконечной звезды, линии кривыми.
- [x] Проверка кодом: `lid.rotation_euler.x` от 0 до 105° не пересекает корпус; верх звезды продолжает низ через щель; ровно 8 лепестков.
- [x] Рендер 7 ракурсов, сравнение с фото рядом.

### Task 2: Материалы и текстуры

**Files:** Create `site/blender/sandiq_materials.py`, `site/public/textures/*`

**Interfaces:** Produces материалы `walnut, brass, turquoise, clay, linen, plaster`.

- [x] Codex по фото сундука делает бесшовные текстуры дерева, бирюзовой краски, льна и штукатурки 2048 px. Проверить стык, сложив текстуру 2x2.
- [x] Подключить, подогнать цвет к таблице «Образец сундука».
- [x] Рендер 7 ракурсов в Cycles. **Стоп: показать пользователю рядом с фото и получить согласие.**

### Task 3: Экспорт для браузера

**Files:** Create `site/blender/sandiq_export.py`, `site/public/models/sandiq-desktop.glb`, `sandiq-mobile.glb`, `site/src/core/girih.json`

**Interfaces:** Produces GLB с именами предметов из задачи 1; `girih.json`: `{ lines: number[][][], phone: number[][][] }`, у каждой пары линий одинаковое число точек.

- [x] Запечь нормали и тени, сжать геометрию и текстуры.
- [x] Тест `models.test.ts`: имена на месте, треугольники и вес в пределах Global Constraints, длины `lines` и `phone` совпадают.

### Task 4: Каркас сайта и тексты

**Files:** Create `site/package.json`, `site/index.html`, `site/src/core/copy.ts`, `site/public/fonts/*`

**Interfaces:** Produces `copy: Record<'uz' | 'ru', Section[]>`, `Section = { title: string; line: string; note?: string }`.

- [x] Тест: 6 секций в каждом языке; в `uz` нет прямого апострофа вместо ʻ; тексты равны таблице концепции.
- [x] Семантическая страница: 6 `<section>`, один `h1`, кнопка в секциях 1 и 6. Читается без JavaScript.

### Task 5: Шкала движения, десктоп

**Files:** Create `site/src/core/state.ts`, `site/src/core/place.ts`, `site/src/desktop/story.ts`; Test `site/tests/story.test.ts`, `place.test.ts`

**Interfaces:**
- `type Pose = { x: number; y: number; size: number; yaw: number }` (проценты экрана и градусы)
- `type StoryState = { chest: Pose; lid: number; lockSplit: number; tokens: number; girih: { pose: Pose; lift: number; fill: number; toPhone: number }; phone: Pose & { on: number }; niche: number; bg: string }`
- `createState(): StoryState`
- `buildStory(state: StoryState): gsap.core.Timeline`, длительность 14 на десктопе, 12 на телефоне
- `placeOnScreen(object: Object3D, widthMeters: number, pose: Pose, camera: PerspectiveCamera, viewport: { w: number; h: number }): void`

- [x] Тесты по таблице концепции: `time(0)` даёт сундук 64, 56, 52, −32; `time(2.6)` замок в 66, 50 и сундук 246; `time(5)` крышка 105 и сундук 66, 64, 56; `time(13)` сундук 50, 66, 40, −26 и крышка 0.
- [x] Тест обратимости: `time(14)`, затем `time(0)` даёт `createState()`.
- [x] Тест `placeOnScreen`: центр и ширина после проекции совпадают с `Pose` до 1 px.
- [x] ScrollTrigger: `scrub: true`, без `pin`, без `snap`. После перезагрузки на середине первый кадр равен `time` этой прокрутки.

### Task 6: Сцена, секции 1–3

**Files:** Create `site/src/core/scene.ts`, `site/src/desktop/desktop.css`

**Interfaces:** Produces `createScene(canvas: HTMLCanvasElement, quality: 'desktop' | 'mobile'): Promise<{ render(state: StoryState): void; resize(): void; dispose(): void; info(): { triangles: number; calls: number } }>`

- [x] Свет, сундук, замок с двумя половинами, крышка, 5 жетонов, тексты.
- [x] Кадры на прокрутке 0, 0.6, 1.9, 3.1, 4.3, 5.6: текст не перекрыт, предмет на месте. **Показать пользователю первую секцию.**

### Task 7: Секции 4–6

- [x] Узор отходит от панели, лепестки заполняются, линии складываются в телефон (`girih.json`), экран приложения с придуманной семьёй, ниша дома.
- [x] Кадры на 6.9, 8.4, 9.8, 11, 12.3, 13.5.

### Task 8: Запасной вид и устойчивость

- [x] 6 кадров из Blender вместо 3D, если нет WebGL, модель не загрузилась или включено «Уменьшение движения». `?motion=on` включает движение принудительно.
- [x] Мышь поворачивает сундук до 15°, лепесток показывает категорию и сумму. Возврат из фона рисует кадр.

### Task 9: Проверка десктопа

- [x] `site/scripts/walk.mjs`: медленно и быстро, вниз и вверх, кадры в ролик через FFmpeg, просмотр середины 5 переходов.
- [x] 95 % кадров быстрее 20 мс, пустая консоль, нет сдвига вбок.
- [x] **Стоп: согласие пользователя на десктоп.** Принят 24.12.2026.

### Task 10: Телефон 393x852

**Files:** Create `site/src/mobile/story.ts`, `site/src/mobile/mobile.css`

- [x] Тесты по мобильной таблице: `time(0)` сундук 50, 64, 96, −30; `time(2)` сундук 470; `time(4.2)` крышка 105, сундук 50, 74, 100; `time(12)` сундук 50, 40, 84.
- [x] `sticky`, `lvh`, `safe-area`, `ignoreMobileResize`, `touch-action: pan-y`. Смена ширины через 768 px вызывает `dispose()` и собирает другую версию.
- [x] Проверка касанием, 95 % кадров быстрее 33 мс при замедлении процессора в 4 раза.

### Task 11: Предпросмотр и телефон пользователя

- [x] `site/preview.html`: переключатель 1512x945 / 393x852, внутри `?motion=on`.
- [ ] Адрес в домашней сети для проверки на настоящем телефоне. **Стоп: согласие пользователя.**
