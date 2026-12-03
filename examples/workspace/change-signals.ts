import { state } from "@arc/framework/web";

export const ordersChanged = state({ id: "workspace.orders-changed", initial: 0 });
export const stockChanged = state({ id: "workspace.stock-changed", initial: 0 });
export const serverUpdatesActive = state({ id: "workspace.server-updates-active", initial: false });

export const refreshOnWorkspaceVisible = () => !serverUpdatesActive();
