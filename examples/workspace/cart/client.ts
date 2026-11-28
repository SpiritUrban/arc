import { orderClient, orderLists } from "../orders/client.ts";
import { Checkout, GetCart, ListStock, SaveCart } from "./contracts.ts";

export const cart = orderClient.query(GetCart, { cache: true, partition: (owner) => owner });
export const stock = orderClient.query(ListStock, { cache: true, partition: () => "catalog", key: () => "stock" });

const updateCart = cart.merge((current, confirmed) =>
  confirmed.revision > current.revision ? confirmed : current);
export const save = orderClient.mutation(SaveCart, { update: updateCart });
export const checkout = orderClient.mutation(Checkout, {
  affects: [cart, stock, ...orderLists],
});
