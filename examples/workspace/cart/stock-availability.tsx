import { each, render, view } from "@arc/framework/web";
import { failureMessage } from "../ui.ts";
import { stock } from "./client.ts";

const availableProducts = stock.dataOr([], "availability");

export const StockAvailability = view({
  id: "stock.availability",
  template() {
    return (
      <section class="panel" aria-label="Залишки товарів">
        <h2>Залишки товарів</h2>
        {render.when(stock.loading, <p role="status">Читаємо залишки…</p>)}
        <ul>
          {each(availableProducts, {
            key: (item) => item.sku,
            render: (item) => <li>{item.product} · Доступно {item.available}</li>,
          })}
        </ul>
        <p class="error" role="alert">{failureMessage(stock.error())}</p>
        {render.present(stock.error,
          <button type="button" class="button secondary" onClick={stock.refresh}>
            Повторити завантаження залишків
          </button>,
        )}
      </section>
    );
  },
});
