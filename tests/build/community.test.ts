/**
 * The repository's front page: the forms for problems and ideas, the links of the documents, the one download
 * address, the texts for GitHub's settings, and the workflow that publishes the site.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SOURCE_URL } from '../../src/shared/constants'
// @ts-expect-error no type declarations
import { INSTALLER_ASSET, MCPB_ASSET, SUMS_ASSET } from '../../scripts/lib/site.mjs'

const root = resolve(__dirname, '..', '..')
const read = (...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
// electron-builder's YAML reader: no package of our own for a test.
const yaml = createRequire(join(root, 'node_modules', 'app-builder-lib', 'package.json'))('js-yaml') as { load(text: string): unknown }

interface Field {
  type: string
  id?: string
  attributes: { label?: string; description?: string; placeholder?: string; value?: string; options?: (string | { label: string; required?: boolean })[] }
  validations?: { required?: boolean }
}
interface Form {
  name: string
  description: string
  labels: string[]
  body: Field[]
}

describe('the forms for problems and ideas', () => {
  const dir = join(root, '.github', 'ISSUE_TEMPLATE')
  const forms = readdirSync(dir)
    .filter((f) => f !== 'config.yml')
    .sort()
    .map((file) => ({ file, form: yaml.load(readFileSync(join(dir, file), 'utf8')) as Form }))

  it('are two pairs, Turkish first', () => {
    expect(forms.map((f) => f.file)).toEqual(['1-sorun-bildir.yml', '2-report-a-problem.yml', '3-fikir-oner.yml', '4-suggest-an-idea.yml'])
    expect(new Set(forms.map((f) => f.form.name)).size).toBe(4)
  })

  it.each(forms)('$file keeps the rules of GitHub', ({ form }) => {
    expect(form.name.length).toBeGreaterThan(3)
    expect(form.description).toMatch(/\S/)
    // Labels that every new repository has; GitHub drops others silently.
    expect(['bug', 'enhancement']).toContain(form.labels.join())
    const fields = form.body.filter((f) => f.type !== 'markdown')
    const ids = fields.map((f) => f.id!)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[\w-]+$/)
    expect(new Set(fields.map((f) => f.attributes.label)).size).toBe(fields.length)
    for (const f of fields.filter((x) => x.type === 'dropdown')) {
      const options = f.attributes.options as string[]
      expect(new Set(options).size).toBe(options.length)
      for (const o of options) expect(o, 'GitHub adds "None" itself').not.toMatch(/^(?:none|n\/a)$/i)
    }
  })

  it.each([
    [0, 1],
    [2, 3]
  ])('the Turkish and the English one ask the same (%i, %i)', (a, b) => {
    const outline = (f: Form): unknown[] =>
      f.body.map((x) => [x.type, x.validations?.required ?? false, x.attributes.options?.length, x.attributes.options?.map((o) => typeof o === 'object' && o.required)])
    expect(outline(forms[b].form)).toEqual(outline(forms[a].form))
  })

  it('ask for version, Windows and browser, and for nothing that leads to a person', () => {
    for (const { file, form } of forms.slice(0, 2)) {
      const required = form.body.filter((f) => f.validations?.required).map((f) => f.id)
      expect(required, file).toEqual(expect.arrayContaining(file.startsWith('1') ? ['surum', 'windows', 'tarayici'] : ['version', 'windows', 'browser']))
      expect(form.body[0].type).toBe('markdown')
      expect(form.body[0].attributes.value).toMatch(/Adını, e-postanı|your name, e-mail address/)
      for (const f of form.body.filter((x) => x.type !== 'markdown' && x.type !== 'checkboxes')) {
        const asked = `${f.attributes.label} ${f.attributes.placeholder ?? ''}`
        expect(asked, `${file}: ${f.id}`).not.toMatch(/e-?posta|e-?mail|telefon|phone|\badın\b|your name|log file|günlük dosya/i)
      }
    }
  })
})

/** GitHub's anchor of a heading. */
const anchor = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')

describe('the links of the documents', () => {
  const documents = ['README.md', 'README.en.md', 'GELISTIRME.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/specs/site.md', 'docs/ARCHITECTURE.md']
  const anchorsOf = (file: string): string[] => [...read(file).matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchor(m[1]))

  it.each(documents)('%s: files, pictures and parts that exist', (file) => {
    const text = read(file).replace(/```[\s\S]*?```|`[^`\n]*`/g, '')
    const links = [...text.matchAll(/\]\(([^)\s]+)\)|(?:src|srcset)="([^"]+)"/g)].map((m) => m[1] ?? m[2])
    for (const link of links.filter((l) => !/^https?:|^mailto:/.test(l))) {
      const [path, part] = link.split('#')
      const target = path ? join(dirname(file), path).replaceAll('\\', '/') : file
      expect(existsSync(join(root, target)), `${file}: ${link}`).toBe(true)
      if (part && target.endsWith('.md')) expect(anchorsOf(target), `${file}: ${link}`).toContain(decodeURIComponent(part))
    }
  })

  // GitHub shows README.md to everybody: the English page first, then the whole Turkish one. README.en.md stays for the links to it.
  it('README.md is README.en.md, then the Turkish text under "Türkçe"', () => {
    const md = read('README.md')
    expect(md.startsWith(read('README.en.md').replaceAll('](README.md#', '](#').trimEnd())).toBe(true)
    expect(md.split('\n## Türkçe\n')).toHaveLength(2)
    expect(anchorsOf('README.md')).toEqual(expect.arrayContaining(['türkçe', 'is-this-file-safe', 'bu-dosya-güvenli-mi']))
    expect(md.match(/^# /gm)).toHaveLength(1)
  })

  it('the links above the forms lead to parts of the READMEs', () => {
    const { blank_issues_enabled, contact_links } = yaml.load(read('.github', 'ISSUE_TEMPLATE', 'config.yml')) as { blank_issues_enabled: boolean; contact_links: { name: string; url: string; about: string }[] }
    expect(blank_issues_enabled).toBe(false)
    const part = (url: string): string => decodeURIComponent(url.split('#')[1] ?? '')
    expect(contact_links).toHaveLength(3)
    expect(contact_links[0].url.startsWith(`${SOURCE_URL}#`)).toBe(true)
    expect(anchorsOf('README.md')).toContain(part(contact_links[0].url))
    expect(contact_links[1].url.startsWith(`${SOURCE_URL}/blob/main/README.en.md#`)).toBe(true)
    expect(anchorsOf('README.en.md')).toContain(part(contact_links[1].url))
    expect(contact_links[2].url).toBe(`${SOURCE_URL}/security/advisories/new`)
  })
})

