import { execFileSync } from "node:child_process";

// Include Node startup, tsx, loading Workspace contracts and the shared
// compiler, generation, bundling and shutdown. OS caches remain warm.
const stacks = ["arc", "manual", "projected", "generated"];
for (let i = 0; i < stacks.length; i++) {
  const times = {};
  for (const stack of stacks.slice(i).concat(stacks.slice(0, i))) {
    const start = performance.now();
    execFileSync(process.execPath, [
      "--conditions=arc-source",
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `import {compile} from "./benchmarks/cart/build.mjs"; await compile("${stack}")`,
    ]);
    times[stack] = Math.round(performance.now() - start);
  }
  console.log(times);
}
