import { expect, test } from "@playwright/test";

const demo = "00000000-0000-4000-8000-000000000001";
const isReact = (info) => info.project.name === "react";
const userRow = (page, name) =>
  page.getByRole("button", { name: new RegExp(name) });
const createUserForm = (page) => page.locator("#users form").first();
const editUserForm = (page) => page.locator("#users form").nth(1);
const history = (page) => page.getByRole("table");
const orderRow = (page, product) =>
  history(page).getByRole("row").filter({ hasText: product });
const createOrderForm = (page) => page.locator("form.order-form").first();
const orderDetail = (page) =>
  page.getByRole("region", { name: "Замовлення", exact: true });
const orderPath = (info, suffix = "") =>
  (isReact(info) ? "/api/orders" : "/orders") + suffix;

function auth(owner) {
  return { authorization: `Bearer ${owner}`, accept: "application/json" };
}

async function fixture(request, info, prefix, products) {
  const created = await request.post(isReact(info) ? "/api/users" : "/users", {
    data: {
      name: `${prefix} User`,
      email: `${prefix.toLowerCase()}@example.com`,
    },
  });
  expect(created.status()).toBe(201);
  const user = await created.json();
  const rows = [];
  for (const [product, quantity] of products) {
    const response = await request.post(orderPath(info), {
      data: { product, quantity },
      headers: auth(user.id),
    });
    expect(response.status()).toBe(201);
    rows.push(await response.json());
  }
  return { user, rows };
}

function transport(info, operation) {
  if (!isReact(info)) return `/_arc/call/${operation}`;
  if (operation === "users.create" || operation === "users.list") return "/api/users";
  if (operation === "orders.cancel") return "/api/orders/cancel";
  return "/api/orders";
}

async function hold(page, pathname, matches, { delayResponse = false } = {}) {
  let arrived;
  let unblock;
  const request = new Promise((resolve) => {
    arrived = resolve;
  });
  const released = new Promise((resolve) => {
    unblock = resolve;
  });
  const urlMatches = (url) => url.pathname === pathname;
  const delayed = [];
  const handler = (route) => {
    if (!matches(route.request())) return route.fallback();
    const complete = async () => {
      const response = delayResponse ? await route.fetch() : undefined;
      arrived(route.request());
      await released;
      const delivery = response
        ? route.fulfill({ response })
        : route.continue();
      await delivery.catch(() => {});
    };
    const pending = complete();
    delayed.push(pending);
    return pending;
  };
  await page.route(urlMatches, handler);
  return {
    request,
    get count() {
      return delayed.length;
    },
    async release() {
      unblock();
      await Promise.all(delayed);
      await page.unroute(urlMatches, handler);
    },
  };
}

async function fillProfile(form, name, email) {
  await form.locator('[name="name"]').fill(name);
  await form.locator('[name="email"]').fill(email);
}