describe('downloading', () => {
  it('has one address everywhere, which never names a version', () => {
    const latest = `${SOURCE_URL}/releases/latest/download/`
    for (const file of ['README.md', 'README.en.md']) {
      const text = read(file)
      for (const name of [INSTALLER_ASSET, SUMS_ASSET, MCPB_ASSET]) expect(text, `${file}: ${name}`).toContain(latest + name)
    }
    const names = new Set<string>([INSTALLER_ASSET, SUMS_ASSET, MCPB_ASSET])
    for (const file of ['README.md', 'README.en.md', 'GELISTIRME.md', 'site/text/tr.mjs', 'site/text/en.mjs', 'site/page.mjs', '.github/workflows/site.yml']) {
      const text = read(file)
      expect(text, file).not.toMatch(/releases\/download\/v/)
      for (const m of text.matchAll(/releases\/latest\/download\/([\w.-]+)/g)) expect(names.has(m[1]), `${file}: ${m[1]}`).toBe(true)
    }
  })
})

describe('what the owner copies into the settings of GitHub (GELISTIRME.md)', () => {
  const guide = read('GELISTIRME.md')

  it('a description of at most 350 characters and at most 20 valid topics', () => {
    const description = /\*\*Description:\*\* `([^`]+)`/.exec(guide)![1]
    expect([...description].length).toBeLessThanOrEqual(350)
    const topics = [.../\*\*Topics:\*\* (.+)/.exec(guide)![1].matchAll(/`([^`]+)`/g)].map((m) => m[1])
    expect(topics.length).toBeGreaterThan(10)
    expect(topics.length).toBeLessThanOrEqual(20)
    expect(new Set(topics).size).toBe(topics.length)
    for (const t of topics) expect(t).toMatch(/^[a-z0-9][a-z0-9-]{0,49}$/)
  })
})

describe('the workflow that publishes the site', () => {
  const text = read('.github', 'workflows', 'site.yml')
  const flow = yaml.load(text) as {
    on: Record<string, unknown>
    permissions: object
    jobs: Record<string, { if?: string; needs?: string; environment?: { name: string }; permissions: Record<string, string>; steps: { uses?: string; run?: string; with?: Record<string, unknown> }[] }>
  }

  it('starts by hand only, asks for nothing, and publishes main and nothing else', () => {
    expect(flow.on).toEqual({ workflow_dispatch: null })
    expect(flow.jobs['build'].if).toBe("github.ref == 'refs/heads/main'")
    // Skipped with the job it waits for; the environment's own rule about branches is GitHub's.
    expect(flow.jobs['publish']).toMatchObject({ needs: 'build', environment: { name: 'github-pages' } })
    expect(flow.jobs['publish'].if).toBeUndefined()
  })

  it('puts nothing that somebody else wrote into a command, and leaves no token in the folder', () => {
    const runs = Object.values(flow.jobs).flatMap((j) => j.steps.flatMap((s) => s.run ?? []))
    expect(runs).toEqual(['npm ci --ignore-scripts --no-audit --no-fund', 'npm run site'])
    expect([...text.matchAll(/\$\{\{(.+?)\}\}/g)].map((m) => m[1].trim())).toEqual(['github.token', 'steps.deployment.outputs.page_url'])
    expect(flow.jobs['build'].steps[0].with).toEqual({ 'persist-credentials': false })
  })

  it('gives each job what it needs, and the job that may publish runs nothing of ours', () => {
    expect(flow.permissions).toEqual({})
    expect(flow.jobs['build'].permissions).toEqual({ contents: 'read' })
    expect(flow.jobs['publish'].permissions).toEqual({ pages: 'write', 'id-token': 'write' })
    expect(flow.jobs['publish'].steps.filter((s) => s.run)).toEqual([])
    expect(text).not.toMatch(/secrets\./)
  })

  it('pins every action to a commit', () => {
    const used = Object.values(flow.jobs).flatMap((j) => j.steps.flatMap((s) => s.uses ?? []))
    expect(used.length).toBe(4)
    for (const u of used) expect(u).toMatch(/^actions\/[\w-]+@[0-9a-f]{40}$/)
  })
})
