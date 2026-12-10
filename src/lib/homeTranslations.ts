import { SiteLanguage } from './locale';

export interface HomeStrings {
  nav: {
    farmers: string;
    staff: string;
    products: string;
    locations: string;
    staffLogin: string;
    staffPortal: string;
    ratesButton: string;
    langSwitchAria: string;
  };
  hero: {
    subheadline: string;
    primaryCta: string;
    rateLabel: string;
    perLiter: string;
    payoutSchedule: string;
    qualityLabel: string;
    qualityValue: string;
    intakePrefix: string;
  };
  farmers: {
    headline: string;
    trustBadge: string;
    steps: {
      stepNumber: string;
      metaText: string;
      title: string;
      description: string;
    }[];
    locatorHeadline: string;
    locatorSubheadline: string;
    regionLabel: string;
    allRegionsLabel: string;
    districtLabel: string;
    districtPlaceholder: string;
    emptyFilter: string;
    resetFilter: string;
    statusActive: string;
    statusPlanned: string;
  };
  staff: {
    portalLoggedIn: string;
    portalLoggedOut: string;
    slides: {
      header: string;
      highlightLabel: string;
      summary: string;
    }[];
  };
  products: {
    primaryCta: string;
    secondaryCta: string;
    storageMap: Record<string, string>;
    shelfLifeMap: Record<string, string>;
    taglineMap: Record<string, string>;
  };
  wholesale: {
    headline: string;
    description: string;
    submittedTitle: string;
    submittedBodyPrefix: string;
    submittedBodyMid: string;
    submittedBodyRecorded: string;
    submittedBodyEnd: string;
    submitAnother: string;
    businessLabel: string;
    businessPlaceholder: string;
    contactLabel: string;
    contactPlaceholder: string;
    phoneEmailLabel: string;
    regionLabel: string;
    regionPlaceholder: string;
    productLabel: string;
    allLineupOption: string;
    footerNote: string;
    submitting: string;
    submitButton: string;
    errBusinessContact: string;
    errPhoneEmail: string;
    errSubmitFailed: string;
  };
  impact: {
    farmersLabel: string;
    farmersDesc: string;
    mccsLabel: string;
    mccsDesc: string;
    litersLabel: string;
    litersDesc: string;
  };
  footer: {
    wholesaleCta: string;
    supportDeskPrefix: string;
    operationsPortal: string;
    staffLogin: string;
    rightsReserved: string;
    copyContactLabel: string;
  };
}

