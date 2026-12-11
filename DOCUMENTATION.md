# AI Chat Assistant — Full Project Documentation

> A complete record of what this project is, how it works, every problem encountered during setup, and exactly how each one was solved.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Tech Stack](#2-tech-stack)
3. [Project Structure](#3-project-structure)
4. [How the App Works](#4-how-the-app-works)
5. [Environment Variables](#5-environment-variables)
6. [API Reference](#6-api-reference)
7. [Database Schema](#7-database-schema)
8. [Setup Guide](#8-setup-guide)
9. [Problems Encountered & How They Were Solved](#9-problems-encountered--how-they-were-solved)

---

## 1. Project Overview

AI Chat Assistant is a full-stack web application that lets users have streaming conversations with an AI model. It supports:

- **Real-time streaming** — AI replies appear word-by-word as they are generated, using Server-Sent Events (SSE)
- **Conversation history** — Every chat thread is saved to MongoDB and shown in a sidebar
- **Tone customization** — Users can switch between Professional, Casual, and Concise response styles
- **Copy & Regenerate** — Any AI response can be copied to clipboard or regenerated with one click
- **Auto-titling** — The first message in a new conversation is used to automatically generate a short title

The project was originally built with OpenAI (`gpt-4o-mini`) and was later migrated to Google Gemini (`gemini-2.5-flash-preview-05-20`).

---

## 2. Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | React 18 + Vite | UI framework and dev server |
| Styling | Tailwind CSS | Utility-first CSS |
| State Management | React Context API | Global chat state across components |
| Backend | Node.js + Express | REST API server |
| Module System | ESM (`"type": "module"`) | Native ES modules in Node |
| AI Provider | Google Gemini API | Chat completions and title generation |
| Database | MongoDB Atlas + Mongoose | Persistent conversation storage |
| Streaming | Server-Sent Events (SSE) | Token-by-token AI response delivery |
| Dev Tool | nodemon | Auto-restarts backend on file changes |

---

## 3. Project Structure

```
AIChatAssistant/
│
├── backend/
│   ├── models/
│   │   └── Conversation.js       # Mongoose schema
│   ├── routes/
│   │   ├── chat.js               # /api/chat/stream and /api/chat/regenerate
│   │   └── conversations.js      # CRUD for conversation history
│   ├── server.js                 # Express app entry point
│   ├── package.json              # Backend dependencies
│   ├── .env                      # Secret config (not in Git)
│   └── .env.example              # Safe template to share
│
├── frontend/
│   ├── src/
│   │   ├── api/
│   │   │   ├── chat.js           # SSE stream reader functions
│   │   │   └── conversations.js  # HTTP helpers for sidebar data
│   │   ├── components/
│   │   │   ├── Sidebar.jsx       # Conversation list + New Chat button
│   │   │   ├── ChatWindow.jsx    # Message list area
│   │   │   ├── ChatBubble.jsx    # Single user/AI message bubble
│   │   │   ├── StreamingBubble.jsx # Live typing bubble during stream
│   │   │   ├── ChatInput.jsx     # Text input + send button
│   │   │   └── ToneToggle.jsx    # Professional / Casual / Concise switcher
│   │   ├── context/
│   │   │   └── ChatContext.jsx   # All global state and actions
│   │   ├── App.jsx               # Root layout (Sidebar + ChatWindow)
│   │   ├── main.jsx              # React DOM entry
│   │   └── index.css             # Tailwind directives
│   ├── vite.config.js            # Vite + /api proxy config
│   ├── tailwind.config.js
│   └── package.json
│
├── DOCUMENTATION.md              # This file
└── README.md                     # Quick-start guide
```

---

## 4. How the App Works

### Frontend Flow

1. The user opens the app at `http://localhost:5173`
2. `App.jsx` renders a `ChatProvider` wrapping a `Sidebar` and `ChatWindow`
3. `ChatContext.jsx` holds all global state: active conversation ID, message list, streaming content, tone, and sidebar list
4. When the user types a message and hits Send:
   - The message is added to state immediately (optimistic update)
   - `streamMessage()` in `src/api/chat.js` opens a `fetch` to `POST /api/chat/stream`
   - The response is read as a stream, one SSE chunk at a time
   - Each `delta` token is appended to `streamingContent` in context
   - `StreamingBubble.jsx` renders the growing text live with a blinking cursor
   - When the `done` event arrives, the full content is committed as a proper message

### Backend Flow

1. Express receives `POST /api/chat/stream`
2. It loads or creates a `Conversation` document in MongoDB
3. It builds the full message history and passes it to Gemini via `startChat()` + `sendMessageStream()`
4. As Gemini streams tokens back, the server forwards each one to the browser as an SSE `data:` event
5. After the stream ends, it saves the assistant reply to the database
6. If this is the first message in a new conversation, it makes a second Gemini call to generate a short title
7. It sends a final `done` SSE event containing the `conversationId` and `title`

### Tone System

The tone setting is sent with every message and maps to a system instruction string:

| Tone | System Instruction |
|---|---|
| `professional` | Formal, precise, structured — suitable for business or academic contexts |
| `casual` | Relaxed, conversational, warm everyday language |
| `concise` | Fewest words possible while remaining accurate |

The tone is stored per conversation in MongoDB so it is restored when you reopen a chat.

### SSE Format

Every event sent from the server looks like:

```
data: {"delta":"Hello"}\n\n       ← one token
data: {"delta":" world"}\n\n      ← next token
data: {"done":true,"conversationId":"...","title":"..."}\n\n   ← final event
data: {"error":"some message"}\n\n  ← only on failure
```

---

## 5. Environment Variables

File location: `backend/.env`

```env
# ── Gemini ──────────────────────────────────────────────
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash-preview-05-20

# ── MongoDB ─────────────────────────────────────────────
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/<database>

# ── Server ──────────────────────────────────────────────
PORT=5001
CLIENT_URL=http://localhost:5173
```

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | ✅ | Google AI Studio API key |
| `GEMINI_MODEL` | ✅ | Gemini model name. Use `gemini-2.5-flash-preview-05-20` |
| `MONGO_URI` | ✅ | Full MongoDB Atlas connection string including database name |
| `PORT` | ✅ | Port the Express server listens on |
| `CLIENT_URL` | ✅ | Frontend URL allowed by CORS |

> **Never commit `.env` to Git.** It is already listed in `.gitignore`.

---

## 6. API Reference

### Chat Endpoints

#### `POST /api/chat/stream`
Streams an AI response for a new or existing conversation.

**Request body:**
```json
{
  "conversationId": "optional — omit for a new conversation",
  "message": "What is machine learning?",
  "tone": "professional"
}
```

**Response:** SSE stream (see SSE format above)

---

#### `POST /api/chat/regenerate`
Removes the last AI response and generates a new one.

**Request body:**
```json
{
  "conversationId": "64f1a2b3...",
  "tone": "casual"
}
```

**Response:** SSE stream

---

### Conversation Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/conversations` | List all conversations for the sidebar (id, title, tone, updatedAt) |
| `GET` | `/api/conversations/:id` | Get a full conversation including all messages |
| `DELETE` | `/api/conversations/:id` | Delete a conversation permanently |
| `PATCH` | `/api/conversations/:id/title` | Rename a conversation title |

#### `GET /api/health`
Returns `{ "status": "ok", "timestamp": "..." }` — useful to verify the server is running.

---

## 7. Database Schema

### Conversation

```js
{
  title: String,           // Auto-generated or manually renamed. Default: "New Conversation"
  tone: String,            // "professional" | "casual" | "concise". Default: "professional"
  messages: [Message],     // Ordered array of messages
  createdAt: Date,         // Auto-set by Mongoose timestamps
  updatedAt: Date          // Auto-updated on every save
}
```

### Message (embedded in Conversation)

```js
{
  role: String,            // "user" or "assistant"
  content: String,         // The full text of the message
  timestamp: Date          // When the message was created
}
```

MongoDB collection name: `conversations` (auto-set by Mongoose from the model name).

---

## 8. Setup Guide

### Prerequisites

- Node.js 18 or higher
- A MongoDB Atlas account (free tier works)
- A Google AI Studio API key (free at [aistudio.google.com](https://aistudio.google.com/app/apikey))

---

### Step 1 — Clone and install

```bash
# Backend
cd backend
npm install

# Frontend
cd ../frontend
npm install
```

---

### Step 2 — Configure the backend

```bash
# Windows
copy .env.example .env
```

Open `.env` and fill in:

```env
GEMINI_API_KEY=your_key_from_aistudio
GEMINI_MODEL=gemini-2.5-flash-preview-05-20
MONGO_URI=mongodb+srv://username:password@cluster.mongodb.net/ai_chat_assistant
PORT=5001
CLIENT_URL=http://localhost:5173
```

---

### Step 3 — Start the backend

```bash
cd backend
npm run dev
```

You should see:
```
🚀 Server running on http://localhost:5001
✅ MongoDB connected
```

---

### Step 4 — Start the frontend

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## 9. Problems Encountered & How They Were Solved

This section documents every real error that occurred during development and the exact fix applied.

---

### Problem 1 — `Cannot find package 'dotenv'`

**Error:**
```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'dotenv'
imported from E:\AIChatbot\AIChatAssistant\backend\server.js
```

**Cause:** `npm install` had never been run in the `backend` folder. The `node_modules` directory did not exist even though `package.json` listed all dependencies.

**Fix:** Run `npm install` inside the `backend` directory:
```bash
cd backend
npm install
```

---

### Problem 2 — `querySrv ENOTFOUND` (MongoDB DNS failure)

**Error:**
```
❌ MongoDB connection error: Error: querySrv ENOTFOUND
_mongodb._tcp.cluster0.b2up1sh.mongodb.net
```

**Cause:** DNS could not resolve the MongoDB Atlas SRV record. The `.env` had the wrong cluster hostname (`cluster0.b2up1sh.mongodb.net`) — this was the placeholder from an older Atlas cluster that no longer existed.

**Fix:** Updated `MONGO_URI` in `.env` to the correct cluster hostname.

---

### Problem 3 — Switched from OpenAI to Gemini API

**Reason:** OpenAI API key was no longer valid. Switched to Google Gemini which offers a free tier.

**Changes made:**

1. `backend/package.json` — replaced `"openai"` with `"@google/generative-ai"`
2. `backend/.env` — replaced `OPENAI_API_KEY` / `OPENAI_MODEL` with `GEMINI_API_KEY` / `GEMINI_MODEL`
3. `backend/routes/chat.js` — fully rewritten:
   - `new OpenAI()` → `new GoogleGenerativeAI()`
   - `openai.chat.completions.create({ stream: true })` → `model.startChat()` + `chat.sendMessageStream()`
   - Message history format changed from `{ role, content }` to `{ role: 'user'|'model', parts: [{ text }] }`
   - System prompt moved from a message in the array to `systemInstruction` in `getGenerativeModel()`
4. `backend/server.js` — fixed `MONGODB_URI` → `MONGO_URI` to match the actual `.env` variable name

After changes: run `npm install` in `backend` to install the new package.

---

### Problem 4 — `bad auth: authentication failed` (MongoDB)

**Error:**
```
MongoServerError: bad auth : authentication failed
codeName: 'AtlasError'
```

**Cause:** The `MONGO_URI` in `.env` still had the placeholder `<db_password>` instead of the real password. Later, it was set to the username by mistake, which also failed.

**Fix:**
1. Go to [cloud.mongodb.com](https://cloud.mongodb.com) → **Database Access**
2. Click **Edit** on the user → **Edit Password** → **Autogenerate** → **Copy**
3. Click **Update User**
4. Paste the copied password into `.env`:
   ```
   MONGO_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/ai_chat_assistant
   ```

> Also add the database name (`/ai_chat_assistant`) at the end of the URI. Without it, Mongoose has no default database to write to.

---

### Problem 5 — `Cannot find package '@google/generative-ai'`

**Error:**
```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@google/generative-ai'
imported from backend\routes\chat.js
```

**Cause:** `package.json` was updated to include `@google/generative-ai` but `npm install` had not been re-run, so the package was not in `node_modules`.

**Fix:**
```bash
cd backend
npm install
```

---

### Problem 6 — Gemini 404: model not found

**Error:**
```
GoogleGenerativeAIFetchError: [404 Not Found]
models/gemini-1.5-flash is not found for API version v1beta
```

**Cause:** The installed version of `@google/generative-ai` (0.21.0) was too old and used the wrong API endpoint version. The model name `gemini-1.5-flash` was also no longer available.

**Fix:**
1. Updated `package.json` to `"@google/generative-ai": "^0.24.0"`
2. Changed `GEMINI_MODEL` in `.env` to `gemini-2.0-flash`
3. Ran `npm install @google/generative-ai@latest` to force the upgrade

---

### Problem 7 — Gemini 404: `gemini-2.0-flash` deprecated

**Error:**
```
[404 Not Found] This model models/gemini-2.0-flash is no longer available.
Please update your code to use models/gemini-3.8-flash
```

**Cause:** `gemini-2.0-flash` was deprecated. Google's error message suggested `gemini-3.8-flash` which does not actually exist.

**Fix:** Changed `GEMINI_MODEL` in `.env` to the correct current model:
```
GEMINI_MODEL=gemini-2.5-flash-preview-05-20
```

> Do not trust model names suggested in error messages — always verify at [ai.google.dev/gemini-api/docs/models](https://ai.google.dev/gemini-api/docs/models).

---

### Problem 8 — `EADDRINUSE: address already in use :::5000`

**Error:**
```
Error: listen EADDRINUSE: address already in use :::5000
```

**Cause:** A previous nodemon process (or another app) was still holding port 5000. Restarting the terminal didn't kill it.

**Fix:** Changed the port in `.env` to `5001` and updated the Vite proxy in `frontend/vite.config.js` to match:

`.env`:
```
PORT=5001
```

`frontend/vite.config.js`:
```js
proxy: {
  '/api': {
    target: 'http://localhost:5001',
    changeOrigin: true,
  },
},
```

Alternatively, find and kill the process using the old port:
```bash
# Find the PID using port 5000
netstat -ano | findstr :5000

# Kill it (replace 12345 with actual PID)
taskkill /PID 12345 /F
```

---

### Problem 9 — Gemini 503: model overloaded

**Error:**
```
[503 Service Unavailable] This model is currently experiencing high demand.
```

**Cause:** The model name in `.env` was still `gemini-3.8-flash` (a non-existent model copied from Google's misleading error message in Problem 7). The 503 was returned instead of a proper 404 in this case.

**Fix:** Confirmed and corrected `GEMINI_MODEL` in `.env` to `gemini-2.5-flash`.

---

### Problem 10 — Invalid model & quota failure resolved with GetHired configuration

**Cause:** The previous API key and `gemini-3.8-flash` returned 404/503 errors.

**Fix:**
1. Switched `.env` configuration to use the verified active API key and `gemini-2.5-flash` model from the GetHired project.
2. Updated `backend/routes/chat.js` default fallback model to `gemini-2.5-flash`.

---

### Problem 11 — Integrating GetHired Chatbot Resiliency & Features

**Enhancements ported from the GetHired project:**
1. **Dynamic Suggestion Generation & Parsing:**
   - Prompt updated with `SUGGESTIONS: q1 | q2 | q3`.
   - `parseAIResponse()` strips suggestion syntax from stored history and returns an array of 3 quick follow-up questions.
   - Frontend renders interactive suggestion chips that users can click to ask instant questions.
2. **Gemini History Formatting:**
   - Gemini API strictly requires conversation turns to begin with a `user` turn. Any leading `model` turns are automatically pruned.
3. **Graceful Fallback:**
   - If Gemini is temporarily unavailable or hits a quota, the chatbot returns a friendly fallback response rather than breaking the stream or showing blank screens.
4. **Welcome Greeting & Standard Endpoint:**
   - Added `/api/chat/welcome` endpoint for initial prompts.
   - Added `/api/chat/message` for standard JSON requests in addition to the SSE streaming endpoint.

---

*Last updated: November 2026*


---

## 10. Render Deployment Guide

The app is configured as a **single Render web service** — the Express backend serves the React frontend as static files. No separate frontend hosting needed.

### Architecture on Render

```
Render Web Service
└── Express (backend)
    ├── /api/*          → API routes (chat, conversations)
    └── /*              → Serves frontend/dist/index.html (React app)
```

### How the Build Works

Render runs from the repo root:

1. `npm install` → installs root dependencies
2. `npm run build` → runs `backend/package.json` build script which:
   - `cd ../frontend && npm install && npm run build`
   - Outputs built React app to `frontend/dist/`
3. `npm start` → starts Express which serves both API and static files

### Step-by-Step Deploy

**1. Push to GitHub**
```bash
git add .
git commit -m "Add Render deployment config"
git push origin main
```

**2. Create a new Web Service on Render**
- Go to [render.com](https://render.com) → New → Web Service
- Connect your GitHub repo
- Render auto-detects `render.yaml` — settings will be pre-filled

**3. Set Environment Variables in Render Dashboard**
Go to your service → Environment and add:

| Key | Value |
|---|---|
| `GEMINI_API_KEY` | Your key from [aistudio.google.com](https://aistudio.google.com/app/apikey) |
| `GEMINI_MODEL` | `gemini-2.5-flash` |
| `MONGO_URI` | Your full Atlas connection string |
| `CLIENT_URL` | Your Render app URL e.g. `https://ai-chat-assistant.onrender.com` |
| `NODE_ENV` | `production` |
| `PORT` | `5001` |

**4. Deploy**
Click **Deploy** — Render will install, build, and start the service. First deploy takes 3–5 minutes.

**5. After deploy**
- Update `CLIENT_URL` env var to your actual Render URL
- Redeploy once so CORS picks up the new URL

### MongoDB Atlas — Allow Render IPs

Render uses dynamic IPs, so in Atlas → Network Access either:
- Add `0.0.0.0/0` (allow all) — easiest for a personal project
- Or use a static outbound IP (Render paid plan)

### Local Development (unchanged)

```bash
# Terminal 1 — backend
cd backend
npm run dev        # runs on http://localhost:5001

# Terminal 2 — frontend
cd frontend
npm run dev        # runs on http://localhost:5173, proxies /api to :5001
```

### Free Tier Note

Render free tier spins down after 15 minutes of inactivity. The first request after spin-down takes ~30 seconds. Upgrade to a paid instance ($7/month) to keep it always on.
