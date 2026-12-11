import React, { useRef, useEffect } from 'react';
import { useChat } from '../context/ChatContext.jsx';
import ChatBubble from './ChatBubble.jsx';
import StreamingBubble from './StreamingBubble.jsx';
import ChatInput from './ChatInput.jsx';
import ToneToggle from './ToneToggle.jsx';
import { Bot, Sparkles } from 'lucide-react';
import { regenerateMessage } from '../api/chat.js';

export default function ChatWindow() {
  const {
    messages, streamingContent, isStreaming, activeId, loadingChat,
    tone, appendStream, finaliseStream, setIsStreaming,
    suggestions, sendMessage,
  } = useChat();

  const bottomRef = useRef(null);

  // Auto-scroll on new content
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingContent]);

  const handleRegenerate = async () => {
    if (!activeId || isStreaming) return;

    setIsStreaming(true);

    await regenerateMessage({
      conversationId: activeId,
      tone,
      onDelta: (delta) => appendStream(delta),
      onDone: ({ conversationId, fullContent, suggestions: returnedSuggestions }) => {
        finaliseStream(fullContent, conversationId, null, returnedSuggestions);
      },
      onError: (err) => {
        console.error('Regenerate error:', err);
        setIsStreaming(false);
      },
      onFinally: () => {
        setIsStreaming(false);
      },
    });
  };

  if (loadingChat) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#0f1117]">
        <p className="text-slate-500 text-sm animate-pulse">Loading conversation…</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-[#0f1117] min-h-0">
      {/* Top bar */}
      <header className="flex items-center justify-between px-6 py-3 border-b border-[#2a2d3e] shrink-0">
        <div className="flex items-center gap-2">
          <h1 className="text-sm font-semibold text-white">Chat</h1>
          <span className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            AI Ready
          </span>
        </div>
        <ToneToggle />
      </header>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 py-6 space-y-6">
        {messages.length === 0 && !isStreaming ? (
          /* Empty state */
          <div className="flex flex-col items-center justify-center h-full gap-4 text-center px-4">
            <div className="w-14 h-14 rounded-2xl bg-[#1a1d27] border border-[#2a2d3e] flex items-center justify-center shadow-lg">
              <Bot size={28} className="text-[#4f6ef7]" />
            </div>
            <div>
              <p className="text-white font-semibold text-lg">How can I help you today?</p>
              <p className="text-slate-400 text-sm mt-1 max-w-sm">
                Pick a tone above, type a message below, or click any prompt below to get started.
              </p>
            </div>

            {/* Quick Starter Suggestions */}
            {suggestions && suggestions.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2 mt-4 max-w-md">
                {suggestions.map((suggestion, idx) => (
                  <button
                    key={idx}
                    onClick={() => sendMessage(suggestion)}
                    className="flex items-center gap-1.5 text-xs px-3.5 py-2 rounded-xl bg-[#1a1d27] border border-[#2a2d3e] text-slate-300 hover:text-white hover:border-[#4f6ef7] hover:bg-[#4f6ef7]/10 transition-all text-left shadow-sm"
                  >
                    <Sparkles size={12} className="text-[#4f6ef7] shrink-0" />
                    <span>{suggestion}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {messages.map((msg, idx) => {
              const isLastAI =
                msg.role === 'assistant' &&
                idx === messages.length - 1 &&
                !isStreaming;
              return (
                <ChatBubble
                  key={idx}
                  message={msg}
                  isLast={isLastAI}
                  isStreaming={isStreaming}
                  onRegenerate={isLastAI ? handleRegenerate : null}
                />
              );
            })}

            {/* Streaming bubble */}
            {isStreaming && <StreamingBubble content={streamingContent} />}

            {/* Follow-up Suggestions Chips (GetHired Feature) */}
            {!isStreaming && suggestions && suggestions.length > 0 && (
              <div className="pt-1 pb-2">
                <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-2 pl-1">
                  <Sparkles size={12} className="text-[#4f6ef7]" />
                  <span>Suggested follow-ups:</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((s, i) => (
                    <button
                      key={i}
                      onClick={() => sendMessage(s)}
                      className="text-xs px-3 py-1.5 rounded-full border border-[#4f6ef7]/40 bg-[#1a1d27]/70 text-[#93a8ff] hover:bg-[#4f6ef7]/20 hover:border-[#4f6ef7] hover:text-white transition-all shadow-sm"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input bar */}
      <ChatInput />
    </div>
  );
}
