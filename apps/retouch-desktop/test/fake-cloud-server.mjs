// Stands in for the product's server: the app routes a cloud export uses, on 127.0.0.1. Nothing here is a real server.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { listen } from "./listen.mjs";

/** The bytes of the one `file` field of a multipart body, with its name and type; null when the body is not that. */
function fileOf(type, body) {
  const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(type ?? "")?.[1];
  const headEnd = body.indexOf("\r\n\r\n");
  const end = Buffer.from(`\r\n--${boundary}--\r\n`);
  if (!boundary || headEnd < 0 || !body.subarray(-end.length).equals(end)) return null;
  const head = body.subarray(0, headEnd).toString("utf8");
  const [, name] = /name="file"; filename="([^"]*)"/.exec(head) ?? [];
  if (!head.startsWith(`--${boundary}\r\n`) || name === undefined) return null;
  return { name, type: /Content-Type: (.+)/.exec(head)?.[1], bytes: body.subarray(headEnd + 4, body.length - end.length) };
}

const refusal = (status, code, message, headers = {}) => ({ status, body: { code, message }, headers });
const noPlace = () => refusal(409, "no_place", "This computer has no licence place.");
/** A refusal of what was sent, as the server's `api_exception_handler` writes it: the reason is only in `fieldErrors`. */
const invalid = (fieldErrors) => ({ status: 400, body: { code: "validation_error", message: "Check the submitted fields.", fieldErrors }, headers: {} });

/**
 * `requests` has every request in order, `{ route, id, key, auth, headers, body }`. A test changes what happens through:
 * - `script(route, ...answers)`: what the next requests of that route get instead of the usual answer: a refusal
 *   (`refusal`), `"drop"` (the line is cut before anything is done), `"lose"` (it is done, but the answer is lost),
 *   `"silent"` (no answer ever comes), `"slow"` (it comes after 100 ms) or `"short"` (half of the bytes, then the line is cut);
 * - `finish(job)`: how a job ends; `polls`: how often it is still `processing` first;
 * - `begins`: while it is false no job is begun: each stays `queued`, and can be cancelled;
 * - `down`: while it is true every request, on every route, is cut off before anything is done;
 * - `plan`, `unitCredits`, `enough`, and `endQuotes()`: the quotes given so far no longer hold;
 * - `quoteMs`: how long a quote says it holds;
 * - `place`: whether the computer has a licence place. Without one new work is refused: an upload, a quote, a job under a new key.
 */
