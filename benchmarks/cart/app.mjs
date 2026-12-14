import { renderer } from "renderer";
import { session } from "./session.mjs";
import { quantityLimits } from "../../examples/workspace/orders/contracts.ts";

export function open(target, owner, call) {
  let ui;
  const actions = session(
    call,
    (data) => {
      if (!data.rows.length) return;
      if (!ui) ui = renderer(target, data, actions);
      else ui.update(data);
    },
    quantityLimits.max,
  );
  const ready = actions.select(owner);
  return {
    ready,
    select: actions.select,
    refresh: () => actions.refresh(),
    dispose() {
      actions.dispose();
      ui?.dispose();
    },
  };
}
