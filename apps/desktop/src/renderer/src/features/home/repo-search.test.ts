import { describe, expect, it } from 'vitest'
import type { RepoTab } from '@shared/ipc'
import { searchWords } from '@/features/sidebar/sidebar-search'
import { searchRepos } from './repo-search'

const repo = (path: string): RepoTab => ({ path, name: path.split('/').pop()! })
const names = (repos: RepoTab[]) => repos.map((r) => r.name)

describe('searchRepos', () => {
  const favourites = [repo('/work/acme-website')]
  const workspace = [repo('/work/acme-api'), repo('/work/acme-website'), repo('/home/me/notes')]
  const recent = [repo('/clients/website-redesign'), repo('/work/acme-api')]

  it('lists each matching repository once, in list order', () => {
    expect(names(searchRepos([favourites, workspace, recent], searchWords('acme')))).toEqual([
      'acme-website',
      'acme-api',
    ])
  })

  it('needs every word, in the name or the path', () => {
    expect(names(searchRepos([workspace, recent], searchWords('web acme')))).toEqual([
      'acme-website',
    ])
    expect(names(searchRepos([workspace, recent], searchWords('clients')))).toEqual([
      'website-redesign',
    ])
  })

  it('puts name matches before path-only matches', () => {
    const list = [repo('/website/old-thing'), repo('/misc/website')]
    expect(names(searchRepos([list], searchWords('website')))).toEqual(['website', 'old-thing'])
  })

  it('finds nothing for a word nowhere', () => {
    expect(searchRepos([favourites, workspace], searchWords('zzz'))).toEqual([])
  })
})
