/** aina.json as an app has to have it to build: with a look. `says` is what else it says, or another look. */
export const ainaJson = (says: object = {}): string => JSON.stringify({ look: { style: 'tool' }, ...says })
