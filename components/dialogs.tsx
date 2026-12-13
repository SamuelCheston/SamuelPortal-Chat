import CloseRounded from "@mui/icons-material/CloseRounded";
import ShieldRounded from "@mui/icons-material/ShieldRounded";
import { Avatar, Box, Dialog, DialogContent, DialogTitle, IconButton, Link, Stack, Typography } from "@mui/material";
import { useTranslations } from "use-intl";
import { ImprovementSettings } from "@/components/visitor-improvement";

export function PrivacyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("PrivacyDialog");

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="privacy-dialog-title">
      <DialogTitle id="privacy-dialog-title" sx={{ px: { xs: 2.5, sm: 3 }, pt: 2.5, pb: 1.25 }}>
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
          <li>{t("sensitive")}</li>
        </Box>
        {open && <ImprovementSettings />}
        <Link href="https://classic.samuelcheston.com" underline="hover" sx={{ display: "inline-flex", mt: 2.5 }}>
          {t("classicPortal")}
        </Link>
      </DialogContent>
    </Dialog>
  );
}
