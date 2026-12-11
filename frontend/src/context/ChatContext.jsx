import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { fetchConversations, fetchConversationById, deleteConversation } from '../api/conversations.js';
import { streamMessage, fetchWelcome } from '../api/chat.js';

const ChatContext = createContext(null);

const DEFAULT_SUGGESTIONS = [
  'Explain a complex topic in simple terms',
  'Help me write and debug code',
  'Draft a professional email',
];

export function ChatProvider({ children }) {
  // ── Sidebar list ──────────────────────────────────────
  const [conversations, setConversations]       = useState([]);
  const [loadingSidebar, setLoadingSidebar]     = useState(false);

  // ── Active chat ───────────────────────────────────────
  const [activeId, setActiveId]                 = useState(null);
  const [messages, setMessages]                 = useState([]);
  const [loadingChat, setLoadingChat]           = useState(false);

  // ── Streaming state ───────────────────────────────────
  const [streamingContent, setStreamingContent] = useState('');
  const [isStreaming, setIsStreaming]            = useState(false);

  // ── Tone Toggle ───────────────────────────────────────
  const [tone, setTone]                         = useState('professional');

  // ── Suggestions (GetHired feature) ────────────────────
  const [suggestions, setSuggestions]           = useState(DEFAULT_SUGGESTIONS);

  // Load welcome suggestions on start
  useEffect(() => {
    fetchWelcome().then((res) => {
      if (res?.suggestions?.length) {
        setSuggestions(res.suggestions);
      }
    }).catch(() => {});
  }, []);

  // ── Load sidebar list ─────────────────────────────────
  const loadConversations = useCallback(async () => {
    setLoadingSidebar(true);
    try {
      const data = await fetchConversations();
      setConversations(data);
    } finally {
      setLoadingSidebar(false);
    }
  }, []);

  // ── Open a conversation from sidebar ──────────────────
  const openConversation = useCallback(async (id) => {
    setLoadingChat(true);
    setActiveId(id);
    setStreamingContent('');
    setSuggestions([]);
    try {
      const data = await fetchConversationById(id);
      setMessages(data.messages);
      setTone(data.tone || 'professional');
    } finally {
      setLoadingChat(false);
    }
  }, []);

  // ── Start a brand-new chat ─────────────────────────────
  const newChat = useCallback(() => {
    setActiveId(null);
    setMessages([]);
    setStreamingContent('');
    setTone('professional');
    setSuggestions(DEFAULT_SUGGESTIONS);
  }, []);

  // ── Append a streamed chunk ────────────────────────────
  const appendStream = useCallback((delta) => {
    setStreamingContent((prev) => prev + delta);
  }, []);

  // ── Finalise stream → push completed message ──────────
  const finaliseStream = useCallback((fullContent, newConversationId, title, newSuggestions) => {
    setIsStreaming(false);
    setStreamingContent('');
    setMessages((prev) => [
      ...prev,
      { role: 'assistant', content: fullContent, timestamp: new Date().toISOString() },
    ]);

    if (newSuggestions && Array.isArray(newSuggestions) && newSuggestions.length > 0) {
      setSuggestions(newSuggestions);
    } else {
      setSuggestions([]);
    }

    if (newConversationId) {
      setActiveId(newConversationId);
      setConversations((prev) => {
        const exists = prev.find((c) => c._id === newConversationId);
        if (exists) {
          return prev.map((c) =>
            c._id === newConversationId ? { ...c, title, updatedAt: new Date().toISOString() } : c
          );
        }
        return [
          { _id: newConversationId, title: title || 'New Conversation', updatedAt: new Date().toISOString() },
          ...prev,
        ];
      });
    }
  }, []);

  // ── Add user message optimistically ───────────────────
  const addUserMessage = useCallback((content) => {
    setMessages((prev) => [
      ...prev,
      { role: 'user', content, timestamp: new Date().toISOString() },
    ]);
    setSuggestions([]);
  }, []);

  // ── Send Message Action (Used by ChatInput and Suggestions) ─
  const sendMessage = useCallback(async (text) => {
    const trimmed = text?.trim();
    if (!trimmed || isStreaming) return;

    addUserMessage(trimmed);
    setIsStreaming(true);

    await streamMessage({
      conversationId: activeId,
      message: trimmed,
      tone,
      onDelta: (delta) => appendStream(delta),
      onDone: ({ conversationId, title, fullContent, suggestions: returnedSuggestions }) => {
        finaliseStream(fullContent, conversationId, title, returnedSuggestions);
      },
      onError: (err) => {
        console.error('Stream error:', err);
        setIsStreaming(false);
      },
      onFinally: () => {
        setIsStreaming(false);
      },
    });
  }, [activeId, isStreaming, tone, addUserMessage, appendStream, finaliseStream]);

  // ── Delete conversation ────────────────────────────────
  const removeConversation = useCallback(async (id) => {
    await deleteConversation(id);
    setConversations((prev) => prev.filter((c) => c._id !== id));
    if (activeId === id) newChat();
  }, [activeId, newChat]);

  // ── Update title in sidebar after auto-name ───────────
  const updateConversationTitle = useCallback((id, title) => {
    setConversations((prev) =>
      prev.map((c) => (c._id === id ? { ...c, title } : c))
    );
  }, []);

  return (
    <ChatContext.Provider
      value={{
        conversations, loadingSidebar, loadConversations,
        activeId, messages, loadingChat,
        openConversation, newChat,
        streamingContent, isStreaming, setIsStreaming,
        appendStream, finaliseStream, addUserMessage,
        tone, setTone,
        suggestions, setSuggestions,
        sendMessage,
        removeConversation, updateConversationTitle,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export const useChat = () => useContext(ChatContext);
