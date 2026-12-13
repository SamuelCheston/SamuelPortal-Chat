"use client";

import { Box, Typography } from "@mui/material";
import { pyBotOutput, type PyBotEvents } from "@/lib/pybot-experiment";
import type { ChatUIMessage } from "@/lib/types";

function diagnosticText(item: PyBotEvents["pybot-debug"], chinese: boolean) {
  const stages: Record<string, [string, string]> = {
    queue: ["排队", "Queue"], startup: ["进程启动", "Worker startup"], python: ["Python 生成", "Python generation"],
    merge: ["合并", "Merge"], transport: ["上游传输", "Upstream transfer"], connection: ["连接", "Connection"],
    "portal-request": ["Portal 请求", "Portal request"], "thinking-total": ["思考总计", "Total thinking"],
    "browser-delivery": ["网页接收", "Browser delivery"],
  };
  const stage = (value: unknown) => stages[String(value)]?.[chinese ? 0 : 1] ?? String(value);
  const round = typeof item.round === "number" && item.round > 0
    ? (chinese ? `第 ${item.round} 轮 · ` : `Round ${item.round} · `) : "";
  if (item.kind === "timeout" || item.kind === "timing") {
    const scope = item.kind === "timeout" ? `${stage(item.scope)} · ` : "";
    const threshold = item.thresholdMs !== undefined ? ` / ${item.thresholdMs} ms` : "";
    const excess = item.overrunMs !== undefined
      ? ` · ${chinese ? "超出" : "Over by"} ${item.overrunMs} ms` : "";
    return `${scope}${round}${stage(item.stage)} · ${item.elapsedMs} ms${threshold}${excess}`;
  }
  return JSON.stringify(item);
}

export function PyBotOutput({ message, text, chinese }: { message: ChatUIMessage; text: string; chinese: boolean }) {
  const { faq } = pyBotOutput(message);
  const rawText = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", m: 0 } as const;
  const label = chinese ? { answer: "正文" } : { answer: "Answer" };

  return (
    <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: faq ? { xs: "1fr", md: "repeat(2, minmax(0, 1fr))" } : "1fr" }}>
      {faq && (
        <Box component="section" aria-label="FAQ">
          <Typography component="h3" variant="subtitle2">FAQ</Typography>
          <Typography component="div" sx={rawText}>{faq}</Typography>
        </Box>
      )}
      <Box component="section" aria-label="PyBot" sx={{ minWidth: 0 }}>
        <Typography component="h3" variant="subtitle2">PyBot</Typography>
        <PyBotProcess message={message} chinese={chinese} />
        {text && (
          <>
            <Typography variant="subtitle2">{label.answer}</Typography>
            <Typography component="div" sx={rawText}>{text}</Typography>
          </>
        )}
      </Box>
    </Box>
  );
}

// PyBotProcess shows the rounds PyBot actually ran, collapsed by default. The
// answer itself is rendered by the caller.
export function PyBotProcess({ message, chinese }: { message: ChatUIMessage; chinese: boolean }) {
  const { rounds, diagnostics, statuses } = pyBotOutput(message);
  const rawText = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", m: 0 } as const;
  const details = { "& summary": { cursor: "pointer" }, my: 1 };
  const label = chinese ? {
    process: "思考过程", diagnostics: "诊断", selected: "（选中）",
    round: "第", candidate: "候选", status: "PyBot 生成状态",
  } : {
    process: "Thinking process", diagnostics: "Diagnostics", selected: " (selected)",
    round: "Round", candidate: "Candidate", status: "PyBot generation status",
  };
  if (rounds.size === 0 && diagnostics.length === 0 && statuses.length === 0) return null;

  return (
    <Box sx={{ minWidth: 0 }}>
      {rounds.size > 0 && (
        <Box component="details" sx={details}>
          <summary>{label.process}</summary>
          {[...rounds].map(([number, round]) => {
            const reply = round.reply.join("");
            const showReply = round.selected < 0 || round.candidates[round.selected]?.join("") !== reply;
            return (
              <Box key={number} sx={{ my: 1 }}>
                <Typography variant="subtitle2">{chinese ? `第 ${number} 轮` : `${label.round} ${number}`}</Typography>
                {round.candidates.map((candidate, index) => (
                  <Box key={index} sx={{ mt: 0.5 }}>
                    <Typography variant="caption">{label.candidate} {index + 1}{index === round.selected && label.selected}</Typography>
                    <Typography component="div" sx={rawText}>{candidate.join("")}</Typography>
                  </Box>
                ))}
                {reply && showReply && <Typography component="div" sx={rawText}>{reply}</Typography>}
              </Box>
            );
          })}
        </Box>
      )}
      {diagnostics.length > 0 && (
        <Box component="details" sx={details}>
          <summary>{label.diagnostics}</summary>
          {diagnostics.map((item, index) => (
            <Typography key={index} component="pre" variant="caption" sx={{ ...rawText, display: "block", mb: 0.5 }}>
              {diagnosticText(item, chinese)}
            </Typography>
          ))}
        </Box>
      )}
      {statuses.map((status, index) => (
        <Typography key={index} role="status" color="error" variant="body2" sx={rawText}>
          {label.status} · {status.code}{status.toolCalls !== undefined && ` · ${JSON.stringify(status.toolCalls)}`}
        </Typography>
      ))}
    </Box>
  );
}
