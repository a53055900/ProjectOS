import { db } from '@/database'
import { createRepository } from './base'
import type { Contact } from '@/models'

const repo = createRepository<Contact>(db.contacts, 'ctc')

export const contactService = {
  ...repo,

  async byProject(projectId: string): Promise<Contact[]> {
    return db.contacts.filter((c) => c.projectIds.includes(projectId)).toArray()
  },

  async byCategory(category: string): Promise<Contact[]> {
    return db.contacts.where('category').equals(category).toArray()
  },
}
