/** The same in every language. */
export const megabytes = (mb: number) => {
  const gb = mb / 1024
  return gb >= 1 && Number(gb.toFixed(2)) === gb ? `${gb} GB` : `${mb} MB`
}
