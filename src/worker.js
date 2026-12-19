// Wichtel-App – Cloudflare Worker (API) + statische Seite aus /public
//
// Zugriff ohne Accounts über geheime Codes in den Links:
//   Admin:        /#/a/<rundenId>/<adminCode>
//   Teilnahme:    /#/r/<rundenId>                 (öffentlich, zum Weitergeben)
//   Persönlich:   /#/p/<rundenId>/<personId>.<code>
// Die Codes stehen im Teil nach "#" und werden daher nie in Server-Logs
// übertragen; die Seite schickt sie als "Authorization: Bearer ..." mit.
// In der Datenbank liegen nur SHA-256-Hashes der Codes.

import { distribute } from "./distribute.js";
import SCHEMA from "../schema.sql";

const LIMITS = { title: 80, name: 60, slip: 600, maxSlips: 10, people: 300 };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    try {
      await ensureSchema(env);
      return await api(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Serverfehler" }, 500);
    }
  },
};

// Legt die Tabellen beim ersten Aufruf an (CREATE TABLE IF NOT EXISTS),
// damit nach dem Deploy nichts von Hand eingerichtet werden muss.
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    const statements = SCHEMA.split(";")
      .map((s) => s.replace(/--.*$/gm, "").trim())
      .filter(Boolean)
      .map((s) => env.DB.prepare(s));
    schemaReady = env.DB.batch(statements)
      .then(() => migrate(env))
      .catch((err) => {
        schemaReady = null;
        throw err;
      });
  }
  return schemaReady;
}

// Ergänzt Spalten in Datenbanken, die mit einer älteren Version angelegt wurden.
async function migrate(env) {
  const cols = (await env.DB.prepare("PRAGMA table_info(people)").all()).results.map((c) => c.name);
  if (!cols.includes("name_key")) {
    await env.DB.prepare("ALTER TABLE people ADD COLUMN name_key TEXT").run();
    const rows = (await env.DB.prepare("SELECT id, name FROM people").all()).results;
    if (rows.length) {
      await env.DB.batch(rows.map((r) => env.DB.prepare("UPDATE people SET name_key = ? WHERE id = ?").bind(nameKey(r.name), r.id)));
    }
  }
  if (!cols.includes("invited")) await env.DB.prepare("ALTER TABLE people ADD COLUMN invited INTEGER NOT NULL DEFAULT 0").run();
  if (!cols.includes("opened_at")) {
    await env.DB.prepare("ALTER TABLE people ADD COLUMN opened_at INTEGER").run();
    await env.DB.prepare("UPDATE people SET opened_at = joined_at").run();
  }
  try {
    await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS people_round_name ON people(round_id, name_key)").run();
  } catch (err) {
    // Gibt es aus früheren Versionen schon doppelte Namen, bleibt es bei der Prüfung im Code.
    console.warn("Eindeutiger Namensindex nicht angelegt:", err.message);
  }
}

// Vergleichsschlüssel für Namen: Groß-/Kleinschreibung und Leerzeichen egal.
function nameKey(name) {
  return String(name).normalize("NFKC").toLocaleLowerCase("de").replace(/\s+/g, " ").trim();
}

function cleanName(value) {
  const name = cleanText(value, LIMITS.name, "Name").replace(/\s+/g, " ");
  if (!name) fail(400, "Bitte gib einen Namen ein");
  return name;
}

async function nameTaken(env, roundId, name, exceptId = "") {
  const row = await env.DB.prepare("SELECT id FROM people WHERE round_id = ? AND name_key = ? AND id != ?")
    .bind(roundId, nameKey(name), exceptId)
    .first();
  return Boolean(row);
}

const NAME_TAKEN = "Dieser Name ist in der Runde schon vergeben. Bitte ergänze ihn, z. B. mit Nachnamen oder Initial.";

