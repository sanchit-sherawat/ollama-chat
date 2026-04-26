import express from "express";
import fetch from "node-fetch";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { DatabaseSync } from "node:sqlite";

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OLLAMA_BASE_URL = "http://localhost:11434";
const DEFAULT_MODEL = "llama3";
const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "chat.db");

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    system_prompt TEXT NOT NULL,
    model TEXT NOT NULL,
    messages_json TEXT NOT NULL
  )
`);

const listConversationsStmt = db.prepare(`
  SELECT id, title, created_at, updated_at, system_prompt, model, messages_json
  FROM conversations
  ORDER BY datetime(updated_at) DESC, updated_at DESC
`);

const getConversationStmt = db.prepare(`
  SELECT id, title, created_at, updated_at, system_prompt, model, messages_json
  FROM conversations
  WHERE id = ?
`);

const upsertConversationStmt = db.prepare(`
  INSERT INTO conversations (id, title, created_at, updated_at, system_prompt, model, messages_json)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    title = excluded.title,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at,
    system_prompt = excluded.system_prompt,
    model = excluded.model,
    messages_json = excluded.messages_json
`);

const deleteConversationStmt = db.prepare(`
  DELETE FROM conversations
  WHERE id = ?
`);

function buildConversation(body = {}) {
  const { message, messages = [], systemPrompt = "" } = body;

  const normalizedMessages = Array.isArray(messages)
    ? messages
        .filter((entry) => entry && typeof entry.content === "string" && typeof entry.role === "string")
        .map((entry) => ({
          role: entry.role,
          content: entry.content
        }))
    : [];

  const latestMessage =
    typeof message === "string" && message.trim()
      ? { role: "user", content: message.trim() }
      : null;

  return [
    ...(systemPrompt.trim() ? [{ role: "system", content: systemPrompt.trim() }] : []),
    ...normalizedMessages,
    ...(latestMessage ? [latestMessage] : [])
  ];
}

function normalizeConversation(payload = {}) {
  const now = new Date().toISOString();
  const messages = Array.isArray(payload.messages)
    ? payload.messages
        .filter((entry) => entry && typeof entry.role === "string" && typeof entry.content === "string")
        .map((entry) => ({
          role: entry.role,
          content: entry.content
        }))
    : [];

  return {
    id: typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : `${Date.now()}`,
    title:
      typeof payload.title === "string" && payload.title.trim() ? payload.title.trim() : "New conversation",
    createdAt:
      typeof payload.createdAt === "string" && payload.createdAt.trim() ? payload.createdAt : now,
    updatedAt:
      typeof payload.updatedAt === "string" && payload.updatedAt.trim() ? payload.updatedAt : now,
    systemPrompt: typeof payload.systemPrompt === "string" ? payload.systemPrompt : "",
    model:
      typeof payload.model === "string" && payload.model.trim() ? payload.model.trim() : DEFAULT_MODEL,
    messages
  };
}

function serializeConversation(conversation) {
  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    systemPrompt: conversation.systemPrompt,
    model: conversation.model,
    messages: conversation.messages
  };
}

function hydrateConversation(row) {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    systemPrompt: row.system_prompt,
    model: row.model,
    messages: JSON.parse(row.messages_json)
  };
}

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/models", async (_req, res) => {
  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`);
    if (!response.ok) {
      throw new Error(`Ollama returned ${response.status}`);
    }

    const data = await response.json();
    const models = (data.models ?? []).map((model) => ({
      name: model.name,
      size: model.size,
      modifiedAt: model.modified_at
    }));

    res.json({
      models,
      defaultModel: models[0]?.name ?? DEFAULT_MODEL
    });
  } catch (error) {
    res.status(502).json({
      error: "Unable to load models from Ollama.",
      details: error.message
    });
  }
});

app.get("/api/conversations", (_req, res) => {
  const rows = listConversationsStmt.all();
  res.json({
    conversations: rows.map(hydrateConversation)
  });
});

app.get("/api/conversations/:id", (req, res) => {
  const row = getConversationStmt.get(req.params.id);
  if (!row) {
    return res.status(404).json({ error: "Conversation not found." });
  }

  res.json({
    conversation: hydrateConversation(row)
  });
});

app.post("/api/conversations", (req, res) => {
  const conversation = normalizeConversation(req.body);
  upsertConversationStmt.run(
    conversation.id,
    conversation.title,
    conversation.createdAt,
    conversation.updatedAt,
    conversation.systemPrompt,
    conversation.model,
    JSON.stringify(conversation.messages)
  );

  res.status(201).json({
    conversation: serializeConversation(conversation)
  });
});

app.put("/api/conversations/:id", (req, res) => {
  const conversation = normalizeConversation({
    ...req.body,
    id: req.params.id
  });

  upsertConversationStmt.run(
    conversation.id,
    conversation.title,
    conversation.createdAt,
    conversation.updatedAt,
    conversation.systemPrompt,
    conversation.model,
    JSON.stringify(conversation.messages)
  );

  res.json({
    conversation: serializeConversation(conversation)
  });
});

app.delete("/api/conversations/:id", (req, res) => {
  deleteConversationStmt.run(req.params.id);
  res.status(204).end();
});

app.post("/api/chat", async (req, res) => {
  const { model = DEFAULT_MODEL } = req.body ?? {};
  const conversation = buildConversation(req.body);

  if (!conversation.length) {
    return res.status(400).json({ error: "A message or messages array is required." });
  }

  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: conversation,
        stream: false
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Ollama returned ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    res.json({
      model,
      message: data.message?.content ?? "",
      raw: data
    });
  } catch (error) {
    res.status(502).json({
      error: "Unable to get a response from Ollama.",
      details: error.message
    });
  }
});

app.post("/api/chat/stream", async (req, res) => {
  const { model = DEFAULT_MODEL } = req.body ?? {};
  const conversation = buildConversation(req.body);

  if (!conversation.length) {
    return res.status(400).json({ error: "A message or messages array is required." });
  }

  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: conversation,
        stream: true
      })
    });

    if (!response.ok || !response.body) {
      const errorText = await response.text();
      throw new Error(`Ollama returned ${response.status}: ${errorText}`);
    }

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    let buffered = "";

    response.body.on("data", (chunk) => {
      buffered += chunk.toString("utf8");
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.trim()) {
          continue;
        }

        try {
          const parsed = JSON.parse(line);
          const content = parsed.message?.content ?? "";
          if (content) {
            res.write(content);
          }
          if (parsed.done) {
            res.end();
          }
        } catch {
          res.write("");
        }
      }
    });

    response.body.on("end", () => {
      if (buffered.trim()) {
        try {
          const parsed = JSON.parse(buffered);
          const content = parsed.message?.content ?? "";
          if (content) {
            res.write(content);
          }
        } catch {
          // Ignore incomplete trailing chunk.
        }
      }
      res.end();
    });

    response.body.on("error", (error) => {
      if (!res.headersSent) {
        res.status(502).json({
          error: "Streaming from Ollama failed.",
          details: error.message
        });
        return;
      }
      res.end();
    });
  } catch (error) {
    res.status(502).json({
      error: "Unable to stream a response from Ollama.",
      details: error.message
    });
  }
});

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = 5001;
app.listen(PORT, () => {
  console.log(`Chat app running at http://localhost:${PORT}`);
});
