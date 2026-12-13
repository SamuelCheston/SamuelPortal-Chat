import { useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useFormatter, useNow, useTranslations } from "use-intl";
import type { ChatUIMessage } from "@/lib/types";
import {
  createRatingSubmission,
  createSample,
  deleteSharedSample,
  ImprovementError,
  readImprovementSettings,
  reasons,
  redactSharedText,
  reviewTurns,
  saveLocalRating,
  sendImprovement,
  updateImprovementSettings,
  useImprovementSettings,
  useLocalRating,
  useSharedSamples,
  wasAutomaticallyShared,
  type Rating,
  type RatingReason,
  type SampleCredential,
  type SharedTurn,
  type Submission,
} from "@/lib/visitor-improvement";

export function ImprovementSettings() {
  const t = useTranslations("Improvement");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const settings = useImprovementSettings();
  const samples = useSharedSamples();
  const [confirmAutomatic, setConfirmAutomatic] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [credentialId, setCredentialId] = useState<string>();
  const [feedback, setFeedback] = useState<{ key: "localStore" | "deleteFailed" | "deleted"; count?: number }>();
  const update = (selection: Parameters<typeof updateImprovementSettings>[0]) => {
    const saved = updateImprovementSettings(selection);
    setFeedback(saved ? undefined : { key: "localStore" });
    return saved;
  };
  const deleteSamples = async (selection: SampleCredential[]) => {
    setBusy(true);
    setConfirmAll(false);
    setFeedback(undefined);
    let failed = 0;
    for (const item of selection) {
      try {
        await deleteSharedSample(item);
      } catch {
        failed++;
      }
    }
    setFeedback(failed ? { key: "deleteFailed", count: failed } : { key: "deleted" });
    setBusy(false);
  };
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: "medium", timeZone: "UTC" });
  return (
    <Stack spacing={2} sx={{ mt: 3 }}>
      <Typography component="h3" variant="h6">{t("title")}</Typography>
      <Typography variant="body2" color="text.secondary">{t("choice")}</Typography>
      <Box>
        <FormControlLabel label={t("statistics")} control={
          <Switch checked={settings.statistics} onChange={(_, checked) => update({ statistics: checked })} />
        } />
        <Typography variant="body2" color="text.secondary">{t("statisticsDetail")}</Typography>
      </Box>
      <Box>
        <FormControlLabel label={t("automatic")} control={
          <Switch checked={Boolean(settings.automatic)} onChange={(_, checked) => {
            if (checked) setConfirmAutomatic(true);
            else update({ automatic: false });
          }} />
        } />
        <Typography variant="body2" color="text.secondary">{t("automaticDetail")}</Typography>
      </Box>
      {confirmAutomatic && !settings.automatic && (
        <Alert severity="info" icon={false}>
          <Typography variant="body2" sx={{ mb: 1 }}>{t("authorization")}</Typography>
          <Typography variant="body2" sx={{ mb: 1 }}>{t("autoAuthorization")}</Typography>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
            <Button onClick={() => setConfirmAutomatic(false)}>{t("cancel")}</Button>
            <Button variant="contained" onClick={() => {
              if (update({ automatic: true })) setConfirmAutomatic(false);
            }}>{t("enableConsent")}</Button>
          </Stack>
        </Alert>
      )}
      <Box>
        <FormControlLabel label={t("manual")} control={
          <Switch checked={settings.manual} onChange={(_, checked) => update({ manual: checked })} />
        } />
        <Typography variant="body2" color="text.secondary">{t("manualDetail")}</Typography>
      </Box>
      <Box component="section" aria-labelledby="shared-samples-title">
        <Typography id="shared-samples-title" component="h4" variant="subtitle1">{t("sharedSamples")}</Typography>
        <Typography variant="body2" color="text.secondary">{t("sampleManagement")}</Typography>
        {samples.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t("noSamples")}</Typography>
        ) : (
          <>
            <Box component="ul" sx={{ p: 0, listStyle: "none" }}>
              {samples.map((sample) => (
                <Box key={sample.id} component="li" sx={{ py: 0.75 }}>
                  <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
                    <Box>
                      <Typography variant="body2">
                        {t(sample.kind)} · {date(sample.createdAt)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t(sample.pending ? "pendingSample" : Date.parse(sample.expiresAt) <= now.getTime() ? "expired" : "expires",
                          { date: date(sample.expiresAt) })}
                      </Typography>
                    </Box>
                    <Stack direction="row" sx={{ flexWrap: "wrap" }}>
                      <Button size="small" aria-expanded={credentialId === sample.id}
                        aria-controls={credentialId === sample.id ? `credential-${sample.id}` : undefined}
                        onClick={() => setCredentialId((selected) => selected === sample.id ? undefined : sample.id)}>
                        {t(credentialId === sample.id ? "hideCredential" : "showCredential")}
                      </Button>
                      <Button color="error" disabled={busy} onClick={() => void deleteSamples([sample])}
                        aria-label={t("deleteSample", { date: date(sample.createdAt) })}>
                        {t("delete")}
                      </Button>
                    </Stack>
                  </Stack>
                  {credentialId === sample.id && (
                    <Stack id={`credential-${sample.id}`} spacing={1} sx={{ mt: 1 }}>
                      <TextField size="small" fullWidth label={t("sampleId")} value={sample.id}
                        slotProps={{ input: { readOnly: true } }} />
                      <TextField size="small" fullWidth label={t("deleteKey")} value={sample.deleteKey}
                        slotProps={{ input: { readOnly: true } }} />
                    </Stack>
                  )}
                </Box>
              ))}
            </Box>
            <Button color="error" disabled={busy} onClick={() => setConfirmAll(true)}>{t("deleteAll")}</Button>
          </>
        )}
        {confirmAll && samples.length > 0 && (
          <Alert severity="warning" icon={false} sx={{ mt: 1 }}>
            <Typography variant="body2">{t("confirmDelete", { count: samples.length })}</Typography>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
              <Button onClick={() => setConfirmAll(false)}>{t("cancel")}</Button>
              <Button color="error" onClick={() => void deleteSamples([...samples])}>{t("deleteAll")}</Button>
            </Stack>
          </Alert>
        )}
        {busy && <Typography variant="body2" role="status">{t("deleting")}</Typography>}
      </Box>
      {feedback && (
        <Alert severity={feedback.key === "deleted" ? "success" : "warning"} role="status">
          {t(feedback.key, { count: feedback.count ?? 0 })}
        </Alert>
      )}
    </Stack>
  );
}

