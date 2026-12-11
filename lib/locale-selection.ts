"use client";

import {createContext} from "react";

export type PortalLocale = "en" | "zh-CN";

export const LocaleSelection = createContext<((locale: PortalLocale) => void) | null>(null);
