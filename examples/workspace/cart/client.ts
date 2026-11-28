import { checkoutOrderUpdates, orderClient } from "../orders/client.ts";
import { Checkout, GetCart, ListStock, SaveCart } from "./contracts.ts";

export const cart = orderClient.query(GetCart, { cache: true });
export const stock = orderClient.query(ListStock, { cache: true, key: () => "catalog" });

const updateCart = cart.merge((current, confirmed) =>
  confirmed.revision > current.revision ? confirmed : current);
const updateStock = stock.merge((current, confirmed) => {
  const bySku = new Map(confirmed.map((item) => [item.sku, item]));
  const next = current.map((item) => {
    const changed = bySku.get(item.sku);
    return changed && changed.revision > item.revision ? changed : item;
  });
  return next.some((item, index) => item !== current[index]) ? next : current;
});

export const save = orderClient.mutation(SaveCart, { update: updateCart });
export const checkout = orderClient.mutation(Checkout, {
  updateFrom: { order: checkoutOrderUpdates, cart: updateCart, stock: updateStock },
});
