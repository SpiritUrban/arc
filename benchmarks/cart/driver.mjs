// Installed in a fresh page. Hold a response after the real server has committed.
export function install() {
  const target = document.querySelector("main");
  let gate,
    delayed,
    active = 0,
    cart;
  async function call(operation, owner, input) {
    const capture = gate?.operation === operation ? gate : null;
    if (capture) gate = null;
    active++;
    try {
      const answer = capture?.fail
        ? { ok: false, error: "OFFLINE" }
        : await window.rpc(operation, owner, input);
      if (capture?.hold)
        await new Promise((resolve) => {
          delayed = resolve;
        });
      if (capture?.lost) throw Error("LOST_REPLY");
      if (!answer.ok) throw Error(answer.error ?? "TRANSPORT");
      return answer.value;
    } finally {
      active--;
    }
  }
  const until = async (fn) => {
    for (let n = 0; n < 1000; n++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 2));
    }
    throw Error("Response deadline exceeded");
  };
  window.driver = {
    async open() {
      cart = cartLab.open(target, 0, call);
      await cart.ready;
    },
    owner: (i) => cart.select(i),
    refresh() {
      void cart.refresh();
    },
    hold(operation, fail = false) {
      gate = { operation, hold: true, fail };
    },
    fail(operation, lost = false) {
      gate = { operation, fail: !lost, lost };
    },
    async release() {
      await until(() => delayed);
      const resolve = delayed;
      delayed = null;
      resolve();
    },
    async settle() {
      await until(() => active === (delayed ? 1 : 0) && !gate);
      await Promise.resolve();
    },
    click(key, index = 0) {
      const button = target.querySelectorAll("[data-" + key + "]")[index];
      if (!button || button.disabled) throw Error("Unavailable " + key);
      button.focus();
      button.click();
    },
    leave() {
      cart.dispose();
      cart = null;
    },
    read() {
      if (!target.childNodes.length) return null;
      const numbers = (key) =>
        Array.from(target.querySelectorAll("[data-" + key + "]"), (e) =>
          Number(e.textContent),
        );
      return {
        quantities: numbers("qty"),
        stock: numbers("stock"),
        total: numbers("total")[0],
        error: target.querySelector("[role=alert]").textContent,
        pending: !!target.querySelector("[data-pending]").textContent,
        href: target.querySelector("a")?.getAttribute("href") ?? null,
        focus: "add:" + document.activeElement.dataset.add,
      };
    },
  };
}
export async function attach(page, server, code) {
  await page.route("http://localhost/cart", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><main></main>",
    }),
  );
  await page.goto("http://localhost/cart");
  await page.exposeFunction("rpc", server.rpc);
  await page.addScriptTag({ content: code });
  await page.evaluate(install);
  const saved = async (owner) =>
    (await server.rpc("cart.get", owner, {})).value;
  const external = async (owner, quantity) => {
    const { revision } = await saved(owner);
    const result = await server.rpc("cart.save", owner, {
      revision,
      lines: [{ sku: "notebook", quantity }],
    });
    if (!result.ok) throw Error(result.error);
  };
  return new Proxy(
    { saved, external },
    {
      get: (obj, key) =>
        key === "then"
          ? undefined
          : (obj[key] ??
            ((...args) =>
              page.evaluate(
                ([key, args]) => driver[key](...args),
                [key, args],
              ))),
    },
  );
}
