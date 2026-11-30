"use client";

import { useMemo, useState } from "react";
import AddCommentRounded from "@mui/icons-material/AddCommentRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import DeleteSweepRounded from "@mui/icons-material/DeleteSweepRounded";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Stack,
  Typography,
} from "@mui/material";
import { useLocale, useTranslations } from "next-intl";
import type { ChatConversation } from "@/lib/chat-storage";

type ChatHistoryDrawerProps = {
  open: boolean;
  conversations: ChatConversation[];
  activeId: string;
  busy: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
};

export function ChatHistoryDrawer({
  open,
  conversations,
  activeId,
  busy,
  onClose,
  onSelect,
  onNew,
  onDelete,
  onClearAll,
}: ChatHistoryDrawerProps) {
  const t = useTranslations("History");
  const locale = useLocale();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [clearAllOpen, setClearAllOpen] = useState(false);

  const ordered = useMemo(
    () => [...conversations].sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations],
  );
  const saved = ordered.filter((conversation) => conversation.messages.length > 0);
  const deleteTarget = deleteId ? conversations.find((conversation) => conversation.id === deleteId) : undefined;
  const hasContent = saved.length > 0;

  const formatDate = (timestamp: number) =>
    new Date(timestamp).toLocaleDateString(locale, { month: "short", day: "numeric" });

  const confirmDelete = () => {
    if (deleteId) onDelete(deleteId);
    setDeleteId(null);
  };

  const confirmClearAll = () => {
    onClearAll();
    setClearAllOpen(false);
  };

  return (
    <>
      <Drawer
        anchor="left"
        open={open}
        onClose={onClose}
        aria-label={t("label")}
        slotProps={{ paper: { sx: { width: { xs: "86vw", sm: 340 }, maxWidth: 360 } } }}
      >
        <Stack sx={{ height: "100%", minHeight: 0 }}>
          <Stack direction="row" sx={{ px: 2, pt: 1.75, pb: 1.25, alignItems: "flex-start", justifyContent: "space-between", gap: 1 }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h2" sx={{ fontSize: 17, fontWeight: 600 }}>
                {t("title")}
              </Typography>
              <Typography color="text.secondary" sx={{ mt: 0.375, fontSize: 11, lineHeight: 1.5 }}>
                {t("storageNote")}
              </Typography>
            </Box>
            <IconButton onClick={onClose} aria-label={t("close")} size="small" sx={{ mt: -0.25 }}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>

          <Box sx={{ px: 2, pb: 1.5 }}>
            <Button
              fullWidth
              variant="outlined"
              startIcon={<AddCommentRounded />}
              onClick={onNew}
              disabled={busy}
              sx={{ minHeight: 40 }}
            >
              {t("new")}
            </Button>
          </Box>

          <Divider />

          <List dense aria-label={t("label")} sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", px: 1, py: 0.75 }}>
            {saved.length === 0 ? (
              <Typography color="text.secondary" sx={{ px: 1.5, py: 3, fontSize: 13, lineHeight: 1.7 }}>
                {t("empty")}
              </Typography>
            ) : (
              saved.map((conversation) => {
                const questionCount = conversation.messages.filter((message) => message.role === "user").length;
                const title = conversation.title || t("untitled");
                return (
                  <ListItem
                    key={conversation.id}
                    disablePadding
                    secondaryAction={
                      <IconButton
                        edge="end"
                        size="small"
                        onClick={() => setDeleteId(conversation.id)}
                        disabled={busy}
                        aria-label={t("deleteAria", { title })}
                      >
                        <DeleteOutlineRounded fontSize="small" />
                      </IconButton>
                    }
                  >
                    <ListItemButton
                      selected={conversation.id === activeId}
                      onClick={() => onSelect(conversation.id)}
                      disabled={busy}
                      sx={{ borderRadius: 2, pr: 6 }}
                    >
                      <ListItemText
                        slotProps={{
                          primary: { noWrap: true, sx: { fontSize: 13.5, fontWeight: conversation.id === activeId ? 600 : 500 } },
                          secondary: { noWrap: true, sx: { mt: 0.25, fontSize: 11 } },
                        }}
                        primary={title}
                        secondary={`${t("questionCount", { count: questionCount })} · ${formatDate(conversation.updatedAt)}`}
                      />
                    </ListItemButton>
                  </ListItem>
                );
              })
            )}
          </List>

          <Divider />
          <Box sx={{ px: 2, py: 1.25 }}>
            <Button
              fullWidth
              color="error"
              size="small"
              startIcon={<DeleteSweepRounded />}
              onClick={() => setClearAllOpen(true)}
              disabled={busy || !hasContent}
              sx={{ minHeight: 38 }}
            >
              {t("clearAll")}
            </Button>
          </Box>
        </Stack>
      </Drawer>

      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteId(null)}
        maxWidth="xs"
        fullWidth
        aria-labelledby="delete-conversation-title"
      >
        <DialogTitle id="delete-conversation-title" sx={{ fontSize: 18 }}>
          {t("deleteTitle")}
        </DialogTitle>
        <DialogContent>
          <Typography color="text.secondary" sx={{ fontSize: 14, lineHeight: 1.7 }}>
            {t("deleteBody", { title: deleteTarget?.title || t("untitled") })}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteId(null)}>{t("cancel")}</Button>
          <Button color="error" variant="contained" onClick={confirmDelete}>
            {t("delete")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={clearAllOpen}
        onClose={() => setClearAllOpen(false)}
        maxWidth="xs"
        fullWidth
        aria-labelledby="clear-all-title"
      >
        <DialogTitle id="clear-all-title" sx={{ fontSize: 18 }}>
          {t("clearAllTitle")}
        </DialogTitle>
        <DialogContent>
          <Typography color="text.secondary" sx={{ fontSize: 14, lineHeight: 1.7 }}>
            {t("clearAllBody")}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setClearAllOpen(false)}>{t("cancel")}</Button>
          <Button color="error" variant="contained" onClick={confirmClearAll}>
            {t("clearAllConfirm")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
