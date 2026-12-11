import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@stablyai/playwright-test'
import {
  attachRepoAndOpenTerminal,
  createRestartSession
} from '../desktop/electron-fixtures/orca-restart'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { createSeededTestRepo } from '../workspaces/repository-fixtures/seeded-test-repo'
import { cleanupTestRepository } from '../global-teardown'
import { focusActiveTerminalInput } from '../terminal/input/terminal'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'

const devLauncher = process.env.SHENLAN_DEV_LAUNCHER
const visible = { timeout: 30_000 }
const click = { force: true }

async function selectShenlan(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New tab', exact: true }).last().click(click)
  const entry = page.getByRole('menuitem', { name: /^Shenlan(?:\s|$)/i }).first()
  await expect(entry).toBeVisible(visible)
  await entry.click(click)
}

async function sendChat(page: Page, chat: Locator, text: string): Promise<void> {
  await chat.getByRole('textbox').click(click)
  await page.keyboard.type(text)
  await chat.getByRole('button', { name: 'Send', exact: true }).click(click)
}

test('Shenlan launches Terminal and resumable Chat in Orca', async (// oxlint-disable-next-line no-empty-pattern -- Owns its app launches through a restart session.
{}, testInfo) => {
  test.skip(
    process.platform === 'win32' || !devLauncher,
    'Set SHENLAN_DEV_LAUNCHER to a built Shenlan development launcher on macOS/Linux'
  )
  // Two desktop launches cover process restart and chat restoration in one acceptance flow.
  test.setTimeout(180_000)
  const repo = createSeededTestRepo({ publishPath: false })
  const fixture = mkdtempSync(path.join(os.tmpdir(), 'orca-shenlan-acceptance-'))
  const config = path.join(fixture, 'config')
  mkdirSync(config)
  writeFileSync(
    path.join(config, 'config.json'),
    JSON.stringify({
      language: 'en',
      providerKeys: { deepseek: 'ds-key', bailian: 'bl-key' },
      routing: { policy: 'manual', lockedModel: 'deepseek-v4-flash' },
      balanceCheck: { enabled: false },
      updateCheck: { enabled: false }
    }),
    'utf8'
  )
  const model = createServer(async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.from(chunk))
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    const body: {
      stream?: boolean
      input: { role?: string; type?: string; content?: { text?: string }[] }[]
    } = JSON.parse(raw)
    const user = body.input.filter((item) => item.role === 'user')
    const prompt =
      user
        .at(-1)
        ?.content?.map((part) => part.text)
        .join('') ?? ''
    const assistant = (text: string) => ({
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text }]
    })
    if (!body.stream) {
      const text = raw.includes('Shenlan Auto permission assessor')
        ? '{"verdict":"ask"}'
        : 'general'
      response
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify({ status: 'completed', output: [assistant(text)] }))
      return
    }
    response.setHeader('Content-Type', 'text/event-stream')
    const emit = (type: string, value: object) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`)
    const latest = body.input.map((item) => item.role).lastIndexOf('user')
    if (
      prompt === 'Try writing fixture' &&
      !body.input.slice(latest + 1).some((item) => item.type === 'function_call_output')
    ) {
      emit('response.completed', {
        response: {
          status: 'completed',
          output: [
            {
              type: 'function_call',
              call_id: 'orca-write',
              name: 'write',
              arguments: JSON.stringify({
                file_path: 'denied-shenlan.txt',
                content: 'local fixture'
              })
            }
          ]
        }
      })
    } else {
      const text =
        prompt === 'Recall chat'
          ? user.some((item) => item.content?.[0]?.text === 'Chat first')
            ? 'Restored chat history.'
            : 'Chat history missing.'
          : prompt === 'Hold the response'
            ? 'Streaming before stop.'
            : `Fixture reply: ${prompt}`
      emit('response.output_text.delta', { delta: text })
      if (prompt === 'Hold the response') {
        return
      }
      emit('response.completed', { response: { status: 'completed', output: [assistant(text)] } })
    }
    response.end()
  })
  await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve))
  const address = model.address()
  if (!address || typeof address === 'string') {
    throw new Error('Mock model failed to bind a TCP port')
  }
  const session = createRestartSession(testInfo, {
    ORCA_BACKGROUND_LAUNCH: '1',
    SHENLAN_CONFIG_DIR: config,
    SHENLAN_BASE_URL: `http://127.0.0.1:${address.port}`,
    SHENLAN_API_KEY: 'local-fixture-key',
    XDG_DATA_HOME: path.join(fixture, 'data')
  })
  let app: Awaited<ReturnType<typeof session.launch>>['app'] | undefined
  try {
    const first = await session.launch()
    app = first.app
    const page = first.page
    await waitForSessionReady(page)
    await attachRepoAndOpenTerminal(page, repo)
    await waitForActiveWorktree(page)
    await ensureTerminalVisible(page)
    await page.evaluate(async (launcher) => {
      await window.__store?.getState().updateSettings({
        uiLanguage: 'en',
        defaultTuiAgent: 'shenlan',
        agentCmdOverrides: { shenlan: launcher },
        nativeChatProviders: { shenlan: false },
        agentPermissionOverrides: { shenlan: 'ask' }
      })
    }, devLauncher)
    await selectShenlan(page)
    await focusActiveTerminalInput(page)
    await waitForTerminalOutput(page, 'SHENLAN', 20_000)
    for (const text of ['Terminal first', 'Terminal second']) {
      await page.keyboard.type(text)
      await page.keyboard.press('Enter')
      await waitForTerminalOutput(page, `Fixture reply: ${text}`, 20_000)
    }
    await page.evaluate(async () => {
      await window.__store?.getState().updateSettings({ nativeChatProviders: { shenlan: true } })
    })
    await selectShenlan(page)
    const chat = page.locator('[data-native-chat-root="true"]').last()
    await expect(chat).toBeVisible(visible)
    await expect(chat).toContainText('deepseek-v4-flash', visible)
    await chat
      .getByRole('button', { name: /deepseek-v4-flash/i })
      .first()
      .click()
    await expect(page.getByText('deepseek-v4-pro', { exact: false }).first()).toBeVisible(visible)
    await page.keyboard.press('Escape')
    await sendChat(page, chat, 'Chat first')
    await expect(chat).toContainText('Fixture reply: Chat first', visible)
    await sendChat(page, chat, 'Try writing fixture')
    await expect(chat).toContainText('denied-shenlan.txt', visible)
    const deny = chat.getByRole('button', { name: /^(Deny|Reject|No)$/i }).first()
    await expect(deny).toBeVisible(visible)
    await deny.click(click)
    await expect(chat).toContainText('Fixture reply: Try writing fixture', visible)
    expect(existsSync(path.join(repo, 'denied-shenlan.txt'))).toBe(false)
    await sendChat(page, chat, 'Hold the response')
    await expect(chat).toContainText('Streaming before stop.', visible)
    await chat.getByRole('button', { name: /^Stop/i }).first().click(click)
    await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible(visible)
    await session.close(app)
    app = undefined
    const second = await session.launch()
    app = second.app
    await waitForSessionReady(second.page)
    await waitForActiveWorktree(second.page)
    const restored = second.page.locator('[data-native-chat-root="true"]').last()
    await expect(restored).toContainText('Fixture reply: Chat first', visible)
    await sendChat(second.page, restored, 'Recall chat')
    await expect(restored).toContainText('Restored chat history.', visible)
  } finally {
    await session.dispose(app)
    model.closeAllConnections()
    await new Promise<void>((resolve) => model.close(() => resolve()))
    cleanupTestRepository(repo)
    rmSync(fixture, { recursive: true, force: true })
  }
})
