import { createHash } from "node:crypto";
import { importApplication } from "../framework/src/fullstack/reactive-jsx.ts";
import { compileArchitecture, type GraphDefinition } from "../framework/src/neutral/graph.ts";

function measure(name: string, roots: GraphDefinition[], rounds: number) {
  const graph = compileArchitecture(roots);
  const digest = createHash("sha256").update(JSON.stringify(graph)).digest("hex").slice(0, 16);
  const samples = [];
  for (let sample = -5; sample < 15; sample++) {
    const start = performance.now();
    for (let i = 0; i < rounds; i++) compileArchitecture(roots);
    if (sample >= 0) samples.push((performance.now() - start) / rounds);
  }
  samples.sort((a, b) => a - b);
  console.log(name, graph.nodes.length, graph.edges.length, digest, samples[7].toFixed(4), "ms");
}

const entry = new URL("../examples/workspace/app.ts", import.meta.url);
const { createApp } = await importApplication(entry) as typeof import("../examples/workspace/app.ts");
const app = createApp();
try {
  await app.compile({ entry });
  measure("Workspace web", app.webNodes(), 10);
} finally {
  await app.close();
}
for (const count of [10, 1000, 3000]) {
  const source: GraphDefinition = { id: "shared", kind: "state" };
  const roots = Array.from({ length: count }, (_, index): GraphDefinition => ({
    id: "field." + index,
    kind: "derived",
    dependencies: [source, source],
  }));
  measure("fan-out", roots, count === 10 ? 500 : count === 1000 ? 3 : 1);
}
