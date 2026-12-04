import type { Asset } from "../types.js"

// Small, deterministic game-logic assets with real test suites. Pure logic only
// (no engine imports) so a failure means a bad translation, not a missing SDK.
// Add more here; the eval picks them all up.
function fixture(id: string, title: string, source_code: string, test_code: string): Asset {
  return {
    id,
    developer_id: "eval",
    source_language: "typescript",
    title,
    source_code,
    test_code,
    status: "published",
    complexity: "low",
  }
}

export const EVAL_ASSETS: Asset[] = [
  fixture(
    "eval-jump",
    "Jump velocity calculator",
    `export function jumpVelocity(height: number, gravity: number): number {
  if (height < 0) throw new Error("height must be non-negative")
  return Math.sqrt(2 * height * Math.abs(gravity))
}

export function timeToApex(height: number, gravity: number): number {
  return jumpVelocity(height, gravity) / Math.abs(gravity)
}
`,
    `import { describe, it, expect } from "vitest"
import { jumpVelocity, timeToApex } from "./solution"

describe("jump", () => {
  it("computes velocity from height", () => {
    expect(jumpVelocity(2, -9.81)).toBeCloseTo(6.264, 3)
  })
  it("zero height gives zero velocity", () => {
    expect(jumpVelocity(0, -9.81)).toBe(0)
  })
  it("rejects negative height", () => {
    expect(() => jumpVelocity(-1, -9.81)).toThrow()
  })
  it("computes time to apex", () => {
    expect(timeToApex(2, -9.81)).toBeCloseTo(0.6386, 3)
  })
})
`
  ),
  fixture(
    "eval-grid",
    "Grid pathfinding (BFS)",
    `export type Point = { x: number; y: number }

export function shortestPath(grid: number[][], start: Point, goal: Point): number {
  const h = grid.length
  const w = grid[0].length
  if (grid[start.y][start.x] === 1 || grid[goal.y][goal.x] === 1) return -1
  const seen = new Set<string>([start.x + "," + start.y])
  let frontier: Point[] = [start]
  let steps = 0
  while (frontier.length > 0) {
    const next: Point[] = []
    for (const p of frontier) {
      if (p.x === goal.x && p.y === goal.y) return steps
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = p.x + dx
        const ny = p.y + dy
        const key = nx + "," + ny
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        if (grid[ny][nx] === 1 || seen.has(key)) continue
        seen.add(key)
        next.push({ x: nx, y: ny })
      }
    }
    frontier = next
    steps++
  }
  return -1
}
`,
    `import { describe, it, expect } from "vitest"
import { shortestPath } from "./solution"

const open = [
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
]

describe("shortestPath", () => {
  it("finds a straight path", () => {
    expect(shortestPath(open, { x: 0, y: 0 }, { x: 2, y: 0 })).toBe(2)
  })
  it("finds a diagonal-length path", () => {
    expect(shortestPath(open, { x: 0, y: 0 }, { x: 2, y: 2 })).toBe(4)
  })
  it("routes around walls", () => {
    const g = [
      [0, 1, 0],
      [0, 1, 0],
      [0, 0, 0],
    ]
    expect(shortestPath(g, { x: 0, y: 0 }, { x: 2, y: 0 })).toBe(6)
  })
  it("returns -1 when blocked", () => {
    const g = [
      [0, 1, 0],
      [0, 1, 0],
      [0, 1, 0],
    ]
    expect(shortestPath(g, { x: 0, y: 0 }, { x: 2, y: 0 })).toBe(-1)
  })
  it("returns 0 when start is goal", () => {
    expect(shortestPath(open, { x: 1, y: 1 }, { x: 1, y: 1 })).toBe(0)
  })
})
`
  ),
  fixture(
    "eval-inventory",
    "Stackable inventory",
    `export class Inventory {
  private slots: { item: string; count: number }[] = []

  constructor(private readonly slotCount: number, private readonly stackSize: number) {}

  // Returns how many items could NOT be added.
  add(item: string, count: number): number {
    let remaining = count
    for (const slot of this.slots) {
      if (remaining === 0) break
      if (slot.item === item && slot.count < this.stackSize) {
        const moved = Math.min(remaining, this.stackSize - slot.count)
        slot.count += moved
        remaining -= moved
      }
    }
    while (remaining > 0 && this.slots.length < this.slotCount) {
      const moved = Math.min(remaining, this.stackSize)
      this.slots.push({ item, count: moved })
      remaining -= moved
    }
    return remaining
  }

  remove(item: string, count: number): boolean {
    if (this.total(item) < count) return false
    let remaining = count
    for (const slot of [...this.slots].reverse()) {
      if (slot.item !== item) continue
      const taken = Math.min(remaining, slot.count)
      slot.count -= taken
      remaining -= taken
      if (remaining === 0) break
    }
    this.slots = this.slots.filter((s) => s.count > 0)
    return true
  }

  total(item: string): number {
    return this.slots.filter((s) => s.item === item).reduce((n, s) => n + s.count, 0)
  }
}
`,
    `import { describe, it, expect } from "vitest"
import { Inventory } from "./solution"

describe("Inventory", () => {
  it("stacks items up to the stack size", () => {
    const inv = new Inventory(2, 10)
    expect(inv.add("potion", 15)).toBe(0)
    expect(inv.total("potion")).toBe(15)
  })
  it("returns overflow when full", () => {
    const inv = new Inventory(1, 10)
    expect(inv.add("arrow", 25)).toBe(15)
    expect(inv.total("arrow")).toBe(10)
  })
  it("fills partial stacks before new slots", () => {
    const inv = new Inventory(2, 10)
    inv.add("gem", 6)
    inv.add("gem", 6)
    expect(inv.total("gem")).toBe(12)
  })
  it("removes across stacks", () => {
    const inv = new Inventory(3, 5)
    inv.add("ore", 12)
    expect(inv.remove("ore", 7)).toBe(true)
    expect(inv.total("ore")).toBe(5)
  })
  it("refuses to remove more than held", () => {
    const inv = new Inventory(2, 5)
    inv.add("ore", 3)
    expect(inv.remove("ore", 4)).toBe(false)
    expect(inv.total("ore")).toBe(3)
  })
})
`
  ),
]
