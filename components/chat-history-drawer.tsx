"use client";

import { useMemo, useState } from "react";
import AddCommentRounded from "@mui/icons-material/AddCommentRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import DeleteSweepRounded from "@mui/icons-material/DeleteSweepRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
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
  InputAdornment,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useLocale, useTranslations } from "next-intl";
import { filterConversations } from "@/lib/chat-search";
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
  onRename: (id: string, title: string) => void;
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
  onRename,
  onClearAll,
}: ChatHistoryDrawerProps) {
  const t = useTranslations("History");
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [clearAllOpen, setClearAllOpen] = useState(false);

  const ordered = useMemo(
    () => [...conversations].sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations],
  );
  const saved = useMemo(
    () => ordered.filter((conversation) => conversation.messages.length > 0),
    [ordered],
  );
  const visible = useMemo(() => filterConversations(saved, query), [saved, query]);
  const deleteTarget = deleteId ? conversations.find((conversation) => conversation.id === deleteId) : undefined;
  const renameTarget = renameId ? conversations.find((conversation) => conversation.id === renameId) : undefined;
  const hasContent = saved.length > 0;

  const closeDrawer = () => {
    setQuery("");
    setDeleteId(null);
    setRenameId(null);
    onClose();
  };

  const selectConversation = (id: string) => {
    setQuery("");
    onSelect(id);
  };

  const startNewChat = () => {
    setQuery("");
    onNew();
  };

  const openRename = (conversation: ChatConversation) => {
    setRenameId(conversation.id);
    setRenameValue(conversation.title || t("untitled"));
  };

  const confirmRename = () => {
    if (renameId && renameValue.trim()) onRename(renameId, renameValue);
    setRenameId(null);
  };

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
        onClose={closeDrawer}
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
            <IconButton onClick={closeDrawer} aria-label={t("close")} size="small" sx={{ mt: -0.25 }}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>

          <Box sx={{ px: 2, pb: 1.5 }}>
            <Button
              fullWidth
              variant="outlined"
              startIcon={<AddCommentRounded />}
              onClick={startNewChat}
              disabled={busy}
              sx={{ minHeight: 40 }}
            >
              {t("new")}
            </Button>
          </Box>

          <Box sx={{ px: 2, pb: 1.5 }}>
            <TextField
              size="small"
              fullWidth
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRounded fontSize="small" />
                    </InputAdornment>
                  ),
                },
                htmlInput: { maxLength: 120, "aria-label": t("searchLabel") },
              }}
            />
          </Box>

          <Divider />

          <List dense aria-label={t("label")} sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", px: 1, py: 0.75 }}>
            {visible.length === 0 ? (
              <Typography color="text.secondary" sx={{ px: 1.5, py: 3, fontSize: 13, lineHeight: 1.7 }}>
                {saved.length === 0 ? t("empty") : t("searchEmpty")}
              </Typography>
            ) : (
              visible.map((conversation) => {
                const questionCount = conversation.messages.filter((message) => message.role === "user").length;
                const title = conversation.title || t("untitled");
                return (
                  <ListItem
                    key={conversation.id}
                    disablePadding
                    secondaryAction={
                      <Stack direction="row" sx={{ gap: 0.25 }}>
                        <IconButton
                          edge="end"
                          size="small"
                          onClick={() => openRename(conversation)}
                          disabled={busy}
                          aria-label={t("renameAria", { title })}
                        >
                          <EditRounded fontSize="small" />
                        </IconButton>
                        <IconButton
                          edge="end"
                          size="small"
                          onClick={() => setDeleteId(conversation.id)}
                          disabled={busy}
                          aria-label={t("deleteAria", { title })}
                        >
                          <DeleteOutlineRounded fontSize="small" />
                        </IconButton>
                      </Stack>
                    }
                  >
                    <ListItemButton
                      selected={conversation.id === activeId}
                      onClick={() => selectConversation(conversation.id)}
                      disabled={busy}
                      sx={{ borderRadius: 2, pr: 9 }}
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
        open={Boolean(renameTarget)}
        onClose={() => setRenameId(null)}
        maxWidth="xs"
        fullWidth
        aria-labelledby="rename-conversation-title"
      >
        <DialogTitle id="rename-conversation-title" sx={{ fontSize: 18 }}>
          {t("renameTitle")}
        </DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            label={t("renameLabel")}
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                confirmRename();
              }
            }}
            slotProps={{ htmlInput: { maxLength: 120 } }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRenameId(null)}>{t("cancel")}</Button>
          <Button variant="contained" onClick={confirmRename} disabled={!renameValue.trim()}>
            {t("save")}
          </Button>
        </DialogActions>
      </Dialog>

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
