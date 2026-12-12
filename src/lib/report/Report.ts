import type {AubitData} from '#src/lib/aubitSchema.ts'
import type {EntrySource} from './Finding.ts'

import {Category} from './Category.ts'
import {Finding} from './Finding.ts'
import {Priority} from './Priority.ts'
import {SuggestedChange} from './SuggestedChange.ts'

type FindingLocator = (id: string) => EntrySource | undefined
export class Report {
  static fromData(data: AubitData, locate: FindingLocator) {
    const findings = Object.entries(data.entries).toSorted(([left], [right]) => {
      const a = locate(left)?.start
      const b = locate(right)?.start
      return a === undefined || b === undefined ? 0 : a - b
    }).map(([id, item]) => {
      const categoryIds = new Set(Array.isArray(item.category) ? item.category : [item.category])
      return new Finding({
        id,
        title: item.title,
        visible: item.visible !== false,
        description: item.description,
        priority: Priority.get(item.priority),
        categories: Array.from(categoryIds, Category.get),
        changes: (item.suggestedChanges ?? []).map(change => new SuggestedChange(change)),
        source: locate(id),
      })
    })
    return new Report(findings, data)
  }
  readonly author: AubitData['author']
  readonly findings: ReadonlyArray<Finding>
  readonly metadata: AubitData['metadata']
  readonly sorted: ReadonlyArray<Finding>
  readonly target: AubitData['target']
  private constructor(findings: ReadonlyArray<Finding>, details: Omit<AubitData, 'entries'>) {
    this.author = details.author
    this.findings = findings
    this.metadata = details.metadata
    this.sorted = findings.toSorted((a, b) => a.priority.level - b.priority.level)
    this.target = details.target
  }
  get editCount() {
    return this.findings.reduce((sum, finding) => sum + finding.editCount, 0)
  }
  get enabled(): Report {
    return this.findings.every(finding => finding.visible) ? this : new Report(this.findings.filter(finding => finding.visible), this)
  }
  get files() {
    return [...new Set(this.findings.flatMap(finding => finding.files))].toSorted((a, b) => a.localeCompare(b))
  }
  get isEmpty() {
    return this.findings.length === 0
  }
  get metadataJson() {
    return this.metadata === undefined ? undefined : JSON.stringify(this.metadata, null, 2)
  }
  get priorityCounts() {
    return Priority.all.map(priority => ({
      priority,
      count: this.findings.filter(finding => finding.priority === priority).length,
    }))
  }
  get revision() {
    return typeof this.target === 'object' ? this.target.revision : undefined
  }
  get rootCategoryCounts() {
    return Category.roots.map(category => ({
      category,
      count: this.findings.filter(finding => finding.hasCategory(category.id)).length,
    })).filter(entry => entry.count > 0).toSorted((a, b) => b.count - a.count)
  }
  get targetName() {
    return typeof this.target === 'object' ? `${this.target.owner}/${this.target.repo}` : this.target
  }
  get targetUrl() {
    if (typeof this.target !== 'object') {
      return
    }
    const {owner, repo, revision} = this.target
    // Keep arbitrary labels as text. Only link repository paths on GitHub.
    const parts = [owner, repo, ...revision ? ['tree', ...revision.split('/')] : []]
    return parts.every(part => /^[\w\-.]+$/u.test(part) && part !== '.' && part !== '..') ? `https://github.com/${parts.join('/')}` : undefined
  }
  getFindingAtOffset(offset: number) {
    return this.findings.find(finding => finding.source && finding.source.start <= offset && offset <= finding.source.end)
  }
}
