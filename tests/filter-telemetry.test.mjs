import assert from 'node:assert/strict'
import test from 'node:test'
import { FILTER_CATALOG, filterTelemetrySummary, recordFilterScan } from '../api/filter-telemetry.ts'
import { categorizeVisitor, isTeacherRole } from '../src/lib/role-categorizer.ts'

test('filter telemetry catalog includes all 28 filters and deduplicates visitor scans', () => {
  assert.equal(FILTER_CATALOG.length, 28)

  // Simulate 4 distinct visitors + 1 duplicate + 1 unknown slug
  recordFilterScan('visitor-1', ['goguardian_main', 'securly-for-chromebooks', 'fake-filter'], true, 'student')
  recordFilterScan('visitor-1', ['goguardian_main'], true, 'student') // duplicate visitor ignored
  recordFilterScan('visitor-2', ['goguardian_main'], true, 'likely_student')
  recordFilterScan('visitor-3', ['forcepoint_dlp_extension'], false, 'teacher')
  recordFilterScan('visitor-4', [], false, 'unknown')

  const summary = filterTelemetrySummary()
  assert.equal(summary.totalScans, 4)
  assert.equal(summary.filteredUsers, 3)
  assert.equal(summary.unfilteredUsers, 1)
  assert.equal(summary.chromeOsUsers, 2)
  assert.equal(summary.catalogSize, 28)
  assert.equal(summary.roles.studentsTotal, 2)
  assert.equal(summary.roles.teachersTotal, 1)
  assert.equal(summary.roles.unknown, 1)

  const top = summary.items[0]
  assert.equal(top.slug, 'goguardian_main')
  assert.equal(top.users, 2)
  assert.equal(top.percent, 50)

  const securly = summary.items.find((i) => i.slug === 'securly-for-chromebooks')
  assert.equal(securly?.users, 1)
  assert.equal(securly?.percent, 25)
})

test('categorizeVisitor distinguishes students, teachers, and query overrides', () => {
  const student = categorizeVisitor(['goguardian_main'], {
    userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/128.0.0.0',
    hardwareConcurrency: 2,
    deviceMemory: 4,
  })
  assert.equal(student.role, 'student')
  assert.equal(isTeacherRole(student.role), false)

  const teacher = categorizeVisitor(['forcepoint_dlp_extension'], {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Edg/128.0.0.0',
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1920,
  })
  assert.equal(teacher.role, 'teacher')
  assert.equal(isTeacherRole(teacher.role), true)

  const forcedEdu = categorizeVisitor([], { search: '?edu=1' })
  assert.equal(forcedEdu.role, 'teacher')
  assert.equal(isTeacherRole(forcedEdu.role), true)
})