type FeedbackProps = {
  messages: ChatUIMessage[];
  answerId: string;
  answerKey: string;
  enabled: boolean;
  onNotice: (message: string) => void;
};

export function AnswerFeedback({ messages, answerId, answerKey, enabled, onNotice }: FeedbackProps) {
  const t = useTranslations("Improvement");
  const saved = useLocalRating(answerKey);
  const [local, setLocal] = useState<Rating>();
  const [draft, setDraft] = useState<Rating>();
  const rating = local ?? saved;
  const select = (next: Rating) => {
    // Server state is independent of these immediate local selections.
    if (saveLocalRating(answerKey, next)) setLocal(undefined);
    else {
      setLocal(next);
      onNotice(t("localStore"));
    }
  };
  return (
    <>
      <Button size="small" aria-pressed={rating?.rating === "helpful"} onClick={() => select({ rating: "helpful", reason: rating?.reason })}>
        {t("helpful")}
      </Button>
      <Button size="small" aria-pressed={rating?.rating === "unhelpful"} onClick={() => select({ rating: "unhelpful", reason: rating?.reason })}>
        {t("unhelpful")}
      </Button>
      {rating && (
        <FormControl size="small" sx={{ minWidth: 118 }}>
          <InputLabel id={`reason-${answerId}`}>{t("reason")}</InputLabel>
          <Select labelId={`reason-${answerId}`} label={t("reason")} value={rating.reason ?? ""}
            onChange={(event) => select({ rating: rating.rating, reason: event.target.value as RatingReason | undefined || undefined })}>
            <MenuItem value="">{t("noReason")}</MenuItem>
            {reasons.map((reason) => <MenuItem key={reason} value={reason}>{t(`reasons.${reason}`)}</MenuItem>)}
          </Select>
        </FormControl>
      )}
      {enabled && rating && <Button size="small" onClick={() => setDraft(rating)}>{t("submitFeedback")}</Button>}
      {draft && enabled && (
        <FeedbackPreview
          messages={messages}
          answerId={answerId}
          answerKey={answerKey}
          rating={draft}
          onClose={() => setDraft(undefined)}
          onNotice={onNotice}
        />
      )}
    </>
  );
}

