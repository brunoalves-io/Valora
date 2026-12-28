// TS · theme.ts · light or dark: the choice kept on this computer, or whatever Windows is using
import { invoke, isTauri } from "@tauri-apps/api/core";

export type ThemeChoice = "system" | "light" | "dark";

/** index.html reads the same key before the first paint, so the window does not open white and then turn dark. */
const STORAGE_KEY = "valora.theme";
const windowsIsDark = window.matchMedia("(prefers-color-scheme: dark)");

function storedChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

let choice = storedChoice();

export function themeChoice() {
  return choice;
}

export function isDarkTheme() {
  return choice === "dark" || (choice === "system" && windowsIsDark.matches);
}

function paint() {
  if (isDarkTheme()) document.documentElement.dataset.valoraTheme = "dark";
  else delete document.documentElement.dataset.valoraTheme;
}

/** The whole window changes at once: buttons and fields would fade to their new colours after the page has them. */
function repaint() {
  const still = document.createElement("style");
  still.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(still);
  paint();
  // Read, so that the new colours are taken while nothing fades.
  void getComputedStyle(document.body).color;
  requestAnimationFrame(() => still.remove());
}

/** The title bar belongs to Windows and follows it by itself; it only has to be told of a different choice. */
function paintTitleBar() {
  if (!isTauri()) return;
  invoke("set_window_theme", { theme: choice === "system" ? null : choice }).catch(() => {
    // Only the title bar keeps the other colour.
  });
}

export function startTheme() {
  paint();
  if (choice !== "system") paintTitleBar();
  windowsIsDark.addEventListener("change", repaint);
}

export function chooseTheme(next: ThemeChoice) {
  choice = next;
  try {
    if (next === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // It still holds until the program closes.
  }
  repaint();
  paintTitleBar();
}
