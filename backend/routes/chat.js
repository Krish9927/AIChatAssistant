import 'dotenv/config';
import { Router } from 'express';
import axios from 'axios';
import Conversation from '../models/Conversation.js';

const router = Router();

// ── Tone → System Instruction Map ────────────────────────
const TONE_PROMPTS = {
  professional:
    'You are a professional AI assistant. Respond in a formal, precise, and structured manner. Use clear language suitable for a business or academic context.',
  casual:
    'You are a friendly AI assistant. Respond in a relaxed, conversational, and approachable tone. Feel free to use everyday language and be warm.',
  concise:
    'You are a concise AI assistant. Respond in as few words as possible while still being accurate and helpful. Avoid any unnecessary explanation.',
};

// ── Build Gemini history format ───────────────────────────
// Gemini REST API expects: [{ role: 'user'|'model', parts: [{ text }] }]
// History must start with a user turn
function buildGeminiHistory(messages) {
  const formatted = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  // Strip leading model turns — Gemini requires history to start with user
  while (formatted.length && formatted[0].role === 'model') {
    formatted.shift();
  }

  return formatted;
}

// ── Call Gemini REST API directly (no SDK) ────────────────
// Same approach used by GetHired project
async function callGemini(systemPrompt, history, message) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');

  const contents = [
    ...history,
    { role: 'user', parts: [{ text: message }] },
  ];

  const { data } = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.7, maxOutputTokens: 1000 },
    },
    {
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      timeout: 30000,
    }
  );

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty response from Gemini');
  return text;
}

// ── Generate short title via Gemini ───────────────────────
async function generateTitle(message) {
  try {
    const title = await callGemini(
      'Generate a short, descriptive title (max 6 words) for a conversation. Return only the title, no punctuation.',
      [],
      message
    );
    return title.trim() || 'New Conversation';
  } catch {
    return message.slice(0, 40) || 'New Conversation';
  }
}

// ── POST /api/chat/stream ─────────────────────────────────
// Despite the route name we now use SSE with a single Gemini call
// (generateContent, not streamGenerateContent) for reliability
router.post('/stream', async (req, res) => {
  const { conversationId, message, tone = 'professional' } = req.body;

  if (!message?.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  // Load or create conversation BEFORE opening SSE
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
  conversation.messages.push({ role: 'user', content: message });

  const history = buildGeminiHistory(conversation.messages.slice(0, -1));
  const systemPrompt = TONE_PROMPTS[tone] || TONE_PROMPTS.professional;

  // ── SSE Headers ───────────────────────────────────────
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  console.log(`📤 Calling Gemini model: ${process.env.GEMINI_MODEL || 'gemini-2.5-flash'}`);

  let fullResponse = '';

  try {
    fullResponse = await callGemini(systemPrompt, history, message);

    // Stream the response word by word for the typing effect
    const words = fullResponse.split(' ');
    for (const word of words) {
      const delta = word + ' ';
      res.write(`data: ${JSON.stringify({ delta })}\n\n`);
    }
  } catch (err) {
    const apiError = err.response?.data?.error?.message || err.message;
    console.error('Gemini error:', apiError);
    res.write(`data: ${JSON.stringify({ error: apiError })}\n\n`);
    res.end();
    return;
  }

  // ── Persist to MongoDB ────────────────────────────────
  try {
    conversation.messages.push({ role: 'assistant', content: fullResponse });

    // Auto-title on first message
    if (conversation.messages.filter((m) => m.role === 'user').length === 1) {
      conversation.title = await generateTitle(message);
    }

    await conversation.save();
    console.log('✅ Conversation saved:', conversation._id);

    res.write(
      `data: ${JSON.stringify({
        done: true,
        conversationId: conversation._id,
        title: conversation.title,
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
  if (conversation.messages.at(-1)?.role === 'assistant') {
    conversation.messages.pop();
  }

  const lastUserMsg =
    [...conversation.messages].reverse().find((m) => m.role === 'user')?.content || '';

  const history = buildGeminiHistory(conversation.messages.slice(0, -1));
  const systemPrompt = TONE_PROMPTS[tone] || TONE_PROMPTS.professional;

  // SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let fullResponse = '';

  try {
    fullResponse = await callGemini(systemPrompt, history, lastUserMsg);

    const words = fullResponse.split(' ');
    for (const word of words) {
      res.write(`data: ${JSON.stringify({ delta: word + ' ' })}\n\n`);
    }
  } catch (err) {
    const apiError = err.response?.data?.error?.message || err.message;
    console.error('Regenerate error:', apiError);
    res.write(`data: ${JSON.stringify({ error: apiError })}\n\n`);
    res.end();
    return;
  }

  try {
    conversation.messages.push({ role: 'assistant', content: fullResponse });
    await conversation.save();
    console.log('✅ Regenerated & saved:', conversation._id);

    res.write(
      `data: ${JSON.stringify({ done: true, conversationId: conversation._id })}\n\n`
    );
  } catch (err) {
    console.error('❌ Save error:', err);
    res.write(`data: ${JSON.stringify({ error: 'Failed to save.' })}\n\n`);
  }

  res.end();
});

export default router;
