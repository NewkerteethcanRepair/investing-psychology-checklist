import { reactive } from "vue";

export function localDay(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function recentDateRange({ days, months }) {
  const end = new Date();
  const start = new Date(end);
  if (days) start.setDate(end.getDate() - days + 1);
  else {
    start.setMonth(end.getMonth() - months, 1);
    const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    start.setDate(Math.min(end.getDate(), lastDay));
  }
  return { from: localDay(start), to: localDay(end) };
}

export const journalDates = reactive({
  trade: "",
  ...recentDateRange({ months: 1 }),
  historyFrom: "",
  historyTo: "",
  executionFrom: "",
  executionTo: "",
});
