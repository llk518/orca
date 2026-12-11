import type { StatementResultingChanges } from 'node:sqlite'
import { SqliteIntegerReader } from './sqlite-integer-reader'
import type { SqliteBindings, SqliteRow, SqliteStatement } from './sqlite-statement'
import { normalizeNumberedParameters } from './sqlite-numbered-parameters'
import { enterSyncCall, exitSyncCall } from '../diagnostics/main-sync-calls'

// SQLite retains bound text/blob values until rebinding or statement finalization.
const LARGE_BINDING_BYTES = 64 * 1024

function hasLargeBinding(parameters: SqliteBindings): boolean {
  let bytes = 0
  for (let i = 0; i < parameters.length; i += 1) {
    const value = parameters[i]
    bytes +=
      typeof value === 'string' ? value.length : ArrayBuffer.isView(value) ? value.byteLength : 0
    if (bytes > LARGE_BINDING_BYTES) {
      return true
    }
  }
  return false
}

export class NodeSqliteStatement implements SqliteStatement {
  private readonly integers = new SqliteIntegerReader()

  private readonly statement: SqliteStatement

  private readonly preparedSql: string

  private readonly parameterIndexes: number[] | undefined

  private readonly highestParameterIndex: number

  constructor(
    private readonly prepare: (sql: string) => SqliteStatement,
    /** Database and SQL named in main-thread stall reports. */
    private readonly database = '',
    private readonly sql = '',
    maximumParameterIndex: number
  ) {
    const numberedSql = normalizeNumberedParameters(sql, maximumParameterIndex)
    this.preparedSql = numberedSql.sql
    this.parameterIndexes = numberedSql.parameterIndexes
    this.highestParameterIndex = numberedSql.highestParameterIndex
    this.statement = this.prepareStatement()
  }

  private prepareStatement(): SqliteStatement {
    const statement = this.prepare(this.preparedSql)
    // Native number reads overflow their INT64_MIN guard on some builds and round insert rowids.
    statement.setReadBigInts(true)
    return statement
  }

  private execution(parameters: SqliteBindings): SqliteStatement {
    return hasLargeBinding(parameters) ? this.prepareStatement() : this.statement
  }

  private bindings(parameters: SqliteBindings): SqliteBindings {
    const indexes = this.parameterIndexes
    if (!indexes) {
      return parameters
    }
    if (parameters.length > this.highestParameterIndex) {
      throw new RangeError(
        `Received ${parameters.length} SQLite bindings for a statement with ${this.highestParameterIndex} numbered positions`
      )
    }
    return indexes.map((parameterIndex) => parameters[parameterIndex - 1] ?? null)
  }

  all(...parameters: SqliteBindings): SqliteRow[] {
    const call = enterSyncCall(this.database, this.sql)
    let rows: SqliteRow[]
    try {
      const bindings = this.bindings(parameters)
      rows = this.execution(bindings).all(...bindings)
    } finally {
      exitSyncCall(call, this.database, this.sql)
    }
    if (!this.integers.readBigInts) {
      for (let i = 0; i < rows.length; i += 1) {
        this.integers.row(rows[i])
      }
    }
    return rows
  }

  get(...parameters: SqliteBindings): SqliteRow | undefined {
    const call = enterSyncCall(this.database, this.sql)
    let row: SqliteRow | undefined
    try {
      const bindings = this.bindings(parameters)
      row = this.execution(bindings).get(...bindings)
    } finally {
      exitSyncCall(call, this.database, this.sql)
    }
    return row === undefined ? undefined : this.integers.row(row)
  }

  run(...parameters: SqliteBindings): StatementResultingChanges {
    const call = enterSyncCall(this.database, this.sql)
    try {
      const bindings = this.bindings(parameters)
      return this.integers.result(this.execution(bindings).run(...bindings))
    } finally {
      exitSyncCall(call, this.database, this.sql)
    }
  }

  *iterate(...parameters: SqliteBindings): IterableIterator<SqliteRow> {
    let rows: IterableIterator<SqliteRow> | undefined
    let finished = false
    let bindings = parameters
    try {
      bindings = this.bindings(parameters)
      rows = this.execution(bindings).iterate(...bindings)
      bindings.length = 0
      parameters.length = 0
      while (true) {
        // Each step runs SQLite synchronously, so a stall report can name it like get() and all().
        const call = enterSyncCall(this.database, this.sql)
        let step: IteratorResult<SqliteRow>
        try {
          step = rows.next()
        } finally {
          exitSyncCall(call, this.database, this.sql)
        }
        if (step.done) {
          finished = true
          break
        }
        yield this.integers.row(step.value)
      }
    } finally {
      // A consumer that stops early must still reset the statement, or its read snapshot stays pinned.
      if (!finished) {
        rows?.return?.()
      }
      rows = undefined
      bindings.length = 0
      parameters.length = 0
    }
  }

  setReadBigInts(enabled: boolean): void {
    this.integers.readBigInts = enabled
  }
}
