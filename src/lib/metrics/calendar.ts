// src/lib/metrics/calendar.ts
export type Appointment = {
  id: string; customer_name: string | null; service: string | null;
  price_cents: number | null; starts_at: string;
};
export type DayCell = {
  day: number; isToday: boolean; appointments: Appointment[];
  /** Only on a rolling grid, where a day number can come up twice. */
  rolling?: { key: string; label: string; isFuture: boolean };
};

export function monthGrid(appointments: Appointment[], now = new Date()) {
  const year = now.getFullYear(), month = now.getMonth();
  const inMonth = appointments.filter(a => {
    const d = new Date(a.starts_at);
    return d.getFullYear() === year && d.getMonth() === month;
  });
  const byDay = new Map<number, Appointment[]>();
  for (const a of inMonth) {
    const day = new Date(a.starts_at).getDate();
    const arr = byDay.get(day);
    if (arr) arr.push(a); else byDay.set(day, [a]);
  }
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // Mon = 0
  const cells: (DayCell | null)[] = Array.from({ length: firstWeekday }, () => null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ day, isToday: day === now.getDate(), appointments: byDay.get(day) ?? [] });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (DayCell | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const monthLabel = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }).toUpperCase();
  return {
    weeks, monthLabel,
    totalCount: inMonth.length,
    totalCents: inMonth.reduce((a, x) => a + (x.price_cents ?? 0), 0),
  };
}

/** Four weeks back, this week and the next, for the public demo: a calendar month is
 *  nearly empty on its first days, this never is. Same shape as monthGrid. */
export function rollingGrid(appointments: Appointment[], now = new Date()): ReturnType<typeof monthGrid> {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monday = today.getDate() - (today.getDay() + 6) % 7;
  const at = (i: number) => new Date(today.getFullYear(), today.getMonth(), monday - 28 + i);
  const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const shown: Appointment[] = [];
  const cells = Array.from({ length: 42 }, (_, i): DayCell => {
    const date = at(i);
    const booked = appointments.filter(a => new Date(a.starts_at).toDateString() === date.toDateString());
    shown.push(...booked);
    return {
      day: date.getDate(), isToday: date.getTime() === today.getTime(), appointments: booked,
      rolling: {
        key: `${date.getMonth() + 1}-${date.getDate()}`,
        label: i === 0 || date.getDate() === 1 ? short(date) : String(date.getDate()),
        isFuture: date > today,
      },
    };
  });
  return {
    weeks: Array.from({ length: 6 }, (_, w) => cells.slice(w * 7, w * 7 + 7)),
    monthLabel: `${short(at(0))} to ${short(at(41))}`.toUpperCase(),
    totalCount: shown.length,
    totalCents: shown.reduce((a, x) => a + (x.price_cents ?? 0), 0),
  };
}
