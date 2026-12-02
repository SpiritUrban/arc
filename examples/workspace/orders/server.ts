// Серверний модуль замовлень. app.ts підключає його до Workspace.
// Форма в orders/page.tsx надсилає POST /_arc/call/orders.create.
// ARC знаходить реалізацію за ID зі спільного контракту.
import { randomUUID } from "node:crypto";
import type { Infer } from "@arc/framework/core";
import {
  handlerModule,
  handles,
  http,
  ok,
  resource,
  type Fail,
  type HandlerContext,
} from "@arc/framework/server";
import { currentUser } from "../auth.ts";
import { CancelCheckoutOrder, Checkout, GetCart, ListStock, SaveCart } from "../cart/contracts.ts";
import { openCartRepository } from "../cart/repository.ts";
import { ListOrders, ListOrderPage, GetOrder, CreateOrder, UpdateOrder, CancelOrder, compareOrderIds, isOrderActive, matchesOrderStatus, orderTotal, type Order, type OrderFormInput } from "./contracts.ts";
import { orderDetailPattern, ordersPath } from "./paths.ts";
import { WorkspaceChanges } from "./contracts.ts";

type OrderEdit = Infer<typeof UpdateOrder.input>;
type OrderPatch = ReturnType<typeof priceOrderFields> | Pick<Order, "cancelled">;
type OrderChange =
  | Order
  | { error: "ORDER_NOT_FOUND" }
  | { error: "CHECKOUT_ORDER_IMMUTABLE" }
  | { error: "ORDER_ALREADY_CANCELLED"; order: Order };

function priceOrderFields(fields: OrderFormInput) {
  return { ...fields, total: orderTotal(fields.quantity) };
}

function orderChangeResult(result: OrderChange, fail: Fail<typeof UpdateOrder.errors>) {
  if (!("error" in result)) return ok(result);
  if (result.error === "ORDER_ALREADY_CANCELLED") return fail(result.error, result.order);
  return fail(result.error);
}

// Типовий scope ресурсу — application. ARC створює одне сховище у open,
// а методи працюють із ним під час усіх запитів цього запуску.
const ordersRepository = resource({
  id: "orders.repository",
  // ARC записує виклики цих методів у трасу. Їх можна побачити в Stand.
  instrument: ["save", "list", "page", "find", "update", "cancel", "getCart", "saveCart", "listStock", "checkout", "cancelCheckoutOrder"],
  // effects описує побічні ефекти в метаданих ARC. Сам запис виконує метод save.
  effects: ["memory.write"],
  open: () => {
    const ordersByOwner = new Map<string, Map<string, Order>>();
    const orderVersions = new Map<string, number>();
    const epoch = randomUUID();

    function forOwner(userId: string) {
      return Array.from(ordersByOwner.get(userId)?.values() ?? []);
    }

    function find(id: string, userId: string) {
      return ordersByOwner.get(userId)?.get(id);
    }

    function save(order: Order): Order {
      let owned = ordersByOwner.get(order.userId);
      if (!owned) {
        owned = new Map();
        ordersByOwner.set(order.userId, owned);
      }
      owned.set(order.id, order);
      orderVersions.set(order.userId, (orderVersions.get(order.userId) ?? 0) + 1);
      return order;
    }

    function changeOrder(id: string, userId: string, changes: OrderPatch): OrderChange {
      const current = find(id, userId);
      if (!current) return { error: "ORDER_NOT_FOUND" };
      if (!isOrderActive(current)) return { error: "ORDER_ALREADY_CANCELLED", order: current };
      if (current.items !== undefined) return { error: "CHECKOUT_ORDER_IMMUTABLE" };
      return save({ ...current, ...changes, revision: current.revision + 1 });
    }

    const cart = openCartRepository(save, find);
    return {
      ...cart,
      save: async (order: Order) => save(order),
      async changes(userId: string) {
        return {
          epoch,
          orders: orderVersions.get(userId) ?? 0,
          stock: cart.stockVersion(),
        };
      },
      async list(userId: string, filter: Infer<typeof ListOrders.input>) {
        const orders = forOwner(userId);
        return filter.cancelled === undefined
          ? orders
          : orders.filter((order) => matchesOrderStatus(order, filter)).sort(compareOrderIds);
      },
      async page(userId: string, filter: Infer<typeof ListOrderPage.input>) {
        const orders = forOwner(userId);
        const term = filter.product.trim().toLowerCase();
        const matching = orders.filter((order) =>
          matchesOrderStatus(order, filter) && order.product.toLowerCase().includes(term),
        ).sort(compareOrderIds);
        const end = filter.offset + filter.limit;
        return {
          rows: matching.slice(filter.offset, end),
          hasNext: end < matching.length,
          summary: { count: orders.length, total: orders.reduce((sum, order) => sum + order.total, 0) },
        };
      },
      find: async (id: string, userId: string) => find(id, userId),
      async update({ id, ...changes }: OrderEdit, userId: string) {
        return changeOrder(id, userId, priceOrderFields(changes));
      },
      async cancel(id: string, userId: string) {
        return changeOrder(id, userId, { cancelled: true });
      },
    };
  },
});

