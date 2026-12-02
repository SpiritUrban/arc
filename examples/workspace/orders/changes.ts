import { remoteClient } from "@arc/framework/fullstack";
import { batch, withWriteTrace } from "@arc/framework/web";
import { ordersChanged, stockChanged } from "../change-signals.ts";
import { selectedUser } from "../user-selection.ts";
import { WorkspaceChanges } from "./contracts.ts";

function createWorkspaceChanges() {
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
      withWriteTrace(trace, () => batch(() => {
        if (epoch !== next.epoch || knownOrders !== next.orders) ordersChanged.update((count) => count + 1);
        if (epoch !== next.epoch || knownStock !== next.stock) stockChanged.update((count) => count + 1);
      }));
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
      { to: ordersChanged, kind: "UPDATES" as const },
      { to: stockChanged, kind: "UPDATES" as const },
    ],
    activate(telemetry: Parameters<typeof client.activate>[0]) {
      if (stop || typeof window === "undefined" ||
          new URL(window.location.href).searchParams.get("updates") !== "server")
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
      stop = undefined;
      cancelPoll();
      knownOrders = undefined;
      knownStock = undefined;
      epoch = undefined;
    },
  };
}

// ARC's route graphs refer to the same watcher as the mounted orders layout.
export const workspaceChanges = createWorkspaceChanges();
