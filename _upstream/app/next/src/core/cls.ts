export const cls = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");
