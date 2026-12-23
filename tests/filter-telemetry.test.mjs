import assert from 'node:assert/strict'
import test from 'node:test'
import { FILTER_CATALOG, filterTelemetrySummary, recordFilterScan } from '../api/filter-telemetry.ts'

test('filter telemetry catalog includes all 28 filters and deduplicates visitor scans', () => {
  assert.equal(FILTER_CATALOG.length, 28)

  // Simulate 4 distinct visitors + 1 duplicate + 1 unknown slug
  recordFilterScan('visitor-1', ['goguardian_main', 'securly-for-chromebooks', 'fake-filter'], true)
  recordFilterScan('visitor-1', ['goguardian_main'], true) // duplicate visitor ignored
  recordFilterScan('visitor-2', ['goguardian_main'], true)
  recordFilterScan('visitor-3', ['lightspeed_insight_agent'], true)
  recordFilterScan('visitor-4', [], false)

  const summary = filterTelemetrySummary()
  assert.equal(summary.totalScans, 4)
  assert.equal(summary.filteredUsers, 3)
  assert.equal(summary.unfilteredUsers, 1)
  assert.equal(summary.chromeOsUsers, 3)
  assert.equal(summary.catalogSize, 28)

  const top = summary.items[0]
  assert.equal(top.slug, 'goguardian_main')
  assert.equal(top.users, 2)
  assert.equal(top.percent, 50)

  const securly = summary.items.find((i) => i.slug === 'securly-for-chromebooks')
  assert.equal(securly?.users, 1)
  assert.equal(securly?.percent, 25)
})
