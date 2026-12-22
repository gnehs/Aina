/** `isolate-child.ts` as it is once broken into: nothing inside it ends it any more, however much it holds. */
process.argv[2] = '1000000'
await import('./isolate-child')

export {}
