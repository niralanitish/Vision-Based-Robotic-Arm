/** Solve a small square linear system with partial pivoting. */
export function solveLinear(matrix: readonly (readonly number[])[], values: readonly number[]) {
  const n = values.length
  const rows = matrix.map((row, i) => [...row, values[i]])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row
    }
    if (Math.abs(rows[pivot][col]) < 1e-12) return null
    ;[rows[col], rows[pivot]] = [rows[pivot], rows[col]]
    for (let row = col + 1; row < n; row++) {
      const factor = rows[row][col] / rows[col][col]
      for (let j = col; j <= n; j++) rows[row][j] -= factor * rows[col][j]
    }
  }
  const result = Array<number>(n)
  for (let i = n - 1; i >= 0; i--) {
    let value = rows[i][n]
    for (let j = i + 1; j < n; j++) value -= rows[i][j] * result[j]
    result[i] = value / rows[i][i]
  }
  return result.every(Number.isFinite) ? result : null
}
