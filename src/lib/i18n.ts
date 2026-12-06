import type { Language } from '../types';

export const copy: Record<
  Language,
  {
    navServices: string;
    navPortfolio: string;
    navProcess: string;
    navAbout: string;
    signIn: string;
    openWorkspace: string;
    staffSignIn: string;
    heroKicker: string;
    heroTitle: string;
    heroBody: string;
    heroPrimaryCta: string;
    heroSecondaryCta: string;
    stat1Val: string;
    stat1Label: string;
    stat2Val: string;
    stat2Label: string;
    stat3Val: string;
    stat3Label: string;
    stat4Val: string;
    stat4Label: string;
    catalogTitle: string;
    catalogSubtitle: string;
    filterAll: string;
    filterDesign: string;
    filterStudio: string;
    quoteNote: string;
    orderBookCta: string;
    processTitle: string;
    process1Title: string;
    process1Body: string;
    process2Title: string;
    process2Body: string;
    process3Title: string;
    process3Body: string;
    aboutTitle: string;
    aboutBody: string;
    footerNote: string;
    clientOrdersTitle: string;
    clientDeliveriesTitle: string;
  }
> = {
  en: {
    navServices: 'Services',
    navPortfolio: 'Catalog',
    navProcess: 'Process',
    navAbout: 'Studio',
    signIn: 'Sign In',
    openWorkspace: 'Open Portal',
    staffSignIn: 'Staff Login',
    heroKicker: 'RWANDA · WEST PROVINCE · NYAMASHEKE DISTRICT · TYAZO CITY',
    heroTitle: 'Bespoke print craft and studio photography, built to your brief.',
    heroBody:
      'Browse our printing, graphic design, and studio photography capabilities freely. When you are ready to book or order, open a direct chat with reception to negotiate pricing, pay via Mobile Money, and track delivery.',
    heroPrimaryCta: 'Explore Services',
    heroSecondaryCta: 'Client Sign In',
    stat1Val: '5 Designers',
    stat1Label: 'Print & Brand Craft',
    stat2Val: '4 Photographers',
    stat2Label: 'Studio & Field Crew',
    stat3Val: '3 Months',
    stat3Label: 'Final File Download Link',
    stat4Val: 'MoMo & Airtel',
    stat4Label: 'Verified Local Payment',
    catalogTitle: 'Products & Services',
    catalogSubtitle:
      'No fixed public price tags — select any item to negotiate dimensions, quantities, and delivery terms directly with reception.',
    filterAll: 'All Services',
    filterDesign: 'Design & Print',
    filterStudio: 'Studio & Field',
    quoteNote: 'Custom Quote · Negotiate in Chat',
    orderBookCta: 'Order / Book Now',
    processTitle: 'How Ordering Works',
    process1Title: '01. Select & Connect',
    process1Body:
      'Choose any service or print product, sign in with Email or Google, and your selected item opens directly inside a live reception chat.',
    process2Title: '02. Agree & Pay Locally',
    process2Body:
      'Reception agrees the price and delivery terms with you, shares the MoMo or Airtel payment code, and verifies your transaction.',
    process3Title: '03. Proof, Print & 3-Month Link',
    process3Body:
      'Approve design proofs in chat before printing, then receive your finished prints or a private high-res download link valid for 3 months.',
    aboutTitle: 'Rooted in Nyamasheke, Ready for Any Brief',
    aboutBody:
      'From 10m x 5m glossy vinyl posters to executive portraits and nationwide wedding coverage, our reception, design, and photography desks coordinate every job card to deadline.',
    footerNote: 'ONE AND ONLY DESIGNERS GROUP LTD · RWANDA - WEST PROVINCE - NYAMASHEKE DISTRICT - TYAZO CITY',
    clientOrdersTitle: 'Your Job & Order Status',
    clientDeliveriesTitle: 'Final Download Links (Valid 3 Months)',
  },
  rw: {
    navServices: 'Serivisi',
    navPortfolio: 'Ibikorerwa',
    navProcess: 'Imikorere',
    navAbout: 'Studio',
    signIn: 'Injira',
    openWorkspace: 'Reba Konti',
    staffSignIn: 'Kwinjira kw’Abakozi',
    heroKicker: 'RWANDA · IBURENGERAZUBA · AKARERE KA NYAMASHEKE · TYAZO',
    heroTitle: 'Igishushanyo, icapwa rigezweho n’amafoto bya kinyamwuga.',
    heroBody:
      'Reba serivisi zacu zose n’ibicuruzwa nta kiguzi cyangwa iyandikisha risabwa. Iyo wifuza gutumiza cyangwa gufata gahunda, ufungura ikiganiro na reception mukumvikana igiciro na kode yo kwishyura.',
    heroPrimaryCta: 'Reba Serivisi',
    heroSecondaryCta: 'Injira nk’Umukiriya',
    stat1Val: 'Abashushanya 5',
    stat1Label: 'Igishushanyo n’Icapwa',
    stat2Val: 'Abafotora 4',
    stat2Label: 'Studio no Hanze',
    stat3Val: 'Amezi 3',
    stat3Label: 'Link yo Gukuraho Dosiye',
    stat4Val: 'MoMo & Airtel',
    stat4Label: 'Kwishyura Kwemejwe',
    catalogTitle: 'Ibicuruzwa na Serivisi',
    catalogSubtitle:
      'Nta giciro gihamye cyanditse — hitamo icyo wifuza maze wumvikane na reception ingano, igiciro n’uburyo bwo kukikugezaho.',
    filterAll: 'Serivisi Zose',
    filterDesign: 'Igishushanyo & Icapwa',
    filterStudio: 'Studio & Hanze',
    quoteNote: 'Igiciro cyumvikanwaho mu kiganiro',
    orderBookCta: 'Tumiza / Fata Gahunda',
    processTitle: 'Uko Gutumiza Bikorwa',
    process1Title: '01. Hitamo maze Wandikire Reception',
    process1Body:
      'Hitamo serivisi cyangwa igicuruzwa, injira ukoresheje Email cyangwa Google, uhite ubona ikiganiro na reception cyerekana icyo wahisemo.',
    process2Title: '02. Umvikane maze Wishyure',
    process2Body:
      'Reception iguha igiciro n’amabwiriza yo kwishyura kuri MoMo cyangwa Airtel, ikemeza ubwishyu bwawe unyujije igihamya mu kiganiro.',
    process3Title: '03. Isuzuma, Icapwa na Link y’Amezi 3',
    process3Body:
      'Ubanza kwemeza igishushanyo mbere yo gucapwa, nyuma ugahabwa ibyacapwe cyangwa link yo gukuraho dosiye zawe imara amezi 3.',
    aboutTitle: 'Ikorera i Nyamasheke ku Rwego Ruhanitse',
    aboutBody:
      'Kuva ku byapa binini bya 10m x 5m kugeza ku mafoto yo muri studio n’ibirori, itsinda ryacu rya reception, abashushanya n’abafotora bakorana neza ku gihe.',
    footerNote: 'ONE AND ONLY DESIGNERS GROUP LTD · RWANDA - WEST PROVINCE - NYAMASHEKE DISTRICT - TYAZO CITY',
    clientOrdersTitle: 'Aho Ibyo Watumije Bigeze',
    clientDeliveriesTitle: 'Link za Dosiye Zanyuma (Zimara Amezi 3)',
  },
};
