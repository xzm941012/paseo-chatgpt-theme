import { useState, useEffect, useRef, type ComponentType } from "react";
import {
  View,
  Text,
  Keyboard,
  Modal,
  Pressable,
  Platform,
  ActivityIndicator,
} from "react-native";
import {
  useRpc,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
// @ts-ignore Paseo 0.21 runtime
import { HtmlFrame, Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { mediaType, normalizeMedia, block } from "../shared/media";
import { mediaRpc } from "../shared/media";

const Frame = HtmlFrame as ComponentType<any>;
const native = () => (globalThis as any).expo?.modules;
const page = `<style>*{box-sizing:border-box}body{margin:0;background:#090a0b;display:grid;place-items:center;height:100vh}video,img{width:100%;height:100vh;object-fit:contain}</style>
<script>
let parts=[],url;
addEventListener('message',e=>{
 const m=e.data;

 if(!m.data)return;
 const s=atob(m.data),buf=new Uint8Array(s.length);
 for(let i=0;i<s.length;i++)buf[i]=s.charCodeAt(i);
 parts.push(buf);
 if(!m.last)return;
 url=URL.createObjectURL(new Blob(parts,{type:m.mime}));parts=[];
 const el=document.createElement(m.mime.startsWith('image/')?'img':'video');
 el.controls=true;el.playsInline=true;el.preload='metadata';
 const failure=document.createElement('div');
 failure.style.cssText='position:absolute;color:white;font-size:14px;top:15%';
 document.body.appendChild(failure);
 el.onerror=()=>{if(el.error||el.tagName==='IMG')failure.textContent='无法解码，请下载原文件'};
 el.onloadedmetadata=el.onplaying=el.onload=()=>{failure.textContent=''};
 el.src=url;document.body.appendChild(el);
});
</script>`;
type Target = { hostId: string; path: string };
function Player({ target, close }: { target: Target; close(): void }) {
  const mediaRead = useRpc(mediaRpc);
  const { hostId, path } = target,
    mime = mediaType(path)!,
    name = path.split("/").pop()!;
  const frame = useRef<any>(null),
    saved = useRef(""),
    alive = useRef(true),
    busy = useRef(false);
  const [ready, setReady] = useState(false),
    [attempt, retry] = useState(0);
  const [progress, setProgress] = useState("正在连接…"),
    [error, setError] = useState(""),
    [notice, note] = useState("");
  const [large, allow] = useState(false);
  const [saving, save] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    alive.current = true;
    async function run() {
      try {
        let revision = "",
          uri = "";
        const fs = native()?.ExponentFileSystem;
        for (let offset = 0; !stopped; offset += block) {
          const r = await mediaRead({
            hostId,
            path,
            offset,
            revision: revision || undefined,
          });
          if (stopped) return;
          revision = r.revision;
          if (!offset && r.size > 67108864 && !large) {
            setProgress("");
            setError(
              "文件为 " +
                Math.ceil(r.size / 1048576) +
                " MB，超过预览上限，点右上角下载",
            );
            return;
          }
          if (!offset && fs?.cacheDirectory && Platform.OS === "android") {
            const dir = fs.cacheDirectory + "paseo-media-" + Date.now() + "/";
            await fs.makeDirectoryAsync(dir, { intermediates: true });
            uri = dir + encodeURIComponent(name);
            if (stopped) {
              await fs.deleteAsync(dir, { idempotent: true });
              return;
            }
            saved.current = uri;
          }
          const last = offset + block >= r.size;
          if (uri)
            await fs.writeAsStringAsync(uri, r.data, {
              encoding: "base64",
              append: offset > 0,
            });
          if (stopped) return;
          if (r.size <= 64 * 1024 * 1024)
            frame.current?.postMessage({ data: r.data, mime, last });
          else if (!uri) throw Error("文件太大");
          setProgress(
            last
              ? ""
              : (r.size > 67108864 ? "仅下载 " : "加载 ") +
                  Math.floor((100 * (offset + block)) / r.size) +
                  "%",
          );
          if (last) {
            if (large) {
              setError("传输完成，可再次下载");
              await shareFile();
            }
            break;
          }
        }
      } catch (e) {
        if (!stopped) {
          setProgress("");
          setError("打开失败，请检查主机、文件路径和连接。");
        }
      }
    }
    void run();
    return () => {
      stopped = true;
      alive.current = false;
      const file = saved.current;
      saved.current = "";
      if (file)
        setTimeout(
          () => {
            void native()
              ?.ExponentFileSystem?.deleteAsync(
                file.slice(0, file.lastIndexOf("/") + 1),
                { idempotent: true },
              )
              .catch(() => {});
          },
          busy.current ? 300000 : 15000,
        );
    };
  }, [ready, attempt, path, hostId, large]);
  const download = async () => {
    if (busy.current || progress) return;
    if (!large && error.startsWith("文件为")) {
      setError("");
      setProgress("正在下载…");
      allow(true);
      return;
    }
    await shareFile();
  };
  const shareFile = async () => {
    busy.current = true;
    save(true);
    try {
      const fs = native()?.ExponentFileSystem;
      const local = saved.current;
      if (!local || !fs) throw Error();
      if (!fs.requestDirectoryPermissionsAsync) throw Error();
      const dest = await fs.requestDirectoryPermissionsAsync(null);
      if (!dest.granted || !alive.current) return;
      const info = await fs.getInfoAsync(local, {});
      if (!info.size) throw Error();
      const out = await fs.createSAFFileAsync(dest.directoryUri, name, mime);
      try {
        for (let pos = 0; pos < info.size; pos += block) {
          if (!alive.current) throw Error();
          const data = await fs.readAsStringAsync(local, {
            encoding: "base64",
            position: pos,
            length: Math.min(block, info.size - pos),
          });
          if (!data) throw Error();
          await fs.writeAsStringAsync(out, data, {
            encoding: "base64",
            append: pos > 0,
          });
        }
        note("已保存 " + name);
      } catch (e) {
        await fs.deleteAsync(out, { idempotent: true }).catch(() => {});
        throw e;
      }
    } catch {
      if (alive.current)
        try {
          note("无法直接保存，请选择分享目标");
          await native().ExpoSharing.shareAsync(saved.current, {
            mimeType: mime,
            dialogTitle: "保存或分享 " + name,
          });
        } catch {
          note("保存失败，请检查可用空间和权限。");
        }
    } finally {
      busy.current = false;
      if (alive.current) save(false);
    }
  };
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#090a0b",
        paddingTop: 32,
        paddingBottom: 48,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 8,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭预览"
          onPress={close}
          style={{ padding: 13 }}
        >
          <Icon name="X" size={22} color="#fff" />
        </Pressable>
        <Text
          style={{
            flex: 1,
            color: "#fff",
            fontWeight: "600",
            textAlign: "center",
          }}
          numberOfLines={1}
          ellipsizeMode="middle"
        >
          {name}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="下载原文件"
          disabled={!!progress || saving || error.startsWith("打开失败")}
          onPress={download}
          style={{ padding: 13 }}
        >
          {saving ? (
            <ActivityIndicator />
          ) : (
            <Icon
              name="Download"
              size={22}
              color={progress ? "#777" : "#fff"}
            />
          )}
        </Pressable>
      </View>
      <View style={{ flex: 1 }}>
        <Frame
          key={attempt}
          ref={frame}
          html={page}
          fill
          onLoad={() => setReady(true)}
          onError={() => setError("无法加载播放器")}
        />
        {!!(progress || error) && (
          <View
            style={{
              position: "absolute",
              top: "43%",
              alignSelf: "center",
              alignItems: "center",
              gap: 12,
              padding: 14,
            }}
          >
            {!!progress && <ActivityIndicator color="#fff" />}
            <Text style={{ color: "#eee" }}>{error || progress}</Text>
            {error.startsWith("打开失败") && (
              <Pressable
                onPress={() => {
                  setError("");
                  setProgress("正在连接…");
                  setReady(false);
                  retry((v) => v + 1);
                }}
              >
                <Text style={{ color: "#8bddc5", padding: 10 }}>重试</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      {!!notice && (
        <Text style={{ color: "#fff", textAlign: "center" }}>{notice}</Text>
      )}
    </View>
  );
}
export function MediaPanel({ host, theme }: PluginWorkspacePanelProps) {
  const c = theme.colors;
  const [text, set] = useState(""),
    [error, warn] = useState("");
  const [target, select] = useState<Target | null>(null);
  function submit(raw: string) {
    const path = normalizeMedia(raw);
    if (!path)
      return warn("请填写主机上的图片或视频完整路径，如 D:/Videos/demo.mp4");
    Keyboard.dismiss();
    warn("");
    select({ path, hostId: host.id });
  }
  async function paste() {
    try {
      const raw = await native()?.ExpoClipboard?.getStringAsync({});
      if (!raw || !normalizeMedia(raw)) throw Error();
      set(raw);
      submit(raw);
    } catch {
      warn("未读到媒体路径，请长按输入框粘贴。");
    }
  }
  return (
    <View style={{ flex: 1, paddingHorizontal: 18, paddingTop: 28, gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Icon name="ImagePlay" size={23} color={c.foreground} />
        <Text style={{ fontWeight: "600", fontSize: 19, color: c.foreground }}>
          媒体预览
        </Text>
      </View>
      <Text style={{ color: c.foregroundMuted, fontSize: 14, lineHeight: 21 }}>
        从会话复制图片或视频路径，再点「粘贴并打开」。支持当前主机上项目外的文件。
      </Text>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: c.surface1,
          borderRadius: 14,
          borderColor: c.border,
          borderWidth: 1,
          paddingHorizontal: 12,
        }}
      >
        <TextInput
          value={text}
          onChangeText={(v) => {
            set(v);
            warn("");
          }}
          placeholder="图片或视频完整路径"
          placeholderTextColor={c.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={() => submit(text)}
          style={{
            flex: 1,
            color: c.foreground,
            paddingVertical: 14,
            fontSize: 15,
          }}
        />
        {!!text && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清除路径"
            hitSlop={10}
            onPress={() => {
              set("");
              warn("");
            }}
          >
            <Icon name="X" size={18} color={c.foregroundMuted} />
          </Pressable>
        )}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>
          {error}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => void paste()}
        style={{
          backgroundColor: c.foreground,
          borderRadius: 24,
          minHeight: 48,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: 8,
        }}
      >
        <Icon name="ClipboardPaste" size={18} color={c.surface1} />
        <Text style={{ fontSize: 15, fontWeight: "600", color: c.surface1 }}>
          粘贴并打开
        </Text>
      </Pressable>
      {!!text.trim() && (
        <Pressable
          accessibilityRole="button"
          onPress={() => submit(text)}
          style={{ alignItems: "center", padding: 10 }}
        >
          <Text style={{ color: c.foreground, fontSize: 15 }}>
            打开输入的路径
          </Text>
        </Pressable>
      )}
      {target && (
        <Modal
          transparent
          animationType="fade"
          visible
          onRequestClose={() => select(null)}
        >
          <Player target={target} close={() => select(null)} />
        </Modal>
      )}
    </View>
  );
}
