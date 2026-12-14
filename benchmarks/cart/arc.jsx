import { productRow } from "./row.jsx";
import { state, mount, view, project, render } from "@arc/framework/web";
import { orderDetailPath } from "../../examples/workspace/orders/paths.ts";

export function renderer(target, initial, actions) {
  const status = state({ id: "checkout", initial });
  const entries = initial.rows.map((item) =>
    state({ id: "stock." + item.sku, initial: item }),
  );
  const template = (
    <section>
      <ul>
        {entries.map((row, index) =>
          productRow(
            (key) => project(row, (value) => value[key]),
            index,
            (delta) => () => actions.change(row().sku, delta),
          ),
        )}
      </ul>
      <footer>
        <span data-total="">{project(status, (s) => s.total)}</span>
        <span data-pending="">
          {project(status, (s) => (s.pending ? "…" : ""))}
        </span>
        <button
          data-checkout=""
          bind:disabled={project(status, (s) => s.blocked)}
          onClick={() => actions.checkout()}
        >
          Checkout
        </button>
        <span role="alert">{project(status, (s) => s.error)}</span>
        {render(() =>
          status().receipt ? (
            <a href={orderDetailPath(status().receipt)}>Order</a>
          ) : null,
        )}
      </footer>
    </section>
  );
  const instance = mount(view({ id: "experiment.cart", template }), target);
  return {
    update(data) {
      status.set(data);
      entries.forEach((entry, i) => entry.set(data.rows[i]));
    },
    dispose() {
      instance.unmount();
      status.dispose();
      entries.forEach((entry) => entry.dispose());
    },
  };
}
