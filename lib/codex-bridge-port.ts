// A desktop card posts hooks and MCP calls back to Next. The worker daemon has its own loopback
// listener in the process holding its card registrations. A worker without one must fail closed.
let workerPort = "";

export function codexBridgePort() {
  return process.env.WEFT_WORKER === "1" ? workerPort : process.env.PORT;
}

export function registerWorkerCliPort(port: number) {
  const value = String(port);
  workerPort = value;
  return () => { if (workerPort === value) workerPort = ""; };
}
