import 'dotenv/config';
import { Router } from 'express';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Conversation from '../models/Conversation.js';

const router = Router();

function getGenAI() {
  const key = process.env.GEMINI_API_KEY?.trim();
  return new GoogleGenerativeAI(key);
}

function getModelName() {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
}

// ── Tone → System Instruction Map ────────────────────────
const TONE_PROMPTS = {
  professional:
    'You are a professional AI assistant. Respond in a formal, precise, and structured manner. Use clear language suitable for a business or academic context.',
  casual:
    'You are a friendly AI assistant. Respond in a relaxed, conversational, and approachable tone. Feel free to use everyday language and be warm.',
  concise:
    'You are a concise AI assistant. Respond in as few words as possible while still being accurate and helpful. Avoid any unnecessary explanation.',
};

const SUGGESTION_PROMPT = `
At the end of every response, on a new line, add exactly 3 short follow-up questions the user might ask next, in this format:
SUGGESTIONS: question1 | question2 | question3`;

function buildSystemPrompt(tone = 'professional') {
  const base = TONE_PROMPTS[tone] || TONE_PROMPTS.professional;
  return `${base}\n${SUGGESTION_PROMPT}`;
}

// ── Parse suggestions from AI response (GetHired feature) ──
function parseAIResponse(text = '') {
  const suggestionsMatch = text.match(/SUGGESTIONS:\s*(.+)$/im);
  let reply = text;
  let suggestions = [];

  if (suggestionsMatch) {
    reply = text.replace(/SUGGESTIONS:\s*.+$/im, '').trim();
    suggestions = suggestionsMatch[1]
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
  }

  if (!suggestions.length) {
    suggestions = [
      'Tell me more about this',
      'Can you give an example?',
      'Summarize key takeaways',
    ];
  }

  return { reply, suggestions };
}

// ── Build Gemini chat history from stored messages ────────
// Gemini requires turns to alternate user/model and start with user turn
function buildGeminiHistory(messages = []) {
  const formatted = messages
    .filter((m) => m && m.content && m.content.trim())
    .map((m) => ({
      role: m.role === 'assistant' || m.role === 'bot' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  // Discard any leading model turns so history always starts with user
  while (formatted.length && formatted[0].role === 'model') {
    formatted.shift();
  }

  return formatted;
}

// ── Fallback response helper when AI fails or hits quota ──
function getFallbackResponse(message, error) {
  const errStr = error?.message || '';
  if (errStr.includes('quota') || errStr.includes('Quota') || errStr.includes('429')) {
    return {
      reply: 'The AI service has reached its usage limit for now. Please wait a moment before trying again.',
      suggestions: [
        'How does this work?',
        'Can you summarize the chat?',
        'Try again',
      ],
      usedAI: false,
    };
  }

  return {
    reply: `I received your message: "${message}". The AI service is currently busy or reconnecting. Please try again shortly.`,
    suggestions: [
      'Tell me more',
      'Give an example',
      'Try again',
    ],
    usedAI: false,
  };
}

// ── Retry wrapper for Gemini stream ───────────────────────
async function sendWithRetry(chat, message, maxRetries = 3) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await chat.sendMessageStream(message);
    } catch (err) {
      const isRetryable =
        err?.status === 503 ||
        err?.message?.includes('503') ||
        err?.message?.includes('high demand') ||
        err?.message?.includes('ECONNRESET');

      if (isRetryable && attempt < maxRetries) {
        const wait = attempt * 1500;
        console.warn(`⚠️ Gemini busy on attempt ${attempt}, retrying in ${wait}ms…`);
        await new Promise((r) => setTimeout(r, wait));
      } else {
        throw err;
      }
    }
  }
}

// ── GET /api/chat/welcome (GetHired feature) ───────────────
router.get('/welcome', (_req, res) => {
  res.json({
    success: true,
    reply: "Hello! I'm your AI Chat Assistant. How can I help you today?",
    suggestions: [
      'Explain a complex topic in simple terms',
      'Help me write and debug code',
      'Draft a professional email',
    ],
    isAI: true,
  });
});

