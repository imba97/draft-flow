import type { Candidate } from '../collect/sources.ts'
import type { Book } from './data.ts'
import type { Store } from './repo.ts'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { read } from '../editor/session.ts'
import { hash } from './data.ts'

export const dir = '.state'
export const out = `${dir}/draft`
export const modeSchema = z.enum([
  'create',
  'issues',
  'discover',
  'organize',
  'resume',
  'release',
  'confirm-empty',
  'init'
])
export type Mode = z.infer<typeof modeSchema>
interface Plan {
  mode: Mode
  run: string
  book: Book
  before: string
  explicit: boolean
  candidates: Candidate[]
  notes?: string
}
export const route = async (step: string) => writeFile(`${dir}/next`, step)
export const snapshot = (store: Store) => hash([...store.files].sort(([a], [b]) => a.localeCompare(b)))
export const plan = async (): Promise<Plan> => read(dir, 'plan.json')
