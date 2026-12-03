# ARC Workspace — fullstack-приклад

ARC Workspace — приклад застосунку для роботи з користувачами, замовленнями й кошиком. Він показує, як доменні операції поєднують спільні контракти, серверну логіку, репозиторії та інтерфейс. Оформлення кошика демонструє, як одна відповідь оновлює кілька запитів.

## Запуск

```sh
npm install
npm run dev:workspace
```

Application і internal transport: http://localhost:3000; Stand: http://localhost:3100. Якщо порти зайняті: `PORT=4323 STAND_PORT=4324 npm run dev:workspace`.

```sh
npm run build        # framework ESM, application ESM і .arc/web browser assets
npm run build:app    # лише browser assets Workspace
npm run graph       # єдиний server/browser/shared IR, без activation
npm test
```

`npm run dev:web-counter` і `npm run dev:fullstack-tasks` запускають окремі навчальні приклади Counter та Tasks. Dev CLI збирає bundle на старті, без автоматичного watch/HMR: після змін перезапустіть команду.

## Що можна зробити

1. Переглянути користувачів і знайти їх за ім’ям/email.
2. Створити користувача. Дублікат email показує business error; новий користувач автоматично стає активним.
3. Вибрати користувача зі списку.
4. Відредагувати ім’я чи email вибраного користувача. Зайнятий email повертає типізовану бізнес-помилку.
5. Створити для нього замовлення з назвою товару й кількістю 1–100. Ціна демонстраційна: 25 ₴ за одиницю.
6. Переглянути історію, кількість і суму замовлень; фільтрувати таблицю за назвою товару та статусом. Підсумки рахують усі замовлення, незалежно від фільтрів. Перемикання користувача завантажує його замовлення; попередня projection приховується одразу.
7. Скасувати замовлення з історії або сторінки деталей. Сервер перевіряє власника й поточний статус. Після успіху список і деталі показують «Скасовано», а товари з оформленого кошика повертаються в залишки.
8. Відкрити деталі звичайного активного замовлення, змінити товар або кількість і зберегти. Під час збереження кнопка показує стан дії, а запит деталей одразу приймає відповідь `UpdateOrder`.
9. Вибрати користувача, відкрити «Кошик», додати товари й оформити замовлення. Сторінка показує залишки та кількості в кошику. Після оформлення можна відкрити замовлення з усіма позиціями й переглянути оновлений залишок на екрані замовлень.

Початковий користувач — Demo User. Repositories in-memory: перезапуск server скидає зміни. Вибір користувача — демонстраційна авторизація Bearer UUID, яку вже використовував backend; login/password та production identity не реалізовані.

## Як працює оформлення

Кошик і замовлення належать вибраному користувачу, а залишки спільні. Сховище в пам’яті в одному синхронному кроці перевіряє ревізію кошика й наявність усіх позицій, створює замовлення, списує залишки та очищає кошик. За нестачі товару інтерфейс показує проблемні позиції й зберігає кількості. Скасування в одному кроці оновлює замовлення й повертає товари на склад. Повторне скасування повертає збережений результат. Повтор оформлення з тим самим ідентифікатором спроби повертає те саме замовлення та враховує його підтверджене скасування, якщо воно вже відбулося.

Клієнт зіставляє поля `order`, `cart` і `stock` з цілями в `updateFrom`. Оформлення й скасування використовують спільну ціль для замовлення через `fromResponse`. Для кошика й залишків `query.merge()` застосовує новіші ревізії. Кошик, список замовлень і сторінка деталей використовують той самий запит залишків. [Контракти](../examples/workspace/cart/contracts.ts) · [Оголошення клієнта](../examples/workspace/cart/client.ts) · [Дорожня карта 0.12](roadmap-0.12.md)

## Відновлення читання

