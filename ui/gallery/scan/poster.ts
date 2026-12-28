const art = {
  /** Steam over a cup. */
  cup: '<path d="M52 178h84v34a34 34 0 0 1-34 34H86a34 34 0 0 1-34-34z" fill="#f4dcb8"/><path d="M136 190h10a16 16 0 0 1 0 32h-12" fill="none" stroke="#f4dcb8" stroke-width="9"/><path d="M76 160c-12-16 12-24 0-42M104 160c-12-16 12-24 0-42" fill="none" stroke="#e08a3c" stroke-width="7" stroke-linecap="round"/><path d="M0 262h200v38H0z" fill="#1f1208"/>',
  /** Rails to a sun on the sea. */
  coast:
    '<circle cx="100" cy="150" r="46" fill="#f7b267"/><path d="M0 168h200v132H0z" fill="#3f1408"/><path d="M96 168 34 300M104 168l62 132" stroke="#f7b267" stroke-width="5"/><path d="M88 192h24M78 216h44M64 246h72M48 280h104" stroke="#f7b267" stroke-width="5"/>',
  /** Lanterns of a night market. */
  lanterns:
    '<path d="M0 104q100 46 200 0" fill="none" stroke="#d9e8a5" stroke-width="3"/><g fill="#f2c94c"><rect x="24" y="122" width="34" height="44" rx="15"/><rect x="83" y="136" width="34" height="44" rx="15"/><rect x="142" y="122" width="34" height="44" rx="15"/></g><path d="M0 232h52v-22h44v34h50v-26h54v82H0z" fill="#16240a"/>',
  /** Two platforms side by side. */
  platforms:
    '<path d="M0 300 86 120h10L70 300zM200 300 114 120h-10l26 180z" fill="#8fb3dc"/><path d="M88 300l8-180h8l8 180z" fill="#f2c94c"/><path d="M0 112h200" stroke="#8fb3dc" stroke-width="4"/>',
  rain: '<g stroke="#7f93ad" stroke-width="4" stroke-linecap="round"><path d="M40 100l-14 44M88 84l-14 44M136 104l-14 44M182 88l-14 44M60 160l-14 44M112 150l-14 44M160 166l-14 44"/></g><path d="M36 236a64 64 0 0 1 128 0z" fill="#e35d5b"/><path d="M100 236v40a10 10 0 0 0 20 0" fill="none" stroke="#e8edf3" stroke-width="5"/>',
  peaks:
    '<path d="M0 236 62 130l40 62 30-40 68 84v64H0z" fill="#5b3a06"/><path d="M62 130l20 32-20 10-18-10z" fill="#fff3d6"/><rect x="118" y="206" width="38" height="48" rx="6" fill="#c0392b"/><path d="M126 222h22M137 254v28" stroke="#fff3d6" stroke-width="5"/>',
  neon: '<g fill="none" stroke-width="7"><circle cx="100" cy="190" r="62" stroke="#f973c5"/><circle cx="100" cy="190" r="42" stroke="#67e8f9"/><path d="M100 128v124M38 190h124" stroke="#f973c5" stroke-width="4"/></g><path d="M80 300l20-110 20 110z" fill="#67e8f9"/>',
  stars:
    '<g fill="#fde68a"><circle cx="38" cy="112" r="4"/><circle cx="92" cy="92" r="3"/><circle cx="158" cy="118" r="5"/><circle cx="128" cy="156" r="3"/><circle cx="58" cy="158" r="3"/></g><path d="M36 262a64 64 0 0 1 128 0z" fill="#c7d2fe"/><path d="M96 200l34-50 14 9-30 52z" fill="#312e81"/><path d="M0 260h200v40H0z" fill="#17153f"/>',
  salt: '<path d="M0 150h200v150H0z" fill="#d6efe9"/><g stroke="#0f766e" stroke-width="5"><path d="M0 196h200M0 246h200M66 150 40 300M134 150l26 150"/></g><path d="m84 188 18-34 18 34z" fill="#fff"/><path d="m24 240 20-36 20 36z" fill="#fff"/>',
  door: '<rect x="56" y="112" width="88" height="188" fill="#4c0519"/><path d="M66 122h34v178H66z" fill="#fecdd3"/><circle cx="92" cy="214" r="4" fill="#4c0519"/><path d="M66 300h34l26 0-60-60z" fill="#fb7185"/>',
}

/** A poster in place of a photo: a name, a colour and a drawing of its own. */
export const poster = (name: string, color: string, drawn: keyof typeof art) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="${color}"/>${art[drawn]}<text x="18" y="50" fill="#fff" font-family="sans-serif" font-weight="800" font-size="34">${name}</text></svg>`,
  )}`