// ── POST /api/chat/stream ─────────────────────────────────
router.post('/stream', async (req, res) => {
  const { conversationId, message, tone = 'professional' } = req.body;

  if (!message || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.error('❌ GEMINI_API_KEY is not set in .env');
    return res.status(500).json({ error: 'Server misconfiguration: GEMINI_API_KEY missing.' });
  }

  // Load or create conversation before streaming
  let conversation;
  try {
    if (conversationId) {
      conversation = await Conversation.findById(conversationId);
    }
    if (!conversation) {
      conversation = new Conversation({ tone });
    }
  } catch (err) {
    console.error('DB load error:', err);
    return res.status(500).json({ error: 'Failed to load conversation.' });
  }

  conversation.tone = tone;
  conversation.messages.push({ role: 'user', content: message.trim() });

  const history = buildGeminiHistory(conversation.messages.slice(0, -1));
  const systemPrompt = buildSystemPrompt(tone);
  const modelName = getModelName();

  console.log(`📤 Sending to Gemini model: ${modelName} (history length: ${history.length})`);

  // SSE Headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let fullResponse = '';
  let inSuggestions = false;

  try {
    const genAI = getGenAI();
    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: systemPrompt,
    });
    const chat = model.startChat({ history });

    const result = await sendWithRetry(chat, message.trim());

    for await (const chunk of result.stream) {
      const delta = chunk.text();
      if (!delta) continue;
      fullResponse += delta;

      // Filter out raw SUGGESTIONS: line from stream so UI renders cleanly
      if (inSuggestions) {
        // already reached suggestions section
      } else if (delta.includes('SUGGESTIONS:')) {
        inSuggestions = true;
        const prefix = delta.split('SUGGESTIONS:')[0].replace(/\n+$/, '');
        if (prefix) {
          res.write(`data: ${JSON.stringify({ delta: prefix })}\n\n`);
        }
      } else {
        res.write(`data: ${JSON.stringify({ delta })}\n\n`);
      }
    }
  } catch (err) {
    console.error('Gemini stream error:', err.message);

    // Use graceful GetHired fallback if stream failed before or mid-way
    const fallback = getFallbackResponse(message, err);
    fullResponse = fallback.reply;

    res.write(`data: ${JSON.stringify({ delta: `\n\n${fallback.reply}` })}\n\n`);
    res.write(
      `data: ${JSON.stringify({
        done: true,
        conversationId: conversation._id,
        title: conversation.title || 'New Conversation',
        suggestions: fallback.suggestions,
        cleanReply: fallback.reply,
        isAI: false,
      })}\n\n`
    );

    try {
      conversation.messages.push({ role: 'assistant', content: fallback.reply });
      await conversation.save();
    } catch (saveErr) {
      console.error('Fallback save error:', saveErr.message);
    }

    res.end();
    return;
  }

  // ── Parse Clean Reply & Suggestions ──────────────────────
  const { reply: cleanReply, suggestions } = parseAIResponse(fullResponse);

  // ── Persist to MongoDB ───────────────────────────────────
  try {
    conversation.messages.push({ role: 'assistant', content: cleanReply });

    // Auto-title on first user message
    if (conversation.messages.filter((m) => m.role === 'user').length === 1) {
      try {
        const genAI = getGenAI();
        const titleModel = genAI.getGenerativeModel({ model: modelName });
        const titleResult = await titleModel.generateContent(
          `Generate a short, descriptive title (max 6 words) for a conversation starting with this user message. Return only the title text, no quotes or punctuation:\n\n${message}`
        );
        conversation.title = titleResult.response.text().trim().replace(/["']/g, '') || 'New Conversation';
      } catch (titleErr) {
        console.warn('Title generation failed, using fallback:', titleErr.message);
        conversation.title = message.slice(0, 40).trim() || 'New Conversation';
      }
    }

    await conversation.save();
    console.log('✅ Conversation saved:', conversation._id);

    res.write(
      `data: ${JSON.stringify({
        done: true,
        conversationId: conversation._id,
        title: conversation.title,
        suggestions,
        cleanReply,
        isAI: true,
      })}\n\n`
    );
  } catch (err) {
    console.error('❌ Save error:', err);
    res.write(`data: ${JSON.stringify({ error: 'Failed to save conversation.' })}\n\n`);
  }

  res.end();
});

