import { derive, state } from "../framework/src/web/reactive.ts";

if (!global.gc) throw new Error("Run Node with --expose-gc");
const source = state({ id: "valid", initial: 1 });
function attempt(count: number) {
  for (let index = 0; index < count; index++) {
    try {
      derive("invalid", [source, null as never], () => 0);
    } catch (error) {
      if (error instanceof Error && error.message.includes("ARC-WEB-202")) continue;
      throw error;
    }
    throw new Error("Invalid dependency accepted");
  }
}
attempt(500);
global.gc();
const before = process.memoryUsage().heapUsed;
const linked = source._children.size;
attempt(10000);
global.gc();
console.log({
  retainedHeapDelta: process.memoryUsage().heapUsed - before,
  addedChildren: source._children.size - linked,
});
source.dispose();
