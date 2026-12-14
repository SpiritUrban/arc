import { derive, mount as mountView, project, state, view } from "@arc/framework/web";
import { change } from "./policy.js";

export function mount(target, products) {
  const quantities = products.map((_, index) =>
    state({ id: `quantity.${index}`, initial: 0 })
  );
  const total = derive("total", quantities, (...values) =>
    values.reduce((sum, value) => sum + value, 0)
  );
  const reset = () => quantities.forEach(quantity => quantity.set(0));
  const rows = products.map(({ id, label, stock }, index) => {
    const quantity = quantities[index];
    const adjust = delta => quantity.update(q => change(q, delta, stock));
    return (
      <div data-row={id}>
        <span data-label="">{label}</span>
        <button data-add="" bind:disabled={project(quantity, q => q === stock)}
          onClick={() => adjust(1)}>+</button>
        <span data-qty="">{quantity}</span>
        <button data-remove="" bind:disabled={project(quantity, q => q === 0)}
          onClick={() => adjust(-1)}>-</button>
      </div>
    );
  });
  const template = (
    <div>
      {rows}
      <footer>
        <span data-total="">{total}</span>
        <button data-reset="" bind:disabled={project(total, n => n === 0)}
          onClick={reset}>Reset</button>
      </footer>
    </div>
  );
  return mountView(view({ id: "counter", template }), target).unmount;
}
