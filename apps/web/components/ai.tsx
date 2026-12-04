"use client";

import { useEffect, useState } from "react";

/** Whether AI buttons should show: the workspace has AI switched on and the server has an OpenAI or Gemini key. */
export function useAiAvailable(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/v1/ai/status").then((r) => (r.ok ? r.json() : null)).then((d) => { if (live) setOn(!!d?.available); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return on;
}
