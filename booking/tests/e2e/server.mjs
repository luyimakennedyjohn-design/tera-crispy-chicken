// TEST FIXTURE ONLY. A tiny stand-in for the slice of Supabase (PostgREST + Auth)
// that /book/ and /host/ use, so the pages can be driven against the real schema.
// It applies the same role + JWT-subject switching Supabase does, so row-level
// security and grants are exercised for real. Never deploy this.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const port = Number(process.argv[2] || 54321);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const pool = new pg.Pool({ max: 5 });
const ANON = "test-anon-key";
const PASSWORD = "test-password";

const SETOF = new Set(["get_availability"]);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg" };

// Read endpoints the pages call, with their PostgREST embeds written out by hand.
const RESOURCES = {
  restaurant_staff: {
    sql: `select s.role, (select row_to_json(x) from (select id, name, slug, timezone, phone from restaurants r
            where r.id = s.restaurant_id) x) as restaurants from restaurant_staff s`,
    cols: { user_id: "s.user_id" },
  },
  dining_tables: {
    sql: `select t.id, t.label, t.min_seats, t.max_seats from dining_tables t`,
    cols: { restaurant_id: "t.restaurant_id", is_active: "t.is_active", max_seats: "t.max_seats", label: "t.label" },
  },
  reservations: {
    sql: `select r.*, (select json_build_object('label', t.label) from dining_tables t where t.id = r.table_id) as dining_tables
            from reservations r`,
    cols: { restaurant_id: "r.restaurant_id", starts_at: "r.starts_at", created_at: "r.created_at", status: "r.status" },
  },
};
const OPS = { eq: "=", gte: ">=", lt: "<", gt: ">", lte: "<=" };

async function asRole(token, fn) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const anon = !token || token === ANON;
    await client.query(`set local role ${anon ? "anon" : "authenticated"}`);
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [anon ? "" : token]);
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

async function readJson(req) {
  let s = "";
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");

  if (url.pathname === "/assets/booking-config.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" });
    return res.end(`window.BOOKING_CONFIG={supabaseUrl:"http://127.0.0.1:${port}",supabaseAnonKey:"${ANON}",restaurantSlug:"tera-crispy-chicken"};`);
  }

  // ---- Auth ----
  if (url.pathname === "/auth/v1/token" && req.method === "POST") {
    const body = await readJson(req);
    let id;
    if (url.searchParams.get("grant_type") === "password") {
      const { rows } = await pool.query("select id from auth.users where email = $1", [body.email]);
      if (!rows.length || body.password !== PASSWORD) return send(res, 400, { error_description: "Invalid login credentials" });
      id = rows[0].id;
    } else {
      id = body.refresh_token;
    }
    return send(res, 200, { access_token: id, refresh_token: id, expires_in: 3600, token_type: "bearer" });
  }
  if (url.pathname === "/auth/v1/logout") return send(res, 204);

  // ---- RPC ----
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
  if (rpc && req.method === "POST") {
    const fn = rpc[1];
    const args = await readJson(req);
    const names = Object.keys(args);
    const call = `public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")})`;
    const sql = SETOF.has(fn) ? `select coalesce(json_agg(t), '[]'::json) as r from ${call} t` : `select to_json(${call}) as r`;
    try {
      const out = await asRole(token, (c) => c.query(sql, names.map((n) => args[n])));
      return send(res, 200, out.rows[0].r);
    } catch (e) {
      return send(res, e.code === "42501" ? 403 : 400, { message: e.message, code: e.code });
    }
  }

  // ---- Table reads ----
  const tbl = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
  if (tbl && req.method === "GET" && RESOURCES[tbl[1]]) {
    const r = RESOURCES[tbl[1]];
    const where = [], params = [];
    let order = "";
    for (const [k, v] of url.searchParams) {
      if (k === "select") continue;
      if (k === "order") {
        order = " order by " + v.split(",").map((c) => { if (!r.cols[c]) throw new Error("bad order " + c); return r.cols[c]; }).join(", ");
        continue;
      }
      const [op, ...rest] = v.split(".");
      if (!r.cols[k] || !OPS[op]) return send(res, 400, { message: `unsupported filter ${k}=${v}` });
      params.push(rest.join("."));
      where.push(`${r.cols[k]} ${OPS[op]} $${params.length}`);
    }
    const sql = `select coalesce(json_agg(q), '[]'::json) as r from (${r.sql}${where.length ? " where " + where.join(" and ") : ""}${order}) q`;
    try {
      const out = await asRole(token, (c) => c.query(sql, params));
      return send(res, 200, out.rows[0].r);
    } catch (e) {
      return send(res, e.code === "42501" ? 403 : 400, { message: e.message, code: e.code });
    }
  }

  // ---- Static site ----
  let file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) return send(res, 403, {});
  if (url.pathname.endsWith("/")) file = path.join(file, "index.html");
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    send(res, 404, { message: "not found" });
  }
}

http.createServer((req, res) => handle(req, res).catch((e) => send(res, 500, { message: e.message }))).listen(port, "127.0.0.1");
console.log(`test server on http://127.0.0.1:${port}`);
