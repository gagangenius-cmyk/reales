"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { errMsg, postJson } from "@/lib/client";
import { useAiAvailable } from "@/components/ai";

const REASONS: Record<string, string> = {
  no_consent: "This person has not consented to this kind of message.",
  no_destination: "There is no address for this channel.",
  contact_archived: "This contact is archived.",
};

export function ReplyForm({ contactId, channel, conversationId }: { contactId: string; channel: string; conversationId?: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const aiOn = useAiAvailable();
  /** AI draft of the next reply, put in the box for the agent to edit; nothing is sent. */
  async function suggest() {
    setError(null); setThinking(true);
    const r = await postJson(`/api/v1/conversations/${conversationId}/suggest-reply`);
    setThinking(false);
    if (!r.ok) return setError(errMsg(r));
    setBody(r.data.reply);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // Replies inside an open conversation are service messages (contract basis), still subject to suppression.
    const r = await postJson("/api/v1/messages", { contactId, channel, purposeCode: "service", body });
    if (r.status === 422 && r.data?.blockedReasons) return setError(r.data.blockedReasons.map((x: string) => (x.startsWith("suppressed:") ? "This person has opted out." : REASONS[x] ?? x)).join(" "));
    if (!r.ok) return setError(errMsg(r));
    setBody("");
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="card flex flex-col gap-2 p-4">
      <textarea className="input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply" required aria-label="Reply" />
      <div className="flex items-center gap-3"><button className="btn">Send</button>{aiOn && conversationId && <button type="button" className="btn-ghost text-sm" disabled={thinking} onClick={suggest}>{thinking ? "Thinking..." : "Suggest reply (AI)"}</button>}{error && <p role="alert" className="err text-sm">{error}</p>}</div>
    </form>
  );
}
