/** A poster in place of a photo: a name on its colour. */
export const poster = (name: string, color: string, ink = '#ffffff') =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="${color}"/><circle cx="150" cy="215" r="105" fill="${ink}" fill-opacity=".12"/><text x="20" y="52" fill="${ink}" font-family="sans-serif" font-weight="700" font-size="32">${name}</text></svg>`,
  )}`
