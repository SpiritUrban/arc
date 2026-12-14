import { confirm, edit, ledger, visible } from "./ledger.mjs";
import { merge } from "./catalog.mjs";

export function session(call, publish, max) {
  const accounts = new Map(),
    stock = new Map();
  let selected,
    disposed = false;
  const account = (owner) => accounts.get(owner);
  function emit() {
    if (disposed) return;
    const current = account(selected);
    const cart = visible(current, max);
    const rows = [...stock.values()].map((item) => {
      const quantity =
        cart?.lines.find((line) => line.sku === item.sku)?.quantity ?? 0;
      return {
        ...item,
        quantity,
        plus: !cart || current.ordering || quantity >= max,
        minus: !cart || current.ordering || !quantity,
      };
    });
    publish({
      rows,
      total: rows.reduce((n, row) => n + row.quantity, 0),
      pending: !!current.pending.length || current.ordering,
      blocked:
        !cart?.lines.length || !!current.pending.length || current.ordering,
      error: current.error,
      receipt: current.receipt,
    });
  }

  async function refresh(owner = selected) {
    const current = account(owner);
    try {
      const [cart, items] = await Promise.all([
        call("cart.get", owner, {}),
        call("stock.list", owner, {}),
      ]);
      if (disposed) return;
      // A read may already include the write whose acknowledgement is delayed.
      // Do not apply the same delta twice. Retain just the newest snapshot.
      if (!current.pending.length) confirm(current, cart);
      else if (!current.deferred || cart.revision > current.deferred.revision)
        current.deferred = cart;
      merge(stock, items);
    } catch (error) {
      current.error = error.message;
    }
    emit();
  }
  async function drain(owner) {
    const current = account(owner);
    while (!disposed && current.pending.length) {
      const input = edit(current.confirmed, current.pending[0], max);
      try {
        const saved = await call("cart.save", owner, input);
        confirm(current, saved);
      } catch (error) {
        current.error = error.message;
        if (error.message === "CART_CHANGED") await refresh(owner);
      }
      if (current.deferred) {
        confirm(current, current.deferred);
        current.deferred = null;
      }
      current.pending.shift();
      emit();
    }
  }
  return {
    select(owner) {
      selected = owner;
      if (!account(owner)) accounts.set(owner, ledger());
      emit();
      return refresh(owner);
    },
    refresh,
    change(sku, delta) {
      const current = account(selected);
      if (disposed || !current.confirmed || current.ordering) return;
      current.error = "";
      current.pending.push({ sku, delta });
      emit();
      if (current.pending.length === 1) return drain(selected);
    },
    async checkout() {
      const owner = selected,
        current = account(owner);
      if (
        disposed ||
        current.ordering ||
        current.pending.length ||
        !current.confirmed?.lines.length
      )
        return;
      const { revision } = current.confirmed;
      if (current.attempt?.revision !== revision)
        current.attempt = { revision, requestId: crypto.randomUUID() };
      current.error = "";
      current.ordering = true;
      emit();
      try {
        const result = await call("cart.checkout", owner, current.attempt);
        confirm(current, result.cart);
        merge(stock, result.stock);
        current.receipt = result.order.id;
      } catch (error) {
        current.error = error.message;
        if (error.message === "CART_CHANGED") await refresh(owner);
      } finally {
        current.ordering = false;
        emit();
      }
    },
    dispose() {
      disposed = true;
    },
  };
}
