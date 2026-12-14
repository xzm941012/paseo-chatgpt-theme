import { Text, View } from "react-native";
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { preferences } from "../shared/preferences";
import { styles } from "./styles";

export function ThemeSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(preferences);
  const ready = settings.status === "ready";
  return <View style={styles.settings}>
    <SettingsSection title="启用外观"><SettingsCard>
      <SettingsRow label="1. 选择主题" hint="设置 → 外观 → ChatGPT 浅色 / ChatGPT 深色。" />
      <SettingsRow label="2. 选择侧边栏" hint="设置 → 侧边栏 → 侧边栏视图 → ChatGPT。主题和侧边栏可以分别使用。" />
    </SettingsCard></SettingsSection>
    <SettingsSection title="侧边栏"><SettingsCard>
      {ready ? <SettingsSwitch label="显示运行状态" hint="运行中转圈，完成待查看为绿点，查看后变灰。黄点表示待确认，红点表示出错。" value={settings.values.showStatus} disabled={settings.saving}
        onValueChange={(showStatus) => void settings.save({ ...settings.values, showStatus }, settings.revision)} />
        : <SettingsRow label={settings.status === "loading" ? "正在读取设置…" : "无法读取设置"} error={settings.status === "error" || settings.status === "invalid" ? settings.error : null} />}
      <SettingsRow label="会话操作" hint="长按会话可置顶、重命名、新建工作区或归档。置顶区在有置顶会话时显示。" />
      <SettingsAction label="恢复默认布局" hint="切回项目视图并重置此设备的展开状态和显示设置。" actionLabel="恢复" disabled={settings.status === "loading" || settings.saving} onPress={() => void settings.reset()} />
      {settings.saveError && <SettingsRow label="设置未保存" error={settings.saveError} />}
    </SettingsCard></SettingsSection>
    <Text style={[styles.body, { color: theme.colors.foregroundMuted }]}>纯插件版会调整配色和侧边栏列表。输入框圆角、工具行、顶部导航及侧边栏头尾由 Paseo 原生 App 控制，保留官方布局。项目折叠状态只保存在当前设备。</Text>
  </View>;
}
