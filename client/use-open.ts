import { useEffect, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { useAgents, useProjects, useWorkspaces, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import type { Request, Reply } from "../shared/codex";
import { session } from "./catalog";
import type { Conversation, Project } from "./library";
import type { ReaderState } from "./reader";

interface Destination { hostId: string; result: Reply }
export function useOpen(props: PluginSidebarViewProps, hostId: string | null) {
  const toast = useToast();
  const serial = useRef(0);
  const [loading, setLoading] = useState("");
  const [reader, setReader] = useState<ReaderState | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  const agent = useAgents({ where: a => !!destination && a.hostId === destination.hostId && a.id === destination.result.agent })[0];
  const project = useProjects({ where: p => !!destination && p.hostId === destination.hostId && p.ref.id === destination.result.project })[0];
  const workspace = useWorkspaces({ where: w => !!destination && w.hostId === destination.hostId && w.id === destination.result.workspace })[0];
  const latest = useRef({ props, toast, workspace });
  latest.current = { props, toast, workspace };
  const reset = () => { ++serial.current; setLoading(""); setDestination(null); setReader(null); };
  useEffect(() => {
    reset();
    return () => { ++serial.current; };
  }, [hostId]);
  // importAgent can return before the phone receives its agent_created event.
  // Wait for the real ref; never navigate using a guessed key.
  useEffect(() => {
    if (!destination) return;
    if (agent || project) {
      const nav = latest.current.props.navigation;
      reset();
      if (agent) nav.openAgent(agent);
      else nav.openProject(project);
      return;
    }
    const timer = setTimeout(() => {
      const { props: p, toast, workspace } = latest.current;
      reset();
      if (workspace) p.navigation.openWorkspace(workspace);
      else toast.show("主机已处理，列表还在同步，请稍后再点一次。");
    }, 5500);
    return () => clearTimeout(timer);
  }, [destination, agent, project]);
  const navigate = (hostId: string, result: Reply) => {
    setReader(null);
    setDestination({ hostId, result });
  };
  const run = async (key: string, input: Request) => {
    const version = ++serial.current;
    setLoading(key); setDestination(null);
    const result = await session(input);
    if (serial.current !== version) return;
    if (result.kind === "open" || result.kind === "project") { navigate(input.hostId, result); return; }
    setLoading("");
    if (result.kind === "reader" && "thread" in input) {
      setReader({ hostId: input.hostId, thread: input.thread, result });
      return;
    }
    if (result.kind === "released") toast.show(result.notice ?? "已交回 Codex");
    else toast.error(result.notice ?? "暂时无法打开，请重试。");
  };
  function visit(row: Conversation, mode: "open" | "read" | "release" = "open") {
    Keyboard.dismiss();
    if (row.thread) {
      const base = { hostId: row.hostId, thread: row.thread.id };
      if (mode === "release") {
        if (row.agent) void run(row.key, { ...base, op: mode, agent: row.agent.id });
      } else void run(row.key, { ...base, op: mode });
    } else if (row.agent) {
      reset();
      props.navigation.openAgent(row.agent);
    }
  }
  function create(project: Project) {
    Keyboard.dismiss();
    if (project.ref) { reset(); props.navigation.openProject(project.ref); }
    else if (project.codexId) void run(project.key, { op: "project", hostId: project.hostId, project: project.codexId });
  }
  return { loading, reader, visit, create, reset, navigate };
}
