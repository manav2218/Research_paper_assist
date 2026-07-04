// "Ask the paper" — a floating chat that answers follow-up questions,
// grounded in the analyzed paper's content held by the backend. Answers
// stream in token by token.
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { streamChat } from '../api.js'

const STARTERS = [
  'What problem does this paper solve?',
  'Explain the main result even more simply',
  'What are the biggest limitations?',
]

export default function ChatPanel({ paperId }) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const listRef = useRef(null)

  // Keep the newest message in view while an answer streams in.
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages, open])

  const ask = async (question) => {
    const trimmed = question.trim()
    if (!trimmed || busy || !paperId) return
    setInput('')
    setBusy(true)
    const history = messages
    // Append the question plus an empty assistant bubble that the stream
    // will fill in.
    setMessages([
      ...history,
      { role: 'user', content: trimmed },
      { role: 'assistant', content: '' },
    ])
    try {
      await streamChat(paperId, trimmed, history, (text) => {
        setMessages((prev) => {
          const next = prev.slice()
          const last = next[next.length - 1]
          next[next.length - 1] = { ...last, content: last.content + text }
          return next
        })
      })
    } catch (err) {
      setMessages((prev) => {
        const next = prev.slice()
        next[next.length - 1] = {
          role: 'assistant',
          content: `⚠️ ${err.message || 'Something went wrong.'}`,
        }
        return next
      })
    } finally {
      setBusy(false)
    }
  }

  if (!paperId) return null

  return (
    <>
      {!open && (
        <button className="chat-fab" onClick={() => setOpen(true)}>
          💬 Ask the paper
        </button>
      )}

      {open && (
        <div className="chat-panel" role="dialog" aria-label="Ask the paper">
          <div className="chat-header">
            <span className="chat-title">💬 Ask the paper</span>
            <button
              className="chat-close"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
            >
              ✕
            </button>
          </div>

          <div className="chat-messages" ref={listRef}>
            {messages.length === 0 && (
              <div className="chat-empty">
                <p>
                  Curious about something? Ask any follow-up question — answers
                  come straight from this paper.
                </p>
                <div className="chat-starters">
                  {STARTERS.map((starter) => (
                    <button
                      key={starter}
                      className="chat-starter"
                      onClick={() => ask(starter)}
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((message, index) => (
              <div
                key={index}
                className={`chat-bubble ${message.role}${
                  busy && index === messages.length - 1 && !message.content
                    ? ' thinking'
                    : ''
                }`}
              >
                {message.role === 'assistant' ? (
                  message.content ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {message.content}
                    </ReactMarkdown>
                  ) : (
                    <span className="chat-dots" aria-label="Thinking">
                      <i /><i /><i />
                    </span>
                  )
                ) : (
                  message.content
                )}
              </div>
            ))}
          </div>

          <div className="chat-input-row">
            <input
              className="chat-input"
              placeholder="e.g. Why did they choose that dataset?"
              value={input}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && ask(input)}
            />
            <button
              className="chat-send"
              disabled={busy || !input.trim()}
              onClick={() => ask(input)}
              aria-label="Send"
            >
              ➤
            </button>
          </div>
        </div>
      )}
    </>
  )
}
