/**
 * Approximate city-centre coordinates for the marketplace map. Listings only
 * store city/area text (no geocoding provider), so known Indian cities map to
 * their centre; unknown names hash to a deterministic point inside India and
 * are labelled approximate.
 */
const CITY_COORDS: Record<string, [number, number]> = {
  hyderabad: [17.385, 78.4867],
  secunderabad: [17.4399, 78.4983],
  mumbai: [19.076, 72.8777],
  navi_mumbai: [19.033, 73.0297],
  thane: [19.2183, 72.9781],
  pune: [18.5204, 73.8567],
  bengaluru: [12.9716, 77.5946],
  bangalore: [12.9716, 77.5946],
  chennai: [13.0827, 80.2707],
  delhi: [28.6139, 77.209],
  new_delhi: [28.6139, 77.209],
  gurugram: [28.4595, 77.0266],
  gurgaon: [28.4595, 77.0266],
  noida: [28.5355, 77.391],
  ghaziabad: [28.6692, 77.4538],
  faridabad: [28.4089, 77.3178],
  kolkata: [22.5726, 88.3639],
  ahmedabad: [23.0225, 72.5714],
  surat: [21.1702, 72.8311],
  vadodara: [22.3072, 73.1812],
  jaipur: [26.9124, 75.7873],
  jodhpur: [26.2389, 73.0243],
  udaipur: [24.5854, 73.7125],
  lucknow: [26.8467, 80.9462],
  kanpur: [26.4499, 80.3319],
  agra: [27.1767, 78.0081],
  varanasi: [25.3176, 82.9739],
  prayagraj: [25.4358, 81.8463],
  nagpur: [21.1458, 79.0882],
  nashik: [19.9975, 73.7898],
  aurangabad: [19.8762, 75.3433],
  indore: [22.7196, 75.8577],
  bhopal: [23.2599, 77.4126],
  patna: [25.5941, 85.1376],
  ranchi: [23.3441, 85.3096],
  raipur: [21.2514, 81.6296],
  bhubaneswar: [20.2961, 85.8245],
  guwahati: [26.1445, 91.7362],
  coimbatore: [11.0168, 76.9558],
  madurai: [9.9252, 78.1198],
  tiruchirappalli: [10.7905, 78.7047],
  salem: [11.6643, 78.146],
  kochi: [9.9312, 76.2673],
  cochin: [9.9312, 76.2673],
  thiruvananthapuram: [8.5241, 76.9366],
  kozhikode: [11.2588, 75.7804],
  mysuru: [12.2958, 76.6394],
  mysore: [12.2958, 76.6394],
  mangaluru: [12.9141, 74.856],
  hubballi: [15.3647, 75.124],
  belagavi: [15.8497, 74.4977],
  visakhapatnam: [17.6868, 83.2185],
  vizag: [17.6868, 83.2185],
  vijayawada: [16.5062, 80.648],
  guntur: [16.3067, 80.4365],
  warangal: [17.9689, 79.5941],
  nellore: [14.4426, 79.9865],
  tirupati: [13.6288, 79.4192],
  chandigarh: [30.7333, 76.7794],
  ludhiana: [30.901, 75.8573],
  amritsar: [31.634, 74.8723],
  jalandhar: [31.326, 75.5762],
  dehradun: [30.3165, 78.0322],
  shimla: [31.1048, 77.1734],
  jammu: [32.7266, 74.857],
  srinagar: [34.0837, 74.7973],
  goa: [15.4909, 73.8278],
  panaji: [15.4909, 73.8278],
  margao: [15.2832, 73.9862],
  shillong: [25.5788, 91.8933],
  imphal: [24.817, 93.9368],
  aizawl: [23.7271, 92.7176],
  agartala: [23.8315, 91.2868],
  dimapur: [25.9063, 93.7276],
};

const INDIA_CENTER: [number, number] = [22.5, 79.5];

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function cityCoords(city: string): { lat: number; lng: number; approximate: boolean } {
  const key = String(city || '').trim().toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '');
  const hit = CITY_COORDS[key];
  if (hit) return { lat: hit[0], lng: hit[1], approximate: false };
  // Unknown city: spread deterministically across the Indian mainland.
  const h = hash(key || 'other');
  const lat = INDIA_CENTER[0] + ((h % 1000) / 1000 - 0.5) * 14;
  const lng = INDIA_CENTER[1] + (((Math.floor(h / 1000) % 1000) / 1000) - 0.5) * 16;
  return { lat, lng, approximate: true };
}
