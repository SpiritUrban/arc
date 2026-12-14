/** @jsxRuntime automatic */
/** @jsxImportSource @arc/framework/web */
// Interpreted once with ARC projections or once at build time with field tokens.
export function productRow(field, index, change) {
  return (
    <li>
      <strong>{field("product")}</strong>
      <span data-stock="">{field("available")}</span>
      <span data-qty="">{field("quantity")}</span>
      <button
        data-remove={index}
        bind:disabled={field("minus")}
        onClick={change(-1)}
      >
        −
      </button>
      <button
        data-add={index}
        bind:disabled={field("plus")}
        onClick={change(1)}
      >
        +
      </button>
    </li>
  );
}
