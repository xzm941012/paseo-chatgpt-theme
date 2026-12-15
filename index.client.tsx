import { registerPersistent } from "./client/persistent";
import { registerFooter } from "./client/footer";
import { registerDirectory } from "./client/catalog";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { themes } from "./shared/themes";
import { ChatGPTSidebar } from "./client/sidebar";
import { ThemeSettings } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  const cleanups = themes.map((theme) => client.addTheme(theme));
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