const needs = { user: currentUser, orders: ordersRepository };
const workspaceChanges = http.get("/workspace/changes", WorkspaceChanges, {
  needs,
  async run({ user, orders }) {
    return ok(await orders.changes(user.id));
  },
});
const orderWrite = { needs, effects: ["orders.write"] };
const createOrder = http.post(ordersPath, CreateOrder, {
  ...orderWrite,
  status: 201,
  async run({ input, user, orders }) {
    const order = {
      ...priceOrderFields(input),
      id: randomUUID(),
      userId: user.id,
      revision: 1,
      cancelled: false,
    };
    return ok(await orders.save(order));
  },
});
const updateOrder = http.put(orderDetailPattern, UpdateOrder, {
  ...orderWrite,
  async run({ input, user, orders, fail }) {
    const result = await orders.update(input, user.id);
    return orderChangeResult(result, fail);
  },
});

const cancelOrder = http.post(`${ordersPath}/cancel`, CancelOrder, {
  ...orderWrite,
  async run({ input, user, orders, fail }) {
    const result = await orders.cancel(input.id, user.id);
    return orderChangeResult(result, fail);
  },
});

const getCart = http.get("/cart", GetCart, {
  needs,
  async run({ user, orders }) {
    return ok(await orders.getCart(user.id));
  },
});

const saveCart = http.put("/cart", SaveCart, {
  needs,
  effects: ["cart.write"],
  async run({ input, user, orders, fail }) {
    const result = await orders.saveCart(user.id, input);
    return result.error ? fail(result.error) : ok(result.cart);
  },
});

const listStock = http.get("/catalog/stock", ListStock, {
  needs,
  async run({ orders }) {
    return ok(await orders.listStock());
  },
});

const checkout = http.post("/cart/checkout", Checkout, {
  needs,
  effects: ["orders.write", "cart.write", "stock.write"],
  status: 201,
  async run({ input, user, orders, fail }) {
    const result = await orders.checkout(user.id, input);
    if (result.error === "INSUFFICIENT_STOCK") return fail(result.error, result.details);
    if (result.error) return fail(result.error);
    return ok(result.result);
  },
});

const cancelCheckoutOrder = http.post("/cart/orders/cancel", CancelCheckoutOrder, {
  needs,
  effects: ["orders.write", "stock.write"],
  async run({ input, user, orders, fail }) {
    const result = await orders.cancelCheckoutOrder(input.id, user.id);
    return result.error ? fail(result.error) : ok(result.result);
  },
});

class Orders {
  @handles(ListOrderPage, { needs, route: { method: "GET", path: `${ordersPath}/history/page` } })
  static async page({ input, user, orders }: HandlerContext<typeof ListOrderPage, typeof needs>) {
    return ok(await orders.page(user.id, input));
  }

  @handles(GetOrder, {
    needs,
    route: { method: "GET", path: orderDetailPattern },
  })
  static async getOrder({ input, user, orders, fail }: HandlerContext<typeof GetOrder, typeof needs>) {
    const order = await orders.find(input.id, user.id);
    return order ? ok(order) : fail("ORDER_NOT_FOUND");
  }

  @handles(ListOrders, {
    needs,
    route: { method: "GET", path: ordersPath },
  })
  static async listOrders({ input, user, orders }: HandlerContext<typeof ListOrders, typeof needs>) {
    return ok(await orders.list(user.id, input));
  }
}

export const orders = handlerModule("orders", Orders, {
  routes: [createOrder, updateOrder, cancelOrder, getCart, saveCart, listStock, checkout, cancelCheckoutOrder, workspaceChanges],
});
