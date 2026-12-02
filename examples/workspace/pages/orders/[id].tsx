import type { RouteParamNames } from "@arc/framework/core";
import { render, type PageContext } from "@arc/framework/web";
import { CancelOrder, GetOrder, UpdateOrder, canChangeOrder, isOrderActive, type Order } from "../../orders/contracts.ts";
import { cancelCheckoutUpdates } from "../../cart/client.ts";
import { CancelCheckoutOrder } from "../../cart/contracts.ts";
import { StockAvailability } from "../../cart/stock-availability.tsx";
import { ordersChanged } from "../../change-signals.ts";
import { order as orderEntity, orderClient, reconcileOrder } from "../../orders/client.ts";
import { OrderFields } from "../../orders/fields.tsx";
import { orderStatusLabel, orderWriteMessage } from "../../orders/messages.ts";
import { orderDetailPattern, ordersPath } from "../../orders/paths.ts";
import { UsersPage } from "../../users/page.tsx";
import { editFormOptions, money } from "../../ui.ts";

export const title = "Деталі замовлення — ARC Workspace";

export default function OrderDetail({ bind }: PageContext<RouteParamNames<typeof orderDetailPattern>>) {
  const scoped = bind(orderClient);
  const { query: order, mutation } = scoped.entity(GetOrder, {
    refreshOnVisible: true,
    refreshOn: ordersChanged,
  });
  const updateOrder = mutation(UpdateOrder, editFormOptions);
  const cancelOrder = mutation(CancelOrder);
  const cancelCheckoutOrder = scoped.mutation(CancelCheckoutOrder, {
    updateFrom: {
      ...cancelCheckoutUpdates,
      order: orderEntity.fromResponse(reconcileOrder, orderEntity.record(order)),
    },
  });

  function renderSummary(saved: Order) {
    const cancel = saved.items ? cancelCheckoutOrder : cancelOrder;
    return (
      <div data-order-detail>
        <h2>{saved.product}</h2>
        <p>Кількість {saved.quantity}</p>
        <p>Сума {money(saved.total)}</p>
        <p>{orderStatusLabel(saved)}</p>
        {saved.items && <ul>{saved.items.map((item) => <li>{item.product} · {item.quantity}</li>)}</ul>}
        {isOrderActive(saved) && (
          <form onSubmit={cancel}>
            <button class="button secondary" type="submit">
              {render.when(cancel.running, "Скасовуємо…", "Скасувати замовлення")}
            </button>
          </form>
        )}
      </div>
    );
  }

  return (
    <section>
      <a href={ordersPath}>← Усі замовлення</a>
      <h1>Деталі замовлення</h1>
      <div class="content-grid">
        <UsersPage />
        <section class="panel" aria-label="Замовлення">
          {render.when(order.loading, <p role="status">Завантажуємо замовлення…</p>)}
          {render.present(order.result, (result) => {
            if (result.ok) return null;
            return result.kind === "business_error" && result.error === "ORDER_NOT_FOUND" ? (
              <p class="error" role="alert">Замовлення не знайдено або недоступне.</p>
            ) : (
              <div>
                <p class="error" role="alert">Не вдалося завантажити замовлення.</p>
                <button type="button" class="button secondary" onClick={order.refresh}>
                  Повторити завантаження замовлення
                </button>
              </div>
            );
          })}
          {render.present(order.data, renderSummary)}
          <p class="error" role="alert">
            {orderWriteMessage(cancelOrder(), "cancel") || orderWriteMessage(cancelCheckoutOrder(), "cancel")}
          </p>
          {canChangeOrder(order.data()) && (
            <form data-edit-order novalidate onSubmit={updateOrder}>
              <h2>Редагувати замовлення</h2>
              <OrderFields mutation={updateOrder} savedValues={order.data} />
              <button class="button primary" type="submit">
                {render.when(updateOrder.running, "Зберігаємо…", "Зберегти зміни")}
              </button>
            </form>
          )}
          <p class="error" role="alert" data-edit-order-error>
            {order.data() && !updateOrder.invalid() ? orderWriteMessage(updateOrder(), "update") : ""}
          </p>
        </section>
      </div>
      <StockAvailability />
    </section>
  );
}
