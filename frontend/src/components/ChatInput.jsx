import React, { useState, useRef } from 'react';
import { useChat } from '../context/ChatContext.jsx';
import { Send, Square } from 'lucide-react';

export default function ChatInput() {
  const [input, setInput] = useState('');
  const textareaRef = useRef(null);

  const { isStreaming, sendMessage } = useChat();

  const handleSend = () => {
    const text = input.trim();
    if (!text || isStreaming) return;

    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    sendMessage(text);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Auto-resize textarea
  const handleChange = (e) => {
    setInput(e.target.value);
    const ta = textareaRef.current;
    if (ta) {
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
    }
  };

  return (
    <div className="shrink-0 px-4 pb-5 pt-3 border-t border-[#2a2d3e]">
      <div className="flex items-end gap-3 bg-[#1a1d27] border border-[#2a2d3e] rounded-2xl px-4 py-3 focus-within:border-[#4f6ef7] transition-colors">
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          placeholder="Message AI… (Shift+Enter for new line)"
          disabled={isStreaming}
          className="flex-1 bg-transparent text-sm text-slate-200 placeholder-slate-500 resize-none outline-none leading-relaxed disabled:opacity-50"
          style={{ minHeight: '24px', maxHeight: '160px' }}
        />

        <button
          onClick={handleSend}
          disabled={!input.trim() || isStreaming}
          className="shrink-0 w-8 h-8 rounded-xl bg-[#4f6ef7] hover:bg-[#3b55e6] disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors"
          title="Send"
        >
          {isStreaming
            ? <Square size={14} className="text-white" fill="currentColor" />
            : <Send size={14} className="text-white" />
          }
        </button>
      </div>
      <p className="text-[10px] text-slate-600 mt-2 text-center">
        AI can make mistakes. Verify important information.
      </p>
    </div>
  );
}
