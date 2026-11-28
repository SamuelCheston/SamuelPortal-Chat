"use client";

import CloseRounded from "@mui/icons-material/CloseRounded";
import LinkRounded from "@mui/icons-material/LinkRounded";
import ShieldRounded from "@mui/icons-material/ShieldRounded";
import {
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  Stack,
  Typography,
} from "@mui/material";
import { useTranslations } from "next-intl";
import type { Source } from "@/lib/types";

function safeLink(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function SourceDialog({ sources, onClose }: { sources: Source[] | null; onClose: () => void }) {
  const t = useTranslations("Sources");

  return (
    <Dialog open={Boolean(sources)} onClose={onClose} maxWidth="md" fullWidth aria-labelledby="source-dialog-title">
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
        <Typography color="text.secondary" sx={{ mb: 2.25, fontSize: 13 }}>
          {t("description")}
        </Typography>
        <Stack spacing={1.5}>
          {sources?.map((source) => {
            const href = safeLink(source.url);
            return (
              <Card key={source.id} className="source-card" variant="outlined" sx={{ borderColor: "divider", bgcolor: "background.paper" }}>
                <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                  <Stack direction="row" sx={{ color: "text.secondary", fontSize: 11, alignItems: "center", gap: 1.25 }}>
                    <Chip className="source-id" label={source.id} size="small" color="secondary" sx={{ minWidth: 30, height: 24, borderRadius: "6px" }} />
                    {source.publishedAt && <Typography component="time" variant="caption">{source.publishedAt}</Typography>}
                  </Stack>
                  <Typography component="h3" sx={{ mt: 1.25, mb: 0.375, fontSize: 16, fontWeight: 600 }}>{source.title}</Typography>
                  <Typography color="text.secondary" sx={{ mb: 1.25, fontSize: 12 }}>{t("locator", { locator: source.locator })}</Typography>
                  <Typography sx={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{source.excerpt}</Typography>
                  {href && (
                    <Button
                      component="a"
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      variant="text"
                      color="primary"
                      size="small"
                      startIcon={<LinkRounded />}
                      sx={{ mt: 0.5, minHeight: 36, px: 0 }}
                    >
                      {t("open")}
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </Stack>
      </DialogContent>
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
            <Typography color="primary.dark" sx={{ mb: 0.625, fontSize: 10, fontWeight: 600, letterSpacing: "0.12em" }}>{t("eyebrow")}</Typography>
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
          <li>{t("sensitive")}</li>
          <li>{t("references")}</li>
        </Box>
        <Link href="https://classic.samuelcheston.com" underline="hover" sx={{ display: "inline-flex", mt: 2.5 }}>
          {t("classicPortal")}
        </Link>
      </DialogContent>
    </Dialog>
  );
}
