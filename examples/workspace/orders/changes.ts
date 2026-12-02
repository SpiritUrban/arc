import { remoteClient } from "@arc/framework/fullstack";
import { stock } from "../cart/client.ts";
import { selectedUser } from "../user-selection.ts";
import { ordersData, ordersHistory, ordersPageData } from "./client.ts";
import { WorkspaceChanges } from "./contracts.ts";

export function workspaceChanges() {
  const orderTargets = [ordersData, ordersHistory, ordersPageData].map((query) => query.revalidatePartition());
  const stockTarget = stock.revalidatePartition();
  const client = remoteClient(WorkspaceChanges, {
    id: "workspace.changes.remote",
    fetch(url, init) {
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${selectedUser()}`);
      return fetch(url, { ...init, headers });
    },
  });

  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  let knownOrders: number | undefined;
  let knownStock: number | undefined;
  let epoch: string | undefined;
  function cancelPoll() {
    request?.abort();
    clearTimeout(timer);
  }

  async function poll() {
    const controller = new AbortController();
    request = controller;
    const trace = { traceId: crypto.randomUUID() };
    const result = await client.call({}, { signal: controller.signal, trace });
    if (controller.signal.aborted) return;
    if (result.ok) {
      const next = result.value;
      if (epoch !== next.epoch || knownOrders !== next.orders) {
        for (const target of orderTargets) target.capture()(undefined, trace);
      }
      if (epoch !== next.epoch || knownStock !== next.stock) stockTarget.capture()(undefined, trace);
      epoch = next.epoch;
      knownOrders = next.orders;
      knownStock = next.stock;
    }
    timer = setTimeout(poll, 1000);
  }

  return {
    id: "workspace.changes.watch",
    kind: "web-resource" as const,
    runtime: "browser" as const,
    relations: [
      { to: client, kind: "DEPENDS_ON" as const },
      ...[...orderTargets, stockTarget].map(({ target }) => ({ to: target, kind: "INVALIDATES" as const })),
    ],
    activate(telemetry: Parameters<typeof client.activate>[0]) {
      if (typeof window === "undefined" || new URL(window.location.href).searchParams.get("updates") !== "server")
        return;
      client.activate(telemetry);
      stop = selectedUser.subscribe(() => {
        cancelPoll();
        knownOrders = undefined;
        void poll();
      });
      void poll();
    },
    dispose() {
      stop?.();
      cancelPoll();
    },
  };
}
