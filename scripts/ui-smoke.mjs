/**
 * Browser smoke test for the paper panel itself.
 *
 * It drives the real DSH web UI in Edge against a throwaway `dsh web` instance
 * (see docs/STATUS.md), clicks through the panel, and asserts what the reader
 * actually sees: first-run prompt, library row, page jump, the Chinese-edition
 * fields in Settings, and the chat export control.
 *
 * Usage:
 *   dsh --profile paneltest --no-open --port 52210
 *   $env:DSH_WEB_URL='http://127.0.0.1:52210/?token=…'
 *   node scripts/ui-smoke.mjs
 *
 * The URL is printed by `dsh web`; the token is required because a plain loopback
 * request is refused.
 */
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const url = process.env.DSH_WEB_URL ?? ''
if (url === '') throw new Error('set DSH_WEB_URL to the tokenised URL printed by dsh web')

// A repeated run must start from "never opened the panel": the first-run prompt
// only appears while the profile has no answer, so clear the isolated home's
// answer file when DSH_UI_HOME points at it.
const isolatedHome = process.env.DSH_UI_HOME ?? ''
if (isolatedHome !== '') {
  await fsp.rm(path.join(isolatedHome, '.paper-reader', 'config.json'), { force: true })
}

const executablePath =
  process.env.DSH_BROWSER ??
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'

const shots = path.resolve('.tools')
await fsp.mkdir(shots, { recursive: true })

const launch = async () => {
  // Edge occasionally refuses the first headless launch on Windows ("DevTools
  // remote debugging requires a non-default data directory"); a retry with a
  // fresh temporary profile succeeds.
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await chromium.launch({ executablePath, headless: process.env.DSH_UI_HEADFUL !== '1' })
    } catch (error) {
      if (attempt >= 3) throw error
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
  }
}
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 980 } })
const consoleErrors = []
page.on('pageerror', (error) => consoleErrors.push(String(error)))
page.on('console', (message) => {
  if (message.type() !== 'error') return
  const text = message.text()
  // The Host registers its routes while the page is already loading, and the
  // panel retries; Chromium logs every failed fetch. Only script errors count.
  if (/Failed to load resource|net::ERR_/.test(text)) return
  consoleErrors.push(text)
})

const shot = async (name) => {
  await page.screenshot({ path: path.join(shots, `ui-${name}.png`), fullPage: false })
}

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(4000)
  await shot('01-home')

  // The preview build shows a notice on first launch; dismiss it if present.
  const notice = page.getByRole('button', { name: /继续|Continue/ })
  if (await notice.count()) await notice.first().click().catch(() => {})
  await page.waitForTimeout(800)

  // Open the panel from the sidebar.
  await page.getByText('论文阅读', { exact: true }).first().click()
  await page.waitForSelector('.pr-root', { timeout: 20000 })
  await page.waitForTimeout(1200)
  await shot('02-panel')

  // First run: the prompt asks where the library lives. The Host reads that
  // answer once at boot, so clearing it (DSH_UI_HOME) only helps after the test
  // instance restarts; say so instead of failing an opaque count assertion.
  const welcome = page.locator('.pr-modal', { hasText: '欢迎使用论文阅读' })
  if ((await welcome.count()) === 0) {
    throw new Error(
      'first-run prompt missing: restart the test instance after clearing <DSH_UI_HOME>/.paper-reader/config.json',
    )
  }
  await welcome.getByRole('button', { name: '使用默认目录' }).click()
  await page.waitForTimeout(1500)
  assert.equal(await page.locator('.pr-modal').count(), 0, 'answering closes the prompt')

  // The seeded PDF shows up in the library.
  const row = page.locator('.pr-item').first()
  await row.waitFor({ timeout: 15000 })
  const rowText = await row.innerText()
  console.log('library row:', rowText.replace(/\s+/g, ' '))
  await row.click()

  // The reader renders and the page box jumps to a typed page.
  await page.waitForSelector('.pr-pageinput', { timeout: 30000 })
  await page.waitForTimeout(1500)
  const input = page.locator('.pr-pageinput')
  assert.equal(await input.inputValue(), '1', 'the page box starts on page 1')
  await input.fill('5')
  await input.press('Enter')
  await page.waitForTimeout(1200)
  assert.equal(await input.inputValue(), '5', 'the page box keeps the typed page')
  const pageInfo = await page.locator('.pr-pageinfo').last().innerText()
  console.log('page info:', pageInfo.replace(/\s+/g, ' '))
  assert.match(pageInfo, /5\s*\/\s*\d+/, 'the scroll position follows the typed page')
  await shot('03-reader')

  // Settings: the Chinese-edition fields exist and persist.
  await page.locator('.pr-foot-btn[title="设置"]').click()
  await page.waitForSelector('.pr-modal')
  const family = page.locator('.pr-modal input[placeholder="SimSun"]')
  assert.equal(await family.count(), 1, 'the font family field is present')
  const leading = page.locator('.pr-modal input[placeholder="1.2"]')
  assert.equal(await leading.count(), 1, 'the leading field is present')
  await leading.fill('1.35')
  await page.locator('.pr-modal').getByRole('button', { name: '保存' }).click()
  await page.waitForTimeout(1200)
  await page.locator('.pr-foot-btn[title="设置"]').click()
  await page.waitForTimeout(800)
  assert.equal(
    await page.locator('.pr-modal input[placeholder="1.2"]').inputValue(),
    '1.35',
    'the saved leading survives a reopen',
  )
  await page.locator('.pr-modal').getByRole('button', { name: '取消' }).click()
  await page.waitForTimeout(600)

  // Chat: the export control is there and idle without messages.
  const exportButton = page.locator('.pr-export button')
  assert.equal(await exportButton.count(), 1, 'the chat export button is present')
  assert.equal(await exportButton.isDisabled(), true, 'nothing to export before the first question')

  await shot('04-final')
  assert.deepEqual(consoleErrors, [], `no page errors: ${consoleErrors.join(' | ')}`)
  console.log('ui smoke ok: first-run prompt, library, page jump, settings fields, export')
} finally {
  await browser.close()
}
