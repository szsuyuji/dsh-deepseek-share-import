/**
 * Host half of the DeepSeek share import bundle.
 *
 * Fetches one public DeepSeek chat share link
 * (`https://chat.deepseek.com/share/<id>`), converts the returned conversation
 * into a DSH Session log, stores it with `sessionPersistence`, and attaches the
 * stored Session to the Workspace the caller names. The browser action reaches
 * this through the HTTP route below; the agent reaches it through the
 * `import_deepseek_share` tool. Both call the same `importShare` function.
 * @module @local/dsh-deepseek-share-import
 */

import { randomUUID } from 'node:crypto'

/**
 * Session log format version written for the imported Session. The bundle is
 * installed beside the running Harness, whose stored sessions are `v4`; the
 * read-back below rejects the write if that version cannot be read here.
 */
const SESSION_FORMAT_VERSION = 4

/** Absolute route below `/api` that receives one JSON import request. */
const IMPORT_PATH = '/api/deepseek-share-import'

/** Browser-relative form of {@link IMPORT_PATH}. */
export const IMPORT_ROUTE = IMPORT_PATH.slice(1)

/** The only host a share link may name. */
const SHARE_HOST = 'chat.deepseek.com'

/** One share link path: `/share/<share id>`. */
const SHARE_PATH = /^\/share\/([A-Za-z0-9_-]+)\/?$/u

/** Public endpoint returning the shared conversation as JSON. */
const CONTENT_API = 'https://chat.deepseek.com/api/v0/share/content?share_id='

/** Largest request body accepted by the route, in bytes. */
const MAX_BODY_BYTES = 32 * 1024

/** Largest UTF-8 size of an imported session title, matching the session-title service. */
const MAX_TITLE_BYTES = 80

/** Timeout for one share fetch, in milliseconds. */
const FETCH_TIMEOUT_MS = 20_000

/** Provider and model recorded on every imported assistant message. */
const SHARE_MODEL_SOURCE = { provider: 'deepseek-share', model: 'deepseek-chat' }

/** A share import that failed for a reason the caller can act on. */
export class ShareImportError extends Error {
  /**
   * @param {string} reason - stable failure category reported to callers.
   * @param {string} message - human-readable diagnostic.
   */
  constructor(reason, message) {
    super(message)
    this.name = 'ShareImportError'
    this.reason = reason
  }
}

/** Services this plugin needs; every row of the bundle is inactive without them. */
export const inject = ['connection', 'sessionPersistence', 'workspaceRegistry', 'tools']

/**
 * Register the HTTP route and the agent tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context.
 */
export function apply(ctx) {
  const dispatch = request => handleRequest(ctx, request)
  ctx.effect(() => ctx.connection.fetch.register({
    path: IMPORT_PATH,
    methods: ['POST'],
    requestBody: 'streaming',
    fetch: dispatch,
  }), 'deepseek-share-import: import route')

  ctx.effect(() => ctx.tools.register({
    name: 'import_deepseek_share',
    description: 'Import a public DeepSeek chat share link (https://chat.deepseek.com/share/<id>) into a DSH workspace as a session that keeps the whole conversation history, and return the new session title.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        url: { type: 'string', description: 'Share link such as https://chat.deepseek.com/share/n86rftdicqadnori1a.' },
        workspaceId: { type: 'string', description: 'Target workspace id; omitted uses the workspace of the current working directory, else the first workspace.' },
      },
      required: ['url'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          message: { type: 'string' },
          sessionId: { type: 'string' },
          workspaceId: { type: 'string' },
          title: { type: 'string' },
          turns: { type: 'number' },
        },
        required: ['message'],
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args, exec) {
      const workspace = resolveWorkspace(ctx, args?.workspaceId, exec)
      const result = await importShare(ctx, { url: String(args?.url ?? ''), workspace, signal: exec.signal })
      return {
        message: `Imported "${result.title}" (${result.turns} turns) as Session ${result.sessionId} into workspace ${result.workspaceTitle}.`,
        sessionId: result.sessionId,
        workspaceId: result.workspaceId,
        title: result.title,
        turns: result.turns,
      }
    },
  }), 'deepseek-share-import: agent tool')
}

/**
 * Read one JSON request, answer one JSON outcome.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context.
 * @param {Request} request - the uploaded import request.
 * @returns {Promise<Response>} the outcome, `ok: false` carrying a reason.
 */
