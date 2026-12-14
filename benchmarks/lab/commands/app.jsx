import { shell } from "../shell.js";
import { change } from "./policy.js";

// A command owns all writes to its row and the aggregate.
export function mount(target, products) {
  const active = new Map();
  let total = 0;
  const ui = shell(target, products, (command) => {
    if (command) {
      const { index, delta } = command;
      const before = active.get(index) ?? 0;
      const after = change(before, delta, products[index].stock);
      if (after) active.set(index, after);
      else active.delete(index);
      total += after - before;
      ui.rows[index](after);
    } else {
      for (const index of active.keys()) ui.rows[index](0);
      active.clear();
      total = 0;
    }
    ui.total(total);
  });
  ui.rows.forEach(write => write(0));
  ui.total(0);
  return ui.dispose;
}
