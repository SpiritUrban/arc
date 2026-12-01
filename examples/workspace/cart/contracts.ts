import { operationContract, s } from "@arc/framework/core";
import { Order, OrderItem, orderProductSchema, orderQuantitySchema, orderSkuSchema } from "../orders/contracts.ts";

const CartLine = OrderItem.pick("sku", "quantity");
const Cart = s.object({ revision: s.int({ min: 0 }), lines: CartLine.array() });
const StockItem = s.object({
  sku: orderSkuSchema,
  product: orderProductSchema,
  available: s.int({ min: 0 }),
  revision: s.int({ min: 1 }),
});

export const GetCart = operationContract({
  id: "cart.get",
  input: s.object({}),
  output: Cart,
  expose: { web: true },
});

export const SaveCart = operationContract({
  id: "cart.save",
  input: Cart,
  output: Cart,
  errors: { CART_CHANGED: 409, INVALID_CART_LINES: 422 },
  expose: { web: true },
});

export const ListStock = operationContract({
  id: "stock.list",
  input: s.object({}),
  output: StockItem.array(),
  expose: { web: true },
});

export const CancelCheckoutOrder = operationContract({
  id: "cart.cancelOrder",
  input: Order.pick("id"),
  output: s.object({ order: Order, stock: ListStock.output }),
  errors: { ORDER_NOT_FOUND: 404, NOT_CHECKOUT_ORDER: 409 },
  expose: { web: true },
});

export const Checkout = operationContract({
  id: "cart.checkout",
  input: s.object({ requestId: s.uuid(), revision: s.int({ min: 0 }) }),
  output: s.object({ order: Order, cart: Cart, stock: StockItem.array() }),
  errors: {
    CART_EMPTY: 409,
    CART_CHANGED: 409,
    CHECKOUT_KEY_REUSED: 409,
    INSUFFICIENT_STOCK: {
      status: 409,
      details: s.object({
        lines: s.object({
          sku: orderSkuSchema,
          requested: orderQuantitySchema,
          available: s.int({ min: 0 }),
        }).array(),
      }),
    },
  },
  expose: { web: true },
});
