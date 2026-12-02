# API ARC

[← Зміст](README.md) · [Міграція](audit/README.md)

Публічні експорти — з `@arc/framework`. Для повних прикладів дивіться [написання коду](writing-code.md) та [архітектуру](architecture.md).

## Схеми

| API                                  | Дані / опції                     |
| ------------------------------------ | -------------------------------- |
| `s.string({ min?, max?, format? })`  | Рядок; format: uuid/email        |
| `s.uuid()`, `s.email()`              | Рядкові формати                  |
| `s.number({ min?, max?, integer? })` | Скінченне число                  |
| `s.int({ min?, max? })`              | Ціле число                       |
| `s.boolean()`                        | Boolean                          |
| `s.literal(value)`                   | Фіксований string/number/boolean |
| `s.array(item)`, `item.array()`      | Масив                            |
| `s.object(shape)`                    | Об’єкт; зайві поля заборонені    |
| `schema.optional()`                  | Значення або undefined; не null  |

`schema.parse(value, path?)`, `schema.sample()`, `schema.json`, `Infer<typeof schema>`, `ValidationError.issues` збережено. Fluent `.min()` немає. `validateSchemaMetadata` перевіряє підтриману структуру без запуску callbacks.

`generateCases(schema)` повертає `{ label, category, value, valid }[]`: sample, boundary, edge, invalid. Для number/string враховує min/max і сусідні значення, для uuid/email — характерні malformed inputs, для object/array — варіації полів/елементів. Validity визначається через parse. Генерація детермінована; random/property-based strategy ще не реалізована. Undefined не має самостійного JSON-представлення; для HTTP використовуйте object contracts.

Об’єктна схема підтримує `schema.pick(...fields)`. Аргументом може бути ім’я поля або об’єктна схема, яка задає набір імен. Типи, обмеження й необов’язковість вибраних полів визначає схема, на якій викликано `pick()`. Решту полів результат відхиляє. Властивість `schema.keys` повертає незмінний список імен полів, включно з необов’язковими. `operationContract()` зберігає виведені типи обох схем. У Workspace `CreateUser.output.pick(GetUser.input, CreateUser.input)` поєднує ідентифікацію профілю з редагованими полями. Форма підключає редаговані поля через `mutation.fieldsFor(CreateUser.input)`. Прив’язки використовують обмеження й помилки контракту мутації.

Спільний компонент полів може приймати `MutationFieldBindings<Infer<typeof FieldSchema>>`. Цей тип описує `field()` і `fieldsFor()` для полів схеми. Наприклад, компонент замовлення Workspace приймає прив’язки мутацій створення й редагування через `OrderFormInput`.

## operation

```ts
const read = operation({
  id: "items.read",
  input: s.object({ id: s.uuid() }),
  output: s.string(),
  needs: { repository },
  calls: { fallback },
  errors: {
    NOT_FOUND: { status: 404, details: s.object({ id: s.uuid() }) },
    FORBIDDEN: 403,
  },
  estimateMs: 5,
  budgetMs: 50,
  effects: ["storage.read"],
  async run({ input, repository, call, fail, signal }) {
    const value = await repository.find(input.id);
    return value ? ok(value) : fail("NOT_FOUND", { id: input.id });
  },
});
```

Обов’язкові: id/input/output/run. Needs/calls/errors типово порожні. `ctx.call(name, input)` дозволяє лише ключі declared calls і виводить child-контракти. `ctx.fail(code, details?)` виводить union errors; details обов’язкові, коли є schema. Поверніть `ok(value)` або дозволений business error. Старий глобальний `error(code, details?)` лишається для сумісності; для schema-typed details використовуйте fail. Не стирайте тип операції широкою анотацією Operation, якщо потрібні точні inferred codes.

`Result<T,E>`, `OperationResult<O,E>`, `BusinessError<E>`, `ErrorContracts`, `Fail<E>` експортуються. Runtime відхиляє `UNDECLARED_ERROR`, `INVALID_ERROR_DETAILS`, `INVALID_OUTPUT`, `INVALID_RESULT`. `Fault(code, status=500, details?)` — exception для framework/capabilities. Після abort результат не повертається як успіх.

Зарезервовані needs keys: input, signal, request, call, fail, **proto**, constructor, prototype. ID спільні між усіма node kinds.

Для спільного контракту використовуйте `operation(contract, { needs, calls, run, ...metadata })`. Схеми, помилки й ID беруться з контракту, а `run` отримує їхні типи разом із типами ресурсів. Під час компіляції ARC перевіряє, що `field` бізнес-помилки є полем вхідної схеми, а `updateFromDetails` має схему `details`.

Для HTTP можна оголосити контракт і реалізацію в одному виклику маршруту:

```ts
const createRoute = http.post("/tasks", CreateTask, {
  status: 201,
  needs: { tasks: tasksRepository },
  run: ({ input, tasks }) => ok(tasks.create(input.title)),
});

const tasks = module({ id: "tasks", routes: [createRoute] });
```

Такий запис доступний для `get`, `post`, `put`, `patch` і `delete`. Для виклику з контрактом ARC перевіряє під час створення маршруту, що кожен параметр шляху є полем вхідної схеми. Для літерального шляху цю перевірку виконує також TypeScript. ARC знаходить операцію через `routes`. Для повторного використання готової операції підходить `http.post(path, operation, { status })`.

Експериментальний `@handles(contract, { needs, effects, route })` з `@arc/framework/server` позначає публічний статичний метод. Декоратор перевіряє параметри `route.path` за вхідною схемою контракту, а для літерального шляху цю перевірку виконує також TypeScript. `handlerModule(id, Class)` збирає власні декоровані методи класу в операції та маршрути. Щоб підключити до того самого модуля маршрути, оголошені через `http`, передайте їх у `handlerModule(id, Class, { routes })`. Контекст методу можна типізувати через `HandlerContext<typeof Contract, typeof needs>`. Використовуйте компіляцію TypeScript або `tsx` для виконання коду з декораторами. [Два варіанти маршруту у Workspace](../examples/workspace/orders/server.ts)

## resource / capability

```ts
const repository = resource({
  id: "items.repository",
  scope: "application",
  instrument: ["find"],
  open: () => ({
    async find(id: string) {
      return id;
    },
  }),
  close: async (value) => {
    /* close client */
  },
});
```

`capability` є alias resource. Needs задаються так само, як у operation. Application-open отримує dependencies; request-open додатково request/signal. Scope типовий application. Close отримує початкове значення application-ресурсу, а не instrumentation proxy.

`instrument` — явний список **async methods**. TypeScript перевіряє ключі; runtime перевіряє наявність функції. ARC обгортає тільки перелічені методи у proxy, не змінюючи оригінальний об’єкт. Effect-вузол має ID `resourceId.method`; через нього проходять spans та ін’єкції. Не перелічуйте синхронний метод: boundary повертає Promise. Внутрішні `this.otherMethod()` на оригінальному об’єкті не перехоплюються автоматично. Application-method instrumentation діє всередині ARC execution, зокрема коли метод викликається з request-open; startup/поза execution не створюють request spans. Proxy наразі встановлюється тільки для application-ресурсів. `instrument` на request-ресурсі може потрапити в IR, але його методи runtime зараз не обгортає; для такого ресурсу спостерігається та ін’єктується сам `open`.

## module / application / lifecycle

```ts
const jobs = queue({
  id: "jobs",
  operation: processJob,
  concurrency: 4,
  capacity: 1000,
});
const timer = schedule({
  id: "daily-check",
  operation: check,
  everyMs: 60_000,
  input: () => ({}),
});
const feature = module({
  id: "feature",
  operations: [read],
  routes: [http.get("/items/:id", read)],
  queues: [jobs],
  schedules: [timer],
});
const app = application({
  modules: [feature],
  traceLimit: 500,
  metricsWindowMs: 60_000,
});
await app.compile();
await app.start();
```

Application/module приймають operations/resources/routes/queues/schedules; application також modules та telemetry settings. Module не створює namespace чи prefix. Транзитивні needs/calls/transport operations реєструються автоматично.

| Метод                                             | Семантика                                       |
| ------------------------------------------------- | ----------------------------------------------- |
| `compile({ overrides? })`                         | Pure compilation, IR v3, plans, analysis        |
| `start()` / `activate()`                          | Активація, idempotent concurrent Promise        |
| `execute(id,input,{request?,signal?,overrides?})` | Новий root context, тільки після start          |
| `graph()`                                         | IR та analysis; без activation                  |
| `metrics()`                                       | Незалежний accumulator                          |
| `close()`                                         | Зупинка adapters, drain, cleanup                |
| `subscribe(listener)`                             | Runtime events; повертає unsubscribe            |
| `queues.get(queueId)`                             | Активний queue runtime із enqueue/metrics/close |

`test(operation).provide(resource,value).run(input, options?)` компілює, запускає й закриває ізольований application. Підмінені гілки не відкриваються. Для низькорівневих overrides задавайте їх при compile, щоб pruning був узгоджений.

## HTTP та OpenAPI

`http.get/post/put/patch/delete(path, operation, { status? })` створюють декларацію маршруту; success status типовий 200. `handler(app)` повертає Web Request/Response-функцію. `serve(handler, { port, host?, maxBodyBytes? })` повертає Node Server. `closeServer(server)` закриває його; application закривається окремо.