Історія замовлень, деталі й залишки перечитуються після сигналу про зміну або повернення до вкладки. Якщо обидві спроби після тимчасового збою вичерпано, відповідний екран показує помилку та кнопку повтору. Кнопка перечитує поточний запит. Для історії це активний список або серверна сторінка. [Правила повтору](fullstack/remote-operations.md#оновлення-після-зовнішньої-зміни)

Деталі залишаються видимими після тимчасового збою, якщо замовлення вже було завантажено. Відповідь `ORDER_NOT_FOUND` приховує деталі та дії й показує повідомлення про недоступність. Подальший тимчасовий збій дозволяє повторити читання, а деталі повертаються після успішної відповіді. [Сторінка деталей](../examples/workspace/pages/orders/%5Bid%5D.tsx) · [Браузерний сценарій](../tests/workspace-parity/workspace.spec.mjs)

Режим `/orders?updates=server` оновлює відкриту вкладку за серверними лічильниками та призупиняє їх читання, коли вкладку приховано. [Порівняння режимів у 0.15](roadmap-0.15.md)

## Структура та graph

- `examples/workspace/app.ts` — composition users/orders, health route, Workspace web entry, createApp factory.
- `examples/workspace/users/contracts.ts`, `examples/workspace/orders/contracts.ts` — спільні схеми й контракти операцій для сервера та браузера. Схеми входу `CreateUser.input` і `CreateOrder.input` задають редаговані поля, які повторно використовують форми й контракти оновлення.
- `examples/workspace/users/server.ts`, `examples/workspace/orders/server.ts` — існуючі серверні сховища, операції та REST-маршрути.
- `examples/workspace/auth.ts` — визначення користувача в межах HTTP-запиту.
- `examples/workspace/user-selection.ts` — спільний браузерний стан вибору та дані користувача.
- `examples/workspace/users/page.tsx` — пошук, вибір, створення та редагування користувачів через `mutation`.
- `examples/workspace/orders/page.tsx` — список замовлень через `query`, форма через `mutation` і підсумки для вибраного користувача.
- `examples/workspace/cart/repository.ts` і `examples/workspace/cart/page.tsx` — збереження й оформлення кошика та екран `/cart`. Компонент `stock-availability.tsx` показує спільний залишок на екрані замовлень.
- `examples/workspace/pages/layout.tsx` і `styles.ts` — спільна оболонка, меню та стилі. `pages/index.tsx` описує вміст огляду.
- `examples/workspace/pages/orders/[id].tsx` читає `GetOrder` за параметром маршруту й редагує замовлення через `UpdateOrder`.
- `app.ts` підключає `web: "./pages"`. Файли каталогу задають огляд на `/`, список на `/orders` і деталі на `/orders/:id`. За прямим посиланням операція `GetOrder` показує замовлення лише вибраному власнику.
- `examples/workspace/ui.ts` — допоміжні функції для input bindings, форматування сум і повідомлень про помилки.

```text
Форма створення користувача (onSubmit)
  → users.create.submit [action]
    → users.create.submit.remote → users.create [server] → users.repository
    UPDATES → users.list.query → users.list [server]
workspace.selected-user
  → orders.list.query → orders.list [server] → auth.currentUser / orders.repository
orders.create.submit.fields.product / orders.create.submit.fields.quantity
  → orders.create.submit → orders.create.submit.remote → orders.create [server]
    UPDATES → orders.list.query
users.update.submit → users.update.submit.remote → users.update [server]
  UPDATES → users.list.query
page:pages/orders/[id] → page:pages/orders/[id].orders.update.submit → …submit.remote → orders.update [server]
  UPDATES → page:pages/orders/[id].orders.get.query + orders.list.query
page:pages/orders/[id] → page:pages/orders/[id].orders.cancel.submit → …submit.remote → orders.cancel [server]
  UPDATES → page:pages/orders/[id].orders.get.query + orders.list.query
orders.list.query → orders.list.query.data → orders.list.query.select.visible → DOM bindings підсумку
cart.checkout.submit → cart.checkout.submit.remote → cart.checkout → orders.repository.checkout
  UPDATES → cart.get.query + stock.list.query + запити історії замовлень
```

Після створення профілю ARC додає підтверджений запис до завантаженого списку. Якщо перше читання ще триває, ARC застосовує вставку до його результату або один раз повторює читання після помилки.

Запити замовлень використовують заголовок `Authorization` поточного користувача. `query` бере ID користувача як ключ. Після перемикання запит відкидає запізнілі відповіді попереднього ключа. При поверненні до вже відкритого користувача ARC показує його кешований список і оновлює його у фоні.

ARC створює вузли прив’язок із TSX до монтування. `each` у таблиці замовлень і JSX-список із `map` та `key` на сторінці користувачів зберігають DOM незмінених рядків. Браузерні перевірки форми доповнює перевірка за контрактом операції.

Browser bundle містить shared contracts та UI, але не repositories, Node crypto чи request auth implementation. Compile перевіряє remote exposure і contract compatibility. REST `/users`, `/orders`, `/health` збережені; `/` тепер application UI. Browser telemetry й server traces видно в одному Stand graph.

## Перевірка

`tests/workspace.test.ts` збирає browser bundle Workspace та виконує його в isolated VM/Linkedom із real HTTP transport. Перевіряє створення користувача й замовлення, суму, duplicate email, escaping, пошук, identity switching, trace continuity, disposal та відсутність server implementation у browser manifest. Це integration coverage, не візуальна перевірка в реальному браузері.

## Як змінювати frontend

Почніть із покрокового посібника про frontend. [Як писати frontend](web/writing-frontend.md) · [Форми й події](web/forms-and-events.md) · [Життєвий цикл](web/lifecycle.md) · [Тести](web/testing.md)

Для нової операції оголосіть спільний контракт із `expose: { web: true }` і реалізуйте його на сервері. Для читання використайте `query`, для запису прив’яжіть `mutation` до `onSubmit`. Виберіть `update` для підтвердженого запису, `updateFrom` для окремих полів відповіді або `affects` для повторного читання в захопленій області кешу. Полям, потрібним лише під час надсилання, достатньо HTML-атрибута `name`. [Приклади оновлення запитів](fullstack/remote-operations.md#операція-з-кількома-результатами)

Для форми редагування на detail-сторінці передайте `update: order.replace()` у `mutation`: успішна відповідь замінить поточні дані запиту без додаткового GET. Якщо форма міститься в умовній JSX-гілці, action усе одно залишається в графі до завантаження даних.

Стилі застосунку лежать у `examples/workspace/styles.ts`. Навігація Workspace використовує посилання на секції сторінки.
