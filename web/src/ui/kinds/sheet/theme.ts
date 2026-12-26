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
    50: '#f9fbfa',
    100: '#f4f6f5',
    200: '#e9eceb',
    300: '#a9b3b0',
    400: '#727e7a',
    500: '#4c5754',
    600: '#3b4441',
    700: '#29302e',
    800: '#191d1c',
    900: '#191d1c',
    1000: '#000000',
  },
}
