---
title: "Node.js"
description: "Instrument Node.js applications with OpenTelemetry to send traces, metrics, and logs to the observability stack"
---

Send traces, metrics, and logs from a Node.js application to the stack's OpenTelemetry Collector. The example uses the Node.js SDK with automatic instrumentation for HTTP, Express, gRPC, and database clients.

## Prerequisites

- Node.js 22.15 or later for the SDK versions below.
- A running stack with the Collector's OTLP ports published to the host.

## Install dependencies

From your application's directory, install the Node SDK, its APIs, and the auto-instrumentation bundle:

```bash
npm install @opentelemetry/sdk-node@0.303 @opentelemetry/api@1.10 \
  @opentelemetry/auto-instrumentations-node@0.85
```

## SDK setup

For a CommonJS application running on the same host as the stack, set the service name and select the Collector's gRPC listener in your shell.

```bash
export OTEL_SERVICE_NAME=my-node-service
export OTEL_EXPORTER_OTLP_PROTOCOL=grpc
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
export OTEL_TRACES_EXPORTER=otlp
export OTEL_METRICS_EXPORTER=otlp
export OTEL_LOGS_EXPORTER=otlp
```

To use HTTP instead, change both the protocol and the base URL. The SDK appends the path for each signal.

```bash
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

Create `tracing.cjs`. Load it before your application imports its HTTP server or database clients so the instrumentation can attach to those libraries.

```javascript
const { startNodeSdk } = require("@opentelemetry/sdk-node");
const {
  getNodeAutoInstrumentations,
} = require("@opentelemetry/auto-instrumentations-node");

const sdk = startNodeSdk({
  instrumentations: getNodeAutoInstrumentations(),
});

let pendingShutdown;
function shutdown() {
  pendingShutdown ??= sdk.shutdown();
  return pendingShutdown;
}

process.once("beforeExit", () => shutdown().catch(console.error));
module.exports = { shutdown };
```

The `beforeExit` handler flushes telemetry when the event loop drains. For a long-running server, call `await require("./tracing.cjs").shutdown()` in your graceful shutdown handler after in-flight requests finish.

### Check all three signals

Save this as `check.cjs` and run `node --require ./tracing.cjs check.cjs` from the same shell. The process exports a span, a counter, and a log record under `my-node-service`. The log uses the OpenTelemetry Logs API because plain `console.log` output does not automatically become an OTLP log record.

```javascript
const { trace, metrics, logs } = require("@opentelemetry/api");

trace.getTracer("check").startActiveSpan("check-request", (span) => {
  metrics.getMeter("check").createCounter("check.requests").add(1);
  logs.getLogger("check").emit({ body: "check complete" });
  span.end();
});
```

## Auto-instrumentation

Preload the same file when starting your application:

```bash
node --require ./tracing.cjs app.js
```

For example, to enable only HTTP and Express instrumentation, set `OTEL_NODE_ENABLED_INSTRUMENTATIONS=http,express` before starting Node.js. See the [OpenTelemetry Node.js guide](https://opentelemetry.io/docs/languages/js/getting-started/nodejs/) for framework setup and module loading.

## Manual instrumentation

### Creating spans

```javascript
const { trace } = require("@opentelemetry/api");

const tracer = trace.getTracer("my-module");

async function processOrder(orderId) {
  return tracer.startActiveSpan("process_order", async (span) => {
    try {
      span.setAttribute("order.id", orderId);

      // Child span
      await tracer.startActiveSpan("validate_payment", async (child) => {
        await validatePayment(orderId);
        child.end();
      });

      span.addEvent("order_processed", { "order.id": orderId });
    } catch (err) {
      span.recordException(err);
      span.setStatus({ code: 2, message: err.message }); // ERROR
      throw err;
    } finally {
      span.end();
    }
  });
}
```

### Recording metrics

```javascript
const { metrics } = require("@opentelemetry/api");

const meter = metrics.getMeter("my-module");

const requestCounter = meter.createCounter("http.server.request_count", {
  description: "Number of HTTP requests",
  unit: "1",
});

const requestDuration = meter.createHistogram("http.server.duration", {
  description: "HTTP request duration",
  unit: "ms",
});

function handleRequest(req, res) {
  requestCounter.add(1, { "http.method": req.method, "http.route": req.path });
  const start = Date.now();
  // ... handle request
  requestDuration.record(Date.now() - start, {
    "http.method": req.method,
    "http.route": req.path,
  });
}
```

## Framework integration

The preload above instruments supported HTTP and Express modules. Start the SDK once per process and load your framework after it. For Fastify-specific spans, follow the [Fastify OpenTelemetry plugin guide](https://github.com/fastify/otel).

### Next.js

For Next.js applications, initialize the SDK in an `instrumentation.ts` file:

```typescript
// instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./tracing.cjs");
  }
}
```

## Environment variables

| Variable | Description | Example |
|----------|-------------|---------|
| `OTEL_SERVICE_NAME` | Service name | `my-node-service` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Collector endpoint | `http://localhost:4317` |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | Export protocol | `grpc` |
| `OTEL_TRACES_SAMPLER` | Sampler type | `parentbased_traceidratio` |
| `OTEL_TRACES_SAMPLER_ARG` | Sampler argument | `0.1` |
| `OTEL_NODE_ENABLED_INSTRUMENTATIONS` | Comma-separated list of instrumentations to enable | `http,express` |
| `OTEL_NODE_DISABLED_INSTRUMENTATIONS` | Comma-separated list of instrumentations to disable | `fs,dns` |
| `NODE_OPTIONS` | Load tracing at startup | `--require ./tracing.cjs` |

## Related links

- [TypeScript SDK](/docs/send-data/ai-agents/typescript/) - purpose-built instrumentation for AI agent applications
- [Applications overview](/docs/send-data/applications/)
- [Auto-instrumentation](/docs/send-data/opentelemetry/auto-instrumentation/)
- [Manual instrumentation](/docs/send-data/opentelemetry/manual-instrumentation/)
- [OpenTelemetry JavaScript documentation](https://opentelemetry.io/docs/languages/js/) -- Official OTel JS/Node.js SDK reference
- [Node.js instrumentation libraries](https://opentelemetry.io/ecosystem/registry/?language=js&component=instrumentation) -- Available auto-instrumentation packages
