import { shell } from "../shell.js";
import { change } from "./policy.js";

// Reconstruct the entire projection from the retained intent history.
export function mount(target, products) {
  const intents = [];
  function replay() {
    const values = products.map(() => 0);
    for (const { index, delta } of intents) {
      values[index] = change(values[index], delta, products[index].stock);
    }
    values.forEach((value, index) => ui.rows[index](value));
    ui.total(values.reduce((sum, value) => sum + value, 0));
  }
  const ui = shell(target, products, (command) => {
    if (command) intents.push(command);
    else intents.length = 0;
    replay();
  });
  replay();
  return ui.dispose;
}