export class FakeCloud {
  plan = "pro";
  unitCredits = 2;
  enough = true;
  polls = 1;
  begins = true;
  quoteMs = 1_800_000;
  down = false;
  place = true;
  finish = () => ({ status: "completed" });
  requests = [];
  images = new Map();
  jobs = new Map();
  #quotes = new Map();
  #scripts = new Map();
  #server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("error", () => undefined);
    req.on("end", () => this.#answer(req, res, Buffer.concat(chunks)));
  });
  origin = "";

  async start() {
    this.origin = await listen(this.#server);
    return this;
  }

  async stop() {
    this.#server.closeAllConnections();
    if (this.#server.listening) await new Promise((resolve) => this.#server.close(resolve));
  }

  refusal = refusal;
  invalid = invalid;
  script(route, ...answers) { this.#scripts.set(route, [...(this.#scripts.get(route) ?? []), ...answers]); }
  endQuotes() { this.#quotes.clear(); }
  /** The routes asked for, in order. */
  routes() { return this.requests.map((request) => request.route); }
  count(route) { return this.requests.filter((request) => request.route === route).length; }

  #answer(req, res, raw) {
    const path = req.url.replace(/^\/api\/v1\/app\//, "");
    const [kind, id, verb] = path.split("?")[0].split("/");
    const query = new URL(req.url, "http://127.0.0.1").searchParams;
    const route = kind === "jobs" && id === "by-key" ? "find" : { images: verb === "download" ? "download" : "upload", quotes: "quote", jobs: verb === "cancel" ? "cancel" : id ? "job" : "submit", capabilities: "question" }[kind];
    const json = req.headers["content-type"] === "application/json" ? JSON.parse(raw.toString("utf8")) : null;
    this.requests.push({ route, id: id || null, key: req.headers["idempotency-key"] ?? query.get("key"), auth: req.headers.authorization, headers: req.headers, body: json });
    if (this.down) return void req.socket.destroy();
    const scripted = this.#scripts.get(route)?.shift();
    if (scripted === "silent") return;
    if (scripted === "drop") return void req.socket.destroy();
    if (typeof scripted === "object") return this.#send(res, scripted);
    const answer = this[`_${route}`]({ id, json, raw, req, query });
    if (scripted === "lose") return void req.socket.destroy();
    if (Buffer.isBuffer(answer.body)) {
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": answer.body.length });
      if (scripted !== "short") return void res.end(answer.body);
      return void res.write(answer.body.subarray(0, answer.body.length >> 1), () => setTimeout(() => req.socket.destroy(), 20));
    }
    setTimeout(() => this.#send(res, answer), scripted === "slow" ? 100 : 0);
  }

  #send(res, { status, body, headers = {} }) {
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  }

  /** The light question whether the server is there. */
  _question() { return { status: 200, body: {} }; }

  _upload({ raw, req }) {
    if (!this.place) return noPlace();
    const file = fileOf(req.headers["content-type"], raw);
    if (!file) return invalid({ file: ["No file was submitted."] });
    const id = randomUUID();
    this.images.set(id, file);
    return { status: 201, body: { id, name: file.name } };
  }

  _quote({ json }) {
    if (!this.place) return noPlace();
    if (this.plan !== "pro") return refusal(403, "pro_required", "Retouch4me Cloud is part of Pro.");
    const id = randomUUID();
    this.#quotes.set(id, JSON.stringify(json.selection));
    return { status: 200, body: {
      id, unitCredits: this.unitCredits, totalCredits: this.unitCredits * json.photoCount, priceVersion: "staging-1", simulated: true,
      enough: this.enough, expiresAt: new Date(Date.now() + this.quoteMs).toISOString(), tools: json.selection.tools, skipped: [],
    } };
  }

  _submit({ json, req }) {
    const key = req.headers["idempotency-key"];
    const known = [...this.jobs.values()].find((job) => job.key === key);
    if (known) return { status: 200, body: known.view };
    if (!this.place) return noPlace();
    if (this.#quotes.get(json.quoteId) !== JSON.stringify(json.params.selection)) return refusal(409, "quote_changed", "The price changed.");
    if (!this.images.has(json.imageId)) return invalid({ imageId: ["Select one of your uploaded images."] });
    const view = {
      id: randomUUID(), status: "queued", engine: "retouch4me", outputId: null, failureCode: null, failureMessage: null,
      createdAt: "2026-12-27T10:00:00Z", startedAt: null, finishedAt: null, billingSimulated: true,
    };
    this.jobs.set(view.id, { key, imageId: json.imageId, body: json, left: this.polls, view });
    return { status: 201, body: view };
  }

  _job({ id }) {
    const job = this.jobs.get(id);
    if (!job) return refusal(404, "not_found", "No such job.");
    if (job.view.status === "processing" || (job.view.status === "queued" && this.begins)) {
      job.view.status = "processing";
      if (job.left-- <= 0) this.end(id, this.finish(job));
    }
    return { status: 200, body: job.view };
  }

  /** The job of an idempotency key. */
  _find({ query }) {
    const key = query.get("key") ?? "";
    if (key === "" || key.length > 100) return invalid({ key: ["Send the key of a job."] });
    const job = [...this.jobs.values()].find((one) => one.key === key);
    return job ? { status: 200, body: job.view } : refusal(404, "not_found", "No such job.");
  }

  /** Ends a job: a completed one has the photo it was given, marked, as its result. */
  end(id, change) {
    const job = this.jobs.get(id);
    Object.assign(job.view, change);
    if (job.view.status !== "completed") return;
    job.view.outputId = randomUUID();
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("cloud:"), this.images.get(job.imageId).bytes]);
    this.images.set(job.view.outputId, { name: "result.jpg", bytes });
  }

  _cancel({ id }) {
    const job = this.jobs.get(id);
    if (!job) return refusal(404, "not_found", "No such job.");
    if (job.view.status === "processing") return refusal(409, "job_running", "This edit is already being processed.");
    if (job.view.status !== "queued") return refusal(409, "job_finished", "This edit has already finished.");
    job.view.status = "cancelled";
    return { status: 200, body: job.view };
  }

  _download({ id }) {
    const image = this.images.get(id);
    return image ? { status: 200, body: Buffer.from(image.bytes) } : refusal(404, "not_found", "No such photo.");
  }
}