export const HOME_TRANSLATIONS: Record<SiteLanguage, HomeStrings> = {
  en: {
    nav: {
      farmers: 'For Farmers',
      staff: 'MCC Staff',
      products: 'Our Products',
      locations: 'Locations',
      staffLogin: 'Staff Login',
      staffPortal: 'Staff Portal',
      ratesButton: 'Drop-Off Rates',
      langSwitchAria: 'Switch language to Swahili',
    },
    hero: {
      subheadline:
        'Connecting Tanzanian dairy farmers, modern Milk Collection Centers (MCCs), and pure dairy products.',
      primaryCta: 'Find Nearest Collection Center',
      rateLabel: 'Current Drop-Off Rate',
      perLiter: 'Liter',
      payoutSchedule: 'Bi-Weekly & Direct Mobile/Bank Settlement',
      qualityLabel: 'Quality Verification',
      qualityValue: '100% Gate Tested',
      intakePrefix: 'Intake',
    },
    farmers: {
      headline: 'Simple Morning Drop-Off, Verified Quality, Predictable Payouts',
      trustBadge: '100% Transparent Lactometer & Gate Testing',
      steps: [
        {
          stepNumber: '01.',
          metaText: '{{dropOffHours}}',
          title: 'Morning Milk Delivery',
          description:
            'Deliver raw milk in clean food-grade stainless or aluminum cans during intake hours.',
        },
        {
          stepNumber: '02.',
          metaText: 'TSh {{milkPrice}} / Liter',
          title: 'Instant Testing & Digital Entry',
          description:
            'Milk undergoes quick alcohol, density, and temperature screening at the center gate and is recorded digitally under your farmer account.',
        },
        {
          stepNumber: '03.',
          metaText: '{{payoutSchedule}}',
          title: 'On-Time Payments',
          description:
            'Receive verified payouts directly through your preferred bank account or mobile money settlement.',
        },
      ],
      locatorHeadline: 'Interactive MCC Locator',
      locatorSubheadline:
        'Filter Milk Collection Centers by region or district for intake hours and gate contacts.',
      regionLabel: 'Region',
      allRegionsLabel: 'All Regions',
      districtLabel: 'District or Center',
      districtPlaceholder: 'e.g. Nyamagana, Tarime...',
      emptyFilter: 'No collection centers matched that filter.',
      resetFilter: 'Reset Filter',
      statusActive: 'Active',
      statusPlanned: 'Coming Soon',
    },
    staff: {
      portalLoggedIn: 'Open Operations Workspace',
      portalLoggedOut: 'Staff Portal Sign In',
      slides: [
        {
          header: 'Cold-Chain Hygiene & Direct Operational Portal',
          highlightLabel: 'Gate Reception to HQ Factory Intake',
          summary:
            'Collection center staff, quality controllers, and cashiers follow strict dairy preservation standards from gate reception to HQ factory intake.',
        },
        {
          header: 'Chilling Temp',
          highlightLabel: '≤ 4.0 °C Target',
          summary:
            'Rapidly chill raw intake within 2 hours to preserve freshness and low bacterial count.',
        },
        {
          header: 'Tank Sanitation',
          highlightLabel: 'CIP Every Dispatch',
          summary:
            'Full alkaline & acid clean-in-place cycle logged on every stainless tank and milk can.',
        },
        {
          header: 'Transport',
          highlightLabel: 'Sealed Bulk Tankers',
          summary:
            'Scheduled insulated tankers dispatch verified batches with digital seal & QA logs.',
        },
      ],
    },
    products: {
      primaryCta: 'Learn more',
      secondaryCta: 'Order Wholesale',
      storageMap: {},
      shelfLifeMap: {},
      taglineMap: {},
    },
    wholesale: {
      headline: 'Wholesale & Distributor Inquiries',
      description:
        'Submit a trade inquiry directly to our headquarters database for wholesale case pricing, chilled delivery schedules, or UHT carton allocations.',
      submittedTitle: 'Wholesale Inquiry Saved to HQ Queue',
      submittedBodyPrefix: 'Thank you,',
      submittedBodyMid: 'Your request for',
      submittedBodyRecorded: 'has been recorded for our HQ distribution desk and we will contact',
      submittedBodyEnd: 'shortly.',
      submitAnother: 'Submit Another Inquiry',
      businessLabel: 'Shop / Distributor Name',
      businessPlaceholder: 'e.g. Mwanza Mart Distributors',
      contactLabel: 'Contact Person',
      contactPlaceholder: 'Full name',
      phoneEmailLabel: 'Phone or Email',
      regionLabel: 'Delivery Region',
      regionPlaceholder: 'e.g. Shinyanga / Mwanza',
      productLabel: 'Product Lineup',
      allLineupOption: 'Full Jamukaya Product Lineup',
      footerNote: 'Direct factory dispatch & cold-chain delivery scheduling.',
      submitting: 'Submitting Inquiry...',
      submitButton: 'Request Wholesale Quote',
      errBusinessContact: 'Please provide your business name and contact person.',
      errPhoneEmail: 'Please enter a valid East African phone number or email address.',
      errSubmitFailed: 'Could not submit right now. Please contact directly:',
    },
    impact: {
      farmersLabel: 'Active Farmers',
      farmersDesc: 'Partner dairy farmers registered across the collection network.',
      mccsLabel: 'Collection Centers',
      mccsDesc: 'Operational MCC chilling hubs verified with gate quality testing.',
      litersLabel: 'Liters Processed Daily at HQ',
      litersDesc: 'Raw cold-chain intake processed into UHT, Yogurt, and Mtindi at HQ.',
    },
    footer: {
      wholesaleCta: 'Wholesale/Distributor Inquiries',
      supportDeskPrefix: 'MCC Support Desk',
      operationsPortal: 'Operations Portal',
      staffLogin: 'Staff Login',
      rightsReserved: 'All rights reserved.',
      copyContactLabel: 'Copy Contact',
    },
  },
  sw: {
    nav: {
      farmers: 'Kwa Wakulima',
      staff: 'Wafanyakazi wa MCC',
      products: 'Bidhaa Zetu',
      locations: 'Vituo Vyetu',
      staffLogin: 'Ingia (Wafanyakazi)',
      staffPortal: 'Tovuti ya Kazi',
      ratesButton: 'Bei za Maziwa',
      langSwitchAria: 'Badili lugha kwenda Kiingereza',
    },
    hero: {
      subheadline:
        'Tunawaunganisha wafugaji wa ng’ombe wa maziwa Tanzania na Afrika Mashariki, vituo vya kisasa vya ukusanyaji maziwa (MCCs), na bidhaa halisi za maziwa.',
      primaryCta: 'Tafuta Kituo cha Karibu',
      rateLabel: 'Bei ya Sasa ya Maziwa',
      perLiter: 'Lita',
      payoutSchedule: 'Malipo ya Kila Wiki Mbili & Benki/Simu Moja kwa Moja',
      qualityLabel: 'Uhakiki wa Ubora',
      qualityValue: '100% Hupimwa Kituoni',
      intakePrefix: 'Muda wa Kupokea',
    },
    farmers: {
      headline: 'Uwasilishaji Rahisi Asubuhi, Ubora Uliohakikiwa, Malipo ya Uhakika',
      trustBadge: '100% Uwazi Katika Vipimo vya Laktomita & Ubora Kituoni',
      steps: [
        {
          stepNumber: '01.',
          metaText: '{{dropOffHours}}',
          title: 'Uwasilishaji wa Maziwa Asubuhi',
          description:
            'Wasilisha maziwa mabichi katika madumu safi ya chuma au alumini yaliyoidhinishwa wakati wa saa za upokeaji.',
        },
        {
          stepNumber: '02.',
          metaText: 'TSh {{milkPrice}} / Lita',
          title: 'Vipimo vya Haraka & Usajili wa Kidijitali',
          description:
            'Maziwa hukaguliwa kwa vipimo vya pombe, uzito na joto langoni na kurekodiwa papo hapo kwenye akaunti yako ya mkulima.',
        },
        {
          stepNumber: '03.',
          metaText: '{{payoutSchedule}}',
          title: 'Malipo Kwa Wakati',
          description:
            'Pokea malipo yako yaliyothibitishwa moja kwa moja kupitia akaunti yako ya benki au malipo ya simu.',
        },
      ],
      locatorHeadline: 'Kituo cha Kutafuta MCC',
      locatorSubheadline:
        'Chuja Vituo vya Ukusanyaji Maziwa (MCC) kwa mkoa au wilaya ili kuona saa za kazi na mawasiliano.',
      regionLabel: 'Mkoa',
      allRegionsLabel: 'Mikoa Yote',
      districtLabel: 'Wilaya au Kituo',
      districtPlaceholder: 'mf. Nyamagana, Tarime...',
      emptyFilter: 'Hakuna vituo vya ukusanyaji vilivyolingana na utafutaji huo.',
      resetFilter: 'Weka Upya Kichujio',
      statusActive: 'Kinafanya Kazi',
      statusPlanned: 'Kinakuja Hivi Karibuni',
    },
    staff: {
      portalLoggedIn: 'Fungua Eneo la Kazi',
      portalLoggedOut: 'Ingia Kwenye Mfumo',
      slides: [
        {
          header: 'Usafi wa Mnyororo Baridi & Mfumo wa Uendeshaji',
          highlightLabel: 'Upokeaji Kituoni hadi Kiwandani Makao Makuu',
          summary:
            'Wafanyakazi wa vituo, wakaguzi wa ubora na makashia hufuata viwango vikali vya uhifadhi wa maziwa tangu yanapopokelewa hadi kiwandani.',
        },
        {
          header: 'Kiwango cha Ubaridi',
          highlightLabel: 'Lengo ≤ 4.0 °C',
          summary:
            'Poza maziwa mabichi kwa haraka ndani ya saa 2 ili kulinda ubichi na kupunguza bakteria.',
        },
        {
          header: 'Usafi wa Matanki',
          highlightLabel: 'Usafishaji wa CIP Kila Safari',
          summary:
            'Mzunguko kamili wa kusafisha matanki ya chuma na madumu ya maziwa hurekodiwa kwa kila shehena.',
        },
        {
          header: 'Usafirishaji Salama',
          highlightLabel: 'Malori ya Matanki Yenye Lakiri',
          summary:
            'Malori maalum yenye uhifadhi wa baridi husafirisha maziwa yaliyohakikiwa yakiwa na lakiri ya kidijitali na ripoti ya ubora.',
        },
      ],
    },
    products: {
      primaryCta: 'Jifunze Zaidi',
      secondaryCta: 'Agiza Kwa Jumla',
      storageMap: {
        'No Refrigeration Needed Unopened': 'Haihitaji Jokofu Kabla ya Kufunguliwa',
        'Ready-to-Pack Lunchbox Carton': 'Tayari kwa Pakiti ya Shule na Safari',
        'Shelf-Stable Pantry Pack': 'Hudumu Kabatini Bila Jokofu',
        'Keep Refrigerated 2–4 °C': 'Hifadhi Kwenye Baridi 2–4 °C',
      },
      shelfLifeMap: {
        '6 Months Ambient': 'Miezi 6 Kwenye Joto la Kawaida',
        '21 Days Chilled': 'Siku 21 Kwenye Ubaridi',
        '14 Days Chilled': 'Siku 14 Kwenye Ubaridi',
      },
      taglineMap: {
        'plain-uht': 'Lishe halisi ya kila siku, haihitaji jokofu kabla ya kufunguliwa.',
        'uht-strawberry': 'Kinywaji kitamu cha stroberi kwa watoto na safari.',
        'uht-chocolate': 'Ladha tamu ya chokoleti iliyosheheni ubora wa maziwa.',
        'uht-vanilla': 'Ladha laini na yenye harufu nzuri ya vanila.',
        'strawberry-yogurt': 'Mtindi mzito na laini uliotengenezwa kwa ladha ya stroberi.',
        'vanilla-yogurt': 'Mtindi maridadi wa vanila unaofaa wakati wowote.',
        'chocolate-yogurt': 'Mtindi laini wa chokoleti wenye ladha ya kipekee.',
        mtindi: 'Maziwa halisi ya mtindi yaliyochachushwa kwa ajili ya mlo wa kila siku.',
      },
    },
    wholesale: {
      headline: 'Maswali ya Jumla na Wasambazaji',
      description:
        'Tuma maombi ya biashara moja kwa moja makao makuu kwa bei za jumla, ratiba ya usafirishaji wa ubaridi, au mgao wa katoni za UHT.',
      submittedTitle: 'Ombi la Jumla Limehifadhiwa Makao Makuu',
      submittedBodyPrefix: 'Asante,',
      submittedBodyMid: 'Ombi lako la',
      submittedBodyRecorded: 'limepokelewa na dawati letu la usambazaji makao makuu na tutawasiliana kupitia',
      submittedBodyEnd: 'hivi punde.',
      submitAnother: 'Tuma Ombi Lingine',
      businessLabel: 'Jina la Duka / Msambazaji',
      businessPlaceholder: 'mf. Mwanza Mart Distributors',
      contactLabel: 'Jina la Mhusika',
      contactPlaceholder: 'Jina kamili',
      phoneEmailLabel: 'Simu au Barua Pepe',
      regionLabel: 'Mkoa wa Uwasilishaji',
      regionPlaceholder: 'mf. Shinyanga / Mwanza / Nairobi',
      productLabel: 'Aina ya Bidhaa',
      allLineupOption: 'Bidhaa Zote za Jamukaya',
      footerNote: 'Usafirishaji wa moja kwa moja kutoka kiwandani kwa ratiba ya mnyororo baridi.',
      submitting: 'Inatuma Ombi...',
      submitButton: 'Omba Bei ya Jumla',
      errBusinessContact: 'Tafadhali weka jina la biashara na jina la mhusika.',
      errPhoneEmail: 'Tafadhali weka namba sahihi ya simu au barua pepe.',
      errSubmitFailed: 'Imeshindikana kutuma kwa sasa. Tafadhali wasiliana nasi kupitia:',
    },
    impact: {
      farmersLabel: 'Wakulima Hai',
      farmersDesc: 'Wafugaji washirika waliosajiliwa katika mtandao wetu wa ukusanyaji.',
      mccsLabel: 'Vituo vya Ukusanyaji',
      mccsDesc: 'Vituo vya MCC vinavyofanya kazi kwa vipimo halisi vya ubora.',
      litersLabel: 'Lita Zinazochakatwa Kila Siku HQ',
      litersDesc: 'Maziwa mabichi yanayochakatwa kuwa UHT, Yogurt, na Mtindi kiwandani.',
    },
    footer: {
      wholesaleCta: 'Maswali ya Jumla / Wasambazaji',
      supportDeskPrefix: 'Dawati la Msaada la MCC',
      operationsPortal: 'Tovuti ya Uendeshaji',
      staffLogin: 'Ingia (Wafanyakazi)',
      rightsReserved: 'Haki zote zimehifadhiwa.',
      copyContactLabel: 'Nakili Mawasiliano',
    },
  },
};
