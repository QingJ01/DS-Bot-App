import type { RelayConversation } from './RelayAppModel';
import { util } from '@kit.ArkTS';

// DS Bot's original characters, shared with the desktop client and the Android app.
// Source artwork: apps/mobile/src/components/BotAvatar.tsx (characterData.json).
export interface Character {
  label?: string;
  body: string;
  shade: string;
  light: string;
  eyes: number[][];
  paints?: (string | number)[][];
}

interface CharacterData {
  characters: Record<string, Character>;
  shapes: string[];
  colors: string[];
  defaultShapes: string[];
  defaultColors: string[];
  inks: Record<string, string[]>;
}

export interface BotLook {
  shape?: string;
  color?: string;
}

let cached: CharacterData | undefined = undefined;

function data(): CharacterData {
  if (cached !== undefined) return cached;
  const bytes = getContext().resourceManager.getRawFileContentSync('character_data.json');
  cached = JSON.parse(util.TextDecoder.create('utf-8').decodeWithStream(bytes)) as CharacterData;
  return cached;
}

export function characters(): Record<string, Character> {
  return data().characters;
}

/** The Bot's own color choice, or a stable per-Bot pick from the shared palette. */
export function botInk(id: string, color: string, dark: boolean): string {
  const inks = data().inks;
  if (color === 'deepseek' || color === 'blue') return '#3964FE';
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color;
  const pair = inks[color];
  return pair ? pair[dark ? 1 : 0] : (inks.gray as string[])[dark ? 1 : 0];
}

function hash(id: string): number {
  let value = 2166136261;
  for (let i = 0; i < id.length; i++) value = Math.imul(value ^ id.charCodeAt(i), 16777619);
  return value >>> 0;
}

export function defaultShape(id: string): string {
  let value = hash(id) | 0;
  value = Math.imul(value ^ (value >>> 16), 73244475);
  value = Math.imul(value ^ (value >>> 13), 3266489909);
  const shapes = data().defaultShapes;
  return shapes[((value ^ (value >>> 16)) >>> 0) % shapes.length];
}

/** A Bot with no color choice gets a stable pick from the palette, exactly like Android. */
export function defaultColor(id: string): string {
  const t = (hash(id) + 1831565813) | 0;
  let n = Math.imul(t ^ (t >>> 15), 1 | t);
  n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
  const colors = data().defaultColors;
  return colors[Math.floor((((n ^ (n >>> 14)) >>> 0) / 4294967296) * colors.length)];
}

/** The character a Bot shows: its own shape when valid, else a stable per-Bot pick. */
export function shapeFor(look: BotLook, id: string): Character {
  const all = characters();
  return all[look.shape ?? ''] ?? all[id !== '' ? defaultShape(id) : 'gumdrop'];
}

/** The color a Bot shows: its own choice, else a stable per-Bot pick from the palette. */
export function inkFor(look: BotLook, id: string, color: string, dark: boolean): string {
  const chosen = look.color || color;
  if (chosen !== '') return botInk(id, chosen, dark);
  // Android falls back to a per-Bot palette pick, not gray.
  return botInk(id, defaultColor(id), dark);
}
