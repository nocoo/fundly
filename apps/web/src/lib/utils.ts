import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

const AVATAR_COLORS = [
  'bg-basalt-primary text-basalt-primary-foreground',
  'bg-basalt-info-solid text-basalt-info-solid-foreground',
  'bg-basalt-success-solid text-basalt-success-solid-foreground',
  'bg-basalt-warning-solid text-basalt-warning-solid-foreground',
  'bg-basalt-danger-solid text-basalt-danger-solid-foreground',
  'bg-basalt-tag-violet text-basalt-tag-violet-foreground',
] as const;

export function getAvatarColor(name: string): string {
  const index = hashString(name) % AVATAR_COLORS.length;
  return AVATAR_COLORS[index] ?? AVATAR_COLORS[0];
}
