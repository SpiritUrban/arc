/** @jsxImportSource react */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { change } from "./policy.js";

function Counter({ products }) {
  const empty = () => products.map(() => 0);
  const [quantities, setQuantities] = useState(empty);
  const total = quantities.reduce((sum, value) => sum + value, 0);

  function update(index, delta) {
    setQuantities(values => values.map((value, i) =>
      i === index ? change(value, delta, products[index].stock) : value
    ));
  }

  return (
    <>
      {products.map(({ id, label, stock }, index) => (
        <div key={id} data-row={id}>
          <span data-label="">{label}</span>
          <button data-add="" disabled={quantities[index] === stock} onClick={() => update(index, 1)}>+</button>
          <span data-qty="">{quantities[index]}</span>
          <button data-remove="" disabled={quantities[index] === 0} onClick={() => update(index, -1)}>−</button>
        </div>
      ))}
      <div>
        <span data-total="">{total}</span>
        <button data-reset="" disabled={total === 0} onClick={() => setQuantities(empty())}>Reset</button>
      </div>
    </>
  );
}

export function mount(target, products) {
  const root = createRoot(target);
  root.render(<Counter products={products} />);
  return () => root.unmount();
}
