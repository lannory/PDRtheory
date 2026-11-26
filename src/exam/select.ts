/**
 * Weighted random choice of exam tickets.
 *
 * Rules:
 *  - unseen questions get a higher weight;
 *  - questions seen often or recently get a lower weight, so the same ones
 *    do not keep coming back;
 *  - questions are spread over topics: picking goes in rounds, and in each
 *    round a topic can give at most one question; a topic is chosen with
 *    probability ∝ √(sum of its question weights) — big topics appear more
 *    often, but no topic dominates a ticket;
 *  - a ticket never contains the same question twice.
 */

export interface PoolQuestion {
  id: string
  topicId: string
}

export interface History {
  /** How many times the question was answered. */
  seen: number
  /** Unix ms of the last answer (0 = never). */
  lastSeenAt: number
}

export interface SelectOptions {
  count: number
  now: number
  history: (questionId: string) => History | undefined
  /** Random source in [0, 1); injectable for deterministic tests. */
  random?: () => number
}

export const UNSEEN_WEIGHT = 4
/** Within this many days after being seen a question is "recent". */
export const RECENT_DAYS = 3
/** Lowest recency factor (a question answered a minute ago). */
export const MIN_RECENCY = 0.05

const DAY = 24 * 60 * 60 * 1000

export function questionWeight(h: History | undefined, now: number): number {
  if (!h || h.seen === 0) return UNSEEN_WEIGHT
  const frequency = 1 / (1 + h.seen)
  const ageDays = Math.max(0, now - h.lastSeenAt) / DAY
  const recency = Math.min(1, Math.max(MIN_RECENCY, ageDays / RECENT_DAYS))
  return frequency * recency
}

function pickWeighted<T>(items: T[], weight: (t: T) => number, random: () => number): T {
  const ws = items.map(weight)
  const total = ws.reduce((a, b) => a + b, 0)
  let r = random() * total
  for (let i = 0; i < items.length; i++) {
    r -= ws[i]
    if (r < 0) return items[i]
  }
  return items[items.length - 1]
}

export function selectExamQuestions(pool: PoolQuestion[], opts: SelectOptions): string[] {
  const random = opts.random ?? Math.random
  const weight = new Map(pool.map((q) => [q.id, questionWeight(opts.history(q.id), opts.now)]))
  const byTopic = new Map<string, PoolQuestion[]>()
  for (const q of pool) {
    const list = byTopic.get(q.topicId) ?? []
    list.push(q)
    byTopic.set(q.topicId, list)
  }

  const picked: string[] = []
  const count = Math.min(opts.count, pool.length)
  let round = new Set<string>()
  while (picked.length < count) {
    let topics = [...byTopic.keys()].filter((t) => byTopic.get(t)!.length > 0 && !round.has(t))
    if (!topics.length) {
      round = new Set()
      topics = [...byTopic.keys()].filter((t) => byTopic.get(t)!.length > 0)
    }
    const topicWeight = (t: string) => Math.sqrt(byTopic.get(t)!.reduce((s, q) => s + weight.get(q.id)!, 0))
    const topic = pickWeighted(topics, topicWeight, random)
    const candidates = byTopic.get(topic)!
    const q = pickWeighted(candidates, (c) => weight.get(c.id)!, random)
    picked.push(q.id)
    candidates.splice(candidates.indexOf(q), 1)
    round.add(topic)
  }
  return picked
}

/** Small seeded PRNG (mulberry32) for reproducible selections in tests. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
