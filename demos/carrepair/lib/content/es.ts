// Spanish copy. Same facts as en.ts, written for Spanish speakers in Dallas (Mexican and Central American usage).
// Reviews stay in their original English and are labeled as such.
// Do not claim Spanish-speaking staff ("Hablamos Español") until Edwin confirms it.
import type { ServiceId } from "../routes";
import type { Dict, QA, Section, ServiceCopy } from "./en";

const phone = "(214) 541-2788";

const insuranceOrCash: Section = {
  h2: "Con seguro o pagando usted, la cotización es gratis",
  paras: [
    "Si el seguro va a pagar, trabajamos con su compañía de seguros y nos encargamos del reclamo con ellos. Aceptamos todas las aseguradoras. Traiga su número de reclamo si lo tiene, pero no lo necesita para una cotización gratis.",
    "Si va a pagar usted mismo, le damos la cotización por escrito antes de empezar cualquier trabajo, para que sepa el costo desde el principio.",
  ],
};

const services: Record<ServiceId, ServiceCopy> = {
  collision: {
    name: "Reparación de colisiones",
    card: "Reparación después de un accidente, desde una defensa raspada hasta daño mayor, para dejar su carro como estaba antes del choque.",
    h1: "Reparación de colisiones en Dallas, TX",
    title: "Reparación de colisiones en Dallas, TX | AA Auto Body Shop",
    description: `Reparación de colisiones en Dallas con cotización gratis y su reclamo de seguro a nuestro cargo. AA Auto Body Shop, noroeste de Dallas. Llame al ${phone}.`,
    image: "about1", imageAlt: "Técnico trabajando en el frente dañado de un carro",
    intro: [
      "Después de un accidente, usted quiere que su carro quede bien y que el seguro deje de ser su problema. En AA Auto Body Shop dejamos su vehículo como estaba antes del accidente, con trabajo experto y manejo del seguro sin complicaciones, para que usted no tenga que preocuparse por el proceso.",
      "Reparamos carros para conductores del noroeste de Dallas y alrededores desde 2017, y tenemos una calificación de 5.0 en Google con más de 240 reseñas.",
    ],
    sections: [
      {
        h2: "Justo después de un accidente",
        list: [
          "La seguridad primero. Muévase a un lugar seguro si puede y revise que todos estén bien.",
          "Llame a la policía para que haya un reporte de lo que pasó.",
          "Comuníquese con su compañía de seguros para abrir el reclamo.",
          `Llámenos al ${phone} o envíe fotos para una cotización gratis.`,
          "Nosotros nos encargamos de la reparación y de trabajar con su aseguradora.",
        ],
      },
      {
        h2: "Cómo funciona una reparación de colisión con nosotros",
        list: [
          "Cotización gratis. Envíe fotos o traiga el carro.",
          "Aprobación del seguro. Trabajamos directamente con su aseguradora y le explicamos su deducible.",
          "Reparación. Trabajo estructural y de hojalatería.",
          "Igualación de color. Color exacto, revisado antes de que recoja su carro.",
          "Entrega. Revisamos el carro junto con usted.",
        ],
      },
      {
        h2: "Cuando el accidente no fue su culpa",
        paras: [
          "Tratar con el seguro del otro conductor puede sentirse como un segundo trabajo. Trabajamos con todas las compañías de seguros, lo mantenemos informado y le explicamos cada paso con palabras claras. Además, la ley de Texas le permite elegir el taller. Una compañía de seguros no puede obligarlo a usar un taller en particular.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "¿Necesito la aprobación del seguro antes de traer el carro?", a: "No. Puede pedir primero una cotización gratis. Si tiene número de reclamo, tráigalo, y nosotros trabajamos con su aseguradora a partir de ahí." },
      { q: "¿Mi seguro me puede obligar a usar su taller?", a: "No. Según la sección 1952.301 del Código de Seguros de Texas, una aseguradora no puede limitar su elección de taller. Usted puede elegir AA Auto Body Shop." },
      { q: "¿Cuánto tarda una reparación de colisión?", a: "Depende del daño. Los trabajos pequeños muchas veces se terminan el mismo día. El trabajo de colisión mayor toma más tiempo, y su cotización incluye el tiempo estimado." },
      { q: "¿Me van a mantener informado?", a: "Sí. Nuestros clientes dicen que los mantuvimos informados desde el primer día. Llame o mande un texto cuando quiera para saber cómo va su carro." },
    ],
    reviewIds: ["doug", "tiffany", "saravia"],
  },
  bumper: {
    name: "Reparación de defensas y salpicaderas",
    card: "Reparación y reemplazo de defensas, además de reparación de salpicaderas, muchas veces sin comprar una defensa nueva.",
    h1: "Reparación de defensas y salpicaderas en Dallas, TX",
    title: "Reparación de defensas y salpicaderas en Dallas | AA Auto Body",
    description: `Reparación de defensas y salpicaderas en Dallas. Cotización gratis y reclamos de seguro a nuestro cargo. Llame al ${phone}.`,
    image: "precision", imageAlt: "Técnico pintando una defensa",
    intro: [
      "Una banqueta, un golpe en el estacionamiento o un toque por atrás casi siempre le pegan primero a la defensa o a la salpicadera. Este es uno de los trabajos que más hacemos, desde reparar y reemplazar defensas hasta reparar salpicaderas.",
      "Cuando una defensa se puede reparar en lugar de reemplazar, se lo decimos. A una clienta se le quedó colgando la defensa después de rozar la banqueta. Edwin se la aseguró sin costo y después la reparó bien, sin necesidad de una defensa nueva.",
    ],
    sections: [
      {
        h2: "Lo que reparamos",
        list: [
          "Defensas delanteras y traseras rotas, raspadas, hundidas o sueltas",
          "Reemplazo de la defensa cuando repararla no es lo correcto",
          "Salpicaderas abolladas o dobladas",
          "Pintura del panel reparado, igualada con el resto del carro",
        ],
      },
      {
        h2: "¿Reparar o reemplazar?",
        paras: [
          "Mucho daño en las defensas se ve peor de lo que es. Los clips y soportes muchas veces se pueden volver a fijar, y los raspones y las grietas pequeñas muchas veces se pueden reparar y pintar. Cuando una defensa está demasiado dañada para repararla de forma segura, se reemplaza. De cualquier manera, le explicamos la decisión antes de empezar, y usted aprueba la cotización primero.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "¿Pueden reparar mi defensa el mismo día?", a: "Muchos trabajos pequeños se terminan el mismo día. La reparación de la defensa delantera de una clienta tomó unas 2 a 3 horas. Envíe fotos y le decimos qué esperar." },
      { q: "¿Sale más barato reparar o reemplazar la defensa?", a: "Depende del daño. Le damos una cotización gratis y le explicamos si una reparación va a durar antes de empezar cualquier trabajo." },
      { q: "¿La pintura de la defensa va a quedar igual?", a: "Sí. Igualamos la pintura con el resto del carro y la revisamos antes de que lo recoja." },
    ],
    reviewIds: ["diane", "saravia", "bryson"],
  },
  dent: {
    name: "Abolladuras, rayones y daño por granizo",
    card: "Reparación de abolladuras, golpes de puerta, rayones y daño por granizo.",
    h1: "Reparación de abolladuras, rayones y granizo en Dallas, TX",
    title: "Abolladuras, rayones y granizo en Dallas, TX | AA Auto Body",
    description: `Reparación de abolladuras, rayones y daño por granizo en Dallas. Cotización gratis y reclamos de seguro a nuestro cargo. Llame al ${phone}.`,
    image: "about4", imageAlt: "Técnico puliendo un panel reparado",
    intro: [
      "Las abolladuras, los golpes de puerta, los rayones y el granizo hacen que un buen carro se vea descuidado y pueden bajar su valor. Reparamos abolladuras y rayones y el daño por granizo, y luego pintamos el panel para que se vea igual que el resto del carro.",
    ],
    sections: [
      {
        h2: "Lo que reparamos",
        list: [
          "Golpes de puerta y abolladuras de estacionamiento",
          "Abolladuras y dobleces en puertas, salpicaderas, cofres y costados",
          "Rayones y raspones que atraviesan el barniz o la pintura",
          "Daño por granizo en el techo, el cofre y la cajuela",
        ],
      },
      {
        h2: "El granizo y el seguro",
        paras: [
          "En el norte de Texas cae granizo. El daño por granizo normalmente lo cubre la parte de cobertura amplia (comprehensive) de una póliza de auto, no la de colisión, así que revise su póliza o pregúntele a su agente. Trabajamos con todas las aseguradoras y podemos encargarnos del reclamo.",
          "Si no está seguro de que valga la pena hacer un reclamo, empiece con una cotización gratis. Así puede decidir con números reales.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "¿El seguro cubre el daño por granizo?", a: "Normalmente entra en la cobertura amplia (comprehensive). Cada póliza es diferente, así que revise la suya o pregúntele a su agente. Podemos encargarnos del reclamo con su aseguradora." },
      { q: "¿Pueden arreglar un rayón sin pintar todo el carro?", a: "Sí. Reparamos y pintamos el área dañada y la igualamos con la pintura de alrededor." },
      { q: "¿Cómo pido una cotización para abolladuras?", a: "Envíe fotos con el formulario de cotización gratis, mándenos un texto o traiga el carro." },
    ],
    reviewIds: ["saravia", "doug", "bryson"],
  },
  paint: {
    name: "Pintura e igualación de color",
    card: "Reparaciones precisas de hojalatería y pintura, con el color exactamente igual.",
    h1: "Pintura automotriz e igualación de color en Dallas, TX",
    title: "Pintura e igualación de color en Dallas, TX | AA Auto Body Shop",
    description: `Pintura automotriz e igualación exacta de color en Dallas después de una reparación. Cotización gratis y reclamos de seguro a nuestro cargo. Llame al ${phone}.`,
    image: "precision", imageAlt: "Técnico aplicando pintura a un panel",
    intro: [
      "Una reparación solo es tan buena como la pintura que lleva encima. Si el color queda un tono diferente, todos ven dónde chocó el carro. Hacemos reparaciones precisas de hojalatería y pintura, y revisamos que el color quede igual antes de que recoja su carro.",
    ],
    sections: [
      {
        h2: "Lo que pintamos",
        list: [
          "Paneles después de reparar una colisión, una defensa, una salpicadera o una abolladura",
          "Rayones y raspones que llegaron a la pintura",
          "Igualación y restauración de pintura en áreas dañadas",
        ],
      },
      {
        h2: "Por qué importa igualar el color",
        paras: [
          "La pintura de fábrica se desgasta y cambia con los años, así que el código de color por sí solo no siempre coincide con el carro que tiene enfrente. Por eso igualamos la pintura con su carro y la revisamos antes de entregarlo.",
          "Como escribió un cliente después de su reparación (reseña original en inglés): \u201Cthe paint matched perfectly and it looked as if the damage had never even happened.\u201D",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "¿La pintura nueva va a quedar igual al resto del carro?", a: "Esa es la meta de cada trabajo de pintura. Igualamos el color con su carro y lo revisamos antes de la entrega." },
      { q: "¿Pintan después de una reparación de seguro?", a: "Sí. La pintura y la igualación de color son parte de la reparación, y nos encargamos del reclamo con su aseguradora." },
      { q: "¿Puedo pedir una cotización gratis para pintura?", a: "Sí. Envíe fotos o traiga el carro." },
    ],
    reviewIds: ["doug", "saravia", "diane"],
  },
  headlight: {
    name: "Faros, espejos y suspensión",
    card: "Restauración de faros, reparación de espejos y reparación de suspensión.",
    h1: "Reparación de faros, espejos y suspensión en Dallas, TX",
    title: "Faros, espejos y suspensión en Dallas, TX | AA Auto Body",
    description: `Restauración de faros, reparación de espejos y de suspensión en Dallas. Cotización gratis y reclamos de seguro a nuestro cargo. Llame al ${phone}.`,
    image: "about2", imageAlt: "Técnico revisando el frente dañado y el faro de un carro",
    intro: [
      "No todas las reparaciones son un choque grande. Un faro opaco, un espejo roto o daño en la suspensión después de pegarle a una banqueta también los reparamos.",
    ],
    sections: [
      {
        h2: "Restauración de faros",
        paras: [
          "Las micas de los faros se ponen amarillas y opacas con el tiempo, y eso reduce lo que puede ver de noche. Restaurar la mica le devuelve un faro claro y una mejor apariencia.",
        ],
      },
      {
        h2: "Reparación de espejos",
        paras: [
          "Los espejos laterales reciben golpes en estacionamientos, calles angostas y autoservicios. Reparamos espejos rotos para que vuelva a ver sus puntos ciegos.",
        ],
      },
      {
        h2: "Reparación de suspensión",
        paras: [
          "Un golpe contra la banqueta o un choque puede doblar piezas de la suspensión, y el carro puede jalarse hacia un lado, quedar disparejo o sentirse raro. Un accidente puede dañar la suspensión, y la reparamos como parte de dejar su carro como estaba.",
        ],
      },
      insuranceOrCash,
    ],
    faqs: [
      { q: "¿El daño a la suspensión puede entrar en mi reclamo de seguro?", a: "Si el daño fue por el accidente, normalmente es parte del mismo reclamo. Trabajamos con su aseguradora en eso." },
      { q: "¿Hacen trabajos pequeños como un espejo o un faro?", a: "Sí. Los trabajos pequeños muchas veces se terminan el mismo día. Llame o mande un texto para hacer una cita." },
    ],
    reviewIds: ["leslie", "bryson", "saravia"],
  },
};

export const es: Dict = {
  lang: "es",
  ui: {
    skip: "Ir al contenido", menu: "Menú", close: "Cerrar", call: "Llamar", text: "Mensaje", callOrText: "Llame o mande un texto",
    freeEstimate: "Cotización gratis", getEstimate: "Pida una cotización gratis", getMine: "Pedir mi cotización gratis",
    switchLang: "English", switchLangLabel: "View this page in English",
    nav: { home: "Inicio", services: "Servicios", insurance: "Reclamos de seguro", reviews: "Reseñas", gallery: "Antes y después", about: "Nosotros", contact: "Contacto" },
    breadcrumbHome: "Inicio",
    hoursLine: "Lunes a viernes, de 8:00 a.m. a 6:00 p.m.",
    saturdayLine: "Sábados con cita",
    areaLine: "Atendemos Dallas, el noroeste de Dallas y alrededores",
    ratingLine: "5.0 estrellas en Google con más de 240 reseñas",
    readAll: "Lea todas las reseñas en Google",
    googleReview: "Reseña de Google", reviewNote: "Reseña original en inglés",
    learnMore: "Más información", allServices: "Todos los servicios",
    faqHead: "Preguntas frecuentes",
    relatedReviews: "Lo que dicen nuestros clientes",
    ctaHead: "Pida hoy su cotización gratis.",
    ctaBody: "Envíe fotos del daño y le llamamos o le mandamos un texto. Si es urgente, llámenos.",
    visit: "Visítenos", directions: "Cómo llegar", hours: "Horario", contact: "Contacto", pages: "Páginas", follow: "Síganos",
    mapTitle: "Mapa de AA Auto Body Shop", loadMap: "Ver el mapa", mapNote: "Carga Google Maps",
    footBlurb: "Expertos en reparación de colisiones en Dallas desde 2017. Trabajo de calidad. Servicio honesto.",
    credit: "Sitio web por Kynetic AI", privacy: "Privacidad",
    before: "Antes", after: "Después", slider: "Antes y después de la reparación", moreDamaged: "Mostrando más de la camioneta dañada", moreRepaired: "Mostrando más de la camioneta reparada",
    afterAlt: "Toyota Tacoma gris después de la reparación, frente a AA Auto Body Shop", beforeAlt: "La misma Toyota Tacoma con el frente muy dañado antes de la reparación",
  },
  home: {
    title: "Hojalatería y pintura en Dallas, TX | AA Auto Body Shop",
    description: `Hojalatería, reparación de colisiones y pintura con color exacto en Dallas, TX. Cotización gratis y reclamos de seguro a nuestro cargo. Llame al ${phone}.`,
    eyebrow: "Trabajo de calidad. Servicio honesto.",
    h1: "Reparación de colisiones y pintura automotriz en Dallas, TX",
    sub: "Cotizaciones gratis. Trabajamos con su compañía de seguros y nos encargamos del reclamo, para que usted no tenga que preocuparse por el proceso.",
    stats: [
      { value: "5.0", label: "Calificación en Google" },
      { value: "240+", label: "Reseñas en Google" },
      { value: "2017", label: "Atendiendo Dallas desde" },
    ],
    servicesHead: "Lo que hacemos",
    stepsHead: "Cómo funciona",
    steps: [
      { title: "Cotización gratis", body: "Envíe fotos o traiga el carro." },
      { title: "Aprobación del seguro", body: "Trabajamos directamente con su aseguradora y le explicamos su deducible." },
      { title: "Reparación", body: "Trabajo estructural y de hojalatería." },
      { title: "Igualación de color", body: "Color exacto, revisado antes de que recoja su carro." },
      { title: "Entrega", body: "Revisamos el carro junto con usted." },
    ],
    whyEyebrow: "Por qué elegirnos",
    whyHead: "Combinamos mano de obra experta en hojalatería con un compromiso de integridad, precios justos y una experiencia sin complicaciones para el cliente.",
    why: [
      { title: "Integridad", body: "Precios justos, confiabilidad y verdadera pasión por hacer bien el trabajo." },
      { title: "Trabajo de calidad", body: "Reparaciones precisas de hojalatería y pintura que dejan su vehículo en perfectas condiciones." },
      { title: "El cliente primero", body: "Lo guiamos en el proceso de reparación y del seguro, para que sea sin estrés." },
    ],
    caseHead: "Reparaciones reales. Resultados reales.",
    caseTitle: "Reparación de defensa delantera", caseSub: "Historia de clienta, Diane M.",
    caseLabels: ["Problema", "Lo que hizo Edwin", "Tiempo de reparación"],
    caseRows: ["La defensa se soltó y quedó colgando después de rozar la banqueta", "La aseguró sin costo y después la reparó sin necesidad de una defensa nueva", "Unas 2 a 3 horas"],
    reviewsHead: "Lo que dicen nuestros clientes.",
    accidentHead: "¿Tuvo un accidente? Estamos para ayudarle.",
    accidentSteps: ["La seguridad primero", "Llame a la policía", "Comuníquese con su seguro", "Llame al taller", "Nosotros nos encargamos de la reparación"],
    accidentLink: "Cómo funcionan los reclamos de seguro",
    ownerEyebrow: "Conozca al gerente general",
    ownerQuote: "Somos uno de los pocos talleres de confianza en el noroeste de Dallas y alrededores. Trabajamos con su compañía de seguros y nos aseguramos de que su vehículo vuelva a la carretera y quede como estaba originalmente, o mejor, en muy poco tiempo. No dude en llamarme.",
    ownerName: "Edwin", ownerRole: "Gerente general",
    pricingHead: "Cómo funcionan los precios.",
    pricing: [
      { name: "Cotización gratis", desc: "Envíe fotos o traiga el carro. Toda cotización es gratis." },
      { name: "Reclamos de seguro", desc: "El seguro cubre la mayor parte del trabajo por colisión, menos su deducible. Trabajamos con todas las compañías de seguros." },
      { name: "Trabajos que usted paga", desc: "¿Va a pagar usted mismo? Le damos la cotización por escrito antes de empezar el trabajo." },
    ],
    communityEyebrow: "Comunidad",
    communityHead: "Orgullosos patrocinadores de Boys & Girls Clubs of America.",
    faqs: [
      { q: "¿Trabajan con seguros?", a: "Sí. Aceptamos todas las compañías de seguros y nos encargamos del reclamo con su aseguradora. Traiga su número de reclamo si lo tiene; no es necesario para una cotización gratis." },
      { q: "¿Dan cotizaciones gratis?", a: "Sí. Envíe fotos o traiga el carro y le damos una cotización gratis." },
      { q: "¿Cuánto tarda una reparación?", a: "Depende del daño. Muchos trabajos pequeños se terminan el mismo día, y la reparación de la defensa delantera de una clienta tomó de 2 a 3 horas. El trabajo de colisión mayor toma más tiempo, y su cotización incluye el tiempo estimado." },
      { q: "¿La pintura va a quedar igual?", a: "Hacemos pintura profesional e igualación de color, revisada antes de la entrega. Como escribió un cliente (reseña original en inglés): \u201Cthe paint matched perfectly and it looked as if the damage had never even happened.\u201D" },
      { q: "¿Mi seguro me puede obligar a usar cierto taller?", a: "No. La ley de Texas le permite elegir su taller. Una aseguradora no puede limitar su elección de taller." },
      { q: "¿Cuál es su horario?", a: "Lunes a viernes, de 8:00 a.m. a 6:00 p.m." },
      { q: "¿Dónde están?", a: "11310 Newkirk St Ste B, Dallas, TX 75229, en el noroeste de Dallas." },
    ] as QA[],
  },
  servicesHub: {
    title: "Servicios de hojalatería en Dallas, TX | AA Auto Body Shop",
    description: `Colisiones, defensas, abolladuras y granizo, pintura e igualación de color en Dallas. Cotizaciones gratis. Llame al ${phone}.`,
    h1: "Servicios de hojalatería y colisión en Dallas, TX",
    intro: "Todo trabajo empieza con una cotización gratis. Trabajamos con todas las aseguradoras y nos encargamos del reclamo, y los trabajos que usted paga se cotizan por escrito antes de empezar.",
    insuranceCard: "Trabajamos con su compañía de seguros y nos encargamos del reclamo con ellos.",
  },
  services,
  insurance: {
    title: "Ayuda con reclamos de seguro en Dallas, TX | AA Auto Body Shop",
    description: `Ayuda con reclamos de seguro en Dallas. Trabajamos con todas las aseguradoras y nos encargamos del reclamo. Cotización gratis. Llame al ${phone}.`,
    h1: "Ayuda con reclamos de seguro en Dallas, TX",
    intro: [
      "Reparar el carro es un problema. Lograr que el seguro lo pague es otro. Trabajamos con su compañía de seguros y nos encargamos del reclamo con ellos, para que usted no quede en medio.",
      "Aceptamos todas las aseguradoras, ya sea que el reclamo sea con su propia póliza o con la del otro conductor.",
    ],
    sections: [
      {
        h2: "Usted elige el taller",
        paras: [
          "La ley de Texas protege su elección. Según la sección 1952.301 del Código de Seguros de Texas, una compañía de seguros no puede limitar su elección de taller, y no puede obligar a quien reclama con la póliza de otro conductor a usar un taller en particular. Si el ajustador le recomienda un taller de su lista, usted puede elegir AA Auto Body Shop de todos modos.",
        ],
      },
      {
        h2: "Cómo funciona el reclamo con nosotros",
        list: [
          "Reporte el accidente a su compañía de seguros, o a la del otro conductor si fue su culpa, y pida un número de reclamo.",
          "Traiga el carro o envíe fotos para una cotización gratis. El número de reclamo ayuda, pero no es necesario para la cotización.",
          "Trabajamos directamente con la aseguradora en la reparación y le explicamos su deducible.",
          "Reparamos el carro, igualamos la pintura y lo revisamos antes de la entrega.",
          "Recoge su carro y lo revisamos junto con usted.",
        ],
      },
      {
        h2: "Su propia póliza o la del otro conductor",
        paras: [
          "Si hace el reclamo con su propia cobertura de colisión, normalmente usted paga su deducible y su aseguradora cubre el resto de la reparación aprobada. Si el otro conductor tuvo la culpa, normalmente su aseguradora es responsable de la reparación, y muchas veces usted no paga deducible. Cada reclamo es diferente, así que pregúntele a su aseguradora por el suyo. Nosotros le explicamos lo que vemos con palabras claras.",
        ],
      },
      {
        h2: "¿No va a usar el seguro?",
        paras: [
          "Algunas personas prefieren pagar ellas mismas un daño pequeño. Está bien. Le damos la cotización por escrito antes de empezar, para que usted decida.",
        ],
      },
    ] as Section[],
    faqs: [
      { q: "¿Trabajan con mi compañía de seguros?", a: "Trabajamos con todas las compañías de seguros." },
      { q: "¿Necesito número de reclamo antes de la cotización?", a: "No. Ayuda, pero la cotización gratis no lo requiere." },
      { q: "¿La aseguradora me puede obligar a usar su taller?", a: "No. La sección 1952.301 del Código de Seguros de Texas dice que una aseguradora no puede limitar su elección de taller." },
      { q: "¿Qué es el deducible?", a: "Es la parte de la reparación que usted paga en un reclamo con su propia póliza. Su aseguradora paga el resto de la reparación aprobada. Le explicamos su deducible antes de empezar." },
    ] as QA[],
    reviewIds: ["tiffany", "doug"],
  },
  estimate: {
    title: "Cotización gratis | AA Auto Body Shop, Dallas TX",
    description: `Pida una cotización gratis de hojalatería en AA Auto Body Shop en Dallas. Envíe fotos del daño y le llamamos o le mandamos un texto. ${phone}.`,
    h1: "Pida una cotización gratis",
    intro: "Envíe algunos datos y fotos del daño. Le llamamos o le mandamos un texto con su cotización gratis. Si es urgente, llámenos al " + phone + ".",
    form: {
      name: "Nombre", namePh: "Su nombre completo",
      phone: "Número de teléfono", phonePh: "(214) 555-0123",
      email: "Correo electrónico (opcional)", emailPh: "usted@correo.com",
      vehicle: "Año, marca y modelo", vehiclePh: "ej. Honda Accord 2018",
      what: "¿Qué pasó?", whatPh: "ej. Me chocaron por atrás en un semáforo, se rompió la defensa",
      photos: "Fotos del daño (opcional)", photosHelp: "Hasta 6 fotos. Las fotos nos ayudan a darle una mejor cotización.", addPhotos: "Agregar fotos", removePhoto: "Quitar foto",
      insurance: "¿Es un reclamo de seguro?", yes: "Sí", no: "No", notSure: "No estoy seguro",
      insurer: "Compañía de seguros (opcional)", insurerPh: "Nombre de la compañía",
      claim: "Número de reclamo (opcional)", claimPh: "Número de reclamo",
      contactPref: "¿Cómo prefiere que nos comuniquemos?", byCall: "Llamada", byText: "Mensaje de texto",
      date: "Fecha preferida para traer el carro (opcional)",
      consent: "Solo usamos estos datos para comunicarnos con usted sobre su cotización.",
      submit: "Enviar para mi cotización gratis", sending: "Enviando…",
      thanksHead: "Gracias. Recibimos su solicitud.",
      thanks: `Le llamamos o le mandamos un texto con su cotización gratis. Si es urgente, llame al ${phone}.`,
      another: "Enviar otra solicitud",
      error: `Lo sentimos, su solicitud no se envió. Por favor llámenos o mándenos un texto al ${phone}.`,
      errName: "Por favor escriba su nombre.", errPhone: "Por favor escriba un número de teléfono donde podamos localizarlo.", errEmail: "Por favor revise el correo electrónico.",
      errVehicle: "Por favor escriba el año, la marca y el modelo.", errWhat: "Cuéntenos brevemente qué pasó.",
      errPhotos: "Algunas fotos no se pudieron agregar. Intente de nuevo con fotos JPG o PNG.",
      tooMany: "Puede agregar hasta 6 fotos.",
      checking: "Verificando que es una persona…",
    },
    side: { head: "¿Prefiere hablar?", body: "Llame o mande un texto al taller.", whatNext: "Qué sigue", next: ["Revisamos sus fotos y datos.", "Le llamamos o le mandamos un texto con su cotización gratis.", "Usted elige cuándo traer el carro."] },
  },
  reviewsPage: {
    title: "Reseñas | AA Auto Body Shop, Dallas TX",
    description: `AA Auto Body Shop tiene una calificación de 5.0 en Google con más de 240 reseñas. Lea lo que dicen los conductores de Dallas. ${phone}.`,
    h1: "Reseñas de clientes",
    intro: "AA Auto Body Shop tiene una calificación de 5.0 en Google con más de 240 reseñas. Estas son algunas, tal como las escribieron (en inglés).",
    themesHead: "Lo que más mencionan los clientes",
    themes: ["La calidad de la reparación", "Lo recomiendan", "Personal amable y profesional", "Entrega rápida", "Precio justo", "Comunicación honesta"],
  },
  gallery: {
    title: "Antes y después | AA Auto Body Shop, Dallas TX",
    description: `Fotos de antes y después de reparaciones de colisión en AA Auto Body Shop en Dallas, TX. Cotizaciones gratis. Llame al ${phone}.`,
    h1: "Antes y después",
    intro: "Reparaciones reales de nuestro taller. Mueva el control para comparar.",
    tacoma: "Toyota Tacoma, reparación de colisión frontal",
    more: "Hay más fotos de antes y después en nuestro Facebook e Instagram.",
  },
  about: {
    title: "Nosotros | AA Auto Body Shop, Dallas TX",
    description: `AA Auto Body Shop atiende Dallas desde 2017 con reparación de colisiones, pintura y ayuda con reclamos de seguro. Llame al ${phone}.`,
    h1: "Sobre AA Auto Body Shop",
    paras: [
      "Somos AA Auto Body Shop, con orgullo atendiendo Dallas desde 2017. Nos especializamos en hojalatería y reparación de colisiones de alta calidad, y nos encargamos de todo, desde los reclamos de seguro hasta la igualación de color. Nos enfocamos en la integridad, la precisión y una experiencia sin estrés para cada cliente.",
      "AA Auto Body Shop, fundado en 2017 en Dallas, se basa en la integridad, el buen trabajo y el servicio centrado en el cliente. Nos especializamos en reparaciones precisas de hojalatería y pintura, dejando los vehículos en perfectas condiciones y ganando reseñas de cinco estrellas de forma constante. Nuestra reputación se basa en precios justos, confiabilidad y una verdadera pasión por hacer bien el trabajo.",
    ],
    missionHead: "Nuestra misión",
    mission: "Nuestra misión en AA Auto Body Shop es ofrecer soluciones excepcionales de reparación automotriz con integridad y buen trabajo. Queremos dar a cada cliente una experiencia fácil y sin estrés, guiándolo en el proceso de reparación y del seguro. Nuestra meta es dejar los vehículos perfectos mientras construimos relaciones duraderas basadas en la confianza, la calidad y el compromiso con la satisfacción del cliente.",
    visitHead: "Su primera visita",
    visit: "Cuando visite AA Auto Body Shop, queremos que vea más que un servicio de reparación. Queremos que se sienta seguro de que su vehículo está en manos de profesionales capacitados a quienes de verdad les importa. Desde el primer contacto, lo guiamos en el proceso, respondemos sus preguntas y le mostramos la calidad y la integridad por las que nos conocen. No solo reparamos carros, construimos confianza.",
    communityHead: "En la comunidad",
    community: "Somos orgullosos patrocinadores de Boys & Girls Clubs of America. Gracias por apoyar a un negocio local.",
  },
  contact: {
    title: "Contacto | AA Auto Body Shop, 11310 Newkirk St, Dallas TX",
    description: `Visite AA Auto Body Shop en 11310 Newkirk St Ste B, Dallas, TX 75229. Abierto de lunes a viernes, de 8 a.m. a 6 p.m. Llame o mande un texto al ${phone}.`,
    h1: "Contacto",
    intro: "Llame, mande un texto o un correo, o pase al taller. Toda cotización es gratis.",
    email: "Correo electrónico",
  },
  privacy: {
    title: "Privacidad | AA Auto Body Shop",
    description: "Cómo maneja AA Auto Body Shop los datos y las fotos que envía por este sitio web.",
    h1: "Privacidad",
    sections: [
      { h2: "Qué recopilamos", paras: ["Cuando pide una cotización, recopilamos lo que escribe en el formulario (su nombre, número de teléfono, correo opcional, su vehículo, qué pasó, datos opcionales del seguro y una fecha preferida) y las fotos que agregue."] },
      { h2: "Cómo lo usamos", paras: ["Usamos estos datos solo para comunicarnos con usted sobre su cotización y su reparación. No vendemos su información ni la usamos para mensajes de publicidad."] },
      { h2: "Cuánto tiempo guardamos las fotos", paras: ["Las fotos se envían al taller por correo y se guardan en un almacenamiento privado hasta por 90 días; después se borran."] },
      { h2: "Estadísticas", paras: ["Este sitio puede usar estadísticas respetuosas de la privacidad que cuentan visitas sin cookies y sin seguirlo en otros sitios web."] },
      { h2: "Preguntas", paras: [`Llame al ${phone} o escriba a aaautobody2018@gmail.com.`] },
    ] as Section[],
  },
  notFound: { title: "Página no encontrada | AA Auto Body Shop", h1: "No encontramos esa página.", body: "Es posible que la página haya cambiado. Pruebe una de estas." },
};
