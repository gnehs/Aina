/**
 * For every field that is not the reader's own login to Aina. `autocomplete="off"` alone does not keep password
 * managers out: each has its own attribute for it. iCloud Passwords has none, and goes by a field's name and label.
 */
export const noAutofill = {
  autoComplete: 'off',
  'data-1p-ignore': '',
  'data-bwignore': '',
  'data-form-type': 'other',
  'data-lpignore': 'true',
  'data-protonpass-ignore': 'true',
} as const
