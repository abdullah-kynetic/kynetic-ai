// Verbatim Google reviews from the content pack (section 8). Do not edit wording.
// Trimmed with "…" only where a review names a price or an unconfirmed detail (no prices on the site).
// Rodney's review is left out because it names Marco, who is not confirmed.
export type Review = { id: string; name: string; date: string; dateIso: string; text: string; topic: { en: string; es: string } };

export const reviews: Review[] = [
  {
    id: "doug", name: "Doug L.", date: "Sep 23, 2026", dateIso: "2026-09-23",
    topic: { en: "Repair after an accident", es: "Reparación después de un accidente" },
    text: "I had an outstanding experience with this body shop after a recent accident left my car in bad shape. The staff was incredibly professional, providing a transparent estimate and keeping me updated throughout the entire repair process. When I picked up my vehicle, the paint matched perfectly and it looked as if the damage had never even happened. I highly recommend their exceptional service to anyone in need of honest, high-quality auto body work.",
  },
  {
    id: "diane", name: "Diane M.", date: "Oct 15, 2026", dateIso: "2026-10-15",
    topic: { en: "Front bumper repair", es: "Reparación de defensa delantera" },
    text: "I had a great experience with AA Auto Body Shop today. The front bumper of my car scrapped on the curb as I was parking that it pulled the bottom bumper and was hanging from the front of my car. … When I pulled up, Edwin was already standing infront of the shop and assisted me right away. Edwin was able to temporarily secure the bottom bumper back (free of charge!) and suggested that I come back at my earliest convenience since the job takes about 2-3 hours for him to disassemble my front bumper to perform a more permanent repair, without having to purchase a new bumber. … Edwin was very kind, helpful, and honest — thank you!",
  },
  {
    id: "tiffany", name: "Tiffany G.", date: "Sep 21, 2026", dateIso: "2026-09-21",
    topic: { en: "Claim with the other driver's insurance", es: "Reclamo con el seguro del otro conductor" },
    text: "Getting into a car accident is stressful enough, especially when it's not your fault and you're dealing with someone else's insurance. I'm so glad I stumbled across AA Autobody because they made the whole experience so much easier! From day one, they were kind, honest, and kept me in the loop. No runaround, no…",
  },
  {
    id: "saravia", name: "Saravia R.", date: "Oct 8, 2026", dateIso: "2026-10-08",
    topic: { en: "Body repair and paint", es: "Hojalatería y pintura" },
    text: "A+++++ service everything went smooth no complaints or problems, the car came out amazing and it looks like nothing ever happened. I would definitely recommend this place to any anyone trying to get their car fixed.",
  },
  {
    id: "leslie", name: "Leslie H.", date: "Sep 29, 2026", dateIso: "2026-09-29",
    topic: { en: "Window alignment", es: "Alineación de ventana" },
    text: "I had a great experience with AA Auto Body Shop! I reached out to Edwin today because I needed help with a window alignment issue on my car. He was very helpful, professional, and got my car in the same day. He had everything taken care of and my car ready much sooner than I expected! … You can definitely tell the difference in the before and after pictures. I'm very happy with the results and would definitely recommend Edwin and AA Auto Body Shop to anyone needing body or alignment work.",
  },
  {
    id: "bryson", name: "Bryson W.", date: "Oct 6, 2026", dateIso: "2026-10-06",
    topic: { en: "Quick repair", es: "Reparación rápida" },
    text: "They fixed my car in 30 minutes probably less. Good vibe and friendly workers. For an amazing price.",
  },
];

export const reviewById = (id: string) => reviews.find((r) => r.id === id)!;
