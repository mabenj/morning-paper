// Finland's flag days, for the note under the paper's date.
// The official and established flag days as the Ministry of the Interior lists them (intermin.fi/liputus, checked 29.11.2026).
// One-off flag days, such as election days and state visits, are announced case by case and aren't here.

const FIXED: Record<string, string> = {
  "5.2": "J. L. Runeberg Day",
  "28.2": "Kalevala Day, the day of Finnish culture",
  "19.3": "Minna Canth Day, the day of equality",
  "9.4": "Mikael Agricola Day, the day of the Finnish language",
  "27.4": "National Veterans' Day",
  "1.5": "May Day, the day of Finnish labour",
  "9.5": "Europe Day",
  "12.5": "J. V. Snellman Day, the day of Finnishness",
  "4.6": "Flag Day of the Finnish Defence Forces",
  "6.7": "Eino Leino Day, the day of poetry and summer",
  "1.10": "Miina Sillanpää Day, the day of civic participation",
  "10.10": "Aleksis Kivi Day, the day of Finnish literature",
  "24.10": "United Nations Day",
  "6.11": "Finnish Swedish Heritage Day",
  "20.11": "Day of the Rights of the Child",
  "6.12": "Independence Day",
  "8.12": "Jean Sibelius Day, the day of Finnish music",
};

/** The flag day on `date` (YYYY-MM-DD), or null. */
export function flagDay(date: string): string | null {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const sunday = (n: number) => weekday === 0 && Math.ceil(d / 7) === n;
  if (m === 5 && sunday(2)) return "Mother's Day";
  if (m === 5 && sunday(3)) return "Remembrance Day for the fallen";
  if (m === 11 && sunday(2)) return "Father's Day";
  if (m === 6 && weekday === 6 && d >= 20 && d <= 26) return "Midsummer Day, the day of the Finnish flag";
  if (m === 8 && weekday === 6 && d >= 25) return "Day of Finnish Nature";
  return FIXED[`${d}.${m}`] ?? null;
}
