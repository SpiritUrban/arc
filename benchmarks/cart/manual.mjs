import { shell } from "./shell.mjs";

export function renderer(target, initial, actions) {
  return shell(
    target,
    initial,
    actions,
    ([name, stock, qty, remove, add]) => {
      let last;
      return (row) => {
        if (last?.product !== row.product) name.textContent = row.product;
        if (last?.available !== row.available)
          stock.textContent = row.available;
        if (last?.quantity !== row.quantity) qty.textContent = row.quantity;
        if (last?.minus !== row.minus) remove.disabled = row.minus;
        if (last?.plus !== row.plus) add.disabled = row.plus;
        last = row;
      };
    },
    "<strong></strong><span data-stock></span><span data-qty></span><button data-remove>−</button><button data-add>+</button>",
  );
}
