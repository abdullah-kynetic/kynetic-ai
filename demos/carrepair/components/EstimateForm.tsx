"use client";
import { useEffect, useRef, useState } from "react";
import type { Dict } from "@/lib/content/en";

type F = Dict["estimate"]["form"];
const MAX_PHOTOS = 6;
const MAX_EDGE = 2000;
const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
const ENDPOINT = "/api/estimate";

// Shrinks a photo to at most 2000 px on the long side before upload, so phones on slow data can send it.
async function shrink(file: File): Promise<File> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file; // Browser could not read it (some HEIC files). Send as is; the server limits size.
  }
}

const input = "mt-2 block w-full rounded-[14px] border border-black/20 bg-white px-4 py-3 text-[16px] outline-none focus:border-black focus:ring-2 focus:ring-sun";
const label = "block text-[15px] font-medium";

export function EstimateForm({ f, lang, phone, tel }: { f: F; lang: "en" | "es"; phone: string; tel: string }) {
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [note, setNote] = useState("");
  const [insurance, setInsurance] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!SITE_KEY || document.getElementById("cf-turnstile-js")) return;
    const s = document.createElement("script");
    s.id = "cf-turnstile-js"; s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js"; s.async = true; s.defer = true;
    document.head.appendChild(s);
  }, []);
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), [photos]);

  async function addPhotos(list: FileList | null) {
    if (!list) return;
    setNote("");
    const room = MAX_PHOTOS - photos.length;
    const picked = Array.from(list).filter((x) => x.type.startsWith("image/") || /\.(heic|heif)$/i.test(x.name));
    if (picked.length > room) setNote(f.tooMany);
    const done = await Promise.all(picked.slice(0, Math.max(0, room)).map(shrink));
    const ok = done.filter((x) => x.size <= 8 * 1024 * 1024);
    if (ok.length < done.length) setNote(f.errPhotos);
    setPhotos((p) => [...p, ...ok.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }

  function validate(fd: FormData) {
    const e: Record<string, string> = {};
    const v = (k: string) => String(fd.get(k) || "").trim();
    if (!v("name")) e.name = f.errName;
    if (v("phone").replace(/\D/g, "").length < 10) e.phone = f.errPhone;
    if (v("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v("email"))) e.email = f.errEmail;
    if (!v("vehicle")) e.vehicle = f.errVehicle;
    if (!v("what")) e.what = f.errWhat;
    return e;
  }

  async function submit(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    const e = validate(fd);
    setErrors(e);
    if (Object.keys(e).length) {
      const first = Object.keys(e)[0];
      (ev.currentTarget.elements.namedItem(first) as HTMLElement | null)?.focus();
      return;
    }
    fd.delete("photos");
    photos.forEach((p) => fd.append("photos", p.file, p.file.name));
    fd.set("lang", lang);
    setState("sending");
    try {
      const r = await fetch(ENDPOINT, { method: "POST", body: fd });
      if (!r.ok) throw new Error(String(r.status));
      setState("done");
      setPhotos([]);
      formRef.current?.reset();
      topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <div ref={topRef} role="status" className="rounded-[24px] bg-white p-8">
        <h2 className="h2 !text-[34px]">{f.thanksHead}</h2>
        <p className="mt-4 text-[17px] text-black/75">{f.thanks}</p>
        <button type="button" onClick={() => setState("idle")} className="mt-6 rounded-full border border-black/25 px-6 py-3 text-[15px] font-medium">{f.another}</button>
      </div>
    );
  }

  const err = (k: string) => errors[k] ? <p id={`${k}-err`} className="mt-1 text-[14px] text-[#b42318]">{errors[k]}</p> : null;
  const aria = (k: string) => (errors[k] ? { "aria-invalid": true, "aria-describedby": `${k}-err` } : {});

  return (
    <div ref={topRef}>
      <form ref={formRef} onSubmit={submit} noValidate encType="multipart/form-data" className="grid gap-6 rounded-[24px] bg-white p-6 sm:p-8">
        {/* Hidden from people; bots that fill it are ignored. */}
        <div aria-hidden className="absolute left-[-9999px]"><label>Company<input name="company" tabIndex={-1} autoComplete="off" /></label></div>
        <div className="grid gap-6 sm:grid-cols-2">
          <div><label className={label} htmlFor="name">{f.name}</label><input id="name" name="name" autoComplete="name" placeholder={f.namePh} className={input} required {...aria("name")} />{err("name")}</div>
          <div><label className={label} htmlFor="phone">{f.phone}</label><input id="phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" placeholder={f.phonePh} className={input} required {...aria("phone")} />{err("phone")}</div>
        </div>
        <div><label className={label} htmlFor="email">{f.email}</label><input id="email" name="email" type="email" autoComplete="email" placeholder={f.emailPh} className={input} {...aria("email")} />{err("email")}</div>
        <div><label className={label} htmlFor="vehicle">{f.vehicle}</label><input id="vehicle" name="vehicle" placeholder={f.vehiclePh} className={input} required {...aria("vehicle")} />{err("vehicle")}</div>
        <div><label className={label} htmlFor="what">{f.what}</label><textarea id="what" name="what" rows={4} placeholder={f.whatPh} className={input} required {...aria("what")} />{err("what")}</div>

        <div>
          <span className={label} id="photos-label">{f.photos}</span>
          <p className="mt-1 text-[14px] text-muted" id="photos-help">{f.photosHelp}</p>
          {photos.length > 0 && (
            <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
              {photos.map((p, i) => (
                <li key={p.url} className="relative">
                  <img src={p.url} alt="" className="aspect-square w-full rounded-[10px] object-cover" />
                  <button type="button" aria-label={`${f.removePhoto} ${i + 1}`} onClick={() => setPhotos((x) => x.filter((_, j) => j !== i))}
                    className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-[13px] text-white">✕</button>
                </li>
              ))}
            </ul>
          )}
          {photos.length < MAX_PHOTOS && (
            <label className="mt-3 inline-flex min-h-[44px] cursor-pointer items-center rounded-full border border-dashed border-black/40 px-5 text-[15px] font-medium hover:bg-black/5">
              + {f.addPhotos}
              <input type="file" name="photos" accept="image/*" multiple className="sr-only" aria-labelledby="photos-label" aria-describedby="photos-help" onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
            </label>
          )}
          {note && <p className="mt-2 text-[14px] text-[#b42318]" role="alert">{note}</p>}
        </div>

        <fieldset>
          <legend className={label}>{f.insurance}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {[["yes", f.yes], ["no", f.no], ["not-sure", f.notSure]].map(([v, l]) => (
              <label key={v} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border border-black/20 px-4 has-[:checked]:border-black has-[:checked]:bg-sun">
                <input type="radio" name="insurance" value={v} onChange={() => setInsurance(v)} className="accent-black" />{l}
              </label>
            ))}
          </div>
        </fieldset>
        {insurance !== "no" && (
          <div className="grid gap-6 sm:grid-cols-2">
            <div><label className={label} htmlFor="insurer">{f.insurer}</label><input id="insurer" name="insurer" placeholder={f.insurerPh} className={input} /></div>
            <div><label className={label} htmlFor="claim">{f.claim}</label><input id="claim" name="claim" placeholder={f.claimPh} className={input} /></div>
          </div>
        )}

        <fieldset>
          <legend className={label}>{f.contactPref}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {[["call", f.byCall], ["text", f.byText]].map(([v, l], i) => (
              <label key={v} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border border-black/20 px-4 has-[:checked]:border-black has-[:checked]:bg-sun">
                <input type="radio" name="contact" value={v} defaultChecked={i === 0} className="accent-black" />{l}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="sm:max-w-[320px]"><label className={label} htmlFor="date">{f.date}</label><input id="date" name="date" type="date" className={input} /></div>

        {SITE_KEY && <div className="cf-turnstile" data-sitekey={SITE_KEY} data-language={lang} data-size="flexible" />}
        <p className="text-[14px] text-muted">{f.consent}</p>
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" disabled={state === "sending"} className="inline-flex min-h-[52px] items-center rounded-full bg-sun px-8 text-[16px] font-medium disabled:opacity-60">
            {state === "sending" ? f.sending : f.submit}
          </button>
        </div>
        {state === "error" && (
          <div role="alert" className="rounded-[14px] bg-[#fdecea] p-4 text-[15px]">
            {f.error} <a className="font-medium underline" href={`tel:${tel}`}>{phone}</a>
          </div>
        )}
      </form>
    </div>
  );
}
