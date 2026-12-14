export interface TraceToken {
  traceId: string;
  parentId?: string;
}
export interface BrowserEvent {
  source: "browser";
  type: string;
  node: string;
  traceId?: string;
  spanId?: string;
  parentId?: string;
  time: number;
  duration?: number;
  outcome?: "ok" | "business_error" | "fault" | "cancelled";
  data?: unknown;
}
export function identity(): string {
  const { crypto } = globalThis as unknown as {
    crypto: { randomUUID?(): string; getRandomValues(bytes: Uint8Array): Uint8Array };
  };
  if (crypto.randomUUID) return crypto.randomUUID();

  // Some browser contexts expose random bytes but no UUID helper.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
export interface WebTelemetry {
  emit(event: BrowserEvent): void;
}
export const silentTelemetry: WebTelemetry = { emit() {} };
export function browserEvent(
  telemetry: WebTelemetry,
  node: string,
  type: string,
  trace?: TraceToken,
  extra: Partial<BrowserEvent> = {},
) {
  telemetry.emit({
    source: "browser",
    type,
    node,
    time: Date.now(),
    ...trace,
    ...extra,
  });
}
