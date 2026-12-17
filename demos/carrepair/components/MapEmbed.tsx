"use client";
import { useState } from "react";

// The Google map loads only when someone asks for it, so it never slows the page down.
export function MapEmbed({ src, title, label, note, className = "" }: { src: string; title: string; label: string; note: string; className?: string }) {
  const [on, setOn] = useState(false);
  return (
    <div className={`relative overflow-hidden rounded-[20px] bg-panel ${className}`}>
      {on ? (
        <iframe src={src} title={title} className="absolute inset-0 h-full w-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen />
      ) : (
        <button type="button" onClick={() => setOn(true)}
          className="absolute inset-0 grid place-items-center bg-[repeating-linear-gradient(45deg,#e6e0d4_0_12px,#ece7de_12px_24px)] text-center">
          <span className="rounded-full bg-dark px-6 py-3 text-[15px] font-medium text-white">{label}</span>
          <span className="sr-only">{note}</span>
        </button>
      )}
    </div>
  );
}