// Trägt eine Person ein (selbst über den Teilnahme-Link oder vorab durch den Admin).
async function addPerson(env, roundId, rawName, { invited }) {
  const name = cleanName(rawName);
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM people WHERE round_id = ?").bind(roundId).first("n");
  if (n >= LIMITS.people) fail(409, "Diese Runde ist voll");
  if (await nameTaken(env, roundId, name)) fail(409, NAME_TAKEN);
  const pid = randomId(9);
  const secret = randomId(24);
  const now = Date.now();
  try {
    await env.DB.prepare(
      `INSERT INTO people (id, round_id, name, name_key, token_hash, submitted, invited, joined_at, opened_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
    )
      .bind(pid, roundId, name, nameKey(name), await sha256(secret), invited ? 1 : 0, now, invited ? null : now)
      .run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) fail(409, NAME_TAKEN);
    throw err;
  }
  return { personId: pid, name, token: `${pid}.${secret}` };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// ---------- Hilfsfunktionen ----------

function randomId(bytes = 9) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bearer(request) {
  const h = request.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

async function body(request) {
  try {
    return await request.json();
  } catch {
    fail(400, "Ungültige Anfrage");
  }
}

function cleanText(value, max, field) {
  const s = String(value ?? "").replace(/\r\n/g, "\n").trim();
  if (s.length > max) fail(400, `${field} ist zu lang (höchstens ${max} Zeichen)`);
  return s;
}

function clampMax(v) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n) || n < 1 || n > LIMITS.maxSlips) fail(400, `Zettel pro Person: 1 bis ${LIMITS.maxSlips}`);
  return n;
}

async function getRound(env, id) {
  const r = await env.DB.prepare("SELECT * FROM rounds WHERE id = ?").bind(id).first();
  if (!r) fail(404, "Runde nicht gefunden");
  return r;
}

async function requireAdmin(request, env, roundId) {
  const round = await getRound(env, roundId);
  const token = bearer(request);
  if (!token || !safeEqual(await sha256(token), round.admin_hash)) fail(403, "Kein Zugriff auf die Verwaltung");
  return round;
}

async function requirePerson(request, env, roundId) {
  const round = await getRound(env, roundId);
  const [pid, secret] = bearer(request).split(".");
  if (!pid || !secret) fail(403, "Persönlicher Link ungültig");
  const person = await env.DB.prepare("SELECT * FROM people WHERE id = ? AND round_id = ?").bind(pid, roundId).first();
  if (!person || !safeEqual(await sha256(secret), person.token_hash)) fail(403, "Persönlicher Link ungültig");
  return { round, person };
}

// ---------- API ----------

async function api(request, env, url) {
  const m = request.method;
  const parts = url.pathname.split("/").filter(Boolean).slice(1); // ohne "api"

  // GET /api/config
  if (m === "GET" && parts[0] === "config" && parts.length === 1) {
    return json({ createKeyRequired: Boolean(env.CREATE_KEY) });
  }

  // POST /api/rounds  {title, max, createKey?}
  if (m === "POST" && parts[0] === "rounds" && parts.length === 1) {
    const b = await body(request);
    if (env.CREATE_KEY && !safeEqual(String(b.createKey || ""), env.CREATE_KEY)) fail(403, "Erstell-Code falsch");
    const title = cleanText(b.title, LIMITS.title, "Name der Runde");
    if (!title) fail(400, "Bitte gib der Runde einen Namen");
    const max = clampMax(b.max);
    const id = randomId(9);
    const adminToken = randomId(24);
    await env.DB.prepare(
      "INSERT INTO rounds (id, title, max_slips, admin_hash, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)"
    )
      .bind(id, title, max, await sha256(adminToken), Date.now())
      .run();
    return json({ roundId: id, adminToken }, 201);
  }

  if (parts[0] !== "rounds" || !parts[1]) fail(404, "Nicht gefunden");
  const roundId = parts[1];
  const rest = parts.slice(2).join("/");

  // GET /api/rounds/:id  – öffentliche Infos für die Beitrittsseite
  if (m === "GET" && rest === "") {
    const r = await getRound(env, roundId);
    return json({ title: r.title, max: r.max_slips, status: r.status });
  }

  // POST /api/rounds/:id/join  {name}
  if (m === "POST" && rest === "join") {
    const r = await getRound(env, roundId);
    if (r.status !== "open") fail(409, "Die Zettel dieser Runde sind schon verteilt");
    const p = await addPerson(env, roundId, (await body(request)).name, { invited: false });
    return json({ personId: p.personId, token: p.token }, 201);
  }

  // ----- Teilnehmende -----

  // GET /api/rounds/:id/me
  if (m === "GET" && rest === "me") {
    const { round, person } = await requirePerson(request, env, roundId);
    const firstVisit = !person.opened_at;
    if (firstVisit) await env.DB.prepare("UPDATE people SET opened_at = ? WHERE id = ?").bind(Date.now(), person.id).run();
    const own = await env.DB.prepare("SELECT text FROM slips WHERE author_id = ? ORDER BY position")
      .bind(person.id)
      .all();
    let assigned = [];
    if (round.status === "done") {
      const rows = await env.DB.prepare(
        `SELECT a.text, p.name AS author FROM assignments a
         LEFT JOIN people p ON p.id = a.author_id
         WHERE a.round_id = ? AND a.recipient_id = ? ORDER BY p.name`
      )
        .bind(roundId, person.id)
        .all();
      assigned = rows.results.map((x) => ({ from: x.author || "", text: x.text }));
    }
    return json({
      round: { title: round.title, max: round.max_slips, status: round.status },
      me: { name: person.name, submitted: Boolean(person.submitted), firstVisit },
      slips: own.results.map((x) => x.text),
      assigned,
    });
  }

  // PATCH /api/rounds/:id/me  {name}
  if (m === "PATCH" && rest === "me") {
    const { person } = await requirePerson(request, env, roundId);
    const name = cleanName((await body(request)).name);
    if (await nameTaken(env, roundId, name, person.id)) fail(409, NAME_TAKEN);
    try {
      await env.DB.prepare("UPDATE people SET name = ?, name_key = ?, updated_at = ? WHERE id = ?")
        .bind(name, nameKey(name), Date.now(), person.id)
        .run();
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message))) fail(409, NAME_TAKEN);
      throw err;
    }
    return json({ ok: true, name });
  }

  // PUT /api/rounds/:id/me/slips  {slips: [text, ...]}
  if (m === "PUT" && rest === "me/slips") {
    const { round, person } = await requirePerson(request, env, roundId);
    if (round.status !== "open") fail(409, "Die Zettel sind schon verteilt und lassen sich nicht mehr ändern");
    const b = await body(request);
    if (!Array.isArray(b.slips)) fail(400, "Ungültige Anfrage");
    const texts = b.slips.map((t) => cleanText(t, LIMITS.slip, "Ein Zettel")).filter(Boolean);
    if (texts.length > round.max_slips) fail(400, `Höchstens ${round.max_slips} Zettel erlaubt`);
    const now = Date.now();
    const stmts = [env.DB.prepare("DELETE FROM slips WHERE author_id = ?").bind(person.id)];
    texts.forEach((text, i) =>
      stmts.push(
        env.DB.prepare("INSERT INTO slips (id, round_id, author_id, position, text) VALUES (?, ?, ?, ?, ?)").bind(
          randomId(9),
          roundId,
          person.id,
          i,
          text
        )
      )
    );
    stmts.push(
      env.DB.prepare("UPDATE people SET submitted = ?, updated_at = ? WHERE id = ?").bind(texts.length ? 1 : 0, now, person.id)
    );
    await env.DB.batch(stmts); // läuft als eine Transaktion
    return json({ ok: true, count: texts.length });
  }

  // ----- Verwaltung -----

  // GET /api/rounds/:id/admin  – Personen und Status, KEINE Zettelinhalte
  if (m === "GET" && rest === "admin") {
    const round = await requireAdmin(request, env, roundId);
    const rows = await env.DB.prepare(
      `SELECT p.id, p.name, p.submitted, p.joined_at, p.invited, p.opened_at,
              (SELECT COUNT(*) FROM slips s WHERE s.author_id = p.id) AS slip_count,
              (SELECT COUNT(*) FROM assignments a WHERE a.recipient_id = p.id) AS receives
       FROM people p WHERE p.round_id = ? ORDER BY p.joined_at`
    )
      .bind(roundId)
      .all();
    return json({
      round: {
        title: round.title,
        max: round.max_slips,
        status: round.status,
        distributedAt: round.distributed_at,
      },
      people: rows.results.map((p) => ({
        id: p.id,
        name: p.name,
        submitted: Boolean(p.submitted) && p.slip_count > 0,
        invited: Boolean(p.invited),
        opened: Boolean(p.opened_at),
        slipCount: p.slip_count,
        receives: p.receives,
      })),
    });
  }

  // PATCH /api/rounds/:id/admin  {max?, title?}
  if (m === "PATCH" && rest === "admin") {
    const round = await requireAdmin(request, env, roundId);
    const b = await body(request);
    const title = b.title !== undefined ? cleanText(b.title, LIMITS.title, "Name der Runde") || round.title : round.title;
    let max = round.max_slips;
    if (b.max !== undefined) {
      if (round.status !== "open") fail(409, "Nach der Verteilung nicht mehr änderbar");
      max = clampMax(b.max);
    }
    await env.DB.prepare("UPDATE rounds SET title = ?, max_slips = ? WHERE id = ?").bind(title, max, roundId).run();
    return json({ ok: true });
  }

  // POST /api/rounds/:id/admin/distribute
  if (m === "POST" && rest === "admin/distribute") {
    const round = await requireAdmin(request, env, roundId);
    if (round.status !== "open") fail(409, "Schon verteilt");
    const slips = await env.DB.prepare(
      `SELECT s.id, s.author_id, s.text FROM slips s
       JOIN people p ON p.id = s.author_id
       WHERE s.round_id = ? AND p.submitted = 1`
    )
      .bind(roundId)
      .all();
    const byAuthor = new Map();
    const textOf = new Map();
    for (const s of slips.results) {
      if (!byAuthor.has(s.author_id)) byAuthor.set(s.author_id, []);
      byAuthor.get(s.author_id).push(s.id);
      textOf.set(s.id, s.text);
    }
    const people = [...byAuthor].map(([id, list]) => ({ id, slips: list }));
    if (people.length < 2) fail(409, "Es müssen mindestens zwei Personen eingereicht haben");

    const result = distribute(people);
    const stmts = [env.DB.prepare("DELETE FROM assignments WHERE round_id = ?").bind(roundId)];
    for (const a of result) {
      stmts.push(
        env.DB.prepare(
          "INSERT INTO assignments (slip_id, round_id, author_id, recipient_id, text) VALUES (?, ?, ?, ?, ?)"
        ).bind(a.slip, roundId, a.author, a.recipient, textOf.get(a.slip))
      );
    }
    stmts.push(
      env.DB.prepare("UPDATE rounds SET status = 'done', distributed_at = ? WHERE id = ? AND status = 'open'").bind(
        Date.now(),
        roundId
      )
    );
    await env.DB.batch(stmts);
    return json({ ok: true, slips: result.length, people: people.length });
  }

  // POST /api/rounds/:id/admin/reset  – Verteilung zurücksetzen
  if (m === "POST" && rest === "admin/reset") {
    await requireAdmin(request, env, roundId);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM assignments WHERE round_id = ?").bind(roundId),
      env.DB.prepare("UPDATE rounds SET status = 'open', distributed_at = NULL WHERE id = ?").bind(roundId),
    ]);
    return json({ ok: true });
  }

  // DELETE /api/rounds/:id/admin/people/:pid
  const del = rest.match(/^admin\/people\/([\w-]+)$/);
  if (m === "DELETE" && del) {
    const round = await requireAdmin(request, env, roundId);
    if (round.status !== "open") fail(409, "Nach der Verteilung kann niemand mehr entfernt werden");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM slips WHERE author_id = ? AND round_id = ?").bind(del[1], roundId),
      env.DB.prepare("DELETE FROM people WHERE id = ? AND round_id = ?").bind(del[1], roundId),
    ]);
    return json({ ok: true });
  }

  // POST /api/rounds/:id/admin/people  {name}  – Person vorab eintragen, liefert ihren persönlichen Link
  if (m === "POST" && rest === "admin/people") {
    const round = await requireAdmin(request, env, roundId);
    if (round.status !== "open") fail(409, "Nach der Verteilung kann niemand mehr eingetragen werden");
    const p = await addPerson(env, roundId, (await body(request)).name, { invited: true });
    return json(p, 201);
  }

  // POST /api/rounds/:id/admin/people/:pid/relink  – neuen persönlichen Link erzeugen
  const relink = rest.match(/^admin\/people\/([\w-]+)\/relink$/);
  if (m === "POST" && relink) {
    await requireAdmin(request, env, roundId);
    const secret = randomId(24);
    const r = await env.DB.prepare("UPDATE people SET token_hash = ?, opened_at = NULL WHERE id = ? AND round_id = ?")
      .bind(await sha256(secret), relink[1], roundId)
      .run();
    if (!r.meta.changes) fail(404, "Person nicht gefunden");
    return json({ token: `${relink[1]}.${secret}` });
  }

  fail(404, "Nicht gefunden");
}
