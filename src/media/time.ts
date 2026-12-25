// Rough on purpose: nobody needs the seconds of a guess.
export function timeLeft(seconds: number): string {
  if (seconds < 10) return 'Almost done';
  if (seconds <= 50) return `About ${Math.ceil(seconds / 10) * 10} seconds left`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes <= 1 ? 'About a minute left' : `About ${minutes} minutes left`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? 'About an hour left' : `About ${hours} hours left`;
}
