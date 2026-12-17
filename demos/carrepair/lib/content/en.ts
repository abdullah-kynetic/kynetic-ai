// English copy. Every claim here comes from the content pack (confirmed items) or is general consumer information.
// Do not add warranties, prices, certifications, Spanish-speaking staff, financing, loaners or pickup until Edwin confirms.
import type { Lang, ServiceId } from "../routes";

export type QA = { q: string; a: string };
export type Section = { h2: string; paras?: string[]; list?: string[] };
export type ServiceCopy = {
  name: string; card: string; h1: string; title: string; description: string;
  intro: string[]; sections: Section[]; faqs: QA[]; reviewIds: string[]; image: string; imageAlt: string;
};

const phone = "(214) 541-2788";

const insuranceOrCash: Section = {
  h2: "Insurance or out-of-pocket, the estimate is free",
  paras: [
    "If insurance is paying, we work with your insurance company and handle the claim with them. All insurance companies are welcome. Bring your claim number if you have one, but you do not need it for a free estimate.",
    "If you are paying out-of-pocket, we quote the job in writing before any work starts, so you know the cost up front.",
  ],
};

const services: Record<ServiceId, ServiceCopy> = {
  collision: {
    name: "Collision repair",
    card: "Repair after an accident, from a scraped bumper to major damage, back to pre-accident condition.",
    h1: "Collision repair in Dallas, TX",
    title: "Collision Repair in Dallas, TX | AA Auto Body Shop",
    description: `Collision repair in Dallas with a free estimate and your insurance claim handled for you. AA Auto Body Shop, northwest Dallas. Call ${phone}.`,
    image: "about1", imageAlt: "Technician working on a damaged front end",
    intro: [
      "After an accident, you want your car fixed right and you want the insurance side to stop being your problem. At AA Auto Body Shop we restore your vehicle to pre-accident condition with expert craftsmanship and seamless insurance handling, so you don't have to worry about the process.",
      "We have repaired cars for drivers in northwest Dallas and the surrounding areas since 2017, and we hold a 5.0 rating on Google from more than 240 reviews.",
    ],
    sections: [
      {
        h2: "Right after an accident",
        list: [
          "Safety first. Move to a safe spot if you can and check on everyone involved.",
          "Call the police so there is a report of what happened.",
          "Contact your insurance company to start the claim.",
          `Call us at ${phone} or send photos for a free estimate.`,
          "We handle the repairs and work with your insurer from there.",
        ],
      },
      {
        h2: "How a collision repair works with us",
        list: [
          "Free estimate. Send photos or bring the car in.",
          "Insurance approval. We work directly with your insurer and explain your deductible.",
          "Repair. Structural and body work.",
          "Paint match. Exact color match, checked before pickup.",
          "Pickup. A walkaround with you.",
        ],
      },
      {
        h2: "When the accident was not your fault",
        paras: [
          "Dealing with the other driver's insurance company can feel like a second job. We work with every insurance company, keep you in the loop, and explain each step in plain words. Texas law also lets you choose the repair shop. An insurance company cannot require you to use a particular shop.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "Do I need my insurance company's approval before I bring the car in?", a: "No. You can get a free estimate first. If you have a claim number, bring it, and we will work with your insurer from there." },
      { q: "Can my insurance company make me use their shop?", a: "No. Under Texas Insurance Code section 1952.301, an insurer may not limit your choice of repair shop. You can choose AA Auto Body Shop." },
      { q: "How long does collision repair take?", a: "It depends on the damage. Small jobs are often done the same day. Major collision work takes longer, and your estimate gives the timeline." },
      { q: "Will you keep me updated?", a: "Yes. Customers tell us they were kept in the loop from day one. Call or text us any time to ask where your car stands." },
    ],
    reviewIds: ["doug", "tiffany", "saravia"],
  },
  bumper: {
    name: "Bumper and fender repair",
    card: "Bumper repair and replacement, plus fender repair, often without buying a new bumper.",
    h1: "Bumper and fender repair in Dallas, TX",
    title: "Bumper & Fender Repair in Dallas, TX | AA Auto Body Shop",
    description: `Bumper and fender repair in Dallas. Free estimate, insurance claims handled, out-of-pocket jobs quoted in writing. AA Auto Body Shop. Call ${phone}.`,
    image: "precision", imageAlt: "Technician painting a bumper cover",
    intro: [
      "A scraped curb, a parking lot bump or a rear-end tap usually lands on the bumper or the fender first. Bumper and fender work is some of the most common work we do, from bumper repair and replacement to fender repair.",
      "When a bumper can be repaired instead of replaced, we tell you. One customer's bumper was hanging after a curb scrape. Edwin secured it free of charge, then repaired it properly without a new bumper.",
    ],
    sections: [
      {
        h2: "What we fix",
        list: [
          "Front and rear bumpers that are cracked, scraped, pushed in or hanging loose",
          "Bumper replacement when a repair is not the right call",
          "Dented or creased fenders",
          "Paint on the repaired panel, matched to the rest of the car",
        ],
      },
      {
        h2: "Repair or replace?",
        paras: [
          "A lot of bumper damage looks worse than it is. Clips and brackets can often be reattached, and scrapes and small cracks can often be repaired and refinished. When a bumper is too damaged to repair safely, it gets replaced. Either way, we explain the choice before we start, and you approve the estimate first.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "Can you fix my bumper the same day?", a: "Many small jobs are done the same day. One customer's front bumper repair took about 2 to 3 hours. Send photos and we will tell you what to expect." },
      { q: "Is it cheaper to repair or replace a bumper?", a: "It depends on the damage. We give you a free estimate and explain whether a repair will hold up before any work starts." },
      { q: "Will the paint on the new or repaired bumper match?", a: "Yes. We match the paint to the rest of the car and check it before you pick it up." },
    ],
    reviewIds: ["diane", "saravia", "bryson"],
  },
  dent: {
    name: "Dent, scratch and hail damage repair",
    card: "Dents, door dings, scratches and hail damage repaired and refinished.",
    h1: "Dent, scratch and hail damage repair in Dallas, TX",
    title: "Dent & Hail Damage Repair in Dallas, TX | AA Auto Body Shop",
    description: `Dent, scratch and hail damage repair in Dallas. Free estimate and insurance claims handled. AA Auto Body Shop, northwest Dallas. Call ${phone}.`,
    image: "about4", imageAlt: "Technician polishing a repaired panel",
    intro: [
      "Dents, door dings, key scratches and hail damage make a good car look tired and can lower what it is worth. We repair dents and scratches and fix hail damage, then refinish the panel so it blends with the rest of the car.",
    ],
    sections: [
      {
        h2: "What we repair",
        list: [
          "Door dings and parking lot dents",
          "Creases and dents on doors, fenders, hoods and quarter panels",
          "Scratches and scuffs through the clear coat or paint",
          "Hail damage across the roof, hood and trunk",
        ],
      },
      {
        h2: "Hail damage and insurance",
        paras: [
          "North Texas gets hail. Hail damage is usually covered under the comprehensive part of an auto policy, not collision, so check your policy or ask your agent. We work with all insurance companies and can handle the claim with your insurer.",
          "If you are not sure whether the damage is worth a claim, start with a free estimate. Then you can decide with real numbers in front of you.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "Is hail damage covered by insurance?", a: "Usually it falls under comprehensive coverage. Every policy is different, so check yours or ask your agent. We can handle the claim with your insurer." },
      { q: "Can you fix a scratch without painting the whole car?", a: "Yes. We repair and refinish the damaged area and match it to the paint around it." },
      { q: "How do I get an estimate for dents?", a: "Send photos through the free estimate form, text us, or bring the car in." },
    ],
    reviewIds: ["saravia", "doug", "bryson"],
  },
  paint: {
    name: "Auto paint and color matching",
    card: "Precision auto body and paint repairs with an exact color match.",
    h1: "Auto paint and color matching in Dallas, TX",
    title: "Auto Paint & Color Match in Dallas, TX | AA Auto Body Shop",
    description: `Auto paint and exact color matching in Dallas after collision or body repair. Free estimate, insurance claims handled. Call ${phone}.`,
    image: "precision", imageAlt: "Technician spraying paint on a body panel",
    intro: [
      "A repair is only as good as the paint on top of it. If the color is a shade off, everyone can see where the car was hit. We do precision auto body and paint repairs, and we check the color match before you pick up your car.",
    ],
    sections: [
      {
        h2: "What we paint",
        list: [
          "Panels after collision, bumper, fender or dent repair",
          "Scratches and scuffs that went through the paint",
          "Paint matching and restoration on damaged areas",
        ],
      },
      {
        h2: "Why the color match matters",
        paras: [
          "Factory paint fades and shifts over the years, so the color code alone does not always match the car in front of you. That is why we match the paint to your actual car and check it before pickup.",
          "As one customer wrote after his repair: \u201Cthe paint matched perfectly and it looked as if the damage had never even happened.\u201D",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "Will the new paint match the rest of my car?", a: "That is the goal of every paint job we do. We match to your car and check the match before pickup." },
      { q: "Do you paint after insurance repairs?", a: "Yes. Paint and color matching are part of the repair, and we handle the claim with your insurer." },
      { q: "Can I get a free estimate for paint work?", a: "Yes. Send photos or bring the car in." },
    ],
    reviewIds: ["doug", "saravia", "diane"],
  },
  headlight: {
    name: "Headlight, mirror and suspension repair",
    card: "Headlight restoration, mirror repair and suspension repair.",
    h1: "Headlight, mirror and suspension repair in Dallas, TX",
    title: "Headlight, Mirror & Suspension Repair in Dallas | AA Auto Body",
    description: `Headlight restoration, mirror repair and suspension repair in Dallas. Free estimate and insurance claims handled. AA Auto Body Shop. Call ${phone}.`,
    image: "about2", imageAlt: "Technician inspecting a damaged front end and headlight",
    intro: [
      "Not every repair is a big collision. A cloudy headlight, a broken side mirror or suspension damage after you hit a curb are all things we fix.",
    ],
    sections: [
      {
        h2: "Headlight restoration",
        paras: [
          "Headlight lenses turn yellow and cloudy over time, and that cuts how far you can see at night. Restoring the lens brings back a clear headlight and a cleaner look.",
        ],
      },
      {
        h2: "Mirror repair",
        paras: [
          "Side mirrors take hits in parking lots, narrow streets and drive throughs. We repair broken mirrors so you can see your blind spots again.",
        ],
      },
      {
        h2: "Suspension repair",
        paras: [
          "A curb strike or a collision can bend suspension parts, and the car may pull, sit unevenly or feel off. Suspension damage can happen in an accident, and we repair it as part of getting your car back to how it was.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "Can suspension damage be part of my insurance claim?", a: "If the damage came from the accident, it is usually part of the same claim. We work with your insurer on it." },
      { q: "Do you fix small jobs like a mirror or a headlight?", a: "Yes. Small jobs are often done the same day. Call or text us to set a time." },
    ],
    reviewIds: ["leslie", "bryson", "saravia"],
  },
};

export const en = {
  lang: "en" as Lang,
  ui: {
    skip: "Skip to content", menu: "Menu", close: "Close", call: "Call", text: "Text", callOrText: "Call or text",
    freeEstimate: "Free estimate", getEstimate: "Get a free estimate", getMine: "Get my free estimate",
    switchLang: "Español", switchLangLabel: "Ver esta página en español",
    nav: { home: "Home", services: "Services", insurance: "Insurance claims", reviews: "Reviews", gallery: "Before and after", about: "About", contact: "Contact" },
    breadcrumbHome: "Home",
    hoursLine: "Monday to Friday, 8:00 AM to 6:00 PM",
    saturdayLine: "Saturday by appointment",
    areaLine: "Serving Dallas, northwest Dallas and the surrounding areas",
    ratingLine: "5.0 stars on Google from 240+ reviews",
    readAll: "Read all reviews on Google",
    googleReview: "Google review", reviewNote: "",
    learnMore: "Learn more", allServices: "All services",
    faqHead: "Common questions",
    relatedReviews: "What customers say",
    ctaHead: "Get your free estimate today.",
    ctaBody: "Send photos of the damage and we will call or text you back. If it is urgent, call us.",
    visit: "Visit us", directions: "Get directions", hours: "Hours", contact: "Contact", pages: "Pages", follow: "Follow",
    mapTitle: "Map to AA Auto Body Shop", loadMap: "Show the map", mapNote: "Loads Google Maps",
    footBlurb: "Dallas's Trusted Collision Repair Experts Since 2017. Quality Work. Honest Service.",
    credit: "Website by Kynetic AI", privacy: "Privacy",
    before: "Before", after: "After", slider: "Before and after repair", moreDamaged: "Showing more of the damaged truck", moreRepaired: "Showing more of the repaired truck",
    afterAlt: "Gray Toyota Tacoma after repair, parked in front of AA Auto Body Shop", beforeAlt: "The same Toyota Tacoma with heavy front end damage before repair",
  },
  home: {
    title: "AA Auto Body Shop | Collision Repair & Paint in Dallas, TX",
    description: `Free estimates and insurance claims handled at AA Auto Body Shop in Dallas, TX. Collision repair and paint with exact color matching. Call ${phone}.`,
    eyebrow: "Quality Work. Honest Service.",
    h1: "Collision repair and auto paint in Dallas, TX",
    sub: "Free estimates. We work with your insurance company and handle the claim, so you don't have to worry about the process.",
    stats: [
      { value: "5.0", label: "Google rating" },
      { value: "240+", label: "Google reviews" },
      { value: "2017", label: "Serving Dallas since" },
    ],
    servicesHead: "What we do",
    stepsHead: "How it works",
    steps: [
      { title: "Free estimate", body: "Send photos or bring the car in." },
      { title: "Insurance approval", body: "We work directly with your insurer and explain your deductible." },
      { title: "Repair", body: "Structural and body work." },
      { title: "Paint match", body: "Exact color match, checked before pickup." },
      { title: "Pickup", body: "A walkaround with you." },
    ],
    whyEyebrow: "Why choose us",
    whyHead: "We combine expert auto body craftsmanship with a commitment to integrity, fair pricing, and a seamless customer experience.",
    why: [
      { title: "Integrity", body: "Fair pricing, reliability and a genuine passion for doing the job right." },
      { title: "Craftsmanship", body: "Precision auto body and paint repairs that restore your vehicle to pristine condition." },
      { title: "Customer-first service", body: "We guide you through the repair and insurance process, so it stays stress-free." },
    ],
    caseHead: "Real repairs. Real results.",
    caseTitle: "Front bumper repair", caseSub: "Customer story, Diane M.",
    caseLabels: ["Issue", "What Edwin did", "Repair time"],
    caseRows: ["Bumper pulled loose and hanging after a curb scrape", "Secured it free of charge, then repaired it without a new bumper", "About 2 to 3 hours"],
    reviewsHead: "What our customers say.",
    accidentHead: "In an accident? We're here to help.",
    accidentSteps: ["Safety first", "Call the police", "Contact your insurance", "Call the shop", "We handle the repairs"],
    accidentLink: "How insurance claims work",
    ownerEyebrow: "Meet the general manager",
    ownerQuote: "We are one of the few trusted body shops in northwest Dallas and surrounding areas, we work with your insurance company and make sure your vehicle is back on the road and back to its original status if not better in no time. Feel free to give me a call.",
    ownerName: "Edwin", ownerRole: "General manager",
    pricingHead: "How pricing works.",
    pricing: [
      { name: "Free estimate", desc: "Send photos or bring the car in. Every estimate is free." },
      { name: "Insurance claims", desc: "Insurance covers most collision work, minus your deductible. We work with all insurance companies." },
      { name: "Out-of-pocket jobs", desc: "Paying yourself? We quote the job in writing before work starts." },
    ],
    communityEyebrow: "Community",
    communityHead: "Proud sponsor of Boys & Girls Clubs of America.",
    faqs: [
      { q: "Do you work with insurance?", a: "Yes. All insurance companies are welcome, and we handle the claim with your insurer. Bring your claim number if you have it; it is not required for a free estimate." },
      { q: "Do you give free estimates?", a: "Yes. Send photos or bring the car in, and we'll give you a free estimate." },
      { q: "How long does a repair take?", a: "It depends on the damage. Many small jobs are done the same day, and one customer's front bumper repair took 2 to 3 hours. Major collision work takes longer, and your estimate gives the timeline." },
      { q: "Will the paint match?", a: "We do professional paint and color matching, checked before pickup. As one customer wrote, \u201Cthe paint matched perfectly and it looked as if the damage had never even happened.\u201D" },
      { q: "Can my insurance company make me use a certain shop?", a: "No. Texas law lets you choose your repair shop. An insurer may not limit your choice of shop." },
      { q: "What are your hours?", a: "Monday to Friday, 8:00 AM to 6:00 PM." },
      { q: "Where are you?", a: "11310 Newkirk St Ste B, Dallas, TX 75229, in northwest Dallas." },
    ] as QA[],
  },
  servicesHub: {
    title: "Auto Body Services in Dallas, TX | AA Auto Body Shop",
    description: `Collision repair, bumper and fender repair, dent and hail repair, paint and color matching, and more in Dallas. Free estimates. Call ${phone}.`,
    h1: "Auto body and collision services in Dallas, TX",
    intro: "Every job starts with a free estimate. We work with all insurance companies and handle the claim, and out-of-pocket jobs are quoted in writing before work starts.",
    insuranceCard: "We work with your insurance company and handle the claim with them.",
  },
  services,
  insurance: {
    title: "Insurance Claims Help in Dallas, TX | AA Auto Body Shop",
    description: `Insurance claims help in Dallas. We work with all insurance companies and handle the claim for you. Free estimate. Call ${phone}.`,
    h1: "Insurance claims help in Dallas, TX",
    intro: [
      "Getting the car fixed is one problem. Getting the insurance company to pay for it is another. We work with your insurance company and handle the claim with them, so you are not stuck in the middle.",
      "All insurance companies are welcome, whether you are claiming on your own policy or on the other driver's.",
    ],
    sections: [
      {
        h2: "You choose the repair shop",
        paras: [
          "Texas law protects your choice. Under Texas Insurance Code section 1952.301, an insurance company may not limit your choice of repair shop, and it cannot require someone claiming on another driver's policy to use a particular shop. If an adjuster points you to a shop on their list, you can still choose AA Auto Body Shop.",
        ],
      },
      {
        h2: "How the claim works with us",
        list: [
          "Report the accident to your insurance company, or to the other driver's company if they were at fault, and get a claim number.",
          "Bring the car in or send photos for a free estimate. The claim number helps but is not required for the estimate.",
          "We work directly with the insurer on the repair and explain your deductible.",
          "We repair the car, match the paint and check it before pickup.",
          "You pick up your car with a walkaround.",
        ],
      },
      {
        h2: "Your own policy or the other driver's",
        paras: [
          "If you claim on your own collision coverage, you usually pay your deductible and your insurer covers the rest of the approved repair. If the other driver was at fault, their insurance company is normally responsible for the repair, and there is often no deductible for you. Every claim is different, so ask your insurer about yours. We will explain what we see in plain words.",
        ],
      },
      {
        h2: "Not using insurance?",
        paras: [
          "Some people would rather pay out-of-pocket for small damage. That is fine. We quote the job in writing before work starts, so you can decide.",
        ],
      },
    ] as Section[],
    faqs: [
      { q: "Do you work with my insurance company?", a: "We work with all insurance companies." },
      { q: "Do I need a claim number before the estimate?", a: "No. It helps, but the free estimate does not require one." },
      { q: "Can the insurance company make me use their shop?", a: "No. Texas Insurance Code section 1952.301 says an insurer may not limit your choice of repair shop." },
      { q: "What is a deductible?", a: "It is the part of the repair you pay on a claim under your own policy. Your insurer pays the rest of the approved repair. We explain your deductible before work starts." },
    ] as QA[],
    reviewIds: ["tiffany", "doug"],
  },
  estimate: {
    title: "Free Estimate | AA Auto Body Shop, Dallas TX",
    description: `Get a free auto body estimate from AA Auto Body Shop in Dallas. Send photos of the damage and we will call or text you back. ${phone}.`,
    h1: "Get a free estimate",
    intro: "Send a few details and photos of the damage. We will call or text you with your free estimate. If it is urgent, call us at " + phone + ".",
    form: {
      name: "Name", namePh: "Your full name",
      phone: "Phone number", phonePh: "(214) 555-0123",
      email: "Email (optional)", emailPh: "you@email.com",
      vehicle: "Year, make and model", vehiclePh: "e.g. 2018 Honda Accord",
      what: "What happened?", whatPh: "e.g. Rear-ended at a light, bumper cracked",
      photos: "Photos of the damage (optional)", photosHelp: "Up to 6 photos. Photos help us give a better estimate.", addPhotos: "Add photos", removePhoto: "Remove photo",
      insurance: "Is this an insurance claim?", yes: "Yes", no: "No", notSure: "Not sure",
      insurer: "Insurance company (optional)", insurerPh: "Company name",
      claim: "Claim number (optional)", claimPh: "Claim number",
      contactPref: "How should we reach you?", byCall: "Call me", byText: "Text me",
      date: "Preferred drop-off date (optional)",
      consent: "We only use these details to contact you about your estimate.",
      submit: "Send for my free estimate", sending: "Sending…",
      thanksHead: "Thank you. We got your request.",
      thanks: `We'll call or text you with your free estimate. If it's urgent, call ${phone}.`,
      another: "Send another request",
      error: `Sorry, your request did not go through. Please call or text us at ${phone}.`,
      errName: "Please enter your name.", errPhone: "Please enter a phone number we can reach.", errEmail: "Please check the email address.",
      errVehicle: "Please enter the year, make and model.", errWhat: "Please tell us a little about what happened.",
      errPhotos: "Some photos could not be added. Please try again with JPG or PNG photos.",
      tooMany: "You can add up to 6 photos.",
      checking: "Checking you are a person…",
    },
    side: { head: "Prefer to talk?", body: "Call or text us at the shop.", whatNext: "What happens next", next: ["We look at your photos and details.", "We call or text you with your free estimate.", "You pick a time to bring the car in."] },
  },
  reviewsPage: {
    title: "Reviews | AA Auto Body Shop, Dallas TX",
    description: `AA Auto Body Shop has a 5.0 rating on Google from 240+ reviews. Read what Dallas drivers say about our collision repair and paint. ${phone}.`,
    h1: "Customer reviews",
    intro: "AA Auto Body Shop has a 5.0 rating on Google from more than 240 reviews. These are a few of them, word for word.",
    themesHead: "What customers mention most",
    themes: ["Quality of the repair", "Would recommend", "Friendly, professional staff", "Fast turnaround", "Fair price", "Honest communication"],
  },
  gallery: {
    title: "Before and After | AA Auto Body Shop, Dallas TX",
    description: `Before and after photos of collision repair at AA Auto Body Shop in Dallas, TX. Free estimates. Call ${phone}.`,
    h1: "Before and after",
    intro: "Real repairs from our shop. Drag the handle to compare.",
    tacoma: "Toyota Tacoma, front end collision repair",
    more: "More before and after photos are on our Facebook and Instagram.",
  },
  about: {
    title: "About Us | AA Auto Body Shop, Dallas TX",
    description: `AA Auto Body Shop has served Dallas since 2017 with collision repair, paint and insurance claims help built on integrity. Call ${phone}.`,
    h1: "About AA Auto Body Shop",
    paras: [
      "We are AA Auto Body Shop, proudly serving Dallas since 2017. We specialize in top-quality auto body and collision repair, handling everything from insurance claims to color matching. Our focus is on integrity, precision, and a stress-free experience for every customer.",
      "AA Auto Body Shop, established in 2017 in Dallas, is built on integrity, craftsmanship, and customer-first service. We specialize in precision auto body and paint repairs, restoring vehicles to pristine condition while earning consistent five-star reviews. Our reputation is grounded in fair pricing, reliability, and a genuine passion for doing the job right.",
    ],
    missionHead: "Our mission",
    mission: "Our mission at AA Auto Body Shop is to deliver exceptional auto repair solutions with integrity and craftsmanship. We aim to provide a seamless, stress-free experience for every customer by guiding them through the repair and insurance process. Our goal is to restore vehicles to perfection while building lasting relationships based on trust, quality, and dedication to customer satisfaction.",
    visitHead: "Your first visit",
    visit: "When you visit AA Auto Body Shop, we want you to see more than just a repair service. We want you to feel confident that your vehicle is in the hands of skilled professionals who genuinely care. From your first interaction, we guide you through the process, answer your questions, and demonstrate the quality and integrity we're known for. We're not just fixing cars, we're building trust.",
    communityHead: "In the community",
    community: "We are a proud sponsor of Boys & Girls Clubs of America. Thank you for supporting a local business.",
  },
  contact: {
    title: "Contact | AA Auto Body Shop, 11310 Newkirk St, Dallas TX",
    description: `Visit AA Auto Body Shop at 11310 Newkirk St Ste B, Dallas, TX 75229. Open Monday to Friday, 8 AM to 6 PM. Call or text ${phone}.`,
    h1: "Contact AA Auto Body Shop",
    intro: "Call, text, email or stop by. Every estimate is free.",
    email: "Email",
  },
  privacy: {
    title: "Privacy | AA Auto Body Shop",
    description: "How AA Auto Body Shop handles the details and photos you send through this website.",
    h1: "Privacy",
    sections: [
      { h2: "What we collect", paras: ["When you ask for an estimate, we collect what you type into the form (your name, phone number, optional email, your vehicle, what happened, optional insurance details and a preferred date) and any photos you add."] },
      { h2: "How we use it", paras: ["We use these details only to contact you about your estimate and repair. We do not sell your information or use it for marketing texts."] },
      { h2: "How long we keep photos", paras: ["Photos are sent to the shop by email and kept in private storage for up to 90 days, then deleted."] },
      { h2: "Analytics", paras: ["This site may use privacy friendly analytics that count visits without cookies and without tracking you across other websites."] },
      { h2: "Questions", paras: [`Call ${phone} or email aaautobody2018@gmail.com.`] },
    ] as Section[],
  },
  notFound: { title: "Page not found | AA Auto Body Shop", h1: "We couldn't find that page.", body: "The page may have moved. Try one of these instead." },
};

export type Dict = typeof en;
