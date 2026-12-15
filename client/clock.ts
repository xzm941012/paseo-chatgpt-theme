import type { ClockSample } from "../shared/activity";

export type Anchor = { start: number; until?: number };
export function anchor(sample: ClockSample, now: number): Anchor {
  return { start: now - sample.elapsed, ...(sample.remaining ? { until: now + sample.remaining } : {}) };
}
export function phase(t: Anchor, now: number) {
  if (t.until && now < t.until) return { label: "Sleeping", seconds: Math.ceil((t.until - now) / 1000) };
  return { label: "Working", seconds: Math.max(0, Math.floor((now - t.start) / 1000)) };
}
export function displayTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return Math.floor(minutes / 60) + "小时 " + minutes % 60 + "分钟";
  if (minutes) return minutes + "分钟 " + seconds % 60 + "秒";
  return seconds + "秒";
}
export function nextTick(t: Anchor, now: number) {
  if (t.until && now < t.until) return ((t.until - now - 1) % 1000) + 1;
  const elapsed = Math.max(0, now - t.start);
  const unit = elapsed >= 3_600_000 ? 60_000 : 1000;
  return unit - elapsed % unit;
}
export function isDark(surface: string) {
  const hex = /^#([0-9a-f]{6})/i.exec(surface)?.[1];
  const rgb = hex ? [0,2,4].map(i => parseInt(hex.slice(i,i+2),16)) : surface.match(/\d+/g)?.map(Number);
  return !!rgb && rgb.length >= 3 && .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2] < 140;
}
export function traceStep(progress: number) {
  return Math.min(120, Math.floor(progress*120+1e-6))/120;
}

// Bounded in-memory anchors survive tab unmounts and short reconnects, never a process restart.
export class ClockMemory {
  private readonly entries = new Map<string,Anchor>();
  get(host:string,agent:string,now=Date.now()) {
    const value = this.entries.get(JSON.stringify([host,agent]));
    if (!value) return;
    if (value.start > now || now-value.start > 86400000) {
      this.clear(host,agent);
      return;
    }
    return value;
  }
  put(host:string,agent:string,value:Anchor) {
    this.clear(host,agent);
    this.entries.set(JSON.stringify([host,agent]),value);
    if (this.entries.size>32) this.entries.delete(this.entries.keys().next().value!);
  }
  clear(host:string,agent:string) { this.entries.delete(JSON.stringify([host,agent])); }
}
