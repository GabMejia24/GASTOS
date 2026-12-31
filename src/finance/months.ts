// Months are 'YYYY-MM-01'. Only "now" depends on a time zone; the rest is done on the text.

const TIME_ZONE = 'America/Santo_Domingo';

const NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const today = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function partsOf(now: Date) {
  const parts = Object.fromEntries(today.formatToParts(now).map((part) => [part.type, part.value]));
  return { month: `${parts.year}-${parts.month}-01`, day: Number(parts.day) };
}

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

/** 'YYYY-MM-DD'. */
export function currentDay(now = new Date()): string {
  const { month, day } = partsOf(now);
  return `${month.slice(0, 8)}${String(day).padStart(2, '0')}`;
}

/** Santo Domingo has no daylight saving time, so every day lasts 24 hours. */
export function msToNextDay(now = new Date()): number {
  const parts = Object.fromEntries(clock.formatToParts(now).map((part) => [part.type, Number(part.value)]));
  const passed = (parts.hour! * 3600 + parts.minute! * 60 + parts.second!) * 1000 + now.getMilliseconds();
  return 86_400_000 - passed;
}

const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

/** A 'YYYY-MM-DD' as 'Lunes 18 de enero'. It is a date of the calendar: no time zone moves it. */
export function dayName(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${weekday} ${day} de ${NAMES[month - 1]!.toLowerCase()}`;
}

export const fullDate = (date: string): string => `${dayName(date)} de ${date.slice(0, 4)}`;

/** An instant as '3:45 p. m.' in Santo Domingo; its parts never go to separate lines. */
export function timeOf(instant: string): string {
  const parts = Object.fromEntries(clock.formatToParts(new Date(instant)).map((p) => [p.type, Number(p.value)]));
  const minute = String(parts.minute).padStart(2, '0');
  return `${parts.hour! % 12 || 12}:${minute}\u00a0${parts.hour! < 12 ? 'a' : 'p'}.\u00a0m.`;
}

const split = (month: string) => ({ year: Number(month.slice(0, 4)), index: Number(month.slice(5, 7)) - 1 });

export const currentMonth = (now = new Date()): string => partsOf(now).month;

export function addMonths(month: string, n: number): string {
  const { year, index } = split(month);
  const total = year * 12 + index + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

export function monthName(month: string): string {
  const { year, index } = split(month);
  return `${NAMES[index]} de ${year}`;
}

/** The name alone: 'Enero'. */
export const monthWord = (month: string): string => NAMES[split(month).index]!;

/** How many days it has. */
export function monthLength(month: string): number {
  const { year, index } = split(month);
  // Day 0 of the next month is the last of this one.
  return new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
}

/** Days left counting today, or null when the month is not the current one. */
export function daysLeft(month: string, now = new Date()): number | null {
  const current = partsOf(now);
  if (month !== current.month) return null;
  return monthLength(month) - current.day + 1;
}

/** An instant as 'lunes 18 de enero, 3:45 p. m.', to go inside a sentence. */
export const momentOf = (instant: string): string =>
  `${dayName(currentDay(new Date(instant))).toLowerCase()}, ${timeOf(instant)}`;

/** The same on its own, with its year. */
export const fullMoment = (instant: string): string => `${fullDate(currentDay(new Date(instant)))}, ${timeOf(instant)}`;

/** 'hace 5 minutos': whole units, rounded down. */
export function timeAgo(instant: string, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(instant).getTime()) / 60_000);
  // The clock of the device may run behind that of the database.
  if (minutes < 1) return 'hace un momento';
  const [count, unit] =
    minutes < 60
      ? [minutes, 'minuto']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hora']
        : [Math.floor(minutes / 1440), 'día'];
  return `hace ${count} ${unit}${count === 1 ? '' : 's'}`;
}
