import { Platform } from "react-native";
import { MediaPanel } from "./client/media";
import { registerPersistent } from "./client/persistent";
import { registerFooter } from "./client/footer";
import { registerDirectory } from "./client/catalog";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { themes } from "./shared/themes";
import { ChatGPTSidebar } from "./client/sidebar";
import { ThemeSettings } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  const cleanups = themes.map((theme) => client.addTheme(theme));
  if (Platform.OS === "android") cleanups.push(client.addWorkspacePanel({
    id: "media-preview", title: "媒体预览", icon: "ImagePlay", locations: ["explorer"],
    context: "workspace", Component: MediaPanel,
  }));
  cleanups.push(registerDirectory(client));
  cleanups.push(registerFooter(client));
  cleanups.push(registerPersistent(client));
  cleanups.push(client.addSidebarView({
    id: "chatgpt", title: "ChatGPT",
    description: "项目文件夹、单行会话标题、搜索与简洁状态提示。",
    Component: ChatGPTSidebar,
  }));
  cleanups.push(client.addSettingsScreen({ id: "appearance", title: "外观设置", icon: "Palette", Component: ThemeSettings }));
  return async () => { for (const cleanup of cleanups.reverse()) await cleanup(); };
}
