"use client";

import { CssBaseline, ThemeProvider, createTheme, useMediaQuery } from "@mui/material";
import { useMemo, type ReactNode } from "react";

export function AppThemeProvider({ children }: { children: ReactNode }) {
  const dark = useMediaQuery("(prefers-color-scheme: dark)");

  const theme = useMemo(
    () =>
      createTheme({
        palette: {
          mode: dark ? "dark" : "light",
          primary: dark
            ? { main: "#83c7a4", dark: "#a5ddc0", light: "#22392c", contrastText: "#111713" }
            : { main: "#1f6b4f", dark: "#15533d", light: "#e4efe8", contrastText: "#ffffff" },
          secondary: dark
            ? { main: "#253229", dark: "#1c2820", light: "#33463a", contrastText: "#eef3ed" }
            : { main: "#e8eee7", dark: "#cfddd2", light: "#f2f6f0", contrastText: "#17211d" },
          error: dark
            ? { main: "#f0a398", dark: "#f7c1b9", light: "#3c2522", contrastText: "#111713" }
            : { main: "#a33a32", dark: "#7f2c26", light: "#f9e9e5", contrastText: "#ffffff" },
          warning: dark
            ? { main: "#f2bd52", dark: "#f7d58d", light: "#3a2e18", contrastText: "#111713" }
            : { main: "#9a6700", dark: "#704d00", light: "#fff1cc", contrastText: "#ffffff" },
          background: dark
            ? { default: "#111713", paper: "#18211b" }
            : { default: "#f4f1ea", paper: "#fffdf8" },
          text: dark
            ? { primary: "#eef3ed", secondary: "#a7b3aa", disabled: "#87958b" }
            : { primary: "#17211d", secondary: "#65716a", disabled: "#8a938d" },
          divider: dark ? "#334038" : "#dcded5",
        },
        shape: { borderRadius: 12 },
        typography: {
          fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
          button: { fontWeight: 600 },
        },
        components: {
          MuiAvatar: {
            styleOverrides: {
              root: { borderRadius: 10 },
            },
          },
          MuiButton: {
            defaultProps: { disableElevation: true },
            styleOverrides: {
              root: { borderRadius: 10, textTransform: "none" },
            },
          },
          MuiIconButton: {
            styleOverrides: {
              root: { borderRadius: 10 },
            },
          },
          MuiPaper: {
            styleOverrides: {
              root: { backgroundImage: "none" },
            },
          },
          MuiCard: {
            styleOverrides: {
              root: { borderRadius: 12 },
            },
          },
          MuiDialog: {
            styleOverrides: {
              paper: { borderRadius: 20 },
            },
          },
          MuiAlert: {
            styleOverrides: {
              root: { borderRadius: 10 },
            },
          },
          MuiChip: {
            styleOverrides: {
              root: { borderRadius: 8 },
            },
          },
          MuiLink: {
            styleOverrides: {
              root: { textUnderlineOffset: "3px" },
            },
          },
          MuiMenu: {
            styleOverrides: {
              paper: { borderRadius: 12 },
            },
          },
        },
      }),
    [dark],
  );

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}
