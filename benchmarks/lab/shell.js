// Shared static markup and one delegated listener for the two prototypes.
export function shell(target, products, dispatch) {
  const panel = document.createElement("section");
  const rows = products.map(({ id, label }, index) => {
    const row = document.createElement("div");
    row.dataset.row = id;
    row.innerHTML = '<span data-label></span><button data-add>+</button><span data-qty></span><button data-remove>−</button>';
    row.firstChild.textContent = label;
    const [, add, qty, remove] = row.children;
    add.dataset.index = remove.dataset.index = String(index);
    panel.append(row);
    return (value) => {
      qty.textContent = String(value);
      add.disabled = value === products[index].stock;
      remove.disabled = value === 0;
    };
  });
  const footer = document.createElement("footer");
  footer.innerHTML = '<span data-total></span><button data-reset>Reset</button>';
  panel.append(footer);
  panel.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    dispatch(button.hasAttribute("data-reset") ? null : {
      index: Number(button.dataset.index),
      delta: button.hasAttribute("data-add") ? 1 : -1,
    });
  });
  target.append(panel);
  return {
    rows,
    total(value) {
      footer.firstChild.textContent = String(value);
      footer.lastChild.disabled = value === 0;
    },
    dispose: () => panel.remove(),
  };
}