HTTP input: `{ ...body, ...query, ...path }`. GET/HEAD/DELETE використовують path/query; POST/PUT/PATCH очікують JSON-об’єкт і application/json. Параметри шляху й запиту приводяться за верхньорівневою схемою: числові поля отримують числа, а булеві приймають `true` і `false`. Масиви/вкладені об’єкти query не декодуються. При повторі query-ключа лишається останній. Для заголовків використовуйте request-capability. Немає автоматичного CORS, wildcards чи optional segments.

Успішна відповідь — output, business error — Result з status контракту. Невалідний input: 400 VALIDATION_ERROR; JSON: 400 INVALID_JSON; Content-Type: 415; відсутній route: 404; невалідний output/error details або невідомий exception: 500. Fault повертає свій status; cancellation через довільний AbortSignal не має окремого стандартного HTTP-коду в цій версії.

`GET /openapi.json` та `openapi(app)` описують contracts/errors, включно з details schemas і oneOf для спільного error status. Auth-capabilities не генерують security schemes автоматично.

Node bridge: body limit 1 MiB, loopback Host allowlist; request body буферизується, response body передається потоком з backpressure. Це підтримує SSE Stand. Довільна streaming-business-operation не є контрактом operation API. Публічний Host/production ingress потребує адаптації.

## RPC, queue, schedule та client

`rpc(app, { 'public.method': operation })` повертає handler одиночних JSON-RPC 2.0 викликів. Потрібні compile/start і зареєстрована operation. Business errors: -32000; validation: -32602; unknown method: -32601. Повного batch/notification edge-case compliance немає.

Декларативні queue/schedule показано вище. Queue — in-memory, без retries/durability. Capacity обмежує pending; concurrency — активні jobs. Enqueue повертає Result або rejected Promise. Metrics: pending/running/completed/failed; completed включає resolved business errors, failed також включає їх, тому поля перетинаються. Application.close дренує всі прийняті jobs.

Schedule — interval, не cron expression. Перший запуск після інтервалу; overlapping ticks пропускаються. Input callback виконується тільки runtime. `onError` обробляє business Result/exception, callback exception публікується як schedule.error.

Legacy `queue(app, op, options)` та `schedule(app, op, options)` лишаються після start. Вони знаходять declared runtime або приєднують transport до IR, якщо operation вже скомпільована. До start користуйтеся декларативною формою. Значення id за замовчуванням: `queue:${op.id}`, `schedule:${op.id}`.

`client(app, { name: op })` — типізований локальний root-execution client. Це не frontend SDK і не заміна nested ctx.call.

## Telemetry та Stand tools

`traceContext.getStore()` повертає traceId/operation. Trace spans мають id, parentId, node, kind, start/duration ms та status. `app.traces` — bounded debug storage. `app.metrics()` не читає цей буфер.

`MetricsAccumulator(windowMs)` окремо накопичує lifetime counts/outcomes, active/peak, RPM (60 s), RPS (1 s), p50/p95/p99 за windowMs. Percentile samples зберігаються точно в часовому вікні, без ліміту кількості; великий traffic потребує майбутнього histogram/exporter. Вікно percentiles не скорочує RPM-retention.

`runLoad(runner, options)` та `findBreakingPoint(runner, options)` — [load API та обмеження](testing-and-stand.md). `matches`, `runTestSpec`, `StandTestSpec` — reusable JSON specs. `stand(app, { testFile?, hooks?, networkBaseUrl? })` повертає Web handler інструментів. Читання налаштованого testFile починається під час створення `stand(...)`; handler очікує завершення цього читання перед обробкою запитів. Відсутній файл означає порожній список, інші помилки читання/JSON не ігноруються. Довільний шлях із браузера не приймається.

## IR та compile analysis

`ArchitectureIR.version` дорівнює 3. `nodes[].kind` включає server-вузли operation/resource/http-route/queue/worker/schedule/effect та browser/shared-вузли state/derived/web-resource/action/view/binding/remote-endpoint/contract. `edges[].kind` включає DEPENDS_ON/ROUTES_TO/CALLS/CONSUMES/TRIGGERS і browser/fullstack relations DERIVES/BINDS/REMOTE_CALLS/INVALIDATES; EMITS зарезервовано. [Архітектура](architecture.md) описує актуальну модель; [IR v2 snapshot](audit/architecture-ir.json) збережений лише як історичний приклад аудиту 0.2.

`operation.plan` у IR — `{ scheduler: 'dependency-ready', resources: [{ id, dependencies }] }`, а не масив бар’єрів рівнів. `routes` збережено окремо для HTTP-інструментів. `effects` є авторськими метаданими, не списком дозволів. ID ingress формуються як `http:METHOD:/path`, worker — `worker:queueId`, effect — `resourceId.method`; ці ID також беруть участь у перевірці унікальності.

