import {describe, expect, test} from 'bun:test'
import {brotliCompressSync} from 'node:zlib'

import readPermalink from 'read-permalink'
import {parse} from 'yaml'

import {maxDepth, maxInputBytes, maxPermalinkCharacters} from '#src/lib/limits.ts'
import {createShareUrl, encodePermalinkFragment, openSharedReport} from '#src/lib/permalink.ts'

const read = (suffix: string) => openSharedReport(new URL(suffix, 'https://aubit.me/'))
async function pack(value: unknown) {
  const blob = new Blob([JSON.stringify(value)])
  const response = new Response(blob.stream().pipeThrough(new CompressionStream('gzip')))
  const bytes = await response.bytes()
  return `#data:j;gz;base64=${bytes.toBase64({
    alphabet: 'base64url',
    omitPadding: true,
  })}`
}
const brotliFragment = (document: unknown) => `#data:j;br;base64=${brotliCompressSync(JSON.stringify({
  version: 2,
  document,
})).toBase64({
  alphabet: 'base64url',
  omitPadding: true,
})}`
describe('bounded share links', () => {
  test('opens the same JSON envelope from a Brotli-packed audit', async () => {
    const document = {entries: {typo: {
      title: 'Readme typo 🧪',
      category: 'language.spelling',
    }}}
    const opened = await read(brotliFragment(document))
    expect(opened?.text).toStartWith('entries:\n')
    expect(parse(opened!.text)).toEqual(document)
  })
  test('bounds Brotli output as well as decoded editor text', async () => {
    await expect(read(brotliFragment('x'.repeat(maxInputBytes + 1)))).rejects.toThrow('input limit')
    await expect(read(brotliFragment('x'.repeat(maxInputBytes * 7)))).rejects.toThrow('safety limit')
  })
  test('shares data without adding defaults or dropping hidden entries, metadata or other reports', async () => {
    const state = {
      document: {
        author: 'Test 🧪',
        metadata: [false, null, 0],
        entries: {one: {
          title: 'Hide this finding',
          category: 'correctness',
          visible: false,
        }},
        collection: {other: {entries: {}}},
      },
      tab: 'clank',
    }
    const url = new URL(await createShareUrl(state, 'https://aubit.me/subpath/?tracker=1'))
    expect(url.pathname).toBe('/subpath/')
    expect(url.search).toBe('')
    expect(readPermalink(url)).toEqual({
      version: 2,
      ...state,
    })
    const opened = await openSharedReport(url)
    expect(opened?.tab).toBe(state.tab)
    expect(parse(opened!.text)).toEqual(state.document)
  })
  test('allows any JSON value without treating strings as source or requiring an Aubit schema match', async () => {
    for (const document of [null, false, 0, '', 'entries: {}', ['test', 2], {example: 'yes'}]) {
      const opened = await read(await encodePermalinkFragment({document}))
      expect(parse(opened!.text)).toEqual(document)
    }
  })
  test('never merges server-bound query parameters into a shared document', async () => {
    const fragment = await pack({version: 2})
    await expect(read(`?document=injected${fragment}`)).rejects.toThrow('document')
    const opened = await read(`?tab=edit&data=broken${brotliFragment({entries: {}})}`)
    expect(opened?.tab).toBeUndefined()
  })
  test('a plain page URL does not replace the local draft', async () => {
    expect(await read('?yaml=not-a-share')).toBeUndefined()
    expect(await read('#help')).toBeUndefined()
  })
  test.each([
    '#data:yaml=entries',
    '#data:j;gz;base64=not!base64',
    '#data:j;gz;base64=YWJj',
    '#data:j;br;base64=YWJj',
  ])('rejects malformed or unsupported fragments: %s', async fragment => {
    await expect(read(fragment)).rejects.toThrow()
  })
  test('requires a document and the current envelope version', async () => {
    await expect(read(await pack({
      version: 2,
      yaml: 'entries: {}',
    }))).rejects.toThrow('document')
    for (const version of [undefined, 1, 3]) {
      await expect(read(await pack({
        version,
        document: {entries: {}},
      }))).rejects.toThrow('version')
    }
  })
  test('checks nesting before generating YAML', async () => {
    let document: unknown = null
    for (let depth = 0; depth <= maxDepth; depth++) {
      document = [document]
    }
    await expect(read(brotliFragment(document))).rejects.toThrow('nesting')
  })
  test('rejects oversized generated YAML before compression, including expanded aliases', async () => {
    const child = {value: 'x'.repeat(maxInputBytes / 2)}
    await expect(encodePermalinkFragment({document: [child, child]})).rejects.toThrow('input limit')
  })
  test('rejects oversized decoded text even if it compresses very well', async () => {
    const fragment = await pack({
      version: 2,
      document: 'x'.repeat(maxInputBytes + 1),
    })
    await expect(read(fragment)).rejects.toThrow('input limit')
  })
  test('bounds decompression before accepting the envelope', async () => {
    const fragment = await pack({
      version: 2,
      document: 'x'.repeat(maxInputBytes * 7),
    })
    await expect(read(fragment)).rejects.toThrow('safety limit')
  })
  test('refuses impractically long share links instead of silently truncating', async () => {
    let seed = 0x12_34_56_78
    let document = ''
    for (let i = 0; i < 110_000; i++) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      document += String.fromCodePoint(33 + (seed >>> 0) % 90)
    }
    await expect(encodePermalinkFragment({document})).rejects.toThrow('too large')
  })
  test('rejects excessive URL length before decoding', async () => {
    await expect(read(`#data:j;gz;base64=${'A'.repeat(maxPermalinkCharacters)}`)).rejects.toThrow('character limit')
  })
})
