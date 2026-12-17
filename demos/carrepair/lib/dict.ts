import { en } from "./content/en";
import { es } from "./content/es";
import type { Lang } from "./routes";
export const dict = (l: Lang) => (l === "es" ? es : en);
