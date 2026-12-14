// Problems in plain English a cashier understands, with what to do next, never
// the text of a program or a database.
const KNOWN: [RegExp, string][] = [
  [/No shift is open/i, 'Open the shift first.'],
  [/printer did not print/i, 'Check the paper, the cable and the power.'],
];
/** Text of a program instead of text for people. */
const RAW = /violates|constraint|syntax error|null value|permission denied|is not a function|undefined|JWT|PGRST|unexpected token|schema cache|duplicate key|Failed to fetch/i;

export function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (RAW.test(text)) return 'Something went wrong. Please try again.';
  const todo = KNOWN.find(([find]) => find.test(text))?.[1];
  return todo ? `${text} — ${todo}` : text;
}
