const BASE = '/api/chat';

/**
 * Streams an AI response via SSE.
 * Calls onDelta(delta) for each token, onDone({ conversationId, title, fullContent, suggestions }) at end.
 * Calls onError(message) on any failure.
 * Calls onFinally() when the stream ends regardless of success or failure.
 */
export async function streamMessage({
  conversationId, message, tone,
  onDelta, onDone, onError, onFinally,
}) {
  let doneReceived = false;

  try {
    const res = await fetch(`${BASE}/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, message, tone }),
    });

    if (!res.ok) {
      let errMsg = 'Stream failed';
      try {
        const err = await res.json();
        errMsg = err.error || errMsg;
      } catch { }
      onError?.(errMsg);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullContent = '';
    let lastSuggestions = [];

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep incomplete line

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const json = JSON.parse(line.slice(6));

          if (json.error) {
            onError?.(json.error);
            return;
          }
          if (json.delta) {
            fullContent += json.delta;
            onDelta?.(json.delta);
          }
          if (json.done) {
            doneReceived = true;
            lastSuggestions = json.suggestions || [];
            onDone?.({
              conversationId: json.conversationId,
              title: json.title,
              fullContent: json.cleanReply || fullContent,
              suggestions: lastSuggestions,
              isAI: json.isAI,
            });
          }
        } catch {
          // malformed SSE line — skip
        }
      }
    }

    // Stream ended without a done event — recover gracefully
    if (!doneReceived && fullContent) {
      console.warn('Stream ended without done event, recovering with collected content');
      onDone?.({ conversationId, title: null, fullContent, suggestions: [] });
    }

  } catch (err) {
    console.error('streamMessage fetch error:', err);
    onError?.(err.message || 'Connection error');
  } finally {
    onFinally?.();
  }
}

/**
 * Regenerates the last AI response for a conversation.
 */
export async function regenerateMessage({
  conversationId, tone,
  onDelta, onDone, onError, onFinally,
}) {
  let doneReceived = false;

  try {
    const res = await fetch(`${BASE}/regenerate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, tone }),
    });

    if (!res.ok) {
      let errMsg = 'Regenerate failed';
      try {
        const err = await res.json();
        errMsg = err.error || errMsg;
      } catch { }
      onError?.(errMsg);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullContent = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const json = JSON.parse(line.slice(6));

          if (json.error) { onError?.(json.error); return; }
          if (json.delta) {
            fullContent += json.delta;
            onDelta?.(json.delta);
          }
          if (json.done) {
            doneReceived = true;
            onDone?.({
              conversationId: json.conversationId,
              fullContent: json.cleanReply || fullContent,
              suggestions: json.suggestions || [],
              isAI: json.isAI,
            });
          }
        } catch { /* skip */ }
      }
    }

    if (!doneReceived && fullContent) {
      console.warn('Regenerate stream ended without done event, recovering');
      onDone?.({ conversationId, fullContent, suggestions: [] });
    }

  } catch (err) {
    console.error('regenerateMessage fetch error:', err);
    onError?.(err.message || 'Connection error');
  } finally {
    onFinally?.();
  }
}

/**
 * Fetch welcome greeting and suggestions (GetHired feature)
 */
export async function fetchWelcome() {
  try {
    const res = await fetch(`${BASE}/welcome`);
    if (!res.ok) throw new Error('Welcome fetch failed');
    return await res.json();
  } catch (err) {
    return {
      success: true,
      reply: "Hi! How can I help you today?",
      suggestions: [
        'Explain a complex topic in simple terms',
        'Help me write and debug code',
        'Draft a professional email',
      ],
      isAI: true,
    };
  }
}
