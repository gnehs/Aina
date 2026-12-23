/**
 * Aina's colors on the steps Univer draws its toolbar, menus and selection with. It has one scale for light and
 * dark: the light end is paper by day and words by night, the dark end the other way round. The values are those of
 * ui/src/tokens.css, written out because Univer mixes them on a canvas and saves some of them into cells.
 */
import { defaultTheme } from '@univerjs/presets'

export const theme: typeof defaultTheme = {
  ...defaultTheme,
  primary: {
    50: '#f0f6f2',
    100: '#e2ede6',
    200: '#c3ddcd',
    300: '#9ddcb6',
    400: '#79cf9b',
    500: '#2c8a5e',
    600: '#17734a',
    700: '#125e3c',
    800: '#0e4a30',
    900: '#1d3a2b',
  },
  gray: {
    0: '#ffffff',
    50: '#f7f9f5',
    100: '#eef2ea',
    200: '#e3e8df',
    300: '#a9b5ac',
    400: '#7a877f',
    500: '#55625a',
    600: '#3a463f',
    700: '#28312b',
    800: '#171d19',
    900: '#171d19',
    1000: '#000000',
  },
}
