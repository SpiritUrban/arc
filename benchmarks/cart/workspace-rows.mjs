// Alternative renderer for the actual Workspace. Retain the original queries,
// mutations, checkout controls, error views and owner selection.
export function cartRows(view, rows, busy, changeQuantity, max) {
  return view({
    id: "cart.rows",
    needs: [rows, busy],
    bindings: [],
    setup({ document, scope }) {
      const list = document.createElement("ul");
      const nodes = new Map();
      const render = () => {
        if (scope.disposed) return;
        const active = new Set();
        let previous = null;
        for (const { sku, product, available, quantity } of rows()) {
          active.add(sku);
          let li = nodes.get(sku);
          if (!li) {
            li = document.createElement("li");
            li.dataset.sku = sku;
            li.innerHTML =
              '<strong></strong><p></p><button class="button secondary" type="button">Зменшити</button><button class="button secondary" type="button">Додати</button>';
            nodes.set(sku, li);
          }
          const [name, count, minus, plus] = li.children;
          if (name.textContent !== product) name.textContent = product;
          const text = `Доступно ${available} · У кошику ${quantity}`;
          if (count.textContent !== text) count.textContent = text;
          minus.disabled = busy() || quantity === 0;
          plus.disabled = busy() || quantity >= max;
          const before = previous ? previous.nextSibling : list.firstChild;
          if (li !== before) list.insertBefore(li, before);
          previous = li;
        }
        for (const [sku, li] of nodes)
          if (!active.has(sku)) {
            li.remove();
            nodes.delete(sku);
          }
      };
      const click = (event) => {
        const button = event.target.closest("button");
        if (!button || button.disabled) return;
        const li = button.parentElement;
        changeQuantity(li.dataset.sku, button === li.lastChild ? 1 : -1);
      };
      list.addEventListener("click", click);
      scope.add(() => list.removeEventListener("click", click));
      scope.add(rows.subscribe(render));
      scope.add(busy.subscribe(render));
      render();
      return list;
    },
  });
}
