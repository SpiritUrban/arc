import { randomUUID } from "node:crypto";
import type { Infer } from "@arc/framework/core";
import { orderTotal, type Order } from "../orders/contracts.ts";
import type { CancelCheckoutOrder, Checkout, GetCart, ListStock } from "./contracts.ts";

type Cart = Infer<typeof GetCart.output>;
type StockItem = Infer<typeof ListStock.output>[number];
type CheckoutInput = Infer<typeof Checkout.input>;
type CheckoutResult = Infer<typeof Checkout.output>;

export function openCartRepository(
  saveOrder: (order: Order) => Order,
  findOrder: (id: string, owner: string) => Order | undefined,
) {
  const carts = new Map<string, Cart>();
  const receipts = new Map<string, { revision: number; result: CheckoutResult }>();
  const cancellations = new Map<string, Infer<typeof CancelCheckoutOrder.output>>();
  let stockVersion = 0;
  const stock = new Map<string, StockItem>([
    ["notebook", { sku: "notebook", product: "Блокнот А5", available: 8, revision: 1 }],
    ["paper", { sku: "paper", product: "Папір А4", available: 12, revision: 1 }],
  ]);
  function getCart(owner: string): Cart {
    return carts.get(owner) ?? { revision: 0, lines: [] };
  }

  function saveCart(owner: string, input: Cart) {
    const current = getCart(owner);
    if (current.revision !== input.revision) return { error: "CART_CHANGED" } as const;
    const seen = new Set<string>();
    for (const { sku } of input.lines) {
      if (!stock.has(sku) || seen.has(sku)) return { error: "INVALID_CART_LINES" } as const;
      seen.add(sku);
    }
    const cart = { revision: current.revision + 1, lines: input.lines };
    carts.set(owner, cart);
    return { cart };
  }

  function checkout(owner: string, input: CheckoutInput) {
    const key = `${owner}/${input.requestId}`;
    const receipt = receipts.get(key);
    if (receipt) {
      if (receipt.revision !== input.revision) return { error: "CHECKOUT_KEY_REUSED" } as const;
      const cancellation = cancellations.get(receipt.result.order.id);
      return { result: cancellation ? { ...receipt.result, ...cancellation } : receipt.result };
    }
    const cart = getCart(owner);
    if (cart.revision !== input.revision) return { error: "CART_CHANGED" } as const;
    if (cart.lines.length === 0) return { error: "CART_EMPTY" } as const;

    const lines = cart.lines.map((line) => ({ ...line, stock: stock.get(line.sku)! }));
    const unavailable = lines.flatMap(({ sku, quantity, stock: item }) =>
      quantity > item.available ? [{ sku, requested: quantity, available: item.available }] : [],
    );
    if (unavailable.length) return { error: "INSUFFICIENT_STOCK", details: { lines: unavailable } } as const;

    const items = lines.map(({ sku, quantity, stock: item }) => ({ sku, quantity, product: item.product }));
    const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
    // The in-memory repository commits all changes in one synchronous turn.
    const order = saveOrder({
      id: randomUUID(),
      userId: owner,
      revision: 1,
      product: items.map((item) => item.product).join(", "),
      quantity,
      total: orderTotal(quantity),
      cancelled: false,
      items,
    });
    const changedStock = lines.map(({ quantity, stock: item }) => ({
      ...item,
      available: item.available - quantity,
      revision: item.revision + 1,
    }));
    const emptyCart: Cart = { revision: cart.revision + 1, lines: [] };
    for (const item of changedStock) stock.set(item.sku, item);
    stockVersion++;
    carts.set(owner, emptyCart);
    const result = { order, cart: emptyCart, stock: changedStock };
    receipts.set(key, { revision: input.revision, result });
    return { result };
  }

  function cancelCheckoutOrder(id: string, owner: string) {
    const current = findOrder(id, owner);
    if (!current) return { error: "ORDER_NOT_FOUND" } as const;
    if (!current.items) return { error: "NOT_CHECKOUT_ORDER" } as const;
    const receipt = cancellations.get(id);
    if (receipt) return { result: receipt };

    const changedStock = current.items.map(({ sku, quantity }) => {
      const item = stock.get(sku)!;
      return { ...item, available: item.available + quantity, revision: item.revision + 1 };
    });
    const order = saveOrder({ ...current, cancelled: true, revision: current.revision + 1 });
    for (const item of changedStock) stock.set(item.sku, item);
    stockVersion++;
    const result = { order, stock: changedStock };
    cancellations.set(id, result);
    return { result };
  }

  return {
    getCart: async (owner: string) => getCart(owner),
    saveCart: async (owner: string, input: Cart) => saveCart(owner, input),
    checkout: async (owner: string, input: CheckoutInput) => checkout(owner, input),
    cancelCheckoutOrder: async (id: string, owner: string) => cancelCheckoutOrder(id, owner),
    listStock: async () => Array.from(stock.values()),
    stockVersion: () => stockVersion,
  };
}