test("NAV-01 BUILD-01 · browser navigation and built assets", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Робочий простір" });
  await expect(nav.getByRole("link", { name: "Огляд" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await nav.getByRole("link", { name: "Замовлення" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(nav.getByRole("link", { name: "Замовлення" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/orders$/);
  const id = "00000000-0000-4000-8000-000000000099";
  expect((await page.goto(`/orders/${id}`)).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Деталі замовлення" }),
  ).toBeVisible();
  await expect(orderDetail(page).getByRole("alert")).toContainText(
    "недоступне",
  );
  expect(
    (
      await request.get("/missing-page", { headers: { accept: "text/html" } })
    ).status(),
  ).toBe(404);
  const src = await page.locator("script[src]").first().getAttribute("src");
  expect(new URL(src, page.url()).origin).toBe(new URL(page.url()).origin);
  const asset = await request.get(src);
  expect(asset.ok()).toBeTruthy();
  expect(await asset.text()).not.toMatch(
    /node:http|node:fs|randomUUID as|auth\.currentUser/,
  );
});

test("USR-01–03 · search, create, select and edit a profile", async ({
  page,
}, info) => {
  await page.goto("/");
  const demoRow = userRow(page, "Demo User");
  await expect(demoRow).toHaveAttribute("aria-pressed", "true");
  const create = createUserForm(page);
  await fillProfile(create, "X", "bad-email");
  await create.getByRole("button", { name: /Додати користувача/ }).click();
  await expect(create.locator('[name="name"]')).toHaveValue("X");
  await expect(create.locator('[name="email"]')).toHaveValue("bad-email");
  if (isReact(info)) {
    await expect(create.locator('[name="email"]')).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  } else {
    expect(
      await create
        .locator('[name="email"]')
        .evaluate((input) => input.validity.typeMismatch),
    ).toBe(true);
  }

  await fillProfile(create, "Olena Parity", "olena.parity@example.com");
  const list = transport(info, "users.list");
  const readMethod = isReact(info) ? "GET" : "POST";
  const reads = [];
  const countRead = (request) => {
    if (request.method() === readMethod && new URL(request.url()).pathname === list)
      reads.push(request);
  };
  page.on("request", countRead);
  const pending = await hold(
    page,
    transport(info, "users.create"),
    (request) => request.method() === "POST",
  );
  try {
    await create.getByRole("button", { name: /Додати користувача/ }).click();
    await expect(
      create.getByRole("button", { name: /Додаємо/ }),
    ).toBeDisabled();
  } finally {
    await pending.release();
  }
  const olena = userRow(page, "Olena Parity");
  await expect(olena).toHaveAttribute("aria-pressed", "true");
  await expect(create.locator('[name="name"]')).toHaveValue("");
  page.off("request", countRead);
  expect(reads).toHaveLength(isReact(info) ? 1 : 0);
  const search = page.locator('#users input[type="search"]');
  for (const term of ["OLENA", "olena.parity@example.com"]) {
    await search.fill(term);
    await expect(olena).toBeVisible();
    await expect(demoRow).toHaveCount(0);
  }
  await search.fill("");
  await demoRow.click();
  await expect(demoRow).toHaveAttribute("aria-pressed", "true");
  await olena.click();

  const edit = editUserForm(page);
  await fillProfile(edit, "Olena Updated", "olena.updated@example.com");
  const save = edit.getByRole("button", { name: "Зберегти користувача" });
  reads.length = 0;
  page.on("request", countRead);
  if (isReact(info)) {
    await save.click();
    await expect(userRow(page, "Olena Updated")).toHaveAttribute("aria-pressed", "true");
  } else {
    await expect(edit.locator('[name="id"]')).toHaveCount(0);
    const saving = await hold(page, transport(info, "users.update"), () => true);
    try {
      await save.click();
      const update = await saving.request;
      expect(update.postDataJSON()).toEqual({
        id: await olena.getAttribute("data-user"),
        name: "Olena Updated",
        email: "olena.updated@example.com",
      });
      await expect(edit.getByRole("button", { name: "Зберігаємо…" })).toBeDisabled();
      await demoRow.click();
      await expect(edit.locator('[name="name"]')).toHaveValue("Demo User");
    } finally {
      await saving.release();
    }
    await expect(userRow(page, "Olena Updated")).toBeVisible();
    await expect(demoRow).toHaveAttribute("aria-pressed", "true");
    await expect(edit.locator('[name="email"]')).toHaveValue("demo@example.com");
    await userRow(page, "Olena Updated").click();
  }
  await expect(userRow(page, "Olena Updated")).toContainText(
    "olena.updated@example.com",
  );
  page.off("request", countRead);
  expect(reads).toHaveLength(0);
  await fillProfile(edit, "Olena Updated", "demo@example.com");
  await edit.getByRole("button", { name: "Зберегти користувача" }).click();
  await expect(
    edit.getByRole("alert").filter({ hasText: "вже існує" }),
  ).toBeVisible();
  await expect(edit.locator('[name="email"]')).toHaveValue("demo@example.com");
  await expect(edit.locator('[name="email"]')).toHaveAttribute("aria-invalid", "true");
  await expect(edit.locator('[name="name"]')).toHaveAttribute("aria-invalid", "false");
  await expect(userRow(page, "Olena Updated")).toContainText(
    "olena.updated@example.com",
  );
  await fillProfile(create, "Duplicate User", "demo@example.com");
  await create.getByRole("button", { name: /Додати користувача/ }).click();
  await expect(
    page.locator("#users").getByRole("alert").filter({ hasText: "вже існує" }),
  ).toHaveCount(2);
  await expect(create.locator('[name="email"]')).toHaveAttribute("aria-invalid", "true");
  await expect(create.locator('[name="name"]')).toHaveAttribute("aria-invalid", "false");
  await expect(create.locator('[name="name"]')).toHaveValue("Duplicate User");
});

test("ARC includes the clicked submit button in the mutation input", async ({ page }, info) => {
  test.skip(isReact(info), "ARC named-field form binding");
  await page.goto("/");
  await expect(userRow(page, "Demo User")).toBeVisible();

  async function addNamedButtons(form, [first, second]) {
    await form.evaluate((element, names) => {
      element.querySelector('input[name="name"]').disabled = true;
      for (const name of names) {
        const button = document.createElement("button");
        button.type = "submit";
        button.name = "name";
        button.value = name;
        button.textContent = name;
        element.append(button);
      }
    }, [first, second]);
  }

  const create = createUserForm(page);
  await create.locator('[name="email"]').fill("submitter.parity@example.com");
  await addNamedButtons(create, ["Unused Choice", "Submitter Created"]);
  await create.getByRole("button", { name: "Submitter Created" }).click();
  await expect(userRow(page, "Submitter Created").and(page.locator("[data-user]")))
    .toHaveAttribute("aria-pressed", "true");

  const edit = editUserForm(page);
  await addNamedButtons(edit, ["Unused Edit", "Submitter Updated"]);
  await edit.getByRole("button", { name: "Submitter Updated" }).click();
  const updated = userRow(page, "Submitter Updated").and(page.locator("[data-user]"));
  await expect(updated).toHaveAttribute("aria-pressed", "true");
  await expect(updated).toContainText("submitter.parity@example.com");
});

test("ORD-01–03 · form, filters, totals and a delayed owner query", async ({
  page,
  request,
}, info) => {
  const { user, rows } = await fixture(request, info, "History", [
    ["Блокнот А5", 3],
    ["Папір", 1],
  ]);
  const cancel = await request.post(orderPath(info, "/cancel"), {
    data: { id: rows[1].id },
    headers: auth(user.id),
  });
  expect(cancel.ok()).toBeTruthy();
  await page.goto("/orders");
  await expect(page.getByText("Тут з’являться замовлення")).toBeVisible();
  await userRow(page, user.name).click();
  await expect(orderRow(page, "Блокнот А5")).toBeVisible();
  const form = createOrderForm(page);
  if (!isReact(info)) {
    const quantity = form.locator('[name="quantity"]');
    await expect(quantity).toHaveAttribute("type", "number");
    await expect(quantity).toHaveAttribute("min", "1");
    await expect(quantity).toHaveAttribute("max", "100");
    await expect(quantity).toHaveAttribute("step", "1");
    await expect(form.locator('[name="product"]')).toHaveAttribute("maxlength", "100");
    await quantity.evaluate((input) => input.form.reset());
    await expect(quantity).toHaveValue("1");
    await quantity.fill("2");
    await quantity.evaluate((input) => {
      input.form.addEventListener("reset", (event) => event.preventDefault(), { once: true });
      input.form.reset();
    });
    await expect(quantity).toHaveValue("2");
    await expect(page.locator("[data-preview]")).toContainText("50");
    await quantity.evaluate((input) => input.form.reset());
    await expect(quantity).toHaveValue("1");
    await expect(page.locator("[data-preview]")).toContainText("25");
  }
  await form.locator('[name="quantity"]').fill("101");
  await form.getByRole("button", { name: /Створити/ }).click();
  await expect(form.locator('[name="quantity"]')).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(form.locator('[name="product"]')).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await form.locator('[name="product"]').fill("ARC Блокнот");
  await form.locator('[name="quantity"]').fill("2");
  await form.getByRole("button", { name: /Створити/ }).click();
  await expect(orderRow(page, "ARC Блокнот")).toContainText(/50\s*(?:₴|грн)/);
  await expect(form.locator('[name="product"]')).toHaveValue("");
  await expect(form.locator('[name="quantity"]')).toHaveValue("1");

  const search = page.getByPlaceholder("Назва товару");
  const status = page.getByLabel("Статус");
  await search.fill("БЛОКНОТ");
  await expect(history(page).locator("tbody tr")).toHaveCount(2);
  await status.selectOption("cancelled");
  await expect(page.getByText("Замовлень не знайдено")).toBeVisible();
  await search.fill("");
  await expect(history(page).locator("tbody tr")).toHaveCount(1);
  await expect(orderRow(page, "Папір")).toBeVisible();
  await expect(page.locator(".summary-grid")).toContainText("03");
  await expect(page.locator(".summary-grid")).toContainText("150");
  await status.selectOption("all");

  await userRow(page, "Demo User").click();
  await expect(orderRow(page, "Блокнот А5")).toHaveCount(0);
  const delayed = await hold(
    page,
    transport(info, "orders.list"),
    (req) => req.headers().authorization === `Bearer ${user.id}`,
    { delayResponse: true },
  );
  try {
    await userRow(page, user.name).click();
    await expect(orderRow(page, "Блокнот А5")).toBeVisible();
    await delayed.request;
    await userRow(page, "Demo User").click();
    await expect(orderRow(page, "Блокнот А5")).toHaveCount(0);
  } finally {
    await delayed.release();
  }
  await expect(page.getByText("Тут з’являться замовлення")).toBeVisible();
  await expect(orderRow(page, "Блокнот А5")).toHaveCount(0);
});

test("ARC filters orders on the server within the authenticated owner", async ({ request }, info) => {
  test.skip(isReact(info));
  const { user, rows: [active, cancelled] } = await fixture(request, info, "Filtered", [
    ["Active notebook", 1],
    ["Cancelled notebook", 2],
  ]);
  const cancellation = await request.post(orderPath(info, "/cancel"), {
    headers: auth(user.id),
    data: { id: cancelled.id },
  });
  expect(cancellation.ok()).toBeTruthy();
  const saved = { ...cancelled, cancelled: true, revision: cancelled.revision + 1 };

  for (const [query, expected] of [
    ["", [active, saved]],
    ["?cancelled=false", [active]],
    ["?cancelled=true", [saved]],
  ]) {
    const response = await request.get(orderPath(info, query), { headers: auth(user.id) });
    expect(response.ok()).toBeTruthy();
    expect(await response.json()).toEqual(expected);
  }
  const otherOwner = await request.get(orderPath(info, "?cancelled=true"), { headers: auth(demo) });
  expect(otherOwner.ok()).toBeTruthy();
  expect(await otherOwner.json()).not.toContainEqual(saved);
});

test("ARC reconciles cached status lists during a late cancellation and an older read", async ({
  page,
  request,
}, info) => {
  test.skip(isReact(info));
  const product = "Cached notebook";
  const { user, rows: [order] } = await fixture(request, info, "Cached", [[product, 2]]);
  await page.goto("/orders");
  await userRow(page, user.name).click();
  const status = page.getByLabel("Статус");
  const row = orderRow(page, product);
  await status.selectOption("cancelled");
  await expect(page.getByText("Замовлень не знайдено")).toBeVisible();
  await status.selectOption("created");
  await expect(row).toBeVisible();

  const cancel = await hold(page, transport(info, "orders.cancel"),
    (req) => req.postDataJSON()?.id === order.id);
  const list = transport(info, "orders.list");
  const readingCancelled = await hold(page, list, (req) =>
    req.headers().authorization === `Bearer ${user.id}` && req.postDataJSON()?.cancelled === true,
  { delayResponse: true });
  try {
    await row.getByRole("button", { name: "Скасувати" }).click();
    await cancel.request;
    await status.selectOption("cancelled");
    await readingCancelled.request;
    await expect(row).toHaveCount(0);

    await cancel.release();
    await expect(row).toContainText("Скасовано");
    expect(readingCancelled.count).toBe(1);

    await readingCancelled.release();
    await expect(history(page).locator("tbody")).toHaveAttribute("aria-busy", "false");
    await expect(row).toContainText("Скасовано");
  } finally {
    await cancel.release();
    await readingCancelled.release();
  }
  await status.selectOption("created");
  await expect(row).toHaveCount(0);
  await status.selectOption("cancelled");
  await row.getByRole("link", { name: product }).click();
  await expect(orderDetail(page)).toContainText("Скасовано");
});

test("ARC applies a late cancellation conflict to the original owner's filtered cache", async ({
  page,
  request,
}, info) => {
  test.skip(isReact(info));
  const product = "Conflicting notebook";
  const { user, rows: [order] } = await fixture(request, info, "FilteredConflict", [[product, 1]]);
  await page.goto("/orders");
  await userRow(page, user.name).click();
  const status = page.getByLabel("Статус");
  const row = orderRow(page, product);
  await status.selectOption("cancelled");
  await expect(page.getByText("Замовлень не знайдено")).toBeVisible();
  await status.selectOption("created");
  await expect(row).toBeVisible();
  const external = await request.post(orderPath(info, "/cancel"), {
    headers: auth(user.id),
    data: { id: order.id },
  });
  expect(external.ok()).toBeTruthy();

  const cancelPath = transport(info, "orders.cancel");
  const cancel = await hold(page, cancelPath, (req) => req.postDataJSON()?.id === order.id);
  const originalList = await hold(page, transport(info, "orders.list"), (req) =>
    req.headers().authorization === `Bearer ${user.id}` && req.postDataJSON()?.cancelled === true,
  );
  try {
    await row.getByRole("button", { name: "Скасувати" }).click();
    await cancel.request;
    await userRow(page, "Demo User").click();
    await status.selectOption("cancelled");
    const conflict = page.waitForResponse((response) =>
      new URL(response.url()).pathname === cancelPath && response.status() === 409);
    await cancel.release();
    await conflict;
    await expect(row).toHaveCount(0);

    await userRow(page, user.name).click();
    await originalList.request;
    await expect(row).toContainText("Скасовано");
  } finally {
    await cancel.release();
    await originalList.release();
  }
});

test("ARC keeps a newer cancellation when an older edit arrives last", async ({ page, request }, info) => {
  test.skip(isReact(info));
  const product = "Edited before cancellation";
  const { user, rows: [order] } = await fixture(request, info, "ReversedWrites", [["Original notebook", 1]]);
  await page.goto("/orders");
  await userRow(page, user.name).click();
  await page.getByLabel("Статус").selectOption("created");
  await orderRow(page, order.product).getByRole("link", { name: order.product }).click();
  const edit = page.locator("[data-edit-order]");
  await edit.locator('[name="product"]').fill(product);

  const editPath = transport(info, "orders.update");
  const olderEdit = await hold(page, editPath, (req) => req.postDataJSON()?.id === order.id,
    { delayResponse: true });
  try {
    await edit.getByRole("button", { name: "Зберегти зміни" }).click();
    const pendingEdit = await olderEdit.request;
    await orderDetail(page).getByRole("button", { name: "Скасувати замовлення" }).click();
    await expect(orderDetail(page)).toContainText("Скасовано");
    await expect(orderDetail(page)).toContainText(product);
    const traced = page.waitForResponse((response) => {
      const request = response.request();
      return new URL(request.url()).pathname === "/_arc/telemetry" &&
        request.postDataJSON()?.events?.some((event) =>
          event.traceId === pendingEdit.headers()["x-arc-trace-id"] &&
          event.type === "action.update" &&
          event.data?.reason === "stale_revision" &&
          event.data.revision === order.revision + 1 &&
          event.data.confirmedRevision === order.revision + 2);
    });
    await olderEdit.release();
    expect((await traced).ok()).toBeTruthy();
    await expect(orderDetail(page)).toContainText("Скасовано");
    await expect(edit).toHaveCount(0);
  } finally {
    await olderEdit.release();
  }
  await page.getByRole("link", { name: "← Усі замовлення" }).click();
  await expect(orderRow(page, product)).toHaveCount(0);
  await page.getByLabel("Статус").selectOption("cancelled");
  await expect(orderRow(page, product)).toContainText("Скасовано");
  const saved = await request.get(orderPath(info, `/${order.id}`), { headers: auth(user.id) });
  expect(saved.ok()).toBeTruthy();
  expect(await saved.json()).toMatchObject({
    product,
    cancelled: true,
    revision: order.revision + 2,
  });
});

test("ARC refills a server page after an order leaves the active filter", async ({ page, request }, info) => {
  test.skip(isReact(info));
  const { user, rows } = await fixture(request, info, "PageRefill",
    Array.from({ length: 7 }, (_, index) => [`Paged notebook ${index + 1}`, 1]));
  const [removed, , , , , replacement, last] = rows.sort((left, right) => left.id.localeCompare(right.id));
  const pageRequest = await request.get(
    orderPath(info, "/history/page?cancelled=false&product=&offset=5&limit=5"),
    { headers: auth(user.id) },
  );
  expect(pageRequest.ok()).toBeTruthy();
  expect(await pageRequest.json()).toEqual({
    rows: [replacement, last],
    hasNext: false,
    summary: { count: 7, total: 175 },
  });
  await page.goto("/orders");
  await page.getByRole("checkbox", { name: "Показувати по 5 замовлень" }).check();
  await page.getByLabel("Статус").selectOption("created");
  const listPath = transport(info, "orders.list");
  const pagePath = transport(info, "orders.listPage");
  const fullReads = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === listPath && req.headers().authorization === `Bearer ${user.id}`)
      fullReads.push(req);
  });
  await userRow(page, user.name).click();
  const previous = page.getByRole("button", { name: "Попередня" });
  const next = page.getByRole("button", { name: "Наступна" });
  const tableRows = history(page).locator("tbody tr");
  await expect(tableRows).toHaveCount(5);
  await next.click();
  await expect(tableRows).toHaveCount(2);
  await expect(orderRow(page, replacement.product)).toBeVisible();
  await previous.click();
  await expect(tableRows).toHaveCount(5);
  await expect(history(page).locator("tbody")).toHaveAttribute("aria-busy", "false");

  const reads = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === pagePath) reads.push(req.postDataJSON());
  });
  await orderRow(page, removed.product).getByRole("button", { name: "Скасувати" }).click();
  await expect(orderRow(page, replacement.product)).toBeVisible();
  await expect(orderRow(page, removed.product)).toHaveCount(0);
  await expect(tableRows).toHaveCount(5);
  expect(reads).toEqual([{ cancelled: false, product: "", offset: 0, limit: 5 }]);

  const backPage = await hold(page, pagePath, (req) => req.postDataJSON()?.offset === 5);
  try {
    await next.click();
    await backPage.request;
    await expect(tableRows).toHaveCount(0);
  } finally {
    await backPage.release();
  }
  await expect(tableRows).toHaveCount(1);
  await expect(orderRow(page, last.product)).toBeVisible();
  await expect(page.locator(".summary-grid")).toContainText("07");
  expect(fullReads).toHaveLength(0);

  await page.getByPlaceholder("Назва товару").fill(last.product);
  await expect(page.getByText("Сторінка 1")).toBeVisible();
  await expect(tableRows).toHaveCount(1);
  await expect(orderRow(page, last.product)).toBeVisible();
  expect(reads.at(-1)).toMatchObject({ product: last.product.toLowerCase(), offset: 0 });
});