async function handleRequest(ctx, request) {
  try {
    const body = await readJson(request)
    const workspace = resolveWorkspace(ctx, body?.workspaceId, undefined)
    const result = await importShare(ctx, { url: String(body?.url ?? ''), workspace, signal: request.signal })
    return json({ ok: true, ...result })
  } catch (error) {
    if (request.signal.aborted) return json({ ok: false, error: { reason: 'aborted', message: 'the import was cancelled' } }, 200)
    if (error instanceof ShareImportError) return json({ ok: false, error: { reason: error.reason, message: error.message } })
    return json({ ok: false, error: { reason: 'failed', message: errorText(error) } })
  }
}

/**
 * Resolve the Workspace receiving the imported Session: the named one, else the
 * workspace of the calling Agent's working directory, else the first one.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context.
 * @param {unknown} requestedId - workspace id from the request, when present.
 * @param {{ agent?: unknown } | undefined} exec - tool execution, when the caller is an Agent.
 * @returns {object} the registered Workspace.
 * @throws {ShareImportError} `workspace-not-found` when nothing can be resolved.
 */
function resolveWorkspace(ctx, requestedId, exec) {
  if (typeof requestedId === 'string' && requestedId.length > 0) {
    const named = ctx.workspaceRegistry.get(requestedId)
    if (named === undefined) throw new ShareImportError('workspace-not-found', `workspace ${requestedId} does not exist`)
    return named
  }
  const cwd = workingDirectoryOf(ctx, exec)
  if (cwd !== undefined) {
    for (const workspace of ctx.workspaceRegistry.list()) {
      if (samePath(workspace.path, cwd)) return workspace
    }
  }
  const first = ctx.workspaceRegistry.list()[0]
  if (first === undefined) throw new ShareImportError('workspace-not-found', 'this profile has no workspace to import into')
  return first
}

/** The working directory of the calling Agent, or undefined. */
function workingDirectoryOf(ctx, exec) {
  const agent = exec?.agent
  const session = agent?.session
  if (session === undefined || agent === undefined) return undefined
  try {
    return ctx.workingDirectory.get(session)
  } catch (_unavailable) {
    return undefined
  }
}

/**
 * Import one share link into one Workspace.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context.
 * @param {{ url: string, workspace: object, signal: AbortSignal }} request - link, target, cancellation.
 * @returns {Promise<{sessionId: string, workspaceId: string, workspaceTitle: string, title: string, turns: number}>} the stored Session.
 * @throws {ShareImportError} for an invalid link, an unreachable share, or a refused write.
 */
async function importShare(ctx, request) {
  const shareId = parseShareLink(request.url)
  const conversation = await fetchShare(shareId, request.signal)
  const converted = convertConversation(conversation, shareId)
  const workspace = request.workspace
  const sessionId = `session-${randomUUID()}`
  const header = {
    version: SESSION_FORMAT_VERSION,
    id: sessionId,
    createdAt: converted.createdAt,
    cwd: workspace.path,
    isSeeded: false,
  }
  request.signal.throwIfAborted()
  const handle = await ctx.sessionPersistence.create(header, { signal: request.signal })
  try {
    await handle.append(converted.events, { signal: request.signal })
    await handle.flush({ signal: request.signal })
  } finally {
    await handle.close()
  }
  // Reopening runs the backend's record and vocabulary validation, so a stored
  // Session the running Harness cannot read is reported before it is listed.
  await verifyStored(ctx, sessionId, converted.events.length, request.signal)
  try {
    await workspace.attachSession(sessionId)
  } catch (error) {
    throw new ShareImportError('workspace-attach-failed', `stored as Session ${sessionId} but not added to the workspace: ${errorText(error)}`)
  }
  const cache = ctx.get('sessionProjectionCache')
  if (cache !== undefined) {
    try {
      cache.coldSnapshot(header, 0, converted.events)
    } catch (_cacheFailure) {
      // The Session is durable; a cache miss only costs a later cold read.
    }
  }
  return {
    sessionId,
    workspaceId: workspace.id,
    workspaceTitle: workspace.title ?? workspace.path,
    title: converted.title,
    turns: converted.turns,
  }
}

/**
 * Reopen one stored Session through the persistence backend, which validates
 * the log's format and vocabulary, and confirm every seed event reads back.
 * @throws {ShareImportError} `format-check-failed` when the stored log is unreadable.
 */
async function verifyStored(ctx, sessionId, expectedEvents, signal) {
  let handle
  try {
    handle = await ctx.sessionPersistence.open(sessionId, 'read', { signal })
    const page = await handle.read(undefined, undefined, { signal })
    if (Array.isArray(page?.events) && page.events.length < expectedEvents) {
      throw new ShareImportError('format-check-failed', `the stored session reads back ${page.events.length} of ${expectedEvents} events`)
    }
  } catch (error) {
    if (error instanceof ShareImportError) throw error
    throw new ShareImportError('format-check-failed', `the stored session cannot be read back: ${errorText(error)}`)
  } finally {
    await handle?.close()
  }
}

