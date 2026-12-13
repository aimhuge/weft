import { SeverityNumber } from "@opentelemetry/api";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { serverPosthogConfig } from "@/lib/analytics-server";

// PostHog logs from the deployed Weft only; a local board never calls home (lib/analytics-gate.ts).
const posthog = serverPosthogConfig();

export const posthogLoggerProvider = posthog
  ? new LoggerProvider({
      resource: resourceFromAttributes({ "service.name": "weft" }),
      processors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${posthog.host.replace(/\/$/, "")}/i/v1/logs`,
            headers: {
              Authorization: `Bearer ${posthog.token}`,
              "Content-Type": "application/json",
            },
          }),
        }),
      ],
    })
  : null;

const posthogLogger = posthogLoggerProvider?.getLogger("weft.posthog");

type PostHogLogAttributes = Record<string, boolean | number | string>;

// This isolated logger intentionally excludes the application's existing console output.
export function emitPostHogLog(message: string, attributes: PostHogLogAttributes) {
  posthogLogger?.emit({ body: message, severityNumber: SeverityNumber.INFO, attributes });
}

export async function flushPostHogLogs() {
  await posthogLoggerProvider?.forceFlush();
}

export async function register() {
  // Card dev servers a previous Weft left running (a crash, a hard kill, a restart that skipped the exit hook) end
  // before this one serves the board (lib/dev-groups.ts). Never on Vercel, which starts no dev servers.
  if (process.env.NEXT_RUNTIME === "nodejs" && !process.env.VERCEL) {
    const { ledgerFile, reapLeftovers } = await import("@/lib/dev-groups");
    const reaped = reapLeftovers(ledgerFile());
    if (reaped.length) console.log(`[weft] ended ${reaped.length} dev server(s) a previous run left behind: ${reaped.map((g) => g.command).join(", ")}`);
  }
  // Keep this provider dedicated to the purpose-written PostHog log lines above.
  // The packaged server ends when Electron is gone, with its CLIs (lib/parent-watch.ts).
  if (process.env.NEXT_RUNTIME === "nodejs" && (process.env.WEFT_PARENT_PID || process.env.ELECTRON_RUN_AS_NODE)) {
    const { watchParent } = await import("@/lib/parent-watch");
    watchParent();
  }
}
