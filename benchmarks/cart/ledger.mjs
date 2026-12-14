// Confirmed cart plus the ordered intentions that have no answer yet.
export function edit(cart, { sku, delta }, max) {
  const old = cart.lines.find((line) => line.sku === sku)?.quantity ?? 0;
  const quantity = Math.min(max, Math.max(0, old + delta));
  const lines = cart.lines.filter((line) => line.sku !== sku);
  if (quantity) lines.push({ sku, quantity });
  return { revision: cart.revision, lines };
}

export function ledger() {
  return {
    confirmed: null,
    pending: [],
    error: "",
    receipt: "",
    attempt: null,
    ordering: false,
  };
}

export function confirm(account, cart) {
  if (!account.confirmed || cart.revision > account.confirmed.revision)
    account.confirmed = cart;
}

export function visible(account, max) {
  return account.pending.reduce(
    (cart, intent) => edit(cart, intent, max),
    account.confirmed,
  );
}
