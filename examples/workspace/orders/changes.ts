import { remoteClient } from "@arc/framework/fullstack";
import { batch, withWriteTrace } from "@arc/framework/web";
import { ordersChanged, serverUpdatesActive, stockChanged } from "../change-signals.ts";
import { selectedUser } from "../user-selection.ts";
import { WorkspaceChanges } from "./contracts.ts";

const pollInterval = 1000;
const maxPollInterval = 8000;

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
  let delay = pollInterval;
  let refreshOnPollFailure = false;
  function cancelPoll() {
    request?.abort();
    clearTimeout(timer);
  }

  function restartPolling() {
    cancelPoll();
    if (document.visibilityState === "visible") void poll();
  }

  function refreshAfterVisibilityChange() {
    refreshOnPollFailure = document.visibilityState === "visible";
    restartPolling();
  }

  async function poll() {
    const controller = new AbortController();
    request = controller;
    const trace = { traceId: crypto.randomUUID() };
    const result = await client.call({}, { signal: controller.signal, trace });
    if (controller.signal.aborted) return;
    const refreshOnFailure = refreshOnPollFailure;
    refreshOnPollFailure = false;
    if (result.ok) {
      delay = pollInterval;
      const next = result.value;
      withWriteTrace(trace, () => batch(() => {
        if (epoch !== next.epoch || knownOrders !== next.orders) ordersChanged.update((count) => count + 1);
        if (epoch !== next.epoch || knownStock !== next.stock) stockChanged.update((count) => count + 1);
      }));
      epoch = next.epoch;
      knownOrders = next.orders;
      knownStock = next.stock;
    } else {
      delay = Math.min(delay * 2, maxPollInterval);
      if (refreshOnFailure) {
        // The regular visibility refresh is disabled while this watcher is active.
        withWriteTrace(trace, () => batch(() => {
          ordersChanged.update((count) => count + 1);
          stockChanged.update((count) => count + 1);
        }));
      }
    }
    timer = setTimeout(poll, delay);
  }

  return {
    id: "workspace.changes.watch",
    kind: "web-resource" as const,
    runtime: "browser" as const,
    relations: [
      { to: client, kind: "DEPENDS_ON" as const },
      { to: ordersChanged, kind: "UPDATES" as const },
      { to: stockChanged, kind: "UPDATES" as const },
      { to: serverUpdatesActive, kind: "UPDATES" as const },
    ],
    activate(telemetry: Parameters<typeof client.activate>[0]) {
      if (stop || typeof window === "undefined" ||
          new URL(window.location.href).searchParams.get("updates") !== "server")
        return;
      client.activate(telemetry);
      serverUpdatesActive.set(true);
      stop = selectedUser.subscribe(() => {
        knownOrders = undefined;
        delay = pollInterval;
        restartPolling();
      });
      document.addEventListener("visibilitychange", refreshAfterVisibilityChange);
      window.addEventListener("online", restartPolling);
      restartPolling();
    },
    dispose() {
      if (stop) serverUpdatesActive.set(false);
      stop?.();
      stop = undefined;
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", refreshAfterVisibilityChange);
      if (typeof window !== "undefined")
        window.removeEventListener("online", restartPolling);
      cancelPoll();
      knownOrders = undefined;
      knownStock = undefined;
      epoch = undefined;
      delay = pollInterval;
      refreshOnPollFailure = false;
    },
  };
}

// ARC's route graphs refer to the same watcher as the mounted orders layout.
export const workspaceChanges = createWorkspaceChanges();
