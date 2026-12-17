import manifest from "@/lib/images.generated.json";

type Key = keyof typeof manifest;
type Entry = { width: number; height: number; avif: [string, number][]; webp: [string, number][] };

// Responsive picture with AVIF and WebP in several widths. Width and height are always set so nothing jumps while loading.
export function Img({ name, alt, sizes = "100vw", className = "", priority = false, style }:
  { name: string; alt: string; sizes?: string; className?: string; priority?: boolean; style?: React.CSSProperties }) {
  const e = (manifest as Record<Key, Entry>)[name as Key];
  if (!e) throw new Error(`Unknown image ${name}`);
  const set = (l: [string, number][]) => l.map(([src, w]) => `${src} ${w}w`).join(", ");
  const fallback = e.webp[Math.min(1, e.webp.length - 1)][0];
  return (
    <picture>
      <source type="image/avif" srcSet={set(e.avif)} sizes={sizes} />
      <source type="image/webp" srcSet={set(e.webp)} sizes={sizes} />
      <img src={fallback} alt={alt} width={e.width} height={e.height} className={className} style={style}
        loading={priority ? "eager" : "lazy"} decoding={priority ? "sync" : "async"} fetchPriority={priority ? "high" : "auto"} />
    </picture>
  );
}
