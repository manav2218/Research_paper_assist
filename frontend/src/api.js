// Talks to the FastAPI backend. Every streaming endpoint sends
// newline-delimited JSON events:
//   {type: "progress"|"delta"|"result"|"done"|"error", ...}

// Reads a streamed response line by line, dispatching each parsed event.
// Buffers any half-received line until the next network chunk arrives.
async function readNdjson(response, onEvent) {
  if (!response.ok || !response.body) {
    throw new Error(`The server returned an error (HTTP ${response.status}).`)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const handleLine = (line) => {
    if (!line.trim()) return
    let event
    try {
      event = JSON.parse(line)
    } catch {
      return
    }
    if (event.type === 'error') throw new Error(event.message)
    onEvent(event)
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    lines.forEach(handleLine)
  }
  handleLine(buffer)
}

// Runs an analyze request; onProgress gets stage events, onDelta gets the
// explainer text as it is being written. Resolves with the result event.
async function streamAnalyze(fetchPromise, onProgress, onDelta) {
  let result = null
  await readNdjson(await fetchPromise, (event) => {
    if (event.type === 'progress') onProgress?.(event)
    else if (event.type === 'delta') onDelta?.(event.text)
    else if (event.type === 'result') result = event
  })
  if (!result || !result.markdown) {
    throw new Error('The analysis finished without producing a document.')
  }
  return result
}

export function analyzeUpload(file, mode, onProgress, onDelta) {
  const form = new FormData()
  form.append('file', file)
  form.append('mode', mode)
  return streamAnalyze(
    fetch('/api/analyze/upload', { method: 'POST', body: form }),
    onProgress,
    onDelta,
  )
}

export function analyzeUrl(url, mode, onProgress, onDelta) {
  return streamAnalyze(
    fetch('/api/analyze/url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, mode }),
    }),
    onProgress,
    onDelta,
  )
}

// One "Ask the paper" turn; the answer streams into onDelta.
export async function streamChat(paperId, question, history, onDelta) {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paper_id: paperId, question, history }),
  })
  await readNdjson(response, (event) => {
    if (event.type === 'delta') onDelta?.(event.text)
  })
}

export async function fetchHealth() {
  const response = await fetch('/api/health')
  if (!response.ok) throw new Error('backend unreachable')
  return response.json()
}
