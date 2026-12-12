import {maxInputBytes, maxPermalinkCharacters} from './limits.ts'
import {formatInput} from './report/parseInput.ts'

export type PermalinkState = {
  document: unknown
  tab?: string
}
const version = 2
// JSON escapes can occupy six bytes. The generated editor text has its own limit.
const maxOutputLength = maxInputBytes * 6 + 1024

export async function encodePermalinkFragment({document, tab}: PermalinkState) {
  // Don't generate a link the viewer can't open, even if the original input was compact JSON.
  formatInput(document, 'yaml')
  const blob = new Blob([JSON.stringify({
    version,
    document,
    tab,
  })])
  const response = new Response(blob.stream().pipeThrough(new CompressionStream('gzip')))
  const bytes = await response.bytes()
  const fragment = `#data:j;gz;base64=${bytes.toBase64({
    alphabet: 'base64url',
    omitPadding: true,
  })}`
  if (fragment.length > maxPermalinkCharacters) {
    throw new Error('This report is too large for a reliable share link. Download the input file instead.')
  }
  return fragment
}

export async function openSharedReport({hash}: URL) {
  if (!hash.startsWith('#data:')) {
    return
  }
  if (hash.length > maxPermalinkCharacters) {
    throw new Error('The shared fragment exceeds the 64,000-character limit.')
  }
  if (!/^#data:j;(?:br|gz);base64=[\w-]+={0,2}$/.test(hash)) {
    throw new Error('This shared-link format is not supported.')
  }
  // A relative hash alone would inherit the current page’s query parameters.
  const url = new URL(hash, 'https://aubit.me/')
  const {default: readPermalink} = await import('read-permalink')
  let state: Record<string, unknown>
  try {
    state = await readPermalink(url, {
      sync: false,
      maxOutputLength,
    })
  } catch (error) {
    throw new Error('The shared link is invalid or exceeds a safety limit.', {cause: error})
  }
  if (state.version !== version) {
    throw new Error('This shared-link version is not supported.')
  }
  if (!Object.hasOwn(state, 'document')) {
    throw new Error('The shared link does not contain a document.')
  }
  return {
    text: formatInput(state.document, 'yaml'),
    tab: typeof state.tab === 'string' ? state.tab : undefined,
  }
}

export async function createShareUrl(state: PermalinkState, base = location.href) {
  const url = new URL(base)
  url.search = ''
  url.hash = await encodePermalinkFragment(state)
  return url.href
}
