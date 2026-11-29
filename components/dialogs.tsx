"use client";

import { useState } from "react";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ShieldRounded from "@mui/icons-material/ShieldRounded";
import TuneRounded from "@mui/icons-material/TuneRounded";
import VisibilityRounded from "@mui/icons-material/VisibilityRounded";
import VisibilityOffRounded from "@mui/icons-material/VisibilityOffRounded";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Link,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslations } from "next-intl";
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_MODEL_TEMPERATURE,
  MAX_CUSTOM_OUTPUT_TOKENS,
  emptyModelApiConfig,
  sanitizeModelApiConfig,
} from "@/lib/model-config";
import type { ModelApiConfig } from "@/lib/types";

export function ApiSettingsDialog({
  open,
  onClose,
  value,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  value: ModelApiConfig;
  onSave: (config: ModelApiConfig) => void;
}) {
  const t = useTranslations("ApiSettings");
  const [draft, setDraft] = useState(value);
  const [showKey, setShowKey] = useState(false);
  const [invalid, setInvalid] = useState(false);

  const update = (field: keyof ModelApiConfig, value: string) => {
    setDraft((current) => ({
      ...current,
      [field]: field === "temperature" || field === "maxOutputTokens"
        ? value === "" ? null : Number(value)
        : value,
    }));
    setInvalid(false);
  };

  const save = () => {
    try {
      onSave(sanitizeModelApiConfig(draft) || emptyModelApiConfig());
      onClose();
    } catch {
      setInvalid(true);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="api-settings-dialog-title">
      <DialogTitle sx={{ px: { xs: 2.5, sm: 3 }, pt: 2.5, pb: 1.25 }}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 2.5 }}>
          <Box>
            <Typography color="primary.dark" sx={{ mb: 0.625, fontSize: 10, fontWeight: 600, letterSpacing: "0.12em" }}>
              {t("eyebrow")}
            </Typography>
            <Typography component="h2" variant="h5" sx={{ fontWeight: 500, fontSize: 22 }}>{t("title")}</Typography>
          </Box>
          <IconButton onClick={onClose} aria-label={t("close")}><CloseRounded /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 2.5, sm: 3 }, py: 2 }}>
        <Stack spacing={2}>
          <Typography color="text.secondary" sx={{ fontSize: 14, lineHeight: 1.7 }}>{t("description")}</Typography>
          <Alert severity="info" sx={{ alignItems: "flex-start" }}>{t("storageWarning")}</Alert>
          {invalid && <Alert severity="error">{t("invalid")}</Alert>}
          <TextField
            label={t("baseUrl")}
            helperText={t("baseUrlHelp")}
            value={draft.baseUrl}
            onChange={(event) => update("baseUrl", event.target.value)}
            placeholder="https://api.openai.com/v1"
            fullWidth
            autoComplete="url"
            slotProps={{ htmlInput: { maxLength: 2_048 } }}
          />
          <TextField
            label={t("apiKey")}
            helperText={t("apiKeyHelp")}
            value={draft.apiKey}
            onChange={(event) => update("apiKey", event.target.value)}
            type={showKey ? "text" : "password"}
            fullWidth
            autoComplete="off"
            slotProps={{
              htmlInput: { maxLength: 4_096 },
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton onClick={() => setShowKey((current) => !current)} aria-label={t(showKey ? "hideKey" : "showKey")} edge="end">
                      {showKey ? <VisibilityOffRounded /> : <VisibilityRounded />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />
          <TextField
            label={t("model")}
            helperText={t("modelHelp")}
            value={draft.model}
            onChange={(event) => update("model", event.target.value)}
            placeholder="gpt-4o-mini"
            fullWidth
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              label={t("temperature")}
              helperText={t("temperatureHelp", { value: DEFAULT_MODEL_TEMPERATURE })}
              value={draft.temperature ?? ""}
              onChange={(event) => update("temperature", event.target.value)}
              type="number"
              fullWidth
              slotProps={{ htmlInput: { min: 0, max: 2, step: 0.1 } }}
            />
            <TextField
              label={t("maxOutputTokens")}
              helperText={t("maxOutputTokensHelp", { value: DEFAULT_MAX_OUTPUT_TOKENS, max: MAX_CUSTOM_OUTPUT_TOKENS })}
              value={draft.maxOutputTokens ?? ""}
              onChange={(event) => update("maxOutputTokens", event.target.value)}
              type="number"
              fullWidth
              slotProps={{ htmlInput: { min: 1, max: MAX_CUSTOM_OUTPUT_TOKENS, step: 1 } }}
            />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2.5, sm: 3 }, py: 2, justifyContent: "space-between", gap: 1 }}>
        <Button onClick={() => { setDraft(emptyModelApiConfig()); setInvalid(false); }} startIcon={<TuneRounded />}>{t("reset")}</Button>
        <Stack direction="row" spacing={1}>
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button onClick={save} variant="contained">{t("save")}</Button>
        </Stack>
      </DialogActions>
    </Dialog>
  );
}

export function PrivacyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("PrivacyDialog");

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="privacy-dialog-title">
      <DialogTitle sx={{ px: { xs: 2.5, sm: 3 }, pt: 2.5, pb: 1.25 }}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 2.5 }}>
          <Box>
            <Typography color="primary.dark" sx={{ mb: 0.625, fontSize: 10, fontWeight: 600, letterSpacing: "0.12em" }}>
              {t("eyebrow")}
            </Typography>
            <Typography component="h2" variant="h5" sx={{ fontWeight: 500, fontSize: 22 }}>{t("title")}</Typography>
          </Box>
          <IconButton onClick={onClose} aria-label={t("close")}><CloseRounded /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 2.5, sm: 3 }, py: 2 }}>
        <Avatar sx={{ width: 48, height: 48, mb: 1.5, borderRadius: "12px", bgcolor: "secondary.main", color: "primary.main" }}>
          <ShieldRounded sx={{ fontSize: 25 }} />
        </Avatar>
        <Box component="ul" sx={{ m: 0, pl: 3, color: "text.secondary", fontSize: 14, "& li": { my: 1.25, px: 0.5 } }}>
          <li>{t("history")}</li>
          <li>{t("model")}</li>
          <li>{t("customModel")}</li>
          <li>{t("sensitive")}</li>
        </Box>
        <Link href="https://classic.samuelcheston.com" underline="hover" sx={{ display: "inline-flex", mt: 2.5 }}>
          {t("classicPortal")}
        </Link>
      </DialogContent>
    </Dialog>
  );
}
