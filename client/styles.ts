/* Hallmark · component: sidebar · genre: modern-minimal · theme: user screenshot
 * Pre-emit critique: P5 H4 E4 S5 R5 V3. Native UI consumes host theme tokens.
 * Motion: none. Uses platform/system typography; no web APIs or custom font loading.
 */
import { StyleSheet } from "react-native";
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
const footerFadeHeight = 48;
export const styles = StyleSheet.create({
  root: { flex: 1, minWidth: 0 },
  search: { marginHorizontal: space.md, marginTop: space.sm, marginBottom: space.xs, borderRadius: 14, borderWidth: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: space.md, minHeight: 44, gap: space.sm },
  input: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, paddingVertical: 10, paddingHorizontal: 0 },
  listViewport: { position: "relative", flex: 1, minHeight: 0 },
  content: { paddingHorizontal: space.sm, paddingBottom: space.xl },
  compactContent: { paddingBottom: footerFadeHeight },
  footerFade: { position: "absolute", bottom: 0, left: 0, right: 0, height: footerFadeHeight, maxHeight: "30%" },
  fadeImage: { width: "100%", height: "100%" },
  row: { flexDirection: "row", alignItems: "center", minWidth: 0, borderRadius: 10, marginVertical: 1 },
  main: { flex: 1, flexDirection: "row", alignItems: "center", minWidth: 0, gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: 10, borderWidth: 2 },
  label: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: "400" },
  projectLabel: { fontWeight: "500" },
  leading: { width: 18, alignItems: "center", justifyContent: "center" },
  spinner: { transform: [{ scale: 0.78 }] },
  dot: { width: 8, height: 8, borderRadius: 4 },
  viewBar: { marginHorizontal: space.md, paddingLeft: 10, minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  viewTitle: { fontSize: 15, lineHeight: 21, fontWeight: "600" },
  hostTrigger: { flexShrink: 1, minWidth: 0, minHeight: 44, justifyContent: "center", marginRight: 4 },
  hostTitleRow: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 0 },
  // Explicit edges also work when the mobile plugin runtime omits StyleSheet helpers.
  hostOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 10 },
  dismissArea: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  hostMenu: {
    position: "absolute", top: 0, left: space.lg, width: 156, maxWidth: "90%", maxHeight: "100%", padding: 4, borderWidth: 1, borderRadius: 14,
    shadowColor: "#000000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.16, shadowRadius: 12, elevation: 6,
  },
  hostOptions: { flexGrow: 0, maxHeight: 184, borderRadius: 10 },
  switchButton: { width: 73, flexShrink: 0, justifyContent: "center", minHeight: 44, paddingHorizontal: 2, borderRadius: 999 },
  switchLabel: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 32, borderRadius: 999, overflow: "hidden" },
  switchText: { flexShrink: 1 },
  section: { marginTop: space.xs, flexDirection: "row", alignItems: "center" },
  sectionHeading: { minHeight: 40, gap: space.sm, paddingHorizontal: space.md + 2, justifyContent: "flex-start" },
  sectionText: { fontSize: 13, lineHeight: 18, fontWeight: "500" },
  sectionButton: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, minHeight: 44, borderWidth: 2, borderRadius: 8 },
  iconButton: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 10, borderWidth: 2 },
  nested: { paddingLeft: space.md },
  empty: { paddingHorizontal: space.lg, paddingVertical: space.xl, gap: space.md },
  body: { fontSize: 14, lineHeight: 21 },
  note: { marginHorizontal: space.md, marginBottom: space.sm, padding: space.md, borderRadius: 10, gap: space.sm },
  host: { fontSize: 12, maxWidth: 72 },
  settings: { gap: space.xl },
});