`analysis.nodes[]` містить declaredEstimateMs, compilerDerivedCriticalPathMs, estimateModel, fanOut, dependencyCount, dependents, blastRadius та budgetMs. Поточний аналіз обходить лише DEPENDS_ON/CALLS: HTTP ingress і TRIGGERS не включаються до dependents/blastRadius автоматично. Warnings: MISSING_ESTIMATE, BUDGET_EXCEEDED, REQUEST_SCOPE_REVIEW. Порушення scopes — compile error, а не warning. [Межі оцінок](architecture.md#compile-analysis).

`traceLimit` має бути цілим невід’ємним числом; 0 вимикає зберігання traces, але не метрики. `metricsWindowMs` має бути скінченним додатним числом. Поля `metrics.count` і `metrics.errors` лишилися для сумісності: count = totalCalls, errors = business_error + fault + cancelled.

## Package subpaths і browser API

`/core`: neutral contracts, schemas, graph/module/application metadata, compiler diagnostics, instrumentation protocol. `/server`: operations/resources/transports, `handles`, `handlerModule`. `/web`: state, derive, batch/flush/tick, Scope, action, webResource, binding/view/mount, `project`, webApplication. `/fullstack`: remote, remoteApi, `mutation`, `textField`, `integerField`, remoteClient, remoteCall, telemetryTransport. `remoteForm` and fullstack mutation option `invalidates` are deprecated compatibility aliases; new code uses `mutation` and `refresh`. `/fullstack/server`: internalTransport. `/fullstack/build`: buildWeb/staticWeb. `/stand`: Node Stand.

Повні сигнатури browser API та практичні приклади: [Web](web/getting-started.md), [remote](fullstack/remote-operations.md). Server `resource` і browser `webResource` мають різну semantics; fullstack imports не вводять двозначний resource alias.

| API | Коли використовувати |
| --- | --- |
| `mutation(contract, { updateFrom })` | Коли поля підтвердженої відповіді оновлюють різні запити. Ціль може використати повне значення або об’єднати його з кешем. |
| `entity.fromResponse(...targets)` | Коли поле складеної відповіді має використати спільні цілі й перевірку ревізії сутності. |
| `entity.record(query)` | Коли підтверджена відповідь має оновити завантажені деталі за ідентичністю й ревізією. |
| `query.reconcileBy(field, options?)` | Коли повний кешований список має вставити, замінити або вилучити підтверджений запис. За потреби задайте фільтр, порядок і ревізію. |
| `query.merge(combine)` | Коли запит має застосувати підтверджені дані до наявного результату, наприклад порівняти ревізії окремих записів. |
| `query(contract, { refreshOn })` | Коли зміна сигналу має перечитати активний запит і скинути кешовані варіанти його поточної області. |
| `query(contract, { refreshOnVisible: true })` | Коли запит має оновитися після повернення до вкладки. |
| `mutation(contract, { affects })` | Коли сервер має обчислити актуальний результат після запису. Запити з `cache: true` і `partition` перечитуються у захопленій області, якщо вона ще активна. |

[Наскрізний приклад оформлення кошика](fullstack/remote-operations.md#операція-з-кількома-результатами)

Читання через `refreshOn` і `refreshOnVisible` повторюється один раз після збою транспорту, HTTP 408 або 5xx у поточному контексті. Для ручного повтору викликайте `query.refresh()`.

## Browser lifecycle і binding API

| API                                                      | Поточна semantics                                                      |
| -------------------------------------------------------- | ---------------------------------------------------------------------- |
| state({id,initial,scope?})                               | callable read plus get/set/update/subscribe/dispose; explicit identity  |
| derive({id,from,compute})                                | cached callable readable, explicit reactive dependencies              |
| batch(fn), flush(), tick()                               | synchronous writes group, immediate flush, await scheduled propagation |
| binding({id,type,sources,name?,format?,handler?,input?}) | text/property/attribute/event/visible; input для action — fixed value  |
| view({id,bindings,needs?,owned?,setup})                  | setup({document,scope,bind}) повертає root Node                        |
| mount(view,target,{telemetry?})                          | standalone mount, instance.unmount()/dispose()                         |
| webApplication({nodes,telemetry?})                       | compile/start/mount/dispose; needs не робить auto DOM mount            |
| Scope.add(cleanup), Scope.own(node)                      | explicit cleanup ownership; reverse disposal                           |

[Frontend API у прикладах](web/README.md), [actions/resources](web/actions-and-resources.md), [remote union](fullstack/remote-operations.md), [lifecycle](web/lifecycle.md). Не покладайтеся на auto dependency tracking JS bodies чи automatic per-instance node cloning.
