import { productRow } from "./row.jsx";
import assert from "node:assert/strict";
import { quantityLimits } from "../../examples/workspace/orders/contracts.ts";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const base = fileURLToPath(new URL("./", import.meta.url));
// Closed grammar for the lab. Reject unexpected JSX instead of guessing
// about arbitrary closures, dynamic attributes or unsafe HTML.
function generate() {
  const token = Symbol();
  const row = productRow(
    (key) => ({ key }),
    token,
    (delta) => ({ delta }),
  );
  assert.equal(row.tag, "li");
  const writes = [];
  const names = [];
  const markup = row.props.children
    .map(({ tag, props }, i) => {
      assert.ok(["span", "button", "strong"].includes(tag));
      const { children, onClick, "bind:disabled": disabled, ...attrs } = props;
      const field = disabled ?? children;
      assert.match(field.key, /^[a-z]+$/);
      const prop = disabled ? "disabled" : "textContent";
      names.push("n" + i);
      writes.push(
        `if(last?.${field.key}!==row.${field.key})n${i}.${prop}=row.${field.key};`,
      );
      const attr = Object.keys(attrs)[0];
      assert.ok(Object.keys(attrs).length <= 1);
      if (attr) assert.match(attr, /^data-(stock|qty|add|remove)$/);
      if (tag === "button") {
        assert.equal(attrs[attr], token);
        assert.equal(onClick.delta, attr === "data-add" ? 1 : -1);
        assert.ok(disabled && ["−", "+"].includes(children));
      } else assert.ok(!onClick && !disabled && (!attr || attrs[attr] === ""));
      return `<${tag}${attr ? " " + attr : ""}>${disabled ? children : ""}</${tag}>`;
    })
    .join("");
  return `import {shell} from "./shell.mjs";
    export function renderer(target,initial,actions){
      return shell(target,initial,actions,([${names}])=>{
        let last;
        return row=>{${writes.join("\n")}last=row};
      },${JSON.stringify(markup)});
    }`;
}

export async function compile(stack) {
  const start = performance.now();
  const generated = stack === "generated" ? generate() : "";
  const {
    outputFiles: [file],
    metafile,
  } = await build({
    entryPoints: [base + "app.mjs"],
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
    globalName: "cartLab",
    format: "iife",
    conditions: ["arc-source"],
    jsx: "automatic",
    jsxImportSource: "@arc/framework/web",
    plugins: [
      {
        name: "cart-experiment",
        setup(builder) {
          // Resolve the single immutable limit used by this entry. Keep full
          // schema validation on the Workspace server.
          if (generated || stack === "projected")
            builder.onResolve({ filter: /orders\/contracts\.ts$/ }, (args) =>
              args.importer === base + "app.mjs"
                ? { path: "limit", namespace: "policy" }
                : undefined,
            );
          builder.onLoad({ filter: /.*/, namespace: "policy" }, () => ({
            contents: `export const quantityLimits=${JSON.stringify(quantityLimits)}`,
          }));
          builder.onResolve({ filter: /^renderer$/ }, () =>
            generated
              ? { path: "row", namespace: "generated" }
              : { path: base + (stack === "arc" ? "arc.jsx" : "manual.mjs") },
          );
          builder.onLoad({ filter: /.*/, namespace: "generated" }, () => ({
            contents: generated,
            resolveDir: base,
          }));
        },
      },
    ],
  });
  const inputs = Object.values(metafile.outputs)[0].inputs;
  return {
    code: file.text,
    ms: performance.now() - start,
    bytes: file.contents.length,
    generated: Buffer.byteLength(generated),
    engine: Object.entries(inputs).reduce(
      (n, [p, v]) => n + (p.includes("framework/") ? v.bytesInOutput : 0),
      0,
    ),
  };
}
