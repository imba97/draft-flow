import type { Book, Topic } from '../src/automation/data.ts'
import { expect, it } from 'vitest'
import { baseline, mergeIdeas } from '../src/automation/merge-ideas.ts'

const idea: Topic = {
  id: 'TP-001',
  source: 'manual',
  title: '我的博客',
  angle: '重构',
  version: '1'.repeat(64),
  issueNumbers: [1],
  status: 'pending'
}

function empty(): Book {
  return {
    state: { written: [], failures: 0, paused: false },
    topics: []
  }
}

it('自动创作期间收到新灵感，保留作者编号且不为 AI 生成选题记录', () => {
  const local = empty()
  const remote = empty()
  const start = baseline(local)
  local.state.pending = {
    run: '1',
    signature: 'a'.repeat(64),
    article: {
      id: 'DF-001',
      title: '标题',
      project: '项目',
      sources: [
        'b'.repeat(64)
      ],
      angle: '重构',
      draftedAt: '2026-12-26'
    }
  }
  remote.topics.push(idea)
  mergeIdeas(local, remote, start)
  expect(local.topics).toEqual([idea])
  expect(local.state.pending.article.topicId).toBeUndefined()
})

it('保留无关的灵感编辑，遇到同一条灵感冲突或台账变化时停止', () => {
  const local = empty()
  local.topics.push({ ...idea })
  const remote = structuredClone(local)
  const start = baseline(local)
  remote.topics[0]!.title = '作者改过的标题'
  const edited = structuredClone(local)
  edited.topics[0]!.status = 'failed'
  expect(() => mergeIdeas(edited, remote, start)).toThrow('远程台账已变化')
  mergeIdeas(local, remote, start)
  expect(local.topics[0]!.title).toBe('作者改过的标题')
  remote.state.paused = true
  expect(() => mergeIdeas(local, remote, start)).toThrow('远程台账已变化')
})
