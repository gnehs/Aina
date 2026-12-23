/**
 * Puts a value into a native input the way typing does. The prototype's setter goes around React's own
 * record of the value, so React hears the `input` event and calls onChange; anything listening to the
 * element itself gets `input` and then `change`.
 */
export function write(input: HTMLInputElement, value: string) {
  if (input.value === value) return
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}
