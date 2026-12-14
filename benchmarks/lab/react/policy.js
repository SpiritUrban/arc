export function change(quantity, delta, stock) {
  return Math.max(0, Math.min(stock, quantity + delta));
}

export const decrement = (quantity) => change(quantity, -1, Infinity);
