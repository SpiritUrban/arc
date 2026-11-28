import { derive, each, render, state, view } from "@arc/framework/web";
import { orderClient } from "../orders/client.ts";
import { quantityLimits } from "../orders/contracts.ts";
import { orderDetailPath } from "../orders/paths.ts";
import { selectedUser } from "../user-selection.ts";
import { failureMessage } from "../ui.ts";
import { Checkout, GetCart, ListStock, SaveCart } from "./contracts.ts";

const cart = orderClient.query(GetCart, { cache: true, partition: (owner) => owner });
const stock = orderClient.query(ListStock);
const products = stock.dataOr([]);
const save = orderClient.mutation(SaveCart, { update: cart });
const checkout = orderClient.mutation(Checkout, { update: cart.revalidatePartition(), refresh: stock });
const rows = stock.select("cart-quantities", cart.data, (items, current) =>
  (items ?? []).map((item) => ({
    ...item,
    quantity: current?.lines.find((line) => line.sku === item.sku)?.quantity ?? 0,
  })),
);
const busy = derive("cart.busy", [cart.data, save.running, checkout.running],
  (current, saving, checkingOut) => !current || saving || checkingOut);
const attempts = new Map<string, { revision: number; requestId: string }>();
const saveOwner = state({ id: "cart.save-owner", initial: "" });
const checkoutOwner = state({ id: "cart.checkout-owner", initial: "" });

function changeQuantity(sku: string, delta: number) {
  const current = cart.data();
  if (!current || busy()) return;
  const quantity = (current.lines.find((line) => line.sku === sku)?.quantity ?? 0) + delta;
  const lines = current.lines.filter((line) => line.sku !== sku);
  if (quantity > 0) lines.push({ sku, quantity });
  saveOwner.set(selectedUser());
  void save.run({ revision: current.revision, lines });
}

function placeOrder() {
  const current = cart.data();
  if (!current?.lines.length || busy()) return;
  const owner = selectedUser();
  checkoutOwner.set(owner);
  const previous = attempts.get(owner);
  const attempt = previous?.revision === current.revision
    ? previous
    : { revision: current.revision, requestId: crypto.randomUUID() };
  attempts.set(owner, attempt);
  void checkout.run(attempt);
}

export const CartPage = view({
  id: "cart.panel",
  template() {
    return (
      <section class="panel" aria-label="Оформлення кошика">
        <h2>Товари в кошику</h2>
        <ul>
          {each(rows, {
            key: (item) => item.sku,
            needs: [cart, save, checkout],
            render: (item) => (
              <li>
                <strong>{item.product}</strong>
                <p>Доступно {item.available} · У кошику {item.quantity}</p>
                <button class="button secondary" type="button" disabled={busy() || item.quantity === 0}
                  onClick={() => changeQuantity(item.sku, -1)}>Зменшити</button>
                <button class="button secondary" type="button" disabled={busy() || item.quantity >= quantityLimits.max}
                  onClick={() => changeQuantity(item.sku, 1)}>Додати</button>
              </li>
            ),
          })}
        </ul>
        <button class="button primary" type="button" disabled={busy() || !cart.data()?.lines.length}
          onClick={placeOrder}>
          {render.when(checkout.running, "Оформлюємо…", "Оформити замовлення")}
        </button>
        {render.present(checkout.result, (result) => result.ok && result.value.userId === selectedUser()
          ? <p><a href={orderDetailPath(result.value.id)}>Відкрити оформлене замовлення</a></p>
          : null)}
        <p class="error" role="alert">{failureMessage(cart.error() ?? stock.error())}</p>
        {render.present(checkout.result, (result) => checkoutOwner() === selectedUser() &&
          result.kind === "business_error" && result.error === "INSUFFICIENT_STOCK"
          ? <p class="error" role="alert">Недостатньо залишків. {result.details.lines.map((line) =>
            `${products().find((item) => item.sku === line.sku)?.product ?? line.sku}: доступно ${line.available}`).join(", ")}.</p>
          : <p class="error" role="alert">{checkoutOwner() === selectedUser() ? failureMessage(checkout.error()) : ""}</p>)}
        <p class="error" role="alert">{saveOwner() === selectedUser() ? failureMessage(save.error()) : ""}</p>
      </section>
    );
  },
});
