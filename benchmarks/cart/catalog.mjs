export function merge(stock, incoming) {
  for (const item of incoming) {
    const current = stock.get(item.sku);
    if (!current || current.revision < item.revision) stock.set(item.sku, item);
  }
}
