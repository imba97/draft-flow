import type { Book } from './data.ts'
import { hash, nextId } from './data.ts'

// Issue 收录与创作在两个仓库运行，创作期间可能收到新灵感。
export function baseline(book: Book) {
  return {
    ledger: hash([book.state, book.articles]),
    topics: Object.fromEntries(book.topics.map(t => [
      t.id,
      hash(t)
    ]))
  }
}

export function mergeIdeas(book: Book, remote: Book, before: ReturnType<typeof baseline>) {
  const conflict = () => {
    throw new Error('远程台账已变化，停止并重新核对')
  }
  if (baseline(remote).ledger !== before.ledger)
    conflict()
  const incoming = new Map(remote.topics.map(t => [t.id, t]))
  const pending = book.state.pending?.article
  for (const [id, original] of Object.entries(before.topics)) {
    const topic = incoming.get(id)
    const index = book.topics.findIndex(t => t.id === id)
    if (!topic || index < 0)
      return conflict()
    incoming.delete(id)
    if (hash(topic) === original)
      continue
    if (topic.source !== 'manual' || pending?.topicId === id || hash(book.topics[index]) !== original)
      conflict()
    book.topics[index] = topic
  }

  for (const topic of incoming.values()) {
    if (topic.source !== 'manual')
      conflict()
    const current = book.topics.find(t => t.id === topic.id)
    if (current) {
      if (current.source !== 'ai')
        conflict()
      current.id = nextId([
        ...book.topics,
        ...remote.topics
      ], 'TP')
      if (pending?.topicId === topic.id)
        pending.topicId = current.id
    }
    book.topics.push(topic)
  }
}
