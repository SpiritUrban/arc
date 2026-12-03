import { order, orderClient, reconcileOrder } from "../orders/client.ts";
import { refreshOnWorkspaceVisible, stockChanged } from "../change-signals.ts";
import { CancelCheckoutOrder, Checkout, GetCart, ListStock, SaveCart } from "./contracts.ts";

export const cart = orderClient.query(GetCart, { cache: true });
export const stock = orderClient.query(ListStock, {
  cache: true,
  partition: () => "catalog",
  key: () => "catalog",
  refreshOnVisible: refreshOnWorkspaceVisible,
  refreshOn: stockChanged,
});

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
const updateOrder = order.fromResponse(reconcileOrder);
export const checkout = orderClient.mutation(Checkout, {
  updateFrom: { order: updateOrder, cart: updateCart, stock: updateStock },
});
export const cancelCheckoutUpdates = { order: updateOrder, stock: updateStock };
export const cancelListedCheckoutOrder = orderClient.mutation(CancelCheckoutOrder, {
  key: "id",
  updateFrom: cancelCheckoutUpdates,
});
