export interface CounterPhotoInfo {
  photo: string;
  caption: string;
  speedAvg: string;
  peakHour: string;
  peakDay: string;
  district: string;
  lat: number;
  lng: number;
}

const RAW_COUNTER_PHOTOS: { [key: string]: CounterPhotoInfo } = {
  'CB1101': {
    photo: '/images/counters/CB1101.webp',
    caption: 'Avenue des Arts 26 (Inner Ring Cycle Highway)',
    speedAvg: '18.4 km/h',
    peakHour: '540 bikes/h (08:30 AM)',
    peakDay: '4,890 bikes',
    district: 'Brussels-City',
    lat: 50.8467,
    lng: 4.3685
  },
  'CB1142': {
    photo: '/images/counters/CB1142.webp',
    caption: 'Rue de la Loi 130 (European Quarter Track)',
    speedAvg: '19.2 km/h',
    peakHour: '610 bikes/h (08:45 AM)',
    peakDay: '5,210 bikes',
    district: 'European Quarter',
    lat: 50.8436,
    lng: 4.3792
  },
  'CB1143': {
    photo: '/images/counters/CB1143.webp',
    caption: 'Rue de la Loi 145 (Schuman Direction)',
    speedAvg: '17.8 km/h',
    peakHour: '490 bikes/h (05:30 PM)',
    peakDay: '4,450 bikes',
    district: 'Schuman',
    lat: 50.8430,
    lng: 4.3820
  },
  'CB2105': {
    photo: '/images/counters/CB2105.webp',
    caption: 'Boulevard Poincaré 75 (Gare du Midi Link)',
    speedAvg: '16.5 km/h',
    peakHour: '430 bikes/h (05:15 PM)',
    peakDay: '3,920 bikes',
    district: 'Anderlecht / Midi',
    lat: 50.8402,
    lng: 4.3361
  },
  'CAT17': {
    photo: '/images/counters/CAT17.webp',
    caption: 'Quai de Veeweyde 11 (Canal Cycle Express)',
    speedAvg: '21.3 km/h',
    peakHour: '380 bikes/h (06:00 PM)',
    peakDay: '3,150 bikes',
    district: 'Anderlecht Canal',
    lat: 50.8320,
    lng: 4.3050
  },
  'CB02411': {
    photo: '/images/counters/CB02411.webp',
    caption: 'Chaussée de Vilvorde (North Industrial Track)',
    speedAvg: '22.1 km/h',
    peakHour: '310 bikes/h (07:45 AM)',
    peakDay: '2,680 bikes',
    district: 'Laeken / North',
    lat: 50.8870,
    lng: 4.3710
  },
  'CB1599': {
    photo: '/images/counters/CB1599.webp',
    caption: 'Avenue Franklin Roosevelt 48 (ULB Campus)',
    speedAvg: '18.9 km/h',
    peakHour: '410 bikes/h (09:00 AM)',
    peakDay: '3,450 bikes',
    district: 'Ixelles Campus',
    lat: 50.8120,
    lng: 4.3810
  },
  'CB1699': {
    photo: '/images/counters/CB1699.webp',
    caption: 'Avenue Franklin Roosevelt 19 (Bois de la Cambre)',
    speedAvg: '19.7 km/h',
    peakHour: '460 bikes/h (05:45 PM)',
    peakDay: '3,890 bikes',
    district: 'Bois de la Cambre',
    lat: 50.8160,
    lng: 4.3750
  },
  'CEE016': {
    photo: '/images/counters/CEE016.webp',
    caption: 'Avenue Général Jacques 210 (Ixelles Ring)',
    speedAvg: '17.4 km/h',
    peakHour: '520 bikes/h (08:30 AM)',
    peakDay: '4,100 bikes',
    district: 'Ixelles Ring',
    lat: 50.8240,
    lng: 4.3850
  },
  'CEK049': {
    photo: '/images/counters/CEK049.webp',
    caption: 'Boulevard Général Jacques VUB (Etterbeek Hub)',
    speedAvg: '18.1 km/h',
    peakHour: '580 bikes/h (08:50 AM)',
    peakDay: '4,620 bikes',
    district: 'VUB / Etterbeek',
    lat: 50.8210,
    lng: 4.3910
  },
  'CEK18': {
    photo: '/images/counters/CEK18.webp',
    caption: 'Avenue de Tervueren 28 (Cinquantenaire)',
    speedAvg: '20.4 km/h',
    peakHour: '490 bikes/h (06:10 PM)',
    peakDay: '4,050 bikes',
    district: 'Etterbeek',
    lat: 50.8400,
    lng: 4.3980
  },
  'CEK31': {
    photo: '/images/counters/CEK31.webp',
    caption: 'Avenue des Nerviens 135 (Jourdan Link)',
    speedAvg: '17.9 km/h',
    peakHour: '390 bikes/h (08:40 AM)',
    peakDay: '3,320 bikes',
    district: 'Etterbeek / EU',
    lat: 50.8380,
    lng: 4.3880
  },
  'CEV011': {
    photo: '/images/counters/CEV011.webp',
    caption: 'Avenue Léopold III (NATO Highway)',
    speedAvg: '21.8 km/h',
    peakHour: '330 bikes/h (08:15 AM)',
    peakDay: '2,890 bikes',
    district: 'Evere / NATO',
    lat: 50.8710,
    lng: 4.4090
  },
  'CJE181': {
    photo: '/images/counters/CJE181.webp',
    caption: "Avenue de l'Exposition (Jette Highway)",
    speedAvg: '19.1 km/h',
    peakHour: '290 bikes/h (05:30 PM)',
    peakDay: '2,510 bikes',
    district: 'Jette',
    lat: 50.8860,
    lng: 4.3290
  },
  'CJM90': {
    photo: '/images/counters/CJM90.webp',
    caption: 'Quai des Charbonnages 8 (Molenbeek Canal)',
    speedAvg: '18.6 km/h',
    peakHour: '570 bikes/h (08:35 AM)',
    peakDay: '4,780 bikes',
    district: 'Molenbeek',
    lat: 50.8520,
    lng: 4.3410
  },
  'CLW239': {
    photo: '/images/counters/CLW239.webp',
    caption: 'Boulevard de la Woluwe 34 (Woluwe Shopping)',
    speedAvg: '20.8 km/h',
    peakHour: '270 bikes/h (06:00 PM)',
    peakDay: '2,240 bikes',
    district: 'Woluwe-Saint-Lambert',
    lat: 50.8490,
    lng: 4.4390
  },
  'COM205': {
    photo: '/images/counters/COM205.webp',
    caption: 'Boulevard du Souverain 213 (Sonian Forest)',
    speedAvg: '21.5 km/h',
    peakHour: '340 bikes/h (05:45 PM)',
    peakDay: '2,950 bikes',
    district: 'Auderghem',
    lat: 50.8140,
    lng: 4.4280
  },
  'CVT387': {
    photo: '/images/counters/CVT387.webp',
    caption: 'Rue de Hal 164 (Forest Connector)',
    speedAvg: '17.2 km/h',
    peakHour: '260 bikes/h (08:20 AM)',
    peakDay: '2,180 bikes',
    district: 'Forest',
    lat: 50.8010,
    lng: 4.3180
  }
};

export const COUNTER_PHOTOS: { [key: string]: CounterPhotoInfo } = Object.freeze(
  Object.keys(RAW_COUNTER_PHOTOS).reduce((acc, key) => {
    acc[key] = Object.freeze(RAW_COUNTER_PHOTOS[key]);
    return acc;
  }, Object.create(null) as { [key: string]: CounterPhotoInfo })
);
