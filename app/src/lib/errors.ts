// Problems in words a cashier understands: English and Roman Urdu, never the
// text of a program or a database.
const KNOWN: [RegExp, string][] = [
  [/No internet connection/i, 'Internet nahi hai.'],
  [/No shift is open|Open the shift/i, 'Pehle shift kholein.'],
  [/changed or already billed|changed on another device/i, 'Yeh order kisi aur device par badal gaya hai. Dobara dekh lein.'],
  [/not on the menu/i, 'Yeh cheez ab menu par nahi hai. Order se nikaal dein.'],
  [/first send had already reached/i, 'Pehla order kitchen tak pohanch chuka hai. Sirf nayi cheezein bhejein.'],
  [/Wrong PIN/i, 'PIN ghalat hai.'],
  [/printer did not print|receipt did not print/i, 'Printer ne print nahi kiya. Kaghaz, taar aur bijli dekhein.'],
  [/has to be sent first/i, 'Pehle purani entry bhejni hai.'],
];
/** Text of a program instead of text for people. */
const RAW = /violates|constraint|syntax error|null value|permission denied|is not a function|undefined|JWT|PGRST|unexpected token|schema cache|duplicate key|Failed to fetch/i;

export function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (RAW.test(text)) return 'Something went wrong. Please try again. — Kuch ghalat ho gaya, dobara koshish karein.';
  const urdu = KNOWN.find(([find]) => find.test(text))?.[1];
  return urdu ? `${text} — ${urdu}` : text;
}
