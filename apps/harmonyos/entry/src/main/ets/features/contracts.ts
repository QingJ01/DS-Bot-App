export interface ScheduleTask {
 id: string; sessionId: string; botId?: string; roomId?: string;
 title: string; prompt: string; status: string; kind: string; scheduledAt: string;
 time?: string; timeZone?: string; weekdays?: number[]; everySeconds?: number; expression?: string;
}
export interface ScheduleView { available: boolean; tasks: ScheduleTask[]; }
export interface MemoryEntry { scope: 'own' | 'team'; topic?: string | null; text: string; added?: string; source?: string; by?: string; }
export interface MemoryView {
 botId: string; entries: MemoryEntry[];
 sizes: { own: number; team: number };
 limits: { main: number; entry: number; topic: number; topics: number };
 summary: { text: string; at: number } | null;
 fresh: boolean; summarizing: boolean; error?: string | null;
}
export interface MemoryAnswer { reply: string; view: MemoryView; }
