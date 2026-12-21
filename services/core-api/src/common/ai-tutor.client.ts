// services/core-api/src/common/ai-tutor.client.ts
const AI_TUTOR_URL = process.env["AI_TUTOR_URL"] ?? "http://127.0.0.1:8000";

export type TutorMode =
  | "SOCRATIC"
  | "FEYNMAN_TEACH_BACK"
  | "ACTIVE_RECALL"
  | "EXAM_DRILL";

export interface IngestRequest {
  source_id: string;
  space_id: string;
  owner_id: string;
  topic_id?: string | null;
  raw_text?: string;
}

export interface ChatTurnRequest {
  space_id: string;
  owner_id: string;
  session_id?: string | null;
  topic_id?: string | null;
  mode: TutorMode;
  message: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  top_k?: number;
}

export interface ChatCitation {
  index: number;
  chunk_id: string;
  source_id: string;
  similarity: number;
  metadata: Record<string, unknown>;
}

export interface ChatTurnResponse {
  session_id: string | null;
  mode: TutorMode;
  reply: string;
  citations: ChatCitation[];
}

export interface SummarizeRequest {
  space_id: string;
  owner_id: string;
  session_id?: string | null;
  messages?: Array<{ role: "user" | "assistant"; content: string }>;
}

export interface SummarizeResponse {
  session_id: string | null;
  summary: string;
  message_count: number;
}

async function postJson<TReq, TRes>(path: string, body: TReq): Promise<TRes> {
  const res = await fetch(`${AI_TUTOR_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`ai-tutor ${path} failed (${res.status}): ${detail}`);
  }

  return (await res.json()) as TRes;
}

export const aiTutorClient = {
  ingest: (payload: IngestRequest) =>
    postJson<IngestRequest, Record<string, unknown>>("/v1/ingest", payload),

  chat: (payload: ChatTurnRequest) =>
    postJson<ChatTurnRequest, ChatTurnResponse>("/v1/chat", payload),

  summarize: (payload: SummarizeRequest) =>
    postJson<SummarizeRequest, SummarizeResponse>("/v1/summarize", payload),
};
