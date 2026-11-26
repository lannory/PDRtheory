/**
 * Builds the site and publishes dist/ to the gh-pages branch of origin (GitHub Pages).
 *
 *   npm run deploy
 *
 * The site uses relative paths (Vite base './', HashRouter), so it works under /<repo>/.
 * The gh-pages branch holds only build output and is force-pushed on every deploy.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const DIST = path.join(ROOT, 'dist')
const run = (cmd: string, args: string[], cwd = ROOT) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && cmd === 'npm' })
const out = (args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

const remote = out(['remote', 'get-url', 'origin'])
const name = out(['config', 'user.name'])
const email = out(['config', 'user.email'])
const sha = out(['rev-parse', '--short', 'HEAD'])
if (out(['status', '--porcelain'])) console.warn('Увага: є незакомічені зміни — у збірку потрапить робоча копія.')

run('npm', ['run', 'build'])
fs.writeFileSync(path.join(DIST, '.nojekyll'), '')

fs.rmSync(path.join(DIST, '.git'), { recursive: true, force: true })
const git = (...args: string[]) => run('git', ['-c', `user.name=${name}`, '-c', `user.email=${email}`, ...args], DIST)
git('init', '-q', '-b', 'gh-pages')
git('add', '-A')
git('commit', '-q', '-m', `deploy: ${sha}`)
git('push', '-f', remote, 'gh-pages')
fs.rmSync(path.join(DIST, '.git'), { recursive: true, force: true })
console.log('Опубліковано в гілку gh-pages.')
