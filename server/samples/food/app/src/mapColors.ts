import type { Flavor } from '@protomaps/basemaps'

type Tones = Record<
  | 'water'
  | 'land'
  | 'green'
  | 'block'
  | 'building'
  | 'road'
  | 'highway'
  | 'edge'
  | 'edgeStrong'
  | 'rail'
  | 'border'
  | 'word'
  | 'lane'
  | 'city'
  | 'faint'
  | 'sea',
  string
>

/** 地圖的顏色：不帶色彩的灰白，讓得獎標記跳出來。 */
const light: Tones = {
  water: '#d3dde1',
  land: '#f8f8f6',
  green: '#e6ece1',
  block: '#f0f0ed',
  building: '#ecece8',
  road: '#ffffff',
  highway: '#ebebe6',
  edge: '#e2e2de',
  edgeStrong: '#d2d2cc',
  rail: '#cfcfca',
  border: '#c2c2bc',
  word: '#7b7b78',
  lane: '#94948f',
  city: '#55555a',
  faint: '#a5a5a0',
  sea: '#8a9ba3',
}
/** 晚上的同一張：一樣只有灰，水比陸地暗。 */
const dark: Tones = {
  water: '#12191d',
  land: '#24282a',
  green: '#242e28',
  block: '#292d2f',
  building: '#34393c',
  road: '#373c3f',
  highway: '#464b4e',
  edge: '#1d2123',
  edgeStrong: '#1a1e20',
  rail: '#4a4f52',
  border: '#565c5f',
  word: '#a4a9ab',
  lane: '#8b9193',
  city: '#cdd1d2',
  faint: '#70767a',
  sea: '#64798a',
}

const flavor = ({
  water,
  land,
  green,
  block,
  building,
  road,
  highway,
  edge,
  edgeStrong,
  rail,
  border,
  word,
  lane,
  city,
  faint,
  sea,
}: Tones): Flavor => ({
  background: water,
  earth: land,
  park_a: green,
  park_b: green,
  hospital: block,
  industrial: block,
  school: block,
  wood_a: green,
  wood_b: green,
  pedestrian: block,
  scrub_a: green,
  scrub_b: green,
  glacier: land,
  sand: land,
  beach: land,
  aerodrome: block,
  runway: edge,
  water: water,
  zoo: green,
  military: block,
  tunnel_other_casing: edge,
  tunnel_minor_casing: edge,
  tunnel_link_casing: edge,
  tunnel_major_casing: edge,
  tunnel_highway_casing: edge,
  tunnel_other: block,
  tunnel_minor: block,
  tunnel_link: block,
  tunnel_major: block,
  tunnel_highway: block,
  pier: edge,
  buildings: building,
  minor_service_casing: edge,
  minor_casing: edge,
  link_casing: edge,
  major_casing_late: edge,
  highway_casing_late: edgeStrong,
  other: block,
  minor_service: road,
  minor_a: road,
  minor_b: road,
  link: road,
  major_casing_early: edge,
  major: road,
  highway_casing_early: edgeStrong,
  highway: highway,
  railway: rail,
  boundaries: border,
  bridges_other_casing: edge,
  bridges_minor_casing: edge,
  bridges_link_casing: edge,
  bridges_major_casing: edge,
  bridges_highway_casing: edgeStrong,
  bridges_other: block,
  bridges_minor: road,
  bridges_link: road,
  bridges_major: road,
  bridges_highway: highway,
  roads_label_minor: lane,
  roads_label_minor_halo: road,
  roads_label_major: word,
  roads_label_major_halo: road,
  ocean_label: sea,
  subplace_label: word,
  subplace_label_halo: land,
  city_label: city,
  city_label_halo: land,
  state_label: faint,
  state_label_halo: land,
  country_label: faint,
  address_label: faint,
  address_label_halo: land,
})

export const mapColors = {
  light: { water: light.water, flavor: flavor(light) },
  dark: { water: dark.water, flavor: flavor(dark) },
}
