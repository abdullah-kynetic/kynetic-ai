"use client";
import { useState } from "react";
import { Button } from "./ui";

type Link = { label: string; href: string; current: boolean };
export type HeaderProps = {
  homeHref: string; links: Link[]; tel: string; phone: string; callLabel: string; textLabel: string; menuLabel: string; closeLabel: string;
  estimateHref: string; estimateLabel: string; altHref: string; altLabel: string; altAria: string; altLang: string; siteName: string; navLabel: string;
};

export function Header(p: HeaderProps) {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-50 border-b border-black/5 bg-page/95 backdrop-blur">
      <div className="mx-auto flex h-[72px] max-w-[1440px] items-center justify-between gap-3 px-5 sm:h-[83px] sm:px-[30px]">
        <a href={p.homeHref} className="shrink-0" aria-label={p.siteName}>
          <picture><source type="image/webp" srcSet="/opt/logo-372.webp" />
            <img src="/opt/logo-372.png" alt={p.siteName} width={186} height={98} className="h-[48px] w-auto mix-blend-multiply sm:h-[56px]" /></picture>
        </a>
        <nav aria-label={p.navLabel} className="hidden items-center gap-5 text-[15px] tracking-[-0.02em] xl:flex 2xl:gap-7 2xl:text-[16px]">
          {p.links.map((l) => (
            <a key={l.href} href={l.href} aria-current={l.current ? "page" : undefined}
              className={l.current ? "underline decoration-2 underline-offset-[6px]" : "hover:opacity-60"}>{l.label}</a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Button href={`tel:${p.tel}`} className="max-md:hidden">{p.callLabel}&nbsp;{p.phone}</Button>
          <Button href={p.estimateHref} variant="outline" className="max-lg:hidden">{p.estimateLabel}</Button>
          <a href={p.altHref} hrefLang={p.altLang} lang={p.altLang} aria-label={p.altAria}
            className="inline-flex min-h-[44px] items-center rounded-full border border-black/25 px-4 text-[14px] font-medium hover:bg-black/5">{p.altLabel}</a>
          <button type="button" className="grid h-11 w-11 place-items-center rounded-full text-2xl xl:hidden" aria-label={open ? p.closeLabel : p.menuLabel} aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen(!open)}>
            <span aria-hidden>{open ? "✕" : "☰"}</span>
          </button>
        </div>
      </div>
      <nav id="mobile-nav" aria-label={p.navLabel} hidden={!open} className="border-t border-line bg-page px-5 pb-4 xl:hidden">
        {p.links.map((l) => (
          <a key={l.href} href={l.href} aria-current={l.current ? "page" : undefined} className="block border-b border-line py-3 text-[18px]">{l.label}</a>
        ))}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button href={`tel:${p.tel}`}>{p.callLabel}</Button>
          <Button href={p.estimateHref} variant="outline">{p.estimateLabel}</Button>
        </div>
      </nav>
    </header>
  );
}
