import crypto from "node:crypto";

const DEFAULT_ORIGIN = "https://multicames-api.profesional-app.workers.dev";

/**
 * Almacenamiento en Cloudflare D1 + R2 (tablas froit_*) a través del Worker compartido.
 * Solo servidor: autentica con CLOUDFLARE_CRM_KEY.
 */
function config() {
  const origin = String(process.env.CLOUDFLARE_CRM_URL || DEFAULT_ORIGIN).replace(/\/$/, "");
  const key = String(process.env.CLOUDFLARE_CRM_KEY || "").trim();
  if (!key) throw new Error("Falta CLOUDFLARE_CRM_KEY");
  return { origin, key };
}

export function ensureConfigured() {
  config();
}

async function workerRequest(path, options = {}) {
  const { origin, key } = config();
  const res = await fetch(`${origin}${path}`, {
    ...options,
    headers: { "content-type": "application/json", "x-crm-key": key, ...(options.headers || {}) },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || `Error Cloudflare (${res.status})`);
  return data;
}

export async function sqlBatch(statements) {
  const data = await workerRequest("/sql", {
    method: "POST",
    body: JSON.stringify({ statements }),
  });
  return (data.results || []).map((r) => r.results || []);
}

export async function sql(query, params = []) {
  const [rows] = await sqlBatch([{ sql: query, params }]);
  return rows || [];
}

const parseJson = (v, fallback) => {
  if (v == null) return fallback;
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch { return fallback; }
};

const toBool = (v, fallback = false) => (v == null ? fallback : Boolean(Number(v)));

const toProject = (r) => ({
  id: r.id,
  name: r.name,
  client: r.client ?? "",
  color: r.color || "#5b5bf0",
  deadline: r.deadline || null,
  description: r.description || "",
});

const toTask = (r) => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  due: r.due || null,
  daily: toBool(r.daily),
  done: toBool(r.done),
  doneOn: r.done_on || null,
  description: r.description || "",
  every: Number(r.every_days) || 1,
  startOn: r.start_on || null,
});

export async function readAll() {
  const [pRows, tRows, sRows] = await sqlBatch([
    { sql: "SELECT * FROM froit_projects ORDER BY created_at ASC" },
    { sql: "SELECT * FROM froit_tasks ORDER BY created_at ASC" },
    { sql: "SELECT * FROM froit_settings WHERE id = 1 LIMIT 1" },
  ]);
  const st = sRows[0] ?? {};
  return {
    projects: pRows.map(toProject),
    tasks: tRows.map(toTask),
    settings: {
      phone: st.phone ?? "3878630173",
      reminders: toBool(st.reminders, true),
      times: parseJson(st.times, ["09:00", "18:00"]),
      sent: parseJson(st.sent, {}),
      log: parseJson(st.log, []),
    },
  };
}

export async function addProject({ name, client = "", color = "#5b5bf0", deadline = null }) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await sql(
    "INSERT INTO froit_projects (id, name, client, color, deadline, created_at, description) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, name, client, color, deadline, createdAt, ""]
  );
  return { id };
}

export async function updateProject(id, upd) {
  const allowed = ["name", "client", "color", "deadline", "description"];
  const entries = Object.entries(upd).filter(([k]) => allowed.includes(k));
  if (!entries.length) return;
  const sets = entries.map(([k]) => `${k} = ?`).join(", ");
  await sql(`UPDATE froit_projects SET ${sets} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
}

export async function deleteProject(id) {
  await sqlBatch([
    { sql: "DELETE FROM froit_tasks WHERE project_id = ?", params: [id] },
    { sql: "DELETE FROM froit_projects WHERE id = ?", params: [id] },
  ]);
}

export async function getTask(id) {
  const rows = await sql("SELECT * FROM froit_tasks WHERE id = ? LIMIT 1", [id]);
  if (!rows[0]) return null;
  const r = rows[0];
  return { ...r, daily: toBool(r.daily), done: toBool(r.done) };
}

export async function addTask({ project_id, title, due = null, daily = false, every_days = 1, start_on = null, description = "" }) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await sql(
    "INSERT INTO froit_tasks (id, project_id, title, due, daily, done, done_on, created_at, description, every_days, start_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, project_id, title, due, daily ? 1 : 0, 0, null, createdAt, description, every_days, start_on]
  );
  return { id };
}

export async function updateTask(id, upd) {
  const allowed = ["title", "due", "daily", "done", "done_on", "description", "every_days", "start_on"];
  const entries = Object.entries(upd).filter(([k]) => allowed.includes(k));
  if (!entries.length) return;
  const sets = entries.map(([k]) => `${k} = ?`).join(", ");
  const params = entries.map(([k, v]) => (k === "daily" || k === "done" ? (v ? 1 : 0) : v));
  await sql(`UPDATE froit_tasks SET ${sets} WHERE id = ?`, [...params, id]);
}

export async function deleteTask(id) {
  await sql("DELETE FROM froit_tasks WHERE id = ?", [id]);
}

export async function saveSettings(patch) {
  const now = new Date().toISOString();
  const has = (k) => k in patch && patch[k] !== undefined;
  const phone = has("phone") ? patch.phone : "3878630173";
  const reminders = has("reminders") ? (patch.reminders ? 1 : 0) : 1;
  const times = JSON.stringify(has("times") ? patch.times : ["09:00", "18:00"]);
  const sent = JSON.stringify(has("sent") ? patch.sent : {});
  const log = JSON.stringify(has("log") ? patch.log : []);

  const updates = [];
  const updateParams = [];
  if (has("phone")) { updates.push("phone = ?"); updateParams.push(phone); }
  if (has("reminders")) { updates.push("reminders = ?"); updateParams.push(reminders); }
  if (has("times")) { updates.push("times = ?"); updateParams.push(times); }
  if (has("sent")) { updates.push("sent = ?"); updateParams.push(sent); }
  if (has("log")) { updates.push("log = ?"); updateParams.push(log); }
  updates.push("updated_at = ?");
  updateParams.push(now);

  await sql(
    `INSERT INTO froit_settings (id, phone, reminders, times, sent, log, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET ${updates.join(", ")}`,
    [phone, reminders, times, sent, log, now, ...updateParams]
  );
}

export async function uploadFile(key, buffer, contentType) {
  const { origin } = config();
  const base64 = Buffer.from(buffer).toString("base64");
  await workerRequest("/files", {
    method: "POST",
    body: JSON.stringify({ key, base64, contentType }),
  });
  return `${origin}/files/${key}`;
}
