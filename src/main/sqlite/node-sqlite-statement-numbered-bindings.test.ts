import { describe, expect, it } from 'vitest'
import SyncDatabase from './sync-database'

describe('numbered SQLite bindings', () => {
  it('binds numbered positions across all statement operations', () => {
    const db = new SyncDatabase(':memory:')
    try {
      db.exec('CREATE TABLE values_table (first TEXT, second TEXT)')

      expect(db.prepare('SELECT ?1 AS first, ?2 AS second').all('one', 'two')).toEqual([
        { first: 'one', second: 'two' }
      ])
      expect(db.prepare('SELECT ?2 AS value, ?2 AS repeated').get('one', 'two')).toEqual({
        value: 'two',
        repeated: 'two'
      })

      db.prepare('INSERT INTO values_table VALUES (?2, ?1)').run('second', 'first')
      expect(db.prepare('SELECT first, second FROM values_table').get()).toEqual({
        first: 'first',
        second: 'second'
      })

      const rows = [...db.prepare('SELECT ?2 AS value UNION ALL SELECT ?1').iterate('one', 'two')]
      expect(rows).toEqual([{ value: 'two' }, { value: 'one' }])
    } finally {
      db.close()
    }
  })

  it('preserves SQLite parameter indexes when numbered and anonymous positions are mixed', () => {
    const db = new SyncDatabase(':memory:')
    try {
      const row = db
        .prepare('SELECT ?2 AS second, ? AS third, ?1 AS first')
        .get('one', 'two', 'three')
      expect(row).toEqual({ second: 'two', third: 'three', first: 'one' })
    } finally {
      db.close()
    }
  })

  it('normalizes numbered positions with leading zeroes', () => {
    const db = new SyncDatabase(':memory:')
    try {
      expect(db.prepare('SELECT ?01 AS value').get('leading zero')).toEqual({
        value: 'leading zero'
      })
    } finally {
      db.close()
    }
  })

  it('leaves positions above SQLite’s variable limit for SQLite to reject', () => {
    const db = new SyncDatabase(':memory:')
    try {
      expect(() => db.prepare('SELECT ?1000000000')).toThrow()
    } finally {
      db.close()
    }
  })

  it('leaves question marks in SQL strings and comments unchanged', () => {
    const db = new SyncDatabase(':memory:')
    try {
      const row = db.prepare("SELECT '?1' AS literal, ?1 AS bound /* ?2 */ -- ?3\n").get('value')
      expect(row).toEqual({ literal: '?1', bound: 'value' })
    } finally {
      db.close()
    }
  })
})
