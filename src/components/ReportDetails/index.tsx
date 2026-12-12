import type {Report} from '#src/lib/report/index.ts'

import css from './style.module.sass'

export default ({report}: {report: Report}) => {
  const {author, metadataJson, revision, targetName, targetUrl} = report
  if (!targetName && !author && metadataJson === undefined) {
    return null
  }
  const shortRevision = revision && /^(?:[\da-f]{40}|[\da-f]{64})$/iu.test(revision) ? revision.slice(0, 8) : revision
  const target = <>{targetName}{revision && <code title={revision}>@{shortRevision}</code>}</>
  return <header className={css.details} aria-label='Report details'>
    <div className={css.identity}>
      {targetName && (targetUrl ? <a href={targetUrl} rel='noopener noreferrer' target='_blank'>{target}</a> : <strong>{target}</strong>)}
      {author && <span>{targetName ? 'by' : 'Author:'} <strong>{author}</strong></span>}
    </div>
    {metadataJson !== undefined && <details>
      <summary>Metadata</summary>
      <pre><code>{metadataJson}</code></pre>
    </details>}
  </header>
}