test("ARC applies confirmed checkout changes without rereading cart or stock", async ({
  page,
  request,
}, info) => {
  test.skip(isReact(info));
  const { user } = await fixture(request, info, "Checkout", []);
  const saved = await request.put("/cart", {
    headers: auth(user.id),
    data: { revision: 0, lines: [{ sku: "notebook", quantity: 9 }, { sku: "paper", quantity: 2 }] },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto("/cart");
  await userRow(page, user.name).click();
  const cart = page.getByRole("region", { name: "Оформлення кошика" });
  const notebook = cart.getByRole("listitem").filter({ hasText: "Блокнот А5" });
  const paper = cart.getByRole("listitem").filter({ hasText: "Папір А4" });
  const checkout = cart.getByRole("button", { name: "Оформити замовлення" });
  await expect(notebook).toContainText("Доступно 8 · У кошику 9");
  await checkout.click();
  await expect(cart.getByRole("alert").filter({ hasText: "Блокнот А5: доступно 8" })).toBeVisible();
  await expect(notebook).toContainText("Доступно 8 · У кошику 9");
  await notebook.getByRole("button", { name: "Зменшити" }).click();
  await expect(notebook).toContainText("У кошику 8");

  const reads = [];
  const telemetry = [];
  const relatedReads = new Set(["cart.get", "stock.list", "orders.list", "orders.listPage"]
    .map((operation) => transport(info, operation)));
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (relatedReads.has(path)) reads.push(path);
    if (path === "/_arc/telemetry") telemetry.push(...req.postDataJSON().events);
  });
  const submission = page.waitForRequest((req) =>
    new URL(req.url()).pathname === transport(info, "cart.checkout"));
  await checkout.click();
  await expect(notebook).toContainText("Доступно 0 · У кошику 0");
  await expect(paper).toContainText("Доступно 10 · У кошику 0");
  expect(reads).toEqual([]);
  const trace = (await submission).headers()["x-arc-trace-id"];
  await expect.poll(() => telemetry
    .filter((event) => event.traceId === trace && event.type === "resource.updated")
    .map((event) => event.node)
    .filter((node) => node === "cart.get.query" || node === "stock.list.query")
    .sort()).toEqual(["cart.get.query", "stock.list.query"]);
  await cart.getByRole("link", { name: "Відкрити оформлене замовлення" }).click();
  await expect(orderDetail(page)).toContainText("Блокнот А5 · 8");
  await expect(orderDetail(page)).toContainText("Папір А4 · 2");
  const cancel = orderDetail(page).getByRole("button", { name: "Скасувати замовлення" });
  await page.route((url) => url.pathname === transport(info, "cart.cancelOrder"), async (route) => {
    expect((await route.fetch()).ok()).toBeTruthy();
    await route.abort();
  }, { times: 1 });
  await cancel.click();
  await expect(orderDetail(page).getByRole("alert").filter({ hasText: "Не вдалося скасувати замовлення." }))
    .toBeVisible();
  await cancel.click();
  await expect(orderDetail(page)).toContainText("Скасовано");
  await expect(page.getByRole("region", { name: "Залишки товарів" }))
    .toContainText("Блокнот А5 · Доступно 8");
});

