export function StudyMark({ size = 32 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 40 40" fill="none" className="shrink-0 text-clay-600">
      <circle cx="20" cy="11" r="7" fill="#D99339" />
      <path d="M3 11q10 0 16 8v15Q13 27 3 27zm34 0q-10 0-16 8v15q6-7 16-7z" fill="currentColor" />
      <path d="M2 31q9 0 15 5m21-5q-9 0-15 5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