function FeedbackPreview({ messages, answerId, answerKey, rating, onClose, onNotice }: Omit<FeedbackProps, "enabled"> & {
  onClose: () => void;
  rating: Rating;
}) {
  const t = useTranslations("Improvement");
  const format = useFormatter();
  const [attach, setAttach] = useState(false);
  const source = useMemo(() => reviewTurns(messages, answerId), [messages, answerId]);
  const [latest, ...previous] = source;
  const [turns, setTurns] = useState<SharedTurn[]>(() => latest ? [{ ...latest }, ...previous.map(() => ({}))] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"sensitive" | "sendFailed" | "saveFailed">();
  const retry = useRef<{ submission: Submission; credential?: SampleCredential } | null>(null);
  const updateTurn = (index: number, role: keyof SharedTurn, value: string | undefined) => {
    retry.current = null;
    setTurns((current) => current.map((item, position) => position === index ? { ...item, [role]: value } : item));
  };
  const selected = turns.flatMap((turn) => {
    const user = turn.user?.trim() ? turn.user : undefined;
    const assistant = turn.assistant?.trim() ? turn.assistant : undefined;
    return user || assistant ? [{ user, assistant }] : [];
  }).reverse();
  const containsSensitive = selected.some(({ user = "", assistant = "" }) =>
    redactSharedText(user) !== user || redactSharedText(assistant) !== assistant,
  );
  const submit = async () => {
    if (!readImprovementSettings().manual || busy || (attach && (!selected.length || containsSensitive))) return;
    setError(undefined);
    setBusy(true);
    try {
      if (!retry.current) {
        retry.current = attach ? createSample("manual", answerKey, selected, rating) ?? null
          : { submission: createRatingSubmission(rating) };
      }
      if (!retry.current) {
        setError("saveFailed");
        return;
      }
      const receipt = await sendImprovement(retry.current.submission, retry.current.credential);
      onNotice(receipt ? t("sampleSaved", { date: format.dateTime(new Date(receipt.expiresAt), { dateStyle: "medium", timeZone: "UTC" }) }) : t("ratingSaved"));
      onClose();
    } catch (failure) {
      if (failure instanceof ImprovementError && (failure.code === "sensitive-content" || failure.code === "content-too-large" || failure.code === "invalid-submission")) {
        retry.current = null;
        setError(failure.code === "sensitive-content" ? "sensitive" : "saveFailed");
      } else {
        setError("sendFailed");
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="feedback-title">
      <DialogTitle id="feedback-title">{t("submitFeedback")}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2">
            {t(rating.rating)}
            {rating.reason && ` · ${t(`reasons.${rating.reason}`)}`}
          </Typography>
          <Typography variant="body2" color="text.secondary">{t("ratingTerms")}</Typography>
          {wasAutomaticallyShared(answerKey) && (
            <Alert severity="info" icon={false}>{t("alreadyShared")}</Alert>
          )}
          {latest && (
            <FormControlLabel label={t("attach")} control={
              <Checkbox checked={attach} disabled={busy} onChange={(_, checked) => {
                setAttach(checked);
                retry.current = null;
              }} />
            } />
          )}
          {attach && (
            <>
              <Typography variant="body2">{t("authorization")}</Typography>
              <Typography variant="body2" color="text.secondary">{t("reviewText")}</Typography>
              {source.map((turn, index) => (
                <Box key={index} component="fieldset" sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.5, minWidth: 0 }}>
                  <Typography component="legend" variant="subtitle2">
                    {index === 0 ? t("currentTurn") : t("previousTurn", { index })}
                  </Typography>
                  <Stack spacing={1}>
                    {(["user", "assistant"] as const).map((role) => (
                      <Box key={role}>
                        <FormControlLabel label={t(role)} control={
                          <Checkbox checked={turns[index]?.[role] !== undefined} disabled={busy}
                            onChange={(_, checked) => updateTurn(index, role, checked ? turn[role] : undefined)} />
                        } />
                        {turns[index]?.[role] !== undefined && (
                          <TextField label={t(role)} multiline maxRows={7} fullWidth size="small" disabled={busy}
                            value={turns[index][role] ?? ""} onChange={(event) => updateTurn(index, role, event.target.value)} />
                        )}
                      </Box>
                    ))}
                  </Stack>
                </Box>
              ))}
              {containsSensitive && <Alert severity="warning">{t("sensitive")}</Alert>}
            </>
          )}
          {error && <Alert severity="warning">{t(error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>{t("cancel")}</Button>
        <Button variant="contained" disabled={busy || (attach && (!selected.length || containsSensitive))} onClick={() => void submit()}>
          {t(attach ? "submitConsent" : "submitRating")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