/** Extract the share id from one link. */
function parseShareLink(input) {
  let url
  try {
    url = new URL(String(input).trim())
  } catch (_invalid) {
    throw new ShareImportError('invalid-url', 'the link is not a URL')
  }
  if (url.hostname !== SHARE_HOST) throw new ShareImportError('invalid-url', `the link must point at ${SHARE_HOST}`)
  const match = SHARE_PATH.exec(url.pathname)
  if (match === null) throw new ShareImportError('invalid-url', 'the link must look like https://chat.deepseek.com/share/<id>')
  return match[1]
}

/** Fetch the public conversation of one share id. */
async function fetchShare(shareId, signal) {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const response = await fetch(`${CONTENT_API}${encodeURIComponent(shareId)}`, {
    headers: { accept: 'application/json', 'x-client-platform': 'web', 'x-client-version': '1.0.0' },
    signal: AbortSignal.any([signal, timeout]),
  }).catch((error) => {
    throw new ShareImportError('fetch-failed', `the share could not be fetched: ${errorText(error)}`)
  })
  if (!response.ok) throw new ShareImportError('fetch-failed', `DeepSeek answered HTTP ${response.status}`)
  const payload = await response.json().catch(() => undefined)
  const body = payload?.data?.biz_data
  if (payload?.code !== 0 || body === undefined || !Array.isArray(body.messages)) {
    throw new ShareImportError('invalid-share', 'DeepSeek did not return a shared conversation; it may have been deleted or made private')
  }
  return body
}

/**
 * Convert one shared conversation into a DSH Session seed log.
 * @param {{ title?: unknown, messages?: unknown[] }} body - `biz_data` of the share response.
 * @param {string} shareId - the share id, recorded on the title event's origin.
 * @returns {{ title: string, createdAt: number, turns: number, events: object[] }} the seed.
 * @throws {ShareImportError} `empty-share` when no question remains.
 */
function convertConversation(body, shareId) {
  const messages = normalizeMessages(body.messages)
  const chain = selectChain(messages)
  const events = []
  let time = 0
  let turn = 0
  let title = ''
  const add = (type, data, extra) => {
    const event = { type, data, seq: events.length, time, ...extra }
    events.push(event)
    return event
  }
  for (let index = 0; index < chain.length; index++) {
    const message = chain[index]
    if (message.role !== 'USER') continue
    const next = chain[index + 1]
    const reply = next?.role === 'ASSISTANT' ? next : undefined
    if (reply !== undefined) index++
    if (reply?.status === 'CONTENT_FILTER') continue
    turn++
    time = Math.max(time, message.time)
    add('turn/start', { turn })
    add('step/start', { turn, step: 1 })
    if (turn === 1) {
      // An empty system head holds surface node 0, so a resumed Agent replaces it
      // instead of appending a system message after the imported history.
      add('system/message', {
        turn, step: 1, message: { id: randomUUID(), role: 'system', content: [], source: { kind: 'system-prompt' } },
      }, { surfaceOp: 'append' })
    }
    const text = textsOf(message, 'REQUEST').join('\n')
    if (turn === 1) title = normalizeTitle(text, body.title)
    // A user/message row carries the message itself, not a turn/step envelope.
    add('user/message', {
      id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' },
    }, { surfaceOp: 'append' })
    const blocks = reply === undefined ? [] : replyBlocks(reply)
    if (blocks.length > 0) {
      time = Math.max(time, reply.time)
      add('assistant/message', {
        turn, step: 1,
        message: { id: randomUUID(), role: 'assistant', content: blocks, source: { kind: 'model', ...SHARE_MODEL_SOURCE } },
        stream: [],
      }, { surfaceOp: 'append' })
    }
    add('step/end', { turn, step: 1 })
    add('turn/end', { turn, reason: turnEndReason(reply, blocks.length) })
    if (turn === 1 && title.length > 0) {
      add('session/title', { title, messageSeqs: [], source: { kind: 'user' } })
    }
  }
  if (turn === 0) throw new ShareImportError('empty-share', 'the share has no importable question; it may have been withdrawn')
  return { title: title.length > 0 ? title : `DeepSeek 分享 ${shareId}`, createdAt: events[0].time, turns: turn, events }
}

