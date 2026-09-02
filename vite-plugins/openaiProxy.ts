import OpenAI from "openai";
import type { Connect, Plugin } from "vite";

interface RecognizeRequestBody {
  image?: string;
  hint?: string;
}

// gpt-5.4-nano: fastest of the tested candidates for this task (~0.8s) and
// answers directly. The gpt-5.6 tier are reasoning models that can burn the
// whole token budget on hidden reasoning before emitting visible text,
// which is a bad fit for a latency-sensitive single-character read.
const MODEL = "gpt-5.4-nano";

const SYSTEM_PROMPT = `You are a handwriting recognition system. You will be shown a small, \
cropped image containing exactly one handwritten character, drawn on a white background. \
Identify it and respond with ONLY that single character - no punctuation, quotes, \
markdown, or explanation. If genuinely nothing legible was drawn, respond with exactly: ?`;

async function readJsonBody(req: Connect.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf-8");
  return raw ? JSON.parse(raw) : {};
}

function firstCodePoint(text: string): string {
  return Array.from(text.trim())[0] ?? "";
}

/**
 * Dev-server-only middleware that proxies handwriting recognition requests to
 * the OpenAI API. The API key never reaches the browser: it lives in this
 * Node-side process, and the client only ever talks to the same-origin
 * /api/recognize route.
 */
export function openaiProxyPlugin(apiKey: string | undefined): Plugin {
  return {
    name: "openai-recognize-proxy",
    configureServer(server) {
      server.middlewares.use("/api/recognize", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method not allowed");
          return;
        }

        let body: RecognizeRequestBody;
        try {
          body = (await readJsonBody(req)) as RecognizeRequestBody;
        } catch {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "Invalid JSON body." }));
          return;
        }

        if (!body.image?.startsWith("data:image/")) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "Missing or malformed image data URL." }));
          return;
        }

        if (!apiKey) {
          res.statusCode = 401;
          res.end(
            JSON.stringify({
              error:
                "OpenAI API key missing. Set API_KEY in a .env file and restart the dev server.",
            }),
          );
          return;
        }

        try {
          const client = new OpenAI({ apiKey });
          const response = await client.chat.completions.create({
            model: MODEL,
            max_completion_tokens: 32,
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: body.hint
                      ? `${body.hint} Respond with only the single character.`
                      : "Respond with only the single character.",
                  },
                  { type: "image_url", image_url: { url: body.image } },
                ],
              },
            ],
          });

          const text = response.choices[0]?.message?.content ?? "";
          const character = firstCodePoint(text);

          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ character }));
        } catch (err) {
          console.error("[openai-recognize-proxy]", err);
          if (err instanceof OpenAI.AuthenticationError) {
            res.statusCode = 401;
            res.end(
              JSON.stringify({
                error: "OpenAI API key invalid. Check API_KEY in your .env file.",
              }),
            );
          } else if (err instanceof OpenAI.RateLimitError) {
            res.statusCode = 429;
            res.end(JSON.stringify({ error: "Rate limited — try again shortly." }));
          } else if (err instanceof OpenAI.APIError) {
            res.statusCode = err.status ?? 502;
            res.end(JSON.stringify({ error: err.message }));
          } else {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: "Recognition failed." }));
          }
        }
      });
    },
  };
}
