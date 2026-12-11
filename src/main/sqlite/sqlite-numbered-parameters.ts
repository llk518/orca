type NumberedSql = {
  sql: string
  parameterIndexes: number[] | undefined
  highestParameterIndex: number
}

const NUMBERED_PARAMETER_CANDIDATE = /\?\d/

/** Node's variadic node:sqlite binding API only accepts anonymous `?` parameters. */
export function normalizeNumberedParameters(
  sql: string,
  maximumParameterIndex: number
): NumberedSql {
  if (!NUMBERED_PARAMETER_CANDIDATE.test(sql)) {
    return { sql, parameterIndexes: undefined, highestParameterIndex: 0 }
  }

  let normalized = ''
  const parameterIndexes: number[] = []
  let highestParameterIndex = 0
  let hasNumberedParameters = false
  let index = 0

  while (index < sql.length) {
    const character = sql[index]
    if (character === "'" || character === '"' || character === '`' || character === '[') {
      const closing = character === '[' ? ']' : character
      const start = index
      index += 1
      while (index < sql.length) {
        if (sql[index] === closing) {
          if (closing !== ']' && sql[index + 1] === closing) {
            index += 2
            continue
          }
          index += 1
          break
        }
        index += 1
      }
      normalized += sql.slice(start, index)
      continue
    }

    if (character === '-' && sql[index + 1] === '-') {
      const start = index
      while (index < sql.length && sql[index] !== '\n') {
        index += 1
      }
      normalized += sql.slice(start, index)
      continue
    }

    if (character === '/' && sql[index + 1] === '*') {
      const start = index
      index += 2
      while (index < sql.length && !(sql[index] === '*' && sql[index + 1] === '/')) {
        index += 1
      }
      index = Math.min(index + 2, sql.length)
      normalized += sql.slice(start, index)
      continue
    }

    if (character !== '?') {
      normalized += character
      index += 1
      continue
    }

    let end = index + 1
    while (end < sql.length && sql[end] >= '0' && sql[end] <= '9') {
      end += 1
    }
    if (end === index + 1) {
      highestParameterIndex += 1
      parameterIndexes.push(highestParameterIndex)
      normalized += '?'
      index = end
      continue
    }

    const parameterIndex = Number(sql.slice(index + 1, end))
    if (
      !Number.isSafeInteger(parameterIndex) ||
      parameterIndex < 1 ||
      parameterIndex > maximumParameterIndex
    ) {
      normalized += sql.slice(index, end)
      index = end
      continue
    }
    hasNumberedParameters = true
    highestParameterIndex = Math.max(highestParameterIndex, parameterIndex)
    parameterIndexes.push(parameterIndex)
    normalized += '?'
    index = end
  }

  return hasNumberedParameters
    ? { sql: normalized, parameterIndexes, highestParameterIndex }
    : { sql, parameterIndexes: undefined, highestParameterIndex }
}
