import assert from "node:assert/strict";

// Shared browser contract. The driver controls response delivery, not server commits.
export async function accept(driver) {
  const {
    open,
    click,
    read,
    owner,
    hold,
    release,
    settle,
    refresh,
    fail,
    leave,
    saved,
    external,
  } = driver;
  await open();
  assert.equal((await read()).total, 0);
  await hold("cart.save");
  await click("add", 0);
  assert.equal((await read()).total, 1);
  assert.equal((await read()).pending, true);
  await click("add", 1);
  assert.equal((await read()).total, 2);
  await settle();
  await refresh();
  await settle();
  assert.equal(
    (await read()).total,
    2,
    "a read can include the unacknowledged save",
  );
  await owner(1);
  await click("add", 1);
  await settle();
  assert.equal((await read()).total, 1);
  await release();
  await settle();
  assert.equal((await read()).total, 1);
  await owner(0);
  assert.equal((await read()).total, 2);
  assert.equal((await saved(0)).lines.length, 2);

  await hold("cart.get");
  await refresh();
  await click("add", 0);
  await settle();
  await release();
  await settle();
  assert.equal((await read()).total, 3);
  await fail("cart.save");
  await click("add", 0);
  await settle();
  assert.equal((await read()).total, 3);
  assert.ok((await read()).error);
  await hold("cart.save", true);
  await click("add", 0);
  await click("add", 1);
  await release();
  await settle();
  assert.deepEqual((await read()).quantities, [2, 2]);
  assert.equal((await read()).focus, "add:1");

  await fail("cart.checkout", true);
  await click("checkout");
  await settle();
  assert.equal((await read()).total, 4);
  assert.equal(
    (await saved(0)).lines.length,
    0,
    "the missing reply followed a commit",
  );
  assert.ok((await read()).error);
  await click("checkout");
  await settle();
  const receipt = await read();
  assert.equal(receipt.total, 0);
  assert.match(receipt.href, /^\/orders\/[\da-f-]+$/);
  assert.deepEqual(receipt.stock, [6, 10]);
  await owner(1);
  assert.equal((await read()).href, null);
  assert.equal((await read()).total, 1);
  await external(1, 9);
  await click("add", 1);
  await settle();
  assert.equal((await read()).error, "CART_CHANGED");
  assert.equal((await read()).total, 9);
  await click("checkout");
  await settle();
  assert.match((await read()).error, /INSUFFICIENT_STOCK/);
  assert.equal((await read()).total, 9);
  await owner(0);
  assert.equal((await read()).error, "");
  await hold("cart.save");
  await click("add", 0);
  await leave();
  await release();
  await settle();
  assert.equal(await read(), null);
  await open();
  assert.equal((await read()).total, 1);
  await leave();
}