// ── POST /api/chat/regenerate ─────────────────────────────
router.post('/regenerate', async (req, res) => {
  const { conversationId, tone = 'professional' } = req.body;

  if (!conversationId) {
    return res.status(400).json({ error: 'conversationId is required.' });
  }

  if (!process.env.GEMINI_API_KEY?.trim()) {
    return res.status(500).json({ error: 'Server misconfiguration: GEMINI_API_KEY missing.' });
  }

  let conversation;
  try {
    conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load conversation.' });
  }

  // Remove last assistant message to regenerate
  const lastMsg = conversation.messages[conversation.messages.length - 1];
  if (lastMsg?.role === 'assistant') {
    conversation.messages.pop();
  }

  const lastUserMsg =
    [...conversation.messages].reverse().find((m) => m.role === 'user')?.content || '';

  const history = buildGeminiHistory(conversation.messages.slice(0, -1));
  const systemPrompt = buildSystemPrompt(tone);
  const modelName = getModelName();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let fullResponse = '';
  let inSuggestions = false;

  try {
    const genAI = getGenAI();
    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: systemPrompt,
    });
    const chat = model.startChat({ history });

    const result = await sendWithRetry(chat, lastUserMsg);

    for await (const chunk of result.stream) {
      const delta = chunk.text();
      if (!delta) continue;
      fullResponse += delta;

      if (inSuggestions) {
        // skip suggestions part
      } else if (delta.includes('SUGGESTIONS:')) {
        inSuggestions = true;
        const prefix = delta.split('SUGGESTIONS:')[0].replace(/\n+$/, '');
        if (prefix) {
          res.write(`data: ${JSON.stringify({ delta: prefix })}\n\n`);
        }
      } else {
        res.write(`data: ${JSON.stringify({ delta })}\n\n`);
      }
    }
  } catch (err) {
    console.error('Regenerate stream error:', err.message);
    const fallback = getFallbackResponse(lastUserMsg, err);
    fullResponse = fallback.reply;

    res.write(`data: ${JSON.stringify({ delta: `\n\n${fallback.reply}` })}\n\n`);
    res.write(
      `data: ${JSON.stringify({
        done: true,
        conversationId: conversation._id,
        suggestions: fallback.suggestions,
        cleanReply: fallback.reply,
        isAI: false,
      })}\n\n`
    );

    try {
      conversation.messages.push({ role: 'assistant', content: fallback.reply });
      await conversation.save();
    } catch (saveErr) {
      console.error('Regenerate fallback save error:', saveErr.message);
    }

    res.end();
    return;
  }

  const { reply: cleanReply, suggestions } = parseAIResponse(fullResponse);

  try {
    conversation.messages.push({ role: 'assistant', content: cleanReply });
    await conversation.save();
    console.log('✅ Regenerated conversation saved:', conversation._id);

    res.write(
      `data: ${JSON.stringify({
        done: true,
        conversationId: conversation._id,
        suggestions,
        cleanReply,
        isAI: true,
      })}\n\n`
    );
  } catch (err) {
    console.error('❌ Save error:', err);
    res.write(`data: ${JSON.stringify({ error: 'Failed to save regenerated response.' })}\n\n`);
  }

  res.end();
});

// ── POST /api/chat/message (Non-streaming GetHired compatible endpoint) ──
router.post('/message', async (req, res) => {
  try {
    const { message, conversationId, tone = 'professional', history = [] } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Message required' });
    }

    const genAI = getGenAI();
    const modelName = getModelName();
    const systemPrompt = buildSystemPrompt(tone);

    let geminiHistory = [];
    let conversation;

    if (conversationId) {
      conversation = await Conversation.findById(conversationId);
      if (conversation) {
        geminiHistory = buildGeminiHistory(conversation.messages);
      }
    } else if (Array.isArray(history) && history.length > 0) {
      geminiHistory = buildGeminiHistory(history);
    }

    if (!conversation) {
      conversation = new Conversation({ tone });
    }

    conversation.tone = tone;
    conversation.messages.push({ role: 'user', content: message.trim() });

    let rawText = '';
    let isAI = true;

    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        systemInstruction: systemPrompt,
      });
      const chat = model.startChat({ history: geminiHistory });
      const result = await chat.sendMessage(message.trim());
      rawText = result.response.text();
    } catch (err) {
      console.error('Chat message API error:', err.message);
      const fallback = getFallbackResponse(message, err);
      rawText = fallback.reply;
      isAI = false;
    }

    const { reply, suggestions } = parseAIResponse(rawText);

    conversation.messages.push({ role: 'assistant', content: reply });
    if (conversation.messages.filter((m) => m.role === 'user').length === 1) {
      conversation.title = message.slice(0, 40).trim() || 'New Conversation';
    }
    await conversation.save();

    res.json({
      success: true,
      reply,
      suggestions,
      isAI,
      conversationId: conversation._id,
      title: conversation.title,
    });
  } catch (error) {
    console.error('Chat message error:', error.message);
    res.status(500).json({
      success: false,
      error: 'Something went wrong. Please try again.',
    });
  }
});

export default router;