/** Validate and sort the share's message list. */
function normalizeMessages(input) {
  const list = []
  for (const raw of Array.isArray(input) ? input : []) {
    if (raw === null || typeof raw !== 'object') continue
    const id = Number(raw.message_id)
    if (!Number.isSafeInteger(id)) continue
    const role = raw.role === 'USER' || raw.role === 'ASSISTANT' ? raw.role : undefined
    if (role === undefined) continue
    list.push({
      id,
      parentId: Number.isSafeInteger(Number(raw.parent_id)) ? Number(raw.parent_id) : null,
      role,
      status: typeof raw.status === 'string' ? raw.status : 'FINISHED',
      time: toMillis(raw.inserted_at) ?? 0,
      fragments: Array.isArray(raw.fragments) ? raw.fragments : [],
    })
  }
  list.sort((left, right) => left.id - right.id)
  if (list.length === 0) throw new ShareImportError('invalid-share', 'the share has no messages')
  return list
}

/** Walk the parent chain of the newest message; a broken tree falls back to the sorted list. */
function selectChain(messages) {
  const byId = new Map(messages.map(message => [message.id, message]))
  const newest = messages[messages.length - 1]
  const chain = []
  for (let message = newest; message !== undefined;) {
    chain.push(message)
    if (message.parentId === null) return chain.reverse()
    const parent = byId.get(message.parentId)
    if (parent === undefined) return messages
    if (chain.length > messages.length) return messages
    message = parent
  }
  return messages
}

/** Concatenated text of one fragment type. */
function textsOf(message, type) {
  const texts = []
  for (const fragment of message.fragments) {
    if (fragment?.type === type && typeof fragment.content === 'string' && fragment.content.length > 0) texts.push(fragment.content)
  }
  return texts
}

/** The reasoning and answer blocks of one reply, in fragment order. */
function replyBlocks(reply) {
  const blocks = []
  for (const fragment of reply.fragments) {
    if (fragment === null || typeof fragment !== 'object') continue
    if (typeof fragment.content !== 'string' || fragment.content.length === 0) continue
    if (fragment.type === 'THINK') blocks.push({ type: 'reasoning', text: fragment.content })
    else if (fragment.type === 'RESPONSE') blocks.push({ type: 'text', text: fragment.content })
  }
  return blocks
}

/** The turn-end reason recorded for one reply. */
function turnEndReason(reply, blockCount) {
  if (reply === undefined) return { kind: 'error', error: { code: 'DEEPSEEK_SHARE_NO_REPLY', message: 'The share contains no reply to this message.' } }
  if (blockCount > 0) return { kind: 'completed' }
  return {
    kind: 'error',
    error: {
      code: 'DEEPSEEK_SHARE_EMPTY_REPLY',
      message: `The original reply ended with status ${JSON.stringify(reply.status)} and is excluded from the model context.`,
    },
  }
}

/** Epoch milliseconds of one share timestamp, which the share API sends in seconds. */
function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value > 1e11 ? value : value * 1000)
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
  }
  return undefined
}

/**
 * Normalize the imported title: the share's own title when it is specific,
 * otherwise the first question, collapsed and capped in bytes.
 */
function normalizeTitle(question, shareTitle) {
  const candidates = [typeof shareTitle === 'string' ? shareTitle : '', question]
  for (const candidate of candidates) {
    const collapsed = candidate.replace(/\s+/gu, ' ').trim()
    if (collapsed.length === 0) continue
    if (collapsed === 'Shared Conversation') continue
    return truncateBytes(collapsed, MAX_TITLE_BYTES)
  }
  return ''
}

/** Cut one string to at most `limit` UTF-8 bytes without splitting a character. */
function truncateBytes(text, limit) {
  const encoder = new TextEncoder()
  if (encoder.encode(text).length <= limit) return text
  let result = ''
  let bytes = 0
  for (const character of text) {
    const size = encoder.encode(character).length
    if (bytes + size > limit) break
    bytes += size
    result += character
  }
  return `${result}…`
}

/** Read one bounded JSON body. */
async function readJson(request) {
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) throw new ShareImportError('too-large', `the request exceeds ${MAX_BODY_BYTES} bytes`)
  try {
    return JSON.parse(text)
  } catch (_invalid) {
    throw new ShareImportError('invalid-request', 'the request body is not JSON')
  }
}

/** One JSON response. */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  })
}

function samePath(left, right) {
  const normalize = value => String(value).replace(/[\\/]+$/u, '').replace(/\\/gu, '/').toLowerCase()
  return normalize(left) === normalize(right)
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}
