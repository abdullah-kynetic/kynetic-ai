// Cloudflare Pages Function: POST /api/estimate
// Receives the estimate form, checks Turnstile, stores photos in R2, and emails the shop through Resend.
// Until these are set in Cloudflare it answers 503, and the form tells the customer to call or text instead.
//   Secrets:   TURNSTILE_SECRET, RESEND_API_KEY
//   Variables: MAIL_TO (the shop's inbox), MAIL_FROM (a verified sender, e.g. estimates@aaautobodytx.com)
//   Binding:   PHOTOS (an R2 bucket with a 90 day delete rule)

interface R2Bucket { put(key: string, value: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown> }
interface Env { TURNSTILE_SECRET?: string; RESEND_API_KEY?: string; MAIL_TO?: string; MAIL_FROM?: string; PHOTOS?: R2Bucket }
type Ctx = { request: Request; env: Env };

const MAX_PHOTOS = 6;
const MAX_BYTES = 8 * 1024 * 1024;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const field = (fd: FormData, k: string, max = 2000) => String(fd.get(k) ?? "").trim().slice(0, max);

export async function onRequestPost({ request, env }: Ctx): Promise<Response> {
  if (!env.RESEND_API_KEY || !env.MAIL_TO || !env.MAIL_FROM) return json(503, { ok: false, reason: "not_configured" });

  const len = Number(request.headers.get("content-length") || 0);
  if (len > MAX_PHOTOS * MAX_BYTES + 200_000) return json(413, { ok: false });

  let fd: FormData;
  try { fd = await request.formData(); } catch { return json(400, { ok: false }); }
  if (field(fd, "company")) return json(200, { ok: true }); // honeypot: quietly drop bots

  if (env.TURNSTILE_SECRET) {
    const token = field(fd, "cf-turnstile-response", 4096);
    const v = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: request.headers.get("CF-Connecting-IP") || "" }),
    }).then((r) => r.json() as Promise<{ success: boolean }>).catch(() => ({ success: false }));
    if (!v.success) return json(403, { ok: false });
  }

  const name = field(fd, "name", 120), phone = field(fd, "phone", 40), vehicle = field(fd, "vehicle", 160), what = field(fd, "what");
  if (!name || phone.replace(/\D/g, "").length < 10 || !vehicle || !what) return json(422, { ok: false });
  const email = field(fd, "email", 200), insurance = field(fd, "insurance", 20), insurer = field(fd, "insurer", 120);
  const claim = field(fd, "claim", 80), contact = field(fd, "contact", 10), date = field(fd, "date", 20), lang = field(fd, "lang", 2);

  const id = `${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`;
  const photos = fd.getAll("photos").filter((p): p is File => typeof p !== "string").slice(0, MAX_PHOTOS);
  const attachments: { filename: string; content: string }[] = [];
  const stored: string[] = [];
  for (const [i, p] of photos.entries()) {
    if (!p.type.startsWith("image/") || p.size > MAX_BYTES) continue;
    const buf = await p.arrayBuffer();
    const ext = (p.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
    const fname = `${id}-${i + 1}.${ext}`;
    if (env.PHOTOS) { await env.PHOTOS.put(`estimates/${fname}`, buf, { httpMetadata: { contentType: p.type } }); stored.push(fname); }
    let bin = ""; const bytes = new Uint8Array(buf);
    for (let j = 0; j < bytes.length; j += 0x8000) bin += String.fromCharCode(...bytes.subarray(j, j + 0x8000));
    attachments.push({ filename: fname, content: btoa(bin) });
  }

  const rows: [string, string][] = [
    ["Name", name], ["Phone", phone], ["Email", email || "(none)"], ["Vehicle", vehicle], ["What happened", what],
    ["Insurance claim", insurance || "(not answered)"], ["Insurance company", insurer || "(none)"], ["Claim number", claim || "(none)"],
    ["Reach them by", contact === "text" ? "Text" : "Call"], ["Preferred drop-off", date || "(none)"],
    ["Form language", lang === "es" ? "Spanish" : "English"], ["Photos", String(attachments.length)], ["Request id", id],
  ];
  const html = `<h2>New estimate request</h2><table cellpadding="6">${rows.map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>`;
  const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n");

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM, to: env.MAIL_TO.split(",").map((s) => s.trim()), reply_to: email || undefined,
      subject: `${lang === "es" ? "[ES] " : ""}New estimate request: ${vehicle}, ${name}`, html, text, attachments,
    }),
  });
  if (!r.ok) return json(502, { ok: false });
  return json(200, { ok: true, id });
}

export const onRequest = () => json(405, { ok: false });
