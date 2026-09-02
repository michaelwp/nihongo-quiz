import { promises as fs } from "node:fs";
import path from "node:path";
import type { Connect, Plugin } from "vite";

async function readJsonBody(req: Connect.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf-8");
  return raw ? JSON.parse(raw) : [];
}

/**
 * Dev-server-only middleware that persists a JSON array to a file on disk at
 * the given route, so data survives dev-server restarts instead of living
 * only in one browser's localStorage (which goes stale if the dev server
 * ever comes back up on a different port/origin).
 */
export function jsonFileStorePlugin(
  pluginName: string,
  route: string,
  relativeFilePath: string,
): Plugin {
  const dataFile = path.resolve(process.cwd(), relativeFilePath);

  async function readFile(): Promise<unknown> {
    try {
      const raw = await fs.readFile(dataFile, "utf-8");
      return JSON.parse(raw);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  return {
    name: pluginName,
    configureServer(server) {
      server.middlewares.use(route, async (req, res) => {
        if (req.method === "GET") {
          try {
            const data = await readFile();
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(data));
          } catch (err) {
            console.error(`[${pluginName}] read failed`, err);
            res.statusCode = 500;
            res.end(JSON.stringify({ error: "Could not read data file." }));
          }
          return;
        }

        if (req.method === "POST") {
          let body: unknown;
          try {
            body = await readJsonBody(req);
          } catch {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Invalid JSON body." }));
            return;
          }
          if (!Array.isArray(body)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Expected a JSON array." }));
            return;
          }
          try {
            await fs.mkdir(path.dirname(dataFile), { recursive: true });
            await fs.writeFile(dataFile, JSON.stringify(body, null, 2));
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            console.error(`[${pluginName}] write failed`, err);
            res.statusCode = 500;
            res.end(JSON.stringify({ error: "Could not save data file." }));
          }
          return;
        }

        res.statusCode = 405;
        res.end("Method not allowed");
      });
    },
  };
}
