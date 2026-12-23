// Shared by the /api routes (api.js and profiles.js): reading requests and sending replies

// An error whose message is fine to show in the app
export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

export async function readJson(req) {
  // Browsers don't let other websites send this type here, so they can't add or request movies as you
  if (!req.headers['content-type']?.startsWith('application/json')) {
    throw new ApiError(415, 'Requests must be sent as application/json')
  }
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 10_000) throw new ApiError(413, 'Request too big')
  }
  try {
    return JSON.parse(raw || '{}')
  } catch {
    throw new ApiError(400, 'Request body must be JSON')
  }
}
