import { useLayoutEffect, useRef } from "react";
import type { PluginClientContext, PluginSubscriptionHandle } from "@getpaseo/plugin/client";
import { activity, type ClockSample } from "../shared/activity";
import type { ClockMemory } from "./clock";

// Paseo owns the message stream. Delay our independent clock calibration on warm resumes.
export function useVisibleStream(client:PluginClientContext,hostId:string,agent:string,enabled:boolean,
  clocks:ClockMemory, publish:(value:ClockSample|null)=>void) {
  const latest = useRef(publish);
  latest.current = publish;
  useLayoutEffect(() => {
    if (!enabled) return;
    let generation = 0, delay = 900;
    let stream: PluginSubscriptionHandle | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const release = () => {
      ++generation;
      void stream?.release().catch(() => {});
      stream = undefined;
    };
    const connect = () => {
      const id = ++generation;
      const failed = () => {
        if (id !== generation) return;
        release();
        timer = setTimeout(connect,delay);
        delay = Math.min(15000,delay*2);
      };
      try {
        const handle = client.subscribe(activity,{hostId,agent},event=>{
          if (id !== generation) return;
          delay = 900;
          latest.current(event.sample);
        },{onClosed:failed});
        void handle.ready.catch(failed);
        if (id === generation) stream = handle;
        else void handle.release().catch(()=>{});
      } catch { failed(); }
    };
    timer = setTimeout(connect,clocks.get(hostId,agent) ? 950 : 120);
    return () => { clearTimeout(timer); release(); };
  },[enabled,client,hostId,agent,clocks]);
}
