import { orderDetailPath } from "../../examples/workspace/orders/paths.ts";

// Fixed Workspace catalog for one mount. Only trusted static markup is parsed.
export function shell(target, initial, actions, bind, markup) {
  const panel = document.createElement("section");
  panel.innerHTML =
    '<ul></ul><footer><span data-total></span><span data-pending></span><button data-checkout>Checkout</button><span role="alert"></span></footer>';
  const rows = initial.rows.map(({ sku }, i) => {
    const li = document.createElement("li");
    li.innerHTML = markup;
    li.querySelector("[data-remove]").dataset.remove = i;
    li.querySelector("[data-add]").dataset.add = i;
    panel.firstChild.append(li);
    return { sku, write: bind(li.children) };
  });
  panel.addEventListener("click", ({ target: button }) => {
    const { add, remove, checkout } = button.dataset;
    if (checkout !== undefined) actions.checkout();
    else if (add !== undefined || remove !== undefined)
      actions.change(rows[add ?? remove].sku, add !== undefined ? 1 : -1);
  });
  const footer = panel.lastChild;
  const [total, pending, checkout, error] = footer.children;
  let previous;
  function update(data) {
    rows.forEach((r, i) => r.write(data.rows[i]));
    if (previous?.total !== data.total) total.textContent = data.total;
    if (previous?.pending !== data.pending)
      pending.textContent = data.pending ? "…" : "";
    if (previous?.blocked !== data.blocked) checkout.disabled = data.blocked;
    if (previous?.error !== data.error) error.textContent = data.error;
    if (previous?.receipt !== data.receipt) {
      footer.querySelector("a")?.remove();
      if (data.receipt) {
        const link = document.createElement("a");
        link.href = orderDetailPath(data.receipt);
        link.textContent = "Order";
        footer.append(link);
      }
    }
    previous = data;
  }
  update(initial);
  target.append(panel);
  return { update, dispose: () => panel.remove() };
}
