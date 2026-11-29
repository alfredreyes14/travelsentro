/**
 * Fake versions of the outside services the app talks to, for the
 * end-to-end tests. The app is pointed here with RESEND_BASE_URL,
 * SEMAPHORE_ENDPOINT and META_GRAPH_URL (see playwright.config.ts).
 *
 *   /resend/*      Resend: accepts emails, returns ids
 *   /semaphore     Semaphore SMS: accepts texts
 *   /graph/v25.0/* Meta Graph API: Messenger conversations and lead ad
 *                  forms/leads (set by tests)
 *   /turnstile/siteverify  Cloudflare Turnstile: token "e2e-pass" passes
 *                  (as the inquiry form), "e2e-pass-documents" passes as the
 *                  document upload page, "e2e-other-action" passes for
 *                  another form, "e2e-down" answers 500, anything else fails
 *   /s3/{bucket}/{key}  S3 (Cloudflare R2): PUT, HEAD, GET, DELETE objects
 *                  in memory; signatures aren't checked
 *
 * Tests read what was "sent" and set up Messenger chats through:
 *   GET  /__requests          everything received so far
 *   POST /__reset             forget requests, clear chats
 *   POST /__conversations     the chats the Conversations API returns
 *   POST /__lead-forms        { forms: [{ id, name, leads }], error? }: the
 *                             lead forms and leads the lead sync reads; with
 *                             `error`, every lead request fails with it
 */
import { createServer, type IncomingMessage } from "node:http";

const PORT = Number(process.env.MOCK_PORT ?? 4010);

type Recorded = { method: string; path: string; body: unknown; at: string };
let requests: Recorded[] = [];
let conversations: unknown[] = [];
type LeadForm = { id: string; name: string; leads: unknown[] };
let leadForms: { forms: LeadForm[]; error?: { status: number; body: unknown } } = { forms: [] };
let nextId = 1;
const objects = new Map<string, { body: Buffer; contentType: string; lastModified: Date }>();

const xmlEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function readRaw(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return Object.fromEntries(new URLSearchParams(text));
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

  // ---- S3 (R2). Browsers PUT here straight from the app's pages.
  if (url.pathname.startsWith("/s3/")) {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "PUT, GET, HEAD, DELETE");
    res.setHeader("access-control-allow-headers", "*");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    let key = decodeURIComponent(url.pathname.slice("/s3/".length));
    // GET /s3/{bucket}/?list-type=2&prefix=...: ListObjectsV2.
    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      key = key.replace(/\/$/, "");
      const prefix = `${key}/${url.searchParams.get("prefix") ?? ""}`;
      const items = [...objects.entries()].filter(([k]) => k.startsWith(prefix));
      const contents = items
        .map(
          ([k, o]) =>
            `<Contents><Key>${xmlEscape(k.slice(key.length + 1))}</Key><LastModified>${o.lastModified.toISOString()}</LastModified><Size>${o.body.length}</Size></Contents>`
        )
        .join("");
      res.writeHead(200, { "content-type": "application/xml" });
      return void res.end(
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${key}</Name><KeyCount>${items.length}</KeyCount><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`
      );
    }
    if (req.method === "PUT") {
      const body = await readRaw(req);
      objects.set(key, {
        body,
        contentType: String(req.headers["content-type"] ?? "application/octet-stream"),
        lastModified: new Date(),
      });
      return void res.writeHead(200, { etag: `"${nextId++}"` }).end();
    }
    const stored = objects.get(key);
    if (req.method === "DELETE") {
      objects.delete(key);
      return void res.writeHead(204).end();
    }
    if (!stored) return void res.writeHead(404, { "content-type": "application/xml" }).end("<Error><Code>NoSuchKey</Code></Error>");
    res.writeHead(200, {
      "content-type": url.searchParams.get("response-content-type") ?? stored.contentType,
      "content-length": String(stored.body.length),
    });
    return void res.end(req.method === "HEAD" ? undefined : stored.body);
  }
  // Test control: { key, hoursAgo } makes a stored file look older.
  if (url.pathname === "/__objects/age" && req.method === "POST") {
    const { key, hoursAgo } = JSON.parse((await readRaw(req)).toString("utf8")) as { key: string; hoursAgo: number };
    const stored = objects.get(key);
    if (stored) stored.lastModified = new Date(Date.now() - hoursAgo * 3_600_000);
    return void res.writeHead(stored ? 200 : 404).end();
  }
  if (url.pathname === "/__objects") {
    return void res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify([...objects.entries()].map(([key, o]) => ({ key, size: o.body.length, contentType: o.contentType }))));
  }

  const body = await readBody(req);
  const json = (status: number, payload: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  };

  // ---- test controls
  if (url.pathname === "/__requests") return json(200, requests);
  if (url.pathname === "/__reset") {
    requests = [];
    conversations = [];
    leadForms = { forms: [] };
    return json(200, { ok: true });
  }
  if (url.pathname === "/__lead-forms") {
    leadForms = (body as typeof leadForms) ?? { forms: [] };
    return json(200, { ok: true });
  }
  if (url.pathname === "/__conversations") {
    conversations = (body as unknown[]) ?? [];
    return json(200, { ok: true });
  }
  if (url.pathname === "/health") return json(200, { ok: true });

  requests.push({ method: req.method ?? "GET", path: url.pathname + url.search, body, at: new Date().toISOString() });

  // ---- Resend
  if (url.pathname === "/resend/emails/batch") {
    const items = Array.isArray(body) ? body : [];
    return json(200, { data: items.map(() => ({ id: `mock_email_${nextId++}` })), errors: [] });
  }
  if (url.pathname === "/resend/emails") {
    return json(200, { id: `mock_email_${nextId++}` });
  }

  // ---- Semaphore
  if (url.pathname === "/semaphore") {
    const numbers = String((body as Record<string, string>)?.number ?? "").split(",");
    return json(
      200,
      numbers.map((number) => ({
        message_id: String(nextId++),
        recipient: number,
        message: (body as Record<string, string>)?.message ?? "",
        sender_name: "TEST",
        network: "Globe",
        status: "Queued",
        created_at: new Date().toISOString(),
      }))
    );
  }

  // ---- Cloudflare Turnstile
  if (url.pathname === "/turnstile/siteverify") {
    const token = String((body as Record<string, string>)?.response ?? "");
    if (token === "e2e-down") return json(500, { error: "down" });
    if (token === "e2e-pass" || token === "e2e-pass-documents" || token === "e2e-other-action") {
      return json(200, {
        success: true,
        "error-codes": [],
        action: token === "e2e-pass" ? "inquiry" : token === "e2e-pass-documents" ? "documents" : "newsletter",
        hostname: "localhost",
      });
    }
    return json(200, { success: false, "error-codes": ["invalid-input-response"] });
  }

  // ---- Meta Graph API
  if (url.pathname.endsWith("/conversations")) {
    return json(200, { data: conversations });
  }
  if (url.pathname.endsWith("/leadgen_forms") || url.pathname.endsWith("/leads")) {
    if (leadForms.error) return json(leadForms.error.status, leadForms.error.body);
    if (url.pathname.endsWith("/leadgen_forms")) {
      return json(200, { data: leadForms.forms.map(({ id, name }) => ({ id, name, status: "ACTIVE" })) });
    }
    // /graph/v25.0/{form-id}/leads, in pages of 100 like Meta.
    const formId = url.pathname.split("/").at(-2);
    const leads = leadForms.forms.find((f) => f.id === formId)?.leads ?? [];
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const next = offset + 100 < leads.length ? `${url.origin}${url.pathname}?offset=${offset + 100}` : undefined;
    return json(200, { data: leads.slice(offset, offset + 100), paging: next ? { next } : {} });
  }
  if (url.pathname.startsWith("/graph/")) {
    return json(200, { data: [] });
  }

  json(404, { error: "not mocked", path: url.pathname });
});

server.listen(PORT, () => {
  console.log(`mock server on http://127.0.0.1:${PORT}`);
});
