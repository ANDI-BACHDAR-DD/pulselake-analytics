import { createServer, type Server } from "node:http";
import { Redis as IORedis } from "ioredis";

/**
 * A small stand-in for Upstash's REST API in front of a real redis-server, so the tests run the same @upstash/redis
 * client and the same Lua scripts as production, against real Redis semantics. Implements the three endpoints the
 * client uses: a single command, /pipeline and /multi-exec.
 */
export function startUpstashShim(redisUrl: string, port: number): Promise<{ close: () => Promise<void> }> {
  const redis = new IORedis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 1 });
  // The client asks for base64 so that binary values survive JSON. Every string in a result is encoded, "OK" too.
  const encode = (value: unknown, base64: boolean): unknown =>
    typeof value === "string" && base64 ? Buffer.from(value).toString("base64")
      : Array.isArray(value) ? value.map((v) => encode(v, base64)) : value;
  const run = async (command: unknown[], base64: boolean) => {
    try {
      const [name, ...args] = command.map(String);
      return { result: encode(await redis.call(name!, ...args), base64) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  };

  const server: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString() || "null") as unknown[];
    const base64 = String(request.headers["upstash-encoding"] ?? "").toLowerCase() === "base64";
    const path = (request.url ?? "/").replace(/\/+$/, "");
    let status = 200;
    let payload: unknown;
    if (path.endsWith("/pipeline") || path.endsWith("/multi-exec")) {
      payload = [];
      for (const command of body as unknown[][]) (payload as unknown[]).push(await run(command, base64));
    } else {
      payload = await run(body, base64);
      if ((payload as { error?: string }).error) status = 400;
    }
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(payload));
  });

  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({
    close: async () => {
      await new Promise((done) => server.close(done));
      redis.disconnect();
    },
  })));
}
