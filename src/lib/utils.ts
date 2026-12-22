import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

const number = new Intl.NumberFormat("en-US");
export const formatNumber = (n: number) => number.format(n);
export const formatMs = (n: number) => `${number.format(Math.round(n))} ms`;
export const formatPercent = (n: number) => `${n.toFixed(1)}%`;

/** Binary units, the ones PostgreSQL's own pg_size_pretty uses. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

const dateTime = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
/** Logs are read by people in different places, so times are always UTC and the page says so. */
export const formatUtc = (d: Date | string) => dateTime.format(new Date(d));
const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const formatMonth = (d: Date | string) => month.format(new Date(d));
