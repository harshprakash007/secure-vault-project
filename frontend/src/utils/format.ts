/** Same as FILE_LIFETIME_MS in the backend. */
export const FILE_LIFETIME_MS = 24 * 60 * 60 * 1000;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  // 1023.95 would round up to "1024.0", so it moves to the next unit first.
  while (value >= 1023.95 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
};

export interface TimeLeft {
  text: string;
  fraction: number;
  isEndingSoon: boolean;
}

export const timeLeftFor = (uploadedAt: string, now: number): TimeLeft => {
  const millis = Math.min(FILE_LIFETIME_MS, new Date(uploadedAt).getTime() + FILE_LIFETIME_MS - now);
  if (millis <= 0) return { text: 'Time is up', fraction: 0, isEndingSoon: true };

  const text = millis >= HOUR
    ? `${Math.floor(millis / HOUR)} h left`
    : `${Math.max(1, Math.floor(millis / MINUTE))} min left`;
  return { text, fraction: millis / FILE_LIFETIME_MS, isEndingSoon: millis < 2 * HOUR };
};

export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;
