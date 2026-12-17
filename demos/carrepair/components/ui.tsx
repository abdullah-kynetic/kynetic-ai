import type { ReactNode } from "react";

export const wrap = "mx-auto w-full max-w-[1440px] px-5 sm:px-[30px]";
export const head = "font-[family-name:var(--font-head)]";

export function Button({ href, children, variant = "sun", className = "", ...rest }:
  { href: string; children: ReactNode; variant?: "sun" | "white" | "glass" | "outline" | "dark"; className?: string } & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  const styles = {
    sun: "bg-sun text-black",
    white: "bg-white text-black",
    dark: "bg-dark text-white",
    glass: "bg-white/10 text-white ring-1 ring-white/25 backdrop-blur",
    outline: "border border-black/25 text-black bg-white/40",
  }[variant];
  return (
    <a href={href} {...rest}
      className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-[24px] text-[15px] font-medium tracking-[-0.02em] transition-transform duration-200 hover:-translate-y-0.5 active:scale-[.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${styles} ${className}`}>
      {children}
    </a>
  );
}

export function Eyebrow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`eyebrow ${className}`}>{children}</p>;
}

export function JsonLd({ data }: { data: unknown }) {
  // Escape "<" so no value can close the script tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
