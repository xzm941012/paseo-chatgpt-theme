import type { PluginThemeContribution } from "@getpaseo/plugin";

// Paseo 0.19.2 maps background -> surface0 (chat), raised -> surface1 (composer),
// border -> borderAccent (resting outline), surface4 -> focused outline.
// The native settings index shares background and raised with chat and the composer.
// It uses mutedForeground for most menu labels and icons.
// Shadows are host-owned; a theme contribution cannot override them.
// Paseo's native theme API requires hex colors; CSS/OKLCH is not supported.
export const themes: readonly PluginThemeContribution[] = [
  {
    id: "chatgpt-light", name: "ChatGPT 浅色", appearance: "light",
    colors: {
      background: "#f7f7f7", foreground: "#181818", raised: "#ffffff",
      control: "#f3f3f3", border: "#ececec", accent: "#181818",
      mutedForeground: "#424242", ring: "#737373", sidebar: "#f9f9f9",
      sidebarHover: "#efefef", sidebarSelected: "#e9e9e9",
      surface3: "#eeeeee", surface4: "#e5e5e5", foregroundExtraMuted: "#707070",
    },
  },
  {
    // Keep the former soft theme ID for devices that already selected it.
    id: "chatgpt-dark-soft", name: "ChatGPT 深色", appearance: "dark",
    colors: {
      // Use the reference's charcoal surfaces, with a softer raised color for the shared top fade.
      background: "#16181a", foreground: "#f5f5f5", raised: "#2e3031",
      control: "#333536", border: "#393b3c", accent: "#f5f5f5",
      mutedForeground: "#dedede", ring: "#a0a0a0", sidebar: "#1a1d1e",
      sidebarHover: "#242729", sidebarSelected: "#2c2e2f",
      surface3: "#25282a", surface4: "#414446", foregroundExtraMuted: "#a0a0a0",
    },
  },
];