test("ARC refreshes stock and the selected owner's history when a tab becomes visible", async ({
  page, context, request,
}, info) => {
  test.skip(isReact(info));
  const { user } = await fixture(request, info, "VisibleTab", []);
  const { user: other } = await fixture(request, info, "DifferentOwner", [["Other owner's order", 1]]);
  const authHeaders = auth(user.id);
  const place = async (revision) => {
    const saved = await request.put("/cart", {
      headers: authHeaders,
      data: { revision, lines: [{ sku: "paper", quantity: 1 }] },
    });
    expect(saved.ok()).toBeTruthy();
    const response = await request.post("/cart/checkout", {
      headers: authHeaders,
      data: { requestId: crypto.randomUUID(), revision: revision + 1 },
    });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const first = await place(0);
  await page.goto("/orders");
  await userRow(page, user.name).click();
  const indicator = page.getByRole("region", { name: "Залишки товарів" });
  const product = first.stock[0].product;
  const available = first.stock[0].available;
  await expect(orderRow(page, product)).toContainText("Створено");
  await expect(indicator).toContainText(`${product} · Доступно ${available}`);

  const writer = await context.newPage();
  const setVisibility = (visibility) => page.evaluate((value) => {
    // Headless pages can both stay visible. Drive the browser event deterministically.
    Object.defineProperty(document, "visibilityState", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visibility);
  try {
    await setVisibility("hidden");
    await writer.goto("/orders");
    await userRow(writer, user.name).click();
    await orderRow(writer, product).getByRole("button", { name: "Скасувати" }).click();
    await expect(orderRow(writer, product)).toContainText("Скасовано");
    await expect(orderRow(page, product)).toContainText("Створено");

    const reads = [];
    page.on("request", (req) => {
      const path = new URL(req.url()).pathname;
      if (path === transport(info, "stock.list") || path === transport(info, "orders.list"))
        reads.push([path, req.headers().authorization]);
    });
    await setVisibility("visible");
    await expect(orderRow(page, product)).toContainText("Скасовано");
    await expect(indicator).toContainText(`${product} · Доступно ${available + 1}`);
    expect(reads.map(([path]) => path).sort()).toEqual(
      [transport(info, "orders.list"), transport(info, "stock.list")].sort(),
    );

    const second = await place(2);
    await userRow(page, other.name).click();
    await expect(orderRow(page, "Other owner's order")).toBeVisible();
    await expect(indicator).toContainText(`${product} · Доступно ${available}`);
    await setVisibility("hidden");
    const writerRow = writer.locator(`tr[data-order="${second.order.id}"]`);
    await writer.reload();
    await userRow(writer, user.name).click();
    await writerRow.getByRole("button", { name: "Скасувати" }).click();
    await expect(writerRow).toContainText("Скасовано");
    reads.length = 0;
    await setVisibility("visible");
    await expect(indicator).toContainText(`${product} · Доступно ${available + 1}`);
    await expect(orderRow(page, "Other owner's order")).toBeVisible();
    await expect(orderRow(page, product)).toHaveCount(0);
    expect(reads.filter(([path]) => path === transport(info, "orders.list")))
      .toEqual([[transport(info, "orders.list"), `Bearer ${other.id}`]]);
  } finally {
    await writer.close();
  }
});

test("Workspace compares visibility refresh and server polling on the same order", async ({
  context, request,
}, info) => {
  test.skip(isReact(info));
  const product = "Synchronization comparison";
  const { user } = await fixture(request, info, "SyncComparison", [[product, 1]]);
  const observers = await Promise.all([context.newPage(), context.newPage()]);
  const [visible, polling] = observers;
  const writer = await context.newPage();
  const operations = ["workspace.changes", "orders.listPage", "stock.list"];
  const paths = new Map(operations.map((id) => [transport(info, id), id]));
  const counts = observers.map((page) => {
    const reads = [];
    page.on("request", (req) => {
      const operation = paths.get(new URL(req.url()).pathname);
      if (operation) reads.push(operation);
    });
    return reads;
  });
  const summarize = (reads) => Object.fromEntries(operations.map((id) =>
    [id, reads.filter((operation) => operation === id).length]));
  const setVisibility = (page, value) => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, value);

  await Promise.all(observers.map(async (page, i) => {
    await page.goto(i === 0 ? "/orders" : "/orders?updates=server");
    await userRow(page, user.name).click();
    await page.getByRole("checkbox", { name: "Показувати по 5 замовлень" }).check();
    await expect(orderRow(page, product)).toContainText("Створено");
  }));
  await writer.goto("/orders");
  await userRow(writer, user.name).click();
  await expect(orderRow(writer, product)).toContainText("Створено");
  await expect.poll(() => counts[1].filter((id) => id === "workspace.changes").length).toBeGreaterThanOrEqual(3);

  for (const reads of counts) reads.length = 0;
  // A fixed interval lets both modes accrue requests over the same idle window.
  await new Promise((resolve) => setTimeout(resolve, 2200));
  const idle = counts.map(summarize);
  expect(idle[0]).toEqual({ "workspace.changes": 0, "orders.listPage": 0, "stock.list": 0 });
  expect(idle[1]["workspace.changes"]).toBeGreaterThanOrEqual(1);
  expect(idle[1]["orders.listPage"]).toBe(0);
  expect(idle[1]["stock.list"]).toBe(0);

  for (const reads of counts) reads.length = 0;
  const confirmed = writer.waitForResponse((response) =>
    new URL(response.url()).pathname === transport(info, "orders.cancel") && response.ok())
    .then(() => performance.now());
  await orderRow(writer, product).getByRole("button", { name: "Скасувати" }).click();
  const confirmedAt = await confirmed;
  await expect(orderRow(polling, product)).toContainText("Скасовано");
  const pollingMs = Math.round(performance.now() - confirmedAt);
  expect(summarize(counts[1])["orders.listPage"]).toBe(1);
  expect(summarize(counts[1])["stock.list"]).toBe(0);
  await expect(orderRow(visible, product)).toContainText("Створено");
  const resumedAt = performance.now();
  await setVisibility(visible, "visible");
  await expect(orderRow(visible, product)).toContainText("Скасовано");
  const visibilityMs = Math.round(performance.now() - resumedAt);
  expect(summarize(counts[0])).toEqual({ "workspace.changes": 0, "orders.listPage": 1, "stock.list": 1 });
  const change = counts.map(summarize);

  await setVisibility(polling, "hidden");
  counts[1].length = 0;
  const unchanged = polling.waitForResponse((response) =>
    paths.get(new URL(response.url()).pathname) === "workspace.changes" && response.ok());
  await setVisibility(polling, "visible");
  await unchanged;
  expect(summarize(counts[1])).toEqual({ "workspace.changes": 1, "orders.listPage": 0, "stock.list": 0 });

  await setVisibility(polling, "hidden");
  counts[1].length = 0;
  const created = await request.post("/orders", {
    headers: auth(user.id),
    data: { product: "Order while polling is paused", quantity: 1 },
  });
  expect(created.status()).toBe(201);
  // Wait longer than one polling interval to detect an uncancelled timer.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const hidden = summarize(counts[1]);
  expect(hidden).toEqual({ "workspace.changes": 0, "orders.listPage": 0, "stock.list": 0 });
  await expect(orderRow(polling, "Order while polling is paused")).toHaveCount(0);
  await setVisibility(polling, "visible");
  await expect(orderRow(polling, "Order while polling is paused")).toBeVisible();
  const resumed = summarize(counts[1]);
  expect(resumed["workspace.changes"]).toBeGreaterThanOrEqual(1);
  expect(resumed["orders.listPage"]).toBe(1);
  expect(resumed["stock.list"]).toBe(0);
  console.log("Workspace synchronization", JSON.stringify({
    idle, pollingMs, visibilityMs, change, hidden, resumed,
  }));

  await setVisibility(polling, "hidden");
  counts[1].length = 0;
  const cursorPath = transport(info, "workspace.changes");
  let failedChecks = 0;
  await polling.route((url) => url.pathname === cursorPath, async (route) => {
    await route.abort();
    failedChecks++;
  }, { times: 2 });
  const createdDuringFailure = await request.post("/orders", {
    headers: auth(user.id),
    data: { product: "Order recovered without a cursor", quantity: 1 },
  });
  expect(createdDuringFailure.status()).toBe(201);
  await setVisibility(polling, "visible");
  await expect(orderRow(polling, "Order recovered without a cursor")).toBeVisible();
  await expect.poll(() => failedChecks).toBe(2);
  expect(summarize(counts[1])).toEqual({ "workspace.changes": 2, "orders.listPage": 1, "stock.list": 1 });

  await polling.getByRole("link", { name: "Кошик" }).click();
  await expect(polling).toHaveURL(/\/cart$/);
  await expect(polling.getByRole("region", { name: "Оформлення кошика" })).toBeVisible();
  counts[1].length = 0;
  const stockRefresh = polling.waitForRequest((req) =>
    paths.get(new URL(req.url()).pathname) === "stock.list");
  await setVisibility(polling, "visible");
  await stockRefresh;
  expect(summarize(counts[1])["workspace.changes"]).toBe(0);
});

test("Workspace backs off failed change checks and resumes when the browser comes online", async ({
  page, request,
}, info) => {
  test.skip(isReact(info));
  const { user } = await fixture(request, info, "PollingRecovery", [["Order before interruption", 1]]);
  const cursorPath = transport(info, "workspace.changes");
  const matchesCursor = (url) => url.pathname === cursorPath;
  const ownerCursor = (req) => matchesCursor(new URL(req.url())) &&
    req.headers().authorization === `Bearer ${user.id}`;
  await page.goto("/orders?updates=server");
  const seeded = page.waitForResponse((response) => ownerCursor(response.request()) && response.ok());
  await userRow(page, user.name).click();
  await seeded;
  await expect(orderRow(page, "Order before interruption")).toBeVisible();

  const failures = [];
  await page.route(matchesCursor, async (route) => {
    failures.push(performance.now());
    await route.abort();
  }, { times: 2 });
  const created = await request.post("/orders", {
    headers: auth(user.id),
    data: { product: "Order during interruption", quantity: 1 },
  });
  expect(created.status()).toBe(201);
  await expect.poll(() => failures.length).toBe(2);
  expect(failures[1] - failures[0]).toBeGreaterThanOrEqual(1800);
  await expect(orderRow(page, "Order during interruption")).toHaveCount(0);

  const recovered = page.waitForResponse((response) => ownerCursor(response.request()) && response.ok(), { timeout: 3000 });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await recovered;
  await expect(orderRow(page, "Order during interruption")).toBeVisible();
  const nextCheck = await page.waitForRequest(ownerCursor, { timeout: 3000 });
  expect(nextCheck).toBeTruthy();
});

test("Workspace change cursors recover a missed update and reread only affected data", async ({
  page, request,
}, info) => {
  test.skip(isReact(info));
  const { user } = await fixture(request, info, "CursorWriter", []);
  const { user: observer } = await fixture(request, info, "CursorObserver", [["Observer order", 1]]);
  const saved = await request.put("/cart", {
    headers: auth(user.id),
    data: { revision: 0, lines: [{ sku: "paper", quantity: 1 }] },
  });
  expect(saved.ok()).toBeTruthy();
  const checkout = await request.post("/cart/checkout", {
    headers: auth(user.id),
    data: { requestId: crypto.randomUUID(), revision: 1 },
  });
  expect(checkout.status()).toBe(201);
  const placed = await checkout.json();
  const item = placed.stock[0];
  const cursorPath = transport(info, "workspace.changes");
  let cursorReads = 0;
  const dataReads = [];
  const dataPaths = ["orders.list", "orders.listPage", "stock.list"].map((id) => transport(info, id));
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (path === cursorPath && req.headers().authorization === `Bearer ${observer.id}`) cursorReads++;
    if (dataPaths.includes(path)) dataReads.push(path);
  });
  await page.goto("/orders?updates=server");
  await userRow(page, observer.name).click();
  await expect(orderRow(page, "Observer order")).toBeVisible();
  const indicator = page.getByRole("region", { name: "Залишки товарів" });
  await expect(indicator).toContainText(`${item.product} · Доступно ${item.available}`);
  await expect.poll(() => cursorReads).toBeGreaterThanOrEqual(2);

  const matchesCursor = (url) => url.pathname === cursorPath;
  const reject = (route) => route.abort();
  await page.route(matchesCursor, reject);
  const missed = page.waitForEvent("requestfailed", (req) => matchesCursor(new URL(req.url())));
  const cancelled = await request.post("/cart/orders/cancel", {
    headers: auth(user.id),
    data: { id: placed.order.id },
  });
  expect(cancelled.ok()).toBeTruthy();
  await missed;
  await expect(indicator).toContainText(`${item.product} · Доступно ${item.available}`);
  dataReads.length = 0;
  await page.route((url) => url.pathname === transport(info, "stock.list"), reject, { times: 1 });
  await page.unroute(matchesCursor, reject);
  await expect(indicator).toContainText(`${item.product} · Доступно ${item.available + 1}`);
  await expect(orderRow(page, "Observer order")).toBeVisible();
  expect(dataReads).toEqual(Array(2).fill(transport(info, "stock.list")));

  const nextCart = await request.put("/cart", {
    headers: auth(user.id),
    data: { revision: placed.cart.revision, lines: [{ sku: item.sku, quantity: 1 }] },
  });
  expect(nextCart.ok()).toBeTruthy();
  const matchesStock = (url) => url.pathname === transport(info, "stock.list");
  await page.route(matchesStock, reject, { times: 2 });
  dataReads.length = 0;
  const nextCheckout = await request.post("/cart/checkout", {
    headers: auth(user.id),
    data: { requestId: crypto.randomUUID(), revision: (await nextCart.json()).revision },
  });
  expect(nextCheckout.status()).toBe(201);
  const retryStock = indicator.getByRole("button", { name: "Повторити завантаження залишків" });
  await expect.poll(() => dataReads.length).toBe(2);
  await expect(retryStock).toBeVisible();
  await expect(indicator).toContainText(`${item.product} · Доступно ${item.available + 1}`);
  await retryStock.click();
  await expect(indicator).toContainText(`${item.product} · Доступно ${item.available}`);
  await expect(retryStock).toHaveCount(0);
  expect(dataReads).toEqual(Array(3).fill(transport(info, "stock.list")));

  const pageRead = page.waitForResponse((response) =>
    new URL(response.url()).pathname === transport(info, "orders.listPage"));
  await page.getByRole("checkbox", { name: "Показувати по 5 замовлень" }).check();
  await pageRead;
  const paginatedPath = transport(info, "orders.listPage");
  await page.route((url) => url.pathname === paginatedPath, reject, { times: 2 });
  dataReads.length = 0;
  const created = await request.post("/orders", {
    headers: auth(observer.id),
    data: { product: "Order from another client", quantity: 1 },
  });
  expect(created.status()).toBe(201);
  const retryHistory = page.getByRole("button", { name: "Повторити завантаження історії" });
  await expect.poll(() => dataReads.length).toBe(2);
  await expect(retryHistory).toBeVisible();
  await expect(orderRow(page, "Observer order")).toBeVisible();
  await retryHistory.click();
  await expect(orderRow(page, "Order from another client")).toBeVisible();
  await expect(retryHistory).toHaveCount(0);
  expect(dataReads).toEqual(Array(3).fill(paginatedPath));

  const { id } = await created.json();
  await orderRow(page, "Order from another client").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/orders/${id}$`));
  await expect(orderDetail(page)).toContainText("Order from another client");
  const detailPath = transport(info, "orders.get");
  await page.route((url) => url.pathname === detailPath, reject, { times: 2 });
  const detailReads = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === detailPath) detailReads.push(req);
  });
  const updated = await request.put(`/orders/${id}`, {
    headers: auth(observer.id),
    data: { product: "Edited from another client", quantity: 2 },
  });
  expect(updated.status()).toBe(200);
  const retryDetail = page.getByRole("button", { name: "Повторити завантаження замовлення" });
  await expect(retryDetail).toBeVisible();
  await expect(orderDetail(page)).toContainText("Order from another client");
  expect(detailReads).toHaveLength(2);
  await retryDetail.click();
  await expect(orderDetail(page)).toContainText("Edited from another client");
  await expect(retryDetail).toHaveCount(0);
  expect(detailReads.map((req) => req.headers().authorization))
    .toEqual(Array(3).fill(`Bearer ${observer.id}`));

  await page.route((url) => url.pathname === detailPath, (route) => route.fulfill({
    status: 404,
    json: { ok: false, kind: "business_error", error: "ORDER_NOT_FOUND" },
  }), { times: 1 });
  const editFromAnotherClient = (quantity) => request.put(`/orders/${id}`, {
    headers: auth(observer.id),
    data: { product: "Edited from another client", quantity },
  });
  expect((await editFromAnotherClient(3)).ok()).toBeTruthy();
  await expect(orderDetail(page).getByText("Замовлення не знайдено або недоступне.")).toBeVisible();
  await expect(orderDetail(page).getByText("Edited from another client")).toHaveCount(0);
  await expect(orderDetail(page).getByRole("button", { name: "Зберегти зміни" })).toHaveCount(0);
  await expect(orderDetail(page).getByRole("button", { name: "Скасувати замовлення" })).toHaveCount(0);
  await expect(retryDetail).toHaveCount(0);

  await page.route((url) => url.pathname === detailPath, reject, { times: 2 });
  expect((await editFromAnotherClient(4)).ok()).toBeTruthy();
  await expect(retryDetail).toBeVisible();
  await expect(orderDetail(page).getByText("Edited from another client")).toHaveCount(0);
  await expect(orderDetail(page).getByRole("button", { name: "Зберегти зміни" })).toHaveCount(0);
  await retryDetail.click();
  await expect(orderDetail(page)).toContainText("Edited from another client");
  await expect(orderDetail(page)).toContainText("Кількість 4");
  await expect(retryDetail).toHaveCount(0);
});

test("ARC keeps newer stock and the selected owner's cart after a late checkout receipt", async ({
  page,
  request,
}, info) => {
  test.skip(isReact(info));
  const { user: original } = await fixture(request, info, "LateCheckout", []);
  const { user: newer } = await fixture(request, info, "NewerCheckout", []);
  const readStock = await request.get("/catalog/stock", { headers: auth(original.id) });
  expect(readStock.ok()).toBeTruthy();
  const before = (await readStock.json()).find((item) => item.sku === "paper").available;
  for (const [owner, quantity] of [[original.id, 2], [newer.id, 3], [demo, 1]]) {
    const saved = await request.put("/cart", {
      headers: auth(owner),
      data: { revision: 0, lines: [{ sku: "paper", quantity }] },
    });
    expect(saved.ok()).toBeTruthy();
  }
  await page.goto("/cart");
  await userRow(page, original.name).click();
  const cart = page.getByRole("region", { name: "Оформлення кошика" });
  const paper = cart.getByRole("listitem").filter({ hasText: "Папір А4" });
  const checkout = cart.getByRole("button", { name: "Оформити замовлення" });
  await expect(paper).toContainText(`Доступно ${before} · У кошику 2`);

  const older = await hold(page, transport(info, "cart.checkout"),
    (req) => req.headers().authorization === `Bearer ${original.id}`, { delayResponse: true });
  try {
    await checkout.click();
    await older.request;
    const latest = await request.post("/cart/checkout", {
      headers: auth(newer.id),
      data: { requestId: crypto.randomUUID(), revision: 1 },
    });
    expect(latest.status()).toBe(201);
    await userRow(page, "Demo User").click();
    await expect(paper).toContainText(`Доступно ${before - 5} · У кошику 1`);
    await older.release();
    await expect(checkout).toBeEnabled();
    await expect(paper).toContainText(`Доступно ${before - 5} · У кошику 1`);

    const originalCart = await hold(page, transport(info, "cart.get"),
      (req) => req.headers().authorization === `Bearer ${original.id}`);
    try {
      await userRow(page, original.name).click();
      await originalCart.request;
      await expect(paper).toContainText(`Доступно ${before - 5} · У кошику 0`);
    } finally {
      await originalCart.release();
    }
  } finally {
    await older.release();
  }
});

test("ARC shows the confirmed stock on the order screen from the shared query", async ({ page, request }, info) => {
  test.skip(isReact(info));
  const { user } = await fixture(request, info, "StockIndicator", []);
  const stock = await request.get("/catalog/stock", { headers: auth(user.id) });
  expect(stock.ok()).toBeTruthy();
  const paper = (await stock.json()).find((item) => item.sku === "paper");
  const saved = await request.put("/cart", {
    headers: auth(user.id),
    data: { revision: 0, lines: [{ sku: "paper", quantity: 1 }] },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto("/cart");
  await userRow(page, user.name).click();
  const cart = page.getByRole("region", { name: "Оформлення кошика" });
  const paperInCart = cart.getByRole("listitem").filter({ hasText: paper.product });
  await expect(paperInCart).toContainText(`Доступно ${paper.available} · У кошику 1`);
  await cart.getByRole("button", { name: "Оформити замовлення" }).click();
  await expect(paperInCart).toContainText(`Доступно ${paper.available - 1} · У кошику 0`);

  const stockRead = await hold(page, transport(info, "stock.list"), () => true);
  try {
    await page.getByRole("navigation", { name: "Робочий простір" })
      .getByRole("link", { name: "Замовлення" }).click();
    await expect(page).toHaveURL(/\/orders$/);
    const indicator = page.getByRole("region", { name: "Залишки товарів" });
    await expect(indicator.getByRole("listitem").filter({ hasText: paper.product }))
      .toContainText(`Доступно ${paper.available - 1}`);
    expect(stockRead.count).toBe(0);
  } finally {
    await stockRead.release();
  }
  const row = orderRow(page, paper.product);
  await expect(row).toContainText("Створено");
  const held = await hold(page, transport(info, "cart.cancelOrder"), () => true, { delayResponse: true });
  try {
    await row.getByRole("button", { name: "Скасувати" }).click();
    await held.request;
    await userRow(page, "Demo User").click();
    await expect(row).toHaveCount(0);
    await held.release();
    await expect(page.getByRole("region", { name: "Залишки товарів" }))
      .toContainText(`${paper.product} · Доступно ${paper.available}`);
    await expect(row).toHaveCount(0);
    await userRow(page, user.name).click();
    await expect(row).toContainText("Скасовано");
  } finally {
    await held.release();
  }
});

test("ARC retries checkout with the same request after a lost response", async ({ page, request }, info) => {
  test.skip(isReact(info));
  const { user } = await fixture(request, info, "CheckoutRetry", []);
  const stock = await request.get("/catalog/stock", { headers: auth(user.id) });
  expect(stock.ok()).toBeTruthy();
  const paper = (await stock.json()).find((item) => item.sku === "paper");
  const saved = await request.put("/cart", {
    headers: auth(user.id),
    data: { revision: 0, lines: [{ sku: "paper", quantity: 1 }] },
  });
  expect(saved.ok()).toBeTruthy();
  const requests = [];
  await page.route((url) => url.pathname === transport(info, "cart.checkout"), async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length !== 1) return route.continue();
    const confirmed = await route.fetch();
    expect(confirmed.ok()).toBeTruthy();
    await route.abort();
  });
  await page.goto("/cart");
  await userRow(page, user.name).click();
  const cart = page.getByRole("region", { name: "Оформлення кошика" });
  const item = cart.getByRole("listitem").filter({ hasText: paper.product });
  const checkout = cart.getByRole("button", { name: "Оформити замовлення" });
  await expect(item).toContainText(`Доступно ${paper.available} · У кошику 1`);
  await checkout.click();
  await expect(cart.getByRole("alert").filter({ hasText: "Не вдалося виконати запит." })).toBeVisible();
  await expect(item).toContainText("У кошику 1");
  await checkout.click();
  await expect(item).toContainText(`Доступно ${paper.available - 1} · У кошику 0`);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  const orders = await request.get("/orders", { headers: auth(user.id) });
  expect(orders.ok()).toBeTruthy();
  expect(await orders.json()).toHaveLength(1);
});

test("ARC reloads the user list from its retry button", async ({ page }, info) => {
  test.skip(isReact(info), "ARC direct resource refresh binding");
  const list = transport(info, "users.list");
  await page.route((url) => url.pathname === list, (route) => route.fulfill({
    status: 503,
    json: { ok: false, kind: "fault", fault: { code: "UNAVAILABLE", status: 503 } },
  }), { times: 1 });
  await page.goto("/");
  const retry = page.getByRole("button", { name: "Повторити завантаження" });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(userRow(page, "Demo User")).toBeVisible();
  await expect(retry).toHaveCount(0);
});

test("ARC shows a created profile after retrying a failed first list read", async ({ page }, info) => {
  test.skip(isReact(info));
  const list = transport(info, "users.list");
  const reads = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === list) reads.push(request);
  });
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === list, async (route) => {
    await delayed;
    await route.fulfill({
      status: 503,
      json: { ok: false, kind: "fault", fault: { code: "UNAVAILABLE", status: 503 } },
    });
  }, { times: 1 });

  const name = "Profile during failed read";
  try {
    await page.goto("/");
    await expect(page.getByText("Оновлюємо список…")).toBeVisible();
    const form = createUserForm(page);
    await fillProfile(form, name, "profile-cold-read@example.com");
    await form.getByRole("button", { name: /Додати користувача/ }).click();
    await expect(form.locator('[name="name"]')).toHaveValue("");
    await expect(userRow(page, name)).toHaveCount(0);
    expect(reads).toHaveLength(1);
  } finally {
    release();
  }
  await expect(userRow(page, name)).toHaveAttribute("aria-pressed", "true");
  await expect(userRow(page, "Demo User")).toHaveCount(1);
  expect(reads).toHaveLength(2);
});

for (const listIncludesOrder of [false, true]) {
  test(`ARC create during the first list read (row already in response: ${listIncludesOrder})`, async ({
    page,
    request,
  }, info) => {
    test.skip(isReact(info));
    const { user } = await fixture(request, info, `Cold${listIncludesOrder}`, [
      ["Existing order", 1],
    ]);
    const list = transport(info, "orders.list");
    const isOwner = (req) => req.headers().authorization === `Bearer ${user.id}`;
    const held = await hold(page, list, isOwner, {
      delayResponse: !listIncludesOrder,
    });
    const reads = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === list && isOwner(req)) reads.push(req);
    });
    const product = "Created during cold read";
    try {
      await page.goto("/orders");
      await userRow(page, user.name).click();
      await held.request;
      const form = createOrderForm(page);
      await form.locator('[name="product"]').fill(product);
      await form.getByRole("button", { name: /Створити/ }).click();
      await expect(form.locator('[name="product"]')).toHaveValue("");
      await expect(history(page).locator("tbody tr")).toHaveCount(0);
    } finally {
      await held.release();
    }
    await expect(orderRow(page, "Existing order")).toHaveCount(1);
    await expect(orderRow(page, product)).toHaveCount(1);
    expect(reads).toHaveLength(1);
  });
}

test("ARC late create updates the original owner's cached list", async ({
  page,
  request,
}, info) => {
  test.skip(isReact(info));
  const { user } = await fixture(request, info, "LateCreate", [
    ["Original order", 1],
  ]);
  const product = "Late confirmed order";
  await page.goto("/orders");
  await userRow(page, user.name).click();
  await expect(orderRow(page, "Original order")).toBeVisible();
  const form = createOrderForm(page);
  const create = await hold(page, transport(info, "orders.create"), () => true);
  try {
    await form.locator('[name="product"]').fill(product);
    await form.getByRole("button", { name: /Створити/ }).click();
    await create.request;
    await userRow(page, "Demo User").click();
    await expect(page.getByText("Тут з’являться замовлення")).toBeVisible();
  } finally {
    await create.release();
  }
  await expect(form.locator('[name="product"]')).toHaveValue("");
  await expect(orderRow(page, product)).toHaveCount(0);

  const returning = await hold(page, transport(info, "orders.list"), (req) =>
    req.headers().authorization === `Bearer ${user.id}`,
  );
  try {
    await userRow(page, user.name).click();
    await returning.request;
    await expect(orderRow(page, product)).toHaveCount(1);
  } finally {
    await returning.release();
  }
  await expect(page.locator("[data-loading]")).toBeEmpty();
  await expect(orderRow(page, product)).toHaveCount(1);
});

test("ORD-04–06 · ownership, detail update and independent cancellation", async ({
  page,
  request,
}, info) => {
  const { user, rows } = await fixture(request, info, "Detail", [
    ["ARC Блокнот", 2],
    ["Блокнот А5", 3],
    ["Папір", 1],
  ]);
  const [first, second, third] = rows;
  const member = orderPath(info, `/${first.id}`);
  for (const response of [
    await request.get(member, { headers: auth(demo) }),
    await request.put(member, {
      headers: auth(demo),
      data: { product: "Чужа зміна", quantity: 2 },
    }),
    await request.post(orderPath(info, "/cancel"), {
      headers: auth(demo),
      data: { id: first.id },
    }),
  ]) {
    expect(response.status()).toBe(404);
    expect((await response.json()).error).toBe("ORDER_NOT_FOUND");
  }
  expect(
    (
      await request.get(member, { headers: { accept: "application/json" } })
    ).status(),
  ).toBe(401);
  await page.goto(`/orders/${first.id}`);
  await expect(orderDetail(page).getByRole("alert")).toContainText(
    "недоступне",
  );
  await userRow(page, user.name).click();
  await expect(
    orderDetail(page).getByRole("heading", { name: first.product }),
  ).toBeVisible();
  if (!isReact(info)) {
    const switched = await hold(
      page,
      transport(info, "orders.get"),
      (req) => req.headers().authorization === `Bearer ${demo}`,
    );
    try {
      await userRow(page, "Demo User").click();
      await switched.request;
      await expect(orderDetail(page).getByRole("heading", { name: first.product })).toHaveCount(0);
    } finally {
      await switched.release();
    }
    await expect(orderDetail(page).getByRole("alert")).toContainText("недоступне");
    await expect(page.getByRole("button", { name: "Повторити завантаження замовлення" })).toHaveCount(0);
    await userRow(page, user.name).click();
    await expect(orderDetail(page).getByRole("heading", { name: first.product })).toBeVisible();
  }
  await page.getByRole("link", { name: "← Усі замовлення" }).click();
  await expect(orderRow(page, first.product)).toBeVisible();
  await expect(page.getByText("Завантажуємо замовлення…")).toHaveCount(0);
  await orderRow(page, first.product).getByRole("link").click();
  await expect(
    orderDetail(page).getByRole("heading", { name: first.product }),
  ).toBeVisible();
  await expect(
    orderDetail(page).getByText("Завантажуємо замовлення…"),
  ).toHaveCount(0);

  const reads = { edit: 0, back: 0 };
  let phase = "edit";
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (
      isReact(info)
        ? req.method() === "GET" && path.startsWith("/api/orders")
        : /^\/_arc\/call\/orders\.(get|list)$/.test(path)
    )
      reads[phase]++;
  });
  const edit = orderDetail(page)
    .getByRole("button", { name: "Зберегти зміни" })
    .locator("xpath=ancestor::form");
  await expect(edit.locator('[name="product"]')).toHaveValue(first.product);
  await expect(edit.locator('[name="quantity"]')).toHaveValue("2");
  await edit.locator('[name="quantity"]').fill("0");
  await edit.getByRole("button", { name: "Зберегти зміни" }).click();
  await expect(edit.locator('[name="quantity"]')).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(
    edit.getByRole("alert").filter({ hasText: "від 1 до 100" }),
  ).toBeVisible();
  await expect(edit.locator('[name="quantity"]')).toHaveValue("0");
  if (!isReact(info)) {
    await expect(edit.locator('[name="id"]')).toHaveCount(0);
    await edit.evaluate((form, id) => {
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "id";
      field.value = id;
      form.append(field);
    }, second.id);
  }
  await edit.locator('[name="product"]').fill("Робочий блокнот");
  await edit.locator('[name="quantity"]').fill("4");
  const quantityBeforeSave = isReact(info) ? undefined : await edit.locator('[name="quantity"]').elementHandle();
  await quantityBeforeSave?.evaluate((input) => {
    const current = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    Object.defineProperty(input, "value", {
      ...current,
      set(value) {
        if (value === this.defaultValue) this.dataset.reset = "true";
        current.set.call(this, value);
      },
    });
  });
  await edit.getByRole("button", { name: "Зберегти зміни" }).click();
  await expect(
    orderDetail(page).getByRole("heading", { name: "Робочий блокнот" }),
  ).toBeVisible();
  if (quantityBeforeSave) {
    expect(await quantityBeforeSave.evaluate((input) => input.dataset.reset)).toBeUndefined();
    await quantityBeforeSave.dispose();
  }
  expect(reads.edit).toBe(0);
  phase = "back";
  const listRefresh = await hold(
    page,
    transport(info, "orders.list"),
    (req) => req.headers().authorization === `Bearer ${user.id}`,
  );
  try {
    await page.getByRole("link", { name: "← Усі замовлення" }).click();
    await expect(orderRow(page, "Робочий блокнот")).toBeVisible();
    await expect(page.locator(".summary-grid")).toContainText("200");
  } finally {
    await listRefresh.release();
  }
  await expect(page.getByText("Завантажуємо замовлення…")).toHaveCount(0);
  await test.info().attach("order-reads", {
    body: JSON.stringify(reads),
    contentType: "application/json",
  });
  console.log(`${info.project.name} order reads: ${JSON.stringify(reads)}`);

  const firstButton = orderRow(page, "Робочий блокнот").getByRole("button", {
    name: /Скасувати|Скасовуємо/,
  });
  const secondButton = orderRow(page, second.product).getByRole("button", {
    name: /Скасувати|Скасовуємо/,
  });
  const firstHold = await hold(
    page,
    transport(info, "orders.cancel"),
    (req) => req.postDataJSON()?.id === first.id,
  );
  const secondHold = await hold(
    page,
    transport(info, "orders.cancel"),
    (req) => req.postDataJSON()?.id === second.id,
  );
  try {
    await firstButton.click();
    await expect(firstButton).toBeDisabled();
    await firstButton.dispatchEvent("click");
    await expect(secondButton).toBeEnabled();
    await secondButton.click();
    await expect(secondButton).toBeDisabled();
    await firstHold.request;
    await secondHold.request;
    const external = await request.post(orderPath(info, "/cancel"), {
      headers: auth(user.id),
      data: { id: first.id },
    });
    expect(external.ok()).toBeTruthy();
    const readsBeforeConflict = reads.back;
    await firstHold.release();
    await expect(
      orderRow(page, "Робочий блокнот")
        .getByRole("alert")
        .filter({ hasText: "вже скасовано" }),
    ).toBeVisible();
    if (!isReact(info)) {
      await expect(orderRow(page, "Робочий блокнот")).toContainText(
        "Скасовано",
      );
      await expect(firstButton).toHaveCount(0);
      expect(reads.back).toBe(readsBeforeConflict);
    }
    await expect(secondButton).toBeDisabled();
    await secondHold.release();
    await expect(orderRow(page, second.product)).toContainText("Скасовано");
    expect(firstHold.count).toBe(1);
    expect(secondHold.count).toBe(1);
  } finally {
    await firstHold.release();
    await secondHold.release();
  }

  await orderRow(page, third.product).getByRole("link").click();
  if (!isReact(info)) {
    await expect(
      orderDetail(page).getByRole("heading", { name: third.product }),
    ).toBeVisible();
    await expect(
      orderDetail(page).getByText("Завантажуємо замовлення…"),
    ).toHaveCount(0);
    const external = await request.post(orderPath(info, "/cancel"), {
      headers: auth(user.id),
      data: { id: third.id },
    });
    expect(external.ok()).toBeTruthy();
  }
  const readsBeforeDetailConflict = reads.back;
  await orderDetail(page)
    .getByRole("button", { name: /Скасувати/ })
    .click();
  await expect(
    orderDetail(page).getByText("Скасовано", { exact: true }),
  ).toBeVisible();
  if (!isReact(info)) {
    await expect(
      orderDetail(page).getByRole("alert").filter({ hasText: "вже скасовано" }),
    ).toBeVisible();
    expect(reads.back).toBe(readsBeforeDetailConflict);
  }
  await expect(
    orderDetail(page).getByRole("button", { name: "Зберегти зміни" }),
  ).toHaveCount(0);
  const repeated = await request.post(orderPath(info, "/cancel"), {
    headers: auth(user.id),
    data: { id: third.id },
  });
  expect(repeated.status()).toBe(409);
  await page.getByRole("link", { name: "← Усі замовлення" }).click();
  await expect(orderRow(page, third.product)).toContainText("Скасовано");
});

test("ARC opens a deep-linked order after retrying the first detail read", async ({ page, request }, info) => {
  test.skip(isReact(info));
  const product = "Замовлення для прямого посилання";
  const created = await request.post(orderPath(info), {
    headers: auth(demo),
    data: { product, quantity: 1 },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();

  const detailPath = transport(info, "orders.get");
  const detailReads = [];
  page.on("request", (read) => {
    if (new URL(read.url()).pathname === detailPath) detailReads.push(read.postDataJSON());
  });
  await page.route((url) => url.pathname === detailPath, (route) => route.abort(), { times: 1 });
  await page.goto(`/orders/${id}`);
  const detail = orderDetail(page);
  const orderHeading = detail.getByRole("heading", { name: product });
  const retry = detail.getByRole("button", { name: "Повторити завантаження замовлення" });
  await expect(detail.getByText("Не вдалося завантажити замовлення.")).toBeVisible();
  await expect(orderHeading).toHaveCount(0);
  expect(detailReads).toEqual([{ id }]);

  await retry.click();
  await expect(orderHeading).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(detailReads).toEqual([{ id }, { id }]);
});
