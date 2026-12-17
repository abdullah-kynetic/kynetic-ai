// Facts about the shop. Source of truth: docs/prospects/aa-auto-body/content-pack.md (confirmed items only).
// Anything marked "confirm" is held back until Edwin confirms it. See docs/prospects/aa-auto-body/OPEN-QUESTIONS.md.

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://aaautobodytx.com").replace(/\/$/, "");

// Preview builds are always noindex. Only the production build at go-live sets NEXT_PUBLIC_INDEXABLE=true.
export const INDEXABLE = process.env.NEXT_PUBLIC_INDEXABLE === "true";

export const flags = {
  // Saturday by appointment is on his own flyers but not confirmed. Off until Edwin confirms.
  saturdayByAppointment: false,
  // Footer credit. Abdullah's call.
  showCredit: true,
};

export const site = {
  name: "AA Auto Body Shop",
  legalName: "AA Auto Body Shop",
  phone: "(214) 541-2788",
  tel: "+12145412788",
  email: "aaautobody2018@gmail.com",
  street: "11310 Newkirk St Ste B",
  city: "Dallas",
  region: "TX",
  zip: "75229",
  country: "US",
  geo: { lat: 32.8933779, lng: -96.9073814 },
  founded: "2017",
  // Use the live Google count at go-live. 240+ is a safe floor (247 on Oct 25, 2026).
  rating: "5.0",
  reviewCountText: "240+",
  owner: "Edwin",
  hours: { open: "08:00", close: "18:00", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] },
  mapsUrl: "https://www.google.com/maps/place/AA+AUTO+BODY+SHOP/@32.8933779,-96.9099563,17z/data=!3m1!4b1!4m6!3m5!1s0x864c27322fd96c41:0xae7cd28a5d1b8715!8m2!3d32.8933779!4d-96.9073814!16s%2Fg%2F11gvrq5jjd",
  mapsCid: "https://maps.google.com/?cid=12573155751420987157",
  directionsUrl: "https://www.google.com/maps/dir/?api=1&destination=AA+Auto+Body+Shop%2C+11310+Newkirk+St+Ste+B%2C+Dallas%2C+TX+75229",
  mapEmbed: "https://www.google.com/maps?q=AA+Auto+Body+Shop,+11310+Newkirk+St+Ste+B,+Dallas,+TX+75229&output=embed",
  facebook: "https://www.facebook.com/AAAUTOBODYSHOP",
  instagram: "https://www.instagram.com/aa_autobodyshop/",
  // Add Yelp, BBB, Apple and Bing listing URLs here once they exist. They flow into the schema sameAs list.
  listings: [] as string[],
};

export const address1 = site.street;
export const address2 = `${site.city}, ${site.region} ${site.zip}`;
