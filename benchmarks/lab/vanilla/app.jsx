import { change } from "./policy.js"

function element(tag, attribute, text = "") {
  const node = document.createElement(tag)
  node.setAttribute("data-" + attribute, "")
  node.textContent = text
  return node
}

export function mount(target, products) {
  const summary = document.createElement("div")
  const count = element("span", "total", "0")
  const reset = element("button", "reset", "Reset")
  reset.disabled = true
  summary.append(count, reset)
  let total = 0

  for (const product of products) {
    const row = document.createElement("div")
    row.setAttribute("data-row", product.id)
    const add = element("button", "add", "+")
    const remove = element("button", "remove", "-")
    const qty = element("span", "qty", "0")
    let quantity = 0
    function update(delta) {
      const next = change(quantity, delta, product.stock)
      total += next - quantity
      count.textContent = String(total)
      reset.disabled = total === 0
      quantity = next
      qty.textContent = String(quantity)
      add.disabled = quantity === product.stock
      remove.disabled = quantity === 0
    }
    update(0)
    add.addEventListener("click", () => update(1))
    remove.addEventListener("click", () => update(-1))
    reset.addEventListener("click", () => update(-quantity))
    row.append(element("span", "label", product.label), add, qty, remove)
    target.append(row)
  }
  target.append(summary)
  return () => target.replaceChildren()
}
